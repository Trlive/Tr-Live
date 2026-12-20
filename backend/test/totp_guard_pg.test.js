// SEC-03: 2FA kodu kaba kuvvet kilidi + giriş kodunun tek kullanımlığı (migration 157, totp_guard) — gerçek PostgreSQL.
// Yalnız izole test veritabanında çalışır (DATABASE_URL).
//
// Kanıtlanan:
//  G1  10 hatalı kod → kod doğrulaması 15 dk kapanır (429); kapalıyken DOĞRU kod da kabul edilmez
//  G2  doğru kod sayacı sıfırlar (9 hata + doğru + 9 hata → hâlâ açık)
//  G3  girişte (singleUse) aynı zaman adımının kodu ikinci kez reddedilir ve hatalı deneme sayılır; sonraki adım geçer
//  G4  yetkili işlem onayında (singleUse yok) aynı kod 30 sn içinde ikinci kez geçer
//  G5  kurtarma kodu bir kez geçer, ikinci kez geçmez
//  G6  sayaç hesap başınadır: bir hesabın kilidi diğerini etkilemez
//  G7  eşzamanlı 20 hatalı deneme sayacı kaybetmez (satır kilidi) → kilit oluşur
//  G8  kilit süresi dolunca yeniden 10 hak
//  G9  HTTP: /api/auth/login 10 hatalı koddan sonra 429; aynı kodla ikinci giriş 401
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

const skip = !process.env.DATABASE_URL && 'DATABASE_URL yok';
process.env.JWT_SECRET ||= 'totp-guard-pg-test-secret-0123456789abcdef';
process.env.FIREWALL_ENABLED = 'false';
process.env.NODE_ENV ||= 'test';
const rnd = () => Math.random().toString(36).slice(2, 10);

describe('2FA kod kilidi ve tek kullanım (PostgreSQL)', { skip, timeout: 120000 }, () => {
  let db; let tf; let totp; let bcrypt; let server; let base;
  const users = [];
  const NOW = Date.now();
  const step = Math.floor(NOW / 30000);

  const mkUser = async () => {
    const name = 'tg_' + rnd();
    const secret = totp.newSecret();
    const hash = await bcrypt.hash('sifre123', 4);
    const u = (await db.query(
      `INSERT INTO users(username, display_name, password_hash, totp_secret, totp_enabled_at)
       VALUES($1,$1,$2,$3,NOW()) RETURNING id, username`, [name, hash, secret],
    )).rows[0];
    users.push(u.id);
    return { ...u, secret };
  };
  const wrong = (secret) => { // pencerede (±1) eşleşmeyen 6 haneli kod
    const near = new Set([-1, 0, 1].map((d) => totp.codeFor(secret, step + d)));
    for (let i = 0; ; i++) { const c = String(100000 + i); if (!near.has(c)) return c; }
  };
  const guard = async (id) => (await db.query(`SELECT fails, locked_until, last_step FROM totp_guard WHERE user_id = $1`, [id])).rows[0];

  before(async () => {
    db = await import('../src/infrastructure/database/database.js');
    tf = await import('../src/modules/users/two_factor.service.js');
    totp = await import('../src/modules/users/totp.service.js');
    bcrypt = (await import('bcryptjs')).default;
    const { app } = await import('../src/app.js');
    await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(async () => {
    if (users.length) await db.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [users]);
    server?.close();
    await db.closeDb();
  });

  test('G1 10 hatalı kod → 429, kapalıyken doğru kod da geçmez', async () => {
    const u = await mkUser();
    for (let i = 0; i < tf.TOTP_MAX_FAILS; i++) assert.equal(await tf.verifyLogin(u.id, wrong(u.secret), { now: NOW }), false);
    const g = await guard(u.id);
    assert.ok(g.locked_until && new Date(g.locked_until) > new Date(), 'kilit kuruldu');
    await assert.rejects(tf.verifyLogin(u.id, totp.codeFor(u.secret, step), { now: NOW }), (e) => e.status === 429);
  });

  test('G2 doğru kod sayacı sıfırlar', async () => {
    const u = await mkUser();
    for (let i = 0; i < 9; i++) await tf.verifyLogin(u.id, wrong(u.secret), { now: NOW });
    assert.equal((await guard(u.id)).fails, 9);
    assert.equal(await tf.verifyLogin(u.id, totp.codeFor(u.secret, step), { now: NOW }), true);
    assert.equal((await guard(u.id)).fails, 0);
    for (let i = 0; i < 9; i++) await tf.verifyLogin(u.id, wrong(u.secret), { now: NOW });
    assert.equal((await guard(u.id)).locked_until, null);
  });

  test('G3 girişte aynı adımın kodu ikinci kez reddedilir; sonraki adım geçer', async () => {
    const u = await mkUser();
    const c = totp.codeFor(u.secret, step);
    assert.equal(await tf.verifyLogin(u.id, c, { now: NOW, singleUse: true }), true);
    assert.equal(await tf.verifyLogin(u.id, c, { now: NOW, singleUse: true }), false, 'tekrar reddedildi');
    assert.equal((await guard(u.id)).fails, 1, 'tekrar hatalı deneme sayıldı');
    // bir önceki adımın kodu da (daha eski) reddedilir
    assert.equal(await tf.verifyLogin(u.id, totp.codeFor(u.secret, step - 1), { now: NOW, singleUse: true }), false);
    assert.equal(await tf.verifyLogin(u.id, totp.codeFor(u.secret, step + 1), { now: NOW + 30000, singleUse: true }), true);
  });

  test('G4 yetkili işlem onayında aynı kod iki kez geçer', async () => {
    const u = await mkUser();
    const c = totp.codeFor(u.secret, step);
    assert.equal(await tf.verifyLogin(u.id, c, { now: NOW }), true);
    assert.equal(await tf.verifyLogin(u.id, c, { now: NOW }), true);
    // yetkili işlem onayı aynı kodla yapılan girişi engellemez; giriş kodu yakar
    assert.equal(await tf.verifyLogin(u.id, c, { now: NOW, singleUse: true }), true);
    assert.equal(await tf.verifyLogin(u.id, c, { now: NOW, singleUse: true }), false);
  });

  test('G5 kurtarma kodu tek kullanımlık', async () => {
    const u = await mkUser();
    const rc = 'abcd-efgh-' + rnd();
    await db.query(`INSERT INTO user_recovery_codes(user_id, code_hash) VALUES($1,$2)`, [u.id, totp.hashRecovery(rc)]);
    assert.equal(await tf.verifyLogin(u.id, rc, { now: NOW, singleUse: true }), true);
    assert.equal(await tf.verifyLogin(u.id, rc, { now: NOW, singleUse: true }), false);
  });

  test('G6 kilit hesap başına', async () => {
    const a = await mkUser(); const b = await mkUser();
    for (let i = 0; i < tf.TOTP_MAX_FAILS; i++) await tf.verifyLogin(a.id, wrong(a.secret), { now: NOW });
    await assert.rejects(tf.verifyLogin(a.id, wrong(a.secret), { now: NOW }), (e) => e.status === 429);
    assert.equal(await tf.verifyLogin(b.id, totp.codeFor(b.secret, step), { now: NOW }), true);
  });

  test('G7 eşzamanlı 20 hatalı deneme sayacı kaybetmez', async () => {
    const u = await mkUser();
    const res = await Promise.allSettled(Array.from({ length: 20 }, () => tf.verifyLogin(u.id, wrong(u.secret), { now: NOW })));
    const falses = res.filter((r) => r.status === 'fulfilled' && r.value === false).length;
    const locked = res.filter((r) => r.status === 'rejected' && r.reason?.status === 429).length;
    assert.equal(falses, tf.TOTP_MAX_FAILS, 'tam 10 deneme değerlendirildi');
    assert.equal(locked, 10, 'kalanı kilide takıldı');
  });

  test('G8 kilit süresi dolunca yeniden hak', async () => {
    const u = await mkUser();
    for (let i = 0; i < tf.TOTP_MAX_FAILS; i++) await tf.verifyLogin(u.id, wrong(u.secret), { now: NOW });
    await db.query(`UPDATE totp_guard SET locked_until = NOW() - INTERVAL '1 second' WHERE user_id = $1`, [u.id]);
    assert.equal(await tf.verifyLogin(u.id, totp.codeFor(u.secret, step), { now: NOW }), true);
  });

  test('G9 HTTP girişi: tekrar kod 401, 10 hata sonrası 429', async () => {
    const u = await mkUser();
    const login = (totpCode) => fetch(base + '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.9.' + rnd().length + '.1' },
      body: JSON.stringify({ username: u.username, password: 'sifre123', totpCode }),
    });
    const code = totp.codeFor(u.secret, Math.floor(Date.now() / 30000));
    assert.equal((await login(code)).status, 200);
    assert.equal((await login(code)).status, 401, 'aynı kod ikinci girişte reddedildi');
    for (let i = 0; i < tf.TOTP_MAX_FAILS - 1; i++) await login(wrong(u.secret));
    const r = await login(wrong(u.secret));
    assert.equal(r.status, 429);
  });
});
