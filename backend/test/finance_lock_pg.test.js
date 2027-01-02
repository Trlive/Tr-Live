// Beta finansal kilidi (v2.189.0, migration 165) — gerçek PostgreSQL + uygulamanın gerçek HTTP uçları.
// Kendi geçici veritabanını kurar (kilit anahtarlarını açıp kapattığı için ortak test veritabanını etkilemez).
//
// Kanıtlanan (talimattaki 10 zorunlu senaryo):
//  L1  kilitliyken Coin satın alma: web siparişi, Google Play doğrulaması, bayi stok talebi → 423, Coin yok
//  L2  kilitliyken para çekme talebi oluşmaz; bekleyen çekim "ödendi" yapılamaz (ret / iptal açık)
//  L3  kilitliyken maaş zamanlayıcıları (ay içi avans, otomatik aktarım) çalışmaz; dönem kapanmaz; elle ödeme 423
//  L4  kilitliyken ajans hakedişi cüzdana yatmaz / "ödendi" yapılamaz (servis + HTTP)
//  L5  kilitliyken Fasulye→bayi aktarımı, bayi satışı ve alt bayiye aktarım yapılamaz
//  L6  PayTR bildirimi kilitliyken 6 kez (eşzamanlı) gelir: "OK", Coin yok, tek bekleyen kaydı; açılışta owner onayı
//      bir kez yazar, sonraki bildirim tekrarı ikinci kez yazmaz
//  L7  değiştirilmiş uygulama: gövdeye / başlığa "kilit kapalı" yazmak sonucu değiştirmez (karar sunucuda)
//  L8  owner olmayan yönetici ve normal kullanıcı anahtarı değiştiremez (403 + denetim kaydı); owner bile kilit
//      anahtarını düz anahtar ucundan değiştiremez, yalnız önizleme + onay kodu ile açar; eski kodla açılış 409
//  L9  kilitleme / açılış bakiyelere ve işlem geçmişine dokunmaz; her değişiklik kim/önce/sonra/gerekçe/2FA ile kayıtlı
//  L10 beta sırasında kazanılan elmas, beta bitince kapanan dönemde maaşa / ajans primine sayılmaz
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import pg from 'pg';

const BASE = process.env.DATABASE_URL;
const skip = !BASE && 'DATABASE_URL yok';
const rnd = () => crypto.randomBytes(4).toString('hex');
const name = `trlive_lock_${process.pid}_${rnd()}_test`;
process.env.JWT_SECRET ||= 'finance-lock-pg-test-secret-0123456789abcdef';
process.env.FIREWALL_ENABLED = 'false';
process.env.NODE_ENV ||= 'test';
process.env.PAYTR_MERCHANT_ID = '100';
process.env.PAYTR_MERCHANT_KEY = 'lock-test-paytr-key';
process.env.PAYTR_MERCHANT_SALT = 'lock-test-paytr-salt';
process.env.PAYTR_TEST_MODE = '1';

describe('Beta finansal kilidi (PostgreSQL + HTTP)', { skip, timeout: 240000 }, () => {
  let admin; let url; let db; let server; let base;
  let svc; let lock; let usd; let payouts; let dealers; let topup; let instant; let transfer; let closeDb;
  const U = {};

  const q = (s, p = []) => db.query(s, p);
  const mkUser = async (role = 'user') => (await q(
    `INSERT INTO users(username, display_name, system_role) VALUES($1,$1,$2) RETURNING id`, ['fl_' + rnd(), role],
  )).rows[0].id;
  const coins = async (id) => (await q(`SELECT coins::text FROM users WHERE id = $1`, [id])).rows[0].coins;
  const sw = async () => Object.fromEntries((await q(`SELECT key, value FROM finance_switches`)).rows.map((r) => [r.key, r.value]));
  const setLockRaw = (locked, beta) => q(
    `UPDATE finance_switches SET value = CASE key WHEN 'financial_lock' THEN $1::jsonb ELSE $2::jsonb END WHERE key IN ('financial_lock','beta_test_mode')`,
    [JSON.stringify(locked), JSON.stringify(beta)],
  );
  let signAccess;
  const tokenFor = async (userId, { mfa = true } = {}) => {
    const sid = (await q(
      `INSERT INTO user_sessions(user_id, refresh_hash, expires_at, mfa_at) VALUES($1, $2, NOW() + INTERVAL '1 day', CASE WHEN $3 THEN NOW() END) RETURNING id`,
      [userId, crypto.randomBytes(32).toString('hex'), mfa],
    )).rows[0].id;
    return signAccess({ id: userId, token_version: 0 }, sid);
  };
  const call = async (method, path, { token, body, headers = {} } = {}) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-App-Version': '9.9.9', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch { /* düz metin */ }
    return { status: r.status, body: json ?? text };
  };
  const locked423 = (r, label) => {
    assert.equal(r.status, 423, `${label}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.code, 'finance_locked', `${label}: appCode`);
  };
  const rejects423 = (p, label) => assert.rejects(p, (e) => e.status === 423 && e.appCode === 'finance_locked', label);

  before(async () => {
    const u = new URL(BASE);
    const adminUrl = new URL(BASE); adminUrl.pathname = '/postgres';
    admin = new pg.Client({ connectionString: adminUrl.toString() });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${name}`);
    u.pathname = `/${name}`;
    url = u.toString();
    const mig = spawnSync(process.execPath, ['src/infrastructure/database/migration_runner.js'], {
      env: { ...process.env, DATABASE_URL: url, MIGRATION_DATABASE_URL: '', MIGRATION_SET_ROLE: '' }, encoding: 'utf8',
    });
    assert.equal(mig.status, 0, `migration başarısız: ${mig.stderr}`);
    db = new pg.Client({ connectionString: url });
    await db.connect();

    U.owner = await mkUser('admin');
    U.admin = await mkUser('admin');
    U.user = await mkUser();
    U.other = await mkUser();
    await q(`UPDATE users SET totp_enabled_at = NOW(), phone_verified_at = NOW() WHERE id = ANY($1::uuid[])`, [[U.owner, U.admin, U.user]]);
    await q(`INSERT INTO finance_owners(user_id) VALUES($1) ON CONFLICT DO NOTHING`, [U.owner]);
    U.pub = String(900000000 + Math.floor(Math.random() * 99999999));
    await q(`UPDATE users SET public_id = $2 WHERE id = $1`, [U.user, U.pub]);
    U.dealer = (await q(`INSERT INTO dealer_accounts(name, owner_user_id, coin_balance) VALUES('Bayi', $1, 1000) RETURNING id`, [U.other])).rows[0].id;

    process.env.DATABASE_URL = url;
    delete process.env.FINANCE_DATABASE_URL;
    process.env.OWNER_USER_IDS = U.owner;
    ({ signAccess } = await import('../src/modules/users/sessions.service.js'));
    svc = await import('../src/modules/admin/finance_lock_admin.service.js');
    lock = await import('../src/modules/finance/finance_lock.service.js');
    usd = await import('../src/modules/wallet/usd_wallet.service.js');
    payouts = await import('../src/modules/wallet/payouts.service.js');
    dealers = await import('../src/modules/dealers/dealers.service.js');
    topup = await import('../src/modules/dealers/dealer_topup.service.js');
    instant = await import('../src/modules/wallet/instant_salary.service.js');
    transfer = await import('../src/modules/wallet/salary_transfer.service.js');
    ({ closeDb } = await import('../src/infrastructure/database/database.js'));
    const { app } = await import('../src/app.js');
    await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
    base = `http://127.0.0.1:${server.address().port}`;
    U.tOwner = await tokenFor(U.owner);
    U.tAdmin = await tokenFor(U.admin);
    U.tUser = await tokenFor(U.user);
  });

  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    await db?.end().catch(() => {});
    await closeDb?.().catch(() => {});
    if (admin) {
      await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`).catch(() => {});
      await admin.end();
    }
  });

  test('kurulum: migration 165 kilidi ve beta modunu AÇIK kurar; bütün işlemler kapalı', async () => {
    const s = await sw();
    assert.equal(s.financial_lock, true);
    assert.equal(s.beta_test_mode, true);
    const st = await lock.financeLockState();
    assert.deepEqual(Object.values(st.ops), Object.keys(lock.FIN_OPS).map(() => false));
  });

  test('L1: kilitliyken Coin satın alma (web, Google Play, bayi stok talebi) → 423, Coin yok', async () => {
    const pub = U.pub;
    const before0 = await coins(U.user);
    // Web yükleme: girişsiz sipariş yok (401); uygulamaya gelen kodla girince sipariş kilit yüzünden açılmaz (423).
    const webOrder = (headers) => call('POST', '/pay/api/orders', { headers, body: { provider: 'paytr', packageId: 'c7000' } });
    assert.equal((await webOrder({})).status, 401, 'girişsiz web siparişi');
    assert.equal((await call('POST', '/pay/api/code', { body: { publicId: pub } })).status, 200);
    const msg = (await q(`SELECT body FROM user_notifications WHERE user_id = $1 AND kind = 'team_message' ORDER BY id DESC LIMIT 1`, [U.user])).rows[0].body;
    const web = await call('POST', '/pay/api/login', { body: { publicId: pub, code: /^(\d{6}) /.exec(msg)[1] } });
    assert.equal(web.status, 200, JSON.stringify(web.body));
    locked423(await webOrder({ 'X-Pay-Session': web.body.token }), 'web siparişi');
    // Paket kataloğu mali korumalı (finance_guard): kurulum owner işaretiyle yapılır.
    await q('BEGIN');
    await q(`SELECT set_config('trlive.finance_actor', $1, true)`, [U.owner]);
    await q(`INSERT INTO coin_packages(coins, price_cents, currency, play_product_id) VALUES(7000, 4299, 'TRY', 'fl_coins_7000')`);
    await q('COMMIT');
    locked423(await call('POST', '/api/billing/play/verify', { token: U.tUser, body: { productId: 'fl_coins_7000', purchaseToken: 'x'.repeat(40) } }), 'Google Play');
    // Mağaza da kapalı görünür: Coin verilmeyecek bir ödeme kullanıcıya hiç yaptırılmaz (denetim F-03).
    process.env.GOOGLE_PLAY_SERVICE_ACCOUNT = JSON.stringify({ client_email: 'test@example.test', private_key: '-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----\n' });
    const shop = await call('GET', '/api/billing/play/products', { token: U.tUser });
    assert.deepEqual([shop.status, shop.body.enabled, shop.body.products], [200, false, []]);
    await setLockRaw(false, false);
    const open = await call('GET', '/api/billing/play/products', { token: U.tUser });
    assert.deepEqual([open.body.enabled, open.body.products.map((x) => x.productId)], [true, ['fl_coins_7000']]);
    await setLockRaw(true, true);
    delete process.env.GOOGLE_PLAY_SERVICE_ACCOUNT;
    assert.equal(await coins(U.user), before0);
    assert.equal((await q(`SELECT COUNT(*)::int AS n FROM payment_orders`)).rows[0].n, 0, 'sipariş açılmadı');
    assert.equal((await q(`SELECT COUNT(*)::int AS n FROM play_purchases`)).rows[0].n, 0, 'satın alma kaydı yok');
    await rejects423(topup.createTopupRequest(db, { dealerUserId: U.other, dealerId: U.dealer, packageCode: 'x' }), 'bayi stok talebi');
  });

  test('L2: kilitliyken çekim talebi oluşmaz; bekleyen çekim ödenemez; ret açık', async () => {
    // Gerçek defter yoluyla (kilitten bağımsız yardımcılar): 50$ maaş + kilitten ÖNCE açılmış 10$'lık bekleyen çekim.
    const w = crypto.randomUUID();
    await q('BEGIN');
    await usd.creditUsd(db, { userId: U.user, cents: 5000n, type: 'salary', note: 'test maaşı' });
    await usd.debitUsd(db, { userId: U.user, cents: 1000n, type: 'withdraw_request', refType: 'usd_withdrawal', refId: w, actorId: U.user });
    await q(`INSERT INTO usd_withdrawals(id, user_id, amount_cents, method, account, status) VALUES($1,$2,1000,'IBAN','x','pending')`, [w, U.user]);
    await q('COMMIT');
    locked423(await call('POST', '/api/usd/withdrawals', { token: U.tUser, body: { amountCents: 2000, method: 'IBAN', account: 'TR00 0000 0000 0000 0000 0000 00 Ali Veli' } }), 'çekim talebi');
    await rejects423(usd.payWithdrawal(U.owner, w, 'ödeme'), 'bekleyen çekim ödenemez');
    assert.equal((await q(`SELECT status FROM usd_withdrawals WHERE id = $1`, [w])).rows[0].status, 'pending');
    assert.equal((await q(`SELECT usd_cents::text FROM users WHERE id = $1`, [U.user])).rows[0].usd_cents, '4000', 'bakiye aynı');
    U.pendingWithdrawal = w;
  });

  test('L3: kilitliyken maaş zamanlayıcıları çalışmaz, dönem kapanmaz, elle maaş yatırma 423', async () => {
    await q(`UPDATE agency_settings SET instant_salary_enabled = TRUE, salary_auto_transfer = TRUE WHERE id = 1`);
    assert.deepEqual(await instant.runInstantSalary({ full: true }), { skipped: 'finans kilidi' });
    const day2 = new Date(Date.UTC(2027, 0, 2, 9));
    const auto = await transfer.runAutoTransfer({ now: day2 });
    assert.equal(auto.skipped, true);
    assert.equal(auto.reason, 'finans kilidi');
    await rejects423(payouts.closePeriod({ adminId: U.owner, periodKey: '2025-01' }), 'dönem kapanışı');
    assert.equal((await q(`SELECT COUNT(*)::int AS n FROM payout_periods`)).rows[0].n, 0);
    await rejects423(usd.adminAdjust(U.owner, { userId: U.user, cents: 100, note: 'deneme' }), 'elle Fasulye yatırma');
    await q(`UPDATE agency_settings SET instant_salary_enabled = FALSE, salary_auto_transfer = FALSE WHERE id = 1`);
  });

  test('L4: kilitliyken ajans hakedişi yatırılamaz / ödendi yapılamaz (servis + HTTP)', async () => {
    const c = db;
    await rejects423(usd.creditStatement(c, 'agency', { id: crypto.randomUUID() }, U.owner), 'ajans hakedişi cüzdana');
    await rejects423(usd.creditStatement(c, 'host', { id: crypto.randomUUID() }, U.owner), 'yayıncı maaşı cüzdana');
    locked423(await call('POST', `/api/admin/statements/agency/${crypto.randomUUID()}/pay`, { token: U.tOwner, body: {} }), 'ajans "ödendi"');
    locked423(await call('POST', `/api/admin/payouts/${crypto.randomUUID()}/pay-all`, { token: U.tOwner, body: { kind: 'agency' } }), 'toplu ödendi');
  });

  test('L5: kilitliyken Fasulye→bayi, bayi satışı ve alt bayiye aktarım yapılamaz', async () => {
    locked423(await call('POST', '/api/usd/dealer-transfers', { token: U.tUser, body: { dealerId: U.dealer, amountCents: 1000 } }), 'Fasulye→bayi');
    locked423(await call('POST', '/api/usd/coin-exchanges', { token: U.tUser, body: { amountCents: 1000 } }), 'Fasulye→Coin');
    await rejects423(dealers.dealerSell(db, { dealerId: U.dealer, userId: U.user, coins: 100n, actorId: U.other }), 'bayi satışı');
    const sub = (await q(`INSERT INTO dealer_accounts(name, parent_dealer_id, coin_balance) VALUES('Alt', $1, 0) RETURNING id`, [U.dealer])).rows[0].id;
    await rejects423(dealers.transferToSub(db, { parentId: U.dealer, subId: sub, coins: 10n, actorId: U.other }), 'alt bayiye aktarım');
    assert.equal((await q(`SELECT coin_balance::text FROM dealer_accounts WHERE id = $1`, [U.dealer])).rows[0].coin_balance, '1000');
    assert.equal((await q(`SELECT usd_cents::text FROM users WHERE id = $1`, [U.user])).rows[0].usd_cents, '4000');
  });

  const sign = (oid, st, total) => crypto.createHmac('sha256', process.env.PAYTR_MERCHANT_KEY)
    .update(`${oid}${process.env.PAYTR_MERCHANT_SALT}${st}${total}`).digest('base64');
  const paytr = (body) => fetch(`${base}/pay/callback/paytr`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body),
  }).then(async (r) => ({ status: r.status, text: await r.text() }));
  const heldEvents = async (no) => (await q(
    `SELECT COUNT(*)::int AS n FROM payment_events e JOIN payment_orders o ON o.id = e.order_id WHERE o.order_no = $1 AND e.kind = 'held_finance_lock'`, [no],
  )).rows[0].n;

  test('L6a: kilitliyken geçerli PayTR bildirimi 6 kez (eşzamanlı): "OK", Coin yok, tek bekleyen kaydı', async () => {
    const no = `TR${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
    await q(
      `INSERT INTO payment_orders(order_no, kind, user_id, package_code, coins, bonus_coins, price_try, amount_minor, currency, provider, status, expires_at)
       VALUES($1,'user',$2,'x',7000,0,42.99,4299,'TRY','paytr','created',NOW() + INTERVAL '30 minutes')`, [no, U.other],
    );
    const body = { merchant_oid: no, status: 'success', total_amount: '4299', payment_amount: '4299', hash: sign(no, 'success', '4299') };
    const before0 = await coins(U.other);
    const rs = await Promise.all(Array.from({ length: 6 }, () => paytr(body)));
    assert.deepEqual(rs.map((r) => [r.status, r.text]), rs.map(() => [200, 'OK']));
    assert.equal(await coins(U.other), before0, 'kilitliyken Coin yazılmadı');
    assert.equal(await heldEvents(no), 1, 'tek bekleyen kaydı');
    assert.equal((await q(`SELECT status FROM payment_orders WHERE order_no = $1`, [no])).rows[0].status, 'created');
    // Owner bile kilitliyken elle yazdıramaz.
    locked423(await call('POST', `/api/admin/payments/orders/${no}/confirm`, { token: U.tOwner, body: {} }), 'kilitliyken owner onayı');
    U.heldOrder = no;
    U.heldBody = body;
    const p = await svc.pendingObligations();
    assert.equal(p.heldOrders.count, 1);
    assert.equal(p.heldOrders.coins, '7000');
  });

  test('L7: değiştirilmiş uygulama: "kilit kapalı" alanları / başlıkları sonucu değiştirmez', async () => {
    const forged = { amountCents: 2000, method: 'IBAN', account: 'TR00 0000 0000 0000 0000 0000 00 Ali Veli', financialLock: false, beta_test_mode: false, betaTestMode: false, financeOpen: true };
    locked423(await call('POST', '/api/usd/withdrawals', {
      token: U.tUser, body: forged, headers: { 'X-Finance-Lock': 'off', 'X-Beta-Test': '0', 'X-App-Version': '99.0.0' },
    }), 'sahte alanlarla çekim');
    // Normal kullanıcı kilit uçlarına giremez.
    const r1 = await call('GET', '/api/admin/fin/lock', { token: U.tUser });
    assert.ok([401, 403, 404].includes(r1.status), `kullanıcı önizleme: ${r1.status}`);
    const r2 = await call('POST', '/api/admin/fin/lock/open', { token: U.tUser, body: { reason: 'aç', confirmToken: 'x' } });
    assert.ok([401, 403, 404].includes(r2.status), `kullanıcı açılış: ${r2.status}`);
    assert.equal((await sw()).financial_lock, true);
  });

  test('L8: owner olmayan anahtar değiştiremez; owner yalnız önizleme kodu ile açar', async () => {
    const auditN = async (action) => (await q(`SELECT COUNT(*)::int AS n FROM financial_audit_logs WHERE action = $1`, [action])).rows[0].n;
    const d0 = await auditN('owner_only_denied');
    for (const [m, p, b] of [
      ['PUT', '/api/admin/fin/switches/fin_purchase', { value: true, reason: 'aç' }],
      ['PUT', '/api/admin/fin/switches/financial_lock', { value: false, reason: 'aç' }],
      ['POST', '/api/admin/fin/lock/open', { reason: 'aç', confirmToken: 'x' }],
      ['POST', '/api/admin/fin/lock/engage', { reason: 'kilit' }],
      ['GET', '/api/admin/fin/lock', undefined],
    ]) {
      const r = await call(m, p, { token: U.tAdmin, body: b });
      assert.equal(r.status, 403, `yönetici ${m} ${p}: ${JSON.stringify(r.body)}`);
    }
    assert.ok((await auditN('owner_only_denied')) >= d0 + 5, 'reddedilen denemeler denetim kaydında');
    // Owner, 2FA'sız oturumla giremez.
    const noMfa = await tokenFor(U.owner, { mfa: false });
    const r0 = await call('GET', '/api/admin/fin/lock', { token: noMfa });
    assert.equal(r0.status, 403);
    assert.equal(r0.body.code, 'mfa_required');
    // Owner kilit anahtarını düz anahtar ucundan değiştiremez.
    const r1 = await call('PUT', '/api/admin/fin/switches/financial_lock', { token: U.tOwner, body: { value: false } });
    assert.equal(r1.status, 403);
    // İşlem anahtarında gerekçe zorunlu.
    const r2 = await call('PUT', '/api/admin/fin/switches/fin_withdraw', { token: U.tOwner, body: { value: false } });
    assert.equal(r2.status, 400);
    assert.equal((await sw()).financial_lock, true, 'hiçbiri kilidi açmadı');
  });

  test('L9 + L6b: önizleme → eski kodla 409 → doğru kodla açılış; bakiye/geçmiş aynı; denetim kaydı; bekleyen ödeme bir kez yazılır', async () => {
    const snap = async () => ({
      users: (await q(`SELECT id, coins::text, diamonds::text, usd_cents::text FROM users ORDER BY id`)).rows,
      wtx: (await q(`SELECT COUNT(*)::int AS n FROM wallet_transactions`)).rows[0].n,
      usdTx: (await q(`SELECT COUNT(*)::int AS n FROM usd_transactions`)).rows[0].n,
      activity: (await q(`SELECT COUNT(*)::int AS n FROM activity_ledger`)).rows[0].n,
      dealers: (await q(`SELECT id, coin_balance::text FROM dealer_accounts ORDER BY id`)).rows,
      wd: (await q(`SELECT id, status FROM usd_withdrawals ORDER BY id`)).rows,
    });
    const s0 = await snap();
    const pv = await call('GET', '/api/admin/fin/lock', { token: U.tOwner });
    assert.equal(pv.status, 200, JSON.stringify(pv.body));
    assert.equal(pv.body.state.locked, true);
    assert.equal(pv.body.obligations.heldOrders.count, 1);
    assert.equal(pv.body.obligations.pendingWithdrawals.count, 1);
    assert.equal(pv.body.ready, true, `hazırlık: ${JSON.stringify(pv.body.checks.filter((c) => !c.ok))}`);
    assert.equal(pv.body.checks.find((c) => c.key === 'providers')?.detail.includes('canlı bağlantı bu kontrolde denenmez'), true, 'sağlayıcı bağlantısı denenmedi diye açıkça yazıyor');

    // Önizlemeden sonra durum değişti (kilitteyken yeni bir ödeme bildirimi geldi) → eski kod reddedilir.
    const extra = `TR${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
    await q(
      `INSERT INTO payment_orders(order_no, kind, user_id, package_code, coins, bonus_coins, price_try, amount_minor, currency, provider, status, expires_at)
       VALUES($1,'user',$2,'x',7000,0,42.99,4299,'TRY','paytr','created',NOW() + INTERVAL '30 minutes')`, [extra, U.user],
    );
    assert.equal((await paytr({ merchant_oid: extra, status: 'success', total_amount: '4299', payment_amount: '4299', hash: sign(extra, 'success', '4299') })).text, 'OK');
    const stale = await call('POST', '/api/admin/fin/lock/open', { token: U.tOwner, body: { reason: 'beta bitti', confirmToken: pv.body.confirmToken, endBeta: true } });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.code, 'preview_stale');
    assert.equal((await sw()).financial_lock, true);
    // Owner bu ödemeyi iade edip siparişi iptal eder (kilitte de serbest: para girişi değil) → bekleyen listeden düşer.
    const cn = await call('POST', `/api/admin/payments/orders/${extra}/cancel`, { token: U.tOwner, body: { note: 'iade edildi' } });
    assert.equal(cn.status, 200, JSON.stringify(cn.body));

    const pv2 = await call('GET', '/api/admin/fin/lock', { token: U.tOwner });
    const op = await call('POST', '/api/admin/fin/lock/open', { token: U.tOwner, body: { reason: 'beta bitti, canlıya geçiş', confirmToken: pv2.body.confirmToken, endBeta: true } });
    assert.equal(op.status, 200, JSON.stringify(op.body));
    assert.equal(op.body.state.locked, false);
    assert.equal(op.body.state.beta, false);
    assert.ok(op.body.state.liveSince, 'gerçek kazanç başlangıcı yazıldı');
    assert.deepEqual(Object.values(op.body.state.ops), Object.keys(lock.FIN_OPS).map(() => true));
    assert.deepEqual(await snap(), s0, 'açılış hiçbir bakiyeye, çekime, bayi stoğuna, işlem kaydına dokunmadı');

    // Denetim: kim / önce / sonra / gerekçe / 2FA
    const logs = (await q(
      `SELECT admin_id, metadata FROM financial_audit_logs WHERE action = 'finance_switch' AND reference_id IN ('financial_lock','beta_test_mode','finance_live_since') ORDER BY created_at`,
    )).rows;
    assert.ok(logs.length >= 3, `denetim satırı: ${logs.length}`);
    for (const l of logs) {
      assert.equal(l.admin_id, U.owner);
      assert.ok('before' in l.metadata && 'after' in l.metadata, 'önce/sonra');
      assert.equal(l.metadata.mfa, true, '2FA işareti');
      assert.ok(l.metadata.reason, 'gerekçe');
    }

    // Bekleyen kart ödemesi: açılıştan sonra owner onayı bir kez yazar.
    const before1 = await coins(U.other);
    const cf = await call('POST', `/api/admin/payments/orders/${U.heldOrder}/confirm`, { token: U.tOwner, body: {} });
    assert.equal(cf.status, 200, JSON.stringify(cf.body));
    assert.equal(BigInt(await coins(U.other)) - BigInt(before1), 7000n);
    const again = await call('POST', `/api/admin/payments/orders/${U.heldOrder}/confirm`, { token: U.tOwner, body: {} });
    assert.equal(again.status, 409, 'ikinci onay reddedilir');
    const rs = await Promise.all(Array.from({ length: 3 }, () => paytr(U.heldBody)));
    assert.deepEqual(rs.map((r) => r.text), ['OK', 'OK', 'OK']);
    assert.equal(BigInt(await coins(U.other)) - BigInt(before1), 7000n, 'bildirim tekrarı ikinci kez yazmadı');
    assert.equal((await q(
      `SELECT COUNT(*)::int AS n FROM wallet_transactions WHERE reference_id = $1 AND transaction_type = 'web_topup'`, [U.heldOrder],
    )).rows[0].n, 1, 'tek cüzdan hareketi');

    // Açıkken işlem anahtarı tek tek kapanır; merkezi kilit yeniden açılınca hepsi kapanır (alt anahtar aşamaz).
    const off = await call('PUT', '/api/admin/fin/switches/fin_withdraw', { token: U.tOwner, body: { value: false, reason: 'çekim geçici kapalı' } });
    assert.equal(off.status, 200);
    locked423(await call('POST', '/api/usd/withdrawals', { token: U.tUser, body: { amountCents: 2000, method: 'IBAN', account: 'TR00 0000 0000 0000 0000 0000 00 Ali Veli' } }), 'tek anahtar kapalı');
    await call('PUT', '/api/admin/fin/switches/fin_withdraw', { token: U.tOwner, body: { value: true, reason: 'çekim açık' } });
    const en = await call('POST', '/api/admin/fin/lock/engage', { token: U.tOwner, body: { reason: 'acil durum provası' } });
    assert.equal(en.status, 200);
    assert.equal(en.body.state.locked, true);
    assert.equal(en.body.state.ops.withdraw, false, 'fin_withdraw açık olsa da merkezi kilit kapatır');
    assert.equal((await sw()).finance_live_since, op.body.state.liveSince, 'tekrar kilitlemek canlı başlangıcını değiştirmez');
    const pv3 = await call('GET', '/api/admin/fin/lock', { token: U.tOwner });
    const op3 = await call('POST', '/api/admin/fin/lock/open', { token: U.tOwner, body: { reason: 'prova bitti', confirmToken: pv3.body.confirmToken } });
    assert.equal(op3.status, 200);
  });

  test('L10: beta sırasında kazanılan elmas, beta bitince kapanan dönemde maaşa / ajans primine sayılmaz', async () => {
    // Canlıya geçiş 2025-03-02 00:00 (TR) olarak kabul edilir: A'nın hediyesi beta döneminde (1 Mart), B'ninki sonra.
    await q(`INSERT INTO finance_switches(key, value) VALUES('finance_live_since', to_jsonb('2025-03-01T21:00:00.000Z'::text))
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
    await setLockRaw(false, false);
    const L1 = (await q(`SELECT diamonds FROM host_pay_levels WHERE level = 1`)).rows[0].diamonds;
    const agOwner = await mkUser(); const sender = await mkUser();
    const agency = (await q(`INSERT INTO agencies(name, owner_id, status, approved_at) VALUES($1,$2,'active','2025-01-01') RETURNING id`, ['Ajans ' + rnd(), agOwner])).rows[0].id;
    const room = (await q(`INSERT INTO rooms(name, owner_id) VALUES('sesli', $1) RETURNING id`, [agOwner])).rows[0].id;
    const at = (d, h) => new Date(Date.UTC(2025, 2, d, h - 3)).toISOString();
    const hA = await mkUser(); const hB = await mkUser();
    for (const h of [hA, hB]) {
      await q(`INSERT INTO broadcasters(user_id, agency_id, status, approved_at, joined_agency_at) VALUES($1,$2,'approved','2025-01-01','2025-01-01')`, [h, agency]);
      for (let d = 3; d < 27; d += 1) await q(`INSERT INTO mic_sessions(user_id, room_id, started_at, ended_at) VALUES($1,$2,$3,$4)`, [h, room, at(d, 10), at(d, 14)]);
      await q(`UPDATE users SET diamonds = $2, coins = 0 WHERE id = $1`, [h, String(L1)]);
    }
    const gift = (to, d) => q(
      `INSERT INTO gift_transactions(room_id, sender_id, receiver_id, quantity, coin_amount, diamond_amount, receiver_agency_id, created_at)
       VALUES($1,$2,$3,1,$4,$4,$5,$6)`, [room, sender, to, String(L1), agency, at(d, 12)],
    );
    await gift(hA, 1); // beta
    await gift(hB, 10); // canlı
    const res = await payouts.closePeriod({ adminId: U.owner, periodKey: '2025-03' });
    assert.ok(res.hostStatements >= 1);
    const st = async (uid) => (await q(`SELECT salary_cents::text, consumed_diamonds::text FROM host_statements WHERE user_id = $1`, [uid])).rows[0];
    const a = await st(hA); const b = await st(hB);
    assert.ok(b && BigInt(b.salary_cents) > 0n, `canlı dönemde kazanan maaş alır: ${JSON.stringify(b)}`);
    assert.ok(!a || a.salary_cents === '0', `beta kazancı maaş doğurmaz: ${JSON.stringify(a)}`);
    assert.ok(!a || a.consumed_diamonds === '0', 'beta elması kota olarak düşülmedi');
    const ag = (await q(`SELECT COALESCE(SUM(owner_cents),0)::text AS c FROM agency_statements WHERE agency_id = $1`, [agency])).rows[0].c;
    const agB = (await q(`SELECT COALESCE(SUM(agency_cents),0)::text AS c FROM host_pay_levels WHERE level = 1`)).rows[0].c;
    assert.ok(BigInt(ag) <= BigInt(agB), `ajans primi yalnız canlı kazanandan: ${ag} ≤ ${agB}`);
    assert.equal((await q(`SELECT usd_cents::text FROM users WHERE id = $1`, [hA])).rows[0].usd_cents, '0', 'A için çekilebilir bakiye doğmadı');
  });
});
