// Aynı anda gelen işlemler ve yarıda kalan adımlar — gerçek PostgreSQL + gerçek HTTP uçları, kendi geçici veritabanında.
//  K1 maaş tablosunu "varsayılana dön" ile değiştirmek de para döngüsü denetiminden geçer
//  K2 yayıncıyı ajanstan çıkarma / askıya alma, aynı anda kabul edilen transferle birbirini kilitlemez
//  K3 aynı ürünü aynı anda iki kişi hediye ederse alıcının süresi toplanır (iki ayrı satır oluşmaz)
//  K4 zamanlanmış bayi teslimi, aynı kişilere giden başka bir işlemle birbirini kilitlemez
//  K5 roket patlaması da öyle: ödüller geri alınmaz
//  K6 eşleşmeyen USDT transferi yönetime bir kez düşer
//  K7 kaybedilen ters ibrazda yarıda kalan hesap kapatma yeniden istenebilir; Coin iki kez geri alınmaz
//  K8 Google iadeleri: açılıştan ve hatadan sonraki ilk tur 29 gün, sonrakiler 2 gün geriye bakar
//  K9 duyuru silme ve afiş açma/kapama denetim kaydına yazılır
//  K10 süresi dolan oyun masası, çok sayıda açık masanın arkasında kalmaz
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import pg from 'pg';
import { skipPg, startPgApp, rnd } from './pg_app.js';

describe('Kilit sırası ve yarıda kalan işlemler (PostgreSQL + HTTP)', { skip: skipPg, timeout: 120000 }, () => {
  let app; let db; let ownerId; let own; let adm;
  const clients = [];
  /** Ayrı bir bağlantı: aynı anda çalışan ikinci işlemi elle yürütür. */
  const other = async () => { const c = new pg.Client({ connectionString: app.url }); await c.connect(); clients.push(c); return c; };
  const as = (token) => (method, path, body, headers) => app.call(method, path, { token, body, headers });
  const coins = async (id) => (await app.one(`SELECT coins::text AS c FROM users WHERE id = $1`, [id])).c;
  /** Bizim bağlantının dışında bir oturum satır kilidi bekleyene kadar durur (yarışın kurulduğu an). */
  const waiting = async (ms = 5000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if ((await app.one(`SELECT COUNT(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)).n > 0) return true;
      await new Promise((r) => { setTimeout(r, 20); });
    }
    return false;
  };
  /** İki kullanıcı, kimlik sırasına göre [küçük, büyük]. */
  const pair = async () => [await app.mkUser(), await app.mkUser()].sort((a, b) => (a < b ? -1 : 1));

  before(async () => {
    process.env.USDT_TRC20_ADDRESS = 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE';
    app = await startPgApp('kilit', { unlockFinance: true });
    db = await import('../src/infrastructure/database/database.js');
    ownerId = await app.mkOwner();
    own = as(await app.tokenFor(ownerId));
    adm = as(await app.tokenFor(await app.mkStaff()));
  });
  after(async () => { for (const c of clients) await c.end().catch(() => {}); await app?.stop(); });

  test('K1 varsayılana dönmek para döngüsü açamaz', async () => {
    const { DEFAULT_PAY_LEVELS } = await import('../src/modules/admin/admin.shared.js');
    const { presetLevels, PAY_PLANS } = await import('../src/modules/payroll/pay_presets.js');
    const { payLevelJson, cheapestDiamondsPerUsd } = await import('../src/modules/payroll/paytable.rules.js');
    for (const kind of ['audio', 'video']) {
      const r = await own('PUT', '/api/admin/pay-levels', { kind, levels: presetLevels(DEFAULT_PAY_LEVELS, PAY_PLANS.B, kind).map(payLevelJson) });
      assert.equal(r.status, 200, `${kind}: ${JSON.stringify(r.body)}`);
    }
    // Kayıtlı tabloya göre güvenli, varsayılan tabloya göre döngü açan bir kur: ikisinin tam ortası.
    const config = async () => (await import('../src/modules/payroll/agency_metrics.service.js')).loadPayConfig(app.q);
    const saved = await config();
    const [safe, loose] = [cheapestDiamondsPerUsd(saved.levels, saved.videoLevels), cheapestDiamondsPerUsd(DEFAULT_PAY_LEVELS, saved.videoLevels)].map(Number);
    assert.ok(loose < safe, `varsayılan tablo daha cömert: ${loose} < ${safe}`);
    const rate = Math.floor((loose + safe) / 2);
    const up = await own('PUT', '/api/admin/app-config', { usdCoinsPerUsd: rate });
    assert.equal(up.status, 200, JSON.stringify(up.body));
    const before = (await app.q(`SELECT * FROM host_pay_levels ORDER BY level`)).rows;
    const r = await own('POST', '/api/admin/pay-levels/reset', { kind: 'audio' });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.deepEqual((await app.q(`SELECT * FROM host_pay_levels ORDER BY level`)).rows, before, 'tablo değişmedi');
    assert.equal((await own('PUT', '/api/admin/app-config', { usdCoinsPerUsd: 4000 })).status, 200);
    const ok = await own('POST', '/api/admin/pay-levels/reset', { kind: 'audio' });
    assert.equal(ok.status, 200, `olağan kurda çalışır: ${JSON.stringify(ok.body)}`);
  });

  test('K2 ajanstan çıkarma ve askıya alma, transfer kabulüyle kilitlenmez', async () => {
    const mkAgency = async (ownerUser) => (await app.one(
      `INSERT INTO agencies(name, owner_id, status, approved_at) VALUES($1,$2,'active',NOW()) RETURNING id`, [`Ajans ${rnd()}`, ownerUser],
    )).id;
    const [o1, o2] = [await app.mkUser(), await app.mkUser()];
    const [a1, a2] = [await mkAgency(o1), await mkAgency(o2)];
    const { applyTransfer } = await import('../src/modules/agencies/agency_ops.service.js');
    const agencyCall = as(await app.tokenFor(o1));
    for (const [what, go] of [
      ['çıkarma', (host) => agencyCall('POST', `/api/agencies/${a1}/broadcasters/${host}/remove`, {})],
      ['askı', (host) => adm('POST', `/api/admin/broadcasters/${host}/status`, { status: 'suspended' })],
    ]) {
      const host = await app.mkUser();
      await app.q(`INSERT INTO broadcasters(user_id, agency_id, status, joined_agency_at) VALUES($1,$2,'approved',NOW())`, [host, a1]);
      const t = (await app.q(
        `INSERT INTO agency_transfers(user_id, from_agency_id, to_agency_id, kind, status) VALUES($1,$2,$3,'transfer','pending_source') RETURNING *`, [host, a1, a2],
      )).rows[0];
      // Kaynak ajansın kabulü: önce transfer satırı kilitli.
      const c = await other();
      await c.query('BEGIN');
      await c.query(`SELECT id FROM agency_transfers WHERE id = $1 FOR UPDATE`, [t.id]);
      const pending = go(host);
      assert.equal(await waiting(), true, `${what}: istek kilitte bekliyor`);
      const applied = await applyTransfer(c, t).then(() => 'tamam', (e) => e.code ?? e.message);
      await c.query(applied === 'tamam' ? 'COMMIT' : 'ROLLBACK');
      const r = await pending;
      assert.equal(applied, 'tamam', `${what}: transfer kabulü karşılıklı beklemeye düşmedi`);
      assert.notEqual(r.status, 409, `${what}: ${JSON.stringify(r.body)}`);
      assert.ok(r.status < 500, `${what}: ${r.status}`);
    }
  });

  test('K3 aynı anda iki hediye tek satırda toplanır', async () => {
    const item = (await app.one(
      `INSERT INTO store_items(category, name, image_url, price_coins, duration_days, is_active) VALUES('frame',$1,'/x.png',100,7,TRUE) RETURNING id`, [`Çerçeve ${rnd()}`],
    )).id;
    const to = await app.mkUser();
    const senders = await Promise.all(Array.from({ length: 4 }, () => app.mkUser()));
    await app.q(`UPDATE users SET coins = 1000 WHERE id = ANY($1::uuid[])`, [senders]);
    const calls = await Promise.all(senders.map(async (s) => as(await app.tokenFor(s))));
    const res = await Promise.all(calls.map((c) => c('POST', '/api/store/buy', { itemId: item, toUserId: to })));
    for (const r of res) assert.equal(r.status, 200, JSON.stringify(r.body));
    const rows = (await app.q(`SELECT EXTRACT(EPOCH FROM (expires_at - NOW())) / 86400 AS d FROM inventory_items WHERE user_id = $1`, [to])).rows;
    assert.equal(rows.length, 1, 'tek envanter satırı');
    assert.ok(Math.abs(Number(rows[0].d) - 28) < 0.1, `4 × 7 gün: ${rows[0].d}`);
    for (const s of senders) assert.equal(await coins(s), '900');
  });

  test('K4 zamanlanmış bayi teslimi kimlik sırasıyla kilitler', async () => {
    const { deliverScheduled } = await import('../src/modules/dealers/dealers.service.js');
    const [low, high] = await pair();
    const dealer = (await app.one(`INSERT INTO dealer_accounts(name, owner_user_id) VALUES($1,$2) RETURNING id`, [`Bayi ${rnd()}`, await app.mkUser()])).id;
    // Teslim sırası kimlik sırasının TERSİ: önce büyük kimlik.
    for (const [u, min] of [[high, 10], [low, 5]]) {
      await app.q(`INSERT INTO dealer_transactions(dealer_id, user_id, coin_amount, type, status, deliver_at) VALUES($1,$2,500,'sale','scheduled', NOW() - $3 * INTERVAL '1 minute')`, [dealer, u, min]);
    }
    const c = await other(); // hediye / Coin gönderme gibi: küçük kimlik, sonra büyük
    await c.query('BEGIN');
    await c.query(`SELECT 1 FROM users WHERE id = $1 FOR UPDATE`, [low]);
    const run = db.tx((x) => deliverScheduled(x)).then((r) => r.length, (e) => e.code ?? e.message);
    assert.equal(await waiting(), true);
    const second = await c.query(`SELECT 1 FROM users WHERE id = $1 FOR UPDATE`, [high]).then(() => 'tamam', (e) => e.code);
    await c.query(second === 'tamam' ? 'COMMIT' : 'ROLLBACK');
    assert.deepEqual([second, await run], ['tamam', 2]);
    assert.deepEqual([await coins(low), await coins(high)], ['500', '500']);
  });

  test('K5 roket patlaması kazananları kimlik sırasıyla kilitler', async () => {
    const svc = await import('../src/modules/rooms/rocket.service.js');
    const [low, high] = await pair();
    const room = (await app.one(`INSERT INTO rooms(name, owner_id) VALUES('Roket', $1) RETURNING id`, [await app.mkUser()])).id;
    await app.q(`UPDATE rocket_levels SET target = 1000 WHERE level = 1`);
    await app.q(`DELETE FROM rocket_rewards`);
    await app.q(`INSERT INTO rocket_rewards(level, slot, kind, coins, sort_order) VALUES(1,'mvp','coin',500,0),(1,'pool','coin',50,1)`);
    // MVP (ilk yazılan ödül) büyük kimlik; ikinci sıradaki küçük kimlik havuzdan alır.
    await svc.addRocketFuel({ roomId: room, txId: crypto.randomUUID(), senderId: low, amount: 200n });
    const c = await other();
    await c.query('BEGIN');
    await c.query(`SELECT 1 FROM users WHERE id = $1 FOR UPDATE`, [low]);
    const boom = svc.addRocketFuel({ roomId: room, txId: crypto.randomUUID(), senderId: high, amount: 800n }).then((r) => r.boomed.length, (e) => e.code ?? e.message);
    assert.equal(await waiting(), true);
    const second = await c.query(`SELECT 1 FROM users WHERE id = $1 FOR UPDATE`, [high]).then(() => 'tamam', (e) => e.code);
    await c.query(second === 'tamam' ? 'COMMIT' : 'ROLLBACK');
    assert.deepEqual([second, await boom], ['tamam', 1]);
    assert.deepEqual([await coins(low), await coins(high)], ['50', '500']);
  });

  test('K6 eşleşmeyen USDT transferi bir kez düşer', async () => {
    const { runUsdtWatcher } = await import('../src/modules/payments/payments.service.js');
    const { USDT_TRC20_CONTRACT } = await import('../src/modules/payments/payments.rules.js');
    const txid = crypto.randomBytes(32).toString('hex');
    const fetchImpl = async () => ({ ok: true, json: async () => ({ data: [{
      transaction_id: txid, from: 'TGonderen', to: process.env.USDT_TRC20_ADDRESS, value: '7654321', block_timestamp: Date.now(),
      token_info: { address: USDT_TRC20_CONTRACT, decimals: 6 },
    }] }) });
    // İzleyici, bekleyen USDT siparişi varken çalışır (tutarı bu transferi tutmayan bir sipariş).
    const u = await app.mkUser();
    await app.q(
      `INSERT INTO payment_orders(order_no, kind, provider, user_id, package_code, coins, amount_minor, currency, price_try, expires_at)
       VALUES($1,'user','usdt_trc20',$2,'x',100,1111111,'USDT',10,NOW() + INTERVAL '1 hour')`, [`TR${crypto.randomBytes(8).toString('hex').toUpperCase()}`, u],
    );
    for (let i = 0; i < 3; i++) assert.equal((await runUsdtWatcher({ fetchImpl })).credited, 0);
    assert.equal((await app.one(`SELECT COUNT(*)::int AS n FROM payment_events WHERE data->>'txid' = $1`, [txid])).n, 1);
  });

  test('K7 yarıda kalan hesap kapatma yeniden istenir; Coin bir kez geri alınır', async () => {
    const disp = await import('../src/modules/finance/disputes.service.js');
    const { suspendUser } = await import('../src/modules/users/ban.service.js');
    const { settle } = await import('../src/modules/payments/payments.service.js');
    const paid = async () => {
      const u = await app.mkUser();
      const no = `TR${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
      await app.q(
        `INSERT INTO payment_orders(order_no, kind, provider, user_id, package_code, coins, amount_minor, currency, price_try, expires_at)
         VALUES($1,'user','bank',$2,'x',7000,10000,'TRY',100,NOW() + INTERVAL '1 hour')`, [no, u],
      );
      await settle({ orderNo: no, provider: 'bank', providerRef: `DEKONT-${rnd()}`, source: 'admin' });
      const d = await disp.openDispute(ownerId, { orderNo: no, kind: 'chargeback', providerRef: `cb-${rnd()}` });
      return { u, id: d.dispute.id };
    };
    const status = async (u) => (await app.one(`SELECT account_status FROM users WHERE id = $1`, [u])).account_status;

    const a = await paid();
    // Hesap kapatma adımı patlar (sunucu kesintisi): sonuç kaydı ve Coin geri alımı kesinleşmiştir.
    await assert.rejects(disp.decideDispute(ownerId, a.id, { outcome: 'lost' }, { suspend: async () => { throw new Error('kesinti'); } }), /kesinti/);
    assert.deepEqual([await coins(a.u), await status(a.u)], ['0', 'active']);
    await disp.decideDispute(ownerId, a.id, { outcome: 'lost' }, { suspend: suspendUser });
    assert.equal(await status(a.u), 'banned', 'yaptırım bu kez uygulandı');
    assert.equal(await coins(a.u), '0');
    const claw = (await app.one(`SELECT COUNT(*)::int AS n FROM wallet_transactions WHERE user_id = $1 AND coin_amount = -7000`, [a.u])).n;
    assert.equal(claw, 1, 'Coin bir kez geri alındı');
    await assert.rejects(disp.decideDispute(ownerId, a.id, { outcome: 'lost' }, { suspend: suspendUser }), (e) => e.status === 409);
    // Elle açılan hesap, aynı karar tekrar basılınca yeniden kapatılmaz.
    await app.q(`UPDATE users SET account_status = 'active', banned_until = NULL, ban_reason = NULL WHERE id = $1`, [a.u]);
    await assert.rejects(disp.decideDispute(ownerId, a.id, { outcome: 'lost' }, { suspend: suspendUser }), (e) => e.status === 409);
    assert.equal(await status(a.u), 'active');

    // Lehe dönüş, aynı anda gelen Coin yüklemesinin borç mahsubuyla kilitlenmez (ikisi de önce bakiye satırını kilitler).
    const b = await paid();
    await app.q(`UPDATE users SET coins = 0 WHERE id = $1`, [b.u]);
    await app.q(`INSERT INTO wallet_transactions(user_id, transaction_type, coin_amount, description) VALUES($1,'gift_sent',-7000,'test')`, [b.u]);
    await disp.decideDispute(ownerId, b.id, { outcome: 'lost' }, { suspend: suspendUser });
    const c = await other();
    await c.query('BEGIN');
    await c.query(`SELECT coins FROM users WHERE id = $1 FOR UPDATE`, [b.u]);
    const won = disp.decideDispute(ownerId, b.id, { outcome: 'won', evidenceRef: 'belge' }, { suspend: suspendUser }).then((x) => x.status, (e) => e.code ?? e.message);
    assert.equal(await waiting(), true);
    const off = await disp.offsetCoinDebt(c, b.u, { refType: 'test', refId: rnd() }).then(() => 'tamam', (e) => e.code ?? e.message);
    await c.query(off === 'tamam' ? 'COMMIT' : 'ROLLBACK');
    assert.deepEqual([off, await won], ['tamam', 'won']);
  });

  test('K8 Google iadeleri: kesintiden sonra 29 gün geriye bakılır', async () => {
    const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
    process.env.GOOGLE_PLAY_SERVICE_ACCOUNT = JSON.stringify({ client_email: 'test@ornek.iam.gserviceaccount.com', private_key: privateKey, token_uri: 'https://oauth2.googleapis.com/token' });
    const { playMaintenance } = await import('../src/modules/payments/play_billing.service.js');
    const real = globalThis.fetch;
    const days = []; let fail = false;
    globalThis.fetch = async (url, opt) => {
      const u = String(url);
      if (u.includes('oauth2.googleapis.com')) return Response.json({ access_token: 'x', expires_in: 3600 });
      if (u.includes('voidedpurchases')) {
        days.push(Math.round((Date.now() - Number(new URL(u).searchParams.get('startTime'))) / 86400e3));
        return fail ? new Response('{}', { status: 503 }) : Response.json({ voidedPurchases: [] });
      }
      return real(url, opt);
    };
    try {
      await playMaintenance(); await playMaintenance();
      fail = true; await playMaintenance();
      fail = false; await playMaintenance(); await playMaintenance();
    } finally { globalThis.fetch = real; delete process.env.GOOGLE_PLAY_SERVICE_ACCOUNT; }
    assert.deepEqual(days, [29, 2, 2, 29, 2]);
  });

  test('K9 duyuru silme ve afiş açma/kapama kayda geçer', async () => {
    const an = (await app.one(`INSERT INTO announcements(kind, title, body) VALUES('team','Silinecek','x') RETURNING id`)).id;
    assert.equal((await adm('DELETE', `/api/admin/announcements/${an}`)).status, 200);
    const b = (await app.one(`INSERT INTO banners(title, image_url) VALUES('Afiş','/uploads/x.png') RETURNING id`)).id;
    assert.equal((await adm('PATCH', `/api/admin/banners/${b}`, { active: false })).status, 200);
    const rows = (await app.q(`SELECT action, metadata FROM financial_audit_logs WHERE action IN ('announcement_delete','banner_update') ORDER BY action`)).rows;
    assert.deepEqual(rows.map((r) => [r.action, r.metadata.title ?? r.metadata.active]), [['announcement_delete', 'Silinecek'], ['banner_update', false]]);
  });

  test('K10 süresi dolan masa, açık masaların arkasında kalmaz', async () => {
    const { sweep } = await import('../src/modules/game_center/sessions.service.js');
    const game = (await app.one(`SELECT id FROM gc_games ORDER BY created_at LIMIT 1`)).id;
    const host = await app.mkUser();
    // Her odada tek açık masa olabilir: 229 açık masa önce, süresi dolan masa en son yazılır.
    const rooms = (await app.q(`INSERT INTO rooms(name, owner_id) SELECT 'Masa ' || g, $1 FROM generate_series(1, 230) g RETURNING id`, [host])).rows.map((r) => r.id);
    const table = (list, until) => app.q(
      `INSERT INTO gc_sessions(game_id, game_version, mode, host_id, room_id, status, economy, result_source, min_players, max_players, expires_at)
       SELECT $1, 1, 'room', $2, r, 'waiting', 'free', 'server', 2, 4, NOW() + $4::interval FROM unnest($3::uuid[]) r RETURNING id`, [game, host, list, until],
    );
    await table(rooms.slice(1), '1 hour');
    const old = (await table([rooms[0]], '-1 minute')).rows[0].id;
    await sweep();
    assert.equal((await app.one(`SELECT status FROM gc_sessions WHERE id = $1`, [old])).status, 'cancelled', 'ilk turda kapandı');
  });
});
