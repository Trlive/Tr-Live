// Web yükleme (/pay) — uygulama ID'si + uygulamaya gelen 6 haneli kod. Gerçek PostgreSQL + gerçek HTTP. Gerçek ödeme yok:
// sipariş USDT yöntemiyle açılır (dışarıya istek gitmez).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skipPg, startPgApp } from './pg_app.js';

process.env.USDT_TRC20_ADDRESS = 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE';

describe('Web yükleme: kodla giriş (PostgreSQL + HTTP)', { skip: skipPg, timeout: 120000 }, () => {
  let app; let owner; let n = 31000000;
  const one = (s, p) => app.one(s, p);
  const person = async () => {
    const id = await app.mkUser(); const pub = String(n += 1);
    await app.q(`UPDATE users SET public_id = $2, country_code = 'AZ', coin_level = 7 WHERE id = $1`, [id, pub]);
    return { id, pub, token: await app.tokenFor(id) };
  };
  const post = (p, body, session) => app.call('POST', `/pay/api/${p}`, { body, headers: session ? { 'X-Pay-Session': session } : {} });
  const me = (session) => app.call('GET', '/pay/api/me', { headers: session ? { 'X-Pay-Session': session } : {} });
  const message = (u) => one(`SELECT body FROM user_notifications WHERE user_id = $1 AND kind = 'team_message' ORDER BY id DESC LIMIT 1`, [u.id]);
  const codeOf = async (u) => /^(\d{6}) – /.exec((await message(u)).body)[1];
  const send = async (u) => { const r = await post('code', { publicId: u.pub }); assert.equal(r.status, 200, JSON.stringify(r.body)); return codeOf(u); };
  const login = async (u) => { const r = await post('login', { publicId: u.pub, code: await send(u) }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.token; };
  const later = (u) => app.q(`UPDATE web_pay_codes SET created_at = created_at - INTERVAL '4 minutes' WHERE user_id = $1`, [u.id]);
  const wrong = (code) => (code === '000000' ? '111111' : '000000');
  const config = (body) => app.call('PUT', '/api/admin/app-config', { token: owner.token, body });
  const mkDealer = async (u) => (await one(`INSERT INTO dealer_accounts(name, owner_user_id, coin_balance, is_active) VALUES($1,$2,2885504,TRUE) RETURNING id`, [`Bayi ${u.pub}`, u.id])).id;

  before(async () => {
    app = await startPgApp('webyukle', { unlockFinance: true });
    const id = await app.mkOwner(); owner = { id, token: await app.tokenFor(id) };
    const { publishBuiltinTemplates } = await import('../src/modules/contracts/contracts.service.js'); await publishBuiltinTemplates();
    assert.equal((await config({ payUsdtEnabled: true })).status, 200);
  });
  after(async () => { await app?.stop(); });

  test('W1 kod uygulamadaki "TR Live Ekibi" sohbetine düşer, rozeti yakar; veritabanında açık durmaz', async () => {
    const u = await person();
    const before0 = (await app.call('GET', '/api/inbox-summary', { token: u.token })).body;
    const code = await send(u);
    const row = await one(`SELECT code_hash FROM web_pay_codes WHERE user_id = $1`, [u.id]);
    assert.match(row.code_hash, /^[0-9a-f]{64}$/); assert.ok(!JSON.stringify(row).includes(code));
    const chat = (await app.call('GET', '/api/announcements?kind=team', { token: u.token })).body.announcements;
    assert.match(chat[0].text, new RegExp(`^${code} – `)); assert.equal(chat[0].kind, 'team');
    const after0 = (await app.call('GET', '/api/inbox-summary', { token: u.token })).body;
    assert.equal(after0.team?.unread ?? after0.team, (before0.team?.unread ?? before0.team) + 1, JSON.stringify(after0));
    const list = (await app.call('GET', '/api/me/notifications', { token: u.token })).body;
    assert.ok(!JSON.stringify(list).includes(code), 'bildirim listesinde ikinci kez görünmez');
    const other = await person();
    assert.ok(!JSON.stringify((await app.call('GET', '/api/announcements?kind=team', { token: other.token })).body).includes(code), 'başkası göremez');
  });

  test('W2 yeni kod 180 saniyede bir; yeni kod eskisini geçersiz kılar; günde en çok 20', async () => {
    const u = await person(); const first = await send(u);
    const again = await post('code', { publicId: u.pub }); assert.equal(again.status, 429); assert.match(again.body.message, /saniye bekleyin/);
    await later(u); const second = await send(u);
    if (first !== second) assert.equal((await post('login', { publicId: u.pub, code: first })).status, 400, 'eski kod geçmez');
    assert.equal((await post('login', { publicId: u.pub, code: second })).status, 200);
    await app.q(`INSERT INTO web_pay_codes(user_id, code_hash, created_at, expires_at, used_at) SELECT $1, repeat('a',64), NOW() - INTERVAL '1 hour', NOW(), NOW() FROM generate_series(1,20)`, [u.id]);
    await later(u); const r = await post('code', { publicId: u.pub }); assert.equal(r.status, 429); assert.match(r.body.message, /çok fazla kod/);
  });

  test('W3 aynı anda istenen iki kodun yalnız biri gider', async () => {
    const u = await person();
    const rs = await Promise.all([1, 2, 3, 4].map(() => post('code', { publicId: u.pub })));
    assert.deepEqual(rs.map((r) => r.status).sort(), [200, 429, 429, 429]);
    assert.equal((await one(`SELECT COUNT(*)::int AS n FROM user_notifications WHERE user_id = $1`, [u.id])).n, 1);
  });

  test('W4 kod en çok 5 kez denenir — aynı anda gelen denemeler de sayılır; sonra doğru kod da geçmez', async () => {
    const u = await person(); const code = await send(u);
    const rs = await Promise.all(Array.from({ length: 12 }, () => post('login', { publicId: u.pub, code: wrong(code) })));
    assert.ok(rs.every((r) => r.status === 400 || r.status === 429)); assert.equal(rs.filter((r) => r.status === 400).length, 5);
    assert.equal((await post('login', { publicId: u.pub, code })).status, 429);
    assert.equal((await one(`SELECT COUNT(*)::int AS n FROM web_pay_sessions WHERE user_id = $1`, [u.id])).n, 0);
  });

  test('W5 kod tek kullanımlıktır (aynı anda iki giriş tek oturum açar); süresi dolan kod geçmez; başkasının ID\'siyle çalışmaz', async () => {
    const u = await person(); const code = await send(u);
    const rs = await Promise.all([1, 2, 3].map(() => post('login', { publicId: u.pub, code })));
    assert.equal(rs.filter((r) => r.status === 200).length, 1, JSON.stringify(rs.map((r) => r.status)));
    const v = await person(); const c2 = await send(v); const w = await person();
    assert.equal((await post('login', { publicId: w.pub, code: c2 })).status, 410, 'kod başka hesapta işe yaramaz');
    await app.q(`UPDATE web_pay_codes SET expires_at = NOW() - INTERVAL '1 second' WHERE user_id = $1`, [v.id]);
    assert.equal((await post('login', { publicId: v.pub, code: c2 })).status, 410);
  });

  test('W6 oturum: kendi hesabını gösterir; süresi dolunca, çıkışta ve hesap kapanınca biter; uygulamaya giriş vermez', async () => {
    const u = await person(); const s = await login(u);
    const r = await me(s); assert.equal(r.status, 200);
    assert.deepEqual([r.body.user.publicId, r.body.user.country, r.body.user.level, r.body.dealer], [u.pub, 'AZ', 7, null]);
    await app.q(`UPDATE users SET hide_country = TRUE WHERE id = $1`, [u.id]); assert.equal((await me(s)).body.user.country, null);
    assert.equal((await app.call('GET', '/api/me', { token: s })).status, 401, 'sayfa oturumu uygulama oturumu değildir');
    for (const bad of [undefined, 'x', 'A'.repeat(43)]) { const e = await me(bad); assert.equal(e.status, 401); assert.equal(e.body.code, 'pay_session'); }
    assert.equal((await one(`SELECT COUNT(*)::int AS n FROM web_pay_sessions WHERE token_hash = $1`, [s])).n, 0, 'anahtar açık saklanmaz');
    await post('logout', {}, s); assert.equal((await me(s)).status, 401);
    await later(u); const s2 = await login(u); await app.q(`UPDATE web_pay_sessions SET expires_at = NOW() - INTERVAL '1 second' WHERE user_id = $1`, [u.id]); assert.equal((await me(s2)).status, 401);
    await later(u); const s3 = await login(u); await app.q(`UPDATE users SET account_status = 'banned' WHERE id = $1`, [u.id]); assert.equal((await me(s3)).status, 401);
  });

  test('W7 sipariş yalnız oturumdaki hesaba açılır: istekteki başka ID yok sayılır; girişsiz sipariş yok', async () => {
    const u = await person(); const v = await person();
    const pack = (await app.call('GET', '/pay/api/config')).body.packages[0];
    assert.ok(pack, 'satışta paket var');
    const none = await post('orders', { publicId: v.pub, provider: 'usdt_trc20', packageId: pack.id }); assert.equal(none.status, 401);
    const s = await login(u);
    const r = await post('orders', { publicId: v.pub, userId: v.id, kind: 'user', provider: 'usdt_trc20', packageId: pack.id }, s);
    assert.equal(r.status, 201, JSON.stringify(r.body)); assert.equal(r.body.order.pay.type, 'crypto');
    const o = await one(`SELECT user_id, buyer_user_id, kind, dealer_id FROM payment_orders WHERE order_no = $1`, [r.body.order.orderNo]);
    assert.deepEqual(o, { user_id: u.id, buyer_user_id: u.id, kind: 'user', dealer_id: null });
    const no = await post('orders', { kind: 'dealer', provider: 'usdt_trc20', packageId: 'x' }, s); assert.equal(no.status, 403, 'bayi olmayan bayi paketi alamaz');
  });

  test('W8 bayi: kendi stoku ve bayi paketleri görünür, sipariş bayi stokuna açılır; bayilik sözleşmesi kaydedilir', async () => {
    const u = await person(); const dealerId = await mkDealer(u); const s = await login(u);
    const d = (await me(s)).body.dealer;
    assert.equal(d.coinBalance, '2885504'); assert.ok(d.packages.length > 0);
    const r = await post('orders', { kind: 'dealer', provider: 'usdt_trc20', packageId: d.packages[0].code }, s);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const o = await one(`SELECT kind, dealer_id, user_id FROM payment_orders WHERE order_no = $1`, [r.body.order.orderNo]);
    assert.deepEqual(o, { kind: 'dealer', dealer_id: dealerId, user_id: u.id });
    for (let i = 0; i < 40 && !(await one(`SELECT 1 AS x FROM contract_acceptances WHERE user_id = $1 AND kind = 'dealer'`, [u.id])); i += 1) await new Promise((x) => { setTimeout(x, 25); });
    assert.ok(await one(`SELECT 1 AS x FROM contract_acceptances WHERE user_id = $1 AND kind = 'dealer'`, [u.id]));
    await app.q(`UPDATE dealer_accounts SET is_active = FALSE WHERE id = $1`, [dealerId]);
    assert.equal((await me(s)).body.dealer, null, 'kapatılan bayi hesabı görünmez');
    assert.equal((await post('orders', { kind: 'dealer', provider: 'usdt_trc20', packageId: d.packages[0].code }, s)).status, 403);
  });

  test('W9 finans kilidi kapalıyken sipariş açılmaz; web yüklemesi panelden kapatılınca kod gitmez', async () => {
    const u = await person(); const s = await login(u); const pack = (await app.call('GET', '/pay/api/config')).body.packages[0];
    await app.q(`UPDATE finance_switches SET value = 'true'::jsonb WHERE key = 'financial_lock'`);
    const { clearFinanceLockCache } = await import('../src/modules/finance/finance_lock.service.js').catch(() => ({}));
    clearFinanceLockCache?.();
    const r = await post('orders', { kind: 'user', provider: 'usdt_trc20', packageId: pack.id }, s);
    assert.equal(r.status, 423, JSON.stringify(r.body));
    await app.q(`UPDATE finance_switches SET value = 'false'::jsonb WHERE key = 'financial_lock'`); clearFinanceLockCache?.();
    assert.equal((await config({ payWebTopupEnabled: false })).status, 200);
    const v = await person(); assert.equal((await post('code', { publicId: v.pub })).status, 409);
    assert.equal((await app.call('GET', '/pay/api/config')).body.enabled, false);
    assert.equal((await config({ payWebTopupEnabled: true })).status, 200);
  });

  test('W10 Bayi Merkezi: bağlı ajans, yönetici, dolar tutarı; "Yükleme" Play sürümünde yalnız sahibin izniyle', async () => {
    const boss = await person(); const u = await person();
    const parent = await mkDealer(boss); const id = await mkDealer(u);
    await app.q(`UPDATE dealer_accounts SET parent_dealer_id = $2 WHERE id = $1`, [id, parent]);
    const agency = (await one(`INSERT INTO agencies(owner_id, name, status, agency_code) VALUES($1,$2,'active','12345678') RETURNING id`, [u.id, `Ajans ${u.pub}`])).id;
    // Biri kur kaydı olan gerçek sipariş (USD'si siparişte saklı), biri kur kaydı olmayan eski sipariş (bugünkü kurla çevrilir).
    const sess = await login(u); const pack = (await me(sess)).body.dealer.packages[0];
    const made = (await post('orders', { kind: 'dealer', provider: 'usdt_trc20', packageId: pack.code }, sess)).body.order;
    await app.q(`UPDATE payment_orders SET status = 'paid', paid_at = NOW() WHERE order_no = $1`, [made.orderNo]);
    const saved = await one(`SELECT price_try::text AS try, usd_ref_cents::int AS usd FROM payment_orders WHERE order_no = $1`, [made.orderNo]);
    assert.ok(saved.usd > 0);
    await app.q(`INSERT INTO payment_orders(order_no, kind, user_id, dealer_id, package_code, coins, price_try, amount_minor, currency, provider, status, expires_at)
                 VALUES($1,'dealer',$2,$3,'x',500000,2300,230000,'TRY','bank','paid',NOW())`, [`TRW${u.pub}`, u.id, id]);
    await app.q(`INSERT INTO dealer_transactions(dealer_id, type, coin_amount) VALUES($1,'stock_purchase',500000),($1,'bonus',10000)`, [id]);
    const get = async (channel) => (await app.call('GET', '/api/dealer/me', { token: u.token, headers: channel ? { 'X-App-Channel': channel } : {} })).body;
    const r = await get();
    assert.equal(r.agency.id, agency); assert.equal(r.agency.role, 'owner'); assert.equal(r.agency.monthDiamonds, '0'); assert.equal(r.agency.agencyCode, '12345678');
    assert.equal(r.manager.name, `Bayi ${boss.pub}`); assert.equal(r.manager.user.publicId, boss.pub); assert.equal(r.dealer.ownerPublicId, u.pub);
    assert.equal(r.webTopup, true, 'doğrudan kurulan uygulamada açık');
    assert.equal((await get('play')).webTopup, false, 'Play sürümünde kapalı gelir');
    assert.equal((await app.call('PUT', '/api/admin/app-config', { token: await app.tokenFor(await app.mkStaff()), body: { dealerWebTopupInPlay: true } })).status, 403, 'yalnız işletme sahibi açar');
    assert.equal((await config({ dealerWebTopupInPlay: true })).status, 200); assert.equal((await get('play')).webTopup, true);
    assert.equal((await config({ dealerWebTopupInPlay: false })).status, 200);
    const s = (await app.call('GET', '/api/dealer/stats', { token: u.token })).body.total;
    assert.deepEqual([s.cashTry, s.cashUsdCents, s.boughtCoins], [(Number(saved.try) + 2300).toFixed(2), saved.usd + Math.round(230000 / 52), '510000'], 'sabit kur 52 TL');
    assert.equal((await app.call('GET', '/api/dealer/me', { token: boss.token })).body.manager, null);
  });

  test('W11 işletme verileri: TR Live\'ın bedelle yüklediği ve ana bayiden bedelle alınan stok da nakit yüklemeye girer; bedelsiz ve gizli kayıtlar girmez', async () => {
    const u = await person(); const id = await mkDealer(u);
    // Bu kayıtları yalnız işletme sahibi yazabilir (finance_guard): işaret aynı işlemde konur.
    await app.q('BEGIN'); await app.q(`SELECT set_config('trlive.finance_actor', $1, true)`, [owner.id]);
    await app.q(`INSERT INTO dealer_transactions(dealer_id, type, coin_amount, price_try) VALUES($1,'credit',1000000,5200),($1,'sub_transfer_in',200000,1040),($1,'credit',50000,NULL),($1,'usd_transfer',30000,NULL),($1,'promo',777000,NULL)`, [id]);
    await app.q('COMMIT');
    const s = (await app.call('GET', '/api/dealer/stats', { token: u.token })).body.total;
    assert.deepEqual([s.cashTry, s.cashUsdCents, s.boughtCoins], ['6240.00', 12000, '1280000'], 'sabit kur 52 TL');
  });
});
