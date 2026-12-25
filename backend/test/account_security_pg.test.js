// Oturum yenileme, e-posta kodu ve hesap silme — gerçek PostgreSQL + gerçek HTTP uçları, kendi geçici veritabanında.
//  S1 yanıtı kaybolan yenileme isteği kaç kez gelirse gelsin (süresi içinde) oturum düşmez; süresi geçince oturum kapanır
//  S2 e-posta kodunda en çok 5 deneme: art arda da aynı anda da
//  S3 şifre sıfırlama kodunda da aynı sınır; doğru kod bir kez çalışır
//  S4 silinen hesapta e-posta kalmaz, adres yeniden kullanılabilir (eskiden silinmiş hesaplarınki de)
//  S5 bir oturumda tek bildirim jetonu tutulur
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { skipPg, startPgApp, rnd } from './pg_app.js';

describe('Oturum, e-posta kodu ve hesap silme (PostgreSQL + HTTP)', { skip: skipPg, timeout: 120000 }, () => {
  let app; let hashCode;
  before(async () => {
    app = await startPgApp('hesap');
    ({ hashCode } = await import('../src/modules/notifications/email_codes.service.js'));
  });
  after(() => app?.stop());

  const session = async (userId) => {
    const token = `rt_${crypto.randomBytes(32).toString('base64url')}`;
    const id = (await app.one(
      `INSERT INTO user_sessions(user_id, refresh_hash, expires_at) VALUES($1,$2,NOW() + INTERVAL '1 day') RETURNING id`,
      [userId, crypto.createHash('sha256').update(token).digest('hex')],
    )).id;
    return { id, token };
  };
  const refresh = (token) => app.call('POST', '/api/auth/refresh', { body: { refreshToken: token, device: { appVersion: '9.9.9' } } });
  const code = async (email, purpose, userId, value = '123456') => (await app.one(
    `INSERT INTO email_codes(email, purpose, user_id, code_hash, expires_at) VALUES($1,$2,$3,$4,NOW() + INTERVAL '10 minutes') RETURNING id`,
    [email, purpose, userId, hashCode(email, purpose, value)],
  )).id;

  test('S1 yenileme yanıtı kaybolsa da oturum düşmez; süresi geçen eski token oturumu kapatır', async () => {
    const u = await app.mkUser();
    const s = await session(u);
    const first = await refresh(s.token);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    // Aynı eski token: art arda 3 kez ve aynı anda 5 kez → hep aynı yeni token.
    for (let i = 0; i < 3; i++) {
      const r = await refresh(s.token);
      assert.deepEqual([r.status, r.body.refreshToken], [200, first.body.refreshToken], `tekrar ${i + 1}`);
    }
    const many = await Promise.all(Array.from({ length: 5 }, () => refresh(s.token)));
    assert.ok(many.every((r) => r.status === 200 && r.body.refreshToken === first.body.refreshToken));
    assert.equal((await app.call('GET', '/api/me', { token: many[4].body.token })).status, 200);
    // Yeni token sırayı ilerletir; bir önceki token kısa süre daha geçerlidir, ondan eskisi tanınmaz.
    const second = await refresh(first.body.refreshToken);
    assert.notEqual(second.body.refreshToken, first.body.refreshToken);
    assert.equal((await refresh(first.body.refreshToken)).body.refreshToken, second.body.refreshToken);
    assert.equal((await refresh(s.token)).status, 401);
    // Kabul süresi tekrarlarla uzamaz: süre geçince eski token çalınmış sayılır, oturum kapanır.
    await app.q(`UPDATE user_sessions SET rotated_at = NOW() - INTERVAL '16 minutes' WHERE id = $1`, [s.id]);
    const late = await refresh(first.body.refreshToken);
    assert.equal(late.status, 401);
    assert.equal((await app.one(`SELECT revoke_reason FROM user_sessions WHERE id = $1`, [s.id])).revoke_reason, 'reuse');
    assert.equal((await refresh(second.body.refreshToken)).status, 401);
  });

  test('S2 e-posta doğrulama kodunda en çok 5 deneme', async () => {
    const [u, other] = [await app.mkUser(), await app.mkUser()];
    const [t, ot] = [await app.tokenFor(u), await app.tokenFor(other)];
    const email = `a_${rnd()}@ornek.test`;
    const confirm = (value, token = t) => app.call('POST', '/api/verify/email/confirm', { token, body: { email, code: value } });
    await code(email, 'verify', u);
    // Başkasının elindeki doğru kod onun hesabına yazılmaz ve kodu tüketmez.
    assert.equal((await confirm('123456', ot)).status, 403);
    const left = [];
    for (let i = 0; i < 4; i++) left.push((await confirm('000000')).body.message);
    assert.match(left[0], /3 deneme/); assert.match(left[2], /1 deneme/); assert.match(left[3], /Çok fazla/);
    assert.equal((await confirm('123456')).status, 429, 'hak bitince doğru kod da çalışmaz');
    assert.equal((await app.one(`SELECT email FROM users WHERE id = $1`, [u])).email, null);
    // Yeni kod: aynı anda 12 yanlış → yalnız 5'i karşılaştırılır.
    await app.q(`UPDATE email_codes SET used_at = NOW() WHERE email = $1`, [email]);
    const id = await code(email, 'verify', u);
    const burst = await Promise.all(Array.from({ length: 12 }, () => confirm('000000')));
    assert.equal(burst.filter((r) => r.status === 400).length, 5);
    assert.equal(burst.filter((r) => r.status === 429).length, 7);
    assert.equal((await app.one(`SELECT attempts FROM email_codes WHERE id = $1`, [id])).attempts, 5);
    await app.q(`UPDATE email_codes SET used_at = NOW() WHERE email = $1`, [email]);
    await code(email, 'verify', u);
    assert.equal((await confirm('123456')).status, 200);
    assert.equal((await app.one(`SELECT email FROM users WHERE id = $1`, [u])).email, email);
    assert.equal((await confirm('123456')).status, 410, 'aynı kod ikinci kez çalışmaz');
  });

  test('S3 şifre sıfırlama kodunda da en çok 5 deneme', async () => {
    const u = await app.mkUser();
    const email = `r_${rnd()}@ornek.test`;
    await app.q(`UPDATE users SET email = $2, email_verified_at = NOW() WHERE id = $1`, [u, email]);
    const reset = (value) => app.call('POST', '/api/verify/reset/email', { body: { email, code: value, password: 'YeniSifre123' } });
    await code(email, 'reset', u);
    const burst = await Promise.all(Array.from({ length: 12 }, () => reset('000000')));
    assert.deepEqual([burst.filter((r) => r.status === 400).length, burst.filter((r) => r.status === 429).length], [5, 7]);
    assert.equal((await reset('123456')).status, 429);
    assert.equal((await app.one(`SELECT password_hash FROM users WHERE id = $1`, [u])).password_hash, null);
    await app.q(`UPDATE email_codes SET used_at = NOW() WHERE email = $1`, [email]);
    await code(email, 'reset', u);
    const both = await Promise.all([reset('123456'), reset('123456')]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 410], 'doğru kod bir kez çalışır');
  });

  test('S4 silinen hesapta e-posta kalmaz; adres yeniden kullanılabilir', async () => {
    const gone = await app.mkUser();
    const email = `s_${rnd()}@ornek.test`;
    await app.q(`UPDATE users SET email = $2, email_verified_at = NOW(), phone = $3, phone_verified_at = NOW(), hidden_alias = '123456' WHERE id = $1`, [gone, email, `+90555${rnd().slice(0, 7)}`]);
    await code(email, 'reset', gone);
    const { deleteAccount } = await import('../src/modules/users/account_delete.service.js');
    await deleteAccount(gone);
    const row = await app.one(`SELECT account_status, email, email_verified_at, phone, phone_verified_at, hidden_alias, totp_secret FROM users WHERE id = $1`, [gone]);
    assert.deepEqual(row, { account_status: 'deleted', email: null, email_verified_at: null, phone: null, phone_verified_at: null, hidden_alias: null, totp_secret: null });
    assert.equal(Number((await app.one(`SELECT COUNT(*) AS n FROM email_codes WHERE user_id = $1`, [gone])).n), 0);
    // Önceki sürümde silinmiş hesapta adres duruyor olabilir: yeni sahibi doğrulayınca eskisinden kalkar.
    await app.q(`UPDATE users SET email = $2, email_verified_at = NOW() WHERE id = $1`, [gone, email]);
    const fresh = await app.mkUser();
    await code(email, 'verify', fresh);
    const r = await app.call('POST', '/api/verify/email/confirm', { token: await app.tokenFor(fresh), body: { email, code: '123456' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await app.one(`SELECT email FROM users WHERE id = $1`, [gone])).email, null);
    // Yaşayan hesabın doğrulanmış adresi alınamaz.
    const thief = await app.mkUser();
    await code(email, 'verify', thief);
    assert.equal((await app.call('POST', '/api/verify/email/confirm', { token: await app.tokenFor(thief), body: { email, code: '123456' } })).status, 409);
    assert.equal((await app.one(`SELECT email FROM users WHERE id = $1`, [fresh])).email, email);
  });

  test('S5 bir oturumda tek bildirim jetonu', async () => {
    const { savePushToken } = await import('../src/modules/notifications/fcm.service.js');
    const u = await app.mkUser();
    const [a, b] = [await session(u), await session(u)];
    const tok = () => `jeton_${rnd()}${rnd()}${rnd()}`;
    for (let i = 0; i < 4; i++) await savePushToken(u, a.id, tok());
    const [last, other] = [tok(), tok()];
    await savePushToken(u, b.id, other); await savePushToken(u, a.id, last);
    assert.deepEqual((await app.q(`SELECT token FROM push_tokens WHERE user_id = $1`, [u])).rows.map((x) => x.token).sort(), [last, other].sort());
  });
});
