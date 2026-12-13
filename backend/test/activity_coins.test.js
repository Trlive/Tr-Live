// ETKİNLİK EKONOMİSİ — gerçek PostgreSQL doğrulaması.
//
// Ürün modeli (kullanıcı kararı): Coin TEKTİR (users.coins). Etkinlik (oyun) turlarının harcama/kazanç/iade kayıtları
// AYRI `activity_ledger` defterine yazılır; normal `wallet_transactions` (Mali Kayıtlar) defterine YAZILMAZ. Mutabakat
// iki defteri de kapsar, bu yüzden bakiye yine birebir açıklanır. Mali Kayıtlar ekranı etkinlik turlarını göstermez;
// ayrı "Etkinlik İşlemleri" ekranı gösterir.
//
// Bu testler bu sözleşmenin TÜMÜNÜ gerçek veritabanında doğrular: tek bakiye hareketi, ayrı defter, idempotency /
// tekrar callback, yetersiz bakiye, eşzamanlılık, mutabakat kapsaması, Mali Kayıtlar dışlaması ve panel görünürlüğü.
import test from 'node:test';
import assert from 'node:assert/strict';

const DB = !process.env.DATABASE_URL && 'DATABASE_URL yok';
const rnd = () => Math.random().toString(36).slice(2, 10);

// Ortak kurulum: bir kullanıcı + servis/altyapı import'ları.
async function setup(coins = 1000) {
  const { query, tx } = await import('../src/infrastructure/database/database.js');
  const svc = await import('../src/modules/games/activity_coins.service.js');
  const uid = (await query(
    `INSERT INTO users(username, display_name, coins) VALUES($1,$1,$2) RETURNING id`,
    ['ac_' + rnd(), String(coins)],
  )).rows[0].id;
  const cleanup = async () => {
    await query(`DELETE FROM financial_audit_logs WHERE user_id = $1`, [uid]).catch(() => {});
    await query(`DELETE FROM activity_ledger WHERE user_id = $1`, [uid]).catch(() => {});
    await query(`DELETE FROM wallet_transactions WHERE user_id = $1`, [uid]).catch(() => {});
    await query(`DELETE FROM wallet_recon_items WHERE user_id = $1`, [uid]).catch(() => {});
    await query(`DELETE FROM wallet_recon_baseline WHERE user_id = $1`, [uid]).catch(() => {});
    await query(`DELETE FROM users WHERE id = $1`, [uid]).catch(() => {});
  };
  return { query, tx, svc, uid, cleanup };
}

test('tek coin + ayrı defter: harcama users.coins düşürür, activity_ledger yazar, wallet_transactions YAZMAZ',
  { skip: DB, timeout: 60000 }, async () => {
    const { query, svc, uid, cleanup } = await setup(1000);
    try {
      const s = await svc.spend(uid, { activity: 'ludo', provider: 'Ludo', amount: 300, txId: 't1_' + rnd(), roundId: 'r1' });
      assert.equal(s.ok, true);
      assert.equal(s.balance, 700, 'tek bakiye 300 düşmeli');

      const w = await svc.win(uid, { activity: 'ludo', provider: 'Ludo', amount: 500, txId: 't2_' + rnd(), roundId: 'r1' });
      assert.equal(w.ok, true);
      assert.equal(w.balance, 1200, 'kazanç aynı tek bakiyeye eklenmeli');

      // users.coins gerçekten değişti mi?
      assert.equal(Number((await query(`SELECT coins FROM users WHERE id = $1`, [uid])).rows[0].coins), 1200);

      // Ayrı defter: iki satır, doğru tür/işaret.
      const led = (await query(`SELECT type, amount::text, balance_after::text FROM activity_ledger WHERE user_id = $1 ORDER BY id`, [uid])).rows;
      assert.deepEqual(led.map((x) => x.type), ['spend', 'win']);
      assert.equal(led[0].amount, '-300'); assert.equal(led[0].balance_after, '700');
      assert.equal(led[1].amount, '500'); assert.equal(led[1].balance_after, '1200');

      // Mali Kayıtlar defterine (wallet_transactions) HİÇ yazılmadı.
      assert.equal((await query(`SELECT COUNT(*)::int n FROM wallet_transactions WHERE user_id = $1`, [uid])).rows[0].n, 0,
        'etkinlik turu wallet_transactions\'a yazılmamalı');

      // Değiştirilemez mali denetim kaydı yazıldı (reference_type = activity_round). id UUID olduğu için sıralamadan bağımsız denetlenir.
      const audit = (await query(
        `SELECT action, reference_type FROM financial_audit_logs WHERE user_id = $1`, [uid])).rows;
      assert.deepEqual([...audit.map((x) => x.action)].sort(), ['activity_spend', 'activity_win']);
      assert.ok(audit.every((x) => x.reference_type === 'activity_round'));
    } finally { await cleanup(); }
  });

test('idempotency / tekrar callback: aynı (activity, tx_id) çift ödül/düşme yapmaz',
  { skip: DB, timeout: 60000 }, async () => {
    const { query, svc, uid, cleanup } = await setup(1000);
    try {
      const txId = 'dup_' + rnd();
      const a = await svc.win(uid, { activity: 'ludo', amount: 200, txId });
      assert.equal(a.ok, true); assert.equal(a.balance, 1200);
      const b = await svc.win(uid, { activity: 'ludo', amount: 200, txId }); // aynı callback tekrar
      assert.equal(b.ok, true); assert.equal(b.dup, true, 'tekrar callback dup işaretlenmeli');
      assert.equal(b.balance, 1200, 'bakiye ikinci kez DEĞİŞMEMELİ');

      assert.equal((await query(`SELECT COUNT(*)::int n FROM activity_ledger WHERE user_id = $1`, [uid])).rows[0].n, 1,
        'tek defter satırı olmalı');
      assert.equal(Number((await query(`SELECT coins FROM users WHERE id = $1`, [uid])).rows[0].coins), 1200);
    } finally { await cleanup(); }
  });

test('tx_id çakışması: aynı (activity, tx_id) başka kullanıcıda TXID_CONFLICT',
  { skip: DB, timeout: 60000 }, async () => {
    const { svc, uid, cleanup } = await setup(1000);
    const b = await setup(1000);
    try {
      const txId = 'cf_' + rnd();
      const r1 = await svc.win(uid, { activity: 'ludo', amount: 100, txId });
      assert.equal(r1.ok, true);
      const r2 = await svc.win(b.uid, { activity: 'ludo', amount: 100, txId }); // aynı tx_id, farklı kullanıcı
      assert.equal(r2.ok, false); assert.equal(r2.error, 'TXID_CONFLICT');
      assert.equal(Number((await b.query(`SELECT coins FROM users WHERE id = $1`, [b.uid])).rows[0].coins), 1000,
        'çakışan callback ikinci kullanıcının bakiyesini değiştirmemeli');
    } finally { await cleanup(); await b.cleanup(); }
  });

test('tx_id çakışması: aynı kullanıcı, aynı tx_id ama FARKLI tutar ya da tür → TXID_CONFLICT (sessiz tekrar sayılmaz)',
  { skip: DB, timeout: 60000 }, async () => {
    const { query, svc, uid, cleanup } = await setup(1000);
    try {
      const txId = 'cfa_' + rnd();
      assert.equal((await svc.win(uid, { activity: 'ludo', amount: 100, txId })).ok, true);
      const other = await svc.win(uid, { activity: 'ludo', amount: 999, txId }); // aynı kimlik, başka tutar
      assert.equal(other.ok, false); assert.equal(other.error, 'TXID_CONFLICT');
      const otherType = await svc.refund(uid, { activity: 'ludo', amount: 100, txId }); // aynı kimlik, başka tür
      assert.equal(otherType.ok, false); assert.equal(otherType.error, 'TXID_CONFLICT');
      const same = await svc.win(uid, { activity: 'ludo', amount: 100, txId }); // birebir tekrar: ilk sonuç
      assert.equal(same.ok, true); assert.equal(same.dup, true); assert.equal(same.balance, 1100);
      assert.equal(Number((await query(`SELECT coins FROM users WHERE id = $1`, [uid])).rows[0].coins), 1100);
      assert.equal((await query(`SELECT COUNT(*)::int n FROM activity_ledger WHERE user_id = $1`, [uid])).rows[0].n, 1);
    } finally { await cleanup(); }
  });

test('askıdaki hesap: harcama reddedilir; çağıran izin verirse ARTI hareket (iade/sonuç) yazılır ve denetimde işaretlenir',
  { skip: DB, timeout: 60000 }, async () => {
    const { query, tx, svc, uid, cleanup } = await setup(500);
    try {
      await query(`UPDATE users SET account_status = 'banned' WHERE id = $1`, [uid]);
      const sp = await tx((c) => svc.applyOn(c, uid, { activity: 'ludo', type: 'spend', delta: -10, txId: 'bs_' + rnd(), allowInactive: true }));
      assert.equal(sp.ok, false); assert.equal(sp.error, 'NO_USER', 'askıdaki hesap izinle bile harcayamaz');
      const rfNo = await tx((c) => svc.applyOn(c, uid, { activity: 'ludo', type: 'refund', delta: 50, txId: 'br0_' + rnd() }));
      assert.equal(rfNo.ok, false); assert.equal(rfNo.error, 'NO_USER', 'izin verilmeyen çağıran (eski yol) davranışı değişmez');
      const rf = await tx((c) => svc.applyOn(c, uid, { activity: 'ludo', type: 'refund', delta: 50, txId: 'br_' + rnd(), allowInactive: true }));
      assert.equal(rf.ok, true); assert.equal(rf.balance, 550);
      const a = (await query(`SELECT metadata FROM financial_audit_logs WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`, [uid])).rows[0];
      assert.equal(a.metadata.accountStatus, 'banned', 'denetim kaydı hesabın etkin olmadığını gösterir');
      await query(`UPDATE users SET account_status = 'active' WHERE id = $1`, [uid]);
    } finally { await cleanup(); }
  });

test('yetersiz bakiye: harcama bakiyeyi eksiye düşüremez',
  { skip: DB, timeout: 60000 }, async () => {
    const { query, svc, uid, cleanup } = await setup(100);
    try {
      const r = await svc.spend(uid, { activity: 'ludo', amount: 500, txId: 'nf_' + rnd() });
      assert.equal(r.ok, false); assert.equal(r.error, 'INSUFFICIENT_FUNDS');
      assert.equal(Number((await query(`SELECT coins FROM users WHERE id = $1`, [uid])).rows[0].coins), 100, 'bakiye değişmemeli');
      assert.equal((await query(`SELECT COUNT(*)::int n FROM activity_ledger WHERE user_id = $1`, [uid])).rows[0].n, 0, 'defter satırı olmamalı');
    } finally { await cleanup(); }
  });

test('eşzamanlılık: 20 paralel harcama tutarlı (kilit yarışı yok, çift düşme yok)',
  { skip: DB, timeout: 90000 }, async () => {
    const { query, svc, uid, cleanup } = await setup(1000);
    try {
      const jobs = Array.from({ length: 20 }, (_, i) => svc.spend(uid, { activity: 'ludo', amount: 10, txId: `cc_${i}_${rnd()}` }));
      const res = await Promise.all(jobs);
      assert.ok(res.every((r) => r.ok), 'tüm paralel harcamalar başarılı olmalı');
      assert.equal(Number((await query(`SELECT coins FROM users WHERE id = $1`, [uid])).rows[0].coins), 800, '1000 - 20*10 = 800');
      const led = (await query(`SELECT COUNT(*)::int n, MIN(balance_after)::text lo, MAX(balance_after)::text hi FROM activity_ledger WHERE user_id = $1`, [uid])).rows[0];
      assert.equal(led.n, 20, '20 defter satırı');
      assert.equal(led.lo, '800'); assert.equal(led.hi, '990'); // balance_after 990..800 arası, her biri tekil
      const distinct = (await query(`SELECT COUNT(DISTINCT balance_after)::int n FROM activity_ledger WHERE user_id = $1`, [uid])).rows[0].n;
      assert.equal(distinct, 20, 'her hareketin balance_after değeri tekil olmalı (seri kilit)');
    } finally { await cleanup(); }
  });

test('iade: harcama geri verilir, bakiye ve defter tutarlı',
  { skip: DB, timeout: 60000 }, async () => {
    const { svc, uid, cleanup } = await setup(1000);
    try {
      await svc.spend(uid, { activity: 'ludo', amount: 300, txId: 'sp_' + rnd() });
      const r = await svc.refund(uid, { activity: 'ludo', amount: 300, txId: 'rf_' + rnd() });
      assert.equal(r.ok, true); assert.equal(r.balance, 1000, 'iade sonrası başa dönmeli');
    } finally { await cleanup(); }
  });

test('mutabakat iki defteri de kapsar: etkinlik + normal hareket açıklanır, deftersiz değişim yakalanır',
  { skip: DB, timeout: 120000 }, async () => {
    const { query, svc, uid, cleanup } = await setup(1000);
    const bad = await setup(1000);
    try {
      const { runReconciliation } = await import('../src/modules/wallet/reconcile.service.js');
      const mine = (r, id) => r.filter((x) => (x.userId ?? x.user_id) === id);

      // 1) Taban: iki kullanıcı da tutarlı.
      await runReconciliation({ manual: true });

      // 2) Kurallara uyan etkinlik hareketleri (yalnızca activity_ledger) + bir normal wallet_transactions hareketi.
      await svc.spend(uid, { activity: 'ludo', amount: 200, txId: 'rc1_' + rnd() });
      await svc.win(uid, { activity: 'ludo', amount: 50, txId: 'rc2_' + rnd() });
      await query(`UPDATE users SET coins = coins - 100 WHERE id = $1`, [uid]);
      await query(`INSERT INTO wallet_transactions(user_id, transaction_type, coin_amount, description) VALUES($1,'store_purchase',$2,'t')`, [uid, '-100']);

      // 3) Kuralı bozan: bakiye değişti ama HİÇBİR deftere yazılmadı.
      await query(`UPDATE users SET coins = coins + 700 WHERE id = $1`, [bad.uid]);

      const out = await runReconciliation({ manual: true });
      const items = (await query(`SELECT user_id, coin_diff::text FROM wallet_recon_items WHERE run_id = $1 AND user_id = ANY($2::uuid[])`,
        [out.runId, [uid, bad.uid]])).rows;
      assert.equal(mine(items, uid).length, 0, 'etkinlik + normal hareket birlikte bakiyeyi birebir açıklamalı (fark YOK)');
      assert.equal(mine(items, bad.uid).length, 1, 'deftersiz değişim yakalanmalı');
      assert.equal(mine(items, bad.uid)[0].coin_diff, '700');
    } finally { await cleanup(); await bad.cleanup(); }
  });

test('Mali Kayıtlar dışlaması: eski activity_* türleri kullanıcı cüzdan ekranında GÖSTERİLMEZ',
  { skip: DB, timeout: 60000 }, async () => {
    const { query, svc, uid, cleanup } = await setup(1000);
    try {
      const { hiddenTxTypes } = await import('../src/modules/wallet/coin_budgets.service.js');
      // Bu sürüm öncesi yazılmış eski etkinlik satırları (wallet_transactions'ta) + bir normal satır.
      await query(`INSERT INTO wallet_transactions(user_id, transaction_type, coin_amount, description) VALUES($1,'activity_spend',-50,'eski tur')`, [uid]);
      await query(`INSERT INTO wallet_transactions(user_id, transaction_type, coin_amount, description) VALUES($1,'activity_win',80,'eski tur')`, [uid]);
      await query(`INSERT INTO wallet_transactions(user_id, transaction_type, coin_amount, description) VALUES($1,'store_purchase',-120,'normal')`, [uid]);

      // me.routes cüzdan sorgusunun dışlama koşulunun BİREBİR aynısı.
      const hide = [...await hiddenTxTypes(), ...svc.ACTIVITY_TX_TYPES];
      const shown = (await query(
        `SELECT transaction_type FROM wallet_transactions WHERE user_id = $1 AND NOT (transaction_type = ANY($2::text[])) ORDER BY id`,
        [uid, hide])).rows.map((x) => x.transaction_type);
      assert.deepEqual(shown, ['store_purchase'], 'Mali Kayıtlar yalnızca normal hareketi göstermeli; etkinlik türleri gizli');
    } finally { await cleanup(); }
  });

test('Etkinlik İşlemleri paneli: özet ve defter etkinlik turlarını doğru gösterir',
  { skip: DB, timeout: 60000 }, async () => {
    const { query, svc, uid, cleanup } = await setup(1000);
    try {
      await svc.spend(uid, { activity: 'ludo', provider: 'Ludo', amount: 300, txId: 'p1_' + rnd() });
      await svc.spend(uid, { activity: 'ludo', provider: 'Ludo', amount: 100, txId: 'p2_' + rnd() });
      await svc.win(uid, { activity: 'ludo', provider: 'Ludo', amount: 250, txId: 'p3_' + rnd() });

      // admin_activity.routes.js /activity/summary toplamasının çekirdeği.
      const sum = (await query(
        `SELECT COUNT(DISTINCT user_id)::int players,
                COUNT(*) FILTER (WHERE type='spend')::int spend_rounds,
                COUNT(*) FILTER (WHERE type='win')::int win_rounds,
                COALESCE(-SUM(amount) FILTER (WHERE type='spend'),0)::text spent,
                COALESCE(SUM(amount) FILTER (WHERE type='win'),0)::text won,
                COALESCE(SUM(amount),0)::text net
           FROM activity_ledger WHERE user_id = $1 AND activity='ludo'`, [uid])).rows[0];
      assert.equal(sum.players, 1);
      assert.equal(sum.spend_rounds, 2); assert.equal(sum.win_rounds, 1);
      assert.equal(sum.spent, '400'); assert.equal(sum.won, '250');
      assert.equal(sum.net, '-150', 'net = -400 + 250 = -150 (oyuncudan platforma)');
    } finally { await cleanup(); }
  });
