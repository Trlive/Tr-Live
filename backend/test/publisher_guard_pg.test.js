// Yayıncı Güvenliği — gerçek PostgreSQL + gerçek HTTP uçları, sahte Google. Kendi geçici veritabanında.
// Oturumlar gerçek openSession ile açılır (girişte sunucuya yazılan cihaz); yayıncılık gerçek ajans davetiyle alınır.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { rnd, skipPg, startPgApp } from './pg_app.js';

const MSG = {
  device: 'Bu cihaz daha önce bir yayıncı hesabıyla eşleştirilmiştir. Farklı bir hesapla yeni yayıncı başvurusu yapılamaz.',
  person: 'Doğrulanmış kimliğinizle daha önce bir yayıncı hesabı oluşturulmuştur. Yayıncı işlemlerinizi mevcut hesabınız üzerinden sürdürmelisiniz.',
  change: 'Yeni cihazınızı yayıncı hesabınıza güvenli biçimde bağlamak için doğrulama işlemini tamamlayın.',
  review: 'Yayıncı başvurunuz güvenlik incelemesine alınmıştır.',
};
const PLAY = crypto.createHash('sha256').update('play').digest('hex').toUpperCase();

describe('Yayıncı Güvenliği (PostgreSQL + HTTP)', { skip: skipPg, timeout: 170000 }, () => {
  let app; let sess; let guard; let ownerId; let owner; let agency; let google; const real = globalThis.fetch;
  const q = (s, p) => app.q(s, p).then((r) => r.rows);
  const one = (s, p) => app.one(s, p);

  /** Bir telefon: kurulum kimliği + uygulamaya özel Android kimliği. reinstall: uygulama silinip kuruldu (kurulum kimliği değişir). */
  const phone = (o = {}) => ({ id: `kur_${crypto.randomBytes(8).toString('hex')}`, key: crypto.randomBytes(32).toString('hex'), name: `Telefon ${rnd()}`, platform: 'android', appVersion: '9.9.9', emulator: false, ...o });
  const reinstall = (p) => ({ ...p, id: `kur_${crypto.randomBytes(8).toString('hex')}` });
  const login = async (id, dev) => {
    const { cleanDevice } = await import('../src/shared/rules/device.rules.js');
    return (await sess.openSession({ id, token_version: 0 }, cleanDevice(dev), '127.0.0.1')).token;
  };
  let no = 5000000;
  /** Eski (24 saatten yaşlı), telefonu doğrulanmış kullanıcı. */
  const person = async (o = {}) => {
    const id = await app.mkUser();
    const ph = o.phone === undefined ? `+90555${no++}` : o.phone;
    await q(`UPDATE users SET created_at = NOW() - INTERVAL '10 days', phone = $2::text, phone_verified_at = CASE WHEN $2::text IS NULL THEN NULL ELSE NOW() END, email = $3::text, email_verified_at = CASE WHEN $3::text IS NULL THEN NULL ELSE NOW() END WHERE id = $1`, [id, ph, o.email ?? null]);
    return id;
  };
  const invite = async (userId) => (await one(`SELECT id FROM agency_requests WHERE user_id = $1 AND status = 'pending'`, [userId]) ?? await one(`INSERT INTO agency_requests(agency_id, user_id, direction) VALUES($1,$2,'invite') RETURNING id`, [agency, userId])).id;
  const accept = async (userId, token, body = {}) => app.call('POST', `/api/agency-requests/${await invite(userId)}/respond`, { token, body: { accept: true, ...body } });
  const isHost = async (id) => (await one(`SELECT status FROM broadcasters WHERE user_id = $1`, [id]))?.status === 'approved';
  const mode = async (m, x = {}) => { await q(`UPDATE publisher_guard_settings SET mode = $1, attestation = $2, person_enabled = $3, person_required = $4`, [m, x.attestation ?? 'off', x.person ?? false, x.required ?? false]); guard.clearGuardCache(); };
  const events = (id, type) => q(`SELECT * FROM publisher_security_events WHERE user_id = $1 AND ($2::text IS NULL OR event_type = $2) ORDER BY id`, [id, type ?? null]);
  const openRoom = (token) => app.call('POST', '/api/rooms', { token, body: { name: 'Oda', roomType: 'voice' } });
  const host = async (dev = phone(), o = {}) => { const id = await person(o); const token = await login(id, dev); const r = await accept(id, token); assert.equal(r.status, 200, JSON.stringify(r.body)); return { id, token, dev }; };
  const refused = (r, code, msg) => { assert.equal(r.status, 403, JSON.stringify(r.body)); assert.equal(r.body.code, code); if (msg) assert.equal(r.body.error ?? r.body.message, msg); };
  /** Google'ın çözdüğü belge. */
  const paper = (uid, challenge, key, o = {}) => () => Response.json({ tokenPayloadExternal: {
    requestDetails: { requestPackageName: 'com.trlive.tr_live', requestHash: crypto.createHash('sha256').update(`trlive-publisher:${uid}:${challenge}:${key}`).digest('hex'), timestampMillis: String(Date.now()) },
    appIntegrity: { appRecognitionVerdict: 'PLAY_RECOGNIZED', packageName: 'com.trlive.tr_live', certificateSha256Digest: [Buffer.from(PLAY, 'hex').toString('base64url')] },
    deviceIntegrity: { deviceRecognitionVerdict: o.verdict ?? ['MEETS_DEVICE_INTEGRITY'] } } });

  before(async () => {
    const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
    process.env.FIREBASE_SERVICE_ACCOUNT = JSON.stringify({ project_id: 'p1', client_email: 'a@b', private_key: privateKey });
    process.env.FIREBASE_GOOGLE_SERVICES = JSON.stringify({ project_info: { project_number: '123456', project_id: 'p1' },
      client: [{ client_info: { mobilesdk_app_id: '1:1:android:a', android_client_info: { package_name: 'com.trlive.tr_live' } }, api_key: [{ current_key: 'k' }] }] });
    process.env.FIN_DATA_KEYS = JSON.stringify({ k1: crypto.randomBytes(32).toString('base64') });
    process.env.FIN_HASH_KEY = crypto.randomBytes(32).toString('base64');
    process.env.LIVEKIT_API_KEY = 'k'; process.env.LIVEKIT_API_SECRET = 's'.repeat(40); process.env.LIVEKIT_URL = 'ws://127.0.0.1:1';
    globalThis.fetch = async (url, o) => {
      if (String(url?.url ?? url).startsWith('http://127.0.0.1')) return real(url, o);
      if (String(url).includes('oauth2')) return Response.json({ access_token: 'x', expires_in: 3600 });
      return google();
    };
    app = await startPgApp('yayguv');
    sess = await import('../src/modules/users/sessions.service.js');
    guard = await import('../src/modules/publisher/publisher_guard.service.js');
    ownerId = await app.mkOwner(); owner = await app.tokenFor(ownerId);
    const agencyOwner = await person();
    agency = (await one(`INSERT INTO agencies(owner_id, name, status) VALUES($1,$2,'active') RETURNING id`, [agencyOwner, `Ajans ${rnd()}`])).id;
  });
  beforeEach(async () => { google = () => { throw new Error('ağ yok'); }; await mode('enforce'); });
  after(async () => { await app?.stop(); globalThis.fetch = real; });

  test('kurulumda izleme kipindedir: kimse engellenmez, çakışma incelemeye düşer', async () => {
    const def = await one(`SELECT column_default AS d FROM information_schema.columns WHERE table_name = 'publisher_guard_settings' AND column_name = 'mode'`);
    assert.match(def.d, /observe/);
    await mode('observe');
    const p = phone(); const a = await host(p); const b = await person();
    const r = await accept(b, await login(b, p));
    assert.equal(r.status, 200); assert.ok(await isHost(b));
    assert.equal((await q(`SELECT 1 FROM publisher_requests WHERE user_id = $1 AND kind = 'conflict' AND status = 'pending'`, [b])).length, 1);
    assert.equal((await q(`SELECT 1 FROM publisher_devices WHERE user_id = $1 AND status = 'bound'`, [a.id])).length, 2, 'ilk sahiplik değişmez');
  });

  test('S1-S3 aynı telefon: ilk hesap yayıncı olur; farklı e-posta ya da farklı telefon numarası olan ikinci hesap olamaz', async () => {
    const p = phone(); const a = await host(p); assert.ok(await isHost(a.id));
    const mail = await person({ phone: null, email: `x${rnd()}@ornek.test` });
    refused(await accept(mail, await login(mail, p)), 'publisher_device_taken', MSG.device);
    const tel = await person();
    refused(await accept(tel, await login(tel, p)), 'publisher_device_taken', MSG.device);
    assert.ok(!(await isHost(mail)) && !(await isHost(tel)));
    const [e] = await events(tel, 'application_rejected');
    assert.equal(e.risk_level, 'high'); assert.doesNotMatch(JSON.stringify(e.details), new RegExp(a.id), 'yanıt/kayıt başka hesabı kişiye açmaz');
    // Davet ret yüzünden harcanmaz.
    assert.equal((await one(`SELECT COUNT(*)::int AS n FROM agency_requests WHERE user_id = $1 AND status = 'pending'`, [tel])).n, 1);
  });

  test('S4-S5 yeni telefon: doğrulamadan yayın yok, e-posta koduyla bağlanır; o telefonda başka hesap yayıncı olamaz', async () => {
    const a = await host(phone(), { email: `y${rnd()}@ornek.test` }); const B = phone(); const t = await login(a.id, B);
    refused(await openRoom(t), 'publisher_device_verify', MSG.change);
    const st = (await app.call('POST', '/api/publisher/status', { token: t, body: { device: B } })).body;
    assert.equal(st.deviceState, 'verify'); assert.deepEqual(st.methods, ['email', 'phone']);
    const bad = await app.call('POST', '/api/publisher/device/verify', { token: t, body: { method: 'email', code: '000000', device: B } });
    assert.ok(bad.status >= 400); refused(await openRoom(t), 'publisher_device_verify');
    const code = '482913'; const email = (await one(`SELECT lower(email) AS e FROM users WHERE id = $1`, [a.id])).e;
    await putCode(a.id, email, code);
    const ok = await app.call('POST', '/api/publisher/device/verify', { token: t, body: { method: 'email', code, device: B } });
    assert.deepEqual([ok.status, ok.body], [200, { status: 'approved' }]);
    assert.equal((await openRoom(t)).status, 201);
    assert.equal((await q(`SELECT 1 FROM publisher_devices WHERE user_id = $1 AND status = 'bound'`, [a.id])).length, 4, 'eski telefonun kaydı durur');
    const other = await person();
    refused(await accept(other, await login(other, B)), 'publisher_device_taken', MSG.device);
  });

  /** Gerçek kod üretimiyle aynı satır; kodun kendisi test tarafından bilinir. */
  const putCode = async (userId, email, code) => {
    const { hashCode } = await import('../src/modules/notifications/email_codes.service.js');
    await q(`INSERT INTO email_codes(email, purpose, user_id, code_hash, expires_at) VALUES($1,'device',$2,$3, NOW() + INTERVAL '10 minutes')`, [email, userId, hashCode(email, 'device', code)]);
  };

  test('S6-S7 aynı doğrulanmış kişi üçüncü telefonda yeni hesapla olamaz; farklı kişi boş telefonda olur', async () => {
    await mode('enforce', { person: true, required: true });
    const id = (u, s) => app.call('POST', `/api/admin/publisher/accounts/${u}/identity`, { token: owner, body: { provider: 'test', subject: s, country: 'TR' } });
    const a = await person(); assert.equal((await id(a, '123 456 789 01')).status, 200);
    assert.equal((await accept(a, await login(a, phone()))).status, 200);
    const b = await person(); const C = phone(); const tb = await login(b, C);
    refused(await accept(b, tb), 'publisher_person_required');
    assert.equal((await id(b, '12345678901')).status, 200);
    refused(await accept(b, tb), 'publisher_person_taken', MSG.person);
    const c = await person(); await id(c, '99999999999');
    assert.equal((await accept(c, await login(c, phone()))).status, 200);
    assert.equal(JSON.stringify([await q(`SELECT * FROM publisher_identity_claims`), await q(`SELECT * FROM publisher_security_events`)]).includes('12345678901'), false, 'kimlik numarası hiçbir yerde durmaz');
  });

  test('S6b kişi doğrulaması kapalıyken başka telefondaki aynı kişi KESİN bulunamaz (bilinen sınır)', async () => {
    await host(); const b = await person();
    assert.equal((await accept(b, await login(b, phone()))).status, 200);
  });

  test('S8 numara değişince yayın için yeniden doğrulama ister; yeni numara tek başına kanıt sayılmaz', async () => {
    const a = await host(); assert.equal((await openRoom(a.token)).status, 201);
    const old = (await one(`SELECT phone FROM users WHERE id = $1`, [a.id])).phone;
    const r = await app.call('POST', `/api/admin/users/${a.id}/phone-verify`, { token: owner, body: { phone: '+905321234567', verified: true } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    refused(await openRoom(a.token), 'publisher_device_verify', MSG.change);
    // Öbür yönetici yolu (giriş bilgileri) da aynı denetimden geçer.
    const b2 = await host(); assert.equal((await openRoom(b2.token)).status, 201);
    assert.equal((await app.call('POST', `/api/admin/users/${b2.id}/credentials`, { token: owner, body: { phone: '05337654321' } })).status, 200);
    refused(await openRoom(b2.token), 'publisher_device_verify');
    const st = (await app.call('POST', '/api/publisher/status', { token: a.token, body: { device: a.dev } })).body;
    assert.ok(!st.methods.includes('phone'));
    // Eski numarayla açılan başka hesap incelemeye düşer.
    const b = await person({ phone: old });
    refused(await accept(b, await login(b, phone())), 'publisher_review', MSG.review);
  });

  test('S9 uygulama silinip kurulur: telefon yine tanınır; kimlik göndermeyen (eski/değiştirilmiş) uygulama ve tarayıcı başvuramaz', async () => {
    const a = await host(); const again = reinstall(a.dev);
    assert.equal((await openRoom(await login(a.id, again))).status, 201, 'kendi telefonu');
    const b = await person(); refused(await accept(b, await login(b, reinstall(a.dev))), 'publisher_device_taken');
    const c = await person(); refused(await accept(c, await login(c, { ...reinstall(a.dev), key: undefined })), 'publisher_app_required');
    refused(await accept(c, await login(c, {})), 'publisher_app_required');
    refused(await accept(c, await login(c, {}), { device: phone() }), 'publisher_app_required'); // tarayıcı oturumu cihaz uyduramaz
  });

  test('S10 fabrika ayarı: Android kimliği de değişince telefon KESİN tanınmaz; başka model/bağlantı gibi görünürse geçer (bilinen sınır)', async () => {
    await host(); const wiped = phone(); // aynı telefonun sıfırlandıktan sonraki hâli: iki kimlik de yeni
    const b = await person(); assert.equal((await accept(b, await login(b, wiped))).status, 200);
  });

  test('S11 cihaz değişikliği: doğrulama yöntemi yoksa yönetim inceler; yardımcı karar veremez, işletme sahibi onaylar', async () => {
    const a = await host(); const B = phone(); const t = await login(a.id, B);
    const r = await app.call('POST', '/api/publisher/device/verify', { token: t, body: { method: 'review', message: 'Telefonum bozuldu', device: B } });
    assert.deepEqual(r.body, { status: 'pending' }); refused(await openRoom(t), 'publisher_device_verify');
    const req = await one(`SELECT id FROM publisher_requests WHERE user_id = $1 AND kind = 'device_transfer'`, [a.id]);
    const admin = await app.tokenFor(await app.mkStaff('admin'));
    const dec = (token) => app.call('POST', `/api/admin/publisher/requests/${req.id}/decide`, { token, body: { approve: true, note: 'Görüntülü görüşüldü' } });
    assert.equal((await dec(admin)).status, 403);
    assert.equal((await dec(await app.tokenFor(ownerId, { mfa: false }))).status, 403, '2FA yok');
    assert.equal((await dec(owner)).status, 200); assert.equal((await dec(owner)).status, 409, 'ikinci karar yok');
    assert.equal((await openRoom(t)).status, 201);
    // Cihaz değişikliği yeni yayıncı hesabı doğurmaz.
    const n = await person(); const x = await app.call('POST', '/api/publisher/device/verify', { token: await login(n, phone()), body: { method: 'review', device: phone() } });
    assert.equal(x.status, 403); assert.ok(!(await isHost(n)));
  });

  test('S12 aynı anda başvuran iki hesap (aynı telefon / aynı kişi): yalnız biri yayıncı olur', async () => {
    for (let i = 0; i < 4; i++) {
      const p = phone(); const us = await Promise.all([1, 2, 3].map(() => person()));
      const ts = []; for (const u of us) ts.push(await login(u, p));
      const rs = await Promise.all(us.map((u, k) => accept(u, ts[k])));
      assert.deepEqual(rs.map((r) => r.status).sort(), [200, 403, 403], JSON.stringify(rs.map((r) => r.body)));
      assert.equal((await q(`SELECT DISTINCT user_id FROM publisher_devices WHERE status = 'bound' AND user_id = ANY($1)`, [us])).length, 1);
    }
    await mode('enforce', { person: true });
    const us = await Promise.all([1, 2].map(() => person()));
    for (const u of us) await app.call('POST', `/api/admin/publisher/accounts/${u}/identity`, { token: owner, body: { provider: 'test', subject: 'AYNIKISI777', country: 'TR' } });
    const ts = []; for (const u of us) ts.push(await login(u, phone()));
    const rs = await Promise.all(us.map((u, k) => accept(u, ts[k])));
    assert.deepEqual(rs.map((r) => r.status).sort(), [200, 403], JSON.stringify(rs.map((r) => r.body)));
  });

  test('S13 istemciden sahte yayıncı rolü/kişi/karar gönderilir: yok sayılır', async () => {
    const a = await host(); const b = await person(); const t = await login(b, a.dev);
    const r = await accept(b, t, { role: 'broadcaster', status: 'approved', isPublisher: true, byAdmin: true, actorId: ownerId, reviewed: true, userId: a.id, device: phone() });
    refused(r, 'publisher_device_taken', MSG.device); // gövdedeki başka cihaz oturumdaki cihazı silemez
    for (const p of ['/api/me', '/api/me/profile']) await app.call('PATCH', p, { token: t, body: { system_role: 'admin', status: 'approved', publisher_restricted_until: null } });
    assert.ok(!(await isHost(b)));
    assert.equal((await app.call('POST', '/api/broadcaster/apply', { token: t, body: { agencyId: agency } })).status, 403);
  });

  test('S14 Google belgesi: sahte, başka istekten alınmış, tekrar kullanılmış ya da değiştirilmiş telefon → inceleme; gerçek belge → kabul', async () => {
    await mode('enforce', { attestation: 'required' });
    const go = async (make) => {
      const u = await person(); const dev = phone(); const t = await login(u, dev);
      const c = (await app.call('POST', '/api/publisher/challenge', { token: t, body: { purpose: 'application' } })).body; assert.equal(c.project, '123456');
      const ch = await make(u, c.challenge, dev, t);
      const r = await accept(u, t, { device: dev, proof: ch === null ? undefined : { token: 'belge', challenge: ch ?? c.challenge } });
      return { r, u, t, dev, c };
    };
    const held = async (make, why) => { const x = await go(make); refused(x.r, 'publisher_review', MSG.review); assert.ok((await one(`SELECT reasons FROM publisher_requests WHERE user_id = $1`, [x.u])).reasons.includes(why)); };
    await held(() => null, 'attestation_missing');
    await held(() => { google = () => new Response('{}', { status: 400 }); }, 'attestation_failed');
    await held((u, c, d) => { google = paper(u, 'baska-istek', d.key); }, 'attestation_failed');
    await held((u, c) => { google = paper(u, c, 'f'.repeat(64)); }, 'attestation_failed'); // belge başka telefon kimliği için
    await held((u, c, d) => { google = paper(u, c, d.key, { verdict: [] }); }, 'attestation_failed');
    await held((u, c, d) => { google = paper(u, c, d.key); return 'uydurma'; }, 'attestation_failed');
    await held(() => { google = () => { throw new Error('ağ yok'); }; }, 'attestation_missing');
    const good = await go((u, c, d) => { google = paper(u, c, d.key); });
    assert.equal(good.r.status, 200, JSON.stringify(good.r.body));
    // Aynı değer ikinci kez kullanılamaz.
    const again = await guard.readProof({ id: good.u }, { device: good.dev, proof: { token: 'belge', challenge: good.c.challenge } }, 'application');
    assert.equal(again.status, 'bad');
  });

  test('S15 ses anahtarı: kısıtlı ya da bağlı olmayan telefondaki yayıncıya yayın izni verilmez, dinleyici etkilenmez', async () => {
    const grant = (r) => JSON.parse(Buffer.from(r.body.token.split('.')[1], 'base64url')).video;
    const a = await host(); const room = (await openRoom(a.token)).body.room; const path = `/api/rooms/${room.id}/livekit-token`;
    const ok = await app.call('POST', path, { token: a.token }); assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.equal(grant(ok).canPublish, true);
    refused(await app.call('POST', path, { token: await login(a.id, phone()) }), 'publisher_device_verify');
    const out = await person(); assert.equal((await app.call('POST', path, { token: await login(out, phone()) })).status, 403, 'odaya girmeyen anahtar alamaz');
    await q(`INSERT INTO room_members(room_id, user_id, room_role) VALUES($1,$2,'listener')`, [room.id, out]).catch(async () => { await q(`INSERT INTO room_members(room_id, user_id) VALUES($1,$2)`, [room.id, out]); });
    const l = await app.call('POST', path, { token: await login(out, phone()) }); assert.equal(l.status, 200); assert.equal(grant(l).canPublish, false);
    const res = await app.call('POST', `/api/admin/publisher/accounts/${a.id}/restrict`, { token: owner, body: { days: 3, note: 'Test kısıtlaması' } });
    assert.equal(res.status, 200); assert.equal((await one(`SELECT is_active FROM rooms WHERE id = $1`, [room.id])).is_active, false, 'açık yayın kapanır');
    refused(await openRoom(a.token), 'publisher_restricted');
    const { publishPolicy } = await import('../src/modules/rooms/publish_policy.rules.js');
    assert.equal(publishPolicy({ layout: 'live' }, { seat_index: 0, microphone: true, publisher_restricted_until: new Date(Date.now() + 1e6) }).canPublish, false);
    assert.equal(await isHost(a.id), true, 'ajans bağı değişmez');
  });

  test('S16 yetkisiz yönetici sahipliği değiştiremez; yönetici onayı denetimi atlayamaz; kullanıcı panele giremez', async () => {
    const a = await host(); const admin = await app.tokenFor(await app.mkStaff('admin')); const support = await app.tokenFor(await app.mkStaff('support')); const user = await login(await person(), phone());
    const dev = await one(`SELECT id FROM publisher_devices WHERE user_id = $1 LIMIT 1`, [a.id]); const note = 'yetkisiz deneme';
    for (const [m, p, body] of [['POST', `/devices/${dev.id}/release`, { note }], ['PUT', '/settings', { mode: 'off' }], ['POST', '/existing', {}], ['POST', `/accounts/${a.id}/unrestrict`, { note }],
      ['POST', `/accounts/${a.id}/identity`, { provider: 'x1', subject: '12345678', country: 'TR' }], ['POST', `/accounts/${a.id}/identity/revoke`, { note }], ['POST', `/accounts/${a.id}/restrict`, { days: null, note }]]) {
      for (const token of [admin, support, user]) assert.equal((await app.call(m, `/api/admin/publisher${p}`, { token, body })).status, 403, `${m} ${p}`);
    }
    for (const p of ['', '/requests', '/accounts', `/accounts/${a.id}`, '/events', '/existing']) for (const token of [support, user]) assert.equal((await app.call('GET', `/api/admin/publisher${p}`, { token })).status, 403);
    const b = await person(); await login(b, a.dev); await q(`INSERT INTO broadcasters(user_id, agency_id, status) VALUES($1,$2,'pending')`, [b, agency]);
    refused(await app.call('POST', `/api/admin/broadcasters/${b}/status`, { token: admin, body: { status: 'approved' } }), 'publisher_device_taken');
    assert.ok(!(await isHost(b)));
  });

  test('S17 normal hesaplar: aynı telefonda ikinci hesap girer, oda açar, ses alır', async () => {
    const a = await host(); const b = await person(); const t = await login(b, a.dev);
    const r = await openRoom(t); assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal((await app.call('POST', `/api/rooms/${r.body.room.id}/livekit-token`, { token: t })).status, 200);
    assert.equal((await app.call('POST', '/api/publisher/status', { token: t, body: { device: a.dev } })).body.deviceState, 'ok');
  });

  test('hesap silip yeniden açmak hakkı sıfırlamaz: aynı telefon ret, başka telefonda aynı numara inceleme', async () => {
    const a = await host(); const ph = (await one(`SELECT phone FROM users WHERE id = $1`, [a.id])).phone;
    const { deleteAccount } = await import('../src/modules/users/account_delete.service.js');
    await deleteAccount(a.id);
    assert.equal((await one(`SELECT status FROM publisher_accounts WHERE user_id = $1`, [a.id])).status, 'closed');
    const b = await person({ phone: ph });
    refused(await accept(b, await login(b, a.dev)), 'publisher_device_taken');
    const t = await login(b, phone()); refused(await accept(b, t), 'publisher_review', MSG.review);
    // İnceleme onaylanınca aynı davet kabul edilebilir.
    const req = await one(`SELECT id FROM publisher_requests WHERE user_id = $1 AND status = 'pending'`, [b]);
    const admin = await app.tokenFor(await app.mkStaff('admin'));
    assert.equal((await app.call('POST', `/api/admin/publisher/requests/${req.id}/decide`, { token: admin, body: { approve: true, note: 'Numara devredilmiş' } })).status, 200);
    const inv = await one(`SELECT id FROM agency_requests WHERE user_id = $1 AND status = 'pending' LIMIT 1`, [b]);
    assert.equal((await app.call('POST', `/api/agency-requests/${inv.id}/respond`, { token: t, body: { accept: true } })).status, 200);
    assert.ok(await isHost(b));
  });

  test('itiraz: yalnız ret alan kişi, tek istek; işletme sahibi yanlış eşleşmeyi kaldırır, geçmiş durur', async () => {
    const a = await host(); const b = await person(); const t = await login(b, a.dev);
    const say = (token) => app.call('POST', '/api/publisher/appeal', { token, body: { message: 'Telefonu ikinci el aldım' } });
    assert.equal((await say(t)).status, 409); refused(await accept(b, t), 'publisher_device_taken');
    assert.equal((await say(t)).status, 201); assert.equal((await say(t)).status, 409);
    const req = await one(`SELECT id FROM publisher_requests WHERE user_id = $1 AND kind = 'appeal'`, [b]);
    const admin = await app.tokenFor(await app.mkStaff('admin')); const body = { approve: true, note: 'Fatura görüldü', releaseDevices: true };
    assert.equal((await app.call('POST', `/api/admin/publisher/requests/${req.id}/decide`, { token: admin, body })).status, 403);
    assert.equal((await app.call('POST', `/api/admin/publisher/requests/${req.id}/decide`, { token: owner, body })).status, 200);
    assert.deepEqual([...new Set((await q(`SELECT status FROM publisher_devices WHERE user_id = $1`, [a.id])).map((x) => x.status))], ['released']);
    assert.equal((await accept(b, t)).status, 200);
    assert.ok(await isHost(a.id), 'eski yayıncının hakkı durur');
  });

  test('IDOR, SQL enjeksiyonu ve geçersiz değerler', async () => {
    const a = await host(); const b = await person(); const t = await login(b, phone()); const inv = await invite(a.id);
    assert.ok([403, 404].includes((await app.call('POST', `/api/agency-requests/${inv}/respond`, { token: t, body: { accept: true } })).status), 'başkasının daveti kabul edilemez');
    const st = JSON.stringify((await app.call('POST', '/api/publisher/status', { token: t, body: { userId: a.id, device: a.dev } })).body);
    assert.doesNotMatch(st, new RegExp(a.id));
    const evil = "'; DROP TABLE publisher_accounts; --";
    for (const d of [{ id: evil, key: evil }, { key: ['x'] }, 'x', 5, null]) assert.ok((await app.call('POST', '/api/publisher/status', { token: t, body: { device: d } })).status < 500);
    assert.equal((await app.call('GET', `/api/admin/publisher/accounts?q=${encodeURIComponent(evil)}`, { token: owner })).status, 200);
    assert.equal((await app.call('GET', `/api/admin/publisher/accounts/${encodeURIComponent(evil)}`, { token: owner })).status, 400);
    assert.ok((await app.call('POST', '/api/publisher/device/verify', { token: t, body: { method: 'email', code: { $gt: '' } } })).status < 500);
    assert.ok((await one(`SELECT COUNT(*)::int AS n FROM publisher_accounts`)).n > 0);
    assert.equal((await app.call('POST', '/api/publisher/status', { token: 'uydurma.belirtec.x', body: {} })).status, 401);
  });

  test('veritabanı kapısı: elle SQL ile de sahipliksiz yayıncı yapılamaz; geçmiş ve günlük silinemez', async () => {
    const b = await person();
    await assert.rejects(q(`INSERT INTO broadcasters(user_id, agency_id, status) VALUES($1,$2,'approved')`, [b, agency]), /publisher_guard/);
    await q(`INSERT INTO broadcasters(user_id, agency_id, status) VALUES($1,$2,'pending')`, [b, agency]);
    await assert.rejects(q(`UPDATE broadcasters SET status = 'approved' WHERE user_id = $1`, [b]), /publisher_guard/);
    for (const s of [`DELETE FROM publisher_security_events`, `UPDATE publisher_security_events SET risk_level = 'low'`, `TRUNCATE publisher_security_events`, `DELETE FROM publisher_accounts`, `DELETE FROM publisher_devices`]) await assert.rejects(q(s), /publisher_history/, s);
    const a = await host(); await assert.rejects(q(`INSERT INTO publisher_devices(user_id, device_ref, ref_kind, source) SELECT $1, device_ref, ref_kind, 'x' FROM publisher_devices WHERE user_id = $2`, [a.id, a.id]), /uq_publisher_devices_owner/);
  });

  test('mevcut yayıncılar: ön inceleme yazmaz, kayıt hak değiştirmez, çakışma incelemeye düşer, kayıt bitmeden engelleme açılmaz', async () => {
    await mode('off');
    const p = phone(); const [x, y, z] = [await host(p), await host(p), await host()];
    await q(`UPDATE broadcasters SET status = 'approved' WHERE user_id = ANY($1)`, [[x.id, y.id, z.id]]);
    const snap = () => q(`SELECT u.id, u.coins, b.status, b.agency_id FROM users u LEFT JOIN broadcasters b ON b.user_id = u.id ORDER BY u.id`);
    const before_ = await snap(); const cnt = () => one(`SELECT (SELECT COUNT(*) FROM publisher_accounts) AS a, (SELECT COUNT(*) FROM publisher_devices) AS d, (SELECT COUNT(*) FROM publisher_requests) AS r`);
    const c0 = await cnt(); const pre = await app.call('GET', '/api/admin/publisher/existing', { token: owner });
    assert.equal(pre.status, 200); assert.deepEqual(await cnt(), c0, 'ön inceleme hiçbir şey yazmaz'); assert.ok(pre.body.unregisteredApproved >= 3);
    assert.ok(pre.body.sharedDevices.some((d) => d.users.length === 2));
    assert.equal((await app.call('PUT', '/api/admin/publisher/settings', { token: owner, body: { mode: 'enforce' } })).status, 409);
    const run = await app.call('POST', '/api/admin/publisher/existing', { token: owner }); assert.equal(run.status, 200, JSON.stringify(run.body));
    for (const h of [x, y]) assert.equal((await q(`SELECT 1 FROM publisher_requests WHERE user_id = $1 AND kind = 'conflict' AND status = 'pending'`, [h.id])).length, 1);
    assert.equal((await q(`SELECT 1 FROM publisher_requests WHERE user_id = $1`, [z.id])).length, 0);
    const twice = await app.call('POST', '/api/admin/publisher/existing', { token: owner }); assert.deepEqual([twice.body.added, twice.body.devices], [0, 0]);
    assert.deepEqual(await snap(), before_, 'hak, bakiye ve ajans aynı');
    assert.equal((await app.call('PUT', '/api/admin/publisher/settings', { token: owner, body: { mode: 'enforce' } })).status, 200);
    for (const h of [x, y, z]) assert.equal((await openRoom(h.token)).status, 201, 'mevcut yayıncı kendi telefonunda takılmaz');
    const n = await person(); refused(await accept(n, await login(n, p)), 'publisher_device_taken');
  });

  test('KVKK kapısı: hukuki onay belirtilmeden kişi doğrulaması açılmaz, kapalıyken kayıt yazılmaz', async () => {
    const u = await person(); const put = (b) => app.call('PUT', '/api/admin/publisher/settings', { token: owner, body: b });
    assert.equal((await app.call('POST', `/api/admin/publisher/accounts/${u}/identity`, { token: owner, body: { provider: 'test', subject: '55555555555', country: 'TR' } })).status, 409);
    assert.equal((await put({ personEnabled: true })).status, 400); assert.equal((await put({ personRequired: true })).status, 400);
    assert.equal((await put({ personEnabled: true, legalApproved: true })).status, 200);
  });

  test('geri alma betiği çalışır ve migration yeniden uygulanabilir (en sonda)', async () => {
    const back = fs.readFileSync(new URL('../../tools/sql/geri_al_171_publisher_guard.sql', import.meta.url), 'utf8');
    const n = (await one(`SELECT COUNT(*)::int AS n FROM broadcasters`)).n;
    await q(fs.readFileSync(new URL('../../tools/sql/geri_al_172_publisher_hardening.sql', import.meta.url), 'utf8')); await q(back);
    assert.equal((await one(`SELECT to_regclass('publisher_accounts') AS t`)).t, null); assert.equal((await one(`SELECT COUNT(*)::int AS n FROM broadcasters`)).n, n);
    const r = spawnSync(process.execPath, ['src/infrastructure/database/migration_runner.js'], { env: { ...process.env, DATABASE_URL: app.url }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /171_publisher_guard/);
  });
});
