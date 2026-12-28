// Yayıncı Güvenliği — bağımsız ikinci denetimde bulunan atlatma yolları (2.197.1). Her test önce düzeltmesiz kodda denendi.
// Gerçek PostgreSQL + gerçek HTTP; Google'ın cevabı TAKLİTTİR (gerçek Google denemesi panelden okunur: hazırlık listesi).
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { rnd, skipPg, startPgApp } from './pg_app.js';

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const PLAY = sha('play').toUpperCase();

describe('Yayıncı Güvenliği — sertleştirme (PostgreSQL + HTTP)', { skip: skipPg, timeout: 170000 }, () => {
  let app; let sess; let guard; let ownerId; let owner; let agency; let google; const real = globalThis.fetch;
  const q = (s, p) => app.q(s, p).then((r) => r.rows);
  const one = (s, p) => app.one(s, p);
  const kur = () => `kur_${crypto.randomBytes(8).toString('hex')}`;
  const phone = (o = {}) => ({ id: kur(), key: crypto.randomBytes(32).toString('hex'), name: `Telefon ${rnd()}`, platform: 'android', appVersion: '9.9.9', emulator: false, ...o });
  const login = async (id, dev, ip = '127.0.0.1') => {
    const { cleanDevice } = await import('../src/shared/rules/device.rules.js');
    return (await sess.openSession({ id, token_version: 0 }, cleanDevice(dev), ip)).token;
  };
  let no = 6000000;
  /** 10 günlük hesap; numarası ve e-postası 10 gün önce doğrulanmış. */
  const person = async (o = {}) => {
    const id = await app.mkUser(); const ph = o.phone === undefined ? `+90555${no++}` : o.phone;
    await q(`UPDATE users SET created_at = NOW() - INTERVAL '10 days', phone = $2::text, phone_verified_at = CASE WHEN $2::text IS NULL THEN NULL ELSE NOW() - INTERVAL '10 days' END,
             email = $3::text, email_verified_at = CASE WHEN $3::text IS NULL THEN NULL ELSE NOW() - INTERVAL '10 days' END WHERE id = $1`, [id, ph, o.email ?? null]);
    return id;
  };
  const invite = async (u) => (await one(`SELECT id FROM agency_requests WHERE user_id = $1 AND status = 'pending'`, [u]) ?? await one(`INSERT INTO agency_requests(agency_id, user_id, direction) VALUES($1,$2,'invite') RETURNING id`, [agency, u])).id;
  const accept = async (u, token, body = {}) => app.call('POST', `/api/agency-requests/${await invite(u)}/respond`, { token, body: { accept: true, ...body } });
  const isHost = async (id) => (await one(`SELECT status FROM broadcasters WHERE user_id = $1`, [id]))?.status === 'approved';
  const mode = async (m, x = {}) => { await q(`UPDATE publisher_guard_settings SET mode = $1, attestation = $2, person_enabled = $3, person_required = false`, [m, x.attestation ?? 'off', x.person ?? false]); guard.clearGuardCache(); };
  const openRoom = (token) => app.call('POST', '/api/rooms', { token, body: { name: 'Oda', roomType: 'voice' } });
  const host = async (dev = phone(), o = {}) => { const id = await person(o); const token = await login(id, dev, o.ip); const r = await accept(id, token); assert.equal(r.status, 200, JSON.stringify(r.body)); return { id, token, dev }; };
  const refused = (r, code) => { assert.equal(r.status, 403, JSON.stringify(r.body)); assert.equal(r.body.code, code); };
  const emailCode = async (userId, email, purpose, code) => {
    const { hashCode } = await import('../src/modules/notifications/email_codes.service.js');
    await q(`INSERT INTO email_codes(email, purpose, user_id, code_hash, expires_at) VALUES($1,$2,$3,$4, NOW() + INTERVAL '10 minutes')`, [email, purpose, userId, hashCode(email, purpose, code)]);
  };
  const verify = (token, body) => app.call('POST', '/api/publisher/device/verify', { token, body });
  const settings = (body) => app.call('PUT', '/api/admin/publisher/settings', { token: owner, body });
  const paper = (uid, challenge, key, o = {}) => () => Response.json({ tokenPayloadExternal: {
    requestDetails: { requestPackageName: 'com.trlive.tr_live', requestHash: sha(`trlive-publisher:${uid}:${challenge}:${key}`), timestampMillis: String(o.at ?? Date.now()) },
    appIntegrity: { appRecognitionVerdict: o.app ?? 'PLAY_RECOGNIZED', packageName: 'com.trlive.tr_live', certificateSha256Digest: [Buffer.from(PLAY, 'hex').toString('base64url')] },
    deviceIntegrity: { deviceRecognitionVerdict: o.device ?? ['MEETS_DEVICE_INTEGRITY'] }, ...(o.testing ? { testingDetails: { isTestingResponse: true } } : {}) } });
  /** Uygulamanın yaptığı gibi: o iş için tek kullanımlık değer al, belgeyi ona bağla. */
  const proofFor = async (token, uid, dev, purpose, o = {}) => {
    const c = (await app.call('POST', '/api/publisher/challenge', { token, body: purpose ? { purpose } : {} })).body;
    google = paper(uid, c.challenge, dev.key, o);
    return { device: dev, proof: { token: 'belge', challenge: c.challenge } };
  };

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
    app = await startPgApp('yaysert');
    sess = await import('../src/modules/users/sessions.service.js');
    guard = await import('../src/modules/publisher/publisher_guard.service.js');
    ownerId = await app.mkOwner(); owner = await app.tokenFor(ownerId);
    agency = (await one(`INSERT INTO agencies(owner_id, name, status) VALUES($1,$2,'active') RETURNING id`, [await person(), `Ajans ${rnd()}`])).id;
  });
  beforeEach(async () => { google = () => { throw new Error('ağ yok'); }; await mode('enforce'); });
  after(async () => { await app?.stop(); globalThis.fetch = real; });

  test('H1 çalınan hesap: sonradan eklenen e-posta kendi kendine yeni telefonu bağlayamaz; eski e-posta bağlar', async () => {
    const a = await host(phone(), { email: `eski${rnd()}@ornek.test` });
    await q(`UPDATE publisher_accounts SET claimed_at = NOW() - INTERVAL '5 days' WHERE user_id = $1`, [a.id]);
    const thief = phone(); const t = await login(a.id, thief); const mail = `hirsiz${rnd()}@ornek.test`;
    await emailCode(a.id, mail, 'verify', '111111');
    assert.equal((await app.call('POST', '/api/verify/email/confirm', { token: t, body: { email: mail, code: '111111' } })).status, 200);
    await emailCode(a.id, mail, 'device', '222222');
    assert.deepEqual((await verify(t, { method: 'email', code: '222222', device: thief })).body, { status: 'pending' });
    refused(await openRoom(t), 'publisher_device_verify');
    assert.ok(!(await app.call('POST', '/api/publisher/status', { token: t, body: { device: thief } })).body.methods.includes('email'), 'yeni e-posta seçenek olarak da sunulmaz');
  });

  test('H2 çalınan hesap: sonradan açılan iki adımlı doğrulama ve sonradan eklenen ilk numara da kanıt sayılmaz', async () => {
    const { beginSetup, confirmSetup } = await import('../src/modules/users/two_factor.service.js'); const { codeAt } = await totp();
    const a = await host(phone(), { phone: null, email: `iki${rnd()}@ornek.test` });
    await q(`UPDATE publisher_accounts SET claimed_at = NOW() - INTERVAL '5 days' WHERE user_id = $1`, [a.id]);
    const thief = phone(); const t = await login(a.id, thief);
    const { secret } = await beginSetup(a.id, 'x'); await confirmSetup(a.id, codeAt(secret));
    assert.deepEqual((await verify(t, { method: 'totp', code: codeAt(secret), device: thief })).body, { status: 'pending' });
    refused(await openRoom(t), 'publisher_device_verify');
    await q(`UPDATE users SET phone = '+905550001122', phone_verified_at = NOW() WHERE id = $1`, [a.id]);
    const st = (await app.call('POST', '/api/publisher/status', { token: t, body: { device: thief } })).body;
    assert.deepEqual(st.methods, ['email'], 'yalnız eskiden beri duran e-posta');
  });
  const totp = async () => {
    const m = await import('../src/modules/users/totp.service.js');
    return { codeAt: (s) => m.codeFor(s, Math.floor(Date.now() / 30000)) };
  };

  test('H3 kopyalanmış uygulama verisi: aynı kurulum kimliği başka telefondan gelirse o telefon yayıncınınki sayılmaz', async () => {
    const a = await host(phone(), { email: `kop${rnd()}@ornek.test` }); assert.equal((await openRoom(a.token)).status, 201);
    const clone = { ...phone(), id: a.dev.id }; const t = await login(a.id, clone);
    refused(await openRoom(t), 'publisher_device_verify');
    assert.equal((await q(`SELECT 1 FROM publisher_devices WHERE user_id = $1`, [a.id])).length, 2, 'yeni telefon sessizce eklenmez');
    // Aynı oturumun belirteci başka telefona taşınırsa da (oturumdaki Android kimliği başka, istekteki başka).
    const a2 = await host(); const other = phone();
    refused(await app.call('POST', '/api/rooms', { token: a2.token, body: { name: 'Oda', roomType: 'voice', device: { ...other, id: a2.dev.id } } }), 'publisher_device_verify');
    // Doğrulanınca açılır (sonsuz döngü yok).
    const mail = (await one(`SELECT lower(email) AS e FROM users WHERE id = $1`, [a.id])).e; await emailCode(a.id, mail, 'device', '333333');
    assert.deepEqual((await verify(t, { method: 'email', code: '333333', device: clone })).body, { status: 'approved' });
    assert.ok((await openRoom(t)).status < 300);
  });

  test('H4 başka yayıncının telefonu, kendi kurulum kimliğini taşıyan yayıncıya açılmaz', async () => {
    const a = await host(); const b = await host();
    refused(await openRoom(await login(b.id, { ...a.dev, id: b.dev.id })), 'publisher_device_taken');
  });

  test('H5 uygulama güncellenince (Android kimliği yeni öğrenilir) kendi telefonunda kimse takılmaz', async () => {
    const dev = phone(); const id = await person(); await mode('observe');
    assert.equal((await accept(id, await login(id, { ...dev, key: undefined }))).status, 200);
    await mode('enforce'); assert.equal((await openRoom(await login(id, dev))).status, 201);
    assert.equal((await q(`SELECT 1 FROM publisher_devices WHERE user_id = $1 AND status = 'bound'`, [id])).length, 2);
  });

  test('H6 Google belgesi işleme bağlıdır: cihaz değişikliği için alınan belge başvuruda geçmez; deneme cevabı gerçek sayılmaz', async () => {
    await mode('enforce', { attestation: 'required' });
    const go = async (purpose, o) => { const u = await person(); const dev = phone(); const t = await login(u, dev); return { u, r: await accept(u, t, await proofFor(t, u, dev, purpose, o)) }; };
    refused((await go('device')).r, 'publisher_review');
    refused((await go(null)).r, 'publisher_review'); // işlemi belirtmeyen eski istek: "belirsiz"
    refused((await go('application', { testing: true })).r, 'publisher_review');
    refused((await go('application', { at: Date.now() - 20 * 60e3 })).r, 'publisher_review'); // süresi geçmiş
    const good = await go('application'); assert.equal(good.r.status, 200, JSON.stringify(good.r.body));
    // Uygulama ve cihaz sonucu ayrı yazılır.
    const e = await one(`SELECT details FROM publisher_security_events WHERE user_id = $1 AND event_type = 'publisher_claimed'`, [good.u]);
    assert.deepEqual(e.details.google, { app: 'PLAY_RECOGNIZED', device: ['MEETS_DEVICE_INTEGRITY'] });
    // Uygulama özgün, cihaz sertifikasız: kabul edilmez, hangisinin tutmadığı bellidir.
    const root = await go('application', { device: [] }); refused(root.r, 'publisher_review');
    const h = await one(`SELECT details FROM publisher_security_events WHERE user_id = $1 AND event_type = 'application_held'`, [root.u]);
    assert.deepEqual(h.details.google, { app: 'PLAY_RECOGNIZED', device: [] });
  });

  test('H7 fabrika ayarı: aynı model, aynı bağlantı ve ortadan kaybolan yayıncı telefonu incelemeye düşer; kesin tanıma iddiası yok', async () => {
    const old = phone({ name: 'Marka X1' }); const a = await host(old, { ip: '10.1.1.1' });
    await q(`UPDATE user_sessions SET last_used_at = NOW() - INTERVAL '1 hour' WHERE user_id = $1`, [a.id]);
    const b = await person(); refused(await accept(b, await login(b, phone({ name: 'Marka X1' }), '10.1.1.1')), 'publisher_review');
    assert.ok((await one(`SELECT reasons FROM publisher_requests WHERE user_id = $1`, [b])).reasons.includes('possible_reset'));
    // Yalnız aynı internet ya da yalnız aynı model: engel değil (aile, yurt, ajans).
    const c = await person(); assert.equal((await accept(c, await login(c, phone({ name: 'Marka Y2' }), '10.1.1.1'))).status, 200);
    const d = await person(); assert.equal((await accept(d, await login(d, phone({ name: 'Marka X1' }), '10.9.9.9'))).status, 200);
    // Öbür telefon hâlâ kullanılıyorsa sıfırlanmış değildir.
    const a2 = await host(phone({ name: 'Marka Z3' }), { ip: '10.2.2.2' }); const e = await person(); const te = await login(e, phone({ name: 'Marka Z3' }), '10.2.2.2');
    await q(`UPDATE user_sessions SET last_used_at = NOW() + INTERVAL '1 second' WHERE user_id = $1`, [a2.id]);
    assert.equal((await accept(e, te)).status, 200);
  });

  test('H8 izleme: yayıncı başka yayıncının telefonunu kullanıyorsa çakışma incelemeye düşer (sonradan sürpriz engel olmaz)', async () => {
    const a = await host(); const b = await host(); await mode('observe');
    assert.equal((await openRoom(await login(b.id, a.dev))).status, 201);
    assert.equal((await q(`SELECT 1 FROM publisher_requests WHERE user_id = $1 AND kind = 'conflict' AND status = 'pending'`, [b.id])).length, 1);
    assert.equal((await q(`SELECT 1 FROM publisher_devices WHERE user_id = $1 AND status = 'bound'`, [a.id])).length, 2, 'ilk sahiplik değişmez');
  });

  test('H9 geçmiş toplu da silinemez; kişi kaydı ve kararlar silinmez; telefon satırı başkasına çevrilemez; yayıncı satırı başka hesaba taşınamaz', async () => {
    const a = await host(); const b = await person();
    for (const s of ['TRUNCATE publisher_accounts CASCADE', 'TRUNCATE publisher_devices', 'TRUNCATE publisher_requests', 'TRUNCATE publisher_identity_claims', 'DELETE FROM publisher_requests', `UPDATE publisher_devices SET device_ref = repeat('0',64)`]) {
      await q('BEGIN'); try { await assert.rejects(q(s), /publisher_history/, s); } finally { await q('ROLLBACK'); }
    }
    await assert.rejects(q(`UPDATE broadcasters SET user_id = $2 WHERE user_id = $1`, [a.id, b]), /publisher_guard/);
  });

  test('H10 doğrulanmış kişi kaydı üzerine yazılamaz: önce gerekçeli kaldırma', async () => {
    await mode('enforce', { person: true }); const a = await host();
    const put = (s) => app.call('POST', `/api/admin/publisher/accounts/${a.id}/identity`, { token: owner, body: { provider: 'test', subject: s, country: 'TR' } });
    assert.equal((await put('KISIBIR001')).status, 200); assert.equal((await put('KISIBIR001')).status, 200, 'aynı kişi yeniden yazılabilir');
    assert.equal((await put('KISIIKI002')).status, 409);
    assert.equal((await app.call('POST', `/api/admin/publisher/accounts/${a.id}/identity/revoke`, { token: owner, body: { note: 'yanlış kişi' } })).status, 200);
    assert.equal((await put('KISIIKI002')).status, 200);
    assert.equal((await app.call('POST', `/api/admin/publisher/accounts/${a.id}/identity`, { token: await app.tokenFor(ownerId, { mfa: false }), body: { provider: 'test', subject: 'KISIIKI002', country: 'TR' } })).status, 403, '2FA olmadan olmaz');
  });

  test('H11 deneme hesapları: izleme kipinde yalnız onlar engellenir, gerçek yayıncılar etkilenmez', async () => {
    await mode('observe'); const p = phone(); const a = await host(p); const b = await person(); const c = await person();
    const s = await settings({ pilotUsers: [a.id, b] }); assert.equal(s.status, 200, JSON.stringify(s.body));
    refused(await accept(b, await login(b, p)), 'publisher_device_taken');
    refused(await openRoom(await login(a.id, phone())), 'publisher_device_verify');
    assert.equal((await accept(c, await login(c, p))).status, 200, 'deneme hesabı olmayan izlenir, engellenmez');
    assert.equal((await settings({ pilotUsers: ['x'] })).status, 400); assert.equal((await settings({ pilotUsers: [crypto.randomUUID()] })).status, 400);
    assert.equal((await settings({ pilotUsers: [] })).status, 200);
  });

  test('H12 hazırlık kapısı: kanıtlar tamamlanmadan "Engelle" açılmaz; her madde gerçek olaydan okunur; geri dönmek serbesttir', async () => {
    // Bu dosyadaki önceki olaylar sayılmasın.
    await q(`ALTER TABLE publisher_security_events DISABLE TRIGGER USER`); await q(`DELETE FROM publisher_security_events`); await q(`ALTER TABLE publisher_security_events ENABLE TRIGGER USER`);
    await q(`ALTER TABLE publisher_requests DISABLE TRIGGER USER`); await q(`DELETE FROM publisher_requests`); await q(`ALTER TABLE publisher_requests ENABLE TRIGGER USER`);
    await mode('observe'); await app.call('POST', '/api/admin/publisher/existing', { token: owner });
    const list = async () => Object.fromEntries((await app.call('GET', '/api/admin/publisher', { token: owner })).body.readiness.map((x) => [x.key, x.ok]));
    assert.deepEqual(await list(), { existing: true, google: false, second_account: false, transfer: false, appeal: false });
    assert.equal((await settings({ mode: 'enforce' })).status, 409);
    const a = await person({ email: `den${rnd()}@ornek.test` }); const b = await person(); const [A, B] = [phone(), phone()];
    assert.equal((await settings({ pilotUsers: [a, b] })).status, 200);
    let t = await login(a, A); assert.equal((await accept(a, t, await proofFor(t, a, A, 'application'))).status, 200); assert.equal((await list()).google, true);
    let tb = await login(b, A); refused(await accept(b, tb), 'publisher_device_taken'); assert.equal((await list()).second_account, false, 'iki ayrı telefon gerekir');
    t = await login(a, B); await emailCode(a, (await one(`SELECT email AS e FROM users WHERE id = $1`, [a])).e, 'device', '444444');
    assert.deepEqual((await verify(t, { method: 'email', code: '444444', device: B })).body, { status: 'approved' }); assert.equal((await list()).transfer, true);
    tb = await login(b, B); refused(await accept(b, tb), 'publisher_device_taken'); assert.equal((await list()).second_account, true);
    assert.equal((await app.call('POST', '/api/publisher/appeal', { token: tb, body: { message: 'Telefonu ikinci el aldım' } })).status, 201);
    assert.equal((await settings({ mode: 'enforce' })).status, 409, 'itiraz sonuçlanmadı');
    const req = await one(`SELECT id FROM publisher_requests WHERE user_id = $1 AND kind = 'appeal'`, [b]);
    assert.equal((await app.call('POST', `/api/admin/publisher/requests/${req.id}/decide`, { token: owner, body: { approve: false, note: 'Deneme itirazı' } })).status, 200);
    assert.deepEqual(Object.values(await list()), [true, true, true, true, true]);
    assert.equal((await settings({ mode: 'enforce' })).status, 200);
    assert.equal((await settings({ mode: 'observe' })).status, 200, 'geri dönüş her zaman açık');
    // Sonradan kayıtsız yayıncı çıkarsa yeniden kapanır.
    const x = await person(); await q(`INSERT INTO broadcasters(user_id, agency_id, status) VALUES($1,$2,'approved')`, [x, agency]);
    assert.equal((await list()).existing, false); assert.equal((await settings({ mode: 'enforce' })).status, 409);
  });

  test('H13 geri alma: önce 172, sonra 171; yayıncı ve bakiye aynı; yeniden kurulur (en sonda)', async () => {
    const snap = () => one(`SELECT (SELECT COUNT(*) FROM broadcasters) AS b, (SELECT COALESCE(SUM(coins),0) FROM users) AS c, (SELECT COUNT(*) FROM wallet_transactions) AS w`);
    const s0 = await snap(); const run = (f) => q(fs.readFileSync(new URL(`../../tools/sql/${f}`, import.meta.url), 'utf8'));
    await run('geri_al_172_publisher_hardening.sql');
    assert.equal((await one(`SELECT COUNT(*)::int AS n FROM information_schema.columns WHERE column_name IN ('pilot_user_ids','purpose') AND table_name LIKE 'publisher_%'`)).n, 0);
    assert.ok((await one(`SELECT COUNT(*)::int AS n FROM publisher_accounts`)).n > 0, '172 geri alınınca kayıtlar durur');
    await run('geri_al_171_publisher_guard.sql'); assert.deepEqual(await snap(), s0);
    const r = spawnSync(process.execPath, ['src/infrastructure/database/migration_runner.js'], { env: { ...process.env, DATABASE_URL: app.url }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /172_publisher_hardening/); assert.deepEqual(await snap(), s0);
  });
});
