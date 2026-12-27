// Uygulama özgünlük denetimi — gerçek PostgreSQL + gerçek HTTP uçları, sahte Google. Kendi geçici veritabanında.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { rnd, skipPg, startPgApp } from './pg_app.js';

const hex = (n) => crypto.createHash('sha256').update(n).digest('hex').toUpperCase();
const b64url = (h) => Buffer.from(h, 'hex').toString('base64url');
const PLAY = hex(`play ${rnd()}`); const FAKE = hex('kopya'); const VENDING = 'com.android.vending';

describe('Uygulama özgünlük denetimi (PostgreSQL + HTTP)', { skip: skipPg, timeout: 120000 }, () => {
  let app; let svc; let rules; let sess; let me; let google; const asked = []; const realFetch = globalThis.fetch;
  const q = (s, p) => app.q(s, p).then((r) => r.rows);
  const login = async (id) => {
    const s = await app.one(`INSERT INTO user_sessions(user_id, refresh_hash, expires_at) VALUES($1, $2, NOW() + INTERVAL '1 day') RETURNING id`, [id, crypto.randomBytes(32).toString('hex')]);
    return { id: s.id, token: sess.signAccess({ id, token_version: 0 }, s.id) };
  };
  const send = (s, body, channel = 'play') => app.call('POST', '/api/me/app-check', { token: s.token, body, headers: { 'X-App-Channel': channel } });
  const row = (s) => app.one('SELECT app_check, app_check_note, app_check_at, revoked_at, revoke_reason FROM user_sessions WHERE id = $1', [s.id]);
  /** Google'ın çözdüğü belge. */
  const paper = (verdict, cert, uid = me, pkg = rules.PACKAGE) => ({ tokenPayloadExternal: {
    requestDetails: { requestPackageName: pkg, requestHash: rules.requestHash(uid), timestampMillis: String(Date.now()) },
    appIntegrity: { appRecognitionVerdict: verdict, packageName: pkg, certificateSha256Digest: [b64url(cert)] } } });
  const knowPlay = async () => { await q(`INSERT INTO app_signers(sha256, source) VALUES($1, 'google') ON CONFLICT DO NOTHING`, [PLAY]); svc.clearSignerCache(); };

  before(async () => {
    const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
    process.env.FIREBASE_SERVICE_ACCOUNT = JSON.stringify({ project_id: 'p1', client_email: 'a@b', private_key: privateKey });
    process.env.FIREBASE_GOOGLE_SERVICES = JSON.stringify({ project_info: { project_number: '123456', project_id: 'p1' },
      client: [{ client_info: { mobilesdk_app_id: '1:1:android:a', android_client_info: { package_name: 'com.trlive.tr_live' } }, api_key: [{ current_key: 'k' }] }] });
    globalThis.fetch = async (url, o) => {
      if (String(url).startsWith('http://127.0.0.1')) return realFetch(url, o);
      if (String(url).includes('oauth2')) { asked.push(new URLSearchParams(o.body).get('assertion')); return Response.json({ access_token: 'erisim', expires_in: 3600 }); }
      asked.push({ url: String(url), auth: o.headers.Authorization, body: JSON.parse(o.body) });
      return google();
    };
    app = await startPgApp('ozgun');
    svc = await import('../src/modules/system/app_check.service.js');
    rules = await import('../src/modules/system/app_check.rules.js');
    sess = await import('../src/modules/users/sessions.service.js');
    me = await app.mkUser();
  });
  beforeEach(async () => { await q('DELETE FROM app_signers'); svc.clearSignerCache(); asked.length = 0; google = () => { throw new Error('ağ yok'); }; });
  after(async () => { await app?.stop(); globalThis.fetch = realFetch; });

  test('ayar: gerçek imza öğrenilmeden liste boş gider, öğrenilince uygulamaya gider', async () => {
    const cfg = async () => (await app.call('GET', '/api/app/config')).body.appCheck;
    assert.deepEqual(await cfg(), { project: '123456', signers: [] });
    await knowPlay();
    assert.deepEqual(await cfg(), { project: '123456', signers: [...rules.DIRECT_SIGNERS, PLAY] });
  });

  test('Google "özgün" derse geçer ve gerçek Play imzası öğrenilir', async () => {
    const s = await login(me); google = () => Response.json(paper('PLAY_RECOGNIZED', PLAY));
    const r = await send(s, { token: 'belge', signers: [PLAY], installer: VENDING, pkg: rules.PACKAGE });
    assert.equal(r.status, 200);
    assert.deepEqual(await q('SELECT sha256, source FROM app_signers'), [{ sha256: PLAY, source: 'google' }]);
    const x = await row(s); assert.equal(x.app_check, 'ok'); assert.equal(x.revoked_at, null);
    // Belge yalnız bizim uygulama adımızla ve doğru yetkiyle Google'a gider.
    const call = asked.find((a) => a.url); assert.match(call.url, /\/v1\/com\.trlive\.tr_live:decodeIntegrityToken$/);
    assert.equal(call.auth, 'Bearer erisim'); assert.deepEqual(call.body, { integrityToken: 'belge' });
    const jwt = asked.find((a) => typeof a === 'string'); if (jwt) assert.match(Buffer.from(jwt.split('.')[1], 'base64url').toString(), /auth\/playintegrity/);
  });

  test('kopya: Google başka imza derse oturum kapanır, olay yazılır, hesap yaşar', async () => {
    await knowPlay(); const other = await login(me); const s = await login(me);
    google = () => Response.json(paper('UNRECOGNIZED_VERSION', FAKE));
    // Kopya, telefondan gerçek imzayı ve "Play kurdu" bilgisini söylese de Google'ın belgesi geçerlidir.
    const r = await send(s, { token: 'belge', signers: [PLAY], installer: VENDING, pkg: rules.PACKAGE });
    assert.equal(r.status, 403); assert.equal(r.body.code, 'app_modified'); assert.match(r.body.message, /değiştirilmiş/);
    const x = await row(s); assert.equal(x.app_check, 'modified'); assert.ok(x.revoked_at); assert.equal(x.revoke_reason, 'app_modified');
    assert.equal((await app.call('GET', '/api/me', { token: s.token })).status, 401);
    // Aynı kişinin başka telefondaki gerçek uygulaması etkilenmez.
    assert.equal((await app.call('GET', '/api/me', { token: other.token })).status, 200);
    const events = () => q(`SELECT detail FROM security_events WHERE event_type = 'app_modified' AND user_id = $1`, [me]);
    for (let i = 0; i < 50 && !(await events()).length; i += 1) await new Promise((ok) => { setTimeout(ok, 40); });
    assert.deepEqual((await events()).map((x) => x.detail), [{ kanit: 'google', surum: '9.9.9' }]);
  });

  test('Google\'a ulaşılamazsa kimse kilitlenmez; telefonun imzası yabancıysa kopya yine yakalanır', async () => {
    await knowPlay(); const s = await login(me);
    google = () => Response.json({ error: { status: 'PERMISSION_DENIED', message: 'x' } }, { status: 403 });
    assert.equal((await send(s, { token: 'belge', signers: [PLAY], installer: null, pkg: rules.PACKAGE })).status, 200);
    let x = await row(s); assert.equal(x.app_check, 'unknown'); assert.equal(x.app_check_note, 'Google 403 PERMISSION_DENIED');
    google = () => { throw new Error('ağ yok'); };
    assert.equal((await send(s, { token: 'belge', signers: [PLAY], installer: null, pkg: rules.PACKAGE })).status, 200);
    assert.equal((await send(s, { note: 'google -2', signers: [FAKE], installer: 'com.android.chrome', pkg: rules.PACKAGE })).status, 403);
    x = await row(s); assert.equal(x.app_check, 'modified'); assert.equal(x.app_check_note, 'imza');
  });

  test('gerçek Play imzası bilinmiyorken kimse kilitlenmez (kopya bile)', async () => {
    const s = await login(me); google = () => Response.json(paper('UNRECOGNIZED_VERSION', FAKE));
    assert.equal((await send(s, { token: 'belge', signers: [FAKE], installer: null, pkg: rules.PACKAGE })).status, 200);
    assert.equal((await row(s)).app_check, 'unknown'); assert.equal((await q('SELECT 1 FROM app_signers')).length, 0);
  });

  test('imzayı yalnız işletme sahibi öğretebilir; sıradan kullanıcı ve kopya öğretemez', async () => {
    const body = { signers: [PLAY], installer: VENDING, pkg: rules.PACKAGE };
    const s = await login(me); assert.equal((await send(s, body)).status, 200);
    assert.equal((await q('SELECT 1 FROM app_signers')).length, 0);
    const boss = { id: await app.mkUser(), is_owner: true, session_id: null };
    await svc.checkApp(boss, body, 'direct'); await svc.checkApp(boss, { ...body, installer: null }, 'play'); await svc.checkApp(boss, { ...body, pkg: 'com.baska' }, 'play');
    assert.equal((await q('SELECT 1 FROM app_signers')).length, 0);
    await svc.checkApp(boss, body, 'play');
    assert.deepEqual(await q('SELECT sha256, source FROM app_signers'), [{ sha256: PLAY, source: 'owner' }]);
  });

  test('bozuk istekler sunucuyu düşürmez; girişsiz istek alınmaz; durum ucu yalnız yöneticiye açık', async () => {
    await knowPlay(); const s = await login(me);
    for (const b of [{}, { signers: 'x', token: 5, installer: {}, pkg: [], note: { a: 1 } }, { signers: [null, 1, {}], note: "'; DROP TABLE users; --" }]) {
      assert.equal((await send(s, b)).status, 200, JSON.stringify(b));
    }
    assert.doesNotMatch((await row(s)).app_check_note, /['";<>]/);
    assert.equal((await send({ token: 'sahte' }, {})).status, 401);
    assert.equal((await app.call('GET', '/api/admin/security/app-check', { token: s.token })).status, 403);
  });

  test('yönetici durumu görür: sonuçlar, nedenler ve denetimi hiç göndermeyen yeni sürümler', async () => {
    await q('DELETE FROM user_sessions'); await knowPlay();
    const add = (platform, version, ago, check = null, note = null) => q(
      `INSERT INTO user_sessions(user_id, refresh_hash, expires_at, platform, app_version, last_used_at, app_check, app_check_note, app_check_at)
       VALUES($1, $2, NOW() + INTERVAL '1 day', $3, $4, NOW() - $5::interval, $6::varchar, $7, CASE WHEN $6::varchar IS NOT NULL THEN NOW() - $5::interval END)`,
      [me, crypto.randomBytes(32).toString('hex'), platform, version, ago, check, note]);
    await add('android', '2.194.0', '1 hour', 'ok', 'google'); await add('android', '2.194.0', '1 hour', 'modified', 'imza');
    await add('android', '2.194.0', '1 hour', 'unknown', 'google -3'); await add('android', '2.194.0', '2 days', 'ok', 'google');
    // Sessiz sayılan yalnız ilki: diğerleri eski sürüm, iOS, az önce açılmış, bir günden eski, sürümü bozuk.
    await add('android', '2.195.1', '1 hour');
    await add('android', '2.193.0', '1 hour'); await add('ios', '2.194.0', '1 hour'); await add('android', '2.194.0', '1 minute'); await add('android', '2.194.0', '2 days'); await add('android', 'x', '1 hour');
    const r = await app.call('GET', '/api/admin/security/app-check', { token: await app.tokenFor(await app.mkStaff()) });
    assert.equal(r.status, 200); assert.equal(r.body.projectId, 'p1');
    assert.deepEqual(r.body.signers.map((x) => [x.sha256, x.source]), [[PLAY, 'google']]);
    assert.deepEqual(r.body.day, { ok: 1, modified: 1, unknown: 1, google: 1, silent: 1, reasons: [{ note: 'google -3', n: 1 }] });
  });

  test('migration 169 iki kez çalışır, geri alınır, yeniden kurulur', async () => {
    const up = await fs.readFile('src/migrations/169_app_check.sql', 'utf8'); const down = await fs.readFile('../tools/sql/geri_al_169_app_check.sql', 'utf8');
    const cols = () => q(`SELECT column_name FROM information_schema.columns WHERE table_name = 'user_sessions' AND column_name LIKE 'app_check%'`).then((r) => r.length);
    await app.q(up); assert.equal(await cols(), 3);
    await app.q(down); assert.equal(await cols(), 0); assert.equal((await q(`SELECT to_regclass('app_signers') AS t`))[0].t, null);
    svc.clearSignerCache(); assert.deepEqual(await svc.playSigners(), []); // tablo yokken de uygulama ayarı çalışır
    await app.q(up); assert.equal(await cols(), 3);
  });
});
