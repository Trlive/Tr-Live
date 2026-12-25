// Coin üretimi ve mali yetki yalnız işletme sahibinde — gerçek PostgreSQL + gerçek HTTP uçları, kendi geçici veritabanında.
//  O1 yönetici, etkinliğe imza anahtarı koyarak ya da anahtarlı etkinliği açarak Coin üretemez; kapatabilir
//  O2 sahibin kurduğu imzalı sağlayıcı ucu eskisi gibi çalışır (sözleşme değişmedi)
//  O3 şanslı havuza Coin eklemek: yalnız sahip, aynı istek iki kez eklemez
//  O4 Fasulye çekimini "ödendi" yapmak: yalnız sahip; ret her yöneticiye açık
//  O5 bayi paketi, ödeme yöntemi, kademe, kampanya: yalnız sahip; eski ve yeni değer kayda geçer
//  O6 yöneticinin bayi stoğundan satış ucu yok
//  O7 Coin ödüllü roket seviyesinin hedefi de yalnız sahibin; Coin'siz seviyeyi yönetici ayarlar
//  O8 mutabakat özeti panelin okuduğu alan adlarıyla gelir ("Fark var" yalnız gerçekten fark varsa)
//  O9 şifre sıfırlamayı taşıyan kanallar (e-posta sunucusu, telefon doğrulama projesi) yalnız sahibin
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skipPg, startPgApp, rnd } from './pg_app.js';

describe('Mali yetki yalnız işletme sahibinde (PostgreSQL + HTTP)', { skip: skipPg, timeout: 120000 }, () => {
  let app; let ownerId; let adminId; let ownerT; let adminT;
  const as = (token) => (method, path, body, headers) => app.call(method, path, { token, body, headers });
  let own; let adm;
  const denied = async (r, what) => { assert.equal(r.status, 403, `${what}: ${r.status} ${JSON.stringify(r.body)}`); };
  const audits = async (action) => (await app.q(`SELECT * FROM financial_audit_logs WHERE action = $1 ORDER BY created_at`, [action])).rows;

  before(async () => {
    app = await startPgApp('owneronly', { unlockFinance: true });
    ownerId = await app.mkOwner();
    adminId = await app.mkStaff();
    [ownerT, adminT] = [await app.tokenFor(ownerId), await app.tokenFor(adminId)];
    [own, adm] = [as(ownerT), as(adminT)];
  });
  after(() => app?.stop());

  test('O1 yönetici etkinlik anahtarıyla Coin üretemez', async () => {
    const link = 'https://oyun.ornek.com/?t={token}';
    await denied(await adm('POST', '/api/admin/activities', { title: 'Oyun', linkUrl: link, appSecret: 'yonetici-anahtari', enabled: true }), 'anahtarlı kayıt');
    assert.equal(Number((await app.one(`SELECT COUNT(*) AS n FROM activity_items WHERE app_secret <> ''`)).n), 0);
    const plain = await adm('POST', '/api/admin/activities', { title: 'Sade', linkUrl: link, enabled: true });
    assert.equal(plain.status, 200, JSON.stringify(plain.body)); // anahtarsız etkinlik yönetici işidir
    await denied(await adm('PATCH', `/api/admin/activities/${plain.body.item.id}`, { appSecret: 'sonradan' }), 'sonradan anahtar');
    // Sahibin kapalı tuttuğu anahtarlı etkinliği yönetici açamaz; adını değiştirebilir, açık olanı kapatabilir, anahtarı silebilir.
    const mine = await own('POST', '/api/admin/activities', { title: 'Sağlayıcı', linkUrl: link, appSecret: 'sahip-anahtari', enabled: false });
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    const id = mine.body.item.id;
    await denied(await adm('PATCH', `/api/admin/activities/${id}`, { enabled: true }), 'anahtarlıyı açmak');
    assert.equal((await adm('PATCH', `/api/admin/activities/${id}`, { title: 'Sağlayıcı 2', enabled: false })).status, 200);
    assert.equal((await own('PATCH', `/api/admin/activities/${id}`, { enabled: true })).status, 200);
    assert.equal((await adm('PATCH', `/api/admin/activities/${id}`, { title: 'Sağlayıcı 3', enabled: true })).status, 200, 'açık olanı aynen kaydetmek serbest');
    assert.equal((await adm('PATCH', `/api/admin/activities/${id}`, { enabled: false })).status, 200);
    assert.equal((await adm('PATCH', `/api/admin/activities/${id}`, { appSecret: '' })).body.item.hasSecret, false);
    assert.equal((await audits('owner_only_denied')).length, 3);
    assert.ok((await audits('activity_coin_key')).length >= 3);
  });

  test('O2 sahibin kurduğu imzalı sağlayıcı ucu çalışır', async () => {
    const { providerSign } = await import('../src/modules/games/activities.routes.js');
    const r = await own('POST', '/api/admin/activities', { title: 'Sağlayıcı', linkUrl: 'https://oyun.ornek.com/?t={token}', appSecret: 'sahip-anahtari', enabled: true });
    const id = r.body.item.id;
    const player = await app.mkUser();
    await app.q(`UPDATE users SET coins = 1000 WHERE id = $1`, [player]);
    await app.q(`INSERT INTO activity_access(user_id) VALUES($1)`, [player]);
    const launch = await app.call('POST', `/api/activities/${id}/launch`, { token: await app.tokenFor(player), body: {} });
    assert.equal(launch.status, 200, JSON.stringify(launch.body));
    const token = new URL(launch.body.url).searchParams.get('t');
    const move = async (orderId, amount, secret = 'sahip-anahtari') => {
      const ts = Math.floor(Date.now() / 1000);
      return (await app.call('POST', `/api/activity-provider/${id}/balance`, { body: { token, orderId, amount, ts, sign: providerSign(secret, { activityId: id, ts, token, orderId, amount }) } })).body;
    };
    assert.equal((await move('a1', '-300')).data.balance, '700');
    assert.equal((await move('a2', '50')).data.balance, '750');
    assert.equal((await move('a2', '50')).data.balance, '750'); // tekrar
    assert.equal((await move('a3', '50', 'baska-anahtar')).code, 1001);
    assert.equal(String((await app.one(`SELECT coins FROM users WHERE id = $1`, [player])).coins), '750');
  });

  test('O3 şanslı havuz: yalnız sahip, tek kez', async () => {
    const gift = await app.one(`INSERT INTO gifts(name, coin_price, diamond_value, category) VALUES('Şans', 100, 10, 'lucky') RETURNING id`).catch(() => null)
      ?? await app.one(`SELECT id FROM gifts WHERE category = 'lucky' LIMIT 1`);
    const path = `/api/admin/lucky-pools/${gift.id}/seed`;
    await denied(await adm('POST', path, { pool: 'jackpot', coins: '100000000' }), 'havuz');
    const k = { 'Idempotency-Key': `seed-${rnd()}${rnd()}` };
    for (let i = 0; i < 2; i++) assert.equal((await own('POST', path, { pool: 'jackpot', coins: '5000' }, k)).status, 200);
    const p = await app.one(`SELECT seeded, jackpot_balance FROM lucky_pools WHERE gift_id = $1`, [gift.id]);
    assert.equal(BigInt(p.seeded) / 10000n, 5000n);
    assert.equal((await audits('lucky_pool_seed')).length, 1);
  });

  test('O4 çekimi yalnız sahip öder', async () => {
    const u = await app.mkUser();
    const wd = async () => (await app.one(
      `INSERT INTO usd_withdrawals(user_id, amount_cents, method, account) VALUES($1, 2000, 'IBAN', 'TR000000000000000000000000') RETURNING id`, [u],
    )).id;
    const [a, b] = [await wd(), await wd()];
    await denied(await adm('POST', `/api/admin/usd/withdrawals/${a}/pay`, {}), 'çekim ödemesi');
    assert.equal((await app.one(`SELECT status FROM usd_withdrawals WHERE id = $1`, [a])).status, 'pending');
    const paid = await own('POST', `/api/admin/usd/withdrawals/${a}/pay`, {});
    assert.equal(paid.status, 200, JSON.stringify(paid.body));
    assert.equal((await adm('POST', `/api/admin/usd/withdrawals/${b}/reject`, { note: 'IBAN hatalı' })).status, 200);
  });

  test('O5 bayi paketi, ödeme yöntemi, kademe ve kampanya', async () => {
    const before0 = JSON.stringify((await app.q(`SELECT * FROM dealer_packages ORDER BY code`)).rows);
    const pkg = { coins: '1000', priceTry: 10, listTry: 12, label: 'Deneme' };
    const camp = { title: 'Deneme', appliesTo: 'dealer', bonusBps: 5000, minPriceTry: '0', startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 864e5).toISOString() };
    const method = (await own('POST', '/api/admin/dealer-shop/methods', { name: 'Kart', urlTemplate: 'https://odeme.ornek.com/?t={price}' })).body.method;
    const c1 = await own('POST', '/api/admin/payments/campaigns', camp);
    assert.equal(c1.status, 201, JSON.stringify(c1.body));
    for (const [m, p, b] of [
      ['PUT', '/api/admin/dealer-shop/packages/TEST_1K', { ...pkg, priceTry: 0 }], ['DELETE', '/api/admin/dealer-shop/packages/TEST_1K'],
      ['POST', '/api/admin/dealer-shop/methods', { name: 'Sahte', urlTemplate: 'https://baska.ornek.com/' }],
      ['PATCH', `/api/admin/dealer-shop/methods/${method.id}`, { urlTemplate: 'https://baska.ornek.com/' }], ['DELETE', `/api/admin/dealer-shop/methods/${method.id}`],
      ['PUT', '/api/admin/payments/tiers', { tiers: [{ name: 'x', minTry: '0', bonusBps: 3000 }] }],
      ['POST', '/api/admin/payments/campaigns', camp], ['PATCH', `/api/admin/payments/campaigns/${c1.body.id}`, { bonusBps: 4000 }], ['DELETE', `/api/admin/payments/campaigns/${c1.body.id}`],
    ]) await denied(await adm(m, p, b), `${m} ${p}`);
    assert.equal(JSON.stringify((await app.q(`SELECT * FROM dealer_packages ORDER BY code`)).rows), before0);
    assert.equal((await app.one(`SELECT url_template FROM dealer_pay_methods WHERE id = $1`, [method.id])).url_template, 'https://odeme.ornek.com/?t={price}');
    // Yönetici ekranı görür.
    assert.equal((await adm('GET', '/api/admin/dealer-shop')).status, 200);
    assert.equal((await adm('GET', '/api/admin/payments/incentives')).status, 200);
    // Sahip değiştirir; eski ve yeni değer kayıtta.
    assert.equal((await own('PUT', '/api/admin/dealer-shop/packages/TEST_1K', pkg)).status, 200);
    assert.equal((await own('PUT', '/api/admin/dealer-shop/packages/TEST_1K', { ...pkg, priceTry: 11 })).status, 200);
    const log = (await audits('dealer_package_save')).at(-1);
    assert.deepEqual([log.admin_id, Number(log.metadata.before.price_try), Number(log.metadata.after.price_try)], [ownerId, 10, 11]);
    assert.equal((await own('DELETE', '/api/admin/dealer-shop/packages/TEST_1K')).status, 200);
    assert.equal((await audits('dealer_package_delete')).length, 1);
    assert.equal((await own('PATCH', `/api/admin/dealer-shop/methods/${method.id}`, { badge: 'Yeni' })).body.method.badge, 'Yeni');
    assert.equal((await own('DELETE', `/api/admin/dealer-shop/methods/${method.id}`)).status, 200);
    assert.equal((await audits('dealer_pay_method_delete')).length, 1);
    assert.equal((await own('DELETE', `/api/admin/payments/campaigns/${c1.body.id}`)).status, 200);
    assert.equal((await audits('dealer_campaign_close')).length, 1);
    assert.equal(JSON.stringify((await app.q(`SELECT * FROM dealer_packages ORDER BY code`)).rows), before0);
  });

  test('O6 yöneticinin bayi stoğundan satış ucu yok', async () => {
    const u = await app.mkUser();
    const d = await app.one(`INSERT INTO dealer_accounts(name, owner_user_id) VALUES('Bayi', $1) RETURNING id`, [await app.mkUser()]);
    assert.equal((await adm('POST', `/api/admin/dealers/${d.id}/sell`, { userId: u, amount: '10' })).status, 404);
    assert.equal((await own('POST', `/api/admin/dealers/${d.id}/sell`, { userId: u, amount: '10' })).status, 404);
  });

  test('O7 roket hedefi', async () => {
    const sent = (r) => (r.kind === 'coin' ? { kind: 'coin', coins: r.coins } : r.kind === 'wip' ? { kind: 'wip', wipLevel: r.wipLevel, days: r.days } : { storeItemId: r.storeItemId, days: r.days });
    const get = async () => (await own('GET', '/api/admin/rocket/config')).body.levels
      .map((l) => ({ level: l.level, target: l.target, mvp: l.rewards.mvp.map(sent), pool: l.rewards.pool.map(sent) }));
    const body = (l, target, extra = []) => ({ levels: [{ level: l.level, target, mvp: l.mvp, pool: [...l.pool, ...extra] }] });
    const plain = (await get()).find((l) => ![...l.mvp, ...l.pool].some((r) => r.kind === 'coin'));
    assert.ok(plain, 'varsayılan ayarda Coin ödülsüz seviye var');
    const t = Number(plain.target);
    const okAdmin = await adm('PUT', '/api/admin/rocket/config', body(plain, t + 1000));
    assert.equal(okAdmin.status, 200, JSON.stringify(okAdmin.body)); // Coin ödülü yok: yönetici işi
    const coin = [{ kind: 'coin', coins: 500 }];
    await denied(await adm('PUT', '/api/admin/rocket/config', body(plain, t + 1000, coin)), 'Coin ödülü eklemek');
    assert.equal((await own('PUT', '/api/admin/rocket/config', body(plain, t + 1000, coin))).status, 200);
    const now = (await get()).find((l) => l.level === plain.level);
    await denied(await adm('PUT', '/api/admin/rocket/config', body(now, 1000)), 'Coin ödüllü seviyenin hedefini düşürmek');
    assert.equal(Number((await get()).find((l) => l.level === plain.level).target), t + 1000);
    assert.equal((await adm('PUT', '/api/admin/rocket/config', body(now, t + 1000))).status, 200, 'aynı hedefle kaydetmek serbest');
    assert.equal((await own('PUT', '/api/admin/rocket/config', body(now, t))).status, 200);
  });

  test('O8 mutabakat özeti', async () => {
    assert.equal((await own('POST', '/api/admin/finance/reconcile/run', {})).status, 200);
    const r = (await own('GET', '/api/admin/finance/reconcile')).body;
    for (const row of [r.last, r.runs[0]]) {
      assert.deepEqual([typeof row.usersChecked, Number(row.mismatches), Number(row.dealerMismatches)], ['number', 0, 0], JSON.stringify(row));
      assert.ok(row.finishedAt && !Object.keys(row).some((k) => k.includes('_')), JSON.stringify(row));
    }
  });

  test('O9 e-posta sunucusunu ve telefon doğrulama projesini yönetici değiştiremez', async () => {
    const set = { smtpHost: 'smtp.sahip.example', smtpUser: 'sahip', smtpPass: 'gizli-deger', smtpFrom: 'TR Live <bilgi@sahip.example>', firebaseProjectId: 'trlive-sahip' };
    const ok = await own('PUT', '/api/admin/app-config', set);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    for (const patch of [{ smtpHost: 'smtp.baska.example' }, { smtpPass: 'baska' }, { smtpFrom: 'x@baska.example' }, { firebaseProjectId: 'baska-proje' }, { smtpHost: '' }]) {
      await denied(await adm('PUT', '/api/admin/app-config', patch), JSON.stringify(Object.keys(patch)));
    }
    // Panel bütün ayarları birlikte gönderir: değişmeyen (ve maskeli gelen) alanlar yöneticinin başka ayarı kaydetmesini engellemez.
    const all = (await adm('GET', '/api/admin/app-config')).body.config;
    assert.notEqual(all.smtpPass, 'gizli-deger');
    const mixed = await adm('PUT', '/api/admin/app-config', { smtpHost: all.smtpHost, smtpPort: all.smtpPort, smtpPass: all.smtpPass, firebaseProjectId: all.firebaseProjectId, brandIntroSeconds: 3 });
    assert.equal(mixed.status, 200, JSON.stringify(mixed.body));
    assert.equal(mixed.body.config.brandIntroSeconds, 3);
    const now = Object.fromEntries((await app.q(`SELECT key, value FROM app_config WHERE key IN ('smtpHost','smtpPass','firebaseProjectId')`)).rows.map((x) => [x.key, x.value]));
    assert.deepEqual(now, { smtpHost: 'smtp.sahip.example', smtpPass: 'gizli-deger', firebaseProjectId: 'trlive-sahip' });
  });
});
