// Ajans, yayıncı ve sözleşme düzeni (2.199.0): kullanıcı ajansını kendisi kurar, 7 günlük yayıncı daveti, hoş geldin paketi,
// Davet Merkezi. Gerçek PostgreSQL + gerçek HTTP.
import fs from 'node:fs';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skipPg, startPgApp, rnd } from './pg_app.js';

describe('Ajans kurma, davet, sözleşme (PostgreSQL + HTTP)', { skip: skipPg, timeout: 180000 }, () => {
  let app; let owner; let n = 41000000;
  const one = (s, p) => app.one(s, p);
  const q = (s, p) => app.q(s, p);
  const person = async (name) => {
    const id = await app.mkUser(); const pub = String(n += 1);
    await q(`UPDATE users SET public_id = $2, display_name = COALESCE($3, display_name), country_code = 'TR' WHERE id = $1`, [id, pub, name ?? null]);
    return { id, pub, token: await app.tokenFor(id) };
  };
  const call = (u, method, path, body, headers) => app.call(method, path, { token: u.token, body, headers });
  const sha = async (u, kind = 'agency') => (await call(u, 'GET', `/api/contracts/${kind}`)).body.sha256;
  let nameNo = 0;
  const form = async (u, extra = {}) => ({ name: `Ajans ${nameNo += 1}`, email: 'ajans@example.com', countryCode: 'TR', contractSha: await sha(u), ...extra });
  const create = async (u, extra) => call(u, 'POST', '/api/agencies', await form(u, extra));
  const settings = (s) => app.call('PUT', '/api/admin/agency-config', { token: owner.token, body: { settings: s } });
  const config = (body) => app.call('PUT', '/api/admin/app-config', { token: owner.token, body });
  /** Ajansı olan kullanıcı. */
  const boss = async (name) => { const u = await person(name); const r = await create(u); assert.equal(r.status, 201, JSON.stringify(r.body)); return { ...u, agency: r.body.agency }; };
  const invite = (b, ids) => call(b, 'POST', `/api/agency-center/${b.agency.id}/invites`, { ids });
  const cards = async (u) => (await call(u, 'GET', '/api/broadcaster/invites')).body;
  const respond = (u, id, accept = true, extra = {}) => call(u, 'POST', `/api/agency-requests/${id}/respond`, { accept, contract: true, ...extra });
  const join = async (b) => { const u = await person(); assert.equal((await invite(b, u.pub)).body.sent, 1); const r = await respond(u, (await cards(u)).invites[0].id); assert.equal(r.status, 200, JSON.stringify(r.body)); return u; };

  before(async () => {
    app = await startPgApp('ajanskur', { unlockFinance: true });
    const id = await app.mkOwner(); owner = { id, token: await app.tokenFor(id) };
    const { publishBuiltinTemplates } = await import('../src/modules/contracts/contracts.service.js'); await publishBuiltinTemplates();
  });
  after(async () => { await app?.stop(); });

  test('A1 sözleşmeyi okuyan kullanıcı ajansını kendisi kurar: ajans hemen açılır, kodları ve sözleşme kaydı aynı anda yazılır', async () => {
    const u = await person('Kurucu');
    const info = (await call(u, 'GET', '/api/agencies/create-info')).body;
    assert.deepEqual([info.mode, info.canCreate, info.phoneRequired, info.owned, info.application, info.welcomePacks, info.nameMax, info.countryCode], ['auto', true, false, null, null, 20, 10, 'TR']);
    assert.equal((await call(u, 'GET', '/api/agencies/mine')).body.canCreate, true);
    const r = await create(u, { name: 'Yıldızlar', email: ' Yildiz@Example.com ', countryCode: 'az' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.match(r.body.agency.inviteCode, /^[A-HJ-NP-Z2-9]{6}$/); assert.match(r.body.agency.agencyCode, /^[1-9]\d{7}$/);
    const a = await one(`SELECT name, owner_id, status, contact_email, country_code, created_via, approved_by FROM agencies WHERE id = $1`, [r.body.agency.id]);
    assert.deepEqual(a, { name: 'Yıldızlar', owner_id: u.id, status: 'active', contact_email: 'yildiz@example.com', country_code: 'AZ', created_via: 'self', approved_by: null });
    const acc = await one(`SELECT contract_no, via, version, party FROM contract_acceptances WHERE user_id = $1 AND kind = 'agency'`, [u.id]);
    assert.match(acc.contract_no, /^AJS-/); assert.equal(acc.via, 'agency_create'); assert.ok(JSON.stringify(acc.party).includes('Yıldızlar'), 'kayıtta ajansın adı var');
    const mine = (await call(u, 'GET', '/api/agencies/mine')).body; assert.equal(mine.canCreate, false); assert.equal(mine.owned.name, 'Yıldızlar');
    assert.ok(await one(`SELECT 1 AS x FROM user_notifications WHERE user_id = $1 AND title = 'Ajansın kuruldu'`, [u.id]));
    const again = await create(u); assert.equal(again.status, 409); assert.match(again.body.message, /Zaten bir ajansınız var/);
    const list = (await app.call('GET', '/api/admin/agencies?q=Yıldızlar', { token: owner.token })).body;
    const row = (list.agencies ?? list).find((x) => x.id === r.body.agency.id);
    assert.deepEqual([row.contactEmail, row.countryCode, row.inviteCode, row.createdVia], ['yildiz@example.com', 'AZ', r.body.agency.inviteCode, 'self'], 'panelde görünür');
  });

  test('A2 eksik ya da hatalı form, okunmamış ya da değişmiş sözleşme, kullanılan ad ajans açmaz', async () => {
    const u = await person(); const taken = await boss(); const c = await sha(u);
    const cases = [
      [{ name: 'A' }, 400], [{ name: 'OnbirHarfli' }, 400], [{ name: 'TR LIVE' }, 400], [{ name: 'Resmî' }, 400], [{ name: '' }, 400],
      [{ email: 'yok' }, 400], [{ email: '' }, 400], [{ countryCode: 'Turkey' }, 400], [{ countryCode: '' }, 400],
      [{ contractSha: undefined }, 400], [{ contractSha: 'f'.repeat(64) }, 409], [{ inviteCode: 'ZZZ' }, 400], [{ inviteCode: 'ZZZZZZ' }, 404],
      [{ name: taken.agency.name.toUpperCase() }, 409],
    ];
    for (const [x, status] of cases) {
      const r = await call(u, 'POST', '/api/agencies', { name: `Deneme`, email: 'a@example.com', countryCode: 'TR', contractSha: c, ...x });
      assert.equal(r.status, status, `${JSON.stringify(x)} → ${r.status} ${JSON.stringify(r.body)}`);
    }
    assert.equal((await one(`SELECT COUNT(*)::int AS n FROM agencies WHERE owner_id = $1`, [u.id])).n, 0);
    assert.equal((await one(`SELECT COUNT(*)::int AS n FROM contract_acceptances WHERE user_id = $1`, [u.id])).n, 0, 'ajans açılmadıysa kabul kaydı da yok');
    assert.equal((await app.call('POST', '/api/agencies', { body: {} })).status, 401);
  });

  test('A3 aynı anda gönderilen beş istekten yalnız bir ajans çıkar', async () => {
    const u = await person(); const c = await sha(u);
    const rs = await Promise.all([1, 2, 3, 4, 5].map((i) => call(u, 'POST', '/api/agencies', { name: `Hızlı ${i}`, email: 'a@example.com', countryCode: 'TR', contractSha: c })));
    assert.deepEqual(rs.map((r) => r.status).sort(), [201, 409, 409, 409, 409]);
    assert.equal((await one(`SELECT COUNT(*)::int AS n FROM contract_acceptances WHERE user_id = $1`, [u.id])).n, 1);
  });

  test('A4 davet koduyla kurulan ajans davet edene bağlanır; 8 haneli ajans kodu da geçer', async () => {
    const b = await boss('Davet Eden'); const one1 = await person(); const two = await person();
    const r1 = await create(one1, { inviteCode: b.agency.inviteCode.toLowerCase() }); const r2 = await create(two, { inviteCode: b.agency.agencyCode });
    for (const r of [r1, r2]) { assert.equal(r.status, 201, JSON.stringify(r.body)); assert.equal((await one(`SELECT referrer_agency_id AS r FROM agencies WHERE id = $1`, [r.body.agency.id])).r, b.agency.id); }
    assert.ok(await one(`SELECT 1 AS x FROM user_notifications WHERE user_id = $1 AND title = 'Davetinle yeni ajans kuruldu'`, [b.id]));
    const center = (await call(b, 'GET', `/api/agency-center/${b.agency.id}/invite-center`)).body;
    assert.equal(center.inviteCode, b.agency.inviteCode); assert.equal(center.invited.length, 2); assert.equal(center.monthDiamonds, '0'); assert.deepEqual(center.topAgencies, []);
    assert.deepEqual([center.rewards.todayCents, center.rewards.yesterdayCents, center.rewards.monthCents, center.rewards.lastMonthCents], ['0', '0', '0', '0']);
  });

  test('A5 telefon doğrulaması açıkken: doğrulanmamış hesap ajans kuramaz ve daveti kabul edemez; doğrulayınca geçer', async () => {
    const b = await boss(); const u = await person(); const v = await person();
    await invite(b, v.pub); const card = (await cards(v)).invites[0];
    assert.equal((await config({ firebaseProjectId: 'deneme-proje', firebaseApiKey: 'AIzaSyA-0123456789012345678901234567890' })).status, 200);
    try {
      assert.equal((await call(u, 'GET', '/api/agencies/create-info')).body.phoneRequired, true);
      const r = await create(u); assert.equal(r.status, 428, JSON.stringify(r.body)); assert.equal(r.body.code, 'phone_required');
      assert.equal((await cards(v)).phoneRequired, true);
      const p = await respond(v, card.id); assert.equal(p.status, 428); assert.equal(p.body.code, 'phone_required'); assert.match(p.body.message, /telefon numaranızı bağlayın/);
      assert.equal((await one(`SELECT status FROM agency_requests WHERE id = $1`, [card.id])).status, 'pending', 'davet durur');
      await q(`UPDATE users SET phone_verified_at = NOW() WHERE id = ANY($1)`, [[u.id, v.id]]);
      assert.equal((await create(u)).status, 201); assert.equal((await respond(v, card.id)).status, 200);
    } finally { assert.equal((await config({ firebaseProjectId: '', firebaseApiKey: '' })).status, 200); }
  });

  test('A6 panel "onaylı": başvuru olur, yönetici onaylayınca ajans yazılan bilgilerle açılır; "kapalı": kurulamaz', async (t) => {
    t.after(() => settings({ selfCreateMode: 'auto' }));
    assert.equal((await settings({ selfCreateMode: 'review' })).status, 200);
    const u = await person(); const r = await create(u, { name: 'Onaylık', email: 'onay@example.com', countryCode: 'AZ' });
    assert.equal(r.status, 202, JSON.stringify(r.body)); assert.equal(r.body.application.name, 'Onaylık');
    assert.equal((await one(`SELECT COUNT(*)::int AS n FROM agencies WHERE owner_id = $1`, [u.id])).n, 0);
    assert.equal((await create(u)).status, 409, 'ikinci başvuru olmaz');
    const info = (await call(u, 'GET', '/api/agencies/create-info')).body; assert.equal(info.canCreate, false); assert.equal(info.application.name, 'Onaylık');
    assert.equal((await call(u, 'GET', '/api/agencies/mine')).body.canCreate, true, 'menüde durumu görmeye devam eder');
    const apps = (await app.call('GET', '/api/admin/agency-applications?status=pending', { token: owner.token })).body;
    const x = (apps.applications ?? apps).find((k) => k.id === r.body.application.id);
    assert.deepEqual([x.email, x.countryCode, x.source], ['onay@example.com', 'AZ', 'self']);
    const ok = await app.call('POST', `/api/admin/agency-applications/${x.id}/decide`, { token: owner.token, body: { approve: true } });
    assert.ok(ok.status < 300, JSON.stringify(ok.body));
    const a = await one(`SELECT status, contact_email, country_code, created_via, invite_code, agency_code FROM agencies WHERE owner_id = $1`, [u.id]);
    assert.deepEqual([a.status, a.contact_email, a.country_code, a.created_via], ['active', 'onay@example.com', 'AZ', 'self']); assert.ok(a.agency_code);
    assert.equal((await settings({ selfCreateMode: 'off' })).status, 200);
    const v = await person(); assert.equal((await create(v)).status, 403); assert.equal((await call(v, 'GET', '/api/agencies/mine')).body.canCreate, false);
    assert.equal((await settings({ selfCreateMode: 'baska' })).status, 400); assert.equal((await settings({ selfCreateMode: 'auto' })).status, 200);
  });

  test('D1 tek kutuya yazılan ID listesi: her ID\'nin sonucu ayrı döner; yinelenen atılır; özel ID de geçer', async () => {
    const b = await boss(); const x = await person('Ayşe'); const y = await person('Veli'); const z = await person(); const other = await join(await boss());
    await q(`INSERT INTO special_ids(user_id, special_id, expires_at) VALUES($1,'777777',NOW() + INTERVAL '1 day')`, [z.id]);
    const r = await invite(b, `${x.pub}, ${y.pub};777777 ; ${x.pub},99999999;${b.pub},${other.pub}`);
    assert.equal(r.status, 201, JSON.stringify(r.body)); assert.equal(r.body.sent, 3);
    const by = Object.fromEntries(r.body.results.map((k) => [k.id, k]));
    assert.equal(r.body.results.length, 6); assert.equal(by[x.pub].name, 'Ayşe'); assert.equal(by['777777'].ok, true);
    assert.match(by['99999999'].message, /bulunamadı/); assert.match(by[b.pub].message, /Kendinizi/); assert.match(by[other.pub].message, /Herhangi bir ajansta bulunan/);
    assert.match((await invite(b, x.pub)).body.results[0].message, /bekleyen bir davet zaten var/);
    assert.equal((await invite(b, '')).status, 400); assert.equal((await invite(b, Array.from({ length: 21 }, (_, i) => String(50000000 + i)))).status, 400);
    const h = (await call(b, 'GET', `/api/agency-center/${b.agency.id}/invites`)).body;
    assert.equal(h.inviteDays, 7); assert.deepEqual(h.counts, { all: 3, pending: 3 });
  });

  test('D2 davet kartı → Kabul Et: yayıncı olur, yayıncı sözleşmesi aynı anda kaydedilir; geçmişte "katıldı"', async () => {
    const b = await boss('Elif'); const u = await person();
    await invite(b, u.pub); const c = (await cards(u)).invites[0];
    assert.deepEqual([c.state, c.transfer, c.agency.name, c.agency.agencyCode, c.agency.hosts, c.inviter.displayName, c.inviter.publicId], ['pending', false, b.agency.name, b.agency.agencyCode, 0, 'Elif', b.pub]);
    assert.ok(Math.abs(new Date(c.expiresAt) - new Date(c.createdAt) - 7 * 86400e3) < 1000);
    // Davet, mesaj listesindeki "Ajans Mesajı" sohbetine düşer (ajans adı, durum, saat, okunmamış sayısı).
    const chat = async () => (await call(u, 'GET', '/api/inbox-summary')).body;
    const sum = await chat(); assert.equal(sum.agency, 1);
    assert.deepEqual([sum.agencyChat.role, sum.agencyChat.state, sum.agencyChat.agency, sum.agencyChat.at], ['host', 'pending', b.agency.name, c.createdAt]);
    assert.equal((await call(await person(), 'GET', '/api/inbox-summary')).body.agencyChat, null, 'daveti olmayanda satır yok');
    const no = await respond(await person(), c.id); assert.equal(no.status, 403, 'başkasının davetini yanıtlayamaz');
    const r = await respond(u, c.id); assert.equal(r.status, 200, JSON.stringify(r.body));
    const done = await chat(); assert.deepEqual([done.agency, done.agencyChat.state], [0, 'accepted'], 'yanıtlanınca sayı düşer, sohbet listede kalır');
    assert.deepEqual(await one(`SELECT status, agency_id FROM broadcasters WHERE user_id = $1`, [u.id]), { status: 'approved', agency_id: b.agency.id });
    const acc = await one(`SELECT contract_no, via, party FROM contract_acceptances WHERE user_id = $1 AND kind = 'broadcaster'`, [u.id]);
    assert.match(acc.contract_no, /^YAY-/); assert.equal(acc.via, 'agency_invite');
    assert.equal((await cards(u)).invites[0].state, 'joined');
    const h = (await call(b, 'GET', `/api/agency-center/${b.agency.id}/invites?state=joined`)).body; assert.equal(h.invites.length, 1); assert.equal(h.invites[0].user.publicId, u.pub);
    assert.equal((await respond(u, c.id)).status, 404, 'ikinci kez yanıtlanamaz');
    const v = await person(); await invite(b, v.pub); const d = (await cards(v)).invites[0]; assert.equal((await respond(v, d.id, false)).status, 200);
    assert.equal((await cards(v)).invites[0].state, 'rejected'); assert.equal(await one(`SELECT 1 AS x FROM contract_acceptances WHERE user_id = $1`, [v.id]), undefined, 'reddeden sözleşme kabul etmiş sayılmaz');
  });

  test('D3 yedi günü geçen davet: kartta "süresi doldu", kabul 410, zamanlayıcı kapatır; aynı kişi yeniden davet edilebilir', async () => {
    const b = await boss(); const u = await person(); await invite(b, u.pub);
    await q(`UPDATE agency_requests SET created_at = NOW() - INTERVAL '8 days' WHERE user_id = $1`, [u.id]);
    const c = (await cards(u)).invites[0]; assert.equal(c.state, 'expired');
    const r = await respond(u, c.id); assert.equal(r.status, 410); assert.match(r.body.message, /süresi dolmuş/);
    assert.equal((await one(`SELECT status FROM agency_requests WHERE id = $1`, [c.id])).status, 'expired');
    assert.equal(await one(`SELECT 1 AS x FROM broadcasters WHERE user_id = $1`, [u.id]), undefined);
    const v = await person(); await invite(b, v.pub); await q(`UPDATE agency_requests SET created_at = NOW() - INTERVAL '8 days' WHERE user_id = $1`, [v.id]);
    assert.equal((await invite(b, v.pub)).body.sent, 1, 'eski davet yenisini engellemez');
    const { expireBroadcasterInvites } = await import('../src/modules/agencies/agency_ops.service.js');
    const w = await person(); await invite(b, w.pub); await q(`UPDATE agency_requests SET created_at = NOW() - INTERVAL '8 days' WHERE user_id = $1`, [w.id]);
    await expireBroadcasterInvites((s, p) => q(s, p), {});
    assert.equal((await one(`SELECT status FROM agency_requests WHERE user_id = $1`, [w.id])).status, 'expired');
    const h = (await call(b, 'GET', `/api/agency-center/${b.agency.id}/invites`)).body; assert.deepEqual(h.counts, { all: 4, pending: 1, expired: 3 });
  });

  test('D4 engelleyen, yayıncılığı askıda ya da başka ajanstaki kişi davet edilemez; panel izin verirse ajans değiştirme isteği olur', async () => {
    const b = await boss(); const u = await person(); const s = await person(); const first = await boss(); const t = await join(first);
    await q(`INSERT INTO user_blocks(blocker_id, blocked_id) VALUES($1,$2)`, [u.id, b.id]);
    await q(`INSERT INTO broadcasters(user_id, status) VALUES($1,'suspended')`, [s.id]);
    const r = (await invite(b, [u.pub, s.pub, t.pub])).body; assert.equal(r.sent, 0); assert.deepEqual(r.results.map((x) => x.ok), [false, false, false]);
    assert.equal((await settings({ inviteOtherAgency: true })).status, 200);
    try {
      assert.equal((await invite(b, t.pub)).body.sent, 1);
      const c = (await cards(t)).invites[0]; assert.equal(c.transfer, true);
      const ok = await respond(t, c.id); assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.equal(ok.body.transfer, 'pending');
      assert.equal((await one(`SELECT agency_id FROM broadcasters WHERE user_id = $1`, [t.id])).agency_id, first.agency.id, 'eski ajans onaylayana kadar yerinde');
      assert.equal((await cards(t)).invites[0].state, 'transfer');
    } finally { await settings({ inviteOtherAgency: false }); }
  });

  test('D5 asistan: yalnız kendi davetlerini görür; yabancı ajansın hiçbir ucuna erişilemez', async () => {
    const b = await boss(); const as = await person(); const u = await person(); const v = await person();
    const inv = await call(b, 'POST', `/api/agency-center/${b.agency.id}/assistants/invite`, { id: as.pub, percent: 25 });
    assert.ok(inv.status < 300, JSON.stringify(inv.body));
    const a1 = (await call(as, 'GET', '/api/agency-assistant/invites')).body.invites[0];
    assert.ok((await call(as, 'POST', `/api/agency-assistant/invites/${a1.id}/respond`, { accept: true })).status < 300);
    assert.equal((await call(as, 'GET', '/api/agencies/mine')).body.canCreate, false, 'asistana "Ajans Kur" görünmez');
    await invite(b, u.pub); const ra = await call(as, 'POST', `/api/agency-center/${b.agency.id}/invites`, { ids: v.pub }); assert.equal(ra.body.sent, 1, JSON.stringify(ra.body));
    assert.deepEqual((await call(as, 'GET', `/api/agency-center/${b.agency.id}/invites`)).body.invites.map((x) => x.user.publicId), [v.pub]);
    assert.equal((await call(b, 'GET', `/api/agency-center/${b.agency.id}/invites`)).body.invites.length, 2);
    assert.equal((await cards(v)).invites[0].inviter.publicId, as.pub, 'kartta daveti gönderen asistan görünür');
    assert.equal((await call(as, 'POST', `/api/agency-center/${b.agency.id}/welcome-packs`, { id: u.pub })).status, 403);
    const x = await boss(); const p = `/api/agency-center/${b.agency.id}`;
    for (const [m, path, body] of [['GET', '/invites'], ['POST', '/invites', { ids: u.pub }], ['GET', '/welcome-packs'], ['POST', '/welcome-packs', { id: u.pub }], ['POST', '/tasks/new-hosts/claim'], ['GET', '/home'], ['GET', '/earnings'], ['GET', '/invite-center']]) {
      assert.ok([403, 404].includes((await call(x, m, p + path, body)).status), `${m} ${path}`);
    }
  });

  test('H1 hoş geldin paketi: kişiye 7 günlük WIP 10 ve süreli üç eşya verilir, aynı kişiye bir kez, sayı biter; Coin hareketi yok', async () => {
    const b = await boss(); const u = await person(); const url = `/api/agency-center/${b.agency.id}/welcome-packs`;
    const first = (await call(b, 'GET', url)).body; assert.deepEqual([first.total, first.sent, first.remaining, first.days, first.items.length, first.wip], [20, 0, 20, 7, 3, { level: 10, days: 7 }]);
    const r = await call(b, 'POST', url, { id: u.pub }); assert.ok(r.status < 300, JSON.stringify(r.body)); assert.deepEqual([r.body.wip, r.body.wipKept], [true, false]);
    const inv = (await q(`SELECT metadata->>'assetUrl' AS image_url, expires_at, COALESCE(metadata->>'equipped' = 'true', FALSE) AS worn FROM inventory_items WHERE user_id = $1 ORDER BY 1`, [u.id])).rows;
    assert.deepEqual(inv.map((x) => x.image_url), ['style:bubble_sapphire', 'style:entry_sapphire', 'style:frame_sapphire']);
    for (const x of inv) { assert.ok(Math.abs(new Date(x.expires_at) - Date.now() - 7 * 86400e3) < 60e3); assert.equal(x.worn, false, 'WIP 10 görünümü kapanmasın'); }
    const me = (await call(u, 'GET', '/api/wip')).body.wip; assert.equal(me.level, 10); assert.ok(Math.abs(new Date(me.expiresAt) - Date.now() - 7 * 86400e3) < 60e3);
    const note = await one(`SELECT body FROM user_notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`, [u.id]); assert.match(note.body, /7 günlük WIP 10/);
    assert.equal((await call(b, 'POST', url, { id: u.pub })).status, 409); assert.equal((await call(b, 'POST', url, { id: b.pub })).status, 400); assert.equal((await call(b, 'POST', url, { id: '99999999' })).status, 404);
    assert.ok(Math.abs(new Date((await call(u, 'GET', '/api/wip')).body.wip.expiresAt) - Date.now() - 7 * 86400e3) < 60e3, 'reddedilen ikinci paket süreyi uzatmaz');
    assert.equal((await one(`SELECT COUNT(*)::int AS n FROM wallet_transactions WHERE user_id = ANY($1)`, [[u.id, b.id]])).n, 0);
    assert.equal((await settings({ welcomePackCount: 2 })).status, 200);
    const two = await Promise.all([await person(), await person(), await person()].map((p) => call(b, 'POST', url, { id: p.pub })));
    assert.deepEqual(two.map((x) => x.status < 300).sort(), [false, false, true], 'aynı anda gönderilse de sınır aşılmaz');
    assert.equal((await one(`SELECT COUNT(*)::int AS n FROM user_wip w JOIN agency_welcome_packs p ON p.user_id = w.user_id WHERE p.agency_id = $1`, [b.agency.id])).n, 2, 'sınırda kalan kişiye WIP de verilmez');
    assert.equal((await call(b, 'GET', url)).body.remaining, 0); assert.equal((await settings({ welcomePackCount: 20 })).status, 200);
  });

  test('H1b paketteki WIP 10 kişinin kendi üyeliğini silmez: düşük üyeliğin süresi saklanır ve geri gelir, yüksek üyelik değişmez, panelden kapanır', async () => {
    const { restorePausedWip } = await import('../src/modules/users/wip_pause.service.js');
    const b = await boss(); const url = `/api/agency-center/${b.agency.id}/welcome-packs`;
    const wipOf = async (u) => (await call(u, 'GET', '/api/wip')).body.wip;
    const days = (w) => (new Date(w.expiresAt) - Date.now()) / 86400e3;
    const near = (x, y) => assert.ok(Math.abs(x - y) < 0.01, `${x} ~ ${y}`);
    // Parayla WIP 5 alan kişi.
    const u = await person(); await q(`UPDATE users SET coins = 5000000 WHERE id = $1`, [u.id]);
    const plan = await one(`SELECT id, duration_days FROM wip_plans WHERE level = 5 AND is_active ORDER BY duration_days DESC LIMIT 1`);
    assert.equal((await call(u, 'POST', '/api/wip/purchase', { planId: plan.id })).status, 200);
    const coins = (await one(`SELECT coins::text FROM users WHERE id = $1`, [u.id])).coins;
    assert.ok((await call(b, 'POST', url, { id: u.pub })).status < 300);
    let w = await wipOf(u); assert.equal(w.level, 10); near(days(w), 7);
    assert.ok((await q(`SELECT body FROM user_notifications WHERE user_id = $1`, [u.id])).rows.some((x) => /WIP 5 üyeliğinin kalan süresi saklandı/.test(x.body)));
    assert.equal(await restorePausedWip(), 0, 'hediye sürerken geri dönmez'); assert.equal((await wipOf(u)).level, 10);
    // İkinci ajansın paketi hediye süresini uzatır; saklanan süre değişmez.
    const b2 = await boss(); assert.ok((await call(b2, 'POST', `/api/agency-center/${b2.agency.id}/welcome-packs`, { id: u.pub })).status < 300);
    w = await wipOf(u); assert.equal(w.level, 10); near(days(w), 14);
    // Hediye bitmek üzere: üyeliksiz an kalmadan WIP 5'e döner, kalan günler tam gelir, iki kez verilmez.
    await q(`UPDATE user_wip SET expires_at = NOW() + INTERVAL '30 seconds' WHERE user_id = $1`, [u.id]);
    assert.deepEqual((await Promise.all([restorePausedWip(), restorePausedWip()])).sort(), [0, 1]);
    w = await wipOf(u); assert.equal(w.level, 5); near(days(w), plan.duration_days);
    assert.equal((await one(`SELECT coins::text FROM users WHERE id = $1`, [u.id])).coins, coins, 'Coin hareketi yok');
    // Daha yüksek üyelik (SWIP) düşmez; gönderene söylenir.
    const s = await person(); await q(`INSERT INTO user_wip(user_id, level, starts_at, expires_at) VALUES($1, 11, NOW(), NOW() + INTERVAL '3 days')`, [s.id]);
    const r = await call(b, 'POST', url, { id: s.pub }); assert.deepEqual([r.body.wip, r.body.wipKept], [false, true]); w = await wipOf(s); assert.equal(w.level, 11); near(days(w), 3);
    // Yönetici üyeliği kaldırırsa saklanan süre de geri gelmez.
    const k = await person(); await q(`INSERT INTO user_wip(user_id, level, starts_at, expires_at) VALUES($1, 3, NOW(), NOW() + INTERVAL '20 days')`, [k.id]);
    assert.ok((await call(b, 'POST', url, { id: k.pub })).status < 300);
    assert.equal((await app.call('DELETE', `/api/admin/users/${k.id}/wip`, { token: owner.token })).status, 200);
    await q(`UPDATE user_wip SET expires_at = NOW() WHERE user_id = $1`, [k.id]); assert.equal(await restorePausedWip(), 0); assert.equal(await wipOf(k), null);
    // Panelden kapatılınca paket yalnız eşya verir ve eşyalar takılır.
    assert.equal((await settings({ welcomePackWipDays: 31 })).status, 400); assert.equal((await settings({ welcomePackWipDays: 0 })).status, 200);
    const z = await person(); assert.equal((await call(b, 'GET', url)).body.wip, null); assert.ok((await call(b, 'POST', url, { id: z.pub })).status < 300);
    assert.equal(await wipOf(z), null); assert.equal((await one(`SELECT COUNT(*)::int AS n FROM inventory_items WHERE user_id = $1 AND metadata->>'equipped' = 'true'`, [z.id])).n, 3);
    assert.equal((await settings({ welcomePackWipDays: 7 })).status, 200);
  });

  test('D5 Ara: isimle ve ID ile kişi bulunur, durumu görünür; gizli ve engelli kişi sızmaz', async () => {
    const tag = `Zümrüt${rnd()}`; const b = await boss(); const url = `/api/agency-center/${b.agency.id}/people`;
    const find = async (u, text) => call(u, 'GET', `${url}?q=${encodeURIComponent(text)}`);
    const x = await person(`${tag} Bir`); const y = await person(`${tag} İki`); const other = await person(`${tag} Üç`);
    let r = await find(b, tag.toLocaleUpperCase('tr').slice(0, 1) + tag.slice(1, 9)); assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.people.map((p) => p.publicId).sort(), [x.pub, y.pub, other.pub]); assert.deepEqual(r.body.people[0].host, null);
    assert.ok(!JSON.stringify(r.body).match(/phone|email|coins|token/i), 'kişisel bilgi dönmez');
    r = await find(b, x.pub); assert.deepEqual([r.body.people[0].publicId, r.body.people[0].exact, r.body.people[0].displayName], [x.pub, true, `${tag} Bir`]);
    // Türkçe harfsiz yazılan ad da bulunur (Zümrüt → zumrut); baştaki @ sorun olmaz.
    for (const text of [tag.replaceAll('ü', 'u').toLowerCase(), `@${tag.toUpperCase()}`]) assert.equal((await find(b, text)).body.people.length, 3, text);
    // Birden çok ID: bulunanlar ve bulunamayanlar ayrı.
    r = await find(b, `${x.pub}, ${y.pub}; 99999999`); assert.deepEqual(r.body.people.map((p) => p.publicId).sort(), [x.pub, y.pub]); assert.deepEqual(r.body.missing, ['99999999']);
    // Durumlar: davet bekliyor, ajansta, başka ajansta, paket gönderildi, kendisi.
    await invite(b, x.pub); assert.equal((await find(b, x.pub)).body.people[0].invited, true);
    await respond(x, (await cards(x)).invites[0].id); r = (await find(b, x.pub)).body.people[0]; assert.deepEqual([r.host, r.invited], ['mine', false]);
    const b2 = await boss(); assert.equal((await call(b2, 'GET', `/api/agency-center/${b2.agency.id}/people?q=${x.pub}`)).body.people[0].host, 'other');
    await call(b, 'POST', `/api/agency-center/${b.agency.id}/welcome-packs`, { id: y.pub }); assert.equal((await find(b, y.pub)).body.people[0].packed, true);
    assert.equal((await find(b, b.pub)).body.people[0].self, true);
    // Gizli kullanıcı isimle çıkmaz; tam ID yazılınca adı ve fotoğrafı gizli gelir. Engelleyen kişi hiç çıkmaz.
    await q(`UPDATE users SET is_hidden = TRUE, avatar_url = '/media/gizli.webp' WHERE id = $1`, [y.id]);
    assert.ok(!(await find(b, tag)).body.people.some((p) => p.id === y.id)); r = (await find(b, y.pub)).body.people[0];
    assert.deepEqual([r.displayName, r.avatarUrl, r.publicId], ['Gizli Kullanıcı', null, y.pub]);
    await q(`INSERT INTO user_blocks(blocker_id, blocked_id) VALUES($1,$2)`, [other.id, b.id]); assert.equal((await find(b, other.pub)).body.people.length, 0);
    // Joker karakterler aramayı genişletmez; kısa ve çok uzun metin reddedilir; yabancı ajansın sayfasından aranamaz.
    assert.equal((await find(b, '%%')).body.people.length, 0); assert.equal((await find(b, '__')).body.people.length, 0);
    for (const bad of ['a', 'x'.repeat(60), Array.from({ length: 21 }, (_, i) => 50000000 + i).join(',')]) assert.equal((await find(b, bad)).status, 400, bad);
    assert.ok([403, 404].includes((await find(b2, tag)).status));
  });

  test('D6 ajans seviyeleri kapalı: uygulamaya seviye bilgisi gitmez; panelden açılınca görünür', async () => {
    const b = await boss(); const home = async () => (await call(b, 'GET', `/api/agency-center/${b.agency.id}/home`)).body.grade;
    assert.deepEqual(await home(), { enabled: false, name: null, min: '0', next: null, grades: [] });
    assert.deepEqual((await call(b, 'GET', '/api/agency-center/pay-table')).body.grades, []);
    assert.equal((await settings({ agencyLevelsVisible: 'evet' })).status, 400); assert.equal((await settings({ agencyLevelsVisible: true })).status, 200);
    const g = await home(); assert.equal(g.enabled, true); assert.ok(g.grades.length > 3 && g.next.name);
    assert.equal((await settings({ agencyLevelsVisible: false })).status, 200); assert.equal((await home()).enabled, false);
  });

  test('H2 "Yeni Yayıncı Alımı" görevi: geçerli yeni yayıncı gelince ajans sahibi ödülü ayda bir kez alır; Coin hareketi yok', async () => {
    const b = await boss(); const url = `/api/agency-center/${b.agency.id}`;
    const task = async () => (await call(b, 'GET', `${url}/home`)).body.tasks.find((x) => x.key === 'new_hosts');
    const claim = (u = b) => call(u, 'POST', `${url}/tasks/new-hosts/claim`);
    let t = await task(); assert.deepEqual([t.value, t.target, t.reward.days, t.reward.claimed, t.reward.ready], [0, 1, 7, false, false]);
    assert.deepEqual(t.reward.items.map((i) => i.category), ['frame', 'entrance_effect']);
    assert.equal((await claim()).status, 409, 'hedef dolmadan alınmaz');
    assert.equal((await call(b, 'POST', `/api/agencies/${b.agency.id}/self-join`, { contract: true })).status, 200);
    assert.equal((await task()).value, 0, 'ajans sahibinin kendisi sayılmaz');
    const h = await join(b); assert.equal((await task()).value, 0, 'telefonu doğrulanmamış kişi geçerli değil');
    await q(`UPDATE users SET phone_verified_at = NOW() WHERE id = $1`, [h.id]);
    t = await task(); assert.deepEqual([t.value, t.reward.ready], [1, true]);
    await q(`UPDATE agency_transfers SET decided_at = NOW() - INTERVAL '40 days' WHERE user_id = $1`, [h.id]); assert.equal((await task()).value, 0, 'daha önce katılmış kişi dönünce yeni sayılmaz');
    await q(`UPDATE agency_transfers SET decided_at = NOW() WHERE user_id = $1`, [h.id]);
    const as = await person(); assert.equal((await call(b, 'POST', `${url}/assistants/invite`, { id: as.pub, shareBps: 7600 })).status, 400, 'pay üst sınırı %75');
    assert.equal((await call(b, 'POST', `${url}/assistants/invite`, { id: as.pub, shareBps: 7500 })).status, 201);
    const inv = (await call(as, 'GET', '/api/agency-assistant/invites')).body.invites[0]; assert.equal((await call(as, 'POST', `/api/agency-assistant/invites/${inv.id}/respond`, { accept: true })).status, 200);
    assert.equal((await claim(as)).status, 403, 'asistan alamaz');
    const two = await Promise.all([claim(), claim()]); assert.deepEqual(two.map((x) => x.status).sort(), [201, 409], 'iki kez basılsa da bir kez verilir');
    const got = (await q(`SELECT metadata->>'assetUrl' AS url, expires_at FROM inventory_items WHERE user_id = $1 ORDER BY 1`, [b.id])).rows;
    assert.deepEqual(got.map((x) => x.url), ['style:entry_crescent', 'style:frame_crescent']);
    for (const x of got) assert.ok(Math.abs(new Date(x.expires_at) - Date.now() - 7 * 86400e3) < 60e3);
    t = await task(); assert.deepEqual([t.reward.claimed, t.reward.ready], [true, false]);
    assert.equal((await one(`SELECT COUNT(*)::int AS n FROM wallet_transactions WHERE user_id = $1`, [b.id])).n, 0);
  });

  test('S1 sözleşmeler: dört metin yayımlı, iki dilde; Davet Merkezi sözleşmesi yalnız ajans sahibine; özet tutmazsa kabul yok', async () => {
    const b = await boss(); const u = await person();
    for (const kind of ['broadcaster', 'agency']) {
      const tr = (await call(u, 'GET', `/api/contracts/${kind}?lang=tr`)).body; const en = (await call(u, 'GET', `/api/contracts/${kind}?lang=en`)).body;
      assert.ok(tr.text.length > 3000 && en.text.length > 3000); assert.notEqual(tr.sha256, en.sha256); assert.equal(tr.lang, 'tr'); assert.equal(en.lang, 'en');
      assert.doesNotMatch(tr.text + en.text, /yoho|mico|hong\s*kong/i);
    }
    for (const kind of ['invite', 'dealer']) assert.equal((await call(u, 'GET', `/api/contracts/${kind}`)).status, 404);
    const view = (await call(b, 'GET', '/api/contracts/invite')).body; assert.equal(view.title, 'Davet Merkezi Kullanıcı Sözleşmesi');
    assert.equal((await call(b, 'POST', '/api/contracts/invite/accept', { sha256: 'a'.repeat(64) })).status, 409);
    const ok = await call(b, 'POST', '/api/contracts/invite/accept', { sha256: view.sha256 }); assert.equal(ok.status, 201, JSON.stringify(ok.body)); assert.match(ok.body.contractNo, /^DVT-/);
    const status = (await call(b, 'GET', '/api/contracts')).body.contracts.find((x) => x.kind === 'invite'); assert.equal(status.upToDate, true);
    await assert.rejects(q(`UPDATE contract_templates SET body = 'x' WHERE kind = 'agency'`), undefined, 'yayımlanmış metin değiştirilemez');
  });

  test('S3 zorunlu güncelleme açıkken: giriş ekranındaki metinler ve merkez sayfalarındaki sözleşme ekranı açılır; eski uygulama ajans kuramaz', async () => {
    const u = await person(); assert.equal((await config({ minAppVersion: '9.9.9' })).status, 200);
    try {
      const get = (path, headers) => app.call('GET', path, { token: u.token, headers: { 'X-App-Version': '2.190.0', ...headers } }); // eski uygulama
      for (const page of ['terms', 'privacy', 'child-safety']) assert.equal((await get(`/api/legal/${page}.json`, {})).status, 200, page);
      assert.equal((await get('/api/contracts/agency', { 'X-Client': 'web-panel' })).status, 200);
      assert.equal((await get('/api/contracts/agency', {})).status, 426); assert.equal((await get('/api/agencies/create-info', {})).status, 426);
    } finally { assert.equal((await config({ minAppVersion: '0.0.0' })).status, 200); }
  });

  test('S2 sunucu yeniden açılınca metin ikinci kez yayımlanmaz; yönetici yeni sürüm yayımlarsa o geçerli olur ve eski kabul geçerli kalır', async () => {
    const { publishBuiltinTemplates } = await import('../src/modules/contracts/contracts.service.js');
    const count = async () => (await one(`SELECT COUNT(*)::int AS n FROM contract_templates`)).n;
    const before0 = await count(); await publishBuiltinTemplates(); assert.equal(await count(), before0);
    const b = await boss();
    const r = await app.call('POST', '/api/admin/contracts/templates', { token: owner.token, body: { kind: 'agency', version: `9.${rnd().slice(0, 3)}`.replace(/[a-f]/g, '1'), title: 'Yeni sürüm', body: 'Yeni ajans sözleşmesi metni. '.repeat(40) } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    await publishBuiltinTemplates(); assert.equal(await count(), before0 + 1, 'yerleşik metin yöneticininkinin üstüne yazmaz');
    const s = (await call(b, 'GET', '/api/contracts')).body.contracts.find((x) => x.kind === 'agency'); assert.ok(s.accepted); assert.equal(s.upToDate, false);
    assert.equal((await call(b, 'GET', `/api/agency-center/${b.agency.id}/home`)).status, 200);
    const u = await person(); assert.match((await call(u, 'GET', '/api/contracts/agency')).body.text, /Yeni ajans sözleşmesi metni/);
  });

  test('K1 Ajans Merkezi ana sayfası ve kazanç dökümü yeni ajansta boş ama eksiksiz; geçmiş ay seçilebilir', async () => {
    const b = await boss(); await join(b); const p = `/api/agency-center/${b.agency.id}`;
    const h = (await call(b, 'GET', `${p}/home`)).body;
    assert.deepEqual([h.stats.broadcasters, h.maxAssistants, h.assistantCount, h.agency.agencyCode, h.earnings.monthCents], [1, 7, 0, b.agency.agencyCode, '0']);
    const e = (await call(b, 'GET', `${p}/earnings`)).body; assert.ok(Array.isArray(e.days)); assert.ok(e.periods.length >= 1); assert.equal(e.closed, false);
    assert.equal((await call(b, 'GET', `${p}/earnings?period=yok`)).status, 404);
  });

  test('K2 sözleşmesini dönem kapandıktan sonra onaylayanın maaşı ve ajans primi kendiliğinden, bir kez yatar', async () => {
    const { creditLateAccepted, transferPeriod } = await import('../src/modules/wallet/salary_transfer.service.js');
    const cents = async (u) => (await one(`SELECT usd_cents::text AS c FROM users WHERE id = $1`, [u.id])).c;
    const host = async () => { const u = await person(); await q(`INSERT INTO broadcasters(user_id, status, approved_at) VALUES($1,'approved',NOW())`, [u.id]); return u; };
    const accept = async (u, kind) => { const r = await call(u, 'POST', `/api/contracts/${kind}/accept`, { sha256: await sha(u, kind) }); assert.equal(r.status, 201, JSON.stringify(r.body)); };
    const late = await host(); const held = await host(); const never = await host(); const chief = await person();
    await accept(held, 'broadcaster'); // kapanıştan önce onaylamış; özeti başka nedenle bekliyor
    const agency = (await one(`INSERT INTO agencies(owner_id, name, status) VALUES($1,'Geç Onay','active') RETURNING id`, [chief.id])).id;
    const period = (await one(`INSERT INTO payout_periods(period_key, cycle, starts_at, ends_at, closed_at, wallet_mode)
      VALUES('geconay','monthly',NOW() - INTERVAL '31 days',NOW(),NOW(),TRUE) RETURNING id`)).id;
    for (const u of [late, held, never]) await q(`INSERT INTO host_statements(period_id, user_id, salary_cents, status) VALUES($1,$2,7000,'pending')`, [period, u.id]);
    await q(`INSERT INTO agency_statements(period_id, agency_id, owner_cents, status) VALUES($1,$2,900,'pending')`, [period, agency]);
    await q(`UPDATE users SET usd_cents = 0 WHERE id = ANY($1)`, [[late.id, held.id, never.id, chief.id]]);
    await q(`UPDATE host_statements SET status = 'void' WHERE user_id = $1`, [held.id]); await transferPeriod({ periodKey: 'geconay' }); await q(`UPDATE host_statements SET status = 'pending' WHERE user_id = $1`, [held.id]);
    assert.deepEqual([await cents(late), await cents(never)], ['0', '0'], 'onaysız yayıncının maaşı aktarımda bekler');
    assert.equal((await creditLateAccepted()).count, 0, 'onay gelmeden hiçbir şey yatmaz');
    await accept(late, 'broadcaster'); await accept(chief, 'agency');
    const r = await creditLateAccepted();
    assert.deepEqual([r.count, r.cents], [2, 7900n]);
    assert.deepEqual([await cents(late), await cents(chief), await cents(held), await cents(never)], ['7000', '900', '0', '0'], 'yalnız sonradan onaylayanlar');
    assert.equal((await creditLateAccepted()).count, 0, 'ikinci çalışmada yeniden yatmaz');
    assert.equal(await cents(late), '7000');
  });

  test('K3 ana sayfa: "dünkü kazanç" sahibin eline geçecek tutardır (asistan payı düşülmüş); komisyon oranı ulaşılan seviyenin tam maaşına göredir', async () => {
    const b = await boss(); const p = `/api/agency-center/${b.agency.id}`; const home = async (u = b) => (await call(u, 'GET', `${p}/home`)).body;
    assert.equal((await home()).stats.commissionBps, null, 'seviye yokken oran yazılmaz');
    const as = await person(); assert.equal((await call(b, 'POST', `${p}/assistants/invite`, { id: as.pub, shareBps: 2500 })).status, 201);
    const inv = (await call(as, 'GET', '/api/agency-assistant/invites')).body.invites[0]; assert.equal((await call(as, 'POST', `/api/agency-assistant/invites/${inv.id}/respond`, { accept: true })).status, 200);
    const h = await join({ ...as, agency: b.agency }); const giver = await person(); // yayıncıyı asistan davet etti
    const table = (await call(b, 'GET', '/api/agency-center/pay-table')).body; const level = table.levels[3]; const full = BigInt(table.paid.audio === 2 ? level.salary2Cents : level.salary1Cents);
    const gift = (await one(`SELECT id FROM gifts ORDER BY coin_price DESC LIMIT 1`)).id; const room = (await one(`INSERT INTO rooms(name, room_type, owner_id) VALUES('K3','audio',$1) RETURNING id`, [h.id])).id;
    const give = (when) => q(`INSERT INTO gift_transactions(room_id, sender_id, receiver_id, gift_id, quantity, coin_amount, diamond_amount, receiver_agency_id, created_at) VALUES($1,$2,$3,$4,1,$5,$5,$6,${when})`, [room, giver.id, h.id, gift, level.diamonds, b.agency.id]);
    await give('NOW()');
    let x = await home(); const prim = BigInt(x.earnings.monthCents); assert.equal(prim, BigInt(level.agencyCents)); assert.ok(prim > 0n);
    assert.equal(x.stats.commissionBps, Number((prim * 10000n) / full)); assert.equal(x.earnings.assistantCents, String(prim / 4n)); assert.equal(x.earnings.ownerCents, String(prim - prim / 4n));
    assert.deepEqual([x.earnings.yesterdayCents, x.earnings.ownerYesterdayCents], ['0', '0']);
    // Hediyeyi düne al. Ayın ilk günü dün önceki döneme düşer: bu dönemin dünkü kazancı yine sıfırdır.
    await q(`UPDATE gift_transactions SET created_at = NOW() - INTERVAL '1 day' WHERE room_id = $1`, [room]); x = await home();
    const y = BigInt(x.earnings.yesterdayCents); assert.ok(y === prim || y === 0n, String(y)); assert.equal(x.earnings.ownerYesterdayCents, String(y - y / 4n));
    const mine = await home(as); assert.equal(mine.stats.commissionBps, null, 'asistan ajansın oranını görmez'); assert.equal(mine.earnings.ownerCents, undefined);
    assert.equal((await one(`SELECT COUNT(*)::int AS n FROM usd_transactions WHERE user_id = ANY($1)`, [[b.id, as.id, h.id]])).n, 0, 'ana sayfa yalnız gösterir, para yazmaz');
  });

  test('G1 hesap silinince ajans kurarken yazılan e-posta silinir, bekleyen başvuru ve davet kapanır', async (t) => {
    const { deleteAccount } = await import('../src/modules/users/account_delete.service.js');
    const b = await boss(); const u = await person(); await invite(b, u.pub);
    t.after(() => settings({ selfCreateMode: 'auto' })); await settings({ selfCreateMode: 'review' });
    assert.equal((await create(u, { email: 'silinecek@example.com' })).status, 202);
    await deleteAccount(u.id);
    assert.deepEqual(await one(`SELECT email, status FROM agency_applications WHERE user_id = $1`, [u.id]), { email: null, status: 'rejected' });
    assert.equal((await one(`SELECT status FROM agency_requests WHERE user_id = $1`, [u.id])).status, 'cancelled');
    await assert.rejects(deleteAccount(b.id), /ajans sahipliği/, 'açık ajansın sahibi hesabını silemez');
    await q(`UPDATE agencies SET status = 'rejected' WHERE id = $1`, [b.agency.id]); await deleteAccount(b.id);
    assert.equal((await one(`SELECT contact_email AS e FROM agencies WHERE id = $1`, [b.agency.id])).e, null);
  });

  test('GB geçiş 180 geri alınabilir ve yeniden uygulanabilir; saklanan WIP süresi kaybolmaz', async () => {
    const sql = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
    const b = await boss(); const u = await person();
    await q(`INSERT INTO user_wip(user_id, level, starts_at, expires_at) VALUES($1, 6, NOW(), NOW() + INTERVAL '12 days')`, [u.id]);
    assert.ok((await call(b, 'POST', `/api/agency-center/${b.agency.id}/welcome-packs`, { id: u.pub })).status < 300);
    await q(sql('tools/sql/geri_al_180_welcome_wip_and_levels.sql'));
    const w = await one(`SELECT level, EXTRACT(EPOCH FROM expires_at - NOW()) / 86400 AS days FROM user_wip WHERE user_id = $1`, [u.id]);
    assert.equal(w.level, 6); assert.ok(Math.abs(Number(w.days) - 12) < 0.01);
    assert.equal((await one(`SELECT to_regclass('user_wip_paused') AS t`)).t, null); assert.equal(await one(`SELECT 1 AS x FROM schema_migrations WHERE version = '180'`), undefined);
    for (let i = 0; i < 2; i += 1) await q(sql('backend/src/migrations/180_welcome_wip_and_levels.sql'));
    const c = await one(`SELECT welcome_pack_wip_days AS d, agency_levels_visible AS v FROM agency_settings LIMIT 1`); assert.deepEqual([c.d, c.v], [7, false]);
  });

  test('GA geçiş 175 geri alınabilir ve yeniden uygulanabilir; ajanslar, yayıncılar ve kabul kayıtları yerinde kalır', async () => {
    const counts = () => one(`SELECT (SELECT COUNT(*)::int FROM agencies) AS a, (SELECT COUNT(*)::int FROM broadcasters) AS b, (SELECT COUNT(*)::int FROM contract_acceptances) AS c, (SELECT COUNT(*)::int FROM inventory_items) AS i`);
    const before0 = await counts();
    await q(fs.readFileSync(new URL('../../tools/sql/geri_al_175_agency_self_service.sql', import.meta.url), 'utf8'));
    assert.equal(await one(`SELECT 1 AS x FROM schema_migrations WHERE version = '175'`), undefined);
    assert.equal((await one(`SELECT COUNT(*)::int AS n FROM information_schema.columns WHERE table_name = 'agencies' AND column_name IN ('invite_code','contact_email','country_code','created_via')`)).n, 0);
    assert.equal((await one(`SELECT to_regclass('web_pay_codes') AS t`)).t, null);
    assert.equal((await one(`SELECT COUNT(*)::int AS n FROM agency_requests WHERE status = 'expired'`)).n, 0);
    assert.deepEqual(await counts(), before0);
    await q(fs.readFileSync(new URL('../src/migrations/175_agency_self_service.sql', import.meta.url), 'utf8'));
    assert.deepEqual(await counts(), before0);
    assert.equal((await one(`SELECT self_create_mode AS m FROM agency_settings LIMIT 1`)).m, 'auto');
  });
});
