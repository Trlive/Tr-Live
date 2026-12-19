// F-02: Mutabakat, bakiye ile defter arasındaki farkı yakalamalı; tutarlı durumda alarm vermemeli.
import test from 'node:test';
import assert from 'node:assert/strict';

test('mutabakat: tutarlı hareketi geçirir, defter yazmayan değişimi yakalar',
  { skip: !process.env.DATABASE_URL && 'DATABASE_URL yok', timeout: 120000 }, async () => {
    const { query } = await import('../src/infrastructure/database/database.js');
    const { runReconciliation } = await import('../src/modules/wallet/reconcile.service.js');
    const mk = async (coins) => (await query(
      `INSERT INTO users(username, display_name, coins) VALUES($1,$1,$2) RETURNING id`,
      ['rc_' + Math.random().toString(36).slice(2, 9), coins],
    )).rows[0].id;
    const [ok, bad] = [await mk(1000), await mk(1000)];
    const mine = (r) => r.filter((x) => [ok, bad].includes(x.userId ?? x.user_id));
    try {
      // 1) Taban alınır; iki kullanıcı da tutarlı.
      await runReconciliation({ manual: true });
      let open = (await query(`SELECT user_id FROM wallet_recon_items WHERE user_id = ANY($1::uuid[])`, [[ok, bad]])).rows;
      assert.equal(mine(open).length, 0, 'taban alındıktan hemen sonra fark olmamalı');

      // 2) Kurallara uyan hareket: bakiye + defter birlikte.
      await query(`UPDATE users SET coins = coins - 250 WHERE id = $1`, [ok]);
      await query(
        `INSERT INTO wallet_transactions(user_id, transaction_type, coin_amount, description) VALUES($1,'store_purchase',$2,'test')`,
        [ok, '-250'],
      );
      // 3) Kuralı bozan hareket: bakiye değişti, defter yazılmadı (gerçek hayatta unutulan bir kod yolu).
      await query(`UPDATE users SET coins = coins + 700 WHERE id = $1`, [bad]);

      const out = await runReconciliation({ manual: true });
      assert.ok(out.mismatches >= 1, 'defter yazmayan değişim yakalanmadı');
      const items = (await query(
        `SELECT user_id, coin_diff FROM wallet_recon_items WHERE run_id = $1 AND user_id = ANY($2::uuid[])`,
        [out.runId, [ok, bad]],
      )).rows;
      assert.equal(items.length, 1, 'yalnızca bozuk kullanıcı işaretlenmeliydi');
      assert.equal(items[0].user_id, bad);
      assert.equal(String(items[0].coin_diff), '700', 'fark tutarı yanlış');

      // 4) Alarm mali denetim günlüğüne yazıldı mı?
      const alarm = await query(
        `SELECT 1 FROM financial_audit_logs WHERE action = 'reconcile_mismatch' AND reference_id = $1`, [String(out.runId)],
      );
      assert.equal(alarm.rowCount, 1, 'alarm kaydı yazılmadı');

      // 5) Fark bir kez raporlanır: taban ilerlemediği için aynı fark tekrar görünür (kapanana kadar).
      const again = await runReconciliation({ manual: true });
      assert.ok(again.mismatches >= 1, 'çözülmemiş fark ikinci çalışmada da görünmeli');
    } finally {
      for (const id of [ok, bad]) {
        await query(`DELETE FROM wallet_recon_items WHERE user_id = $1`, [id]).catch(() => {});
        await query(`DELETE FROM wallet_recon_baseline WHERE user_id = $1`, [id]).catch(() => {});
        await query(`DELETE FROM wallet_transactions WHERE user_id = $1`, [id]).catch(() => {});
        await query(`DELETE FROM users WHERE id = $1`, [id]).catch(() => {});
      }
    }
  });

test('basım bütçesi: aylık sınır aşılırsa yükleme reddedilir',
  { skip: !process.env.DATABASE_URL && 'DATABASE_URL yok', timeout: 60000 }, async () => {
    const { query, tx } = await import('../src/infrastructure/database/database.js');
    const { chargeBudget, listBudgets, periodKey } = await import('../src/modules/wallet/coin_budgets.service.js');
    const { runAsFinanceActor } = await import('../src/infrastructure/database/finance_actor.js');
    const uid = (await query(`INSERT INTO users(username, display_name, coins) VALUES($1,$1,0) RETURNING id`,
      ['bg_' + Math.random().toString(36).slice(2, 9)])).rows[0].id;
    await query(`INSERT INTO coin_budgets(key, name, monthly_limit) VALUES('t_test','Test bütçesi',1000) ON CONFLICT (key) DO UPDATE SET monthly_limit = 1000, enabled = TRUE`);
    // Bütçe basımı mali işlemdir (migration 128): gerçek yolda yalnız owner'ın 2FA'lı isteği (requireOwner) yazar. Test o
    // yolu taklit eder: geçici test hesabı finance_owners'a eklenir ve yazımlar onun işaretiyle yapılır. Koruma gevşetilmez.
    await query(`INSERT INTO finance_owners(user_id) VALUES($1) ON CONFLICT DO NOTHING`, [uid]);
    try {
      // Gerçek yükleme yolunun yaptığını yapar: bütçe denetimi + defter satırı, AYNI transaction'da.
      // Aylık kullanım artık yalnızca defterden okunuyor (ayrı basım tablosu kaldırıldı), bu yüzden
      // defter satırı yazılmazsa sınır da denetlenemez — test tam olarak bu bağı doğruluyor.
      const issue = (amount, reason) => runAsFinanceActor(uid, () => tx(async (c) => {
        await chargeBudget(c, { key: 't_test', userId: uid, adminId: null, delta: amount, reason });
        await c.query(`INSERT INTO wallet_transactions(user_id, transaction_type, coin_amount, description) VALUES($1,'t_test',$2,$3)`,
          [uid, amount.toString(), reason]);
      }));
      await issue(600n, 'ilk');
      await assert.rejects(() => issue(600n, 'sınırı aşan'), /sınırı aşılıyor/, 'sınır aşıldığı hâlde kabul edildi');
      await issue(400n, 'tam sınır');
      const b = (await listBudgets(periodKey())).find((x) => x.key === 't_test');
      assert.equal(b.used, '1000');
      assert.equal(b.left, '0');
      // Kapalı bütçeye yazılamaz.
      await query(`UPDATE coin_budgets SET enabled = FALSE WHERE key = 't_test'`);
      await assert.rejects(() => tx((c) => chargeBudget(c, { key: 't_test', userId: uid, adminId: null, delta: 1n })), /kapalı/);
    } finally {
      await query(`DELETE FROM finance_owners WHERE user_id = $1`, [uid]).catch(() => {});
      await query(`DELETE FROM wallet_transactions WHERE user_id = $1`, [uid]).catch(() => {});
      await query(`DELETE FROM coin_budgets WHERE key = 't_test'`).catch(() => {});
      await query(`DELETE FROM wallet_recon_baseline WHERE user_id = $1`, [uid]).catch(() => {});
      await query(`DELETE FROM users WHERE id = $1`, [uid]).catch(() => {});
    }
  });

// PR-1 (migration 150): Fasulye (users.usd_cents ↔ usd_transactions) ve bayi stoğu (dealer_accounts.coin_balance ↔
// dealer_transactions) mutabakatı. Kurala uyan hareketler fark üretmemeli; defter yazmayan değişim ve tanınmayan tür yakalanmalı.
test('mutabakat: Fasulye ve bayi stoğu farkını yakalar, tutarlı hareketi geçirir',
  { skip: !process.env.DATABASE_URL && 'DATABASE_URL yok', timeout: 120000 }, async () => {
    const { query } = await import('../src/infrastructure/database/database.js');
    const { runReconciliation } = await import('../src/modules/wallet/reconcile.service.js');
    const tag = Math.random().toString(36).slice(2, 9);
    const mkUser = async (usd) => (await query(
      `INSERT INTO users(username, display_name, coins, usd_cents) VALUES($1,$1,0,$2) RETURNING id`, ['ru_' + tag + usd, usd],
    )).rows[0].id;
    const mkDealer = async (name, bal) => (await query(
      `INSERT INTO dealer_accounts(name, coin_balance) VALUES($1,$2) RETURNING id`, [name + tag, bal],
    )).rows[0].id;
    const uOk = await mkUser(5000);
    const uBad = await mkUser(7000);
    const buyer = await mkUser(1);
    const dOk = await mkDealer('rd_ok_', 10000);
    const dSub = await mkDealer('rd_sub_', 0);
    const dBad = await mkDealer('rd_bad_', 10000);
    const dUnk = await mkDealer('rd_unk_', 10000);
    const dealers = [dOk, dSub, dBad, dUnk];
    const usdTx = (uid, cents, after) => query(
      `INSERT INTO usd_transactions(user_id, type, amount_cents, balance_after, ref_id) VALUES($1,'salary',$2,$3,gen_random_uuid())`,
      [uid, cents, after],
    );
    const dtx = (did, type, coins, status = 'done') => query(
      `INSERT INTO dealer_transactions(dealer_id, user_id, type, coin_amount, status) VALUES($1,$2,$3,$4,$5) RETURNING id`,
      [did, type === 'sale' ? buyer : null, type, coins, status],
    );
    try {
      // 1) Taban: bayilerden birinin tabandan ÖNCE zamanlanmış satışı var (stok zaten düşük, satır 'scheduled').
      await query(`UPDATE dealer_accounts SET coin_balance = coin_balance - 300 WHERE id = $1`, [dOk]);
      const sched = (await dtx(dOk, 'sale', 300, 'scheduled')).rows[0].id;
      const base = await runReconciliation({ manual: true });
      assert.equal((await query(`SELECT 1 FROM recon_dealer_items WHERE run_id = $1 AND dealer_id = ANY($2::uuid[])`,
        [base.runId, dealers])).rowCount, 0, 'taban alındıktan hemen sonra bayi farkı olmamalı');
      assert.equal((await query(`SELECT 1 FROM recon_usd_baseline WHERE user_id = ANY($1::uuid[])`, [[uOk, uBad]])).rowCount, 2,
        'Fasulye tabanı alınmadı');

      // 2) Kurala uyan Fasulye hareketi: bakiye + defter birlikte. Kuralı bozan: bakiye değişti, defter yok.
      await query(`UPDATE users SET usd_cents = usd_cents + 1250 WHERE id = $1`, [uOk]);
      await usdTx(uOk, 1250, 6250);
      await query(`UPDATE users SET usd_cents = usd_cents - 400 WHERE id = $1`, [uBad]);

      // 3) Kurala uyan bayi hareketleri.
      //    a) Zamanlanmış satış iptal: stok geri döner, satır 'cancelled' (net sıfıra iner).
      await query(`UPDATE dealer_transactions SET status = 'cancelled' WHERE id = $1`, [sched]);
      await query(`UPDATE dealer_accounts SET coin_balance = coin_balance + 300 WHERE id = $1`, [dOk]);
      //    b) Hemen satış: stok düşer + 'sale'.
      await query(`UPDATE dealer_accounts SET coin_balance = coin_balance - 1000 WHERE id = $1`, [dOk]);
      await dtx(dOk, 'sale', 1000);
      //    c) Ödemeli stok alımı + bonus.
      await query(`UPDATE dealer_accounts SET coin_balance = coin_balance + 5500 WHERE id = $1`, [dOk]);
      await dtx(dOk, 'stock_purchase', 5000);
      await dtx(dOk, 'bonus', 500);
      //    d) Alt bayiye aktarım: ana bayiden çıkış, alt bayiye giriş.
      await query(`UPDATE dealer_accounts SET coin_balance = coin_balance - 2000 WHERE id = $1`, [dOk]);
      await query(`UPDATE dealer_accounts SET coin_balance = coin_balance + 2000 WHERE id = $1`, [dSub]);
      await dtx(dOk, 'sub_transfer_out', 2000);
      await dtx(dSub, 'sub_transfer_in', 2000);
      //    e) Teslimde kullanıcı kapalı → 'refunded': stok geri döner.
      await query(`UPDATE dealer_accounts SET coin_balance = coin_balance - 700 WHERE id = $1`, [dSub]);
      const ref = (await dtx(dSub, 'sale', 700, 'scheduled')).rows[0].id;
      await query(`UPDATE dealer_accounts SET coin_balance = coin_balance + 700 WHERE id = $1`, [dSub]);
      await query(`UPDATE dealer_transactions SET status = 'refunded' WHERE id = $1`, [ref]);

      // 4) Kuralı bozan bayi hareketi: stok arttı, kayıt yok.
      await query(`UPDATE dealer_accounts SET coin_balance = coin_balance + 900 WHERE id = $1`, [dBad]);
      // 5) Tanınmayan tür: stok değişmese de etkisi bilinmediği için fark listesine girmeli.
      await dtx(dUnk, 'mystery_type', 50);

      const out = await runReconciliation({ manual: true });
      const usdItems = (await query(
        `SELECT user_id, usd_diff, actual_usd FROM wallet_recon_items WHERE run_id = $1 AND user_id = ANY($2::uuid[])`,
        [out.runId, [uOk, uBad, buyer]],
      )).rows;
      assert.equal(usdItems.length, 1, 'yalnız Fasulyesi bozulan kullanıcı işaretlenmeliydi');
      assert.equal(usdItems[0].user_id, uBad);
      assert.equal(String(usdItems[0].usd_diff), '-400', 'Fasulye fark tutarı yanlış');
      assert.equal(String(usdItems[0].actual_usd), '6600');

      const dItems = (await query(
        `SELECT dealer_id, coin_diff, unknown_rows FROM recon_dealer_items WHERE run_id = $1 AND dealer_id = ANY($2::uuid[])`,
        [out.runId, dealers],
      )).rows;
      const byId = Object.fromEntries(dItems.map((r) => [r.dealer_id, r]));
      assert.equal(dItems.length, 2, `yalnız iki bayi işaretlenmeliydi: ${JSON.stringify(dItems)}`);
      assert.ok(!byId[dOk] && !byId[dSub], 'kurala uyan bayi hareketi fark üretti');
      assert.equal(String(byId[dBad].coin_diff), '900', 'bayi fark tutarı yanlış');
      assert.equal(Number(byId[dUnk].unknown_rows), 1, 'tanınmayan tür sayılmadı');
      assert.equal(String(byId[dUnk].coin_diff), '0');
      assert.ok(out.dealerMismatches >= 2 && out.dealerUnknownRows >= 1);

      const alarm = await query(
        `SELECT 1 FROM financial_audit_logs WHERE action = 'reconcile_dealer_mismatch' AND reference_id = $1`, [String(out.runId)],
      );
      assert.equal(alarm.rowCount, 1, 'bayi alarmı yazılmadı');
      const run = (await query(`SELECT usd_diff, dealer_mismatches FROM wallet_recon_runs WHERE id = $1`, [out.runId])).rows[0];
      assert.ok(Number(run.dealer_mismatches) >= 2);

      // 6) Bakiye ve defterler denetim sırasında değişmedi (mutabakat yalnız okur).
      const bal = (await query(`SELECT coin_balance FROM dealer_accounts WHERE id = $1`, [dBad])).rows[0].coin_balance;
      assert.equal(String(bal), '10900');
      const u = (await query(`SELECT usd_cents FROM users WHERE id = $1`, [uBad])).rows[0].usd_cents;
      assert.equal(String(u), '6600');
    } finally {
      await query(`DELETE FROM recon_dealer_items WHERE dealer_id = ANY($1::uuid[])`, [dealers]).catch(() => {});
      await query(`DELETE FROM recon_dealer_baseline WHERE dealer_id = ANY($1::uuid[])`, [dealers]).catch(() => {});
      await query(`DELETE FROM dealer_transactions WHERE dealer_id = ANY($1::uuid[])`, [dealers]).catch(() => {});
      await query(`DELETE FROM dealer_accounts WHERE id = ANY($1::uuid[])`, [dealers]).catch(() => {});
      for (const id of [uOk, uBad, buyer]) {
        await query(`DELETE FROM wallet_recon_items WHERE user_id = $1`, [id]).catch(() => {});
        await query(`DELETE FROM wallet_recon_baseline WHERE user_id = $1`, [id]).catch(() => {});
        await query(`DELETE FROM recon_usd_baseline WHERE user_id = $1`, [id]).catch(() => {});
        await query(`DELETE FROM usd_transactions WHERE user_id = $1`, [id]).catch(() => {});
        await query(`DELETE FROM users WHERE id = $1`, [id]).catch(() => {});
      }
    }
  });

// Aynı denetim, bayi satışlarını GERÇEK servis fonksiyonlarıyla yapınca da fark üretmemeli: hemen satış, zamanlanmış
// satış + iptal, kapalı kullanıcıya teslimde iade ('refunded') ve alt bayiye aktarım. Tür → işaret eşlemesinin kodla
// birebir aynı olduğunun kanıtı.
test('mutabakat: gerçek bayi satış/iptal/iade/aktarım yolları fark üretmez',
  { skip: !process.env.DATABASE_URL && 'DATABASE_URL yok', timeout: 120000 }, async () => {
    const { query, tx } = await import('../src/infrastructure/database/database.js');
    const { runReconciliation } = await import('../src/modules/wallet/reconcile.service.js');
    const { dealerSell, cancelScheduled, deliverScheduled, transferToSub } = await import('../src/modules/dealers/dealers.service.js');
    const tag = Math.random().toString(36).slice(2, 9);
    const mkUser = async (n) => (await query(
      `INSERT INTO users(username, display_name, coins) VALUES($1,$1,0) RETURNING id`, [`rs_${n}_${tag}`],
    )).rows[0].id;
    const buyer = await mkUser('b');
    const gone = await mkUser('g');
    const parent = (await query(`INSERT INTO dealer_accounts(name, coin_balance) VALUES($1, 20000) RETURNING id`, ['rs_p_' + tag])).rows[0].id;
    const sub = (await query(`INSERT INTO dealer_accounts(name, coin_balance, parent_dealer_id) VALUES($1, 0, $2) RETURNING id`,
      ['rs_s_' + tag, parent])).rows[0].id;
    const dealers = [parent, sub];
    try {
      await runReconciliation({ manual: true }); // taban
      await tx((c) => dealerSell(c, { dealerId: parent, userId: buyer, coins: 1500n, actorId: null }));
      const s1 = await tx((c) => dealerSell(c, { dealerId: parent, userId: buyer, coins: 400n, actorId: null, delayMinutes: 5 }));
      await tx((c) => cancelScheduled(c, { dealerId: parent, transactionId: s1.transactionId, actorId: null }));
      const s2 = await tx((c) => dealerSell(c, { dealerId: parent, userId: gone, coins: 600n, actorId: null, delayMinutes: 5 }));
      await query(`UPDATE users SET account_status = 'banned' WHERE id = $1`, [gone]);
      await query(`UPDATE dealer_transactions SET deliver_at = NOW() - INTERVAL '1 minute' WHERE id = $1`, [s2.transactionId]);
      await tx((c) => deliverScheduled(c));
      await tx((c) => transferToSub(c, { parentId: parent, subId: sub, coins: 3000n, actorId: null }));
      await tx((c) => dealerSell(c, { dealerId: sub, userId: buyer, coins: 250n, actorId: null }));

      const st = (await query(`SELECT status FROM dealer_transactions WHERE id = $1`, [s2.transactionId])).rows[0].status;
      assert.equal(st, 'refunded', 'kapalı kullanıcıya teslim iade edilmeliydi');

      const out = await runReconciliation({ manual: true });
      const d = (await query(`SELECT dealer_id, coin_diff FROM recon_dealer_items WHERE run_id = $1 AND dealer_id = ANY($2::uuid[])`,
        [out.runId, dealers])).rows;
      assert.deepEqual(d, [], `gerçek bayi yolları fark üretti: ${JSON.stringify(d)}`);
      const u = (await query(`SELECT user_id FROM wallet_recon_items WHERE run_id = $1 AND user_id = ANY($2::uuid[])`,
        [out.runId, [buyer, gone]])).rows;
      assert.deepEqual(u, [], 'alıcı Coin bakiyesinde fark çıktı');
      const bal = (await query(`SELECT id, coin_balance FROM dealer_accounts WHERE id = ANY($1::uuid[])`, [dealers])).rows;
      const m = Object.fromEntries(bal.map((r) => [r.id, String(r.coin_balance)]));
      assert.equal(m[parent], String(20000 - 1500 - 3000));
      assert.equal(m[sub], String(3000 - 250));
    } finally {
      await query(`DELETE FROM recon_dealer_items WHERE dealer_id = ANY($1::uuid[])`, [dealers]).catch(() => {});
      await query(`DELETE FROM recon_dealer_baseline WHERE dealer_id = ANY($1::uuid[])`, [dealers]).catch(() => {});
      await query(`DELETE FROM dealer_transactions WHERE dealer_id = ANY($1::uuid[])`, [dealers]).catch(() => {});
      await query(`DELETE FROM dealer_accounts WHERE id = $1`, [sub]).catch(() => {});
      await query(`DELETE FROM dealer_accounts WHERE id = $1`, [parent]).catch(() => {});
      for (const id of [buyer, gone]) {
        for (const t of ['wallet_recon_items', 'wallet_recon_baseline', 'recon_usd_baseline', 'wallet_transactions',
          'financial_audit_logs', 'family_contrib']) {
          await query(`DELETE FROM ${t} WHERE user_id = $1`, [id]).catch(() => {});
        }
        await query(`DELETE FROM users WHERE id = $1`, [id]).catch(() => {});
      }
    }
  });

// Eşzamanlı kullanıcı silinmesi (FK 23503 / kilitlenme 40P01) mutabakat çalışmasını düşürmemeli; başka hatalar yutulmamalı.
test('mutabakat: FK yarışında deyim yeniden denenir, diğer hatalar aynen fırlar', async () => {
  const { retryOnFkRace } = await import('../src/modules/wallet/reconcile.service.js');
  let n = 0;
  const fk = Object.assign(new Error('fk'), { code: '23503' });
  assert.equal(await retryOnFkRace(async () => { n++; if (n < 3) throw fk; return 'ok'; }), 'ok');
  assert.equal(n, 3);
  n = 0;
  await assert.rejects(retryOnFkRace(async () => { n++; throw fk; }), /fk/);
  assert.equal(n, 3, 'üç denemeden sonra vazgeçmeli');
  n = 0;
  const dl = Object.assign(new Error('deadlock'), { code: '40P01' });
  assert.equal(await retryOnFkRace(async () => { n++; if (n < 2) throw dl; return 'ok'; }), 'ok');
  assert.equal(n, 2, 'kilitlenme de yeniden denenmeli');
  n = 0;
  const other = Object.assign(new Error('başka'), { code: '23505' });
  await assert.rejects(retryOnFkRace(async () => { n++; throw other; }), /başka/);
  assert.equal(n, 1, 'FK dışı hata yeniden denenmemeli');
});
