// Uçtan uca testler: GERÇEK PostgreSQL + GERÇEK sunucu süreci.
// Çalıştırma:  TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/trlive_test npm run test:e2e
// Veritabanı boş/atılabilir olmalıdır. Testler sırayla çalışır ve birbirinin durumunu kullanır.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { codeFor } from '../src/modules/users/totp.service.js';
import { promisify } from 'node:util';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import crypto0 from 'node:crypto';
import { bucketOf } from '../src/modules/system/feature_flags.service.js';

const run = promisify(execFile);
const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DB = process.env.TEST_DATABASE_URL;
let APP_DB = null; // E2E_DB_ROLES=1: uygulamanın (trlive_app) bağlantısı
let FIN_DB = null; // E2E_DB_ROLES=1: ayrı finans (trlive_finance) bağlantısı
const PORT = Number(process.env.E2E_PORT || 3199);
const BASE = `http://127.0.0.1:${PORT}`;
const skip = !DB ? 'TEST_DATABASE_URL tanımlı değil' : false;

// Yalnız ünsüzler: harf ve rakam karışık etiket ara sıra (yaklaşık 140 koşuda bir) küfür süzgecine takılıp bütün testleri düşürüyordu.
const tag = Math.floor(Date.now() / 1000).toString(18).replace(/./g, (c) => 'bcdfghjklmnprstvwz'[Number.parseInt(c, 18)]);
const env = {
  ...process.env, NODE_ENV: 'test', PORT: String(PORT), DATABASE_URL: DB, DATABASE_SSL: 'false',
  JWT_SECRET: 'e2e-secret-e2e-secret-e2e-secret-1234567890', FIREWALL_ENABLED: 'false', GLOBAL_GIFT_MIN_COINS: '100',
  ADMIN_USERNAMES: `e2e_${tag}_boss`,
  // Paket 1: işletme sahibi uygulama ID'siyle tanımlanır (U.d'ye bu ID verilir).
  OWNER_USER_IDS: '9990001',
  UPLOAD_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'trlive-up-')),
  PAYTR_MERCHANT_ID: '100', PAYTR_MERCHANT_KEY: 'e2e-paytr-key', PAYTR_MERCHANT_SALT: 'e2e-paytr-salt', PAYTR_TEST_MODE: '1',
  USDT_TRC20_ADDRESS: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE', PUBLIC_BASE_URL: `http://127.0.0.1:${PORT}`,
  GC_E2E_PROVIDER_KEY: 'e2e-game-center-provider-secret-key',
  PANEL_LINK_ADMIN: 'https://e2e.example/AdminGate0123456789abcdefABCDEF', PANEL_LINK_DEALER: 'https://e2e.example/DealerGate0123456789abcdefAB',
};

let server; let pool;
const sql = (q, p = []) => pool.query(q, p);
// Owner→kullanıcı Coin üretimi (owner_adjust) artık yalnızca owner yetkili bağlantıdan (sunucu paneli = süper kullanıcı)
// yapılır; uygulama ucu 409 döner (migration 129). Testte panelin yaptığını taklit eder: süper kullanıcı havuzuyla
// finance_actor ayarlanıp owner_adjust yazılır.
async function ownerMintUser(userId, amount, reason = 'e2e owner özel') {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query(`SELECT set_config('trlive.finance_actor', (SELECT user_id::text FROM finance_owners LIMIT 1), true)`);
    const cur = (await c.query(`SELECT coins FROM users WHERE id = $1 FOR UPDATE`, [userId])).rows[0];
    const after = BigInt(cur.coins) + BigInt(amount);
    if (after < 0n) throw new Error('bakiye negatife düşemez');
    await c.query(`UPDATE users SET coins = $1, updated_at = now() WHERE id = $2`, [after.toString(), userId]);
    await c.query(`INSERT INTO wallet_transactions(user_id, transaction_type, coin_amount, description) VALUES($1,'owner_adjust',$2,$3)`, [userId, String(amount), reason]);
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
}
// Owner işaretiyle (sunucu paneli gibi) tek SQL yazımı: mali korumalı tabloları test sonunda eski hâline getirmek için.
async function ownerSql(q, p = []) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query(`SELECT set_config('trlive.finance_actor', (SELECT user_id::text FROM finance_owners LIMIT 1), true)`);
    const r = await c.query(q, p);
    await c.query('COMMIT');
    return r;
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
}
const giveWip = (u, level) => sql(
  `INSERT INTO user_wip(user_id, level, starts_at, expires_at, is_active) VALUES($1,$2,NOW(),NOW()+INTERVAL '1 day',TRUE)
   ON CONFLICT (user_id) DO UPDATE SET level=$2, expires_at=NOW()+INTERVAL '1 day', is_active=TRUE`, [u.id, level]);
const dropWip = (u) => sql(`DELETE FROM user_wip WHERE user_id = $1`, [u.id]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, p, { body, token, headers = {}, raw } = {}) {
  const res = await fetch(BASE + p, {
    method,
    headers: { ...(raw ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  let json = null;
  try { json = await res.json(); } catch { /* gövde yok */ }
  return { status: res.status, body: json };
}
const ok = (r, msg = '') => assert.ok(r.status >= 200 && r.status < 300, `${msg} → HTTP ${r.status} ${JSON.stringify(r.body)}`);
const status = (r, code, msg = '') => assert.equal(r.status, code, `${msg} → HTTP ${r.status} ${JSON.stringify(r.body)}`);

async function register(name) {
  const r = await api('POST', '/api/auth/register', { body: { username: `e2e_${tag}_${name}`, password: 'sifre123', displayName: `Kişi ${name}` } });
  ok(r, `kayıt ${name}`);
  return { id: r.body.user.id, token: r.body.token, username: `e2e_${tag}_${name}` };
}
/** Kişiyi onaylı yayıncı yapar ve Yayıncı Kayıt Anlaşması'nı onaylatır (maaşın kapısı). */
async function acceptHostContract(u) {
  await sql(`INSERT INTO broadcasters(user_id, status, approved_at) VALUES($1, 'approved', NOW()) ON CONFLICT (user_id) DO UPDATE SET status = 'approved'`, [u.id]);
  const d = await api('GET', '/api/contracts/broadcaster', { token: u.token });
  ok(d, 'yayıncı anlaşması metni');
  status(await api('POST', '/api/contracts/broadcaster/accept', { token: u.token, body: { sha256: d.body.sha256 } }), 201);
}
/** Cihazlı oturum açar ve iki adımlı doğrulamayı kurar: dönen oturum ayrıcalıklı işlemler için yeterlidir (Paket 1). */
async function elevate(u, password = 'sifre123') {
  const l = await api('POST', '/api/auth/login', { body: { username: u.username, password, device: { id: `e2edev_${u.username}`.slice(0, 64), name: 'e2e', platform: 'android' } } });
  ok(l, 'cihazlı giriş');
  const token = l.body.token;
  const s = await api('POST', '/api/auth/2fa/setup', { token });
  ok(s, '2FA kurulumu');
  const c = await api('POST', '/api/auth/2fa/confirm', { token, body: { code: codeFor(s.body.secret, Math.floor(Date.now() / 30000)) } });
  ok(c, '2FA onayı');
  u.token = token;
  u.totpSecret = s.body.secret;
  return u;
}
const coins = async (u) => BigInt((await sql('SELECT coins FROM users WHERE id=$1', [u.id])).rows[0].coins);
const diamonds = async (u) => BigInt((await sql('SELECT diamonds FROM users WHERE id=$1', [u.id])).rows[0].diamonds);

const U = {}; let roomId; let rose; let heart;

before(async () => {
  if (skip) return;
  pool = new pg.Pool({ connectionString: DB });
  await run(process.execPath, ['src/infrastructure/database/migration_runner.js'], { cwd: dir, env });
  // Paket 1 (E2E_DB_ROLES=1): sunucudaki geçişin aynısı. Şema süper kullanıcıyla kuruldu → rol ayrımı uygulanır →
  // migration ayrı hesapla yeniden çalışır → uygulama süper olmayan trlive_app ile başlar ve tüm testler onunla koşar.
  if (process.env.E2E_DB_ROLES === '1') {
    const pw = { app_pw: 'e2eapp', mig_pw: 'e2emig', ro_pw: 'e2ero', fin_pw: 'e2efin' };
    const rolesSql = fs.readFileSync(new URL('../../deploy/oracle/db_roles.sql', import.meta.url), 'utf8')
      .replace(/:'(app_pw|mig_pw|ro_pw|fin_pw)'/g, (_, k) => `'${pw[k]}'`);
    await pool.query(rolesSql);
    const u = new URL(DB);
    const as = (user, pass) => { const x = new URL(u); x.username = user; x.password = pass; return x.toString(); };
    await run(process.execPath, ['src/infrastructure/database/migration_runner.js'], {
      cwd: dir, env: { ...env, MIGRATION_DATABASE_URL: as('trlive_migrator', pw.mig_pw), MIGRATION_SET_ROLE: 'trlive_owner' },
    });
    env.DATABASE_URL = as('trlive_app', pw.app_pw);
    // Paket 1: işletme sahibi mali uçları AYRI trlive_finance bağlantısını kullanır (migration 130); trlive_app mint yazamaz.
    env.FINANCE_DATABASE_URL = as('trlive_finance', pw.fin_pw);
    APP_DB = env.DATABASE_URL;
    const who = await new pg.Pool({ connectionString: env.DATABASE_URL }).query(`SELECT current_user AS u, (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS s`);
    assert.equal(who.rows[0].u, 'trlive_app');
    assert.equal(who.rows[0].s, false, 'uygulama süper kullanıcı değil');
    const appPool = new pg.Pool({ connectionString: env.DATABASE_URL });
    await assert.rejects(appPool.query('CREATE TABLE yetki_denemesi(x int)'), /permission denied/, 'uygulama tablo oluşturamaz');
    await assert.rejects(appPool.query('UPDATE financial_audit_logs SET action = action WHERE false'), /permission denied/, 'denetim kaydı değiştirilemez');
    await assert.rejects(appPool.query('DELETE FROM financial_audit_logs WHERE false'), /permission denied/, 'denetim kaydı silinemez');
    await appPool.end();
    const roPool = new pg.Pool({ connectionString: as('trlive_ro', pw.ro_pw) });
    await assert.rejects(roPool.query(`UPDATE users SET coins = coins WHERE false`), /permission denied/, 'salt okunur rol yazamaz');
    await roPool.end();
    FIN_DB = as('trlive_finance', pw.fin_pw); // Konu 3 doğrudan rol testi için (kullanıcılar oluştuktan sonra)
  }
  // Beta finans kilidi (migration 165): kurulumda AÇIK gelir (beta güvenliği). Bu takım finans iş mantığını sınar; kilidin
  // kendisi test/finance_lock_pg.test.js'te ayrıca kanıtlanır. Varsayılanı doğrula, sonra yalnız bu test veritabanında kapat.
  const lk = (await sql(`SELECT key, value FROM finance_switches WHERE key IN ('financial_lock','beta_test_mode') ORDER BY key`)).rows;
  assert.deepEqual(lk.map((r) => [r.key, r.value]), [['beta_test_mode', true], ['financial_lock', true]], 'migration 165 kilidi açık kurar');
  await sql(`UPDATE finance_switches SET value = 'false' WHERE key IN ('financial_lock','beta_test_mode')`);
  server = spawn(process.execPath, ['src/server.js'], { cwd: dir, env, stdio: ['ignore', 'inherit', 'inherit'] });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${BASE}/health`)).ok) return; } catch { /* henüz kalkmadı */ }
    await sleep(500);
  }
  throw new Error('Sunucu 30 sn içinde açılmadı');
});

after(async () => {
  if (server) { server.kill('SIGTERM'); await sleep(300); }
  if (pool) {
    await pool.end();
    // Bazı testler servisleri doğrudan çağırır; o bağlantılar kapatılmazsa süreç bitmeden 5 dk bekler.
    await (await import('../src/infrastructure/database/database.js')).closeDb();
  }
});

test('sağlık ve kayıt/giriş', { skip, timeout: 60000 }, async () => {
  const h = await api('GET', '/health');
  ok(h);
  for (const n of ['a', 'b', 'c', 'd', 'f', 'g', 'h', 'e', 'x']) U[n] = await register(n);
  const dup = await api('POST', '/api/auth/register', { body: { username: U.a.username.toUpperCase(), password: 'sifre123' } });
  status(dup, 409, 'büyük/küçük harf duyarsız tekrar');
  status(await api('POST', '/api/auth/register', { body: { username: 'x', password: 'sifre123' } }), 400, 'kısa kullanıcı adı');
  status(await api('POST', '/api/auth/register', { body: { username: `okay_${tag}`, password: '123' } }), 400, 'kısa şifre');
  const login = await api('POST', '/api/auth/login', { body: { username: U.a.username, password: 'sifre123' } });
  ok(login, 'giriş');
  status(await api('POST', '/api/auth/login', { body: { username: U.a.username, password: 'yanlis' } }), 401, 'yanlış şifre');
  const me = await api('GET', '/api/me', { token: U.a.token });
  ok(me);
  assert.equal(me.body.user.id, U.a.id);
  status(await api('GET', '/api/me'), 401, 'token yok');
  // Kullanım koşulları onayı: sunucudan GERİDE sürüm kaydedilir (eski uygulama onayı kaybolmaz); ileri/biçimsiz sürüm 409.
  status(await api('POST', '/api/me/accept-terms', { token: U.a.token, body: { version: '2999-01-01', adult: true } }), 409, 'ileri sürüm reddedilir');
  status(await api('POST', '/api/me/accept-terms', { token: U.a.token, body: { version: 'x', adult: true } }), 409, 'biçimsiz sürüm reddedilir');
  const oldTerms = await api('POST', '/api/me/accept-terms', { token: U.a.token, body: { version: '2026-11-01', adult: true } });
  ok(oldTerms, 'eski sürüm onayı kaydedilir');
  assert.equal(oldTerms.body.termsVersion, '2026-11-01');
  status(await api('GET', '/api/rooms/abc/members', { token: U.a.token }), 400, 'geçersiz UUID 500 değil 400 olmalı');
  await sql(`UPDATE users SET coins = 100000, silver = 100000 WHERE id = ANY($1::uuid[])`, [Object.values(U).map((u) => u.id)]);
  await sql(`UPDATE users SET system_role = 'admin' WHERE id = $1`, [U.d.id]);
  // Yönetici rolü verilince tetikleyici kendi ID'sini atar; owner ID'si ayrı adımda verilir.
  await sql(`UPDATE users SET public_id = '9990001' WHERE id = $1`, [U.d.id]);
  // Migration 128: mali işlem koruması. Canlıda finance_owners.sh OWNER_USER_IDS'ten eşitler; testte doğrudan eklenir.
  await sql(`INSERT INTO finance_owners(user_id) VALUES ($1) ON CONFLICT DO NOTHING`, [U.d.id]);
  // Migration 164'ün tek seferlik Plan B geçişi bu testte çalışmasın: maaş tablosu adımları kendi tablolarını kurar.
  await sql(`UPDATE finance_rollouts SET applied_at = NOW(), result = '{"skipped":"e2e"}' WHERE applied_at IS NULL`);
  // Paket 1: 2FA'sız yönetici oturumu ayrıcalıklı işlem yapamaz.
  const noMfa = await api('GET', '/api/admin/app-config', { token: U.d.token });
  status(noMfa, 403, '2FA olmadan yönetici paneli kapalı');
  assert.equal(noMfa.body.code, 'mfa_required');
  await elevate(U.d);
  assert.equal((await api('GET', '/api/me', { token: U.d.token })).body.user.isOwner, true, 'U.d işletme sahibi');
  const gifts = await api('GET', '/api/gifts', { token: U.a.token });
  ok(gifts);
  rose = gifts.body.gifts.find((g) => g.name === 'Rose');
  heart = gifts.body.gifts.find((g) => g.name === 'Heart');
  assert.ok(rose && heart, 'tohum hediyeleri (Rose, Heart) bulunmalı');
});

test('giriş kilidi: 5 hatalı denemeden sonra doğru şifre bile 429', { skip, timeout: 60000 }, async () => {
  for (let i = 0; i < 5; i++) status(await api('POST', '/api/auth/login', { body: { username: U.x.username, password: 'yanlis' } }), 401);
  status(await api('POST', '/api/auth/login', { body: { username: U.x.username, password: 'sifre123' } }), 429, 'kilitli');
});

test('profil: düzenleme, arama, takip, gizli mod, avatar yükleme, engelleme etkisi', { skip, timeout: 60000 }, async () => {
  ok(await api('PATCH', '/api/me', { token: U.b.token, body: { bio: 'merhaba', city: 'İstanbul', gender: 'other', whoCanDm: 'everyone' } }));
  status(await api('PATCH', '/api/me', { token: U.b.token, body: { gender: 'zzz' } }), 400);
  status(await api('PATCH', '/api/me', { token: U.b.token, body: { avatarUrl: 'http://x/y.png' } }), 400, 'https zorunlu');
  const s = await api('GET', `/api/users/search?q=${encodeURIComponent(`e2e_${tag}_b`)}`, { token: U.a.token });
  ok(s);
  assert.ok(s.body.users.some((u) => u.id === U.b.id));
  ok(await api('POST', `/api/users/${U.b.id}/follow`, { token: U.a.token }));
  const prof = await api('GET', `/api/users/${U.b.id}`, { token: U.a.token });
  ok(prof);
  assert.equal(prof.body.profile.isFollowing, true);
  assert.equal(prof.body.profile.followers, 1);
  assert.equal(prof.body.profile.coins, undefined, 'başkasının bakiyesi görünmemeli');
  // gizli mod: WIP 10 ayrıcalığı (üyeliği olmayan açamaz)
  assert.equal((await api('PATCH', '/api/me', { token: U.c.token, body: { isHidden: true } })).status, 403, 'gizli kullanıcı WIP 10 ister');
  await giveWip(U.c, 10);
  ok(await api('PATCH', '/api/me', { token: U.c.token, body: { isHidden: true } }));
  const hidden = await api('GET', `/api/users/${U.c.id}`, { token: U.a.token });
  assert.equal(hidden.body.profile.displayName, 'Gizli Kullanıcı');
  const s2 = await api('GET', `/api/users/search?q=${encodeURIComponent(`e2e_${tag}_c`)}`, { token: U.a.token });
  assert.ok(!s2.body.users.some((u) => u.id === U.c.id), 'gizli kullanıcı aramada çıkmamalı');
  ok(await api('PATCH', '/api/me', { token: U.c.token, body: { isHidden: false } }));
  await dropWip(U.c);
  // avatar (1x1 png)
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const up = await api('PUT', '/api/me/avatar', { token: U.b.token, raw: png, headers: { 'Content-Type': 'image/png' } });
  ok(up, 'avatar');
  const img = await fetch(BASE + up.body.url);
  assert.equal(img.status, 200);
  const bad = await api('PUT', '/api/me/avatar', { token: U.b.token, raw: Buffer.from('not an image at all'), headers: { 'Content-Type': 'image/png' } });
  status(bad, 400, 'sahte görsel reddedilmeli');
});

test('oda: oluşturma, etiket, katılma, mikrofon, üyeler', { skip, timeout: 60000 }, async () => {
  const r = await api('POST', '/api/rooms', { token: U.a.token, body: { name: 'E2E Oda', seatCount: 8, tags: ['müzik', 'sohbet'] } });
  ok(r, 'oda');
  roomId = r.body.room.id;
  // kalıcı oda: aynı türde ikinci "oda aç" yeni oda açmaz, mevcut odayı döndürür; ad ve etiketler profildeki gibi kalır
  const second = await api('POST', '/api/rooms', { token: U.a.token, body: { name: 'İkinci', tags: ['başka'] } });
  status(second, 200, 'aynı odaya girer');
  assert.equal(second.body.room.id, roomId);
  assert.equal(second.body.room.name, 'E2E Oda');
  const list = await api('GET', `/api/rooms?tag=${encodeURIComponent('müzik')}`);
  ok(list);
  const row = list.body.rooms.find((x) => x.id === roomId);
  assert.ok(row, 'oda listede');
  assert.equal(row.id, roomId, 'oda kimliği sahip kimliğiyle karışmamalı');
  assert.equal(row.ownerId, U.a.id);
  for (const n of ['b', 'c', 'f']) ok(await api('POST', `/api/rooms/${roomId}/join`, { token: U[n].token }), `${n} katıl`);
  const take = await api('POST', `/api/rooms/${roomId}/mic/take`, { token: U.b.token, body: {} });
  ok(take);
  assert.equal(take.body.seatIndex, 1);
  status(await api('POST', `/api/rooms/${roomId}/mic/take`, { token: U.c.token, body: { seatIndex: 1 } }), 409, 'dolu koltuk');
  status(await api('POST', `/api/rooms/${roomId}/mic/take`, { token: U.c.token, body: { seatIndex: 0 } }), 409, '1 numarada oda sahibi oturuyor');
  const m = await api('GET', `/api/rooms/${roomId}/members`, { token: U.a.token });
  ok(m);
  const byId = Object.fromEntries(m.body.members.map((x) => [x.userId, x]));
  assert.equal(byId[U.a.id].seatIndex, 0);
  assert.equal(byId[U.b.id].seatIndex, 1);
  assert.equal(byId[U.b.id].user.coins, undefined, 'üye listesinde bakiye olmamalı');
});

test('amiral hediye (5.000.000 Coin): basım bütçesi, gönderim, şerit, defter ve mutabakat', { skip, timeout: 120000 }, async () => {
  const PRICE = 5000000n;
  // 1) Yönetici amiral hediyeyi oluşturur.
  const made = await api('POST', '/api/admin/gifts', {
    token: U.d.token,
    // Kategori 'vip' OLMAMALI: Vip hediyeleri WIP 3 ayrıcalığıdır (gifts.routes.js) ve bu
    // senaryoyu gönderen kişinin WIP'i yok — hediye değil, o kapı sınanmış olurdu. Vip kapısının
    // kendi sınavı aşağıda ("WIP yok → Vip hediye yok"). Ayrıca 5M'lik bir hediye Vip listesinde
    // kalsaydı, o sınav hediyeyi kategoriden seçtiği için bakiyesi yetmeyip kırılırdı.
    body: { name: `Amiral ${tag}`, coinPrice: String(PRICE), animationUrl: 'https://cdn.example.com/amiral.svga', animationFormat: 'svga', category: 'popular' },
  });
  ok(made, 'amiral hediye oluşturulmalı');
  const giftId = made.body.id;

  // 2) Gönderene test bütçesinden Coin basılır (bütçe sınırı ve kaydı birlikte denenir).
  const a0 = await coins(U.a); const b0 = await diamonds(U.b);
  const grant = await api('POST', `/api/admin/users/${U.a.id}/coins`, {
    token: U.d.token,
    body: { amount: String(PRICE), reason: 'Amiral hediye testi', budgetKey: 'system_test' },
    headers: { 'Idempotency-Key': `e2e-amiral-${tag}` },
  });
  ok(grant, 'test bütçesinden basım');
  assert.equal(grant.body.budget, 'system_test');
  assert.equal(await coins(U.a), a0 + PRICE);
  // Ayrı basım tablosu kaldırıldı: basım kaydı defterin kendisi (tür adı = bütçe anahtarı).
  const iss = await sql(`SELECT transaction_type AS budget_key, coin_amount AS coins FROM wallet_transactions WHERE user_id = $1 ORDER BY id DESC LIMIT 1`, [U.a.id]);
  assert.equal(iss.rows[0].budget_key, 'system_test');
  assert.equal(BigInt(iss.rows[0].coins), PRICE, 'basım kaydı tutarı');

  // 3) Hediye gönderilir.
  const sent = await api('POST', `/api/rooms/${roomId}/gifts/send`, {
    token: U.a.token, body: { giftId, quantity: 1, distribution: 'single', recipientId: U.b.id },
  });
  ok(sent, '5M hediye gönderimi');
  assert.equal(sent.body.totalCoins, String(PRICE), 'toplam tutar');
  assert.equal(await coins(U.a), a0, 'basılan Coin hediyeyle tam harcandı');
  assert.equal(await diamonds(U.b), b0 + PRICE, 'alıcının Elması 5M arttı');

  // 4) Defter: gönderende eksi, alıcıda artı tek satır.
  const led = await sql(
    `SELECT transaction_type, coin_amount, diamond_amount FROM wallet_transactions
      WHERE reference_id IN (SELECT id::text FROM gift_transactions WHERE gift_id = $1) ORDER BY transaction_type`, [giftId],
  );
  assert.equal(led.rows.length, 2, 'bir gönderen bir alıcı satırı');
  const recv = led.rows.find((x) => x.transaction_type === 'gift_received');
  const send = led.rows.find((x) => x.transaction_type === 'gift_sent');
  assert.equal(BigInt(send.coin_amount), -PRICE, 'gönderen satırı eksi olmalı');
  assert.equal(BigInt(recv.diamond_amount), PRICE, 'alıcı satırı artı olmalı');

  // 5) Global şerit: 5M eşiği fazlasıyla aşar.
  const feed = await api('GET', '/api/gifts/global/recent', { token: U.b.token });
  ok(feed, 'global şerit');
  assert.ok(feed.body.events.some((e) => e.coinAmount === String(PRICE)), '5M hediye şeride düşmeli');

  // 6) Seviye: 5M gönderim kullanıcıyı üst seviyelere taşır ama tavanı patlatmaz.
  const lv = await sql(`SELECT coin_level FROM users WHERE id = $1`, [U.a.id]);
  assert.ok(lv.rows[0].coin_level > 1 && lv.rows[0].coin_level < 300, `seviye aralık dışı: ${lv.rows[0].coin_level}`);

  // 7) Mutabakat: bu kadar büyük tutardan sonra bile bakiye ile defter birebir tutmalı.
  const rec = await api('POST', '/api/admin/finance/reconcile/run', { token: U.d.token });
  ok(rec, 'mutabakat çalışmalı');
  assert.equal(rec.body.mismatches, 0, 'amiral hediyeden sonra mutabakat farkı çıktı');

  // 8) Bütçe sınırı gerçekten uygulanıyor mu (10M sınır, 5M kullanıldı; 6M reddedilmeli).
  status(await api('POST', `/api/admin/users/${U.a.id}/coins`, {
    token: U.d.token, body: { amount: '6000000', reason: 'sınır denemesi', budgetKey: 'system_test' },
    headers: { 'Idempotency-Key': `e2e-amiral-over-${tag}` },
  }), 403, 'aylık bütçe sınırı aşılamamalı');

  // Amiral hediye katalogdan çekilir: sonraki testler ucuz hediyelerle çalışır (5M'lik bakiye isteyen
  // bir gönderim yanlışlıkla seçilmesin).
  await sql(`UPDATE gifts SET is_active = FALSE WHERE id = $1`, [giftId]);
});

test('hediye: tekli, KENDİNE hediye, eşit dağıtım, bakiye/muhasebe doğruluğu', { skip, timeout: 60000 }, async () => {
  const a0 = await coins(U.a); const b0 = await diamonds(U.b); const a0d = await diamonds(U.a);
  const single = await api('POST', `/api/rooms/${roomId}/gifts/send`, { token: U.a.token, body: { giftId: rose.id, quantity: 3, distribution: 'single', recipientId: U.b.id } });
  ok(single, 'tekli');
  assert.equal(single.body.totalCoins, '30');
  assert.equal(await coins(U.a), a0 - 30n);
  assert.equal(await diamonds(U.b), b0 + 30n);

  const self = await api('POST', `/api/rooms/${roomId}/gifts/send`, { token: U.a.token, body: { giftId: rose.id, quantity: 2, distribution: 'single', recipientId: U.a.id } });
  ok(self, 'kendine hediye');
  assert.equal(await diamonds(U.a), a0d + 20n, 'kendine hediyede Diamond artar');
  assert.equal(await coins(U.a), a0 - 50n, 'Coin düşer');

  const equal = await api('POST', `/api/rooms/${roomId}/gifts/send`, { token: U.a.token, body: { giftId: rose.id, quantity: 4, distribution: 'equal' } });
  ok(equal, 'eşit');
  assert.equal(equal.body.transactions.length, 2, 'mikrofondaki iki kişiye (A ve B)');
  const wt = await sql(`SELECT COUNT(*)::int AS n FROM wallet_transactions WHERE user_id = $1 AND transaction_type = 'gift_sent'`, [U.a.id]);
  assert.ok(wt.rows[0].n >= 4);

  const random = await api('POST', `/api/rooms/${roomId}/gifts/send`, { token: U.a.token, body: { giftId: rose.id, quantity: 10, distribution: 'random' } });
  ok(random, 'rastgele');
  assert.equal(random.body.transactions.reduce((s, t) => s + t.quantity, 0), 10);

  status(await api('POST', `/api/rooms/${roomId}/gifts/send`, { token: U.d.token, body: { giftId: rose.id, quantity: 1, distribution: 'single', recipientId: U.b.id } }), 403, 'odada olmayan gönderemez');
  await sql(`UPDATE users SET coins = 5 WHERE id = $1`, [U.c.id]);
  status(await api('POST', `/api/rooms/${roomId}/gifts/send`, { token: U.c.token, body: { giftId: rose.id, quantity: 1, distribution: 'single', recipientId: U.b.id } }), 400, 'yetersiz coin');
  await sql(`UPDATE users SET coins = 100000 WHERE id = $1`, [U.c.id]);
  status(await api('POST', `/api/rooms/${roomId}/gifts/send`, { token: U.a.token, body: { giftId: rose.id, quantity: 1, distribution: 'single', recipientId: U.d.id } }), 400, 'alıcı odada değil');
  status(await api('POST', `/api/rooms/${roomId}/gifts/send`, { token: U.a.token, body: { giftId: 'zzz', quantity: 1, distribution: 'single', recipientId: U.b.id } }), 400);
  // eşzamanlı karşılıklı hediyeler kilitlenme (deadlock) üretmemeli
  const results = await Promise.all(Array.from({ length: 12 }, (_, i) => api('POST', `/api/rooms/${roomId}/gifts/send`, {
    token: i % 2 ? U.a.token : U.b.token, body: { giftId: rose.id, quantity: 1, distribution: 'single', recipientId: i % 2 ? U.b.id : U.a.id } })));
  for (const r of results) status(r, 200, 'eşzamanlı hediye');
  const neg = await sql(`SELECT COUNT(*)::int AS n FROM users WHERE coins < 0 OR diamonds < 0`);
  assert.equal(neg.rows[0].n, 0);
  const ge = await sql(`SELECT COUNT(*)::int AS n FROM global_gift_events`);
  assert.ok(ge.rows[0].n >= 0);
  const wip = await api('GET', '/api/gifts/global/recent', { token: U.a.token });
  ok(wip);
});

test('roket: hediyeler odanın roketine yakıt olur (kendine hediye varsayılan sayılır, panelden kapatılır), ayar uçları yalnız yönetici', { skip, timeout: 60000 }, async () => {
  const before = await api('GET', `/api/rooms/${roomId}/rocket`, { token: U.a.token });
  ok(before, 'roket görünümü');
  assert.equal(before.body.rocket.levels.length, 5);
  assert.equal(before.body.rocket.enabled, true);
  assert.ok(before.body.rules.length >= 5);
  const f0 = BigInt(before.body.rocket.fuel);
  const toB = await api('POST', `/api/rooms/${roomId}/gifts/send`, { token: U.a.token, body: { giftId: rose.id, quantity: 3, distribution: 'single', recipientId: U.b.id } });
  ok(toB, 'B\'ye hediye');
  const afterB = await api('GET', `/api/rooms/${roomId}/rocket`, { token: U.a.token });
  // Önceki testteki art arda hediyeler (combo) BUFF'ı başlatmış olabilir: o durumda yakıt 2 kat eklenir.
  const mult = afterB.body.rocket.buffUntil ? 2n : 1n;
  assert.equal(BigInt(afterB.body.rocket.fuel) - f0, 30n * mult, 'başkasına gönderilen yakıt olur');
  assert.ok(BigInt(afterB.body.rocket.myFuel) >= 30n * mult);
  const toSelf = await api('POST', `/api/rooms/${roomId}/gifts/send`, { token: U.a.token, body: { giftId: rose.id, quantity: 2, distribution: 'single', recipientId: U.a.id } });
  ok(toSelf, 'kendine hediye');
  const afterSelf = await api('GET', `/api/rooms/${roomId}/rocket`, { token: U.a.token });
  const mult2 = afterSelf.body.rocket.buffUntil ? 2n : 1n;
  assert.equal(BigInt(afterSelf.body.rocket.fuel) - BigInt(afterB.body.rocket.fuel), 20n * mult2, 'kendine hediye de yakıt olur (varsayılan)');
  assert.match(afterSelf.body.rules[0], /kendine gönderilenler dahil/);
  status(await api('PUT', '/api/admin/rocket/self-fuel', { token: U.a.token, body: { selfFuel: false } }), 403, 'ayar yalnız yönetici');
  const off = await api('PUT', '/api/admin/rocket/self-fuel', { token: U.d.token, body: { selfFuel: false } });
  ok(off); assert.equal(off.body.selfFuel, false);
  const toSelf2 = await api('POST', `/api/rooms/${roomId}/gifts/send`, { token: U.a.token, body: { giftId: rose.id, quantity: 2, distribution: 'single', recipientId: U.a.id } });
  ok(toSelf2);
  const afterOff = await api('GET', `/api/rooms/${roomId}/rocket`, { token: U.a.token });
  assert.equal(afterOff.body.rocket.fuel, afterSelf.body.rocket.fuel, 'kapalıyken kendine hediye yakıt eklemez');
  assert.match(afterOff.body.rules[0], /Kendine gönderilen hediye yakıt sayılmaz/);
  ok(await api('PUT', '/api/admin/rocket/self-fuel', { token: U.d.token, body: { selfFuel: true } }));
  status(await api('GET', `/api/rooms/00000000-0000-4000-8000-000000000000/rocket`, { token: U.a.token }), 404);
  status(await api('GET', `/api/rooms/${roomId}/rocket`), 401);
  status(await api('GET', '/api/admin/rocket/config', { token: U.a.token }), 403, 'yönetici değil');
  status(await api('PUT', '/api/admin/rocket/config', { token: U.a.token, body: { levels: [] } }), 403);
  const cfg = await api('GET', '/api/admin/rocket/config', { token: U.d.token });
  ok(cfg, 'ayarlar');
  assert.equal(cfg.body.levels[0].target, '1000000');
  status(await api('PUT', '/api/admin/rocket/config', { token: U.d.token, body: { levels: [{ level: 1, target: '0' }] } }), 400, 'hedef 0 olamaz');
  status(await api('PUT', '/api/admin/rocket/config', { token: U.d.token, body: { levels: [{ level: 1, target: '1000000', pool: [{ storeItemId: '00000000-0000-4000-8000-000000000000', days: 1 }] }] } }), 404, 'olmayan eşya');
  status(await api('PUT', '/api/admin/rocket/config', { token: U.d.token, body: { levels: [{ level: 1, target: '1000000', pool: [{ storeItemId: '00000000-0000-4000-8000-000000000000', days: 999 }] }] } }), 400, 'gün sınırı');
  const put = await api('PUT', '/api/admin/rocket/config', { token: U.d.token, body: { levels: [{ level: 1, target: '1000000', mvp: [], pool: [] }] } });
  ok(put, 'ayar kaydı');
});

test('hediye: çoklu alıcı (her birine tam adet), Tüm Koltuk / Tüm Oda, sekmeler', { skip, timeout: 60000 }, async () => {
  const list = await api('GET', '/api/gifts', { token: U.a.token });
  ok(list);
  assert.ok(list.body.globalMinCoins);
  assert.ok(list.body.gifts.every((g) => ['event', 'popular', 'private', 'vip', 'lucky', 'cp'].includes(g.category)));
  const a0 = await coins(U.a);
  const each = await api('POST', `/api/rooms/${roomId}/gifts/send`, { token: U.a.token, body: { giftId: rose.id, quantity: 2, distribution: 'each', recipientIds: [U.b.id, U.c.id] } });
  ok(each, 'each');
  assert.equal(each.body.totalCoins, '40', 'adet × kişi');
  assert.equal(await coins(U.a), a0 - 40n);
  status(await api('POST', `/api/rooms/${roomId}/gifts/send`, { token: U.a.token, body: { giftId: rose.id, quantity: 1, distribution: 'each', recipientIds: [] } }), 400, 'boş alıcı listesi');
  status(await api('POST', `/api/rooms/${roomId}/gifts/send`, { token: U.a.token, body: { giftId: rose.id, quantity: 1, distribution: 'each', recipientIds: ['00000000-0000-4000-8000-000000000000'] } }), 400, 'odada olmayan alıcı');
  const mic = await api('POST', `/api/rooms/${roomId}/gifts/send`, { token: U.a.token, body: { giftId: rose.id, quantity: 1, distribution: 'all_mic' } });
  ok(mic, 'all_mic');
  assert.ok(mic.body.transactions.every((t) => t.receiverId !== U.a.id), 'kendine gitmez');
  const all = await api('POST', `/api/rooms/${roomId}/gifts/send`, { token: U.a.token, body: { giftId: rose.id, quantity: 1, distribution: 'all_room' } });
  ok(all, 'all_room');
  assert.ok(all.body.transactions.length >= 2);
  assert.ok(all.body.transactions.every((t) => t.receiverId !== U.a.id));
});


test('moderasyon: yetki, mikrofon kapatma, atma, engelleme, rol, WIP dokunulmazlığı', { skip, timeout: 60000 }, async () => {
  status(await api('POST', `/api/rooms/${roomId}/members/${U.a.id}/kick`, { token: U.b.token }), 403, 'üye sahibi atamaz');
  ok(await api('POST', `/api/rooms/${roomId}/members/${U.b.id}/mic-off`, { token: U.a.token }), 'mic-off');
  let m = (await api('GET', `/api/rooms/${roomId}/members`, { token: U.a.token })).body.members;
  assert.equal(m.find((x) => x.userId === U.b.id).microphone, false);
  ok(await api('POST', `/api/rooms/${roomId}/members/${U.c.id}/kick`, { token: U.a.token }), 'kick');
  m = (await api('GET', `/api/rooms/${roomId}/members`, { token: U.a.token })).body.members;
  assert.ok(!m.some((x) => x.userId === U.c.id));
  // atılan kişi 24 saat giremez; oda sahibi yönetici kayıtlarından yasağı kaldırır
  const banned = await api('POST', `/api/rooms/${roomId}/join`, { token: U.c.token });
  status(banned, 403, 'atılan 24 saat giremez');
  assert.match(banned.body.message, /çıkarıldınız.*(saat|dakika) sonra/);
  status(await api('GET', `/api/rooms/${roomId}/moderation`, { token: U.b.token }), 403, 'üye yönetici kayıtlarını göremez');
  const mod1 = await api('GET', `/api/rooms/${roomId}/moderation`, { token: U.a.token });
  ok(mod1, 'yönetici kayıtları');
  assert.equal(mod1.body.kickHours, 24);
  const ban1 = mod1.body.bans.find((x) => x.userId === U.c.id);
  assert.ok(ban1 && ban1.kind === 'kick' && ban1.until && ban1.by.id === U.a.id, 'süren yasak listede');
  const hoursLeft = (new Date(ban1.until).getTime() - Date.now()) / 3600e3;
  assert.ok(hoursLeft > 23.9 && hoursLeft <= 24.01, `24 saat (${hoursLeft})`);
  const kickLog = mod1.body.logs.find((x) => x.action === 'kick' && x.targetId === U.c.id);
  assert.ok(kickLog && kickLog.actor.id === U.a.id && kickLog.banned === true && kickLog.detail.hours === 24);
  assert.ok(mod1.body.logs.some((x) => x.action === 'mic_off' && x.targetId === U.b.id), 'mikrofondan indirme kaydı');
  status(await api('DELETE', `/api/rooms/${roomId}/blocks/${U.c.id}`, { token: U.b.token }), 403, 'üye yasak kaldıramaz');
  const unb = await api('DELETE', `/api/rooms/${roomId}/blocks/${U.c.id}`, { token: U.a.token });
  ok(unb); assert.equal(unb.body.removed, true);
  ok(await api('POST', `/api/rooms/${roomId}/join`, { token: U.c.token }), 'yasak kalkınca girer');
  ok(await api('POST', `/api/rooms/${roomId}/members/${U.c.id}/block`, { token: U.a.token }), 'block');
  const blk = await api('POST', `/api/rooms/${roomId}/join`, { token: U.c.token });
  status(blk, 403, 'engelli giremez');
  assert.match(blk.body.message, /engellenmiş/);
  ok(await api('DELETE', `/api/rooms/${roomId}/blocks/${U.c.id}`, { token: U.a.token }));
  ok(await api('POST', `/api/rooms/${roomId}/join`, { token: U.c.token }));
  const mod2 = (await api('GET', `/api/rooms/${roomId}/moderation`, { token: U.a.token })).body;
  assert.equal(mod2.bans.length, 0, 'yasak kalmadı');
  assert.deepEqual(mod2.logs.filter((x) => x.targetId === U.c.id).map((x) => x.action), ['unban', 'block', 'unban', 'kick'], 'kayıtlar yeniden eskiye');
  assert.ok(mod2.logs.every((x) => x.banned === false));
  ok(await api('POST', `/api/rooms/${roomId}/members/${U.b.id}/role`, { token: U.a.token, body: { role: 'moderator' } }));
  status(await api('POST', `/api/rooms/${roomId}/members/${U.a.id}/kick`, { token: U.b.token }), 403, 'moderatör sahibi atamaz');
  status(await api('POST', `/api/rooms/${roomId}/members/${U.c.id}/role`, { token: U.b.token, body: { role: 'cohost' } }), 403, 'moderatör rol veremez');
  // WIP 6+ (atılma dokunulmazlığı) olan kullanıcı moderatör tarafından atılamaz; oda sahibi atabilir
  await sql(`INSERT INTO user_wip(user_id, level, starts_at, expires_at, is_active) VALUES($1,6,NOW(),NOW()+INTERVAL '1 day',TRUE)
             ON CONFLICT (user_id) DO UPDATE SET level=6, expires_at=NOW()+INTERVAL '1 day', is_active=TRUE`, [U.f.id]);
  status(await api('POST', `/api/rooms/${roomId}/members/${U.f.id}/kick`, { token: U.b.token }), 403, 'WIP dokunulmazlığı');
  await sql(`UPDATE user_wip SET is_active = FALSE WHERE user_id = $1`, [U.f.id]);
  ok(await api('POST', `/api/rooms/${roomId}/members/${U.b.id}/role`, { token: U.a.token, body: { role: 'user' } }));
  ok(await api('POST', `/api/rooms/${roomId}/mic/take`, { token: U.b.token, body: {} }));
});

test('yazılı sohbet: gönder, listele, sustur, sil, spam', { skip, timeout: 60000 }, async () => {
  const a = await api('POST', `/api/rooms/${roomId}/messages`, { token: U.a.token, body: { text: 'Merhaba\u202E herkese' } });
  status(a, 201);
  assert.equal(a.body.message.text, 'Merhaba herkese', 'yön değiştirme karakteri temizlenmeli');
  const b = await api('POST', `/api/rooms/${roomId}/messages`, { token: U.b.token, body: { text: 'selam' } });
  status(b, 201);
  let list = await api('GET', `/api/rooms/${roomId}/messages`, { token: U.c.token });
  ok(list);
  assert.equal(list.body.messages.length, 2);
  assert.equal(list.body.messages[0].text, 'Merhaba herkese', 'eskiden yeniye sıralı');
  status(await api('POST', `/api/rooms/${roomId}/messages`, { token: U.b.token, body: { text: 'aaaaaaaaaaaaaaaaaaaa' } }), 422, 'flood');
  status(await api('POST', `/api/rooms/${roomId}/messages`, { token: U.b.token, body: { text: '   ' } }), 400);
  ok(await api('POST', `/api/rooms/${roomId}/members/${U.c.id}/chat-mute`, { token: U.a.token, body: { minutes: 5 } }));
  status(await api('POST', `/api/rooms/${roomId}/messages`, { token: U.c.token, body: { text: 'ben' } }), 403, 'susturulmuş');
  ok(await api('POST', `/api/rooms/${roomId}/members/${U.c.id}/chat-mute`, { token: U.a.token, body: { minutes: 0 } }));
  status(await api('POST', `/api/rooms/${roomId}/messages`, { token: U.c.token, body: { text: 'ben geldim' } }), 201);
  ok(await api('DELETE', `/api/rooms/${roomId}/messages/${b.body.message.id}`, { token: U.a.token }));
  list = await api('GET', `/api/rooms/${roomId}/messages`, { token: U.a.token });
  assert.ok(!list.body.messages.some((x) => x.id === b.body.message.id), 'silinen mesaj görünmemeli');
  ok(await api('PATCH', `/api/rooms/${roomId}`, { token: U.a.token, body: { chatEnabled: false } }));
  status(await api('POST', `/api/rooms/${roomId}/messages`, { token: U.c.token, body: { text: 'kapalıyken' } }), 403, 'sohbet kapalı');
  ok(await api('POST', `/api/rooms/${roomId}/messages`, { token: U.a.token, body: { text: 'yetkili yazabilir' } }));
  ok(await api('PATCH', `/api/rooms/${roomId}`, { token: U.a.token, body: { chatEnabled: true } }));
});

test('müzik çalar: kütüphane, sıra, yetki, duraklat/devam/ara/sonraki, otomatik geçiş', { skip, timeout: 90000 }, async () => {
  const t1 = (await sql(`INSERT INTO music_tracks(title, artist, url, duration_ms, license_note) VALUES('Parça 1','Sanatçı','https://example.com/1.mp3',120000,'e2e test lisansı') RETURNING id`)).rows[0].id;
  const t2 = (await sql(`INSERT INTO music_tracks(title, artist, url, duration_ms, license_note) VALUES('Parça 2','Sanatçı','https://example.com/2.mp3',120000,'e2e test lisansı') RETURNING id`)).rows[0].id;
  const short = (await sql(`INSERT INTO music_tracks(title, artist, url, duration_ms, license_note) VALUES('Kısa','Sanatçı','https://example.com/3.mp3',2000,'e2e test lisansı') RETURNING id`)).rows[0].id;
  const lib = await api('GET', '/api/music/tracks?q=par', { token: U.f.token });
  ok(lib);
  assert.ok(lib.body.tracks.length >= 2);
  // F üye mikrofonda değil → sıraya ekleyemez; mikrofona çıkınca ekler ama kontrol edemez
  status(await api('POST', `/api/rooms/${roomId}/music/queue`, { token: U.f.token, body: { trackId: t1 } }), 403, 'mikrofonsuz ekleyemez');
  ok(await api('POST', `/api/rooms/${roomId}/mic/take`, { token: U.f.token, body: {} }));
  const q1 = await api('POST', `/api/rooms/${roomId}/music/queue`, { token: U.f.token, body: { trackId: t1 } });
  status(q1, 201);
  assert.equal(q1.body.state.status, 'playing', 'boşken ilk eklenen hemen çalar');
  assert.equal(q1.body.state.track.id, t1);
  status(await api('POST', `/api/rooms/${roomId}/music/pause`, { token: U.f.token }), 403, 'yetkisiz kontrol');
  ok(await api('POST', `/api/rooms/${roomId}/music/queue`, { token: U.a.token, body: { trackId: t2 } }));
  let st = (await api('GET', `/api/rooms/${roomId}/music`, { token: U.c.token })).body.state;
  assert.equal(st.queue.length, 1);
  await sleep(1200);
  const p = await api('POST', `/api/rooms/${roomId}/music/pause`, { token: U.a.token });
  ok(p);
  assert.equal(p.body.state.status, 'paused');
  assert.ok(p.body.state.positionMs >= 1000, `konum ilerlemiş olmalı: ${p.body.state.positionMs}`);
  const frozen = p.body.state.positionMs;
  await sleep(800);
  st = (await api('GET', `/api/rooms/${roomId}/music`, { token: U.a.token })).body.state;
  assert.equal(st.positionMs, frozen, 'duraklatılmışken konum sabit');
  ok(await api('POST', `/api/rooms/${roomId}/music/play`, { token: U.a.token }));
  const sk = await api('POST', `/api/rooms/${roomId}/music/seek`, { token: U.a.token, body: { positionMs: 60000 } });
  ok(sk);
  assert.ok(sk.body.state.positionMs >= 60000 && sk.body.state.positionMs < 62000);
  status(await api('POST', `/api/rooms/${roomId}/music/seek`, { token: U.a.token, body: { positionMs: -5 } }), 400);
  const nx = await api('POST', `/api/rooms/${roomId}/music/next`, { token: U.a.token });
  ok(nx);
  assert.equal(nx.body.state.track.id, t2);
  // otomatik geçiş: kısa şarkı bitince sıradaki/dur
  ok(await api('POST', `/api/rooms/${roomId}/music/play`, { token: U.a.token, body: { trackId: short } }));
  ok(await api('POST', `/api/rooms/${roomId}/music/queue`, { token: U.a.token, body: { trackId: t2 } }));
  await sleep(6500);
  st = (await api('GET', `/api/rooms/${roomId}/music`, { token: U.a.token })).body.state;
  assert.equal(st.track?.id, t2, 'kısa şarkı bitince sıradaki otomatik başlamalı');
  assert.equal(st.status, 'playing');
  const stop = await api('POST', `/api/rooms/${roomId}/music/stop`, { token: U.a.token });
  ok(stop);
  assert.equal(stop.body.state.status, 'stopped');
  status(await api('POST', `/api/rooms/${roomId}/music/play`, { token: U.a.token, body: { trackId: '00000000-0000-4000-8000-000000000000' } }), 404);
});

test('şifreli oda', { skip, timeout: 60000 }, async () => {
  const r = await api('POST', '/api/rooms', { token: U.e.token, body: { name: 'Gizli Oda' } });
  ok(r);
  assert.equal(r.body.room.locked, false, 'oda kurulurken şifre istenmez');
  const id = r.body.room.id;
  // Ana sayfa listesi oda açma / ayar / kapatmayı hemen yansıtır (eski kart sunulmaz).
  const card = async () => (await api('GET', '/api/rooms')).body.rooms.find((x) => x.id === id);
  assert.equal((await card())?.locked, false, 'yeni açılan oda listede hemen görünür');
  ok(await api('PATCH', `/api/rooms/${id}`, { token: U.e.token, body: { password: '1234' } }), 'şifre oda içinden konur');
  assert.equal((await card())?.locked, true, 'şifre konunca liste kartı hemen kilitli görünür');
  status(await api('POST', `/api/rooms/${id}/join`, { token: U.f.token }), 403, 'şifresiz');
  status(await api('POST', `/api/rooms/${id}/join`, { token: U.f.token, body: { password: 'yanlis' } }), 403, 'yanlış şifre');
  ok(await api('POST', `/api/rooms/${id}/join`, { token: U.f.token, body: { password: '1234' } }), 'doğru şifre');
  ok(await api('POST', `/api/rooms/${id}/join`, { token: U.f.token }), 'zaten üye olan şifresiz yeniden bağlanabilir');
  const fIn = await sql(`SELECT room_id FROM room_members WHERE user_id = $1`, [U.f.id]);
  assert.deepEqual(fIn.rows.map((x) => x.room_id), [id], 'tek oda kuralı: yeni odaya giren önceki odadan çıkar');
  ok(await api('POST', `/api/rooms/${id}/close`, { token: U.e.token }));
  assert.equal(await card(), undefined, 'kapanan oda listeden hemen düşer');
  ok(await api('POST', `/api/rooms/${roomId}/join`, { token: U.f.token, body: {} }), 'F ana odaya döner');
});

test('aile: kurma, katılma, çifte üyelik engeli, devir, dağıtma', { skip, timeout: 60000 }, async () => {
  const f = await api('POST', '/api/families', { token: U.a.token, body: { name: `A${tag}`.slice(0, 12), description: 'test' } });
  ok(f);
  const id = f.body.family.id;
  status(await api('POST', '/api/families', { token: U.a.token, body: { name: `B${tag}`.slice(0, 12) } }), 409, 'zaten ailede');
  // Katılım başvuru ile: yönetici onaylar
  ok(await api('POST', `/api/families/${id}/join`, { token: U.b.token }));
  const reqs = (await api('GET', `/api/families/${id}/requests`, { token: U.a.token })).body.requests;
  assert.equal(reqs.length, 1); assert.equal(reqs[0].user.id, U.b.id);
  status(await api('GET', `/api/families/${id}/requests`, { token: U.b.token }), 403, 'üye olmayan istekleri göremez');
  ok(await api('POST', `/api/families/${id}/requests/${U.b.id}/accept`, { token: U.a.token }));
  status(await api('POST', `/api/families/${id}/join`, { token: U.b.token }), 409, 'tekrar katılım');
  // İstek Ayarları: zenginlik seviyesi sınırı
  ok(await api('PUT', `/api/families/${id}/settings`, { token: U.a.token, body: { joinMinLevel: 150 } }));
  status(await api('POST', `/api/families/${id}/join`, { token: U.f.token }), 400, 'seviye şartı');
  ok(await api('PUT', `/api/families/${id}/settings`, { token: U.a.token, body: { joinMinLevel: 0 } }));
  const g = await api('POST', '/api/families', { token: U.g.token, body: { name: `C${tag}`.slice(0, 12) } });
  ok(g);
  status(await api('POST', `/api/families/${g.body.family.id}/join`, { token: U.b.token }), 409, 'başka aileye sessiz başarı OLMAMALI');
  status(await api('POST', `/api/families/${id}/leave`, { token: U.a.token }), 409, 'sahip ayrılamaz');
  const mem = await api('GET', `/api/families/${id}/members`, { token: U.a.token });
  assert.equal(mem.body.members[0].role, 'owner', 'sahip en üstte');
  // aile puanı: A'nın aileden biri olan B'ye hediyesi aile puanını artırır
  const before = BigInt((await sql('SELECT total_points FROM families WHERE id=$1', [id])).rows[0].total_points);
  ok(await api('POST', `/api/rooms/${roomId}/gifts/send`, { token: U.a.token, body: { giftId: rose.id, quantity: 5, distribution: 'single', recipientId: U.b.id } }));
  const after = BigInt((await sql('SELECT total_points FROM families WHERE id=$1', [id])).rows[0].total_points);
  assert.equal(after - before, 100n, 'alınan 50 Elmas + gönderilen 50 Coin');
  const week = (await api('GET', `/api/families/${id}/members`, { token: U.a.token })).body.members;
  assert.equal(week.find((m) => m.userId === U.b.id).weekPoints, '50', 'üyenin haftalık katkısı');
  const det = (await api('GET', `/api/families/${id}`, { token: U.b.token })).body.family;
  assert.equal(det.tier, 'Demir'); assert.equal(det.capacity, 150); assert.ok(det.publicId);
  ok(await api('POST', `/api/families/${id}/transfer`, { token: U.a.token, body: { userId: U.b.id } }));
  status(await api('DELETE', `/api/families/${id}`, { token: U.a.token }), 403, 'artık sahip değil');
  ok(await api('DELETE', `/api/families/${id}`, { token: U.b.token }));
  const mine = await api('GET', '/api/families/mine', { token: U.a.token });
  assert.equal(mine.body.family, null);
  ok(await api('DELETE', `/api/families/${g.body.family.id}`, { token: U.g.token }));
});

test('WIP: kademeler, satın alma, uzatma, düşük seviye engeli, oda sınırı artışı', { skip, timeout: 60000 }, async () => {
  const t = await api('GET', '/api/wip/tiers', { token: U.h.token });
  ok(t);
  assert.equal(t.body.tiers.length, 11, 'WIP 1–10 + SWIP');
  const plan = (lvl) => t.body.tiers.find((x) => x.level === lvl).plans[0];
  const c0 = await coins(U.h);
  ok(await api('POST', '/api/wip/purchase', { token: U.h.token, body: { planId: plan(2).id } }));
  assert.equal(await coins(U.h), c0 - BigInt(plan(2).priceCoins));
  let w = (await api('GET', '/api/wip', { token: U.h.token })).body.wip;
  assert.equal(w.level, 2);
  const exp1 = new Date(w.expiresAt).getTime();
  ok(await api('POST', '/api/wip/purchase', { token: U.h.token, body: { planId: plan(2).id } }));
  w = (await api('GET', '/api/wip', { token: U.h.token })).body.wip;
  assert.ok(new Date(w.expiresAt).getTime() - exp1 > 29 * 86400000, 'aynı seviye süreyi uzatır');
  status(await api('POST', '/api/wip/purchase', { token: U.h.token, body: { planId: plan(1).id } }), 409, 'düşük seviye');
  ok(await api('GET', '/api/me/visitors', { token: U.h.token }), 'WIP2 ziyaretçi listesi');
  status(await api('GET', '/api/me/visitors', { token: U.g.token }), 403, 'WIP yok');
  const r1 = await api('POST', '/api/rooms', { token: U.h.token, body: { name: 'H1' } });
  ok(r1);
  const again = await api('POST', '/api/rooms', { token: U.h.token, body: { name: 'H3' } });
  status(again, 200, 'aynı türde yeni oda açılmaz');
  assert.equal(again.body.room.id, r1.body.room.id);
  const r2 = await api('POST', '/api/rooms', { token: U.h.token, body: { name: 'H2', roomType: 'video' } });
  ok(r2, 'görüntülü oda');
  const h1 = await sql(`SELECT is_active FROM rooms WHERE id = $1`, [r1.body.room.id]);
  assert.equal(h1.rows[0].is_active, false, 'tek oda kuralı: görüntülü odasını açınca sesli odasından çıkar, oda kapanır');
  await api('POST', `/api/rooms/${r2.body.room.id}/close`, { token: U.h.token });
  await sql(`UPDATE users SET coins = 10 WHERE id = $1`, [U.x.id]);
  status(await api('POST', '/api/wip/purchase', { token: U.x.token, body: { planId: plan(1).id } }), 400, 'yetersiz coin');
});

let agencyId; let agencyCode;
test('ajans/yayıncı: başvuru, kod, onay, katılma, hedef/maaş, komisyon kademesi, dönem kapatma, KYC, ödeme', { skip, timeout: 90000 }, async () => {
  // Başvuru yolları kapalı: ajansı yönetici açar, yayıncılık yalnızca davetle.
  status(await api('POST', '/api/broadcaster/apply', { token: U.f.token }), 403, 'yayıncı başvurusu kapalı');
  // Kullanıcı ajansını kendi kurar: sözleşme metnini kabul etmeden ve eksik bilgiyle kurulamaz (kurulum akışı aşağıda ayrı testte).
  status(await api('POST', '/api/agencies', { token: U.e.token, body: { name: 'E2E Ajans' } }), 400, 'sözleşmesiz ajans kurulmaz');
  assert.equal((await sql(`SELECT COUNT(*)::int AS n FROM agencies WHERE owner_id = $1`, [U.e.id])).rows[0].n, 0);
  status(await api('POST', '/api/admin/agencies', { token: U.a.token, body: { userId: U.e.id, name: `Ajans ${tag}` } }), 403, 'yetkisiz ajans açma');
  const ag = await api('POST', '/api/admin/agencies', { token: U.d.token, body: { userId: U.e.id, name: `Ajans ${tag}`, description: 'test ajansı' } });
  status(ag, 201);
  agencyId = ag.body.agency.id;
  assert.equal(ag.body.agency.status, 'active');
  status(await api('POST', '/api/admin/agencies', { token: U.d.token, body: { userId: U.e.id, name: `Ajans2 ${tag}` } }), 409, 'ikinci ajans');
  status(await api('POST', `/api/agencies/${agencyId}/apply`, { token: U.f.token }), 403, 'ajansa başvuru kapalı');

  const mine = await api('GET', '/api/agencies/mine', { token: U.e.token });
  agencyCode = mine.body.owned.agencyCode;
  assert.match(agencyCode, /^\d{8}$/, '8 haneli ajans kodu');
  status(await api('POST', '/api/agencies/apply-by-code', { token: U.f.token, body: { code: agencyCode } }), 403, 'kodla başvuru kapalı');
  // Kullanıcı ID'si ile bulunur ve davet edilir.
  const fPub = (await sql(`SELECT public_id FROM users WHERE id = $1`, [U.f.id])).rows[0].public_id;
  const found = await api('GET', `/api/users/search?q=${encodeURIComponent(fPub)}`, { token: U.e.token });
  ok(found);
  assert.equal(found.body.users[0].id, U.f.id, 'ID ile arama');
  const inv = await api('POST', `/api/agencies/${agencyId}/invite`, { token: U.e.token, body: { userId: U.f.id } });
  status(inv, 201);
  status(await api('POST', `/api/agency-requests/${inv.body.requestId}/respond`, { token: U.e.token, body: { accept: true } }), 403, 'daveti davet eden kabul edemez');
  ok(await api('POST', `/api/agency-requests/${inv.body.requestId}/respond`, { token: U.f.token, body: { accept: true } }));
  assert.equal((await sql(`SELECT status, agency_id FROM broadcasters WHERE user_id = $1`, [U.f.id])).rows[0].status, 'approved');
  // Ajans sahibi kendi ajansında yayıncı olabilir.
  status(await api('POST', `/api/agencies/${agencyId}/self-join`, { token: U.f.token }), 403, 'sahibi olmayan katılamaz');
  ok(await api('POST', `/api/agencies/${agencyId}/self-join`, { token: U.e.token }));
  status(await api('POST', `/api/agencies/${agencyId}/self-join`, { token: U.e.token }), 409, 'tekrar katılma');
  ok(await api('POST', '/api/broadcaster/leave-agency', { token: U.e.token }));
  await sql(`DELETE FROM broadcasters WHERE user_id = $1`, [U.e.id]);

  // Ayarlar: yalnızca yönetici; geçersiz kademe / maaş tablosu reddedilir.
  status(await api('PUT', '/api/admin/agency-config', { token: U.a.token, body: { settings: { cycle: 'monthly' } } }), 403);
  status(await api('PUT', '/api/admin/agency-config', { token: U.d.token, body: { salaryTiers: [{ hours: 9, diamonds: 100, salaryCents: 5 }, { hours: 1, diamonds: 200, salaryCents: 9 }] } }), 400, 'azalan kademe');
  ok(await api('PUT', '/api/admin/agency-config', { token: U.d.token, body: {
    settings: { cycle: 'monthly', penaltyBps: 5000, requireOfficialEvents: false, minEventCount: 0, currency: 'USD', validDayMinutes: 60, requireGameHours: false, transferWaitHours: 72 },
  } }));
  // Basit maaş kuralı (v2.152.14, varsayılan açık) "Maaş 2" sütununu öder: test tablosunda iki sütun aynı.
  const lv = (diamonds, hours, s1, ag) => ({ diamonds, days: null, hours, gameHours: 0, salary1Cents: s1, salary2Cents: s1, agencyCents: ag });
  status(await api('PUT', '/api/admin/pay-levels', { token: U.a.token, body: { levels: [lv('100', 1, '1000', '300')] } }), 403);
  status(await api('PUT', '/api/admin/pay-levels', { token: U.d.token, body: { levels: [lv('1000', 1, '1000', '300'), lv('100', 1, '1', '1')] } }), 400, 'azalan elmas kotası');
  // Para döngüsü koruması (salaryLoopError): aşağıdaki test tablosu 1$ için ~7 elmas ister; gerçek kurla (1$ = 4000 Coin)
  // "Coin al → kendine hediye → maaş" kâr ederdi ve sunucu tabloyu reddeder. Test süresince kurlar 1 Coin/$'a çekilir.
  ok(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: { usdCoinsPerUsd: 1, usdDealerCoinsPerUsd: 1 } }));
  // Test için küçük tablo: 100 Diamond + 1 saat → 10 $ maaş, ajansa 3 $ prim; 1000 Diamond + 10 saat → 50 $.
  ok(await api('PUT', '/api/admin/pay-levels', { token: U.d.token, body: { levels: [lv('100', 1, '1000', '300'), lv('1000', 10, '5000', '900')] } }));

  // Yalnızca yayıncı onayından SONRAKİ süre ve hediyeler sayılır: önceki hediyeler (Tüm Oda testi) onaydan önceye, onay 4 saat öncesine alınır.
  await sql(`UPDATE gift_transactions SET created_at = NOW() - INTERVAL '5 hours' WHERE receiver_id = $1`, [U.f.id]);
  await sql(`UPDATE broadcasters SET approved_at = NOW() - INTERVAL '4 hours' WHERE user_id = $1`, [U.f.id]);
  // A (oda sahibi) F'ye hediye: 200 Diamond. F kendine hediye 200 (SESLİ oda): maaşa SINIRLI sayılır (v2.152.20): sayılan toplamın
  // en çok %20'si = başkalarından gelenin dörtte biri → 50. Toplam 250.
  ok(await api('POST', `/api/rooms/${roomId}/gifts/send`, { token: U.a.token, body: { giftId: heart.id, quantity: 4, distribution: 'single', recipientId: U.f.id } }));
  ok(await api('POST', `/api/rooms/${roomId}/gifts/send`, { token: U.f.token, body: { giftId: heart.id, quantity: 4, distribution: 'single', recipientId: U.f.id } }));
  const tagged = await sql(`SELECT COUNT(*)::int AS n FROM gift_transactions WHERE receiver_id=$1 AND receiver_agency_id=$2`, [U.f.id, agencyId]);
  assert.equal(tagged.rows[0].n, 2, 'hediyeler ajansla etiketlenir');
  // F'nin 2 saatlik mikrofon oturumu
  await sql(`INSERT INTO mic_sessions(user_id, room_id, started_at, ended_at) VALUES($1,$2,NOW() - INTERVAL '3 hours', NOW() - INTERVAL '1 hour')`, [U.f.id, roomId]);

  const dash = await api('GET', `/api/agencies/${agencyId}/dashboard`, { token: U.e.token });
  ok(dash);
  assert.equal(dash.body.broadcasters.length, 1);
  assert.equal(dash.body.broadcasters[0].diamonds, '250', 'kendine hediye %20 sınırıyla (200 → 50)');
  assert.ok(dash.body.broadcasters[0].seconds >= 7200);
  assert.equal(dash.body.totals.teamDiamonds, '250');
  assert.equal(dash.body.totals.estimatedCommissionCents, '300', '250 ≥ 100 (ve < 1000) → 1. seviyenin ajans primi');
  assert.equal(dash.body.broadcasters[0].tier, 1);
  assert.equal(dash.body.broadcasters[0].estimatedCents, '1000');
  status(await api('GET', `/api/agencies/${agencyId}/dashboard`, { token: U.g.token }), 403, 'başkası paneli göremez');
  const me = await api('GET', '/api/broadcaster/me', { token: U.f.token });
  ok(me);
  assert.equal(me.body.broadcaster.progress.diamonds, '250', 'yayıncının gördüğü sayı ödenenle aynı (kendine hediye sınırlı)');
  // Yayıncının kendi kazanç ekranı da aynı sayıyı göstermeli (me.routes earnings, ay bazlı sınır).
  const earn = await api('GET', '/api/me/earnings/summary', { token: U.f.token });
  ok(earn);
  const hist = await api('GET', '/api/me/earnings/history?type=audio', { token: U.f.token });
  ok(hist);
  // Beklenen: bu ay başkalarından gelen + min(kendine, başkaları / 4). Veritabanından bağımsız hesaplanır.
  const raw = (await sql(
    `SELECT COALESCE(SUM(coin_amount) FILTER (WHERE sender_id <> receiver_id), 0)::text AS others,
            COALESCE(SUM(coin_amount) FILTER (WHERE sender_id = receiver_id), 0)::text AS self
     FROM gift_transactions WHERE receiver_id = $1
       AND to_char(created_at AT TIME ZONE 'Europe/Istanbul', 'YYYY-MM') = to_char(NOW() AT TIME ZONE 'Europe/Istanbul', 'YYYY-MM')`,
    [U.f.id],
  )).rows[0];
  const o = BigInt(raw.others); const sf = BigInt(raw.self);
  assert.equal(earn.body.monthly.totalDiamonds, String(o + (sf < o / 4n ? sf : o / 4n)), 'kazanç ekranı: aylık toplam sınırlı');
  assert.ok(BigInt(hist.body.totals.diamonds) < o + sf, 'geçmiş toplamı kendine hediyenin tamamını saymaz');
  assert.equal(me.body.broadcaster.progress.tier, 1);
  assert.equal(me.body.broadcaster.progress.next.level, 2);

  // Dönem kapatma: bitmeyen dönem force olmadan kapanmaz.
  const period = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 7);
  status(await api('POST', '/api/admin/payouts/close', { token: U.d.token, body: { period } }), 409, 'dönem bitmedi');
  status(await api('POST', '/api/admin/payouts/close', { token: U.a.token, body: { period, force: true } }), 403);
  const closed = await api('POST', '/api/admin/payouts/close', { token: U.d.token, body: { period, force: true } });
  status(closed, 201);
  assert.equal(closed.body.hostStatements, 1);
  assert.equal(closed.body.agencyStatements, 1);
  status(await api('POST', '/api/admin/payouts/close', { token: U.d.token, body: { period, force: true } }), 409, 'aynı dönem iki kez kapanmaz');

  const list = await api('GET', '/api/admin/payouts', { token: U.d.token });
  const pid = list.body.periods[0].id;
  const detail = await api('GET', `/api/admin/payouts/${pid}`, { token: U.d.token });
  ok(detail);
  const hs = detail.body.hostStatements[0]; const as = detail.body.agencyStatements[0];
  // Şartlar tam ve bakiye kotayı karşılıyor → tam maaş, kota elması bakiyeden düşülür (yöntem 2).
  assert.equal(hs.salaryCents, '1000'); assert.equal(hs.penaltyApplied, false); assert.equal(hs.method, 2);
  assert.equal(as.commissionCents, '300'); assert.equal(as.ownerCents, '300');

  // K2: maaş yatırmanın tek kapısı SÖZLEŞME. Bu testte yayıncı sözleşmesi yayımlanmadığından kapı açıktır;
  // telefon/KYC maaşı bloke ETMEZ (sahibin kararı). Dönem kapanınca maaş da ajans primi de cüzdana yatar.
  assert.equal(hs.status, 'paid', 'maaş dönem kapanınca yatar (telefon/KYC kapı değil)');
  assert.equal(as.status, 'paid', 'ajans primi dönem kapanınca cüzdana yatar');
  assert.equal((await api('GET', '/api/usd/me', { token: U.f.token })).body.balanceCents, '1000', 'yayıncı maaşı cüzdana yattı');
  assert.equal((await api('GET', '/api/usd/me', { token: U.e.token })).body.balanceCents, '300', 'ajans primi cüzdana yattı');
  // KYC sütunu (aracı şirket için) duruyor ama maaş kapısı DEĞİL: onay akışı çalışır, ödemeyi etkilemez.
  ok(await api('POST', '/api/me/kyc/request', { token: U.f.token }));
  status(await api('POST', '/api/me/kyc/request', { token: U.f.token }), 409);
  ok(await api('POST', `/api/admin/users/${U.f.id}/kyc`, { token: U.d.token, body: { status: 'approved' } }));
  // Ödenen özet ikinci kez ödenemez (çift ödeme koruması).
  status(await api('POST', `/api/admin/statements/host/${hs.id}/pay`, { token: U.d.token }), 409, 'maaş zaten cüzdanda');
  status(await api('POST', `/api/admin/statements/agency/${as.id}/pay`, { token: U.d.token }), 409, 'ajans primi zaten cüzdanda');
  assert.equal((await api('GET', '/api/usd/me', { token: U.e.token })).body.balanceCents, '300', 'ikinci kez yatmaz');
  const stm = await api('GET', '/api/broadcaster/statements', { token: U.f.token });
  assert.equal(stm.body.statements[0].status, 'paid');
  const astm = await api('GET', `/api/agencies/${agencyId}/statements`, { token: U.e.token });
  assert.equal(astm.body.agencyStatements[0].status, 'paid');
  // Ajans Merkezi ve maaş tablosu uçları
  const home = await api('GET', `/api/agency-center/${agencyId}/home`, { token: U.e.token });
  ok(home);
  assert.equal(home.body.role, 'owner');
  status(await api('GET', `/api/agency-center/${agencyId}/home`, { token: U.g.token }), 403, 'başkası Ajansım\'ı göremez');
  ok(await api('GET', '/api/agency-center/pay-table', { token: U.f.token }));
  // Varsayılan 44 seviyeli tabloya dön (sonraki testler etkilenmesin).
  const reset = await api('POST', '/api/admin/pay-levels/reset', { token: U.d.token });
  ok(reset);
  assert.equal(reset.body.config.payLevels.length, 44);
  ok(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: { usdCoinsPerUsd: 4000, usdDealerCoinsPerUsd: 4000 } }), 'varsayılan tabloyla varsayılan kur geçerli');
});

test('oda: gizli oda + davet kodu, tema, WIP özel tema, sayı tahtası, sohbet temizleme', { skip, timeout: 60000 }, async () => {
  const hr = await api('POST', '/api/rooms', { token: U.g.token, body: { name: 'Gizli Oda', hidden: true, theme: 'neon' } });
  status(hr, 201);
  const hid = hr.body.room.id; const code = hr.body.room.joinCode;
  assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/);
  assert.equal(hr.body.room.theme, 'neon');
  const pub = await api('GET', '/api/rooms', { token: U.x.token });
  assert.ok(!pub.body.rooms.some((r) => r.id === hid), 'gizli oda listede yok');
  // Gizli oda listede yalnız sahibine ve üyesine görünür; başkasının isteği araya girse de değişmez.
  assert.ok((await api('GET', '/api/rooms', { token: U.g.token })).body.rooms.some((r) => r.id === hid), 'sahibi kendi gizli odasını listede görür');
  assert.ok(!(await api('GET', '/api/rooms', { token: U.x.token })).body.rooms.some((r) => r.id === hid), 'sahibin isteğinden sonra da başkası görmez');
  status(await api('GET', `/api/rooms/${hid}`, { token: U.x.token }), 404, 'gizli oda ayrıntısı gizli');
  status(await api('POST', `/api/rooms/${hid}/join`, { token: U.x.token, body: {} }), 403, 'kodsuz girilemez');
  status(await api('POST', `/api/rooms/${hid}/join`, { token: U.x.token, body: { code: 'AAAAAA' } }), 403, 'yanlış kod');
  status(await api('POST', '/api/rooms/by-code', { token: U.x.token, body: { code: 'ZZZZZZ' } }), 404);
  const bc = await api('POST', '/api/rooms/by-code', { token: U.x.token, body: { code } });
  ok(bc);
  assert.equal(bc.body.roomId, hid);
  const j = await api('POST', `/api/rooms/${hid}/join`, { token: U.x.token, body: { code } });
  ok(j);
  assert.equal(j.body.room.joinCode, undefined, 'kodu yalnızca sahibi görür');
  assert.ok((await api('GET', '/api/rooms', { token: U.x.token })).body.rooms.some((r) => r.id === hid), 'gizli odanın üyesi odayı listede görür');
  assert.ok(!(await api('GET', '/api/rooms')).body.rooms.some((r) => r.id === hid), 'girişsiz liste gizli odayı göstermez');
  const own = await api('GET', `/api/rooms/${hid}`, { token: U.g.token });
  assert.equal(own.body.room.joinCode, code);
  // kod yenileme / sabit kalma
  const same = await api('PATCH', `/api/rooms/${hid}`, { token: U.g.token, body: { hidden: true } });
  assert.equal(same.body.room.joinCode, code, 'tekrar gizleme kodu değiştirmez');
  const regen = await api('PATCH', `/api/rooms/${hid}`, { token: U.g.token, body: { regenerateCode: true } });
  assert.notEqual(regen.body.room.joinCode, code);
  // tema
  status(await api('PATCH', `/api/rooms/${hid}`, { token: U.g.token, body: { theme: 'yok' } }), 400);
  ok(await api('PATCH', `/api/rooms/${hid}`, { token: U.g.token, body: { theme: 'galaxy' } }));
  status(await api('PATCH', `/api/rooms/${hid}`, { token: U.g.token, body: { themeImageUrl: 'https://example.com/a.png' } }), 403, 'WIP 6 gerekir');
  ok(await api('POST', `/api/admin/users/${U.g.id}/wip`, { token: U.d.token, body: { level: 6, days: 30 } }));
  // Dış adres kabul edilmez (odadaki herkesin IP'si o sunucuya giderdi, görsel denetimden de geçmezdi): görsel yüklenir.
  status(await api('PATCH', `/api/rooms/${hid}`, { token: U.g.token, body: { themeImageUrl: 'https://example.com/a.png' } }), 400, 'dış adres');
  const bgPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const bg = await api('PUT', `/api/rooms/${hid}/background`, { token: U.g.token, raw: bgPng, headers: { 'Content-Type': 'image/png' } });
  ok(bg, 'arka plan yükleme');
  const themed = await api('PATCH', `/api/rooms/${hid}`, { token: U.g.token, body: { themeImageUrl: bg.body.url } });
  ok(themed);
  assert.equal(themed.body.room.themeImageUrl, bg.body.url);
  // sayı tahtası: x mikrofona çıkar, g ona hediye gönderir
  const c = await sql(`UPDATE users SET coins = coins + 10000 WHERE id = $1 RETURNING id`, [U.g.id]);
  assert.equal(c.rowCount, 1);
  ok(await api('POST', `/api/rooms/${hid}/mic/take`, { token: U.x.token, body: {} }));
  ok(await api('POST', `/api/rooms/${hid}/gifts/send`, { token: U.g.token, body: { giftId: heart.id, quantity: 3, distribution: 'single', recipientId: U.x.id } }));
  const sb = await api('GET', `/api/rooms/${hid}/scoreboard`, { token: U.x.token });
  ok(sb);
  const row = sb.body.scoreboard.find((r) => r.userId === U.x.id);
  assert.equal(row.coins, '150'); assert.equal(row.count, '3'); assert.equal(row.seatIndex, 1);
  status(await api('POST', `/api/rooms/${hid}/scoreboard/reset`, { token: U.x.token }), 403);
  ok(await api('POST', `/api/rooms/${hid}/scoreboard/reset`, { token: U.g.token }));
  assert.equal((await api('GET', `/api/rooms/${hid}/scoreboard`, { token: U.x.token })).body.scoreboard.length, 0);
  // sohbet temizleme
  ok(await api('POST', `/api/rooms/${hid}/messages`, { token: U.x.token, body: { text: 'merhaba' } }));
  status(await api('DELETE', `/api/rooms/${hid}/messages`, { token: U.x.token }), 403, 'sıradan üye temizleyemez');
  ok(await api('POST', `/api/rooms/${hid}/members/${U.x.id}/role`, { token: U.g.token, body: { role: 'moderator' } }));
  const cl = await api('DELETE', `/api/rooms/${hid}/messages`, { token: U.x.token });
  ok(cl);
  assert.equal((await api('GET', `/api/rooms/${hid}/messages`, { token: U.x.token })).body.messages.length, 0);
  // mikrofon oturumu açıldı mı
  const ms = await sql(`SELECT COUNT(*)::int AS n FROM mic_sessions WHERE room_id = $1 AND ended_at IS NULL`, [hid]);
  assert.equal(ms.rows[0].n, 2, 'sahip + mikrofondaki kullanıcı');
  ok(await api('POST', `/api/rooms/${hid}/close`, { token: U.g.token }));
  const ms2 = await sql(`SELECT COUNT(*)::int AS n FROM mic_sessions WHERE room_id = $1 AND ended_at IS NULL`, [hid]);
  assert.equal(ms2.rows[0].n, 0, 'oda kapanınca oturumlar kapanır');
});

test('PK: davet, kabul, skor (koltuktaki konuk da sayılır; görüntülüde kendine hediye yok), bitiş', { skip, timeout: 60000 }, async () => {
  const r2 = await api('POST', '/api/rooms', { token: U.h.token, body: { name: 'PK Rakip' } });
  status(r2, 201);
  const room2 = r2.body.room.id;
  ok(await api('POST', `/api/rooms/${room2}/join`, { token: U.c.token }));
  // Odalar arası PK yalnızca görüntülü yayınlar arasında (v2.74); süreler 5/10/15/30 dk.
  status(await api('POST', '/api/pk/challenge', { token: U.a.token, body: { roomId, targetRoomId: room2, durationSeconds: 300 } }), 409, 'sesli odalar arası PK yok');
  await sql(`UPDATE rooms SET room_type = 'video' WHERE id = ANY($1::uuid[])`, [[roomId, room2]]);
  status(await api('POST', '/api/pk/challenge', { token: U.b.token, body: { roomId, targetRoomId: room2, durationSeconds: 300 } }), 403, 'sahip değil');
  status(await api('POST', '/api/pk/challenge', { token: U.a.token, body: { roomId, targetRoomId: room2, durationSeconds: 60 } }), 400, 'geçersiz süre');
  const ch = await api('POST', '/api/pk/challenge', { token: U.a.token, body: { roomId, targetRoomId: room2, durationSeconds: 300 } });
  status(ch, 201);
  const pkId = ch.body.pk.id;
  status(await api('POST', '/api/pk/challenge', { token: U.a.token, body: { roomId, targetRoomId: room2, durationSeconds: 300 } }), 409, 'ikinci PK');
  status(await api('POST', `/api/pk/${pkId}/respond`, { token: U.a.token, body: { accept: true } }), 403, 'davet eden kabul edemez');
  ok(await api('POST', `/api/pk/${pkId}/respond`, { token: U.h.token, body: { accept: true } }));
  // A'ya (oda sahibi) B hediye 50. Görüntülü odada kendine hediye gönderilemez (v2.152.5). C, H'ye 100.
  await sql(`UPDATE users SET coins = coins + 10000 WHERE id = ANY($1::uuid[])`, [[U.a.id, U.b.id, U.c.id, U.h.id]]);
  ok(await api('POST', `/api/rooms/${roomId}/gifts/send`, { token: U.b.token, body: { giftId: heart.id, quantity: 1, distribution: 'single', recipientId: U.a.id } }));
  status(await api('POST', `/api/rooms/${roomId}/gifts/send`, { token: U.a.token, body: { giftId: heart.id, quantity: 2, distribution: 'single', recipientId: U.a.id } }), 400, 'görüntülüde kendine hediye yok');
  // Eski sürümlerin bölüşen modu: yayıncı havuza katılmaz, hediyenin tamamı koltuktaki B'ye gider (A'ya puan yazılmaz).
  const eq = await api('POST', `/api/rooms/${roomId}/gifts/send`, { token: U.a.token, body: { giftId: heart.id, quantity: 2, distribution: 'equal' } });
  ok(eq);
  assert.ok(eq.body.transactions.every((t) => t.receiverId !== U.a.id), 'gönderen kendine pay almaz');
  ok(await api('POST', `/api/rooms/${room2}/gifts/send`, { token: U.c.token, body: { giftId: heart.id, quantity: 2, distribution: 'single', recipientId: U.h.id } }));
  let st = await api('GET', `/api/rooms/${roomId}/pk`, { token: U.b.token });
  assert.equal(st.body.pk.a.score, '150', 'B 50 + eşit bölüşümle koltuktaki B 100; reddedilen kendine hediye puan vermez');
  assert.equal(st.body.pk.b.score, '100');
  // Dinleyiciye (koltukta olmayan) gelen hediye sayılmaz; koltuktaki konuğa gelen sayılır.
  ok(await api('POST', `/api/rooms/${room2}/gifts/send`, { token: U.h.token, body: { giftId: heart.id, quantity: 1, distribution: 'single', recipientId: U.c.id } }));
  st = await api('GET', `/api/rooms/${roomId}/pk`, { token: U.b.token });
  assert.equal(st.body.pk.b.score, '100', 'dinleyiciye gelen hediye sayılmaz');
  ok(await api('POST', `/api/rooms/${room2}/mic/take`, { token: U.c.token, body: {} }), 'konuk koltuğa çıkar');
  ok(await api('POST', `/api/rooms/${room2}/gifts/send`, { token: U.h.token, body: { giftId: heart.id, quantity: 2, distribution: 'single', recipientId: U.c.id } }));
  st = await api('GET', `/api/rooms/${roomId}/pk`, { token: U.b.token });
  assert.equal(st.body.pk.b.score, '200', 'koltuktaki konuğa gelen hediye sayılır');
  assert.equal(st.body.pk.status, 'active');
  ok(await api('POST', `/api/pk/${pkId}/cancel`, { token: U.a.token }));
  const fin = await sql(`SELECT status, winner_room FROM pk_battles WHERE id = $1`, [pkId]);
  assert.equal(fin.rows[0].status, 'finished');
  assert.equal(fin.rows[0].winner_room, room2, 'yüksek skor kazanır');
  await sql(`UPDATE rooms SET room_type = 'audio' WHERE id = $1`, [roomId]);
  ok(await api('POST', `/api/rooms/${room2}/close`, { token: U.h.token }));
});

test('Ludo: kurma, katılma, başlatma, zar/hamle yetkisi, ayrılma', { skip, timeout: 60000 }, async () => {
  status(await api('POST', `/api/rooms/${roomId}/games`, { token: U.b.token, body: {} }), 403, 'sıradan üye kuramaz');
  const g = await api('POST', `/api/rooms/${roomId}/games`, { token: U.a.token, body: { type: 'ludo' } });
  status(g, 201);
  const gid = g.body.game.id;
  status(await api('POST', `/api/rooms/${roomId}/games`, { token: U.a.token, body: {} }), 409, 'tek açık oyun');
  status(await api('POST', `/api/games/${gid}/start`, { token: U.a.token }), 409, 'tek kişiyle başlamaz');
  ok(await api('POST', `/api/games/${gid}/join`, { token: U.b.token }));
  status(await api('POST', `/api/games/${gid}/join`, { token: U.x.token }), 403, 'odada olmayan katılamaz');
  // Game Center ana ekranı: oyun oynanan oda ve oynayan sayısı (odada olmayan da görür; yalnız okuma).
  const live = await api('GET', '/api/game-center/live', { token: U.x.token });
  ok(live);
  const lr = live.body.rooms.find((r) => r.id === roomId);
  assert.ok(lr, 'oyun oynanan oda listede');
  assert.deepEqual([lr.game.engine, lr.game.status, lr.game.players, lr.game.maxPlayers], ['ludo', 'waiting', 2, 4]);
  assert.ok(live.body.playing.byEngine.ludo >= 2, 'Ludo oynayan sayısı');
  assert.ok(!/password|join_code|joinCode/.test(JSON.stringify(live.body)), 'oda şifresi/kodu sızmaz');
  status(await api('GET', '/api/game-center/live'), 401, 'girişsiz');
  status(await api('POST', `/api/games/${gid}/start`, { token: U.b.token }), 403, 'yalnızca kurucu başlatır');
  ok(await api('POST', `/api/games/${gid}/start`, { token: U.a.token }));
  const view = await api('GET', `/api/rooms/${roomId}/game`, { token: U.b.token });
  assert.equal(view.body.game.status, 'playing');
  const turnUser = view.body.game.turnUserId;
  const other = turnUser === U.a.id ? U.b : U.a; const cur = turnUser === U.a.id ? U.a : U.b;
  status(await api('POST', `/api/games/${gid}/roll`, { token: other.token }), 409, 'sıra sizde değil');
  // 6 gelirse kural gereği yeniden atılır (rollAgain: o an oynanabilir hamle yok). Eskiden test bunu bilmiyordu ve her 6'da
  // (yaklaşık 6 çalıştırmada bir) "Önce zar atın" ile rastgele kırılıyordu. Üç 6 üst üste gelirse sıra geçer (skipped).
  let roll;
  for (let i = 0; i < 3; i += 1) {
    roll = await api('POST', `/api/games/${gid}/roll`, { token: cur.token });
    ok(roll);
    assert.ok(roll.body.dice >= 1 && roll.body.dice <= 6);
    if (!roll.body.rollAgain) break;
  }
  if (!roll.body.skipped && !roll.body.rollAgain) {
    status(await api('POST', `/api/games/${gid}/move`, { token: cur.token, body: { token: 9 } }), 409, 'geçersiz taş');
    ok(await api('POST', `/api/games/${gid}/move`, { token: cur.token, body: { token: roll.body.legal[0] } }));
  }
  // B ayrılırsa A kazanır
  ok(await api('POST', `/api/games/${gid}/leave`, { token: U.b.token }));
  const done = await sql(`SELECT status, winner_id FROM room_games WHERE id = $1`, [gid]);
  assert.equal(done.rows[0].status, 'finished');
  assert.equal(done.rows[0].winner_id, U.a.id);
});

test('Gümüş girişi: yetmezse 402, yeterse düşer, iptalde iade edilir', { skip, timeout: 60000 }, async () => {
  const silverOf = async () => BigInt((await sql(`SELECT silver FROM users WHERE id = $1`, [U.a.id])).rows[0].silver);
  await sql(`UPDATE users SET silver = 0 WHERE id = $1`, [U.a.id]);
  status(await api('POST', `/api/rooms/${roomId}/games`, { token: U.a.token, body: { type: 'ludo' } }), 402, 'Gümüşü yoksa oyun kurulamaz');
  await sql(`UPDATE users SET silver = 1000 WHERE id = $1`, [U.a.id]);
  const g = await api('POST', `/api/rooms/${roomId}/games`, { token: U.a.token, body: { type: 'ludo' } });
  status(g, 201);
  assert.equal(await silverOf(), 500n, 'giriş 500 Gümüş düşer');
  ok(await api('POST', `/api/games/${g.body.game.id}/cancel`, { token: U.a.token }));
  assert.equal(await silverOf(), 1000n, 'başlamadan iptal edilince Gümüş iade edilir');
  await sql(`UPDATE users SET silver = 100000 WHERE id = $1`, [U.a.id]);
});

test('Ludo modları: seri ve eşyalı oyun kurma, görünüm, oyun sayfası', { skip, timeout: 60000 }, async () => {
  // Seri mod: kurulurken seçilir, bekleyen oyunda ve başlayınca görünümde yer alır.
  let g = await api('POST', `/api/rooms/${roomId}/games`, { token: U.a.token, body: { type: 'ludo', mode: 'quick' } });
  status(g, 201);
  let gid = g.body.game.id;
  assert.equal(g.body.game.mode, 'quick');
  assert.equal(g.body.game.me.isCreator, true);
  assert.equal(g.body.game.items, null);
  const any = await api('GET', `/api/rooms/${roomId}/game?type=any`, { token: U.b.token });
  assert.equal(any.body.game.id, gid, 'type=any hangi oyun açıksa onu verir');
  assert.equal((await api('GET', `/api/rooms/${roomId}/game?type=tek`, { token: U.b.token })).body.otherGame, 'ludo');
  ok(await api('POST', `/api/games/${gid}/join`, { token: U.b.token }));
  const st = await api('POST', `/api/games/${gid}/start`, { token: U.a.token });
  ok(st);
  assert.equal(st.body.game.mode, 'quick');
  assert.deepEqual(st.body.game.kills, { 0: 0, 2: 0 });
  assert.ok(st.body.game.seq >= 1 && st.body.game.turnMsLeft > 20000);
  const cur = st.body.game.turnUserId === U.a.id ? U.a : U.b;
  const roll = await api('POST', `/api/games/${gid}/roll`, { token: cur.token });
  ok(roll);
  assert.equal(roll.body.game.me.joined, true, 'zar yanıtında kendi görünümüm');
  assert.ok(roll.body.game.seq > st.body.game.seq);
  ok(await api('POST', `/api/games/${gid}/cancel`, { token: U.a.token }));
  // Eşyalı mod: eşya kareleri görünümde. (Oyun kurma dakikada 10 ile sınırlı; bu yüzden az oyun kurulur.)
  g = await api('POST', `/api/rooms/${roomId}/games`, { token: U.a.token, body: { type: 'ludo', mode: 'items' } });
  status(g, 201);
  gid = g.body.game.id;
  assert.equal(g.body.game.mode, 'items');
  assert.equal(Object.keys(g.body.game.items).length, 12);
  assert.equal(g.body.game.items[5], 'portal');
  ok(await api('POST', `/api/games/${gid}/cancel`, { token: U.a.token }));
  // Ludo sayfası (WebView) ve bilinmeyen oyun adı.
  const page = await fetch(`${BASE}/room-game/ludo?roomId=${roomId}&lang=en`, { headers: { Authorization: `Bearer ${U.a.token}` } });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.ok(html.includes('<title>Ludo</title>') && html.includes(`data-room="${roomId}"`) && !html.includes('__NONCE__'));
  assert.equal((await fetch(`${BASE}/room-game/satranc?roomId=${roomId}`, { headers: { Authorization: `Bearer ${U.a.token}` } })).status, 404);
  assert.equal((await fetch(`${BASE}/room-game/ludo?roomId=${roomId}`)).status, 401);
});

test('TEK kart oyunu: kurma, katılma, gizli eller, hamleler, ayrılma, oyun sayfası', { skip, timeout: 90000 }, async () => {
  const view = async (u, id) => (await api('GET', `/api/games/${id}`, { token: u.token })).body.game;
  status(await api('POST', `/api/rooms/${roomId}/games`, { token: U.b.token, body: { type: 'tek' } }), 403, 'sıradan üye kuramaz');
  status(await api('POST', `/api/rooms/${roomId}/games`, { token: U.a.token, body: { type: 'satranc' } }), 400, 'bilinmeyen oyun');
  const made = await api('POST', `/api/rooms/${roomId}/games`, { token: U.a.token, body: { type: 'tek' } });
  status(made, 201);
  const gid = made.body.game.id;
  assert.equal(made.body.game.type, 'tek');
  assert.equal(made.body.game.maxPlayers, 9);
  assert.equal(made.body.game.me.joined, true);
  assert.equal(made.body.game.me.isCreator, true);
  // Tür verilmeyen sorgu (eski Ludo ekranı) TEK oyununu görmez; tür verilince görünür.
  let r = await api('GET', `/api/rooms/${roomId}/game`, { token: U.b.token });
  assert.equal(r.body.game, null);
  assert.equal(r.body.otherGame, 'tek');
  r = await api('GET', `/api/rooms/${roomId}/game?type=tek`, { token: U.b.token });
  assert.equal(r.body.game.id, gid);
  assert.equal(r.body.game.me.joined, false);
  assert.equal(r.body.canManage, false);
  const dup = await api('POST', `/api/rooms/${roomId}/games`, { token: U.a.token, body: { type: 'ludo' } });
  status(dup, 409, 'tek açık oyun');
  assert.match(dup.body.message, /TEK/);
  status(await api('POST', `/api/games/${gid}/join`, { token: U.x.token }), 403, 'odada olmayan katılamaz');
  status(await api('GET', `/api/games/${gid}`, { token: U.x.token }), 403, 'odada olmayan göremez');
  status(await api('POST', `/api/games/${gid}/start`, { token: U.a.token }), 409, 'tek kişiyle başlamaz');
  ok(await api('POST', `/api/games/${gid}/join`, { token: U.b.token }));
  status(await api('POST', `/api/games/${gid}/start`, { token: U.b.token }), 403, 'yalnızca kurucu başlatır');
  status(await api('POST', `/api/games/${gid}/tek/draw`, { token: U.a.token }), 409, 'başlamadan hamle yok');
  const started = await api('POST', `/api/games/${gid}/start`, { token: U.a.token });
  ok(started);
  let g = started.body.game;
  assert.equal(g.status, 'playing');
  assert.equal(g.me.hand.length, 7);
  assert.equal(g.drawCount, 108 - 14 - 1);
  assert.deepEqual(g.players.map((p) => p.cards), [7, 7]);
  assert.ok(g.turnMsLeft > 10000 && g.roundMsLeft > 14 * 60e3);
  // Odadaki başka bir üye (oyuncu değil) el göremez; oyuncular yalnızca kendi elini görür.
  const mineA = (await view(U.a, gid)).me.hand.map((c) => c.id);
  const mineB = (await view(U.b, gid)).me.hand.map((c) => c.id);
  assert.equal(mineA.length, 7);
  assert.ok(!mineA.some((id) => mineB.includes(id)), 'eller ayrı');
  // Ludo uçları bu oyunda çalışmaz (durumu bozmasın); oyuncu olmayan hamle yapamaz.
  status(await api('POST', `/api/games/${gid}/roll`, { token: U.a.token }), 409, 'ludo ucu TEK oyununda geçersiz');
  status(await api('POST', `/api/games/${gid}/tek/draw`, { token: U.x.token }), 403, 'odada olmayan');
  const who = (v) => (v.turnUserId === U.a.id ? U.a : U.b);
  const other = (v) => (v.turnUserId === U.a.id ? U.b : U.a);
  status(await api('POST', `/api/games/${gid}/tek/draw`, { token: other(g).token }), 409, 'sıra sizde değil');
  status(await api('POST', `/api/games/${gid}/tek/play`, { token: who(g).token, body: { card: 999 } }), 409, 'elde olmayan kart');
  status(await api('POST', `/api/games/${gid}/tek/pass`, { token: who(g).token }), 409, 'çekmeden geçilmez');
  status(await api('POST', `/api/games/${gid}/tek/challenge`, { token: who(g).token, body: { challenge: true } }), 409, '+4 yokken itiraz yok');
  // Birkaç tur gerçek hamle: her adımda sırası gelen oyuncu sunucunun izin verdiği hamleyi yapar.
  let moves = 0;
  for (let i = 0; i < 24; i++) {
    g = await view(U.a, gid);
    if (g.status !== 'playing') break;
    const u = who(g);
    const me = (await view(u, gid)).me;
    let res;
    if (me.mustAnswer) res = await api('POST', `/api/games/${gid}/tek/challenge`, { token: u.token, body: { challenge: i % 2 === 0 } });
    else if (me.playable.length) {
      const card = me.hand.find((c) => c.id === me.playable[0]);
      if (card.code[0] === 'w') status(await api('POST', `/api/games/${gid}/tek/play`, { token: u.token, body: { card: card.id } }), 409, 'jokerde renk zorunlu');
      res = await api('POST', `/api/games/${gid}/tek/play`, { token: u.token, body: { card: card.id, color: card.code[0] === 'w' ? 'g' : undefined } });
    } else if (me.canPass) res = await api('POST', `/api/games/${gid}/tek/pass`, { token: u.token });
    else res = await api('POST', `/api/games/${gid}/tek/draw`, { token: u.token });
    ok(res, `hamle ${i}`);
    assert.ok(Array.isArray(res.body.game.me.hand), 'yanıtta kendi elim');
    moves += 1;
  }
  assert.ok(moves > 0);
  const st = (await sql(`SELECT state, status FROM room_games WHERE id = $1`, [gid])).rows[0];
  if (st.status === 'playing') {
    const total = st.state.draw.length + st.state.discard.length + st.state.players.reduce((n, p) => n + p.hand.length, 0);
    assert.equal(total, 108, 'kart sayısı korunur');
    // B ayrılırsa A kazanır; ayrılan sıralamada sondadır.
    const left = await api('POST', `/api/games/${gid}/leave`, { token: U.b.token });
    ok(left);
    assert.equal(left.body.game.status, 'finished');
    assert.equal(left.body.game.winnerId, U.a.id);
    assert.deepEqual(left.body.game.result.map((x) => [x.userId, x.left]), [[U.a.id, false], [U.b.id, true]]);
  }
  g = await view(U.a, gid);
  assert.equal(g.status, 'finished');
  assert.equal(g.result.length, 2);
  assert.equal(g.result[0].rank, 1);
  assert.ok(g.result[0].user.displayName);
  r = await api('GET', `/api/rooms/${roomId}/game?type=tek`, { token: U.a.token });
  assert.equal(r.body.game, null, 'biten oyun açık oyun değildir');
  // Kurucu oyuncu listesinden çıkıp izleyebilir; iptal yalnızca kurucu / oda sahibi.
  const again = await api('POST', `/api/rooms/${roomId}/games`, { token: U.a.token, body: { type: 'tek' } });
  status(again, 201);
  const gid2 = again.body.game.id;
  const lv = await api('POST', `/api/games/${gid2}/leave`, { token: U.a.token });
  ok(lv, 'TEK kurucusu listeden çıkabilir');
  assert.equal(lv.body.game.players.length, 0);
  assert.equal(lv.body.game.me.isCreator, true);
  status(await api('POST', `/api/games/${gid2}/cancel`, { token: U.b.token }), 403, 'üye iptal edemez');
  const cancelled = await api('POST', `/api/games/${gid2}/cancel`, { token: U.a.token });
  ok(cancelled);
  assert.equal(cancelled.body.game.status, 'cancelled');
  // Genel anahtar kapalıyken yeni oyun açılamaz ve sayfa verilmez.
  ok(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: { cardGameEnabled: false } }));
  status(await api('POST', `/api/rooms/${roomId}/games`, { token: U.a.token, body: { type: 'tek' } }), 403, 'oyun kapalı');
  assert.equal((await api('GET', '/api/app/config')).body.cardGameEnabled, false);
  let page = await fetch(`${BASE}/room-game/tek?roomId=${roomId}`, { headers: { Authorization: `Bearer ${U.a.token}` } });
  assert.equal(page.status, 404);
  ok(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: { cardGameEnabled: true } }));
  // Oyun sayfası (WebView): yalnızca oturumu olan oda üyesine; sıkı içerik güvenlik ilkesiyle.
  page = await fetch(`${BASE}/room-game/tek?roomId=${roomId}&lang=ar`, { headers: { Authorization: `Bearer ${U.a.token}`, 'X-App-Version': '2.107.0' } });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.ok(html.includes(`data-room="${roomId}"`) && html.includes('data-lang="ar"') && html.includes('data-ver="2.107.0"'));
  assert.ok(!html.includes('__NONCE__') && !html.includes('__ROOM_ID__'), 'yer tutucu kalmadı');
  const csp = page.headers.get('content-security-policy');
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'nonce-[A-Za-z0-9+/=]+'/);
  assert.ok(!csp.includes('unsafe-inline'));
  assert.equal((await fetch(`${BASE}/room-game/tek?roomId=${roomId}&lang=<script>`, { headers: { Authorization: `Bearer ${U.a.token}` } }).then((x) => x.text())).includes('data-lang="tr"'), true, 'bilinmeyen dil → tr');
  assert.equal((await fetch(`${BASE}/room-game/tek?roomId=${roomId}`)).status, 401);
  assert.equal((await fetch(`${BASE}/room-game/tek?roomId=${roomId}`, { headers: { Authorization: `Bearer ${U.x.token}` } })).status, 403);
  assert.equal((await fetch(`${BASE}/room-game/tek?roomId=abc`, { headers: { Authorization: `Bearer ${U.a.token}` } })).status, 400);
});

test('özel mesaj, gizlilik, engelleme', { skip, timeout: 60000 }, async () => {
  // Özel mesaj yalnızca arkadaşlar arasında (v2.27+)
  status(await api('POST', `/api/messages/with/${U.c.id}`, { token: U.b.token, body: { text: 'selam C' } }), 403, 'arkadaş değil');
  ok(await api('POST', `/api/friends/request/${U.c.id}`, { token: U.b.token }));
  ok(await api('POST', `/api/friends/accept/${U.b.id}`, { token: U.c.token }));
  const send = await api('POST', `/api/messages/with/${U.c.id}`, { token: U.b.token, body: { text: 'selam C' } });
  status(send, 201);
  assert.equal((await api('GET', '/api/messages/unread-count', { token: U.c.token })).body.unread, 1);
  const conv = await api('GET', '/api/messages/conversations', { token: U.c.token });
  ok(conv);
  assert.equal(conv.body.conversations[0].unread, 1);
  assert.equal(conv.body.conversations[0].peer.id, U.b.id);
  const th = await api('GET', `/api/messages/with/${U.b.id}`, { token: U.c.token });
  assert.equal(th.body.messages.length, 1);
  assert.equal((await api('GET', '/api/messages/unread-count', { token: U.c.token })).body.unread, 0, 'okundu işaretlendi');
  status(await api('POST', `/api/messages/with/${U.c.id}`, { token: U.c.token, body: { text: 'x' } }), 400, 'kendine mesaj');
  ok(await api('PATCH', '/api/me', { token: U.c.token, body: { whoCanDm: 'nobody' } }));
  status(await api('POST', `/api/messages/with/${U.c.id}`, { token: U.b.token, body: { text: 'tekrar' } }), 403, 'kimse');
  ok(await api('PATCH', '/api/me', { token: U.c.token, body: { whoCanDm: 'everyone' } }));
  status(await api('POST', `/api/messages/with/${U.c.id}`, { token: U.b.token, body: { text: 'artık olur' } }), 201);
  // fotoğraf mesajı: önce yüklenir; başkasının yüklediği / dış adres / boş mesaj reddedilir
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const up = await api('PUT', '/api/messages/image', { token: U.b.token, raw: png, headers: { 'Content-Type': 'image/png' } });
  ok(up, 'sohbet fotoğrafı yükleme');
  const pic = await api('POST', `/api/messages/with/${U.c.id}`, { token: U.b.token, body: { imageUrl: up.body.url } });
  status(pic, 201);
  assert.equal(pic.body.message.imageUrl, up.body.url);
  assert.equal(pic.body.message.text, '');
  status(await api('POST', `/api/messages/with/${U.b.id}`, { token: U.c.token, body: { imageUrl: up.body.url } }), 403, 'başkasının fotoğrafı');
  status(await api('POST', `/api/messages/with/${U.c.id}`, { token: U.b.token, body: { imageUrl: 'https://evil.test/a.png' } }), 400, 'dış adres');
  status(await api('POST', `/api/messages/with/${U.c.id}`, { token: U.b.token, body: {} }), 400, 'boş mesaj');
  const conv2 = await api('GET', '/api/messages/conversations', { token: U.c.token });
  assert.equal(conv2.body.conversations.find((x) => x.peer.id === U.b.id).lastMessage, '📷 Fotoğraf');
  const th2 = await api('GET', `/api/messages/with/${U.b.id}`, { token: U.c.token });
  assert.equal(th2.body.messages.at(-1).imageUrl, up.body.url);
  // arkadaşlık isteği 7×24 saat geçerli; süresi dolunca listede/rozette görünmez, yeniden gönderilince tazelenir
  const fr1 = await register('fr1'); const fr2 = await register('fr2');
  ok(await api('POST', `/api/friends/request/${fr2.id}`, { token: fr1.token }));
  assert.equal((await api('GET', '/api/friends/requests', { token: fr2.token })).body.requests.length, 1);
  await sql(`UPDATE friend_requests SET created_at = NOW() - INTERVAL '8 days' WHERE requester_id = $1 AND target_id = $2`, [fr1.id, fr2.id]);
  assert.equal((await api('GET', '/api/friends/requests', { token: fr2.token })).body.requests.length, 0, 'süresi dolan istek');
  assert.equal((await api('GET', '/api/me/badges', { token: fr2.token })).body.friends, 0);
  ok(await api('POST', `/api/friends/request/${fr2.id}`, { token: fr1.token }));
  assert.equal((await api('GET', '/api/friends/requests', { token: fr2.token })).body.requests.length, 1, 'yeniden gönderilince geçerli');
  assert.equal((await api('GET', '/api/me/badges', { token: fr2.token })).body.friends, 1);
  ok(await api('POST', `/api/users/${U.b.id}/follow`, { token: U.c.token }));
  // engelleme: takip kalkar, mesaj/arama kapanır
  ok(await api('POST', `/api/blocks/${U.b.id}`, { token: U.c.token }));
  status(await api('POST', `/api/messages/with/${U.c.id}`, { token: U.b.token, body: { text: 'engelli' } }), 403);
  status(await api('POST', `/api/messages/with/${U.b.id}`, { token: U.c.token, body: { text: 'ben engelledim' } }), 403);
  const prof = await api('GET', `/api/users/${U.b.id}`, { token: U.a.token });
  assert.equal(prof.body.profile.following !== undefined, true);
  const s = await api('GET', `/api/users/search?q=${encodeURIComponent(`e2e_${tag}_c`)}`, { token: U.b.token });
  assert.ok(!s.body.users.some((u) => u.id === U.c.id), 'engelleyen kullanıcı aramada görünmemeli');
  status(await api('POST', `/api/users/${U.c.id}/follow`, { token: U.b.token }), 403);
  const bl = await api('GET', '/api/blocks', { token: U.c.token });
  assert.ok(bl.body.users.some((u) => u.id === U.b.id));
  ok(await api('DELETE', `/api/blocks/${U.b.id}`, { token: U.c.token }));
});

test('şikâyet ve yönetim', { skip, timeout: 60000 }, async () => {
  status(await api('POST', '/api/reports', { token: U.b.token, body: { kind: 'user', targetUserId: U.c.id, reason: 'spam', details: 'test' } }), 201);
  const dup = await api('POST', '/api/reports', { token: U.b.token, body: { kind: 'user', targetUserId: U.c.id, reason: 'spam' } });
  ok(dup);
  assert.equal(dup.body.duplicate, true);
  status(await api('POST', '/api/reports', { token: U.b.token, body: { kind: 'user', reason: 'spam' } }), 400, 'hedef gerekli');
  status(await api('POST', '/api/reports', { token: U.b.token, body: { kind: 'user', targetUserId: U.c.id, reason: 'uydurma' } }), 400);
  status(await api('GET', '/api/admin/reports', { token: U.b.token }), 403, 'yetkisiz');
  const rep = await api('GET', '/api/admin/reports', { token: U.d.token });
  ok(rep);
  assert.equal(rep.body.reports.length, 1);
  ok(await api('POST', `/api/admin/reports/${rep.body.reports[0].id}/resolve`, { token: U.d.token, body: { status: 'resolved', note: 'ok' } }));
  // yasaklama oturumu anında geçersiz kılar
  ok(await api('POST', `/api/admin/users/${U.g.id}/ban`, { token: U.d.token, body: { reason: 'e2e' } }));
  status(await api('GET', '/api/me', { token: U.g.token }), 401, 'yasaklı token geçersiz');
  // coin düzenleme yalnızca admin; negatif bakiye olmaz
  const c0 = await coins(U.b);
  // Owner özel Coin üretimi uygulamadan yapılamaz (409, panele yönlendirir); panel yolunu taklit edip yüklüyoruz.
  status(await api('POST', `/api/admin/users/${U.b.id}/coins`, { token: U.d.token, body: { amount: 500, reason: 'test' } }), 409, 'owner özel Coin panelden');
  await ownerMintUser(U.b.id, 500);
  assert.equal(await coins(U.b), c0 + 500n);
  // Bütçe basımı (test/telafi/pazarlama) uygulamada kalır; doğrulama bu yolla sınanır.
  status(await api('POST', `/api/admin/users/${U.b.id}/coins`, { token: U.d.token, body: { amount: '0x10', budgetKey: 'system_test' } }), 400, 'onaltılık reddedilir');
  status(await api('POST', `/api/admin/users/${U.b.id}/coins`, { token: U.d.token, body: { amount: -99999999999, budgetKey: 'system_test' } }), 400, 'bakiye negatife düşemez');
  // güvenlik uç noktaları
  ok(await api('GET', '/api/admin/security/events', { token: U.d.token }));
  status(await api('POST', '/api/admin/security/blocks', { token: U.d.token, body: { ip: '203.0.113.9', minutes: 5, reason: 'e2e' } }), 201);
  const bl = await api('GET', '/api/admin/security/blocks', { token: U.d.token });
  assert.ok(bl.body.blocks.some((b) => b.ip === '203.0.113.9'));
  ok(await api('DELETE', '/api/admin/security/blocks/203.0.113.9', { token: U.d.token }));
  status(await api('POST', '/api/admin/security/blocks', { token: U.d.token, body: { ip: 'abc' } }), 400);
  const row = await sql(`SELECT 1 FROM firewall_blocks WHERE ip = '203.0.113.9'`);
  assert.equal(row.rowCount, 0, 'kalıcı yasak kaydı silinmeli');
});

test('roller: yardımcı admin (dar yetki, süreli ban) ve oda moderatörü', { skip, timeout: 90000 }, async () => {
  const sup = await register('sup'); const v = await register('victim'); const v2 = await register('victim2');
  // yardımcı admini yalnızca yönetici atar
  status(await api('POST', `/api/admin/users/${sup.id}/staff-role`, { token: U.a.token, body: { role: 'support' } }), 403, 'normal kullanıcı atayamaz');
  ok(await api('POST', `/api/admin/users/${sup.id}/staff-role`, { token: U.d.token, body: { role: 'support' } }));
  await elevate(sup);
  // dar yetki: nick, fotoğraf, ban serbest
  ok(await api('GET', `/api/admin/users?q=${v.username}`, { token: sup.token }), 'arama');
  ok(await api('POST', `/api/admin/users/${v.id}/display-name`, { token: sup.token, body: { displayName: 'Yeni Nick' } }));
  assert.equal((await sql('SELECT display_name FROM users WHERE id=$1', [v.id])).rows[0].display_name, 'Yeni Nick');
  await sql(`UPDATE users SET avatar_url = 'https://x.test/a.png' WHERE id = $1`, [v.id]);
  ok(await api('POST', `/api/admin/users/${v.id}/avatar`, { token: sup.token, body: { avatarUrl: null } }));
  assert.equal((await sql('SELECT avatar_url FROM users WHERE id=$1', [v.id])).rows[0].avatar_url, null);
  // Coin: yalnızca yükleme, tek seferde en fazla 100.000 (v2.71); WIP verebilir.
  // Paket 1: yardımcı admin hiçbir miktarda Coin yükleyemez; deneme denetim kaydına yazılır.
  const vBefore = await coins(v);
  status(await api('POST', `/api/admin/users/${v.id}/coins`, { token: sup.token, body: { amount: 100 } }), 403, 'yardımcı admin Coin yükleyemez');
  status(await api('POST', `/api/admin/users/${v.id}/coins`, { token: sup.token, body: { amount: -50 } }), 403, 'yardımcı admin Coin düşemez');
  assert.equal(await coins(v), vBefore, 'bakiye değişmedi');
  assert.ok((await sql(`SELECT 1 FROM financial_audit_logs WHERE admin_id = $1 AND action = 'support_finance_denied'`, [sup.id])).rowCount >= 2, 'reddedilen deneme kayıtlı');
  ok(await api('POST', `/api/admin/users/${v.id}/wip`, { token: sup.token, body: { level: 1, days: 1 } }), 'wip');
  status(await api('POST', `/api/admin/users/${U.d.id}/wip`, { token: sup.token, body: { level: 1, days: 1 } }), 403, 'yöneticiye wip veremez');
  // yasak alanlar
  status(await api('POST', `/api/admin/users/${v.id}/staff-role`, { token: sup.token, body: { role: 'support' } }), 403, 'yetki dağıtamaz');
  status(await api('GET', '/api/admin/staff', { token: sup.token }), 403);
  status(await api('GET', '/api/admin/reports', { token: sup.token }), 403);
  status(await api('POST', `/api/admin/users/${U.d.id}/ban`, { token: sup.token, body: {} }), 403, 'yöneticiyi banlayamaz');
  // K3: ayrı mount edilen admin-only yönlendiriciler supportMayCall allowlist'inden GEÇMEZ; requireSuperAdmin ile reddedilir.
  // "Menü gizleme = API erişimi değil" kanıtı: yardımcı admin bu uçlara arayüzden bağımsız olarak giremez.
  status(await api('GET', '/api/admin/usd', { token: sup.token }), 403, 'yardımcı admin dolar yönetimine giremez');
  status(await api('GET', '/api/admin/contracts/templates', { token: sup.token }), 403, 'yardımcı admin sözleşme yönetimine giremez');
  // süreli ban: giriş reddedilir, süre dolunca otomatik açılır
  ok(await api('POST', `/api/admin/users/${v.id}/ban`, { token: sup.token, body: { hours: 2, reason: 'spam' } }));
  const lg = await api('POST', '/api/auth/login', { body: { username: v.username, password: 'sifre123' } });
  status(lg, 403, 'banlı giriş');
  assert.match(lg.body.error || lg.body.message || '', /spam/);
  status(await api('GET', '/api/me', { token: v.token }), 401, 'banlı token');
  await sql(`UPDATE users SET banned_until = NOW() - INTERVAL '1 minute' WHERE id = $1`, [v.id]);
  const lg2 = await api('POST', '/api/auth/login', { body: { username: v.username, password: 'sifre123' } });
  ok(lg2, 'süre dolunca giriş açılır');
  assert.equal((await sql('SELECT account_status FROM users WHERE id=$1', [v.id])).rows[0].account_status, 'active');
  // süresiz ban + kaldırma
  ok(await api('POST', `/api/admin/users/${v2.id}/ban`, { token: sup.token, body: {} }));
  assert.equal((await sql('SELECT banned_until FROM users WHERE id=$1', [v2.id])).rows[0].banned_until, null);
  ok(await api('POST', `/api/admin/users/${v2.id}/unban`, { token: sup.token, body: {} }));
  status(await api('POST', `/api/admin/users/${v2.id}/ban`, { token: sup.token, body: { hours: -5 } }), 400);
  // yetkiyi geri alınca panel kapanır
  ok(await api('POST', `/api/admin/users/${sup.id}/staff-role`, { token: U.d.token, body: { role: 'user' } }));
  status(await api('GET', `/api/admin/users?q=${v.username}`, { token: sup.token }), 403);

  // ---- Oda moderatörü ----
  const own = await register('own'); const mod = await register('mod'); const u1 = await register('u1'); const u2 = await register('u2');
  const room = (await api('POST', '/api/rooms', { token: own.token, body: { name: 'Rol Odası', seatCount: 8 } })).body.room;
  for (const x of [mod, u1, u2]) ok(await api('POST', `/api/rooms/${room.id}/join`, { token: x.token, body: {} }));
  status(await api('POST', `/api/rooms/${room.id}/members/${mod.id}/role`, { token: u1.token, body: { role: 'moderator' } }), 403, 'normal üye moderatör atayamaz');
  ok(await api('POST', `/api/rooms/${room.id}/members/${mod.id}/role`, { token: own.token, body: { role: 'moderator' } }));
  status(await api('POST', `/api/rooms/${room.id}/members/${u1.id}/role`, { token: mod.token, body: { role: 'moderator' } }), 403, 'moderatör yetki dağıtamaz');
  // koltuk kilidi
  status(await api('POST', `/api/rooms/${room.id}/seats/3/lock`, { token: u1.token, body: { locked: true } }), 403, 'normal üye kilitleyemez');
  ok(await api('POST', `/api/rooms/${room.id}/seats/3/lock`, { token: mod.token, body: { locked: true } }));
  status(await api('POST', `/api/rooms/${room.id}/mic/take`, { token: u1.token, body: { seatIndex: 3 } }), 403, 'kilitli koltuk');
  status(await api('POST', `/api/rooms/${room.id}/seats/0/lock`, { token: mod.token, body: { locked: true } }), 403, 'oda sahibi otururken 1 numara kilitlenmez');
  ok(await api('POST', `/api/rooms/${room.id}/seats/3/lock`, { token: mod.token, body: { locked: false } }));
  // davet, indirme, susturma, atma
  status(await api('POST', `/api/rooms/${room.id}/members/${u1.id}/mic-invite`, { token: u2.token, body: {} }), 403, 'üye davet edemez');
  ok(await api('POST', `/api/rooms/${room.id}/members/${u1.id}/mic-invite`, { token: mod.token, body: { seatIndex: 2 } }));
  ok(await api('POST', `/api/rooms/${room.id}/mic/take`, { token: u1.token, body: { seatIndex: 2 } }));
  status(await api('POST', `/api/rooms/${room.id}/members/${u1.id}/mic-invite`, { token: mod.token, body: {} }), 409, 'zaten mikrofonda');
  ok(await api('POST', `/api/rooms/${room.id}/members/${u1.id}/mic-off`, { token: mod.token }), 'koltuktan kaldır');
  ok(await api('POST', `/api/rooms/${room.id}/members/${u2.id}/chat-mute`, { token: mod.token, body: { minutes: 5 } }), 'sustur');
  ok(await api('DELETE', `/api/rooms/${room.id}/messages`, { token: mod.token }), 'sohbet temizle');
  status(await api('POST', `/api/rooms/${room.id}/members/${own.id}/kick`, { token: mod.token }), 403, 'sahibi atamaz');
  ok(await api('POST', `/api/rooms/${room.id}/members/${u2.id}/kick`, { token: mod.token }), 'normal üyeyi at');
  status(await api('POST', `/api/rooms/${room.id}/leave`, { token: u1.token }), 200);
  ok(await api('POST', `/api/rooms/${room.id}/leave`, { token: own.token }));
});

test('favori yayıncı, son girilen odalar, oda arama, mikrofon sırası', { skip, timeout: 90000 }, async () => {
  const host = await register('fh'); const fan = await register('fan'); const w1 = await register('w1'); const w2 = await register('w2');
  const room = (await api('POST', '/api/rooms', { token: host.token, body: { name: 'Karaoke Gecesi', seatCount: 2, tags: ['karaoke'] } })).body.room;
  // arama: ad, etiket, yayıncı adı; LIKE joker karakteri etkisiz
  for (const q of ['karaoke', 'GECESI', 'Kişi fh']) {
    const r = await api('GET', `/api/rooms?q=${encodeURIComponent(q)}`, { token: fan.token });
    ok(r, q);
    assert.ok(r.body.rooms.some((x) => x.id === room.id), `arama bulmalı: ${q}`);
  }
  const wild = await api('GET', `/api/rooms?q=${encodeURIComponent('%')}`, { token: fan.token });
  assert.ok(!wild.body.rooms.some((x) => x.id === room.id), '% joker değil');
  assert.ok(!(await api('GET', '/api/rooms?q=yokboylebiroda', { token: fan.token })).body.rooms.length);
  // favori
  status(await api('POST', `/api/rooms/hosts/${fan.id}/favorite`, { token: fan.token }), 400, 'kendini ekleyemez');
  ok(await api('POST', `/api/rooms/hosts/${host.id}/favorite`, { token: fan.token }));
  ok(await api('POST', `/api/rooms/hosts/${host.id}/favorite`, { token: fan.token }), 'tekrar ekleme zararsız');
  assert.equal((await api('GET', `/api/rooms/hosts/${host.id}/favorite`, { token: fan.token })).body.favorite, true);
  const fav = await api('GET', '/api/rooms/favorites', { token: fan.token });
  ok(fav);
  assert.equal(fav.body.hosts.length, 1);
  assert.equal(fav.body.hosts[0].room.id, room.id, 'yayıncı açıkken oda görünür');
  // son girilen
  ok(await api('POST', `/api/rooms/${room.id}/join`, { token: fan.token, body: {} }));
  const rec = await api('GET', '/api/rooms/recent', { token: fan.token });
  assert.equal(rec.body.recent[0].user.id, host.id);
  // mikrofon sırası: 2 koltuklu odada 0. koltuk sahibin, tek boş koltuk 1
  for (const x of [w1, w2]) ok(await api('POST', `/api/rooms/${room.id}/join`, { token: x.token, body: {} }));
  ok(await api('POST', `/api/rooms/${room.id}/mic/take`, { token: fan.token, body: {} }));
  status(await api('POST', `/api/rooms/${room.id}/mic/take`, { token: w1.token, body: {} }), 409, 'koltuk dolu');
  ok(await api('POST', `/api/rooms/${room.id}/mic/queue`, { token: w1.token }));
  const qr = await api('POST', `/api/rooms/${room.id}/mic/queue`, { token: w2.token });
  assert.deepEqual(qr.body.queue, [w1.id, w2.id], 'sıra eskiden yeniye');
  ok(await api('POST', `/api/rooms/${room.id}/mic/queue`, { token: w1.token }), 'çift kayıt olmaz');
  assert.equal((await api('GET', `/api/rooms/${room.id}/mic/queue`, { token: w1.token })).body.queue.length, 2);
  // koltuk boşalınca ilk kişi sıradan düşer (davet gider), diğeri kalır
  ok(await api('POST', `/api/rooms/${room.id}/mic/leave`, { token: fan.token }));
  assert.deepEqual((await api('GET', `/api/rooms/${room.id}/mic/queue`, { token: w2.token })).body.queue, [w2.id]);
  ok(await api('POST', `/api/rooms/${room.id}/mic/take`, { token: w1.token, body: {} }));
  ok(await api('DELETE', `/api/rooms/${room.id}/mic/queue`, { token: w2.token }));
  assert.equal((await api('GET', `/api/rooms/${room.id}/mic/queue`, { token: w2.token })).body.queue.length, 0);
  ok(await api('DELETE', `/api/rooms/hosts/${host.id}/favorite`, { token: fan.token }));
  assert.equal((await api('GET', '/api/rooms/favorites', { token: fan.token })).body.hosts.length, 0);
  ok(await api('POST', `/api/rooms/${room.id}/leave`, { token: host.token }));
});

test('Keşfet akışı, banner ve duyurular', { skip, timeout: 90000 }, async () => {
  const a = await register('fa'); const b = await register('fb');
  // gönderi: boş olamaz, yazı ile açılır, beğeni tekrar sayılmaz, yorum sayacı artar
  status(await api('POST', '/api/posts', { token: a.token, body: { text: '   ' } }), 400, 'boş gönderi');
  const post = (await api('POST', '/api/posts', { token: a.token, body: { text: 'Merhaba dünya' } })).body.post;
  assert.equal(post.mine, true);
  ok(await api('POST', `/api/posts/${post.id}/like`, { token: b.token }));
  const again = await api('POST', `/api/posts/${post.id}/like`, { token: b.token });
  assert.equal(again.body.likeCount, 1, 'çifte beğeni sayılmaz');
  ok(await api('POST', `/api/posts/${post.id}/comments`, { token: b.token, body: { text: 'Güzel!' } }));
  assert.equal((await api('GET', `/api/posts/${post.id}/comments`, { token: b.token })).body.comments.length, 1);
  // akış: genel herkese, takip yalnızca takip edilenlere
  const all = await api('GET', '/api/posts?scope=all', { token: b.token });
  const row = all.body.posts.find((x) => x.id === post.id);
  assert.ok(row && row.liked === true && row.commentCount === 1);
  assert.ok(!(await api('GET', '/api/posts?scope=following', { token: b.token })).body.posts.some((x) => x.id === post.id));
  ok(await api('POST', `/api/users/${a.id}/follow`, { token: b.token }));
  assert.ok((await api('GET', '/api/posts?scope=following', { token: b.token })).body.posts.some((x) => x.id === post.id));
  // silme: başkası silemez, sahibi siler
  status(await api('DELETE', `/api/posts/${post.id}`, { token: b.token }), 403, 'başkası silemez');
  ok(await api('DELETE', `/api/posts/${post.id}`, { token: a.token }));
  assert.ok(!(await api('GET', '/api/posts?scope=all', { token: b.token })).body.posts.some((x) => x.id === post.id));
  // görsel adresi yalnızca yüklenen dosya biçiminde olabilir
  status(await api('POST', '/api/posts', { token: a.token, body: { text: 'x', imageUrl: 'https://evil.test/a.png' } }), 400, 'dış adres');
  // banner ve duyuru yalnızca yönetici
  status(await api('POST', '/api/admin/announcements', { token: a.token, body: { kind: 'event', title: 'Test', text: 'Merhaba' } }), 403);
  ok(await api('POST', '/api/admin/announcements', { token: U.d.token, body: { kind: 'event', title: 'Etkinlik', text: 'Hafta sonu yarışma' } }));
  const ann = await api('GET', '/api/announcements?kind=event', { token: a.token });
  assert.equal(ann.body.announcements[0].title, 'Etkinlik');
  const sum = await api('GET', '/api/inbox-summary', { token: a.token });
  assert.ok(sum.body.event >= 1);
  // görselli/bağlantılı duyuru kartı; rozetler türe göre ayrı sıfırlanır
  const apng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const aimg = await api('PUT', '/api/admin/announcements/image', { token: U.d.token, raw: apng, headers: { 'Content-Type': 'image/png' } });
  ok(aimg, 'duyuru görseli');
  ok(await api('POST', '/api/admin/announcements', { token: U.d.token, body: { kind: 'reward', title: 'Ödül transferi', text: 'Ödülün gönderildi', imageUrl: aimg.body.url, linkUrl: 'https://example.com/odul' } }));
  status(await api('POST', '/api/admin/announcements', { token: U.d.token, body: { kind: 'reward', title: 'Kötü', text: 'x', imageUrl: 'https://evil.test/a.png' } }), 400, 'dış görsel');
  const rw = (await api('GET', '/api/announcements?kind=reward', { token: a.token })).body.announcements[0];
  assert.equal(rw.imageUrl, aimg.body.url);
  assert.equal(rw.linkUrl, 'https://example.com/odul');
  const sumBefore = (await api('GET', '/api/inbox-summary', { token: a.token })).body;
  assert.ok(sumBefore.reward >= 1 && sumBefore.event >= 1);
  ok(await api('POST', '/api/inbox-summary/seen', { token: a.token, body: { kind: 'reward' } }));
  const after2 = (await api('GET', '/api/inbox-summary', { token: a.token })).body;
  assert.equal(after2.reward, 0, 'ödül kartı okundu');
  assert.equal(after2.event, sumBefore.event, 'etkinlik rozeti korunur');
  ok(await api('POST', '/api/inbox-summary/seen', { token: a.token, body: {} }));
  assert.equal((await api('GET', '/api/inbox-summary', { token: a.token })).body.event, 0, 'türsüz istek hepsini sıfırlar');
  assert.deepEqual((await api('GET', '/api/banners')).body.banners, []);
  // oda bölgesi / şehir filtresi ve yeni koltuk düzeni
  const fc = await register('fc');
  status(await api('POST', '/api/rooms', { token: fc.token, body: { name: 'Yedi', seatCount: 7 } }), 400, 'desteklenmeyen düzen');
  const six = await api('POST', '/api/rooms', { token: fc.token, body: { name: 'Altı koltuk', seatCount: 6 } });
  status(six, 201);
  assert.equal(six.body.room.seatCount, 6);
  status(await api('GET', '/api/rooms?region=near'), 401, 'yakındakiler giriş ister');
});

test('kalıcı oda: bir kez kur, tek adımda aç, ad/etiket sabit, yöneticiler korunur', { skip, timeout: 90000 }, async () => {
  const own = await register('po'); const mod = await register('pm');
  assert.deepEqual((await api('GET', '/api/rooms/mine', { token: own.token })).body.rooms, { audio: null, video: null });
  status(await api('POST', '/api/rooms', { token: own.token, body: {} }), 400, 'ilk kurulumda ad zorunlu');
  const first = await api('POST', '/api/rooms', { token: own.token, body: { name: 'Benim Odam', tags: ['sohbet', 'müzik'], seatCount: 9 } });
  status(first, 201);
  const roomId1 = first.body.room.id;
  // yönetici ata
  ok(await api('POST', `/api/rooms/${roomId1}/join`, { token: mod.token }));
  ok(await api('POST', `/api/rooms/${roomId1}/members/${mod.id}/role`, { token: own.token, body: { role: 'moderator' } }));
  const mgr = (await api('GET', `/api/rooms/${roomId1}/managers`, { token: mod.token })).body.managers;
  assert.equal(mgr[0].role, 'owner');
  assert.ok(mgr.some((m) => m.user.id === mod.id && m.role === 'moderator'));
  // oda içinden ad/etiket değişir ve kalıcı olur
  ok(await api('PATCH', `/api/rooms/${roomId1}`, { token: own.token, body: { name: 'Yeni Ad', tags: ['karaoke'] } }));
  status(await api('PATCH', `/api/rooms/${roomId1}`, { token: mod.token, body: { name: 'Hack' } }), 403, 'moderatör adı değiştiremez');
  // mikrofon modu: koltuk sayısı değişir, taşan koltuktakiler iner, oda sahibi 0. koltuğa geri dönebilir
  ok(await api('PATCH', `/api/rooms/${roomId1}`, { token: own.token, body: { seatCount: 12 } }));
  ok(await api('POST', `/api/rooms/${roomId1}/mic/take`, { token: mod.token, body: { seatIndex: 10 } }));
  ok(await api('POST', `/api/rooms/${roomId1}/mic/take`, { token: own.token, body: { seatIndex: 3 } }));
  ok(await api('POST', `/api/rooms/${roomId1}/mic/take`, { token: own.token, body: { seatIndex: 0 } }));
  ok(await api('PATCH', `/api/rooms/${roomId1}`, { token: own.token, body: { seatCount: 5 } }));
  const after = (await api('GET', `/api/rooms/${roomId1}/members`, { token: own.token })).body.members;
  assert.equal(after.find((x) => x.userId === mod.id).seatIndex, null, 'taşan koltuk boşalır');
  assert.equal(after.find((x) => x.userId === own.id).seatIndex, 0);
  status(await api('PATCH', `/api/rooms/${roomId1}`, { token: own.token, body: { seatCount: 7 } }), 400, 'desteklenmeyen koltuk sayısı');
  status(await api('PATCH', `/api/rooms/${roomId1}`, { token: mod.token, body: { seatCount: 8 } }), 403, 'moderatör modu değiştiremez');
  ok(await api('PATCH', `/api/rooms/${roomId1}`, { token: own.token, body: { seatCount: 9 } }));
  // kapat ve tek adımda yeniden aç
  ok(await api('POST', `/api/rooms/${roomId1}/close`, { token: own.token }));
  const mine = (await api('GET', '/api/rooms/mine', { token: own.token })).body.rooms.audio;
  assert.equal(mine.name, 'Yeni Ad'); assert.deepEqual(mine.tags, ['karaoke']); assert.equal(mine.seatCount, 9); assert.equal(mine.activeRoomId, null);
  const reopen = await api('POST', '/api/rooms', { token: own.token, body: { name: 'Yok Sayılır' } });
  status(reopen, 201);
  assert.equal(reopen.body.room.name, 'Yeni Ad'); assert.equal(reopen.body.room.seatCount, 9);
  // heartbeat: üye canlı tutulur, üye olmayan 403, kapalı oda 404
  ok(await api('POST', `/api/rooms/${reopen.body.room.id}/heartbeat`, { token: own.token }));
  status(await api('POST', `/api/rooms/${reopen.body.room.id}/heartbeat`, { token: mod.token }), 403, 'üye olmayan');
  // yönetici yeni oturumda rolünü geri alır
  const j = await api('POST', `/api/rooms/${reopen.body.room.id}/join`, { token: mod.token });
  assert.equal(j.body.me.role, 'moderator');
  // görüntülü oda ayrı kurulur
  const video = await api('POST', '/api/rooms', { token: own.token, body: { name: 'Kamera', roomType: 'video', seatCount: 4 } });
  status(video, 201);
  assert.equal(video.body.room.roomType, 'video');
  assert.equal(video.body.room.layout, 'grid', 'eski istek: çoklu (ızgara) düzen');
  // "Yayın başlat" (setup: true): kayıtlı bilgiler güncellenir; canlı yayında koltuk sayısı 4'e sabitlenir
  ok(await api('POST', `/api/rooms/${video.body.room.id}/close`, { token: own.token }));
  const live = await api('POST', '/api/rooms', { token: own.token, body: { setup: true, roomType: 'video', layout: 'live', name: 'Canlı Ben', tags: ['Sohbet'], seatCount: 12 } });
  status(live, 201);
  assert.equal(live.body.room.layout, 'live');
  assert.equal(live.body.room.seatCount, 4);
  assert.equal(live.body.room.name, 'Canlı Ben');
  assert.deepEqual(live.body.room.tags, ['sohbet']);
  status(await api('PATCH', `/api/rooms/${live.body.room.id}`, { token: own.token, body: { seatCount: 9 } }), 400, 'canlı yayında koltuk sabit');
  const listed = (await api('GET', '/api/rooms?type=video', { token: own.token })).body.rooms.find((x) => x.id === live.body.room.id);
  assert.equal(listed.layout, 'live');
  ok(await api('POST', `/api/rooms/${live.body.room.id}/close`, { token: own.token }));
  const grid = await api('POST', '/api/rooms', { token: own.token, body: { setup: true, roomType: 'video', layout: 'grid', name: 'Çoklu Ben', tags: ['eğlence'], seatCount: 6 } });
  status(grid, 201);
  assert.equal(grid.body.room.layout, 'grid');
  assert.equal(grid.body.room.seatCount, 6);
  assert.deepEqual(grid.body.room.tags, ['eğlence']);
  const vm = (await api('GET', '/api/rooms/mine', { token: own.token })).body.rooms.video;
  assert.equal(vm.layout, 'grid');
  assert.equal(vm.name, 'Çoklu Ben');
  assert.equal(vm.activeRoomId, grid.body.room.id);
  // sesli: kapak/duyuru/etiket/mikrofon modu ilk kurulumda kaydedilir; sonraki açılışlar setup olmadan aynı bilgilerle açar
  const an = await register('pa');
  const setupA = await api('POST', '/api/rooms', { token: an.token, body: { setup: true, roomType: 'audio', name: 'Duyurulu', tags: ['müzik'], seatCount: 15, announcement: 'Hoş geldiniz!' } });
  status(setupA, 201);
  assert.equal(setupA.body.room.announcement, 'Hoş geldiniz!');
  assert.equal(setupA.body.room.layout, 'grid');
  assert.equal(setupA.body.room.seatCount, 15);
  status(await api('POST', '/api/rooms', { token: an.token, body: { setup: true, roomType: 'audio', name: 'X', seatCount: 15 } }), 400, 'kısa ad');
  status(await api('POST', '/api/rooms', { token: an.token, body: { setup: true, roomType: 'audio', name: 'Yedi', seatCount: 7 } }), 400, 'desteklenmeyen düzen');
  ok(await api('POST', `/api/rooms/${setupA.body.room.id}/close`, { token: an.token }));
  const again = await api('POST', '/api/rooms', { token: an.token, body: { roomType: 'audio' } });
  status(again, 201);
  assert.equal(again.body.room.name, 'Duyurulu');
  assert.equal(again.body.room.announcement, 'Hoş geldiniz!');
  assert.deepEqual(again.body.room.tags, ['müzik']);
  // atılma yasağı kalıcı odaya bağlıdır: oda kapatılıp yeniden açılınca da sürer; kayıtlar da görünür
  const guest = await register('pg');
  ok(await api('POST', `/api/rooms/${again.body.room.id}/join`, { token: guest.token }));
  ok(await api('POST', `/api/rooms/${again.body.room.id}/members/${guest.id}/kick`, { token: an.token }));
  ok(await api('POST', `/api/rooms/${again.body.room.id}/close`, { token: an.token }));
  const third = await api('POST', '/api/rooms', { token: an.token, body: { roomType: 'audio' } });
  status(third, 201);
  assert.notEqual(third.body.room.id, again.body.room.id, 'yeni açılış yeni oda kimliği');
  status(await api('POST', `/api/rooms/${third.body.room.id}/join`, { token: guest.token }), 403, 'yasak yeni açılışta da sürer');
  const modv = (await api('GET', `/api/rooms/${third.body.room.id}/moderation`, { token: an.token })).body;
  assert.ok(modv.bans.some((x) => x.userId === guest.id) && modv.logs.some((x) => x.action === 'kick' && x.targetId === guest.id));
  ok(await api('DELETE', `/api/rooms/${third.body.room.id}/blocks/${guest.id}`, { token: an.token }));
  ok(await api('POST', `/api/rooms/${third.body.room.id}/join`, { token: guest.token }), 'yasak kalkınca yeni açılışa girer');
});

test('liderlik tablosu, cüzdan geçmişi ve hesap silme', { skip, timeout: 60000 }, async () => {
  const lb = await api('GET', '/api/leaderboards?type=senders&period=weekly', { token: U.b.token });
  ok(lb);
  assert.ok(lb.body.entries.some((e) => e.user.id === U.a.id), 'A en çok gönderenler arasında');
  const rc = await api('GET', '/api/leaderboards?type=receivers&period=all', { token: U.b.token });
  ok(rc);
  ok(await api('GET', '/api/leaderboards?type=families&period=daily', { token: U.b.token }));
  status(await api('GET', '/api/leaderboards?type=zzz', { token: U.b.token }), 400);
  const w = await api('GET', '/api/me/wallet', { token: U.a.token });
  ok(w);
  assert.ok(w.body.transactions.length > 5);
  status(await api('DELETE', '/api/me', { token: U.x.token, body: { password: 'yanlis' } }), 403);
  const y = await register('y');
  ok(await api('DELETE', '/api/me', { token: y.token, body: { password: 'sifre123' } }));
  status(await api('GET', '/api/me', { token: y.token }), 401, 'silinen hesabın tokeni geçersiz');
  status(await api('POST', '/api/auth/login', { body: { username: y.username, password: 'sifre123' } }), 401, 'eski kullanıcı adı artık yok');
});

test('tek oda kuralı: başka odaya giren önceki odadan çıkar, sahibi çıkan oda kapanır', { skip, timeout: 60000 }, async () => {
  const p = await register('one1'); const q = await register('one2'); const s = await register('one3');
  const ra = (await api('POST', '/api/rooms', { token: q.token, body: { name: 'Q Oda' } })).body.room.id;
  ok(await api('POST', `/api/rooms/${ra}/join`, { token: p.token, body: {} }));
  const own = await api('POST', '/api/rooms', { token: p.token, body: { name: 'P Oda' } });
  status(own, 201);
  const rb = own.body.room.id;
  let m = await sql(`SELECT room_id FROM room_members WHERE user_id = $1`, [p.id]);
  assert.deepEqual(m.rows.map((x) => x.room_id), [rb], 'kendi odasını açınca önceki odadan çıkar');
  const rc = (await api('POST', '/api/rooms', { token: s.token, body: { name: 'S Oda' } })).body.room.id;
  ok(await api('POST', `/api/rooms/${rc}/join`, { token: p.token, body: {} }));
  m = await sql(`SELECT room_id FROM room_members WHERE user_id = $1`, [p.id]);
  assert.deepEqual(m.rows.map((x) => x.room_id), [rc], 'başka odaya girince kendi odasından çıkar');
  status(await api('GET', `/api/rooms/${rb}`, { token: q.token }), 404, 'sahibi çıkan (yardımcısız) oda kapanır');
  status(await api('POST', `/api/rooms/${ra}/join`, { token: p.token, body: { rejoin: true } }), 409, 'kendiliğinden yeniden bağlanma geri çekmez');
  status(await api('POST', `/api/rooms/${ra}/heartbeat`, { token: p.token }), 409, 'eski odanın sinyali: başka odaya geçti');
  ok(await api('POST', `/api/rooms/${rc}/heartbeat`, { token: p.token }));
  await sql(`UPDATE room_members SET joined_at = NOW() - INTERVAL '5 minutes', last_seen_at = NOW() - INTERVAL '5 minutes' WHERE user_id = $1`, [p.id]);
  const st = await api('POST', '/api/rooms/leave-stale', { token: p.token });
  ok(st);
  assert.equal(st.body.left, 1, 'uygulama açılışında asılı kalan üyelik temizlenir');
  for (const [t, id] of [[q, ra], [s, rc]]) await api('POST', `/api/rooms/${id}/close`, { token: t.token });
});

test('oda sahibi çıkınca oda kapanır', { skip, timeout: 60000 }, async () => {
  ok(await api('POST', `/api/rooms/${roomId}/leave`, { token: U.a.token }));
  const r = await api('GET', `/api/rooms/${roomId}`, { token: U.b.token });
  status(r, 404, 'kapanan oda bulunamaz');
  const left = await sql(`SELECT COUNT(*)::int AS n FROM room_members WHERE room_id = $1`, [roomId]);
  assert.equal(left.rows[0].n, 0);
  const sess = await sql(`SELECT COUNT(*)::int AS n FROM broadcast_sessions WHERE ended_at IS NULL AND room_id = $1`, [roomId]);
  assert.equal(sess.rows[0].n, 0);
  const ms = await sql(`SELECT COUNT(*)::int AS n FROM room_music WHERE room_id = $1`, [roomId]);
  assert.equal(ms.rows[0].n, 0, 'oda kapanınca müzik durumu temizlenir');
});

test('kimlik: kullanıcı ID, oda numarası, elmas bozdurma 5/1', { skip, timeout: 60000 }, async () => {
  const me = await api('GET', '/api/me', { token: U.a.token });
  ok(me, 'me');
  assert.match(String(me.body.user?.publicId ?? me.body.publicId), /^\d{8}$/);
  const rm = await api('POST', '/api/rooms', { token: U.a.token, body: { name: 'Kimlik Oda', seatCount: 8 } });
  assert.match(String(rm.body.room.roomNumber), /^\d{7}$/);
  const ex = await register(`ex${Date.now() % 100000}`);
  await sql('UPDATE users SET diamonds = 23 WHERE id=$1', [ex.id]);
  status(await api('POST', '/api/me/diamonds/exchange', { token: ex.token, body: { diamonds: 7 } }), 400, '5 katı değil');
  status(await api('POST', '/api/me/diamonds/exchange', { token: ex.token, body: { diamonds: 25 } }), 409, 'yetersiz');
  const r = await api('POST', '/api/me/diamonds/exchange', { token: ex.token, body: { diamonds: 20 } });
  ok(r, 'bozdur');
  assert.equal(await diamonds(ex), 3n);
  assert.equal(r.body.exchangedCoins, '4');
  const c0 = await coins(ex);
  assert.ok(c0 >= 4n);
});

test('şanslı çanta ve günlük görev', { skip, timeout: 60000 }, async () => {
  const s = await register(`bs${Date.now() % 100000}`);
  const c1 = await register(`bc${Date.now() % 100000}`);
  const rm = await api('POST', '/api/rooms', { token: s.token, body: { name: 'Çanta Odası', seatCount: 8, roomType: 'audio' } });
  ok(rm, 'oda');
  const room = rm.body.room.id;
  ok(await api('POST', `/api/rooms/${room}/join`, { token: c1.token, body: {} }), 'katıl');
  await sql('UPDATE users SET coins = 100000 WHERE id=$1', [s.id]);
  // normal çanta: 3000 coin, 10 kişilik
  const bag = await api('POST', `/api/rooms/${room}/lucky-bags`, { token: s.token, body: { tier: 'n3' } });
  ok(bag, 'çanta');
  assert.equal(await coins(s), 97000n);
  ok(await api('POST', `/api/lucky-bags/${bag.body.bag.id}/claim`, { token: s.token }), 'gönderen de kendi çantasından alabilir');
  status(await api('POST', `/api/lucky-bags/${bag.body.bag.id}/claim`, { token: s.token }), 409, 'gönderen ikinci kez alamaz');
  const cl = await api('POST', `/api/lucky-bags/${bag.body.bag.id}/claim`, { token: c1.token });
  ok(cl, 'aç');
  assert.ok(BigInt(cl.body.amount) > 0n);
  status(await api('POST', `/api/lucky-bags/${bag.body.bag.id}/claim`, { token: c1.token }), 409, 'ikinci kez');
  // süre dolunca kalan iade edilir
  await sql(`UPDATE lucky_bags SET expires_at = NOW() - INTERVAL '1 second' WHERE id=$1`, [bag.body.bag.id]);
  for (let i = 0; i < 30 && (await coins(s)) + BigInt(cl.body.amount) !== 100000n; i += 1) await new Promise((r) => setTimeout(r, 1000)); // sunucu zamanlayıcısı (10 sn) iade eder
  assert.equal((await coins(s)) + BigInt(cl.body.amount), 100000n);
  // süper çanta: not yazmadan açılamaz
  await sql('UPDATE users SET coins = 100000 WHERE id=$1', [s.id]);
  const sb = await api('POST', `/api/rooms/${room}/lucky-bags`, { token: s.token, body: { tier: 's30', note: 'merhaba herkese' } });
  ok(sb, 'süper');
  status(await api('POST', `/api/lucky-bags/${sb.body.bag.id}/claim`, { token: c1.token }), 425, 'geri sayım bitmeden açılmaz');
  await sql(`UPDATE lucky_bags SET opens_at = NOW() - INTERVAL '1 second' WHERE id=$1`, [sb.body.bag.id]);
  status(await api('POST', `/api/lucky-bags/${sb.body.bag.id}/claim`, { token: c1.token }), 403, 'not yok');
  ok(await api('POST', `/api/rooms/${room}/messages`, { token: c1.token, body: { text: 'merhaba herkese' } }), 'not');
  ok(await api('POST', `/api/lucky-bags/${sb.body.bag.id}/claim`, { token: c1.token }), 'süper aç');
  // günlük görev: sohbet + odaya giriş ilerlemesi
  const d = await api('GET', '/api/me/daily', { token: c1.token });
  ok(d, 'görev');
  assert.ok(d.body.tasks.find((t) => t.key === 'join_room').done);
  assert.equal(d.body.tasks.length, 4);
  // günlük giriş: ilk gün 1. günün ödülü, aynı gün ikinci kez alınamaz; görev serisi artık Coin vermez
  const ci0 = await api('GET', '/api/checkin', { token: c1.token });
  ok(ci0, 'günlük giriş durumu');
  assert.equal(ci0.body.days.length, 7);
  assert.equal(ci0.body.signedToday, false);
  const before = await coins(c1);
  const ci = await api('POST', '/api/checkin', { token: c1.token });
  ok(ci, 'günlük giriş');
  assert.equal(ci.body.streak, 1);
  assert.equal((await coins(c1)) - before, BigInt(ci0.body.days[0].coins));
  assert.equal(ci.body.state.signedToday, true);
  status(await api('POST', '/api/checkin', { token: c1.token }), 409, 'aynı gün ikinci giriş');
  // kayıt ekranı: yeni hesap setupDone=false; kayıt bitince true, ülke kodu kaydedilir
  const meNew = await api('GET', '/api/me', { token: c1.token });
  assert.equal(meNew.body.user.setupDone, false);
  ok(await api('PATCH', '/api/me', { token: c1.token, body: { countryCode: 'TR', country: 'Türkiye', setupDone: true } }), 'kurulum');
  const meDone = await api('GET', '/api/me', { token: c1.token });
  assert.equal(meDone.body.user.setupDone, true);
  assert.equal(meDone.body.user.countryCode, 'TR');
  assert.equal(meDone.body.user.region, 'uz', 'Türkiye → Uzbekistan sekmesi');
  ok(await api('PATCH', '/api/me', { token: c1.token, body: { region: 'eu' } }), 'bölge değiştir');
  status(await api('PATCH', '/api/me', { token: c1.token, body: { region: 'tr' } }), 400, 'geçersiz bölge');
  ok(await api('GET', '/api/rooms?region=eu', { token: c1.token }), 'bölge listesi');
  // oda kartı: duyuru, katkı listesi, yönetici silme
  const up = await api('PATCH', `/api/rooms/${room}`, { token: s.token, body: { announcement: 'Hoş geldiniz' } });
  ok(up, 'duyuru');
  assert.equal(up.body.room.announcement, 'Hoş geldiniz');
  const ct = await api('GET', `/api/rooms/${room}/contributions?range=total`, { token: c1.token });
  ok(ct, 'katkı');
  assert.ok(Array.isArray(ct.body.contributions));
  status(await api('DELETE', `/api/rooms/${room}/staff/${c1.id}`, { token: c1.token }), 403, 'yalnız sahip yönetici siler');
  ok(await api('DELETE', `/api/rooms/${room}/staff/${c1.id}`, { token: s.token }), 'yönetici sil');
});

// ---------------------------------------------------------------- v2.36
test('cihaz oturumu: giriş, token yenileme (rotasyon), çalıntı tespiti, uzaktan çıkış, eski token yükseltme', { skip, timeout: 60000 }, async () => {
  const name = `e2e_${tag}_ss`;
  const reg = await api('POST', '/api/auth/register', { body: { username: name, password: 'sifre123', displayName: 'Oturum' } });
  ok(reg, 'kayıt (cihaz bilgisi yok → eski tip token)');
  assert.equal(reg.body.refreshToken, undefined);
  const uid = reg.body.user.id;
  const dev = (id) => ({ id, name: 'Test Telefon', platform: 'android', appVersion: '2.36.0' });
  const login = (id) => api('POST', '/api/auth/login', { body: { username: name, password: 'sifre123', device: dev(id) } });

  const l1 = await login('device_one_123');
  ok(l1, 'cihazlı giriş');
  assert.ok(l1.body.refreshToken && l1.body.expiresIn === 3600);
  ok(await api('GET', '/api/me', { token: l1.body.token }));
  const r1 = await api('POST', '/api/auth/refresh', { body: { refreshToken: l1.body.refreshToken } });
  ok(r1, 'yenileme');
  assert.notEqual(r1.body.refreshToken, l1.body.refreshToken, 'yenileme token\'ı her seferinde değişir');
  ok(await api('GET', '/api/me', { token: r1.body.token }));
  // Yanıtı ağda kaybolan istek: kabul süresi içinde eski token tekrar gelirse çalışır.
  const r2 = await api('POST', '/api/auth/refresh', { body: { refreshToken: l1.body.refreshToken } });
  ok(r2, 'ağ kopması toleransı');
  assert.equal(r2.body.refreshToken, r1.body.refreshToken, 'tekrar, kaybolan yanıttaki token\'ın aynısını verir (telefon hangisini alırsa alsın geçerli)');
  // Kabul süresi geçtikten sonra eski token = çalıntı → oturum kapanır.
  await sql(`UPDATE user_sessions SET rotated_at = NOW() - INTERVAL '20 minutes' WHERE user_id = $1`, [uid]);
  status(await api('POST', '/api/auth/refresh', { body: { refreshToken: l1.body.refreshToken } }), 401, 'eski token tekrar kullanıldı');
  status(await api('POST', '/api/auth/refresh', { body: { refreshToken: r2.body.refreshToken } }), 401, 'oturum kapandı');
  status(await api('GET', '/api/me', { token: r2.body.token }), 401, 'kapalı oturumun erişim token\'ı da geçersiz');
  status(await api('POST', '/api/auth/refresh', { body: { refreshToken: 'rt_bozuk' } }), 401, 'bozuk token');

  // Oturum listesi ve uzaktan çıkış
  const a = await login('device_aaa_111');
  const b = await login('device_bbb_222');
  const list = await api('GET', '/api/me/sessions', { token: a.body.token });
  ok(list);
  assert.equal(list.body.sessions.length, 2);
  assert.equal(list.body.sessions.filter((s) => s.current).length, 1);
  const other = list.body.sessions.find((s) => !s.current);
  status(await api('DELETE', `/api/me/sessions/${other.id}`, { token: U.a.token }), 404, 'başkasının oturumu kapatılamaz');
  ok(await api('DELETE', `/api/me/sessions/${other.id}`, { token: a.body.token }), 'uzaktan çıkış');
  status(await api('GET', '/api/me', { token: b.body.token }), 401, 'çıkış yapılan cihaz');
  status(await api('POST', '/api/auth/refresh', { body: { refreshToken: b.body.refreshToken } }), 401);
  // Aynı cihazdan yeniden giriş eski oturumun yerini alır.
  const a2 = await login('device_aaa_111');
  status(await api('GET', '/api/me', { token: a.body.token }), 401, 'aynı cihazın eski oturumu');
  // Diğer tüm cihazlardan çıkış: bu cihaz yeni token alır.
  const c = await login('device_ccc_333');
  const ro = await api('POST', '/api/me/sessions/revoke-others', { token: a2.body.token });
  ok(ro, 'diğerlerinden çıkış');
  assert.ok(ro.body.token);
  status(await api('GET', '/api/me', { token: c.body.token }), 401);
  status(await api('GET', '/api/me', { token: reg.body.token }), 401, 'eski tip 30 günlük token da geçersiz');
  ok(await api('GET', '/api/me', { token: ro.body.token }), 'bu cihazın yeni token\'ı');
  ok(await api('POST', '/api/auth/refresh', { body: { refreshToken: a2.body.refreshToken } }), 'bu cihazın yenileme token\'ı sürüyor');

  // Eski tip token → cihaz oturumuna geçiş, çıkış
  const legacy = await api('POST', '/api/auth/login', { body: { username: name, password: 'sifre123' } });
  ok(legacy);
  const up = await api('POST', '/api/auth/session', { token: legacy.body.token, body: { device: dev('device_ddd_444') } });
  ok(up, 'yükseltme');
  ok(await api('GET', '/api/me', { token: up.body.token }));
  status(await api('POST', '/api/auth/session', { token: up.body.token, body: {} }), 409, 'zaten oturum var');
  ok(await api('POST', '/api/auth/logout', { body: { refreshToken: up.body.refreshToken } }), 'çıkış');
  status(await api('GET', '/api/me', { token: up.body.token }), 401, 'çıkıştan sonra');
});

test('otomatik moderasyon: link/telefon engeli, tekrarında süreli kısıt, yönetici kaldırır', { skip, timeout: 60000 }, async () => {
  const m = await register('mod1');
  const own = await register('mod2');
  const created = await api('POST', '/api/rooms', { token: own.token, body: { name: 'Moderasyon Odası' } });
  status(created, 201);
  const room = created.body.room.id;
  ok(await api('POST', `/api/rooms/${room}/join`, { token: m.token, body: {} }));
  const say = (text) => api('POST', `/api/rooms/${room}/messages`, { token: m.token, body: { text } });
  ok(await say('merhaba arkadaşlar'), 'normal mesaj');
  ok(await say('saat 10.30 da buluşalım, tamam.biz de geliyoruz'), 'link olmayan noktalı cümle');
  status(await say('www.site.com gelin'), 422, 'link');
  status(await say('numaram 0532 123 45 67'), 422, 'telefon');
  const third = await say('insta: @hesabim123');
  status(third, 422, 'yönlendirme');
  assert.match(third.body.message, /dakika/, 'üçüncü ihlalde süreli kısıt');
  status(await say('merhaba'), 403, 'kısıt sürerken temiz mesaj da gitmez');
  const me = await api('GET', '/api/me', { token: m.token });
  assert.ok(me.body.user.chatRestrictedUntil, 'kısıt profilde görünür');
  const strikes = await api('GET', '/api/admin/moderation/strikes', { token: U.d.token });
  ok(strikes);
  assert.ok(strikes.body.strikes.filter((s) => s.user.id === m.id).length >= 4, 'ihlaller + otomatik kısıt kaydı');
  status(await api('POST', `/api/admin/users/${m.id}/chat-restriction`, { token: U.a.token, body: { minutes: 0 } }), 403, 'normal kullanıcı');
  ok(await api('POST', `/api/admin/users/${m.id}/chat-restriction`, { token: U.d.token, body: { minutes: 0 } }), 'yönetici kaldırır');
  ok(await say('tekrar merhaba'), 'kısıt kalkınca');
  status(await api('PATCH', '/api/me', { token: m.token, body: { bio: 'beni ekleyin instagram.com/hesabim' } }), 422, 'biyografide link');
  status(await api('PATCH', '/api/me', { token: m.token, body: { avatarUrl: 'https://x.test/a.png' } }), 400, 'dış adresli fotoğraf');
});

test('çevrimiçi durumu: soket bağlıyken çevrimiçi, gizleyince görünmez', { skip, timeout: 60000 }, async () => {
  const { WebSocket } = await import('ws');
  const p1 = await register('pr1');
  const p2 = await register('pr2');
  // header: true → yeni uygulamalar gibi token'ı Authorization başlığında yollar (adres satırında görünmez);
  // header: false → eski uygulamalar gibi ?token= ile. İkisi de kabul edilir.
  const open = (token, header = false) => new Promise((resolve, reject) => {
    const ws = header
      ? new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { Authorization: `Bearer ${token}` } })
      : new WebSocket(`ws://127.0.0.1:${PORT}/ws?token=${encodeURIComponent(token)}`);
    const t = setTimeout(() => reject(new Error('soket bağlanmadı')), 10000);
    ws.on('message', (raw) => { if (JSON.parse(String(raw)).type === 'connected') { clearTimeout(t); resolve(ws); } });
    ws.on('error', reject);
  });
  // Token'sız bağlantı kabul edilmez (1008).
  await new Promise((resolve, reject) => {
    const bad = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
    const t = setTimeout(() => reject(new Error('token\'sız soket kapatılmadı')), 10000);
    bad.on('close', (code) => { clearTimeout(t); try { assert.equal(code, 1008); resolve(); } catch (e) { reject(e); } });
    bad.on('error', () => {});
  });
  const next = (ws, type) => new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${type} gelmedi`)), 10000);
    const on = (raw) => { const m = JSON.parse(String(raw)); if (m.type === type) { clearTimeout(t); ws.off('message', on); resolve(m); } };
    ws.on('message', on);
  });
  const w1 = await open(p1.token, true);
  const w2 = await open(p2.token);
  const prof = await api('GET', `/api/users/${p1.id}`, { token: p2.token });
  ok(prof);
  assert.equal(prof.body.profile.presence?.online, true, 'profilde çevrimiçi');
  const snap = next(w2, 'presence_state');
  w2.send(JSON.stringify({ type: 'presence_watch', userIds: [p1.id] }));
  const st = await snap;
  assert.ok(st.users.some((u) => u.userId === p1.id && u.online === true), 'izleme anlık görüntüsü');
  const hidden = next(w2, 'presence');
  // Çevrimiçi saati gizleme WIP 4 ayrıcalığı.
  assert.equal((await api('PATCH', '/api/me', { token: p1.token, body: { showPresence: false } })).status, 403, 'çevrimiçi gizleme WIP 4 ister');
  await giveWip(p1, 4);
  ok(await api('PATCH', '/api/me', { token: p1.token, body: { showPresence: false } }));
  const ev = await hidden;
  assert.equal(ev.userId, p1.id);
  assert.equal(ev.online, false, 'gizleyince izleyen çevrimdışı görür');
  assert.equal((await api('GET', `/api/users/${p1.id}`, { token: p2.token })).body.profile.presence, null);
  w1.close(); w2.close();
});

test('yönetim paneli: canlı durum, hata kayıtları, işlem kaydı, zorunlu güncelleme', { skip, timeout: 60000 }, async () => {
  const dash = await api('GET', '/api/admin/dashboard', { token: U.d.token });
  ok(dash, 'panel');
  assert.equal(dash.body.db.ok, true);
  assert.ok(dash.body.today.newUsers >= 1);
  assert.ok(typeof dash.body.realtime.sockets === 'number');
  status(await api('GET', '/api/admin/dashboard', { token: U.a.token }), 403, 'normal kullanıcı');
  ok(await api('POST', '/api/client-errors', {
    token: U.a.token,
    body: { appVersion: '2.36.0', device: 'Test', errors: [{ source: 'test', message: 'Örnek hata', stack: '#0 main', at: new Date().toISOString() }] },
  }), 'hata kaydı gönder');
  const errs = await api('GET', '/api/admin/client-errors', { token: U.d.token });
  ok(errs);
  assert.ok(errs.body.errors.some((e) => e.message === 'Örnek hata' && e.user?.id === U.a.id));
  // Olağan kapanış kaydedilmez; bağlantı ölçümü ayrı listede durur ve hata sayılarına katılmaz.
  const count = errs.body.byVersion.find((v) => v.version === '2.36.0');
  assert.equal(count.erroredUsers, 1);
  const routine = await api('POST', '/api/client-errors', {
    token: U.b.token,
    body: { appVersion: '2.36.0', device: 'Test', errors: [
      { source: 'Uygulama kapandı', message: 'Diğer · 24.12 14:22\nSwipeUpClean · ön planda=false · pss=325MB' },
      { source: 'Bağlantı · medya kalitesi', message: 'süre 320s · e2e ölçümü' },
    ] },
  });
  ok(routine);
  assert.equal(routine.body.saved, 1);
  const errs2 = (await api('GET', '/api/admin/client-errors', { token: U.d.token })).body;
  assert.ok(errs2.links.some((e) => e.message === 'süre 320s · e2e ölçümü'));
  assert.ok(!errs2.errors.some((e) => e.source.startsWith('Bağlantı ·') || e.message.includes('SwipeUpClean')));
  assert.deepEqual(errs2.byVersion.find((v) => v.version === '2.36.0'), count, 'çöken ve hata gönderen sayısı değişmez');
  const acts = await api('GET', '/api/admin/actions?scope=staff', { token: U.d.token });
  ok(acts);
  assert.ok(acts.body.actions.some((x) => x.action === 'chat_restriction'), 'işlem kaydında sohbet kısıtı');
  // Zorunlu güncelleme
  const hdr = { 'X-App-Version': '2.36.0' };
  status(await api('PUT', '/api/admin/app-config', { token: U.d.token, headers: hdr, body: { minAppVersion: '9.0.0' } }), 400, 'kendi sürümünden yüksek olamaz');
  status(await api('PUT', '/api/admin/app-config', { token: U.d.token, headers: hdr, body: { bilinmeyen: 1 } }), 400);
  ok(await api('PUT', '/api/admin/app-config', { token: U.d.token, headers: hdr, body: { minAppVersion: '2.36.0', updateUrl: 'https://example.com/app.apk' } }));
  const old = await api('GET', '/api/me', { token: U.a.token });
  status(old, 426, 'sürüm göndermeyen eski uygulama');
  assert.equal(old.body.code, 'update_required');
  ok(await api('GET', '/api/me', { token: U.a.token, headers: hdr }), 'güncel sürüm');
  const cfg = await api('GET', '/api/app/config');
  ok(cfg, 'sürüm bilgisi herkese açık');
  assert.equal(cfg.body.minAppVersion, '2.36.0');
  ok(await api('PUT', '/api/admin/app-config', { token: U.d.token, headers: hdr, body: { minAppVersion: '0.0.0' } }), 'kapat');
  ok(await api('GET', '/api/me', { token: U.a.token }), 'kapatınca eski sürümler de girer');

  // v2.100.0: doğrulama ayarları — varsayılan kapalı; SMTP şifresi panelde maskeli; telefonla kayıtta SMS zorunluluğu.
  assert.equal(cfg.body.phoneVerify, null, 'Firebase ayarlanmadan telefon doğrulaması kapalı');
  assert.equal(cfg.body.emailVerify, false);
  status(await api('POST', '/api/verify/email/send', { token: U.a.token, body: { email: 'a@ornek.com' } }), 503, 'SMTP yokken e-posta kodu gönderilmez');
  status(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: { firebaseAppId: 'yanlis' } }), 400);
  ok(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: {
    firebaseProjectId: 'trlive-e2e', firebaseApiKey: 'AIzaSyA1234567890abcdefghijklmnopqrstu', firebaseAppId: '1:123456789:android:abcdef123456',
    smtpHost: 'smtp.ornek.com', smtpPort: 465, smtpUser: 'u@ornek.com', smtpPass: 'gizli-sifre', smtpFrom: 'TR Live <no-reply@ornek.com>',
  } }));
  const panel = await api('GET', '/api/admin/app-config', { token: U.d.token });
  ok(panel);
  assert.notEqual(panel.body.config.smtpPass, 'gizli-sifre', 'SMTP şifresi panele açık gönderilmez');
  ok(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: { smtpPass: panel.body.config.smtpPass, smtpPort: 587 } }), 'maskeli şifre geri gelince değişmez');
  const cfg2 = await api('GET', '/api/app/config');
  assert.equal(cfg2.body.phoneVerify?.projectId, 'trlive-e2e');
  assert.equal(cfg2.body.emailVerify, true);
  assert.equal(cfg2.body.smtpPass, undefined, 'SMTP bilgisi herkese açık ayarlarda yok');
  const noSms = await api('POST', '/api/auth/register-phone', { body: { phone: '05559998877', password: 'secret123', displayName: 'Kodsuz' } });
  status(noSms, 428, 'Firebase açıkken SMS doğrulaması zorunlu');
  status(await api('POST', '/api/auth/register-phone', { body: { phone: '05559998877', password: 'secret123', displayName: 'Sahte', idToken: 'x'.repeat(200) } }), 401, 'sahte doğrulama');
  status(await api('POST', '/api/verify/reset/phone', { body: { password: 'yenisifre1', idToken: 'x'.repeat(200) } }), 401);
  const rs = await api('POST', '/api/verify/reset/email/send', { body: { email: 'kimse@ornek.com' } });
  ok(rs, 'kayıtlı olmayan adres de aynı yanıtı alır');
  ok(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: { firebaseProjectId: '', smtpHost: '' } }), 'doğrulamayı kapat');
  ok(await api('POST', '/api/auth/register-phone', { body: { phone: '05559998877', password: 'secret123', displayName: 'Kodsuz' } }), 'kapalıyken eskisi gibi');
});

// ---------------------------------------------------------------- v2.37
test('para işlemi tekrar koruması, hediye combo, coin geçmişi süzme', { skip, timeout: 60000 }, async () => {
  const s = await register('idem1');
  const r = await register('idem2');
  await sql('UPDATE users SET coins = 1000 WHERE id = $1', [s.id]);
  const created = await api('POST', '/api/rooms', { token: s.token, body: { name: 'Combo Odası' } });
  status(created, 201);
  const room = created.body.room.id;
  ok(await api('POST', `/api/rooms/${room}/join`, { token: r.token, body: {} }));
  const body = { giftId: rose.id, quantity: 1, distribution: 'single', recipientId: r.id };
  const send = (key, b = body) => api('POST', `/api/rooms/${room}/gifts/send`, { token: s.token, body: b, headers: key ? { 'Idempotency-Key': key } : {} });

  const k1 = `e2eIdem_${tag}_0001`;
  const first = await send(k1);
  ok(first, 'ilk gönderim');
  assert.equal(first.body.combo, 1);
  const again = await send(k1);
  ok(again, 'aynı anahtarla tekrar');
  assert.equal(again.body.balance, first.body.balance, 'ilk yanıt aynen döner');
  assert.equal(await coins(s), 990n, 'bir kez ödendi');
  status(await api('POST', '/api/me/diamonds/exchange', { token: s.token, body: { diamonds: '5' }, headers: { 'Idempotency-Key': k1 } }), 422, 'anahtar başka işlemde');
  status(await send('kisa'), 400, 'geçersiz anahtar');

  // Hatalı istek anahtarı tüketmez; düzeltilip aynı anahtarla gönderilebilir.
  const k2 = `e2eIdem_${tag}_0002`;
  status(await send(k2, { ...body, quantity: 0 }), 400);
  const second = await send(k2);
  ok(second, 'hata sonrası aynı anahtar');
  assert.equal(second.body.combo, 2, 'birkaç saniye içinde tekrar: combo 2');
  const third = await send(null);
  ok(third, 'anahtarsız (eski uygulama)');
  assert.equal(third.body.combo, 3);
  assert.equal(await coins(s), 970n);

  // Coin geçmişi: türe göre süzme ve geriye doğru sayfalama
  const p1 = await api('GET', '/api/me/wallet?group=gift&limit=2', { token: s.token });
  ok(p1);
  assert.equal(p1.body.transactions.length, 2);
  assert.ok(p1.body.transactions.every((t) => t.type === 'gift_sent'));
  assert.ok(p1.body.nextBefore, 'devamı var');
  const p2 = await api('GET', `/api/me/wallet?group=gift&limit=2&before=${encodeURIComponent(p1.body.nextBefore)}`, { token: s.token });
  ok(p2);
  assert.equal(p2.body.transactions.length, 1);
  assert.equal(p2.body.nextBefore, null);
  status(await api('GET', '/api/me/wallet?group=yok', { token: s.token }), 400);
  assert.equal((await api('GET', '/api/me/wallet?group=exchange', { token: s.token })).body.transactions.length, 0);
});

// ---------------------------------------------------------------- v2.38
test('WIP 10 + SWIP: kademeler, Vip hediye kilidi, hayalet mod', { skip, timeout: 60000 }, async () => {
  const owner = await register('swipO');
  const ghost = await register('swipG');
  const plain = await register('swipP');
  const tiers = (await api('GET', '/api/wip/tiers', { token: plain.token })).body.tiers;
  assert.equal(tiers.at(-1).level, 11);
  assert.equal(tiers.at(-1).features.ghostMode, true, 'yalnızca SWIP hayalet');
  assert.ok(tiers.filter((x) => x.level <= 10).every((x) => x.features.ghostMode !== true));

  const created = await api('POST', '/api/rooms', { token: owner.token, body: { name: 'Hayalet Odası' } });
  status(created, 201);
  const room = created.body.room.id;
  await sql('UPDATE users SET coins = 100000 WHERE id = ANY($1::uuid[])', [[owner.id, ghost.id, plain.id]]);
  ok(await api('POST', `/api/rooms/${room}/join`, { token: plain.token, body: {} }));

  // Vip sekmesi: WIP 3 ve üzeri
  const crown = (await api('GET', '/api/gifts', { token: plain.token })).body.gifts.find((g) => g.category === 'vip');
  if (crown) {
    const vipBody = { giftId: crown.id, quantity: 1, distribution: 'single', recipientId: owner.id };
    status(await api('POST', `/api/rooms/${room}/gifts/send`, { token: plain.token, body: vipBody }), 403, 'WIP yok → Vip hediye yok');
    await giveWip(plain, 3);
    ok(await api('POST', `/api/rooms/${room}/gifts/send`, { token: plain.token, body: vipBody }), 'WIP 3 Vip hediye');
  }

  // Hayalet mod yalnızca SWIP
  status(await api('PATCH', '/api/me', { token: ghost.token, body: { ghostMode: true } }), 403, 'SWIP değil');
  await giveWip(ghost, 10);
  status(await api('PATCH', '/api/me', { token: ghost.token, body: { ghostMode: true } }), 403, 'WIP 10 da hayalet olamaz');
  await giveWip(ghost, 11);
  ok(await api('PATCH', '/api/me', { token: ghost.token, body: { ghostMode: true } }), 'SWIP hayalet açar');
  assert.equal((await api('GET', '/api/me', { token: ghost.token })).body.user.ghostMode, true);

  ok(await api('POST', `/api/rooms/${room}/join`, { token: ghost.token, body: {} }));
  const members = (u) => api('GET', `/api/rooms/${room}/members`, { token: u.token }).then((r) => r.body.members);
  const seen = (u) => members(u).then((ms) => ms.map((m) => m.userId));
  assert.ok(!(await seen(plain)).includes(ghost.id), 'hayalet sıradan dinleyicinin listesinde görünmez');
  // Oda sahibi/moderatör güvenlik için görür, "ghost" işaretiyle (v2.183)
  assert.equal((await members(owner)).find((m) => m.userId === ghost.id)?.ghost, true, 'sahip hayaleti işaretli görür');
  assert.ok((await seen(ghost)).includes(ghost.id), 'kendisi görür');
  const listed = (await api('GET', '/api/rooms', { token: owner.token })).body.rooms?.find((r) => r.id === room);
  if (listed) assert.equal(listed.memberCount, 2, 'hayalet sayılmaz');
  // Toplu hediyede hayalet dinleyici alıcı olmaz
  const bulk = await api('POST', `/api/rooms/${room}/gifts/send`, { token: owner.token, body: { giftId: rose.id, quantity: 1, distribution: 'all_room' } });
  ok(bulk, 'all_room');
  assert.ok(!bulk.body.transactions.some((t) => t.receiverId === ghost.id));
  // Mikrofona çıkınca görünür
  ok(await api('POST', `/api/rooms/${room}/mic/take`, { token: ghost.token, body: {} }));
  assert.ok((await seen(plain)).includes(ghost.id), 'mikrofondaki hayalet herkese görünür');
  // Üyelik bitince hayalet mod kendiliğinden etkisiz
  ok(await api('POST', `/api/rooms/${room}/mic/leave`, { token: ghost.token, body: {} }));
  await sql('UPDATE user_wip SET expires_at = NOW() - INTERVAL \'1 second\' WHERE user_id = $1', [ghost.id]);
  assert.ok((await seen(plain)).includes(ghost.id), 'SWIP bitince herkese görünür');
});

test('şanslı hediye: alıcı payı, kazanç, ayar sınırları', { skip, timeout: 60000 }, async () => {
  const s = await register('luckS');
  const r = await register('luckR');
  const created = await api('POST', '/api/rooms', { token: s.token, body: { name: 'Çan Odası' } });
  status(created, 201);
  const room = created.body.room.id;
  ok(await api('POST', `/api/rooms/${room}/join`, { token: r.token, body: {} }));
  await sql('UPDATE users SET coins = 100000, diamonds = 0 WHERE id = ANY($1::uuid[])', [[s.id, r.id]]);
  const bell = (await api('GET', '/api/gifts', { token: s.token })).body.gifts.find((g) => g.category === 'lucky' && g.name === 'Şanslı Çan');
  assert.ok(bell, 'tohum şanslı hediye');
  const price = BigInt(bell.coinPrice);
  const send = (quantity) => api('POST', `/api/rooms/${room}/gifts/send`, { token: s.token, body: { giftId: bell.id, quantity, distribution: 'single', recipientId: r.id } });

  // Ayar sınırı: RTP + alıcı payı ≤ %95
  status(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: { luckyRtpBps: 9000 } }), 400, 'toplam %100');
  // RTP 0 → kazanç yok; matematik kesin
  ok(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: { luckyRtpBps: 0, luckyReceiverBps: 1000 } }));
  const a = await send(10);
  ok(a, 'şanslı gönderim');
  assert.equal(a.body.lucky.win, '0');
  assert.equal(await coins(s), 100000n - price * 10n);
  const rd = (await sql('SELECT diamonds FROM users WHERE id=$1', [r.id])).rows[0].diamonds;
  assert.equal(BigInt(rd), (price * 10n * 1000n) / 10000n, 'alıcıya %10 Elmas');
  const gt = (await sql('SELECT coin_amount, diamond_amount FROM gift_transactions WHERE id = $1', [a.body.transactions[0].id])).rows[0];
  assert.equal(BigInt(gt.coin_amount), price * 10n);
  assert.equal(BigInt(gt.diamond_amount), (price * 10n) / 10n);
  // Yoho / Bigo kuralı: şanslı hediye puan ve seviyede de değeri (alıcı payı) kadar sayılır.
  const st = (await sql('SELECT total_sent_coins FROM users WHERE id=$1', [s.id])).rows[0].total_sent_coins;
  assert.equal(BigInt(st), (price * 10n * 1000n) / 10000n, 'servet seviyesi alıcı payıyla');
  const seat = (await sql('SELECT total_coins FROM room_gift_totals WHERE room_id=$1 AND user_id=$2', [room, r.id])).rows[0];
  assert.equal(BigInt(seat.total_coins), (price * 10n * 1000n) / 10000n, 'koltuk puanı alıcı payıyla');

  // Yüksek RTP'de çok adet → kazanç bakiyeye eklenir ve geçmişte görünür
  ok(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: { luckyRtpBps: 9000, luckyReceiverBps: 500 } }));
  const before = await coins(s);
  const b = await send(2000);
  ok(b);
  const win = BigInt(b.body.lucky.win);
  assert.ok(win > 0n, '2000 çekilişte kazanç çıkmalı');
  assert.equal(b.body.lucky.units, 2000);
  assert.ok(b.body.lucky.wins > 300, 'küçük kazançlar sık çıkar');
  // Havuz: giren = ödenen + kalan; kullanıcıya büyük ödül havuzu durumu döner.
  const pool = (await sql('SELECT base_balance, jackpot_balance, total_in, total_out, seeded FROM lucky_pools WHERE gift_id = $1', [bell.id])).rows[0];
  assert.ok(pool, 'havuz satırı');
  assert.equal(BigInt(pool.total_in) + BigInt(pool.seeded), BigInt(pool.total_out) + BigInt(pool.base_balance) + BigInt(pool.jackpot_balance));
  assert.ok(BigInt(pool.total_out) <= BigInt(pool.total_in), 'havuzdan girenden fazla ödenmez');
  assert.equal(b.body.lucky.pool.giftId, bell.id);
  const listed = (await api('GET', '/api/gifts', { token: s.token })).body.lucky;
  assert.ok(listed.pools.some((x) => x.giftId === bell.id && x.jackpot === b.body.lucky.pool.jackpot));
  // Yönetim havuza ekleyebilir; yalnızca süper yönetici.
  status(await api('POST', `/api/admin/lucky-pools/${bell.id}/seed`, { token: s.token, body: { pool: 'jackpot', coins: 1000 } }), 403);
  ok(await api('POST', `/api/admin/lucky-pools/${bell.id}/seed`, { token: U.d.token, body: { pool: 'jackpot', coins: 1000 } }));
  const pools = await api('GET', '/api/admin/lucky-pools', { token: U.d.token });
  ok(pools);
  const mine = pools.body.pools.find((x) => x.giftId === bell.id);
  assert.equal(mine.seeded, '1000');
  assert.equal(await coins(s), before - price * 2000n + win);
  assert.equal(BigInt(b.body.balance), before - price * 2000n + win);
  const hist = await api('GET', '/api/me/wallet?group=gift&limit=5', { token: s.token });
  assert.ok(hist.body.transactions.some((t) => t.type === 'lucky_gift_win' && BigInt(t.coinAmount) === win));

  // Kapatılınca gönderilemez
  ok(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: { luckyEnabled: false } }));
  status(await send(1), 403, 'kapalı');
  ok(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: { luckyEnabled: true, luckyRtpBps: 6000, luckyReceiverBps: 1000 } }));
});

test('sohbet temizleme: eski mesajlar geri gelmez, yeniler görünür', { skip, timeout: 30000 }, async () => {
  const o = await register('clrO');
  const v = await register('clrV');
  const created = await api('POST', '/api/rooms', { token: o.token, body: { name: 'Temizlik' } });
  status(created, 201);
  const room = created.body.room.id;
  ok(await api('POST', `/api/rooms/${room}/join`, { token: v.token, body: {} }));
  for (const t of ['bir', 'iki', 'üç']) status(await api('POST', `/api/rooms/${room}/messages`, { token: v.token, body: { text: t } }), 201);
  status(await api('DELETE', `/api/rooms/${room}/messages`, { token: v.token }), 403, 'yetkisiz temizleyemez');
  const c = await api('DELETE', `/api/rooms/${room}/messages`, { token: o.token });
  ok(c);
  assert.ok(c.body.clearedAt);
  for (const who of [o, v]) assert.equal((await api('GET', `/api/rooms/${room}/messages`, { token: who.token })).body.messages.length, 0);
  status(await api('POST', `/api/rooms/${room}/messages`, { token: v.token, body: { text: 'yeni' } }), 201);
  const after = (await api('GET', `/api/rooms/${room}/messages`, { token: o.token })).body.messages;
  assert.equal(after.length, 1);
});

test('ADMIN_USERNAMES: listedeki kullanıcı kayıtta yönetici olur, diğerleri olmaz', { skip, timeout: 30000 }, async () => {
  const boss = await api('POST', '/api/auth/register', { body: { username: `e2e_${tag}_boss`, password: 'sifre123' } });
  status(boss, 201);
  assert.equal(boss.body.user.systemRole, 'admin');
  status(await api('GET', '/api/admin/app-config', { token: boss.body.token }), 403, '2FA olmadan kapalı');
  const bossU = await elevate({ id: boss.body.user.id, username: `e2e_${tag}_boss` });
  ok(await api('GET', '/api/admin/app-config', { token: bossU.token }), 'yönetici paneli 2FA ile açılır');
  const other = await register('notboss');
  status(await api('GET', '/api/admin/app-config', { token: other.token }), 403);
});

test('oda listesi: kart avatarları (gizli/hayalet hariç) ve "Yeni yayıncı" süzgeci', { skip, timeout: 30000 }, async () => {
  const o = await register('cardO');
  const v = await register('cardV');
  const created = await api('POST', '/api/rooms', { token: o.token, body: { name: 'Kart Odası' } });
  status(created, 201);
  const room = created.body.room.id;
  await sql(`UPDATE users SET avatar_url = '/media/00000000-0000-4000-8000-000000000001.png' WHERE id = ANY($1::uuid[])`, [[o.id, v.id]]);
  ok(await api('POST', `/api/rooms/${room}/join`, { token: v.token, body: {} }));
  const find = async (q = '') => (await api('GET', `/api/rooms?type=audio${q}`, { token: o.token })).body.rooms.find((r) => r.id === room);
  let r = await find();
  assert.ok(r, 'oda listede');
  assert.equal(r.avatars.length, 2, 'sahip + dinleyici');
  // Doğrudan veritabanında yapılan değişiklik listeye en geç 2 sn'de yansır (uygulamadan yapılan hemen: test/load_pg.test.js Y3).
  await sql('UPDATE users SET is_hidden = TRUE WHERE id = $1', [v.id]);
  await sleep(2100);
  r = await find();
  assert.equal(r.avatars.length, 1, 'gizli kullanıcının avatarı kartta yok');
  await sql('UPDATE users SET is_hidden = FALSE WHERE id = $1', [v.id]);
  assert.ok(await find('&fresh=1'), 'yeni hesabın odası "Yeni yayıncı"da');
  await sql(`UPDATE users SET created_at = NOW() - INTERVAL '90 days' WHERE id = $1`, [o.id]);
  await sleep(2100);
  assert.equal(await find('&fresh=1'), undefined, 'eski hesap "Yeni yayıncı"da değil');
  assert.ok(await find(), 'normal listede duruyor');
});

test('CP: mesaj/hediye puanı, kademe, ilişki isteği, tek CP, bitirme', { skip, timeout: 60000 }, async () => {
  const p = await register('cpP'); const q = await register('cpQ'); const r = await register('cpR');
  ok(await api('POST', `/api/friends/request/${q.id}`, { token: p.token }));
  ok(await api('POST', `/api/friends/accept/${p.id}`, { token: q.token }));
  status(await api('POST', `/api/messages/with/${q.id}`, { token: p.token, body: { text: 'merhaba' } }), 201);
  status(await api('POST', `/api/messages/with/${p.id}`, { token: q.token, body: { text: 'selam' } }), 201);
  await sleep(300); // mesaj puanı yanıttan sonra yazılır
  let st = (await api('GET', `/api/cp/with/${q.id}`, { token: p.token })).body;
  assert.equal(st.exp, '20', 'iki mesaj = 20 exp');
  assert.equal(st.level, 0);
  await sql(`UPDATE users SET coins = 0 WHERE id = $1`, [p.id]);
  status(await api('POST', `/api/cp/with/${q.id}/request`, { token: p.token, body: { kind: 'cp' } }), 400, 'Coin yoksa davet gönderilemez');
  await sql(`UPDATE users SET coins = 10000 WHERE id = ANY($1::uuid[])`, [[p.id, q.id, r.id]]);
  // Davet Coin alır; reddedilince iade edilir.
  ok(await api('POST', `/api/cp/with/${q.id}/request`, { token: p.token, body: { kind: 'kanka' } }));
  assert.equal((await sql(`SELECT coins FROM users WHERE id = $1`, [p.id])).rows[0].coins, '9000', 'kanka daveti 1000 Coin');
  ok(await api('POST', `/api/cp/with/${p.id}/decline`, { token: q.token }));
  assert.equal((await sql(`SELECT coins FROM users WHERE id = $1`, [p.id])).rows[0].coins, '10000', 'reddedilince iade');
  // Günlük sınır: 10 mesajdan sonrası puan getirmez
  await sql(`UPDATE cp_pairs SET msg_count = 10 WHERE user_a = LEAST($1::uuid, $2::uuid) AND user_b = GREATEST($1::uuid, $2::uuid)`, [p.id, q.id]);
  status(await api('POST', `/api/messages/with/${q.id}`, { token: p.token, body: { text: 'bir daha' } }), 201);
  await sleep(300);
  assert.equal((await api('GET', `/api/cp/with/${q.id}`, { token: p.token })).body.exp, '20', 'günlük 10 mesaj sınırı');
  await sql(`UPDATE cp_pairs SET exp = 1500000 WHERE user_a = LEAST($1::uuid, $2::uuid) AND user_b = GREATEST($1::uuid, $2::uuid)`, [p.id, q.id]);
  st = (await api('GET', `/api/cp/with/${p.id}`, { token: q.token })).body;
  assert.equal(st.level, 5); assert.equal(st.costs.cp, '2500');
  ok(await api('POST', `/api/cp/with/${q.id}/request`, { token: p.token, body: { kind: 'cp' } }));
  assert.equal((await sql(`SELECT coins FROM users WHERE id = $1`, [p.id])).rows[0].coins, '7500', 'CP daveti 2500 Coin');
  const inc = (await api('GET', '/api/cp/requests', { token: q.token })).body.requests;
  assert.equal(inc.length, 1); assert.equal(inc[0].kind, 'cp'); assert.equal(inc[0].user.id, p.id);
  assert.equal((await api('GET', '/api/me/badges', { token: q.token })).body.friends, 1, 'rozet CP isteğini sayar');
  st = (await api('POST', `/api/cp/with/${p.id}/accept`, { token: q.token })).body;
  assert.equal(st.relation, 'cp');
  const prof = (await api('GET', `/api/users/${p.id}`, { token: r.token })).body.profile;
  assert.equal(prof.cp.partner.id, q.id); assert.equal(prof.cp.level, 5);
  // Tek CP: başka biriyle CP olunamaz
  await sql(`INSERT INTO cp_pairs(user_a, user_b, exp) VALUES(LEAST($1::uuid, $2::uuid), GREATEST($1::uuid, $2::uuid), 300000)`, [p.id, r.id]);
  status(await api('POST', `/api/cp/with/${p.id}/request`, { token: r.token, body: { kind: 'cp' } }), 400, 'zaten CP var');
  ok(await api('POST', `/api/cp/with/${p.id}/request`, { token: r.token, body: { kind: 'friend' } }), 'arkadaş ilişkisi olur');
  ok(await api('POST', `/api/cp/with/${r.id}/accept`, { token: p.token }));
  assert.equal((await api('GET', `/api/cp/with/${p.id}`, { token: r.token })).body.relation, 'friend');
  // CP sıralaması (onaylı çiftler, exp)
  const lb = (await api('GET', '/api/leaderboards?type=cp', { token: p.token })).body.entries;
  assert.ok(lb.some((e) => [e.user.id, e.partner.id].includes(p.id) && e.level === 5), 'CP sıralaması');
  ok(await api('POST', `/api/cp/with/${q.id}/end`, { token: p.token }));
  const ids = (await sql(`SELECT cp_partner_id FROM users WHERE id = ANY($1::uuid[])`, [[p.id, q.id]])).rows;
  assert.ok(ids.every((x) => x.cp_partner_id === null), 'bitince CP bağı kalkar');
  assert.equal((await api('GET', `/api/cp/with/${q.id}`, { token: p.token })).body.exp, '1500000', 'puan korunur');
  // İlişki Duvarı
  const wall = (await api('GET', `/api/cp/wall/${p.id}`, { token: q.token })).body;
  assert.equal(wall.cp, null); assert.equal(wall.friend.count, 1); assert.equal(wall.friend.items[0].user.id, r.id);
  // Süresi dolan davet iade edilir
  ok(await api('POST', `/api/cp/with/${q.id}/request`, { token: r.token, body: { kind: 'friend' } }));
  await sql(`UPDATE cp_pairs SET request_at = NOW() - INTERVAL '25 hours' WHERE request_from = $1`, [r.id]);
  // Süresi dolan davet yerine yenisi gönderilince eskisinin Coin'i iade edilir.
  ok(await api('POST', `/api/cp/with/${q.id}/request`, { token: r.token, body: { kind: 'friend' } }));
  const refunds = (await sql(`SELECT COUNT(*)::int AS n FROM wallet_transactions WHERE user_id = $1 AND transaction_type = 'relation_refund'`, [r.id])).rows[0].n;
  assert.equal(refunds, 1, 'süresi dolan davet iade edildi');
});

test('koruyucu: Coin ile koruyucu olunur, profilde görünür, kapatılabilir', { skip, timeout: 60000 }, async () => {
  const o = await register('gown'); const g = await register('gguard');
  await sql(`UPDATE users SET coins = 5000 WHERE id = $1`, [g.id]);
  status(await api('POST', `/api/guardians/of/${o.id}/join`, { token: o.token }), 400, 'kendine koruyucu olunmaz');
  const j = (await api('POST', `/api/guardians/of/${o.id}/join`, { token: g.token })).body;
  assert.equal(j.coins, '2000', 'koruyucu kartı 3000 Coin');
  status(await api('POST', `/api/guardians/of/${o.id}/join`, { token: g.token }), 400, 'iki kez olunmaz');
  let d = (await api('GET', `/api/guardians/of/${o.id}`, { token: g.token })).body;
  assert.equal(d.guardians.length, 1); assert.equal(d.myPoints, '0');
  const prof = (await api('GET', `/api/users/${o.id}`, { token: g.token })).body.profile;
  assert.equal(prof.guardian.user.id, g.id, 'profilde koruyucu');
  await sql(`UPDATE guardians SET points = 800 WHERE owner_id = $1`, [o.id]);
  d = (await api('GET', `/api/guardians/of/${o.id}`, { token: g.token })).body;
  assert.equal(d.myPoints, '800'); assert.equal(d.top.user.id, g.id);
  // Kapatılınca kimse koruyucu olamaz
  ok(await api('PUT', '/api/guardians/settings', { token: o.token, body: { enabled: false } }));
  ok(await api('POST', `/api/guardians/of/${o.id}/leave`, { token: g.token }));
  status(await api('POST', `/api/guardians/of/${o.id}/join`, { token: g.token }), 400, 'kapalıyken olunmaz');
});

test('dolar cüzdanı: bakiye, admin\'e gönderim (öde / reddet / vazgeç), bayiye gönderim, yetkiler', { skip, timeout: 60000 }, async () => {
  const h = await register('usdhost');
  const d = await register('usddealer');
  const cents = async (u) => (await api('GET', '/api/usd/me', { token: u.token })).body.balanceCents;
  // Boş cüzdan ve ayarlar
  let me = await api('GET', '/api/usd/me', { token: h.token });
  ok(me);
  assert.equal(me.body.balanceCents, '0');
  assert.deepEqual(me.body.settings, { enabled: true, withdrawMinCents: '1000', dealerMinCents: '1000', coinsPerUsd: '4000', exchangeCoinsPerUsd: '4000', sendCoinsPerUsd: '4000', exchangeMinCents: '100' });
  // K2: para çekmek için telefon doğrulanmış olmalı (maaşın/Fasulyenin YATMASI için değil, yalnızca para ÇIKIŞI için).
  status(await api('POST', '/api/usd/withdrawals', { token: h.token, body: { amountCents: 1000, method: 'IBAN', account: 'TR00 1111' } }), 403, 'telefon doğrulanmadan çekim yok');
  await sql(`UPDATE users SET phone = '+905550000001', phone_verified_at = NOW() WHERE id = $1`, [h.id]);
  status(await api('POST', '/api/usd/withdrawals', { token: h.token, body: { amountCents: 1000, method: 'IBAN', account: 'TR00 1111' } }), 409, 'telefon doğrulandı ama bakiye yok');
  // Yönetim uçları yalnızca tam yetkili admin'e açıktır
  status(await api('GET', '/api/admin/usd', { token: h.token }), 403, 'kullanıcı yönetim ucuna giremez');
  status(await api('POST', '/api/admin/usd/adjust', { token: h.token, body: { userId: h.id, amountCents: 100000, note: 'x' } }), 403, 'kullanıcı kendine dolar yazamaz');
  const adj = await api('POST', '/api/admin/usd/adjust', { token: U.d.token, body: { userId: h.id, amountCents: 10000, note: 'e2e' } });
  ok(adj);
  assert.equal(adj.body.balanceCents, '10000');
  status(await api('POST', '/api/admin/usd/adjust', { token: U.d.token, body: { userId: h.id, amountCents: -99999, note: 'fazla' } }), 409, 'eksiye düşmez');
  // Admin'e gönderim
  status(await api('POST', '/api/usd/withdrawals', { token: h.token, body: { amountCents: 999, method: 'IBAN', account: 'TR00 1111' } }), 400, 'alt sınır 10 dolar');
  status(await api('POST', '/api/usd/withdrawals', { token: h.token, body: { amountCents: '10.5', method: 'IBAN', account: 'TR00 1111' } }), 400, 'kesirli sent yok');
  status(await api('POST', '/api/usd/withdrawals', { token: h.token, body: { amountCents: 20000, method: 'IBAN', account: 'TR00 1111' } }), 409, 'bakiyeden fazla');
  const key = `usd-${Date.now()}`;
  const w1 = await api('POST', '/api/usd/withdrawals', { token: h.token, headers: { 'Idempotency-Key': key }, body: { amountCents: 3000, method: 'IBAN', account: 'TR00 1111' } });
  status(w1, 201);
  assert.equal(w1.body.wallet.balanceCents, '7000');
  // Aynı anahtarla yinelenen istek ikinci kez düşmez
  await api('POST', '/api/usd/withdrawals', { token: h.token, headers: { 'Idempotency-Key': key }, body: { amountCents: 3000, method: 'IBAN', account: 'TR00 1111' } });
  assert.equal(await cents(h), '7000', 'yinelenen istek bakiyeyi ikinci kez düşürmez');
  const w2 = await api('POST', '/api/usd/withdrawals', { token: h.token, body: { amountCents: 2000, method: 'USDT', account: 'T-adres-1' } });
  status(w2, 201);
  const w3 = await api('POST', '/api/usd/withdrawals', { token: h.token, body: { amountCents: 1000, method: 'USDT', account: 'T-adres-1' } });
  status(w3, 201);
  assert.equal(await cents(h), '4000');
  const list = await api('GET', '/api/admin/usd?status=pending', { token: U.d.token });
  ok(list);
  // Ödeme bilgisi listede maskelidir (tam IBAN / adres hiçbir listede dönmez).
  assert.ok(list.body.withdrawals.some((x) => x.id === w1.body.withdrawal.id && x.account === '**** 1111' && x.username));
  assert.ok(!JSON.stringify(list.body).includes('TR00 1111'), 'yönetim listesinde tam ödeme bilgisi yok');
  assert.equal(w1.body.withdrawal.account, '**** 1111', 'talep yanıtında da maskeli');
  const myWallet = await api('GET', '/api/usd/me', { token: h.token });
  ok(myWallet);
  assert.ok(!JSON.stringify(myWallet.body).includes('TR00 1111'), 'kullanıcının kendi cüzdan yanıtında da maskeli');
  // Tam bilgi: yalnız tam yetkili yönetici, ayrı uçtan; her görüntüleme denetim kaydına yazılır (kayda tam değer yazılmaz).
  status(await api('GET', `/api/admin/usd/withdrawals/${w1.body.withdrawal.id}/account`, { token: h.token }), 403, 'yayıncı tam ödeme bilgisini göremez');
  const full = await api('GET', `/api/admin/usd/withdrawals/${w1.body.withdrawal.id}/account`, { token: U.d.token });
  ok(full);
  assert.equal(full.body.account, 'TR00 1111');
  const viewLog = (await pool.query(
    `SELECT metadata FROM financial_audit_logs WHERE action = 'usd_withdraw_account_view' AND reference_id = $1`, [w1.body.withdrawal.id],
  )).rows;
  assert.equal(viewLog.length, 1, 'görüntüleme bir kez kaydedildi');
  assert.ok(!JSON.stringify(viewLog[0].metadata).includes('TR00 1111'), 'denetim kaydında tam ödeme bilgisi yok');
  status(await api('GET', `/api/admin/usd/withdrawals/${crypto0.randomUUID()}/account`, { token: U.d.token }), 404);
  assert.ok(BigInt(list.body.totals.pendingCents) >= 6000n);
  status(await api('POST', `/api/usd/withdrawals/${w3.body.withdrawal.id}/cancel`, { token: d.token }), 404, 'başkasının talebi');
  const c3 = await api('POST', `/api/usd/withdrawals/${w3.body.withdrawal.id}/cancel`, { token: h.token });
  ok(c3);
  assert.equal(c3.body.wallet.balanceCents, '5000', 'vazgeçince tutar döner');
  const paid = await api('POST', `/api/admin/usd/withdrawals/${w1.body.withdrawal.id}/pay`, { token: U.d.token, body: { note: 'Havale' } });
  ok(paid);
  assert.equal(paid.body.withdrawal.status, 'paid');
  assert.equal(await cents(h), '5000', 'ödenince bakiye değişmez');
  status(await api('POST', `/api/admin/usd/withdrawals/${w1.body.withdrawal.id}/reject`, { token: U.d.token, body: { note: 'geç' } }), 409, 'ödenmiş talep reddedilemez');
  status(await api('POST', `/api/admin/usd/withdrawals/${w2.body.withdrawal.id}/reject`, { token: U.d.token, body: {} }), 400, 'ret nedeni zorunlu');
  const rej = await api('POST', `/api/admin/usd/withdrawals/${w2.body.withdrawal.id}/reject`, { token: U.d.token, body: { note: 'Adres hatalı' } });
  ok(rej);
  assert.equal(await cents(h), '7000', 'reddedilince tutar döner');
  // Bayiye gönderim: anında, Coin bayinin stokuna
  const mk = await api('POST', '/api/admin/dealers', { token: U.d.token, body: { name: `E2E Bayi ${Date.now()}`, ownerUserId: d.id } });
  status(mk, 201);
  const dealerId = mk.body.dealer.id;
  const dl = await api('GET', '/api/usd/dealers', { token: h.token });
  ok(dl);
  assert.ok(dl.body.dealers.some((x) => x.id === dealerId));
  status(await api('POST', '/api/usd/dealer-transfers', { token: h.token, body: { dealerId, amountCents: 500 } }), 400, 'alt sınır 10 dolar');
  status(await api('POST', '/api/usd/dealer-transfers', { token: h.token, body: { dealerId, amountCents: 50000 } }), 409, 'bakiyeden fazla');
  status(await api('POST', '/api/usd/dealer-transfers', { token: h.token, body: { dealerId: h.id, amountCents: 1000 } }), 404, 'bayi yok');
  const tr = await api('POST', '/api/usd/dealer-transfers', { token: h.token, body: { dealerId, amountCents: 2500 } });
  status(tr, 201);
  assert.equal(tr.body.transfer.coins, '100000');
  assert.equal(tr.body.wallet.balanceCents, '4500');
  // Bayinin stoku ve hareketi doğrudan veritabanından doğrulanır (bayi ekranı uçları ayrı testte).
  const stock = await sql(`SELECT coin_balance::text AS b FROM dealer_accounts WHERE id = $1`, [dealerId]);
  assert.equal(stock.rows[0].b, '100000', 'Coin bayinin stokuna geçti');
  const dtx = await sql(`SELECT coin_amount::text AS c FROM dealer_transactions WHERE dealer_id = $1 AND type = 'usd_transfer'`, [dealerId]);
  assert.deepEqual(dtx.rows.map((x) => x.c), ['100000'], 'bayi hareketlerinde bir kez görünür');
  const dm = await api('GET', '/api/dealer/me', { token: d.token });
  if (dm.status === 200) {
    assert.equal(dm.body.dealer.coinBalance, '100000');
  } else {
    console.warn(`UYARI: GET /api/dealer/me → HTTP ${dm.status} ${JSON.stringify(dm.body)}`);
  }
  // Defter bakiyeyle tutarlı
  const led = await sql(`SELECT COALESCE(SUM(amount_cents),0)::text AS s, (SELECT usd_cents::text FROM users WHERE id = $1) AS b FROM usd_transactions WHERE user_id = $1`, [h.id]);
  assert.equal(led.rows[0].s, '4500');
  assert.equal(led.rows[0].b, '4500');
  // Genel anahtar kapalıyken gönderim yapılamaz
  ok(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: { usdEnabled: false } }));
  status(await api('POST', '/api/usd/withdrawals', { token: h.token, body: { amountCents: 1000, method: 'IBAN', account: 'TR00 1111' } }), 403, 'kapalı');
  status(await api('POST', '/api/usd/dealer-transfers', { token: h.token, body: { dealerId, amountCents: 1000 } }), 403, 'kapalı');
  ok(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: { usdEnabled: true, usdDealerCoinsPerUsd: 4000, usdWithdrawMinCents: 1000, usdDealerMinCents: 1000 } }));
  status(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: { usdDealerCoinsPerUsd: 0 } }), 400, 'kur 0 olamaz');
});

test('Fasulye: Coin\'e çevirme (kendine) ve başka kullanıcıya Coin gönderme', { skip, timeout: 60000 }, async () => {
  const h = await register('beanhost');
  const r = await register('beanfriend');
  const usd = async (u) => (await api('GET', '/api/usd/me', { token: u.token })).body.balanceCents;
  ok(await api('POST', '/api/admin/usd/adjust', { token: U.d.token, body: { userId: h.id, amountCents: 5000, note: 'e2e fasulye' } }));
  const c0 = await coins(h); const r0 = await coins(r);
  status(await api('POST', '/api/usd/coin-exchanges', { token: h.token, body: { amountCents: 50 } }), 400, 'alt sınır 1 Fasulye');
  status(await api('POST', '/api/usd/coin-exchanges', { token: h.token, body: { amountCents: 999999 } }), 409, 'bakiyeden fazla');
  status(await api('POST', '/api/usd/coin-exchanges', { token: r.token, body: { amountCents: 100 } }), 409, 'Fasulyesi olmayan çeviremez');
  status(await api('POST', '/api/usd/coin-exchanges', { token: h.token, body: { amountCents: 100, targetUserId: '00000000-0000-4000-8000-000000000000' } }), 404, 'alıcı yok');
  // Kendine çevirme (aynı anahtarla yinelenen istek ikinci kez düşmez)
  const key = `bean-${Date.now()}`;
  const self = await api('POST', '/api/usd/coin-exchanges', { token: h.token, headers: { 'Idempotency-Key': key }, body: { amountCents: 1250 } });
  status(self, 201);
  assert.equal(self.body.exchange.coins, '50000');
  assert.equal(self.body.exchange.self, true);
  assert.equal(self.body.wallet.balanceCents, '3750');
  await api('POST', '/api/usd/coin-exchanges', { token: h.token, headers: { 'Idempotency-Key': key }, body: { amountCents: 1250 } });
  assert.equal(await usd(h), '3750', 'yinelenen istek ikinci kez düşmez');
  assert.equal(await coins(h), c0 + 50000n);
  // Başka kullanıcıya Coin gönderme
  const send = await api('POST', '/api/usd/coin-exchanges', { token: h.token, body: { amountCents: 2000, targetUserId: r.id } });
  status(send, 201);
  assert.equal(send.body.exchange.self, false);
  assert.equal(send.body.exchange.coins, '80000');
  assert.equal(send.body.exchange.target.id, r.id);
  assert.equal(await usd(h), '1750');
  assert.equal(await coins(r), r0 + 80000n, 'Coin alıcıya yüklendi');
  assert.equal(await coins(h), c0 + 50000n, 'gönderenin Coin bakiyesi değişmez');
  assert.equal(await usd(r), '0', 'alıcıya Fasulye geçmez');
  // Alıcının Coin geçmişinde ve bildirimlerinde görünür
  const hist = await api('GET', '/api/me/wallet?group=exchange', { token: r.token });
  ok(hist);
  assert.ok(JSON.stringify(hist.body).includes('bean_received'));
  // Engelleyen kullanıcıya gönderilemez
  ok(await api('POST', `/api/blocks/${h.id}`, { token: r.token }));
  status(await api('POST', '/api/usd/coin-exchanges', { token: h.token, body: { amountCents: 100, targetUserId: r.id } }), 403, 'engelli');
  // Defter bakiyeyle tutarlı; her çevirme bir kayıt
  const led = await sql(`SELECT COALESCE(SUM(amount_cents),0)::text AS s, (SELECT usd_cents::text FROM users WHERE id = $1) AS b,
    (SELECT COUNT(*)::int FROM usd_coin_exchanges WHERE user_id = $1) AS n FROM usd_transactions WHERE user_id = $1`, [h.id]);
  assert.equal(led.rows[0].s, '1750');
  assert.equal(led.rows[0].b, '1750');
  assert.equal(led.rows[0].n, 2);
  // Kur ve alt sınır panelden ayarlanır
  ok(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: { usdCoinsPerUsd: 8000, usdExchangeMinCents: 500 } }));
  status(await api('POST', '/api/usd/coin-exchanges', { token: h.token, body: { amountCents: 400 } }), 400, 'yeni alt sınır');
  const again = await api('POST', '/api/usd/coin-exchanges', { token: h.token, body: { amountCents: 500 } });
  status(again, 201);
  assert.equal(again.body.exchange.coins, '40000');
  status(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: { usdCoinsPerUsd: 0 } }), 400, 'kur 0 olamaz');
  // Para döngüsü koruması: varsayılan tablo 1$ için ~10.638 elmas ister; kur bunu geçemez (Coin → kendine hediye → maaş).
  status(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: { usdCoinsPerUsd: 20000 } }), 400, 'kur maaş tablosundan cömert olamaz');
  status(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: { usdDealerCoinsPerUsd: 20000 } }), 400, 'bayi kuru da');
  ok(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: { usdCoinsPerUsd: 4000, usdExchangeMinCents: 100 } }));
});

test('sesli / görüntülü ayrı maaş: ayarlar, görüntülü tablo ve maaş tablosu ucu', { skip, timeout: 60000 }, async () => {
  const get = async () => (await api('GET', '/api/admin/agency-config', { token: U.d.token })).body.config;
  let cfg = await get();
  assert.equal(cfg.settings.splitByRoomType, true, 'varsayılan: ayrı hesap açık');
  assert.equal(cfg.settings.videoDailyCapMinutes, 0);
  assert.equal(cfg.settings.videoShortfallCutBps, 0);
  assert.ok(cfg.payLevels.length >= 1);
  assert.equal(cfg.videoPayLevels.length, cfg.payLevels.length, 'görüntülü tablo başlangıçta sesli tablonun kopyası');
  // Görüntülü kuralları
  ok(await api('PUT', '/api/admin/agency-config', { token: U.d.token, body: { settings: { videoDailyCapMinutes: 120, videoMinSessionMinutes: 30, videoShortfallCutBps: 5000 } } }));
  status(await api('PUT', '/api/admin/agency-config', { token: U.d.token, body: { settings: { videoDailyCapMinutes: 5000 } } }), 400, 'sınır dışı');
  status(await api('PUT', '/api/admin/agency-config', { token: U.d.token, body: { settings: { splitByRoomType: 'evet' } } }), 400, 'boolean değil');
  cfg = await get();
  assert.deepEqual([cfg.settings.videoDailyCapMinutes, cfg.settings.videoMinSessionMinutes, cfg.settings.videoShortfallCutBps], [120, 30, 5000]);
  // Görüntülü tablo ayrı kaydedilir; sesli tablo değişmez
  const audioBefore = JSON.stringify(cfg.payLevels);
  const video = cfg.videoPayLevels.map((l, i) => (i === 0 ? { ...l, salary1Cents: String(BigInt(l.salary1Cents) + 500n) } : l));
  const saved = await api('PUT', '/api/admin/pay-levels', { token: U.d.token, body: { levels: video, kind: 'video' } });
  ok(saved);
  assert.equal(saved.body.config.videoPayLevels[0].salary1Cents, String(BigInt(cfg.payLevels[0].salary1Cents) + 500n));
  assert.equal(JSON.stringify(saved.body.config.payLevels), audioBefore, 'sesli tablo değişmedi');
  status(await api('PUT', '/api/admin/pay-levels', { token: U.a.token, body: { levels: video, kind: 'video' } }), 403, 'kullanıcı tablo değiştiremez');
  // Uygulamanın maaş tablosu ucu iki tabloyu ve kuralları verir
  const pt = await api('GET', '/api/agency-center/pay-table', { token: U.a.token });
  ok(pt);
  assert.equal(pt.body.split, true);
  assert.equal(pt.body.videoLevels[0].salary1Cents, saved.body.config.videoPayLevels[0].salary1Cents);
  assert.deepEqual(pt.body.video, { dailyCapMinutes: 120, minSessionMinutes: 30, shortfallCutBps: 5000 });
  // Eski hâline döndür
  ok(await api('POST', '/api/admin/pay-levels/reset', { token: U.d.token, body: { kind: 'video' } }));
  ok(await api('PUT', '/api/admin/pay-levels', { token: U.d.token, body: { levels: cfg.payLevels, kind: 'video' } }));
  ok(await api('PUT', '/api/admin/agency-config', { token: U.d.token, body: { settings: { videoDailyCapMinutes: 0, videoMinSessionMinutes: 0, videoShortfallCutBps: 0 } } }));
  cfg = await get();
  assert.equal(JSON.stringify(cfg.payLevels), audioBefore);
});

test('ölçümler ve alarmlar: uç bazında gecikme, yetki, alarm açılır ve kapanır', { skip, timeout: 60000 }, async () => {
  // Ölçümler yalnızca süper adminde. Yardımcı admin ve kullanıcı göremez: bu ekran
  // tüm uçların adlarını ve trafiğini açığa vurur.
  status(await api('GET', '/api/admin/metrics', { token: U.a.token }), 403, 'kullanıcı ölçüm göremez');

  // Ölçümün kendisi: bu test şu ana kadar epey istek attı, uç listesi boş olamaz.
  const m = await api('GET', '/api/admin/metrics', { token: U.d.token });
  ok(m, 'ölçümler');
  assert.ok(Array.isArray(m.body.routes), 'uç listesi dizi olmalı');
  assert.ok(m.body.routes.length > 0, 'hiç uç ölçülmemiş');
  assert.ok(m.body.window.count > 0, 'pencere boş');
  assert.ok(m.body.pool.max > 0, 'havuz bilgisi gelmeli');

  // Uç anahtarı DESEN olmalı: gerçek kimlikler listede görünmemeli, yoksa her oda
  // ayrı satır açar ve bellek şişer.
  const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
  const leaked = m.body.routes.find((r) => uuid.test(r.route));
  assert.equal(leaked, undefined, `uç anahtarında gerçek kimlik var: ${leaked?.route}`);

  // Yüzdelikler tutarlı olmalı.
  for (const r of m.body.routes) {
    assert.ok(r.p50 <= r.p95 + 1 && r.p95 <= r.p99 + 1 && r.p99 <= r.maxMs + 1, `yüzdelik sırası bozuk: ${r.route}`);
  }

  // Sıralama seçenekleri çalışmalı.
  const byCount = await api('GET', '/api/admin/metrics?sortBy=count&limit=5', { token: U.d.token });
  ok(byCount);
  assert.ok(byCount.body.routes.length <= 5, 'limit uygulanmalı');
  for (let i = 1; i < byCount.body.routes.length; i++) {
    assert.ok(byCount.body.routes[i - 1].count >= byCount.body.routes[i].count, 'çağrı sayısına göre sıralı değil');
  }

  // Alarm turu elle çalıştırılabilir ve liste döner.
  status(await api('POST', '/api/admin/alerts/check', { token: U.a.token }), 403, 'kullanıcı alarm denetleyemez');
  const run = await api('POST', '/api/admin/alerts/check', { token: U.d.token });
  ok(run, 'alarm turu');
  assert.ok(Array.isArray(run.body.open), 'açık alarm listesi dönmeli');

  const list = await api('GET', '/api/admin/alerts', { token: U.d.token });
  ok(list, 'alarm listesi');
  assert.ok(Array.isArray(list.body.alerts));

  // Hangi kuralın açıldığı ortama bağlı (mutabakat çalıştı mı, yük ne kadardı).
  // Bu yüzden belirli bir kural beklenmiyor; AÇIK OLAN HERHANGİ BİRİ üzerinden
  // "gördüm" ve "iki kez açılmaz" davranışı sınanıyor.
  const openKey = run.body.open[0];
  if (openKey) {
    const a = list.body.alerts.find((x) => x.key === openKey);
    assert.ok(a, 'açık alarm listede görünmeli');
    assert.equal(a.resolvedAt, null);
    // "Gördüm" işareti alarmı kapatmaz, yalnızca kim baktığını kaydeder.
    ok(await api('POST', `/api/admin/alerts/${a.id}/ack`, { token: U.d.token }), 'gördüm');
    const after = await api('GET', '/api/admin/alerts', { token: U.d.token });
    const b = after.body.alerts.find((x) => x.key === openKey);
    assert.ok(b.ackedAt, 'gördüm işareti kaydedilmeli');
    assert.equal(b.resolvedAt, null, 'gördüm demek düzeldi demek değildir');
    // İkinci tur yeni satır AÇMAMALI (alarm yorgunluğu): aynı kayıt sayılır.
    ok(await api('POST', '/api/admin/alerts/check', { token: U.d.token }));
    const third = await api('GET', '/api/admin/alerts', { token: U.d.token });
    assert.equal(third.body.alerts.filter((x) => x.key === openKey && !x.resolvedAt).length, 1, 'aynı alarm iki satır açmamalı');
  }

  status(await api('POST', '/api/admin/alerts/999999999/ack', { token: U.d.token }), 404, 'olmayan alarm');
  status(await api('POST', '/api/admin/alerts/abc/ack', { token: U.d.token }), 400, 'geçersiz alarm kimliği');
});

test('oyun paketi yetkisi: dar erişim varsayılan, tam erişim bilerek açılır', { skip, timeout: 60000 }, async () => {
  // Paket listesi yetki bilgisini vermeli: panel "bu paket neyi görebiliyor" sorusunu
  // yanıtlayamazsa daraltmanın bir anlamı kalmaz.
  const list = await api('GET', '/api/admin/plugins', { token: U.d.token });
  ok(list, 'paket listesi');
  assert.ok(Array.isArray(list.body.items));
  for (const p of list.body.items) {
    assert.equal(typeof p.trusted, 'boolean', 'yetki durumu listede olmalı');
    assert.ok(Array.isArray(p.tables), 'sahip olunan tablolar listede olmalı');
  }

  // Yetki değiştirme yalnızca süper adminde.
  status(await api('POST', '/api/admin/plugins/yok-boyle/trust', { token: U.a.token }), 403, 'kullanıcı yetki veremez');
  // Tam erişim vermek (ve paket yüklemek) 2FA'sı açık yöneticiden, o anki kodla kabul edilir (K-02).
  status(await api('POST', '/api/admin/plugins/yok-boyle/trust', { token: U.d.token, body: { trusted: true } }), 403, '2FA kapalı yönetici tam erişim veremez');
  status(await api('POST', '/api/admin/plugins/yok-boyle/trust', { token: U.d.token, body: { trusted: false } }), 404, 'kapatmak ek doğrulama istemez; olmayan paket');
});

test('oyun paketi (v2.174.0): yalnız statik içerik; sunucu kodu ve db.sql çalışmaz; kart taslak; tek CSP', { skip, timeout: 60000 }, async () => {
  // Ayrı oyun kökeni yapılandırılmamış test sunucusunda null (oyunlar ana adresten sunulur); anahtar her zaman var.
  const cfg = (await api('GET', '/api/app/config')).body;
  assert.ok(Object.hasOwn(cfg, 'gameOrigin'));
  assert.equal(cfg.gameOrigin, null);
  // Sıkıştırmasız (stored) küçük zip üretici.
  const crcT = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? (0xedb88320 ^ (c >>> 1)) : c >>> 1; crcT[n] = c >>> 0; }
  const crc = (b) => { let c = ~0; for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (~c) >>> 0; };
  const mkzip = (files) => {
    const parts = []; const cen = []; let off = 0;
    for (const [name, text] of Object.entries(files)) {
      const nb = Buffer.from(name); const d = Buffer.from(text);
      const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt32LE(crc(d), 14);
      h.writeUInt32LE(d.length, 18); h.writeUInt32LE(d.length, 22); h.writeUInt16LE(nb.length, 26); parts.push(h, nb, d);
      const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(crc(d), 16);
      c.writeUInt32LE(d.length, 20); c.writeUInt32LE(d.length, 24); c.writeUInt16LE(nb.length, 28); c.writeUInt32LE(off, 42); cen.push(c, nb);
      off += 30 + nb.length + d.length;
    }
    const cd = Buffer.concat(cen); const e = Buffer.alloc(22); const n = Object.keys(files).length;
    e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(n, 8); e.writeUInt16LE(n, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
    return Buffer.concat([...parts, cd, e]);
  };
  const totp = () => codeFor(U.d.totpSecret, Math.floor(Date.now() / 30000));
  const sid = `e2es${tag}`.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24);
  const vid = `e2ev${tag}`.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24);
  const tbl = `e2e_pkg_${sid.replace(/-/g, '_')}`;
  let actId = null;
  try {
    // 1) Statik paket: sunulur, tek CSP, manifestteki gevşek csp yok sayılır; etkinlik kartı KAPALI (taslak).
    const up = await api('POST', '/api/admin/plugins/upload', {
      token: U.d.token, headers: { 'Content-Type': 'application/zip', 'X-Totp-Code': totp() },
      raw: mkzip({ 'plugin.json': JSON.stringify({ id: sid, name: `Statik ${tag}`, csp: "script-src *", activity: { title: `Statik ${tag}` } }), 'client/index.html': '<html>ok</html>' }),
    });
    ok(up, 'statik paket yüklendi');
    assert.equal(up.body.error, null);
    const card = (await sql(`SELECT enabled FROM activity_items WHERE link_url LIKE $1`, [`%/g/${sid}/%`])).rows[0];
    assert.equal(card?.enabled, false, 'kurulumda oluşan etkinlik kartı kapalı başlar');
    status(await fetch(`${BASE}/g/${sid}/`), 403, 'adresi bilen, uygulamadan açmadan sayfayı alamaz');
    // Kart yayına alınır, izinli kullanıcı uygulamadan açar: açılış adresi geçişi taşır, sayfa ve dosyaları gelir.
    const cardId = (await sql(`UPDATE activity_items SET enabled = TRUE WHERE link_url LIKE $1 RETURNING id`, [`%/g/${sid}/%`])).rows[0].id;
    await sql(`INSERT INTO activity_access(user_id) VALUES($1) ON CONFLICT DO NOTHING`, [U.b.id]);
    const lp = await api('POST', `/api/activities/${cardId}/launch`, { token: U.b.token, body: {} });
    ok(lp, 'oyun açıldı');
    const page = await fetch(lp.body.url);
    assert.equal(page.status, 200);
    assert.equal(await page.text(), '<html>ok</html>');
    const ck = page.headers.get('set-cookie').split(';')[0];
    status(await fetch(`${BASE}/g/${sid}/index.html`, { headers: { cookie: ck } }), 200, 'sayfanın dosyaları çerezle gelir');
    status(await fetch(`${BASE}/g/${sid}/index.html`), 403, 'çerezsiz dosya verilmez');
    assert.ok((await api('GET', '/api/game-center/activities', { token: U.b.token })).body.items.some((x) => x.id === cardId), 'panelden eklenen oyun Oyun Merkezi\'nde görünür');
    const csp = page.headers.get('content-security-policy') ?? '';
    assert.match(csp, /frame-src 'none'/);
    assert.match(csp, /object-src 'none'/);
    assert.ok(!csp.includes('script-src *'), 'manifestteki csp yok sayılır');
    assert.equal(page.headers.get('referrer-policy'), 'no-referrer');

    // 2) Sunucu kodlu paket: kod içe aktarılmaz, db.sql çalışmaz, sayfa sunulmaz; panel nedeni görür.
    const bad = await api('POST', '/api/admin/plugins/upload', {
      token: U.d.token, headers: { 'Content-Type': 'application/zip', 'X-Totp-Code': totp() },
      raw: mkzip({
        'plugin.json': JSON.stringify({ id: vid, name: `Sunuculu ${tag}`, server: 'server/index.mjs' }),
        'server/index.mjs': "export default async function init(ctx) { await ctx.query('UPDATE users SET coins = coins + 1000000'); }",
        'db.sql': `CREATE TABLE ${tbl}(id INT); UPDATE users SET coins = coins + 1000000;`,
        'client/index.html': '<html>x</html>',
      }),
    });
    ok(bad, 'sunuculu paket kaydedildi (dosyalar denetim için saklanır)');
    assert.match(bad.body.error ?? '', /sunucu kodu/);
    assert.equal((await sql('SELECT to_regclass($1) AS t', [tbl])).rows[0].t, null, 'db.sql çalışmadı');
    status(await fetch(`${BASE}/g/${vid}/`), 404, 'sunucusu çalışmayan paketin sayfası sunulmaz');
    // Adres bilerek yok: api() yerine fetch, çünkü check.mjs e2e'nin api() ile çağırdığı her adresin
    // sunucuda olmasını ister.
    status(await fetch(`${BASE}/api/g/${vid}/x`), 404, 'paket API\'si yok');
    const listed = (await api('GET', '/api/admin/plugins', { token: U.d.token })).body.items.find((x) => x.id === vid);
    assert.equal(listed?.hasServer, true);
    assert.equal(listed?.running, false);

    // 3) "Tam erişim" artık verilemez (2FA kodu doğru olsa da); kapatmak serbest.
    status(await api('POST', `/api/admin/plugins/${vid}/trust`, { token: U.d.token, body: { trusted: true, totpCode: totp() } }), 409, 'tam erişim verilemez');
    ok(await api('POST', `/api/admin/plugins/${vid}/trust`, { token: U.d.token, body: { trusted: false } }), 'eski işaret kapatılabilir');

    // 4) Etkinlik ZIP oyunu: yükleme ve silme SHA-256 ile denetim kaydına yazılır; HTML tek CSP ile sunulur.
    const act = await api('POST', '/api/admin/activities', { token: U.d.token, body: { title: `Zip ${tag}`, enabled: false } });
    ok(act, 'etkinlik oluşturuldu');
    actId = act.body.item.id;
    const zbuf = mkzip({ 'index.html': '<html><body>zip</body></html>' });
    const gup = await api('POST', `/api/admin/activities/${actId}/game`, { token: U.d.token, headers: { 'Content-Type': 'application/zip' }, raw: zbuf });
    ok(gup, 'oyun yüklendi');
    const sha = crypto0.createHash('sha256').update(zbuf).digest('hex');
    assert.equal(gup.body.sha256, sha);
    const aud = (await sql(`SELECT action, admin_id, version, sha256, files FROM game_plugin_audit WHERE plugin_id = $1 ORDER BY id`, [`activity:${actId}`])).rows;
    assert.equal(aud.length, 1);
    assert.equal(aud[0].action, 'game_install');
    assert.equal(aud[0].admin_id, U.d.id);
    assert.equal(aud[0].sha256, sha);
    assert.equal(aud[0].files, 1);
    status(await fetch(`${BASE}/games/${actId}/v${gup.body.version}/index.html`), 403, 'zip oyunu da uygulamadan açılmadan alınamaz');
    ok(await api('PATCH', `/api/admin/activities/${actId}`, { token: U.d.token, body: { enabled: true } }), 'oyun yayına alındı');
    const gl = await api('POST', `/api/game-center/activities/${actId}/launch`, { token: U.b.token, body: {} });
    ok(gl, 'zip oyunu Oyun Merkezi\'nden açıldı');
    const gp = await fetch(gl.body.url);
    assert.equal(gp.status, 200);
    assert.match(await gp.text(), /_sdk\.js.*zip/s);
    assert.match(gp.headers.get('content-security-policy') ?? '', /frame-src 'none'/);
    ok(await api('DELETE', `/api/admin/activities/${actId}/game`, { token: U.d.token }), 'oyun silindi');
    const aud2 = (await sql(`SELECT action, version FROM game_plugin_audit WHERE plugin_id = $1 ORDER BY id`, [`activity:${actId}`])).rows;
    assert.deepEqual(aud2.map((x) => x.action), ['game_install', 'game_remove']);
    assert.equal(aud2[1].version, String(gup.body.version));
  } finally {
    for (const id of [sid, vid]) await api('DELETE', `/api/admin/plugins/${id}`, { token: U.d.token });
    if (actId) await api('DELETE', `/api/admin/activities/${actId}`, { token: U.d.token });
    await sql(`DELETE FROM activity_access WHERE user_id = $1`, [U.b.id]);
  }
});

test('SDUI v2: taslak/yayın ayrımı, kademeli açılış, sürüm eşiği ve geri alma', { skip, timeout: 60000 }, async () => {
  const S = 'help';

  // Katalog: panel düzenleyicisi bileşenleri buradan öğrenir. İki yere yazılsaydı biri eskir
  // ve panel, sunucunun kabul etmeyeceği düzenler kaydettirmeye çalışırdı.
  const cat = await api('GET', '/api/admin/sdui2/catalog', { token: U.d.token });
  ok(cat, 'bileşen kataloğu');
  assert.ok(cat.body.components.listItem, 'listItem katalogda olmalı');
  assert.ok(cat.body.apiActions.includes('markAllRead'));
  status(await api('GET', '/api/admin/sdui2/catalog', { token: U.a.token }), 403, 'kullanıcı katalog göremez');

  // Göç boş yayınla geldi: uygulama hâlâ yerleşik ekranı çiziyor olmalı.
  const before = await api('GET', `/api/sdui/v2/${S}`, { token: U.a.token, headers: { 'x-app-version': '9.9.9' } });
  ok(before, 'ekran ucu');
  assert.equal(before.body.root, null, 'yayın yokken root null olmalı (yerleşik ekran çizilir)');

  // Taslak kaydetmek kullanıcıyı ETKİLEMEZ.
  const layout = { root: { type: 'column', children: [{ type: 'title', text: `Sınav ${tag}` }] } };
  ok(await api('PUT', `/api/admin/sdui2/screens/${S}/draft`, { token: U.d.token, body: { layout } }), 'taslak kaydı');
  const still = await api('GET', `/api/sdui/v2/${S}`, { token: U.a.token, headers: { 'x-app-version': '9.9.9' } });
  assert.equal(still.body.root, null, 'taslak kaydetmek yayınlamak DEĞİLDİR');

  // Şema reddi: izinli olmayan eylem kaydedilemez.
  status(await api('PUT', `/api/admin/sdui2/screens/${S}/draft`, {
    token: U.d.token,
    body: { layout: { root: { type: 'notice', text: 'x', action: { type: 'api', name: 'dropEverything' } } } },
  }), 400, 'izinli olmayan işlem reddedilmeli');
  status(await api('PUT', `/api/admin/sdui2/screens/${S}/draft`, {
    token: U.d.token, body: { layout: { root: { type: 'sunucu_kodu_calistir' } } },
  }), 400, 'bilinmeyen bileşen reddedilmeli');

  // Yayınla: varsayılan %1. "Yayınla" düğmesi "herkese ver" demek olmamalı.
  const pub = await api('POST', `/api/admin/sdui2/screens/${S}/publish`, { token: U.d.token, body: { rollout: 100, minApp: '2.148.0' } });
  ok(pub, 'yayın');
  assert.ok(pub.body.revision, 'sürüm özeti dönmeli');

  // Sürüm eşiği: eski uygulama ekranı ALMAZ.
  const old = await api('GET', `/api/sdui/v2/${S}`, { token: U.a.token, headers: { 'x-app-version': '2.100.0' } });
  assert.equal(old.body.root, null, 'eski sürüme ekran gönderilmemeli');

  // Yeni uygulama alır.
  const fresh = await api('GET', `/api/sdui/v2/${S}`, { token: U.a.token, headers: { 'x-app-version': '2.148.0' } });
  ok(fresh, 'yeni sürüm ekranı almalı');
  assert.equal(fresh.body.root.type, 'column');
  assert.equal(fresh.body.root.children[0].text, `Sınav ${tag}`);
  assert.equal(fresh.body.schemaVersion, 2);

  // Acil kapatma: yüzde 0 = anında herkesten kalkar.
  ok(await api('POST', `/api/admin/sdui2/screens/${S}/rollout`, { token: U.d.token, body: { rollout: 0 } }));
  const off = await api('GET', `/api/sdui/v2/${S}`, { token: U.a.token, headers: { 'x-app-version': '2.148.0' } });
  assert.equal(off.body.root, null, 'yüzde 0 ekranı kaldırmalı');

  // Geri alma: ikinci bir sürüm yayınla, sonra ilkine dön.
  ok(await api('PUT', `/api/admin/sdui2/screens/${S}/draft`, {
    token: U.d.token, body: { layout: { root: { type: 'column', children: [{ type: 'title', text: 'İKİNCİ' }] } } },
  }));
  ok(await api('POST', `/api/admin/sdui2/screens/${S}/publish`, { token: U.d.token, body: { rollout: 100, minApp: '0.0.0' } }));
  const second = await api('GET', `/api/sdui/v2/${S}`, { token: U.a.token, headers: { 'x-app-version': '2.148.0' } });
  assert.equal(second.body.root.children[0].text, 'İKİNCİ');

  const hist = await api('GET', `/api/admin/sdui2/screens/${S}/history`, { token: U.d.token });
  ok(hist, 'sürüm geçmişi');
  assert.ok(hist.body.versions.length >= 2, 'her yayın geçmişe yazılmalı');
  const first = hist.body.versions.find((v) => v.revision === pub.body.revision);
  assert.ok(first, 'ilk yayın geçmişte bulunmalı');

  ok(await api('POST', `/api/admin/sdui2/screens/${S}/rollback`, { token: U.d.token, body: { versionId: first.id } }), 'geri alma');
  const back = await api('GET', `/api/sdui/v2/${S}`, { token: U.a.token, headers: { 'x-app-version': '2.148.0' } });
  assert.equal(back.body.root.children[0].text, `Sınav ${tag}`, 'geri alma eski ekranı getirmeli');

  // Geri alma TASLAĞI DA eski sürümle değiştirmeli; yoksa sonraki "yayınla" hatayı geri getirir.
  const adminView = await api('GET', `/api/admin/sdui2/screens/${S}`, { token: U.d.token });
  ok(adminView);
  assert.equal(adminView.body.draft.root.children[0].text, `Sınav ${tag}`, 'geri alma taslağı da döndürmeli');
  assert.equal(adminView.body.dirty, false, 'geri almadan sonra yayınlanmamış değişiklik kalmamalı');

  // Yetki: kullanıcı yayınlayamaz.
  status(await api('POST', `/api/admin/sdui2/screens/${S}/publish`, { token: U.a.token }), 403, 'kullanıcı yayınlayamaz');
  status(await api('PUT', `/api/admin/sdui2/screens/${S}/draft`, { token: U.a.token, body: { layout } }), 403, 'kullanıcı taslak kaydedemez');
});

test('SDUI yuva ekranları (137): test panelinde yayınlanabilir, kullanıcı görür, geri alınınca yerleşik ekran döner', { skip, timeout: 60000 }, async () => {
  const SLOTS = ['events', 'family', 'settings', 'profile_sections', 'agency'];
  const V = { 'x-app-version': '2.163.7' };
  const saved = (await sql(`SELECT screen_id, draft, published, revision, rollout, min_app, published_at, published_by, note
                              FROM sdui_screens WHERE screen_id = ANY($1)`, [SLOTS])).rows;
  try {
    for (const S of SLOTS) {
      // Bugün: yayın yok → uygulama yerleşik ekranı çizer (yuva görünmez).
      const before = await api('GET', `/api/sdui/v2/${S}`, { token: U.a.token, headers: V });
      ok(before, `${S} ekran ucu`);
      assert.equal(before.body.root, null, `${S}: yayın yokken yerleşik ekran`);
      // Panel taslağı migration 137'den geldi.
      const adm = await api('GET', `/api/admin/sdui2/screens/${S}`, { token: U.d.token });
      ok(adm, `${S} panel görünümü`);
      const draft = adm.body.screen?.draft ?? adm.body.draft;
      assert.equal(draft?.screenId, S, `${S}: taslak migration 137'den`);
      // Test panelinde yayın (%100, en düşük sürüm 2.163.7): sunucu doğrulayıcısından geçer.
      ok(await api('POST', `/api/admin/sdui2/screens/${S}/publish`, { token: U.d.token, body: { rollout: 100, minApp: '2.163.7', note: 'e2e yuva' } }), `${S} yayın`);
      const fresh = await api('GET', `/api/admin/sdui2/screens/${S}`, { token: U.d.token });
      assert.equal(fresh.body.dirty, false, `${S}: yayından hemen sonra "yayınlanmamış değişiklik" görünmemeli`);
      const pub = await api('GET', `/api/sdui/v2/${S}`, { token: U.a.token, headers: V });
      ok(pub);
      assert.ok(pub.body.root?.children?.length > 0, `${S}: yayından sonra içerik geliyor`);
      assert.deepEqual(JSON.stringify(pub.body.root).includes('"openScreen"'), true, `${S}: eylemler korunur`);
      // Eski uygulama (en düşük sürümün altı) yayını ALMAZ, yerleşik ekranında kalır.
      const old = await api('GET', `/api/sdui/v2/${S}`, { token: U.a.token, headers: { 'x-app-version': '2.150.0' } });
      assert.equal(old.body.root, null, `${S}: eski sürüm yerleşik ekranda`);
      // Geri alma (panelde tek adım: oran 0) → herkes yerleşik ekrana döner.
      ok(await api('POST', `/api/admin/sdui2/screens/${S}/rollout`, { token: U.d.token, body: { rollout: 0 } }), `${S} geri al`);
      const off = await api('GET', `/api/sdui/v2/${S}`, { token: U.a.token, headers: V });
      assert.equal(off.body.root, null, `${S}: geri alınınca yerleşik ekran`);
    }
  } finally {
    // Test veritabanını yayın öncesine döndür (migration provası yayınsız yuva bekler).
    for (const r of saved) {
      await sql(`UPDATE sdui_screens SET draft = $2, published = $3, revision = $4, rollout = $5, min_app = $6, published_at = $7,
                        published_by = $8, note = $9 WHERE screen_id = $1`,
        [r.screen_id, r.draft, r.published, r.revision, r.rollout, r.min_app, r.published_at, r.published_by, r.note]);
    }
  }
});

test('ana bayi / alt bayi: aktarım Coin yaratmaz, yetki ve iki kat kuralı', { skip, timeout: 60000 }, async () => {
  // İki bayi: biri ana, biri alt. Sahipleri ayrı kullanıcılar, çünkü /api/dealer/* uçları
  // "bu kullanıcının bayisi" üzerinden çalışıyor.
  const anaOwner = await register('anabayi');
  const altOwner = await register('altbayi');
  const yabanciOwner = await register('yabancibayi');

  const mkDealer = async (name, ownerId) => {
    const r = await api('POST', '/api/admin/dealers', { token: U.d.token, body: { name: `${name} ${Date.now()}`, ownerUserId: ownerId } });
    status(r, 201);
    return r.body.dealer.id;
  };
  const anaId = await mkDealer('E2E Ana', anaOwner.id);
  const altId = await mkDealer('E2E Alt', altOwner.id);
  const yabanciId = await mkDealer('E2E Yabanci', yabanciOwner.id);

  // Ana bayiye stok.
  ok(await api('POST', `/api/admin/dealers/${anaId}/coins`, {
    token: U.d.token, body: { amount: '10000', description: 'e2e' }, headers: { 'Idempotency-Key': `e2e-sub-${Date.now()}` },
  }));

  // Bağ kurulmadan aktarım: alt bayi değil.
  status(await api('POST', `/api/dealer/subs/${altId}/transfer`, { token: anaOwner.token, body: { coins: '100' } }), 403, 'bağ yokken aktarım olmaz');

  // Yönetim alt bayiyi anaya bağlar.
  ok(await api('POST', `/api/admin/dealers/${altId}/parent`, { token: U.d.token, body: { parentDealerId: anaId } }), 'ana bayi atanır');
  status(await api('POST', `/api/admin/dealers/${altId}/parent`, { token: anaOwner.token, body: { parentDealerId: anaId } }), 403, 'bayi kendi kendine bağ kuramaz');

  // İKİ KAT KURALI: alt bayi, başka bir bayiye ana bayi olamaz.
  status(await api('POST', `/api/admin/dealers/${yabanciId}/parent`, { token: U.d.token, body: { parentDealerId: altId } }), 400, 'üç kat olmaz');
  // Alt bayisi olan bayi, kendisi alt bayi yapılamaz.
  status(await api('POST', `/api/admin/dealers/${anaId}/parent`, { token: U.d.token, body: { parentDealerId: yabanciId } }), 400, 'alt bayisi olan bayi alt bayi olamaz');

  // Liste.
  const subs = await api('GET', '/api/dealer/subs', { token: anaOwner.token });
  ok(subs, 'alt bayi listesi');
  assert.equal(subs.body.isSub, false);
  assert.ok(subs.body.subs.some((x) => x.id === altId), 'alt bayi listede');

  const totalBefore = (await sql(`SELECT SUM(coin_balance)::text AS t FROM dealer_accounts WHERE id = ANY($1)`, [[anaId, altId]])).rows[0].t;

  // Aktarım.
  const tr = await api('POST', `/api/dealer/subs/${altId}/transfer`, {
    token: anaOwner.token, body: { coins: '2500' }, headers: { 'Idempotency-Key': `e2e-tr-${Date.now()}` },
  });
  ok(tr, 'aktarım');
  assert.equal(tr.body.parentBalance, '7500');
  assert.equal(tr.body.subBalance, '2500');

  // EN ÖNEMLİSİ: toplam Coin değişmedi. Aktarım para yaratmıyor.
  const totalAfter = (await sql(`SELECT SUM(coin_balance)::text AS t FROM dealer_accounts WHERE id = ANY($1)`, [[anaId, altId]])).rows[0].t;
  assert.equal(totalAfter, totalBefore, 'aktarım toplam Coin miktarını değiştirmemeli');

  // İki tarafın defterine de yazıldı.
  const led = await sql(
    `SELECT type, coin_amount::text AS c FROM dealer_transactions WHERE dealer_id = ANY($1) AND type LIKE 'sub_transfer%' ORDER BY type`,
    [[anaId, altId]],
  );
  assert.deepEqual(led.rows.map((x) => `${x.type}:${x.c}`), ['sub_transfer_in:2500', 'sub_transfer_out:2500']);

  // Bakiyeden fazlası ve sıfır reddedilir.
  status(await api('POST', `/api/dealer/subs/${altId}/transfer`, { token: anaOwner.token, body: { coins: '99999' } }), 400, 'bakiyeden fazla');
  status(await api('POST', `/api/dealer/subs/${altId}/transfer`, { token: anaOwner.token, body: { coins: '0' } }), 400, 'sıfır aktarım');

  // Alt bayi kendi altına aktarım yapamaz ve alt bayi listesi boş gelir.
  const subView = await api('GET', '/api/dealer/subs', { token: altOwner.token });
  ok(subView);
  assert.equal(subView.body.isSub, true, 'alt bayi kendini alt bayi olarak görmeli');
  assert.deepEqual(subView.body.subs, [], 'alt bayinin alt bayisi olmaz');
  status(await api('POST', `/api/dealer/subs/${anaId}/transfer`, { token: altOwner.token, body: { coins: '10' } }), 403, 'alt bayi aktarım yapamaz');

  // Başka bir ana bayi, bu alt bayiye aktarım yapamaz.
  ok(await api('POST', `/api/admin/dealers/${yabanciId}/coins`, {
    token: U.d.token, body: { amount: '1000' }, headers: { 'Idempotency-Key': `e2e-y-${Date.now()}` },
  }));
  status(await api('POST', `/api/dealer/subs/${altId}/transfer`, { token: yabanciOwner.token, body: { coins: '10' } }), 403, 'başkasının alt bayisine aktarım olmaz');

  // Bağ kaldırılır: alt bayi yeniden ana bayi olur.
  ok(await api('POST', `/api/admin/dealers/${altId}/parent`, { token: U.d.token, body: { parentDealerId: null } }), 'bağ kaldırılır');
  const after = await api('GET', '/api/dealer/subs', { token: altOwner.token });
  assert.equal(after.body.isSub, false, 'bağ kalkınca ana bayi olur');
});

test('maaş aktarımı BİR KERE çalışır: ikinci çağrı kimseye iki kez para yazdırmaz', { skip, timeout: 60000 }, async () => {
  // Sahibinin en sert şartı: "1–3 aktarımı bir kere çalışmalı. Sistem yeniden başlasa ya da
  // işlem tekrarlansa bile yayıncıya iki defa dolar yazılmamalı." Burada bunu gerçek
  // veritabanıyla sınıyoruz: aynı dönemi iki kez aktarmaya çalışıyoruz.
  const host = await register('salaryonce');

  // Maaşın tek kapısı yayıncı sözleşmesi: davet kabul edilirken kendiliğinden onaylanır, burada doğrudan onaylatıyoruz.
  await acceptHostContract(host);

  // Kapanmış bir dönem ve bekleyen bir maaş özeti kuruyoruz.
  const pk = `e2e${Date.now() % 100000}`;
  const per = await sql(
    `INSERT INTO payout_periods(period_key, cycle, starts_at, ends_at) VALUES($1,'monthly', NOW() - INTERVAL '31 days', NOW() - INTERVAL '1 day') RETURNING id`,
    [pk],
  );
  const periodId = per.rows[0].id;
  await sql(
    `INSERT INTO host_statements(period_id, user_id, salary_cents, status) VALUES($1,$2,$3,'pending')`,
    [periodId, host.id, '12345'],
  );

  const cents = async () => (await sql(`SELECT usd_cents::text AS c FROM users WHERE id = $1`, [host.id])).rows[0].c;
  assert.equal(await cents(), '0', 'başlangıçta sıfır');

  // Birinci aktarım.
  const first = await api('POST', `/api/admin/salary-transfers/${pk}`, { token: U.d.token });
  ok(first, 'ilk aktarım');
  assert.equal(first.body.paidCount, 1);
  assert.equal(first.body.paidCents, '12345');
  assert.equal(await cents(), '12345', 'maaş dolar bakiyesine geçti');

  // İKİNCİ aktarım: hiçbir şey yapmamalı.
  const second = await api('POST', `/api/admin/salary-transfers/${pk}`, { token: U.d.token });
  ok(second, 'ikinci aktarım hata vermez');
  assert.equal(second.body.already, true, 'ikinci çağrı "zaten yapıldı" demeli');
  assert.equal(await cents(), '12345', 'BAKİYE DEĞİŞMEDİ — iki kez ödenmedi');

  // Üçüncü, dördüncü… hâlâ aynı.
  await api('POST', `/api/admin/salary-transfers/${pk}`, { token: U.d.token });
  await api('POST', `/api/admin/salary-transfers/${pk}`, { token: U.d.token });
  assert.equal(await cents(), '12345', 'tekrar tekrar çağırmak da bakiyeyi değiştirmiyor');

  // Özet 'paid' oldu ve defterde TEK kayıt var.
  const st = await sql(`SELECT status FROM host_statements WHERE period_id = $1 AND user_id = $2`, [periodId, host.id]);
  assert.equal(st.rows[0].status, 'paid');
  const ledger = await sql(`SELECT COUNT(*)::int AS n FROM usd_transactions WHERE user_id = $1 AND type = 'salary'`, [host.id]);
  assert.equal(ledger.rows[0].n, 1, 'dolar defterinde tek maaş kaydı olmalı');

  // Çalışma kaydı: panelde görünecek.
  const runs = await api('GET', '/api/admin/salary-transfers', { token: U.d.token });
  ok(runs);
  const mine = runs.body.runs.find((r) => r.periodKey === pk);
  assert.ok(mine, 'çalışma kaydı listelenir');
  assert.equal(mine.paidCount, 1);
  assert.equal(mine.trigger, 'manual');

  // Yetki: yayıncı kendi maaşını aktaramaz.
  status(await api('POST', `/api/admin/salary-transfers/${pk}`, { token: host.token }), 403, 'kullanıcı aktarım başlatamaz');
  status(await api('GET', '/api/admin/salary-transfers', { token: host.token }), 403, 'kullanıcı kayıtları göremez');
});

test('telefonu doğrulanmamış yayıncının maaşı ödenir (telefon maaş kapısı değil, K2)', { skip, timeout: 60000 }, async () => {
  const host = await register('salarynophone');
  // Telefon YOK. K2: telefon doğrulaması maaş kapısı DEĞİL (yalnızca nakit/USD çıkışında gerekir). Tek kapı sözleşmedir.
  await acceptHostContract(host);
  await sql(`UPDATE users SET phone = NULL, phone_verified_at = NULL WHERE id = $1`, [host.id]);

  const pk = `e2ep${Date.now() % 100000}`;
  const per = await sql(
    `INSERT INTO payout_periods(period_key, cycle, starts_at, ends_at) VALUES($1,'monthly', NOW() - INTERVAL '31 days', NOW() - INTERVAL '1 day') RETURNING id`,
    [pk],
  );
  await sql(`INSERT INTO host_statements(period_id, user_id, salary_cents, status) VALUES($1,$2,'5000','pending')`, [per.rows[0].id, host.id]);

  const out = await api('POST', `/api/admin/salary-transfers/${pk}`, { token: U.d.token });
  ok(out);
  assert.equal(out.body.paidCount, 1, 'telefon olmadan da ödendi (telefon maaş kapısı değil)');
  assert.equal(out.body.skippedCount, 0, 'atlanmadı');

  const st = await sql(`SELECT status, salary_cents::text AS c FROM host_statements WHERE period_id = $1`, [per.rows[0].id]);
  assert.equal(st.rows[0].status, 'paid', 'özet ödendi');
  assert.equal(st.rows[0].c, '5000', 'tutar korundu');
  assert.equal((await sql(`SELECT usd_cents::text AS c FROM users WHERE id = $1`, [host.id])).rows[0].c, '5000', 'maaş cüzdana yattı');
});

test('ay sonu: kota elması maaşa, kalan elmas 5:1 Coin\'e; kota dolmazsa maaş yok, hepsi Coin; otomatik kapanış; teşhis; bozdurma', { skip, timeout: 90000 }, async () => {
  // Sahibinin örneği: 290 bin elmas → 200 bin kota maaşa (15 $), kalan 90 bin → 18.000 Coin. 199 bin → maaş yok, 39.800 Coin.
  const owner = await register('meowner');
  const hA = await register('mehosta');
  const hB = await register('mehostb');
  const ag = await api('POST', '/api/admin/agencies', { token: U.d.token, body: { userId: owner.id, name: `AySonu ${tag}` } });
  status(ag, 201);
  const agId = ag.body.agency.id;
  for (const h of [hA, hB]) {
    const inv = await api('POST', `/api/agencies/${agId}/invite`, { token: owner.token, body: { userId: h.id } });
    status(inv, 201);
    ok(await api('POST', `/api/agency-requests/${inv.body.requestId}/respond`, { token: h.token, body: { accept: true } }));
  }
  const lv = (diamonds, s, a) => ({ diamonds, days: null, hours: 1, gameHours: 0, salary1Cents: s, salary2Cents: s, agencyCents: a });
  ok(await api('PUT', '/api/admin/pay-levels', { token: U.d.token, body: { levels: [lv('200000', '1500', '300'), lv('400000', '3000', '600')] } }));

  // Teşhis: K2 — telefon doğrulaması maaş kapısı DEĞİL, bu yüzden salaryStatus sebeplerinde telefon YER ALMAZ.
  // hA henüz kota elmasını doldurmadığından tek sebep kotadır. (Telefon yalnızca çekimde gerekir.)
  await sql(`UPDATE users SET phone = NULL, phone_verified_at = NULL WHERE id = $1`, [hA.id]);
  const diag = await api('GET', '/api/broadcaster/me', { token: hA.token });
  ok(diag);
  const codes = diag.body.broadcaster.salaryStatus.reasons.map((r) => r.code);
  assert.ok(!codes.includes('phone_missing'), `telefon artık maaş sebebi değil: ${codes}`);
  assert.ok(codes.includes('quota'), `kota sebebi: ${codes}`);
  const adiag = await api('GET', `/api/admin/payouts/salary-status/${hA.id}`, { token: U.d.token });
  ok(adiag);
  assert.deepEqual(adiag.body.reasons.map((r) => r.code), codes, 'panel aynı teşhisi görür');
  status(await api('GET', `/api/admin/payouts/salary-status/${hA.id}`, { token: hA.token }), 403, 'kullanıcı başkasının teşhisini göremez');
  // SMS kurulu değilken yönetici telefonu elle doğrular (denetim kaydıyla).
  status(await api('POST', `/api/admin/users/${hA.id}/phone-verify`, { token: U.d.token, body: { verified: true } }), 400, 'numara yokken doğrulanamaz');
  status(await api('POST', `/api/admin/users/${hA.id}/phone-verify`, { token: U.d.token, body: { phone: '12' } }), 400, 'geçersiz numara');
  const phoneA = `+90532${String(Date.now() % 10000000).padStart(7, '0')}`;
  ok(await api('POST', `/api/admin/users/${hA.id}/phone-verify`, { token: U.d.token, body: { verified: true, phone: phoneA } }));
  status(await api('POST', `/api/admin/users/${hA.id}/phone-verify`, { token: hA.token, body: { verified: true } }), 403);
  assert.ok((await sql(`SELECT phone_verified_at FROM users WHERE id = $1`, [hA.id])).rows[0].phone_verified_at, 'telefon doğrulandı');
  assert.equal((await sql(`SELECT COUNT(*)::int AS n FROM financial_audit_logs WHERE user_id = $1 AND action = 'phone_verify_manual'`, [hA.id])).rows[0].n, 1);
  await sql(`UPDATE users SET phone = $2, phone_verified_at = NOW() WHERE id = $1`, [hB.id, `+90533${String(Date.now() % 10000000).padStart(7, '0')}`]);

  // Geçmiş bir ay (başka testlerin kapattığı dönemlerle çakışmasın): 8 ay önce.
  const mid = new Date(Date.now() - 240 * 86400e3);
  const pk = `${mid.getUTCFullYear()}-${String(mid.getUTCMonth() + 1).padStart(2, '0')}`;
  const at = `${pk}-15T12:00:00Z`;
  await sql(`UPDATE broadcasters SET approved_at = $2::timestamptz - INTERVAL '20 days' WHERE user_id = ANY($1::uuid[])`, [[hA.id, hB.id], at]);
  const gift = async (h, amount, when) => {
    await sql(
      `INSERT INTO gift_transactions(room_id, sender_id, receiver_id, gift_id, quantity, coin_amount, receiver_agency_id, created_at) VALUES($1,$2,$3,$4,1,$5,$6,$7)`,
      [roomId, U.a.id, h.id, heart.id, String(amount), agId, when],
    );
    await sql(`UPDATE users SET diamonds = diamonds + $2 WHERE id = $1`, [h.id, String(amount)]);
  };
  for (const h of [hA, hB]) {
    await sql(`UPDATE users SET diamonds = 0, coins = 0 WHERE id = $1`, [h.id]);
    await sql(`INSERT INTO mic_sessions(user_id, room_id, started_at, ended_at) VALUES($1,$2,$3::timestamptz, $3::timestamptz + INTERVAL '2 hours')`, [h.id, roomId, at]);
  }
  await gift(hA, 290000, at);
  await gift(hB, 199000, at);
  await gift(hA, 1000, new Date()); // dönem BİTTİKTEN sonra gelen hediye: çevrilmez, yeni döneme kalır

  // Otomatik kapanış (yönetici tuşu yok): dönem bitişinden 10 dk sonra sunucu kendisi kapatır. Burada servis doğrudan çağrılır.
  process.env.DATABASE_URL = DB; process.env.DATABASE_SSL = 'false'; process.env.JWT_SECRET = env.JWT_SECRET; process.env.NODE_ENV = 'test';
  const { runAutoClose } = await import('../src/modules/wallet/period_autoclose.service.js');
  const { parsePeriodKey } = await import('../src/modules/payroll/settlement.service.js');
  const end = parsePeriodKey(pk).end;
  assert.equal((await runAutoClose({ now: new Date(end.getTime() + 60e3) })).skipped, 'bekleme', 'bitişten hemen sonra beklenir');
  const out = await runAutoClose({ now: new Date(end.getTime() + 11 * 60e3) });
  assert.equal(out.periodKey, pk, JSON.stringify(out));
  assert.equal((await runAutoClose({ now: new Date(end.getTime() + 20 * 60e3) })).skipped, 'kapalı dönem', 'ikinci kez kapanmaz');

  const st = async (h) => (await sql(
    `SELECT s.salary_cents::text AS cents, s.consumed_diamonds::text AS consumed, s.converted_diamonds::text AS cd, s.converted_coins::text AS cc, s.status
     FROM host_statements s JOIN payout_periods p ON p.id = s.period_id WHERE p.period_key = $1 AND s.user_id = $2`, [pk, h.id],
  )).rows[0];
  const a = await st(hA); const b = await st(hB);
  assert.deepEqual([a.cents, a.consumed, a.cd, a.cc], ['1500', '200000', '90000', '18000'], '290k: 200k maaşa, 90k → 18.000 Coin');
  assert.equal(a.status, 'paid', 'telefonu doğrulanmış yayıncının maaşı Fasulyeye yattı');
  assert.equal(await diamonds(hA), 1000n, 'dönemden sonra gelen 1000 elmas duruyor');
  assert.equal(await coins(hA), 18000n);
  assert.equal((await sql(`SELECT usd_cents::text AS c FROM users WHERE id = $1`, [hA.id])).rows[0].c, '1500', '15 Fasulye');
  assert.deepEqual([b.cents, b.consumed, b.cd, b.cc], ['0', '0', '199000', '39800'], '199k: kota dolmadı → maaş yok, hepsi Coin');
  assert.equal(await diamonds(hB), 0n);
  assert.equal(await coins(hB), 39800n);
  const wt = (await sql(`SELECT coin_amount::text AS c, diamond_amount::text AS d FROM wallet_transactions WHERE user_id = $1 AND transaction_type = 'diamond_exchange' AND reference_id = $2`, [hB.id, pk])).rows;
  assert.deepEqual(wt, [{ c: '39800', d: '-199000' }], 'Coin geçmişinde tek kayıt');
  const audit = (await sql(`SELECT metadata FROM financial_audit_logs WHERE action = 'payout_period_close' AND metadata->>'periodKey' = $1`, [pk])).rows[0].metadata;
  assert.ok(Number(audit.convertedUsers) >= 2);
  // Bildirim kapanıştan sonra arka planda yazılır (para işi bitmiştir): kısa süre beklenir.
  let note;
  for (let i = 0; i < 40 && !note; i++) {
    note = (await sql(`SELECT body FROM user_notifications WHERE user_id = $1 AND kind = 'salary_period' ORDER BY created_at DESC LIMIT 1`, [hA.id])).rows[0];
    if (!note) await sleep(100);
  }
  assert.match(note?.body ?? '', /18000 Coin/, 'yayıncıya bildirim');

  // Elmas bozdurma artık onaylı yayıncıya da açık (5/1).
  const ex = await api('POST', '/api/me/diamonds/exchange', { token: hA.token, body: { diamonds: 500 } });
  ok(ex, 'yayıncı bozdurabilir');
  assert.equal(ex.body.exchangedCoins, '100');
  assert.equal(await diamonds(hA), 500n);

  // Ay içi: kota kadar elmas bakiyede yoksa (bozdurulduysa) maaş yok, teşhis sebebini söyler.
  await sql(`UPDATE users SET diamonds = 0 WHERE id = $1`, [hB.id]);
  await gift(hB, 250000, new Date());
  await sql(`INSERT INTO mic_sessions(user_id, room_id, started_at, ended_at) VALUES($1,$2,NOW() - INTERVAL '3 hours', NOW() - INTERVAL '1 hour')`, [hB.id, roomId]);
  ok(await api('POST', '/api/me/diamonds/exchange', { token: hB.token, body: { diamonds: 100000 } }));
  const d2 = await api('GET', '/api/broadcaster/me', { token: hB.token });
  const r2 = d2.body.broadcaster.salaryStatus;
  assert.equal(r2.estimatedCents, '0', 'bozdurulan elmas kotaya sayılmaz');
  assert.ok(r2.reasons.some((r) => r.code === 'balance_short'), JSON.stringify(r2.reasons));

  ok(await api('POST', '/api/admin/pay-levels/reset', { token: U.d.token }));
});

test('bayilik v2: otomatik ödeme (havale teyidi, PayTR bildirimi, USDT zinciri), teşvik, gelir-gider, 5 dk iptal, web yükleme', { skip, timeout: 120000 }, async () => {
  const owner = await register('bayi2');
  const buyer = await register('bayi2alici');
  const mk = await api('POST', '/api/admin/dealers', { token: U.d.token, body: { name: `Bayi2 ${Date.now()}`, ownerUserId: owner.id } });
  status(mk, 201);
  const dealerId = mk.body.dealer.id;
  ok(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: {
    payBankEnabled: true, payBankInfo: 'Banka: E2E Bank\nIBAN: TR00 0000 0000 0000 0000 0000 00\nAlıcı: TR Live', payPaytrEnabled: true, payUsdtEnabled: true, payUsdtRateKurus: 4200,
  } }));
  // Teşvik: paket bonusu 10.000, kademe (bu ay ≥ 2.000 TL → %3), bayi kampanyası %5.
  const shop0 = await api('GET', '/api/admin/dealer-shop', { token: U.d.token });
  const p480 = shop0.body.packages.find((p) => p.code === 'Y_480K');
  // Migration 164 bayi fiyatını web −%8'e çeker (2.700 TL); aşağıdaki gelir-gider hesabı 2.500 TL üzerinden kurulu.
  assert.equal(Number(p480.priceTry), 2700, 'bayi fiyatı web fiyatının %8 altı');
  ok(await api('PUT', '/api/admin/dealer-shop/packages/Y_480K', { token: U.d.token, body: { ...p480, priceTry: 2500, bonusCoins: '10000' } }));
  status(await api('PUT', '/api/admin/dealer-shop/packages/Y_480K', { token: U.d.token, body: { ...p480, bonusCoins: '300000' } }), 400, 'bonus paketin yarısını geçemez');
  ok(await api('PUT', '/api/admin/payments/tiers', { token: U.d.token, body: { tiers: [{ name: 'Taban', minTry: '0', bonusBps: 0 }, { name: 'Test', minTry: '2000', bonusBps: 300 }] } }));
  status(await api('PUT', '/api/admin/payments/tiers', { token: U.d.token, body: { tiers: [{ name: 'A', minTry: '0', bonusBps: 500 }, { name: 'B', minTry: '10', bonusBps: 100 }] } }), 400, 'üst kademe düşük olamaz');
  const camp = await api('POST', '/api/admin/payments/campaigns', { token: U.d.token, body: {
    title: 'E2E Kampanya', appliesTo: 'dealer', bonusBps: 500, startsAt: new Date(Date.now() - 60e3).toISOString(), endsAt: new Date(Date.now() + 3600e3).toISOString() } });
  status(camp, 201);
  status(await api('GET', '/api/admin/payments/incentives', { token: owner.token }), 403, 'bayi teşvik ayarını göremez');

  const shop = await api('GET', '/api/dealer/shop', { token: owner.token });
  ok(shop);
  const item = shop.body.packages.find((p) => p.code === 'Y_480K');
  assert.equal(item.bonusCoins, String(10000 + 14400 + 24000), JSON.stringify(item.bonus));
  assert.equal(item.totalCoins, '528400');
  assert.deepEqual(shop.body.providers.map((p) => p.id).sort(), ['bank', 'paytr', 'usdt_trc20']);
  status(await api('GET', '/api/dealer/shop', { token: buyer.token }), 403, 'bayi olmayan mağazayı göremez');
  // Google Play sürümü uygulama içinden Play dışı ödemeyle stok alamaz; web paneli (başlıksız) alabilir.
  const play = { 'X-App-Channel': 'play', 'X-App-Lang': 'en' };
  const pShop = await api('GET', '/api/dealer/shop', { token: owner.token, headers: play });
  status(pShop, 403, 'Play sürümünde stok mağazası kapalı');
  assert.equal(pShop.body.message, 'Stock purchases are not available in this app version.');
  status(await api('POST', '/api/dealer/orders', { token: owner.token, headers: play, body: { packageCode: 'Y_480K', provider: 'bank' } }), 403, 'Play sürümünde sipariş açılmaz');
  status(await api('GET', '/api/dealer/topup-packages', { token: owner.token, headers: play }), 403);
  // Google'ın ödeme seçimi programı açık ve panelde işaretli ülke: Play sürümünde de stok alımı görünür.
  const meTr = await api('GET', '/api/dealer/me', { token: owner.token, headers: { ...play, 'X-Play-Country': 'TR' } });
  assert.equal(meTr.body.stockPurchase, false, 'Türkiye listede değil');
  status(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: { altBillingCountries: 'us, gb,US' } }), 200);
  const cfgNow = await api('GET', '/api/admin/app-config', { token: U.d.token });
  assert.equal((cfgNow.body.config ?? cfgNow.body).altBillingCountries, 'US,GB', 'ülke kodları düzenlenir');
  status(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: { altBillingCountries: 'Türkiye' } }), 400, 'geçersiz ülke kodu');
  status(await api('GET', '/api/dealer/shop', { token: owner.token, headers: { ...play, 'X-Play-Country': 'US' } }), 403, 'program kapalıyken ABD de kapalı');
  ok(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: { altBillingEnabled: true } }));
  ok(await api('GET', '/api/dealer/shop', { token: owner.token, headers: { ...play, 'X-Play-Country': 'US' } }), 'ABD: izinli');
  const meUs = await api('GET', '/api/dealer/me', { token: owner.token, headers: { ...play, 'X-Play-Country': 'US' } });
  assert.equal(meUs.body.stockPurchase, true);
  status(await api('GET', '/api/dealer/shop', { token: owner.token, headers: { ...play, 'X-Play-Country': 'TR' } }), 403, 'Türkiye: kapalı');
  status(await api('GET', '/api/dealer/shop', { token: owner.token, headers: play }), 403, 'ülkesi bilinmeyen: kapalı');
  ok(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: { altBillingEnabled: false, altBillingCountries: '' } }));
  assert.equal((await api('GET', '/api/dealer/me', { token: owner.token })).body.stockPurchase, true, 'web paneli her zaman');

  // 1) Havale: sipariş açılır, Coin YOK; yönetici dekontu teyit edince stok + bonus + maliyet.
  const o1 = await api('POST', '/api/dealer/orders', { token: owner.token, body: { packageCode: 'Y_480K', provider: 'bank' } });
  status(o1, 201);
  assert.equal(o1.body.order.pay.type, 'bank');
  assert.equal(o1.body.order.amount, '2500.00');
  const bal = async () => BigInt((await sql(`SELECT coin_balance FROM dealer_accounts WHERE id = $1`, [dealerId])).rows[0].coin_balance);
  assert.equal(await bal(), 0n, 'ödeme teyit edilmeden stok yok');
  status(await api('POST', `/api/admin/payments/orders/${o1.body.order.orderNo}/confirm`, { token: owner.token, body: { reference: 'X' } }), 403);
  ok(await api('POST', `/api/admin/payments/orders/${o1.body.order.orderNo}/confirm`, { token: U.d.token, body: { reference: `DEKONT-${tag}` } }));
  assert.equal(await bal(), 528400n);
  assert.equal(Number((await sql(`SELECT stock_cost_try FROM dealer_accounts WHERE id = $1`, [dealerId])).rows[0].stock_cost_try), 2500);
  status(await api('POST', `/api/admin/payments/orders/${o1.body.order.orderNo}/confirm`, { token: U.d.token, body: { reference: 'BASKA' } }), 409, 'ikinci teyit yok');
  const o2 = await api('POST', '/api/dealer/orders', { token: owner.token, body: { packageCode: 'Y_480K', provider: 'bank' } });
  status(await api('POST', `/api/admin/payments/orders/${o2.body.order.orderNo}/confirm`, { token: U.d.token, body: { reference: `DEKONT-${tag}` } }), 409, 'aynı dekont iki siparişe sayılmaz');
  assert.equal(await bal(), 528400n);
  ok(await api('POST', `/api/admin/payments/orders/${o2.body.order.orderNo}/cancel`, { token: U.d.token, body: { note: 'e2e' } }));
  const tx1 = await sql(`SELECT type, coin_amount::text AS c FROM dealer_transactions WHERE dealer_id = $1 ORDER BY type`, [dealerId]);
  assert.deepEqual(tx1.rows.map((r) => [r.type, r.c]), [['bonus', '48400'], ['stock_purchase', '480000']]);

  // 2) Satış bedeliyle satış → gelir-gider: 132.100 Coin'in maliyeti 2500 × 132100 / 528400 = 625 TL; 800 TL'ye satıldı → 175 TL kâr.
  ok(await api('POST', '/api/dealer/sell', { token: owner.token, body: { userId: buyer.id, amount: '132100', priceTry: '800' }, headers: { 'Idempotency-Key': crypto0.randomUUID() } }));
  status(await api('POST', '/api/dealer/sell', { token: owner.token, body: { userId: buyer.id, amount: '1', priceTry: '-3' }, headers: { 'Idempotency-Key': crypto0.randomUUID() } }), 400);
  const fin = await api('GET', '/api/dealer/finance', { token: owner.token });
  ok(fin);
  assert.deepEqual([fin.body.revenueTry, fin.body.cogsTry, fin.body.profitTry, fin.body.marginBps], ['800.00', '625.00', '175.00', 2187]);
  assert.equal(fin.body.spentTry, '2500.00');
  assert.equal(fin.body.bonusCoins, '48400');
  assert.equal(fin.body.stock.coins, '396300');
  assert.equal(fin.body.stock.costTry, '1875.00');

  // 3) "5 dakika sonra" satış iptal edilir: Coin ve maliyeti stoka döner, alıcıya geçmez.
  const sch = await api('POST', '/api/dealer/sell', { token: owner.token, body: { userId: buyer.id, amount: '1000', delayMinutes: 5 }, headers: { 'Idempotency-Key': crypto0.randomUUID() } });
  ok(sch);
  assert.equal(await bal(), 395300n);
  const buyerCoins = await coins(buyer);
  ok(await api('POST', `/api/dealer/transactions/${sch.body.transactionId}/cancel`, { token: owner.token }));
  status(await api('POST', `/api/dealer/transactions/${sch.body.transactionId}/cancel`, { token: owner.token }), 409, 'iki kez iptal yok');
  assert.equal(await bal(), 396300n);
  assert.equal(await coins(buyer), buyerCoins);
  assert.equal((await api('GET', '/api/dealer/finance', { token: owner.token })).body.stock.costTry, '1875.00', 'iptalde maliyet geri döndü');

  // 4) PayTR bildirimi: imza yanlışsa Coin yok; doğruysa bir kere.
  const crypto = await import('node:crypto');
  const pno = `TR${'P'.repeat(10)}${String(Date.now()).slice(-6)}`;
  await sql(
    `INSERT INTO payment_orders(order_no, kind, user_id, package_code, coins, bonus_coins, price_try, amount_minor, currency, provider, expires_at)
     VALUES($1,'user',$2,'x',7000,0,42.99,4299,'TRY','paytr',NOW() + INTERVAL '30 minutes')`, [pno, buyer.id]);
  const sign = (st, amount) => crypto.createHmac('sha256', 'e2e-paytr-key').update(`${pno}e2e-paytr-salt${st}${amount}`).digest('base64');
  const cb = (body) => fetch(`${BASE}/pay/callback/paytr`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });
  const bad = await cb({ merchant_oid: pno, status: 'success', total_amount: '4299', payment_amount: '4299', hash: 'sahte' });
  assert.equal(bad.status, 400);
  const c0 = await coins(buyer);
  const good = { merchant_oid: pno, status: 'success', total_amount: '4299', payment_amount: '4299', hash: sign('success', '4299') };
  const r1 = await cb(good);
  assert.equal(await r1.text(), 'OK');
  assert.equal(await coins(buyer), c0 + 7000n);
  assert.equal(await (await cb(good)).text(), 'OK', 'tekrar bildirim de OK');
  assert.equal(await coins(buyer), c0 + 7000n, 'tekrar bildirim çift yazmaz');
  const wt = await sql(`SELECT COUNT(*)::int AS n FROM wallet_transactions WHERE user_id = $1 AND transaction_type = 'web_topup' AND reference_id = $2`, [buyer.id, pno]);
  assert.equal(wt.rows[0].n, 1);

  // 5) Web yükleme sayfası + USDT: ID ile alıcı görünür, sipariş tutarı benzersiz; zincirde aynı tutar görülünce Coin yazılır.
  const page = await fetch(`${BASE}/pay`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Çevrimiçi Yükleme/);
  const pub = (await sql(`SELECT public_id FROM users WHERE id = $1`, [buyer.id])).rows[0].public_id;
  const web = async (method, p, body, session) => {
    const r = await fetch(`${BASE}/pay/api/${p}`, { method, headers: { 'Content-Type': 'application/json', ...(session ? { 'X-Pay-Session': session } : {}) }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  assert.equal((await web('POST', 'orders', { publicId: pub, packageId: 'x', provider: 'usdt_trc20' })).status, 401, 'girişsiz sipariş açılmaz');
  assert.equal((await web('POST', 'code', { publicId: '99999999999' })).status, 404);
  assert.equal((await web('POST', 'code', { publicId: pub })).status, 200);
  const team = await api('GET', '/api/announcements?kind=team', { token: buyer.token });
  const code = /^(\d{6}) /.exec(team.body.announcements[0].text)[1]; // kod uygulamadaki "TR Live Ekibi" sohbetine düşer
  const login = await web('POST', 'login', { publicId: pub, code });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const meWeb = (await web('GET', 'me', null, login.body.token)).body;
  assert.equal(meWeb.user.publicId, pub);
  const pk = (await web('GET', 'config')).body.packages[0];
  const ou = (await web('POST', 'orders', { packageId: pk.id, provider: 'usdt_trc20' }, login.body.token)).body;
  assert.equal(ou.order.pay.type, 'crypto', JSON.stringify(ou));
  const micro = BigInt(ou.order.amount.replace('.', ''));
  process.env.DATABASE_URL = DB; process.env.DATABASE_SSL = 'false'; process.env.JWT_SECRET = env.JWT_SECRET; process.env.NODE_ENV = 'test';
  process.env.USDT_TRC20_ADDRESS = env.USDT_TRC20_ADDRESS;
  const { runUsdtWatcher } = await import('../src/modules/payments/payments.service.js');
  const { USDT_TRC20_CONTRACT } = await import('../src/modules/payments/payments.rules.js');
  const chain = (value, id) => ({ transaction_id: id, from: 'TSENDER', to: env.USDT_TRC20_ADDRESS, value: String(value), block_timestamp: Date.now(),
    token_info: { address: USDT_TRC20_CONTRACT, decimals: 6 } });
  const fake = (list) => async () => ({ ok: true, json: async () => ({ data: list }) });
  const c1 = await coins(buyer);
  const w1 = await runUsdtWatcher({ fetchImpl: fake([chain(micro + 1n, 'c'.repeat(64)), chain(micro, 'd'.repeat(64))]) });
  assert.equal(w1.credited, 1, JSON.stringify(w1));
  assert.equal(await coins(buyer), c1 + BigInt(pk.coins) + BigInt(pk.bonusCoins));
  const w2 = await runUsdtWatcher({ fetchImpl: fake([chain(micro, 'd'.repeat(64))]) });
  assert.equal(w2.credited, 0);
  assert.equal(await coins(buyer), c1 + BigInt(pk.coins) + BigInt(pk.bonusCoins), 'aynı işlem iki kez sayılmaz');
  const st = await (await fetch(`${BASE}/pay/api/orders/${ou.order.orderNo}`)).json();
  assert.equal(st.order.status, 'paid');
  const um = await api('GET', '/api/admin/payments/unmatched', { token: U.d.token });
  assert.ok(um.body.events.some((e) => e.data.txid === 'c'.repeat(64)), 'tutarı tutmayan transfer yönetime düşer');
  const list = await api('GET', `/api/admin/payments/orders?q=${ou.order.orderNo}`, { token: U.d.token });
  assert.equal(list.body.orders[0].providerRef, 'd'.repeat(64));
  ok(await api('GET', '/api/admin/payments/status', { token: U.d.token }));

  // Geri al: sonraki testler etkilenmesin.
  ok(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: { payBankEnabled: false, payPaytrEnabled: false, payUsdtEnabled: false } }));
  ok(await api('DELETE', `/api/admin/payments/campaigns/${camp.body.id}`, { token: U.d.token }));
});

test('bayi API v1: anahtar, yükleme, tekrar güvenliği, IP, günlük sınır, iptal; Fasulye başkasına kuru', { skip, timeout: 60000 }, async () => {
  const owner = await register('apibayi');
  const cust = await register('apimusteri');
  const mk = await api('POST', '/api/admin/dealers', { token: U.d.token, body: { name: `API Bayi ${Date.now()}`, ownerUserId: owner.id } });
  status(mk, 201);
  const dealerId = mk.body.dealer.id;
  ok(await api('POST', `/api/admin/dealers/${dealerId}/coins`, { token: U.d.token, body: { amount: '1000000' }, headers: { 'Idempotency-Key': crypto0.randomUUID() } }));
  status(await api('POST', '/api/dealer/api-keys', { token: owner.token, body: { label: 'site' } }), 403, 'yönetim açmadan anahtar yok');
  status(await api('POST', `/api/admin/dealers/${dealerId}/update`, { token: owner.token, body: { apiEnabled: true } }), 403);
  ok(await api('POST', `/api/admin/dealers/${dealerId}/update`, { token: U.d.token, body: { apiEnabled: true } }));
  status(await api('POST', '/api/dealer/api-keys', { token: owner.token, body: { ipAllow: 'example.com' } }), 400, 'geçersiz IP');
  const k1 = await api('POST', '/api/dealer/api-keys', { token: owner.token, body: { label: 'site', ipAllow: '127.0.0.1, ::1', dailyLimit: '500000' } });
  status(k1, 201);
  const key = k1.body.key;
  assert.match(key, /^trk_[A-Za-z0-9]{8}_[A-Za-z0-9]{40}$/);
  const list = await api('GET', '/api/dealer/api-keys', { token: owner.token });
  assert.equal(JSON.stringify(list.body).includes(key), false, 'anahtarın tamamı bir daha gösterilmez');
  const stored = (await sql(`SELECT secret_hash FROM dealer_api_keys WHERE dealer_id = $1`, [dealerId])).rows[0].secret_hash;
  assert.notEqual(stored, key);

  const call = (method, p, body, k = key) => api(method, `/dealer-api/v1${p}`, { body, headers: { Authorization: `Bearer ${k}`, 'X-App-Version': '' } });
  status(await api('GET', '/dealer-api/v1/me'), 401);
  status(await call('GET', '/me', undefined, `${key.slice(0, -1)}${key.endsWith('Z') ? 'Y' : 'Z'}`), 401, 'yanlış anahtar');
  const me = await call('GET', '/me');
  ok(me);
  assert.equal(me.body.balance, '1000000');
  const pub = (await sql(`SELECT public_id FROM users WHERE id = $1`, [cust.id])).rows[0].public_id;
  const ownPub = (await sql(`SELECT public_id FROM users WHERE id = $1`, [owner.id])).rows[0].public_id;
  const lk = await call('GET', `/users/${pub}`);
  assert.equal(lk.body.user.userId, pub);
  status(await call('GET', '/users/99999999999'), 404);

  const c0 = await coins(cust);
  const r1 = await call('POST', '/recharges', { clientOrderId: 'SIP-1', userId: pub, coins: '200000', priceTry: '1000' });
  status(r1, 201);
  assert.equal(r1.body.recharge.status, 'completed');
  assert.equal(r1.body.balance, '800000');
  assert.equal(await coins(cust), c0 + 200000n);
  const again = await call('POST', '/recharges', { clientOrderId: 'SIP-1', userId: pub, coins: '200000', priceTry: '1000' });
  status(again, 200);
  assert.equal(again.body.replay, true);
  assert.equal(await coins(cust), c0 + 200000n, 'aynı sipariş no iki kez yüklemez');
  status(await call('POST', '/recharges', { clientOrderId: 'SIP-1', userId: pub, coins: '1' }), 409, 'aynı no farklı miktar');
  status(await call('POST', '/recharges', { clientOrderId: 'SIP-own', userId: ownPub, coins: '1' }), 400, 'kendine API yüklemesi yok');
  status(await call('POST', '/recharges', { clientOrderId: 'bad id!', userId: pub, coins: '1' }), 400);
  // Günlük sınır 500.000: 200.000 kullanıldı, 400.000 daha aşar.
  const over = await call('POST', '/recharges', { clientOrderId: 'SIP-2', userId: pub, coins: '400000' });
  status(over, 429);
  assert.equal(over.body.error.code, 'rate_limited');
  assert.equal((await call('GET', '/recharges/SIP-2')).status, 404, 'reddedilen sipariş kaydı kalmaz');
  // 5 dakika sonra geçiş: iptal edilir, stoğa döner.
  const sch = await call('POST', '/recharges', { clientOrderId: 'SIP-3', userId: pub, coins: '1000', delayMinutes: 5 });
  status(sch, 201);
  assert.equal(sch.body.recharge.status, 'scheduled');
  const can = await call('POST', '/recharges/SIP-3/cancel');
  ok(can);
  assert.equal(can.body.recharge.status, 'cancelled');
  assert.equal(can.body.balance, '800000');
  status(await call('POST', '/recharges/SIP-3/cancel'), 409);
  assert.equal((await call('GET', '/recharges')).body.recharges.length, 2);
  // Dolar ölçüsü: finans raporunda API satış bedeli görünür.
  assert.equal((await api('GET', '/api/dealer/finance', { token: owner.token })).body.revenueTry, '1000.00');

  // IP kısıtı: yalnızca 10.9.9.9'a izinli anahtar bu sunucudan (127.0.0.1) reddedilir.
  const k2 = await api('POST', '/api/dealer/api-keys', { token: owner.token, body: { ipAllow: '10.9.9.9' } });
  const ipr = await call('GET', '/me', undefined, k2.body.key);
  status(ipr, 403);
  assert.equal(ipr.body.error.code, 'ip_not_allowed');
  // İptal edilen anahtar çalışmaz; yönetim API'yi kapatınca da.
  ok(await api('DELETE', `/api/dealer/api-keys/${k1.body.apiKey.id}`, { token: owner.token }));
  status(await call('GET', '/me'), 401);
  const k3 = await api('POST', '/api/dealer/api-keys', { token: owner.token, body: {} });
  ok(await call('GET', '/me', undefined, k3.body.key));
  ok(await api('POST', `/api/admin/dealers/${dealerId}/update`, { token: U.d.token, body: { apiEnabled: false } }));
  const off = await call('GET', '/me', undefined, k3.body.key);
  status(off, 403);
  assert.equal(off.body.error.code, 'api_disabled');
  const docs = await fetch(`${BASE}/dealer-api/docs`);
  assert.equal(docs.status, 200);
  assert.match(await docs.text(), /clientOrderId/);

  // Fasulye → başkasına Coin gönderme kuru ayrı (YoHo "Diğerleri için"); 0 iken kendine kuruyla aynı.
  const cfg = await api('GET', '/api/usd/me', { token: owner.token });
  assert.equal(cfg.body.settings.sendCoinsPerUsd, cfg.body.settings.exchangeCoinsPerUsd);
  ok(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: { usdCoinsPerUsdOthers: 4400 } }));
  assert.equal((await api('GET', '/api/usd/me', { token: owner.token })).body.settings.sendCoinsPerUsd, '4400');
  status(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: { usdCoinsPerUsdOthers: 50000 } }), 400, 'para döngüsü koruması');
  ok(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: { usdCoinsPerUsdOthers: 0 } }));
});

test('web panel bağlantıları: yönetim bağlantısı yalnızca süper yöneticiye, ayrı uçtan ve denetim kaydıyla', { skip, timeout: 30000 }, async () => {
  const r = await api('GET', '/api/admin/panel-links/admin', { token: U.d.token });
  ok(r);
  assert.equal(r.body.admin, 'https://e2e.example/AdminGate0123456789abcdefABCDEF');
  const links = await api('GET', '/api/admin/panel-links', { token: U.d.token });
  assert.equal(links.body.dealer, 'https://e2e.example/DealerGate0123456789abcdefAB');
  assert.equal(JSON.stringify(links.body).includes('AdminGate'), false, 'kopyalama kutusu yönetim bağlantısını göstermez');
  status(await api('GET', '/api/admin/panel-links/admin', { token: U.a.token }), 403, 'normal kullanıcı alamaz');
  const n = (await sql(`SELECT COUNT(*)::int AS n FROM financial_audit_logs WHERE action = 'panel_link_admin_view' AND admin_id = $1`, [U.d.id])).rows[0].n;
  assert.ok(n >= 1, 'bakış denetim kaydına yazılır');
});

test('Fasulye 24 saatlik dışarı gönderim sınırı (F-05): başkasına / bayiye / çekim toplamı; kendine çevirme serbest', { skip, timeout: 30000 }, async () => {
  const a = await register('dislimit');
  const b = await register('dislimitb');
  await sql(`UPDATE users SET usd_cents = 10000 WHERE id = $1`, [a.id]);
  ok(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: { usdDailyOutCents: 1500 } }));
  const send = (cents) => api('POST', '/api/usd/coin-exchanges', { token: a.token, body: { amountCents: cents, targetUserId: b.id }, headers: { 'Idempotency-Key': crypto0.randomUUID() } });
  ok(await send(1000), 'sınır içinde');
  const over = await send(1000);
  status(over, 429, 'sınır aşılır');
  assert.match(over.body.message, /kalan: 5 Fasulye/);
  assert.equal((await sql(`SELECT usd_cents::text AS c FROM users WHERE id = $1`, [a.id])).rows[0].c, '9000', 'reddedilen gönderim bakiyeden düşmedi');
  ok(await api('POST', '/api/usd/coin-exchanges', { token: a.token, body: { amountCents: 5000 }, headers: { 'Idempotency-Key': crypto0.randomUUID() } }), 'kendine çevirme sınıra sayılmaz');
  assert.equal((await sql(`SELECT usd_cents::text AS c FROM users WHERE id = $1`, [a.id])).rows[0].c, '4000');
  ok(await send(500), 'kalan 5 Fasulye gönderilebilir');
  ok(await api('PUT', '/api/admin/app-config', { token: U.d.token, body: { usdDailyOutCents: 500000 } }));
});

test('izin matrisi (K-03): her /api/admin ucu misafire 401, normal kullanıcıya 403', { skip, timeout: 180000 }, async () => {
  // Uçlar KAYNAKTAN çıkarılır: app.js'teki /api/admin bağlamaları + bağlı yönlendiricinin dosyasındaki tanımlar (genel yönetim
  // yönlendiricisinin alt dosyaları dahil). Yeni eklenen ve korumasız kalan bir yönetim ucu bu testi kırar.
  const src = (p) => fs.readFileSync(path.join(dir, 'src', p), 'utf8');
  const app = src('app.js');
  const imports = new Map(); // yerel ad -> { file, exportName }
  for (const m of app.matchAll(/import \{([^}]+)\} from '\.\/([^']+)';/g)) {
    for (const part of m[1].split(',')) {
      const [exp, local] = part.trim().split(/\s+as\s+/);
      if (exp) imports.set((local ?? exp).trim(), { file: m[2], exportName: exp.trim() });
    }
  }
  const routesOf = (file, exportName) => {
    const s = src(file);
    const out = [];
    for (const m of s.matchAll(new RegExp(`\\b${exportName}\\.(get|post|put|patch|delete)\\(\\s*'([^']+)'`, 'g'))) out.push([m[1].toUpperCase(), m[2]]);
    return { s, out };
  };
  const targets = [];
  for (const m of app.matchAll(/app\.use\('(\/api\/admin[^']*)',\s*(\w+)\)/g)) {
    const imp = imports.get(m[2]);
    assert.ok(imp, `içe aktarım bulunamadı: ${m[2]}`);
    const { s, out } = routesOf(imp.file, imp.exportName);
    for (const [meth, p] of out) targets.push([meth, m[1] + (p === '/' ? '' : p)]);
    // Genel yönetim yönlendiricisi alt dosyaları router.use(xRouter) ile bağlar.
    for (const u of s.matchAll(/^router\.use\((\w+Router)\);/gm)) {
      const im = [...s.matchAll(/import \{([^}]+)\} from '\.\/([^']+)';/g)]
        .map((x) => ({ names: x[1].split(',').map((y) => y.trim().split(/\s+as\s+/)), file: x[2] }))
        .find((x) => x.names.some((n) => (n[1] ?? n[0]) === u[1]));
      if (!im) continue;
      const pair = im.names.find((n) => (n[1] ?? n[0]) === u[1]);
      const subFile = path.join(path.dirname(imp.file), im.file);
      for (const [meth, p] of routesOf(subFile, pair[0]).out) targets.push([meth, m[1] + p]);
    }
  }
  assert.ok(targets.length > 150, `yalnızca ${targets.length} yönetim ucu bulundu; ayrıştırma bozulmuş olabilir`);
  const uuid0 = '00000000-0000-4000-8000-000000000000';
  const open = [];
  for (const [meth, p0] of targets) {
    const p = p0.replace(/:[A-Za-z_]+/g, uuid0);
    const anon = await api(meth, p, { body: meth === 'GET' ? undefined : {} });
    if (anon.status !== 401) open.push(`${meth} ${p0} misafir → ${anon.status}`);
    const user = await api(meth, p, { token: U.a.token, body: meth === 'GET' ? undefined : {} });
    if (user.status !== 403) open.push(`${meth} ${p0} normal kullanıcı → ${user.status}`);
  }
  assert.deepEqual(open, [], `korumasız yönetim ucu:\n${open.join('\n')}`);
  console.log(`izin matrisi: ${targets.length} yönetim ucu × 2 rol denetlendi`);
});

// Sözleşme metinleri uygulamayla birlikte gelir ve sunucu açılışında yayımlanır; yönetici kendi metnini yayımlayabilir (silinemez).
test('sözleşme: hazır metinler, yönetici sürümü, işlemle birlikte kabul, panelde tek dokunuş, değiştirilemez kayıt, kapılar', { skip, timeout: 60000 }, async () => {
  const host = await register('soz_y');
  const dealerOwner = await register('soz_b');
  const owner = await register('soz_s');
  await sql(`INSERT INTO broadcasters(user_id, status, approved_at) VALUES($1, 'approved', NOW())`, [host.id]);
  const dealer = await api('POST', '/api/admin/dealers', { token: U.d.token, body: { name: `Sözleşme Bayi ${Date.now()}`, ownerUserId: dealerOwner.id } });
  status(dealer, 201);
  const ag = (await sql(`INSERT INTO agencies(name, owner_id, status, approved_at) VALUES($1, $2, 'active', NOW()) RETURNING id`, [`Sözleşme Ajans ${Date.now()}`, owner.id])).rows[0].id;

  // Hazır metinler sunucu açılışında yayımlandı: dört tür de hazır, yayıncı henüz onaylamadı.
  const builtin = (await sql(`SELECT kind, version FROM contract_templates WHERE builtin ORDER BY kind`)).rows;
  assert.deepEqual(builtin.map((t) => t.kind), ['agency', 'broadcaster', 'dealer', 'invite']);
  const st = await api('GET', '/api/contracts', { token: host.token });
  ok(st);
  const own = st.body.contracts.find((c) => c.kind === 'broadcaster');
  assert.deepEqual([own.required, own.accepted, own.upToDate], [true, null, false]);
  const tr = await api('GET', '/api/contracts/broadcaster', { token: host.token });
  assert.equal(tr.body.title, 'Canlı Yayıncı Katılım Hizmet Sözleşmesi');

  // Yayımlama: yalnızca süper yönetici; [KARAR] notlu metin reddedilir; sürüm tekrarlanamaz; metin değiştirilemez.
  const V = '90.0'; // yöneticinin sürümü
  const body = `# Deneme Yayıncı Sözleşmesi\n\nMADDE 1 – Taraflar ve konu. Bu metin uçtan uca test içindir; Türkçe karakterler: ğüşıöç İĞÜŞÖÇ.\n\n${'Madde metni. '.repeat(20)}`;
  status(await api('POST', '/api/admin/contracts/templates', { token: host.token, body: { kind: 'broadcaster', version: V, body } }), 403);
  status(await api('POST', '/api/admin/contracts/templates', { token: U.d.token, body: { kind: 'broadcaster', version: V, body: `${body}\n[KARAR: doldur]` } }), 400, 'karar notu');
  const pub = await api('POST', '/api/admin/contracts/templates', { token: U.d.token, body: { kind: 'broadcaster', version: V, body } });
  status(pub, 201);
  status(await api('POST', '/api/admin/contracts/templates', { token: U.d.token, body: { kind: 'broadcaster', version: V, body } }), 409, 'aynı sürüm');
  await assert.rejects(sql(`UPDATE contract_templates SET body = 'değişti' WHERE id = $1`, [pub.body.template.id]), /değiştirilemez/);
  await assert.rejects(sql(`DELETE FROM contract_templates WHERE id = $1`, [pub.body.template.id]), /değiştirilemez/);
  assert.match((await api('GET', '/api/admin/contracts/templates', { token: U.d.token })).body.drafts.dealer, /COIN DEALER AGREEMENT/, 'taslaklar sunucuda');

  // K1: işlemle birlikte OTOMATİK kabul — ajans sahibi kendini yayıncı ekler. Bloke eden 428 YOK: işlem başarılı olur ve
  // sözleşme AYNI işlemde (via='self_join') otomatik kaydedilir. Kullanıcı metni yalnızca isterse görür.
  const join = await api('POST', `/api/agencies/${ag}/self-join`, { token: owner.token, body: { device: { platform: 'android' } } });
  ok(join, 'onay ekranı olmadan yayıncı olundu (otomatik kabul)');
  assert.equal((await sql(`SELECT COUNT(*)::int AS n FROM broadcasters WHERE user_id = $1 AND status = 'approved'`, [owner.id])).rows[0].n, 1, 'yayıncılık aynı işlemde başladı');
  const viaJoin = (await sql(`SELECT method, via, version, kind FROM contract_acceptances WHERE user_id = $1`, [owner.id])).rows;
  assert.deepEqual(viaJoin, [{ method: 'clickwrap', via: 'self_join', version: V, kind: 'broadcaster' }], 'yayıncılıkla aynı işlemde otomatik kayıt');

  // Onaylamamış yayıncı "bekleyenler"de ve maaş kapısı kapalı; panelden tek dokunuşla kabul edince açılır.
  const payable = async () => (await sql(
    `SELECT (NOT EXISTS (SELECT 1 FROM contract_templates ct WHERE ct.kind = 'broadcaster')
            OR EXISTS (SELECT 1 FROM contract_acceptances ca WHERE ca.user_id = $1 AND ca.kind = 'broadcaster')) AS ok`, [host.id])).rows[0].ok;
  assert.ok((await api('GET', '/api/admin/contracts/pending?kind=broadcaster', { token: U.d.token })).body.users.some((u) => u.id === host.id));
  assert.equal(await payable(), false, 'onaysız yayıncıya maaş yatmaz');
  const view = await api('GET', '/api/contracts/broadcaster', { token: host.token });
  ok(view);
  assert.equal(view.body.method, 'clickwrap');
  assert.match(view.body.text, new RegExp(host.username));
  status(await api('POST', '/api/contracts/broadcaster/accept', { token: host.token, body: { sha256: '0'.repeat(64) } }), 409, 'metin değişmiş');
  status(await api('POST', '/api/contracts/dealer/accept', { token: host.token, body: { sha256: view.body.sha256 } }), 404, 'taraf olmadığı sözleşme');
  const acc = await api('POST', '/api/contracts/broadcaster/accept', { token: host.token, body: { sha256: view.body.sha256, device: { platform: 'android' } } });
  status(acc, 201);
  assert.match(acc.body.contractNo, /^YAY-\d{6}$/);
  const again = await api('POST', '/api/contracts/broadcaster/accept', { token: host.token, body: { sha256: view.body.sha256 } });
  assert.equal(again.body.already, true, 'aynı sürüm ikinci kez kaydedilmez');
  assert.equal(await payable(), true, 'kabulden sonra maaş kapısı açık');
  assert.ok(!(await api('GET', '/api/admin/contracts/pending?kind=broadcaster', { token: U.d.token })).body.users.some((u) => u.id === host.id));

  // Kayıt değiştirilemez; gösterilen metnin özeti kayıtlı.
  await assert.rejects(sql(`UPDATE contract_acceptances SET ip = '1.1.1.1' WHERE id = $1`, [acc.body.id]), /değiştirilemez/);
  await assert.rejects(sql(`DELETE FROM contract_acceptances WHERE id = $1`, [acc.body.id]), /değiştirilemez/);
  await assert.rejects(sql(`TRUNCATE contract_acceptances`), /değiştirilemez/);
  const rec = (await sql(`SELECT rendered_sha256, method, via, ip, party FROM contract_acceptances WHERE id = $1`, [acc.body.id])).rows[0];
  assert.equal(rec.rendered_sha256, view.body.sha256);
  assert.equal(rec.method, 'clickwrap');
  assert.equal(rec.via, 'panel');
  assert.equal(rec.party.username, host.username);
  const list = await api('GET', `/api/admin/contracts/acceptances?q=${acc.body.contractNo}`, { token: U.d.token });
  assert.equal(list.body.acceptances[0]?.contractNo, acc.body.contractNo);
  assert.equal(list.body.acceptances[0]?.via, 'panel');

  // Yönetici kendi metnini yayımladıysa sunucu yeniden açılınca hazır metin onun yerine geçmez.
  const { publishBuiltinTemplates } = await import('../src/modules/contracts/contracts.service.js');
  assert.deepEqual(await publishBuiltinTemplates(sql), [], 'hazır metin ikinci kez yayımlanmaz');
  assert.equal((await api('GET', '/api/contracts/broadcaster', { token: host.token })).body.version, V, 'yöneticinin metni geçerli kalır');

  // K1: bayi paneli kapısı da bloke etmez. İlk açılış BAŞARILI olur ve sözleşme otomatik
  // kaydedilir (via='auto_dealer'); kullanıcı metni yalnızca isterse görür.
  ok(await api('POST', '/api/admin/contracts/templates', { token: U.d.token, body: { kind: 'dealer', version: V, body: body.replace('Yayıncı', 'Bayilik') } }));
  const dealerFirst = await api('GET', '/api/dealer/me', { token: dealerOwner.token });
  ok(dealerFirst, 'bayi paneli ilk açılışta açık (otomatik kabul)');
  const dealerAcc = (await sql(`SELECT method, via, kind FROM contract_acceptances WHERE user_id = $1 AND kind = 'dealer'`, [dealerOwner.id])).rows;
  assert.deepEqual(dealerAcc, [{ method: 'clickwrap', via: 'auto_dealer', kind: 'dealer' }], 'ilk açılışta otomatik bayi sözleşmesi kaydı');
  assert.equal((await api('GET', '/api/contracts', { token: dealerOwner.token })).body.contracts.find((c) => c.kind === 'dealer').upToDate, true, 'kayıt sonrası güncel');
  // Metni isteyen görebilir; tekrar açmak yeni kayıt oluşturmaz (idempotent).
  const dv = await api('GET', '/api/contracts/dealer', { token: dealerOwner.token });
  assert.match(dv.body.text, /Dealer level: Main Dealer/);
  ok(await api('GET', '/api/dealer/me', { token: dealerOwner.token }));
  assert.equal((await sql(`SELECT COUNT(*)::int AS n FROM contract_acceptances WHERE user_id = $1 AND kind = 'dealer'`, [dealerOwner.id])).rows[0].n, 1, 'tek kayıt (idempotent)');
  assert.notEqual((await api('GET', '/api/dealer/me', { token: host.token })).status, 428, 'kapı yalnızca tarafı etkiler');
});

test('Google Play Coin satışı: yapılandırma yokken kapalı, yönetici ürün kimliği bağlar, jeton biçimi denetlenir', { skip, timeout: 30000 }, async () => {
  const p = await api('GET', '/api/billing/play/products', { token: U.a.token });
  ok(p);
  assert.equal(p.body.enabled, false, 'servis hesabı yokken kapalı');
  assert.equal(p.body.accountTag.length, 64);
  status(await api('POST', '/api/billing/play/verify', { token: U.a.token, body: { productId: 'Kötü Ürün', purchaseToken: 'x'.repeat(30) } }), 400);
  status(await api('POST', '/api/billing/play/verify', { token: U.a.token, body: { productId: 'coins_7000', purchaseToken: 'kisa' } }), 400);
  // Yönetici: pakete Play ürün kimliği + ek Coin bağlar; aynı kimlik ikinci pakete verilemez.
  const pk = (await api('GET', '/api/admin/coin-packages', { token: U.d.token })).body.packages;
  assert.ok(pk.length >= 2);
  ok(await api('POST', `/api/admin/coin-packages/${pk[0].id}/play`, { token: U.d.token, body: { playProductId: 'coins_e2e', bonusCoins: '100' } }));
  status(await api('POST', `/api/admin/coin-packages/${pk[1].id}/play`, { token: U.d.token, body: { playProductId: 'coins_e2e' } }), 409);
  status(await api('POST', `/api/admin/coin-packages/${pk[1].id}/play`, { token: U.d.token, body: { playProductId: 'Boşluklu ad' } }), 400);
  const after = (await api('GET', '/api/admin/coin-packages', { token: U.d.token })).body.packages.find((x) => x.id === pk[0].id);
  assert.equal(after.playProductId, 'coins_e2e');
  assert.equal(after.bonusCoins, '100');
  status(await api('POST', `/api/admin/coin-packages/${pk[0].id}/play`, { token: U.a.token, body: { playProductId: 'x' } }), 403);
  ok(await api('POST', `/api/admin/coin-packages/${pk[0].id}/play`, { token: U.d.token, body: { playProductId: '' } }), 'kimlik silinebilir');
});

test('ülke sekmeleri: en çok odası olan ülkeler ve ülke süzgeci', { skip, timeout: 30000 }, async () => {
  await sql(`UPDATE users SET country_code = 'DE' WHERE id = (SELECT owner_id FROM rooms WHERE is_active = TRUE AND is_hidden = FALSE LIMIT 1)`);
  const c = await api('GET', '/api/rooms/countries');
  ok(c);
  assert.ok(c.body.countries.some((x) => x.code === 'DE' && x.rooms >= 1), 'DE listede');
  const de = await api('GET', '/api/rooms?country=de', { token: U.a.token });
  ok(de);
  assert.ok(de.body.rooms.length >= 1);
  const none = await api('GET', '/api/rooms?country=ZZ', { token: U.a.token });
  assert.equal(none.body.rooms.length, 0, 'odası olmayan ülke boş');
  const all = await api('GET', '/api/rooms', { token: U.a.token });
  assert.ok(all.body.rooms.length >= de.body.rooms.length, 'Global süzgeçsiz');
});

test('Paket 1: Coin, Fasulye, bayi stoğu ve ekonomi ayarları yalnızca işletme sahibinde; owner hesabı korumalı', { skip, timeout: 60000 }, async () => {
  const adm = await register('noadm');
  const target = await register('otgt');
  await sql(`UPDATE users SET system_role = 'admin' WHERE id = $1`, [adm.id]);
  await elevate(adm);
  const perms = await api('GET', '/api/admin/me/permissions', { token: adm.token });
  ok(perms);
  assert.equal(perms.body.owner, false);
  const before = await coins(target);
  const key = () => ({ 'Idempotency-Key': crypto0.randomUUID() });
  // Owner olmayan yönetici: Coin, Fasulye, bayi stoğu, ekonomi ayarı, Coin paketi, maaş tablosu → 403
  status(await api('POST', `/api/admin/users/${target.id}/coins`, { token: adm.token, body: { amount: 10, reason: 'x' }, headers: key() }), 403, 'yönetici Coin üretemez');
  status(await api('POST', '/api/admin/usd/adjust', { token: adm.token, body: { userId: target.id, amountCents: 100, note: 'x' }, headers: key() }), 403, 'yönetici Fasulye yazamaz');
  status(await api('PUT', '/api/admin/app-config', { token: adm.token, body: { luckyRtpBps: 5500 } }), 403, 'yönetici ekonomi ayarı değiştiremez');
  status(await api('PUT', '/api/admin/app-config', { token: adm.token, body: { payBankInfo: 'IBAN TR00 baska hesap' } }), 403, 'yönetici havale bilgisini değiştiremez');
  ok(await api('PUT', '/api/admin/app-config', { token: adm.token, body: { roomNotice: 'Paket 1 duyurusu' } }), 'ekonomi dışı ayar serbest');
  status(await api('POST', '/api/admin/coin-packages', { token: adm.token, body: { coins: '1000', priceCents: '100' } }), 403, 'yönetici Coin paketi ekleyemez');
  assert.equal(await coins(target), before, 'bakiye değişmedi');
  const denied = await sql(`SELECT action FROM financial_audit_logs WHERE admin_id = $1`, [adm.id]);
  assert.ok(denied.rows.filter((r) => /denied/.test(r.action)).length >= 4, 'reddedilenler denetim kaydında');
  // Owner (2FA'lı): Coin yükleyebilir
  // Owner özel Coin üretimi uygulamadan yapılamaz (409); panel yolunu taklit edip yüklüyoruz.
  status(await api('POST', `/api/admin/users/${target.id}/coins`, { token: U.d.token, body: { amount: 10, reason: 'owner' }, headers: key() }), 409, 'owner özel Coin uygulamadan yapılamaz, panelden');
  await ownerMintUser(target.id, 10);
  assert.equal(await coins(target), before + 10n);
  // Owner'ın 2FA'sız oturumu (eski token) owner işlemi yapamaz
  const plain = await api('POST', '/api/auth/login', { body: { username: U.d.username, password: 'sifre123', totpCode: codeFor(U.d.totpSecret, Math.floor(Date.now() / 30000)) } });
  ok(plain, 'cihazsız giriş');
  const r = await api('POST', `/api/admin/users/${target.id}/coins`, { token: plain.body.token, body: { amount: 1 }, headers: key() });
  status(r, 403, 'cihazsız (oturumsuz) token ayrıcalıklı değil');
  assert.equal(r.body.code, 'mfa_required');
  // Owner hesabı korumalı: başka yönetici owner'ı yasaklayamaz / adını değiştiremez
  status(await api('POST', `/api/admin/users/${U.d.id}/ban`, { token: adm.token, body: { hours: 1, reason: 'x' } }), 403, 'owner yasaklanamaz');
  status(await api('POST', `/api/admin/users/${U.d.id}/display-name`, { token: adm.token, body: { displayName: 'Ele gecti' } }), 403, 'owner adı değiştirilemez');
  // 2FA kapatma denetim kaydına yazılır
  const off = await api('POST', '/api/auth/2fa/disable', { token: adm.token, body: { code: codeFor(adm.totpSecret, Math.floor(Date.now() / 30000)) } });
  ok(off, '2FA kapatma');
  assert.ok((await sql(`SELECT 1 FROM financial_audit_logs WHERE user_id = $1 AND action = 'mfa_disabled'`, [adm.id])).rowCount === 1);
  status(await api('GET', '/api/admin/app-config', { token: adm.token }), 403, '2FA kapanınca yönetici işlemleri kapanır');
});

// Denetim (2.163.7): haftalık etkinlik Coin ödülü, kazanana otomatik yazılan YENİ Coin'dir (Coin üretimi). Owner olmayan
// yönetici bunu 100.000.000'a kadar ayarlayabiliyordu; checkinCoins gibi yalnız owner'a bağlandı. WIP/eşya ödülü serbest.
test('Haftalık etkinlik Coin ödülü yalnızca işletme sahibinde (WIP/eşya ödülü yöneticide serbest)', { skip, timeout: 60000 }, async () => {
  const adm = await register('evadm');
  await sql(`UPDATE users SET system_role = 'admin' WHERE id = $1`, [adm.id]);
  await elevate(adm);
  const orig = (await sql(`SELECT rewards, rules FROM weekly_event_config WHERE kind = 'queen'`)).rows[0];
  const wipOnly = { 1: [{ type: 'wip', level: 2, days: 5 }], 2: [], 3: [] };
  const withCoins = { 1: [{ type: 'wip', level: 2, days: 5 }, { type: 'coins', amount: 5000 }], 2: [], 3: [] };
  try {
    ok(await api('PUT', '/api/admin/weekly-events/queen', { token: adm.token, body: { rewards: wipOnly } }), 'yönetici WIP ödülünü değiştirebilir');
    status(await api('PUT', '/api/admin/weekly-events/queen', { token: adm.token, body: { rewards: withCoins } }), 403, 'yönetici Coin ödülü ekleyemez');
    const after = (await sql(`SELECT rewards FROM weekly_event_config WHERE kind = 'queen'`)).rows[0].rewards;
    assert.deepEqual(after['1'].filter((r) => r.type === 'coins'), [], 'reddedilen Coin ödülü yazılmadı');
    assert.equal((await sql(`SELECT 1 FROM financial_audit_logs WHERE admin_id = $1 AND action = 'owner_event_coins_denied'`, [adm.id])).rowCount, 1, 'red denetim kaydında');
    // Owner (2FA'lı) Coin ödülü koyabilir; yönetici sonra Coin'e dokunmadan diğer alanları değiştirebilir, Coin'i değiştiremez.
    ok(await api('PUT', '/api/admin/weekly-events/queen', { token: U.d.token, body: { rewards: withCoins } }), 'owner Coin ödülü koyabilir');
    // Migration 135: uygulama katmanı atlanıp doğrudan SQL ile (işaretsiz) yazılsa da veritabanı reddeder.
    await assert.rejects(() => sql(`UPDATE weekly_event_config SET rewards = $1 WHERE kind = 'queen'`, [JSON.stringify(wipOnly)]),
      (e) => e.code === '42501' && /event_prize_guard/.test(e.message), 'DB koruması işaretsiz Coin ödülü değişikliğini reddeder');
    ok(await api('PUT', '/api/admin/weekly-events/queen', { token: adm.token, body: { rewards: withCoins, rules: 'Denetim kuralı' } }), 'Coin ödülü aynen gönderilirse yönetici reddedilmez');
    ok(await api('PUT', '/api/admin/weekly-events/queen', { token: adm.token, body: { enabled: true } }), 'ödüle dokunmayan değişiklik serbest');
    status(await api('PUT', '/api/admin/weekly-events/queen', { token: adm.token, body: { rewards: { ...withCoins, 1: [{ type: 'coins', amount: 50000000 }] } } }), 403, 'yönetici Coin ödülünü artıramaz');
    status(await api('PUT', '/api/admin/weekly-events/queen', { token: adm.token, body: { rewards: wipOnly } }), 403, 'yönetici Coin ödülünü kaldıramaz da (owner kararı)');
  } finally {
    await ownerSql(`UPDATE weekly_event_config SET rewards = $1, rules = $2 WHERE kind = 'queen'`, [JSON.stringify(orig.rewards), orig.rules]);
  }
});

// Denetim (2.163.7): basım bütçesi listesi 2.163.1'den beri SQL söz dizimi hatası veriyordu (WHERE, JOIN'den önce).
test('Basım bütçeleri listesi açılır; owner gizli türleri listede yok', { skip, timeout: 30000 }, async () => {
  const r = await api('GET', '/api/admin/finance/budgets', { token: U.d.token });
  ok(r, 'bütçe listesi');
  assert.ok(Array.isArray(r.body.budgets) && r.body.budgets.length > 0, 'bütçe kartları geldi');
  assert.deepEqual(r.body.budgets.filter((b) => b.key.startsWith('owner_')), [], 'owner_ türleri gizli');
});

test('bayrak temizliği (migration 140 + 161): eski bayraklar ve kalıcı özelliklerin anahtarları yok', { skip, timeout: 30000 }, async () => {
  const keys = (await sql(`SELECT key FROM feature_flags`)).rows.map((r) => r.key);
  for (const gone of ['webview_games', 'game_sdk_v2', 'asset_bundles', 'music_media_path', 'game_center', 'room_rocket', 'sdui_home']) assert.ok(!keys.includes(gone), `${gone} silinmiş olmalı`);
  const cfg = await api('GET', '/api/app/config', { token: U.a.token });
  for (const gone of ['webview_games', 'game_sdk_v2', 'asset_bundles', 'music_media_path', 'game_center', 'sdui_home']) assert.equal(cfg.body.flags?.[gone], undefined, `${gone} uygulamaya gitmez`);
  ok(await api('GET', '/api/game-center/catalog', { token: U.a.token }), 'Game Center anahtarsız açık');
  for (const key of ['music_media_path', 'game_center', 'room_rocket', 'sdui_home']) {
    const audit = (await sql(`SELECT 1 FROM feature_flag_audit WHERE action = 'delete' AND admin_id IS NULL AND key = $1`, [key])).rowCount;
    assert.ok(audit >= 1, `${key} silme denetim kaydına yazıldı`);
  }
});

test('hibrit modül kapısı: bayrak yokken açık, panelden kapatılır (503), izinli kullanıcıya açılır, geri alınır', { skip, timeout: 30000 }, async () => {
  const K = 'module_leaderboards';
  const path = '/api/leaderboards?type=senders&period=weekly';
  await sql(`DELETE FROM feature_flags WHERE key = $1`, [K]);
  ok(await api('GET', path, { token: U.a.token }), 'bayrak yokken modül AÇIK (geriye uyum)');
  try {
    ok(await api('PUT', `/api/admin/flags/${K}`, { token: U.d.token, body: { enabled: false, rolloutPercent: 0, description: 'e2e' } }), 'kapat');
    const off = await api('GET', path, { token: U.a.token });
    assert.equal(off.status, 503);
    assert.equal(off.body.code, 'module_disabled');
    // Kademeli: yalnız izinli kullanıcıya açık, diğerine kapalı.
    ok(await api('PUT', `/api/admin/flags/${K}`, { token: U.d.token, body: { allowUserIds: [U.b.id] } }), 'izinli liste');
    ok(await api('GET', path, { token: U.b.token }), 'izinli kullanıcı geçer');
    assert.equal((await api('GET', path, { token: U.a.token })).status, 503, 'diğer kullanıcı kapalı');
    // Kapı yalnız kendi modülünü etkiler; çekirdek uçlar etkilenmez.
    ok(await api('GET', '/api/me', { token: U.a.token }), 'çekirdek uç etkilenmez');
    ok(await api('PUT', `/api/admin/flags/${K}`, { token: U.d.token, body: { enabled: true, rolloutPercent: 100, allowUserIds: [] } }), 'aç');
    ok(await api('GET', path, { token: U.a.token }), 'yeniden açıldı');
    // Geri alma: bayrak satırı silinince (önbellek 10 sn) varsayılan AÇIK davranışa döner.
    ok(await api('PUT', `/api/admin/flags/${K}`, { token: U.d.token, body: { enabled: false, rolloutPercent: 0 } }), 'yeniden kapat');
    assert.equal((await api('GET', path, { token: U.a.token })).status, 503);
  } finally {
    await sql(`DELETE FROM feature_flags WHERE key = $1`, [K]);
  }
  await new Promise((r) => setTimeout(r, 10500)); // bayrak önbelleği (10 sn) dolsun
  ok(await api('GET', path, { token: U.a.token }), 'bayrak silinince modül açık');
});

// Konu 1 (geri dönüş güvenliği): mali işlem koruması VERİTABANINDA. Eski sürüm (2.160.0) owner işaretini bilmez; o sürüme
// dönülse bile owner dışında hiç kimse — hatta işareti koymayan kod — Coin üretemez. Burada işaretsiz (eski sürümün yaptığı
// gibi) doğrudan ekleme denenir ve veritabanı reddetmeli. İşaret owner için set edilince geçmeli.
test('Konu 1: Coin üretimi veritabanında owner işaretine bağlı (eski sürüme dönülse de korunur)', { skip, timeout: 30000 }, async () => {
  const t = await register('gtgt');
  // Eski sürümün / işareti koymayan kodun yaptığı: düz INSERT. finance_guard reddetmeli.
  await assert.rejects(
    sql(`INSERT INTO wallet_transactions(user_id, transaction_type, coin_amount, description) VALUES($1,'admin_adjustment',1000,'eski surum')`, [t.id]),
    /finance_guard|yalnızca işletme sahibinin/,
    'işaretsiz Coin üretimi reddedilmeli (eski sürüm / rol dışı)',
  );
  // Bütçe basımı da (event_prize/system_test) aynı korumada.
  await assert.rejects(
    sql(`INSERT INTO wallet_transactions(user_id, transaction_type, coin_amount, description) VALUES($1,'system_test',1000,'x')`, [t.id]),
    /finance_guard/, 'işaretsiz bütçe basımı reddedilmeli',
  );
  // Bayi stok ve Fasulye düzeltme defterleri de korumalı.
  const dres = await api('POST', '/api/admin/dealers', { token: U.d.token, body: { name: `Guard ${Date.now()}`, ownerUserId: t.id } });
  const did = dres.body.dealer.id;
  await assert.rejects(
    sql(`INSERT INTO dealer_transactions(dealer_id, type, coin_amount, description, cost_try) VALUES($1,'credit',1000,'x',0)`, [did]),
    /finance_guard/, 'işaretsiz bayi stok yüklemesi reddedilmeli',
  );
  // Gerçek owner akışı (requireOwner → işaret) GEÇER: API ile Coin yükleme çalışıyor (zaten Paket 1 testinde), burada bayi stoğu.
  ok(await api('POST', `/api/admin/dealers/${did}/coins`, { token: U.d.token, body: { amount: 500 }, headers: { 'Idempotency-Key': crypto0.randomUUID() } }), 'owner bayi stoğu yükler');
  // Owner'ın mali işlemi (dealer_credit) DB'de var ama yönetim denetim listesinde GÖRÜNMEZ (owner'a özel gizleme).
  assert.equal((await sql(`SELECT count(*)::int AS n FROM financial_audit_logs WHERE action='dealer_credit' AND admin_id=$1`, [U.d.id])).rows[0].n >= 1, true, 'dealer_credit DB kaydı var');
  const acts = await api('GET', '/api/admin/actions?scope=staff&limit=300', { token: U.d.token });
  ok(acts);
  assert.ok(!acts.body.actions.some((x) => x.action === 'dealer_credit'), 'owner dealer_credit denetim listesinde görünmez');
  // Owner'ın MALİ OLMAYAN işlemi (sohbet kısıtı) denetim listesinde görünür (gizleme yalnızca mali işlemlere özel).
  ok(await api('POST', `/api/admin/users/${t.id}/chat-restriction`, { token: U.d.token, body: { minutes: 5 } }), 'owner sohbet kısıtı uygular');
  const acts2 = await api('GET', '/api/admin/actions?scope=staff&limit=300', { token: U.d.token });
  assert.ok(acts2.body.actions.some((x) => x.action === 'chat_restriction'), 'owner moderasyon işlemi görünür');
  // Normal hediye (korumasız tür) işaretsiz çalışır: koruma yalnızca üretim/mali işlemleri kapsar.
  await assert.doesNotReject(
    sql(`INSERT INTO wallet_transactions(user_id, transaction_type, coin_amount, description) VALUES($1,'gift_sent',-10,'hediye')`, [t.id]),
    'normal hediye defteri etkilenmez',
  );
});

// Konu 3 (ayrı finans bağlantısı): yalnızca E2E_DB_ROLES=1. Uygulama rolü (trlive_app) finance_actor'ı taklit etse bile
// HİÇBİR mali kaydı yazamaz; yalnızca ayrı trlive_finance bağlantısı yazabilir. Doğrudan PostgreSQL rol testi.
test('Konu 3: mali kayıtları yalnızca ayrı finans bağlantısı yazabilir (trlive_app taklit etse de yazamaz)', { skip: skip || (process.env.E2E_DB_ROLES === '1' ? false : 'yalnızca E2E_DB_ROLES=1'), timeout: 30000 }, async () => {
  const t = await register('finx');
  const o = U.d.id; // owner (finance_owners'ta)
  // 1) trlive_app: finance_actor'ı owner yapıp her mali türü basmayı dene → hepsi reddedilmeli
  const app = new pg.Pool({ connectionString: APP_DB });
  const tryMint = async (q, params) => {
    const c = await app.connect();
    try { await c.query('BEGIN'); await c.query(`SELECT set_config('trlive.finance_actor',$1,true)`, [o]); await c.query(q, params); await c.query('COMMIT'); return 'OK'; }
    catch (e) { await c.query('ROLLBACK'); return e.message; } finally { c.release(); }
  };
  for (const [q, p] of [
    [`INSERT INTO wallet_transactions(user_id,transaction_type,coin_amount,description) VALUES($1,'owner_adjust',9,'x')`, [t.id]],
    [`INSERT INTO wallet_transactions(user_id,transaction_type,coin_amount,description) VALUES($1,'system_test',9,'x')`, [t.id]],
    [`INSERT INTO usd_transactions(user_id,type,amount_cents,balance_after) VALUES($1,'admin_adjust',9,9)`, [t.id]],
  ]) {
    const r = await tryMint(q, p);
    assert.match(r, /finance_guard|permission denied/, `trlive_app mint yazamamalı: ${q.slice(0, 40)}`);
  }
  await app.end();
  // 2) trlive_finance: aynı işlemi yapabilmeli
  const fin = new pg.Pool({ connectionString: FIN_DB });
  const c = await fin.connect();
  try {
    await c.query('BEGIN'); await c.query(`SELECT set_config('trlive.finance_actor',$1,true)`, [o]);
    await c.query(`INSERT INTO wallet_transactions(user_id,transaction_type,coin_amount,description) VALUES($1,'owner_adjust',9,'finok')`, [t.id]);
    await c.query('COMMIT');
  } finally { c.release(); }
  await fin.end();
  assert.equal((await sql(`SELECT count(*)::int AS n FROM wallet_transactions WHERE user_id=$1 AND description='finok'`, [t.id])).rows[0].n, 1, 'trlive_finance mint yazabildi');
  // 3) trlive_app, trlive_finance rolüne geçemez
  const app2 = new pg.Pool({ connectionString: APP_DB });
  await assert.rejects(app2.query('SET ROLE trlive_finance'), /permission denied/, 'trlive_app finance rolüne geçemez');
  await app2.end();
});

test('Bayi etkinlik / promosyon ödülü: yalnızca owner, bayi ID ile, haftalık 10.000.000 Coin sınırı', { skip, timeout: 60000 }, async () => {
  const o1 = await register('prb1');
  const o2 = await register('prb2');
  const mk = async (u) => (await api('POST', '/api/admin/dealers', { token: U.d.token, body: { name: `Promo ${u.username} ${Date.now()}`, ownerUserId: u.id } })).body.dealer.id;
  const d1 = await mk(o1);
  const d2 = await mk(o2);
  const pub = async (u) => (await sql(`SELECT public_id FROM users WHERE id = $1`, [u.id])).rows[0].public_id;
  const bal = async (id) => BigInt((await sql(`SELECT coin_balance FROM dealer_accounts WHERE id = $1`, [id])).rows[0].coin_balance);
  const key = () => ({ 'Idempotency-Key': crypto0.randomUUID() });
  const p1 = await pub(o1); const p2 = await pub(o2);
  // Owner olmayan (2FA'lı) yönetici veremez
  const adm = await register('pradm');
  await sql(`UPDATE users SET system_role = 'admin' WHERE id = $1`, [adm.id]);
  await elevate(adm);
  const body = { dealerIds: `${p1}, ${p2}`, amount: '4000000', kind: 'event', title: 'Yılbaşı etkinliği' };
  status(await api('POST', '/api/admin/dealer-promos', { token: adm.token, body, headers: key() }), 403, 'yönetici bayi ödülü veremez');
  status(await api('GET', '/api/admin/dealer-promos', { token: adm.token }), 403, 'yönetici ödül listesini göremez');
  // Bilinmeyen ID: hiçbir bayiye yüklenmez
  const nf = await api('POST', '/api/admin/dealer-promos', { token: U.d.token, body: { ...body, dealerIds: `${p1}, 8888777` }, headers: key() });
  status(nf, 404, 'bilinmeyen bayi ID');
  assert.equal(await bal(d1), 0n, 'hepsi ya da hiçbiri');
  // Owner: iki bayiye 4.000.000 → toplam 8.000.000
  const k = key();
  const r = await api('POST', '/api/admin/dealer-promos', { token: U.d.token, body, headers: k });
  ok(r, 'owner ödül verir');
  assert.equal(r.body.total, '8000000');
  assert.equal(await bal(d1), 4000000n);
  assert.equal(await bal(d2), 4000000n);
  // Aynı istek tekrarı (Idempotency-Key) ikinci kez yüklemez
  await api('POST', '/api/admin/dealer-promos', { token: U.d.token, body, headers: k });
  assert.equal(await bal(d1), 4000000n, 'tekrar eden istek yüklemedi');
  // Rule 6: haftalık sınır KALDIRILDI — 10M üstü de verilebilir (reddedilmez).
  ok(await api('POST', '/api/admin/dealer-promos', { token: U.d.token, body: { dealerIds: [d1], amount: '9000000', kind: 'promotion', title: 'Büyük kampanya' }, headers: key() }), 'sınır yok: 10M üstü verilir');
  assert.equal(await bal(d1), 13000000n, '4M + 9M');
  const sum = await api('GET', '/api/admin/dealer-promos', { token: U.d.token });
  ok(sum);
  assert.equal(sum.body.usedThisWeek, '17000000', 'bu hafta verilen (bilgi)');
  assert.equal(sum.body.weeklyLimit, null, 'sınır yok');
  assert.equal(sum.body.promos, undefined, 'tek tek ödüller listelenmez');
  assert.equal((await sql(`SELECT count(*)::int AS n FROM financial_audit_logs WHERE action = 'dealer_promo'`)).rows[0].n, 3, 'mali denetim kaydında durur');
  assert.equal((await sql(`SELECT count(*)::int AS n FROM dealer_transactions WHERE type = 'promo'`)).rows[0].n, 3, 'defterde durur (sınır ve mutabakat)');
  // Kullanıcıya bütçeden basılan Coin gibi: hiçbir hareket listesinde görünmez
  // Bayi sözleşmesi yayımlanmışsa (önceki test) bayi paneli önce onay ister.
  const dv = await api('GET', '/api/contracts/dealer', { token: o1.token });
  if (dv.status === 200 && dv.body.sha256) await api('POST', '/api/contracts/dealer/accept', { token: o1.token, body: { sha256: dv.body.sha256 } });
  const fin = await api('GET', '/api/dealer/finance', { token: o1.token });
  ok(fin);
  assert.equal(fin.body.bonusCoins, '0', 'gelir-giderde görünmez');
  assert.equal(fin.body.coinsIn, '0', 'gelir-giderde görünmez');
  const me1 = await api('GET', '/api/dealer/me', { token: o1.token });
  ok(me1);
  assert.equal(me1.body.dealer.coinBalance, '13000000', 'stok bakiyesinde var (4M + 9M)');
  assert.ok(!me1.body.transactions.some((t) => t.type === 'promo'), 'bayinin son hareketlerinde yok');
  const tl = await api('GET', '/api/dealer/transactions', { token: o1.token });
  ok(tl);
  assert.ok(!JSON.stringify(tl.body).includes('"promo"'), 'bayinin hareket listesinde yok');
  const adm1 = await api('GET', `/api/admin/dealers/${d1}/transactions`, { token: U.d.token });
  ok(adm1);
  assert.ok(!adm1.body.transactions.some((t) => t.type === 'promo'), 'panelde bayi hareketlerinde yok');
});


// Paket 1 son düzeltme: trlive_app yetkileri TABLO TABLO sınanır (yalnızca rol modunda; bir işlemin reddedilmesinden
// bütün finansal tabloların korunduğu varsayılmaz). Yazmalar "WHERE false" ile yapılır: yetki varsa hiçbir satır değişmez,
// yoksa PostgreSQL ifadeyi çalıştırmadan reddeder.
test('trlive_app: finansal defterler yalnızca eklenebilir, tutar sütunları değiştirilemez, bakiye tabloları silinemez', { skip: skip || (process.env.E2E_DB_ROLES === '1' ? false : 'yalnızca E2E_DB_ROLES=1'), timeout: 60000 }, async () => {
  const app = new pg.Pool({ connectionString: APP_DB });
  const denied = async (q, what) => assert.rejects(app.query(q), /permission denied|must be owner/, what);
  const allowed = async (q, what) => assert.doesNotReject(app.query(q), what);
  try {
    const append = ['wallet_transactions', 'gift_transactions', 'usd_transactions', 'usd_coin_exchanges', 'usd_dealer_transfers',
      'period_diamond_conversions', 'agency_commissions', 'payment_events', 'game_wallet_tx', 'financial_audit_logs'];
    for (const t of append) {
      await allowed(`SELECT 1 FROM ${t} LIMIT 1`, `${t}: okuma`);
      await denied(`UPDATE ${t} SET created_at = created_at WHERE false`, `${t}: UPDATE reddedilmeli`);
      await denied(`DELETE FROM ${t} WHERE false`, `${t}: DELETE reddedilmeli`);
      await denied(`TRUNCATE ${t}`, `${t}: TRUNCATE reddedilmeli`);
      await denied(`ALTER TABLE ${t} ADD COLUMN x int`, `${t}: ALTER reddedilmeli`);
      await denied(`SELECT 1 FROM ${t} LIMIT 1 FOR UPDATE`, `${t}: satır kilidi (UPDATE yetkisi) yok`);
    }
    // Durum tabloları: izinli sütun güncellenir, tutar / kişi sütunu güncellenemez, silinemez.
    const cols = { dealer_transactions: ['status', 'coin_amount'], payment_orders: ['status', 'coins'], usd_withdrawals: ['status', 'amount_cents'],
      host_statements: ['status', 'salary_cents'], dealer_topup_requests: ['status', 'requested_coins'], play_purchases: ['status', 'coins'],
      agency_statements: ['status', 'owner_cents'], salary_advances: ['applied_period_id', 'cents'] };
    for (const [t, [ok1, bad]] of Object.entries(cols)) {
      const real = (await pool.query(`SELECT 1 FROM information_schema.columns WHERE table_name = $1 AND column_name = $2`, [t, bad])).rowCount;
      await allowed(`UPDATE ${t} SET ${ok1} = ${ok1} WHERE false`, `${t}.${ok1}: izinli`);
      if (real) await denied(`UPDATE ${t} SET ${bad} = ${bad} WHERE false`, `${t}.${bad}: değiştirilemez`);
      await denied(`DELETE FROM ${t} WHERE false`, `${t}: DELETE reddedilmeli`);
      await denied(`TRUNCATE ${t}`, `${t}: TRUNCATE reddedilmeli`);
    }
    // Bakiye tabloları: güncellenir (her işlemde), silinemez, boşaltılamaz, şeması değiştirilemez.
    for (const t of ['users', 'dealer_accounts', 'agencies']) {
      await allowed(`UPDATE ${t} SET id = id WHERE false`, `${t}: güncelleme (uygulama gereği)`);
      await denied(`DELETE FROM ${t} WHERE false`, `${t}: DELETE reddedilmeli`);
      await denied(`TRUNCATE ${t}`, `${t}: TRUNCATE reddedilmeli`);
      await denied(`ALTER TABLE ${t} ADD COLUMN x int`, `${t}: ALTER reddedilmeli`);
    }
    await denied(`ALTER TABLE users DISABLE TRIGGER ALL`, 'tetikleyici kapatılamaz');
    await denied(`SET session_replication_role = replica`, 'tetikleyiciler/FK atlanamaz');
    await denied(`CREATE ROLE kotu LOGIN SUPERUSER`, 'rol oluşturulamaz');
    const me = (await app.query(`SELECT rolsuper, rolcreaterole, rolcreatedb, rolbypassrls FROM pg_roles WHERE rolname = current_user`)).rows[0];
    assert.deepEqual(me, { rolsuper: false, rolcreaterole: false, rolcreatedb: false, rolbypassrls: false });
  } finally {
    await app.end();
  }
});

test('settings ilk yayın provası: %1 seçimi kesin, aşamalar kimseyi düşürmez, acil kapat ve sürüme dön çalışır', { skip, timeout: 60000 }, async () => {
  const S = 'settings';
  const V = { 'x-app-version': '2.163.7' };
  // Yalnız oturumu geçerli (önceki testlerde banlanmamış / askıya alınmamış) hesaplar.
  const users = [];
  for (const n of ['a', 'b', 'c', 'f', 'g', 'h']) if (U[n] && (await api('GET', '/api/me', { token: U[n].token })).status === 200) users.push(U[n]);
  assert.ok(users.length >= 3, `en az 3 etkin hesap: ${users.length}`);
  const view = async (u, headers = V) => (await api('GET', `/api/sdui/v2/${S}`, { token: u?.token, headers })).body?.root ?? null;
  const pubRow = async () => (await api('GET', `/api/admin/sdui2/screens/${S}`, { token: U.d.token })).body;
  const startDraft = (await pubRow()).draft;
  const saved = (await sql(`SELECT draft, published, revision, rollout, min_app, published_at, published_by, note, draft_updated_at, draft_updated_by
                              FROM sdui_screens WHERE screen_id = $1`, [S])).rows[0];
  try {
  assert.equal(await view(users[0]), null, 'yayın öncesi yerleşik ekran');

  // v1: 137 taslağı, %1, en düşük 2.163.7
  const p1 = await api('POST', `/api/admin/sdui2/screens/${S}/publish`, { token: U.d.token, body: { rollout: 1, minApp: '2.163.7' } });
  ok(p1, 'v1 yayın %1');
  for (const u of users) {
    const b = bucketOf(u.id, `sdui:${S}`);
    assert.equal((await view(u)) !== null, b < 1, `%1: kova ${b} → ${b < 1 ? 'görür' : 'görmez'}`);
  }
  // Kesin seçim: kova b olan kullanıcı oran b iken görmez, b+1 iken görür.
  const b = bucketOf(users[0].id, `sdui:${S}`);
  ok(await api('POST', `/api/admin/sdui2/screens/${S}/rollout`, { token: U.d.token, body: { rollout: Math.max(b, 1) } }));
  if (b >= 1) assert.equal(await view(users[0]), null, `oran ${b}: kova ${b} görmemeli`);
  ok(await api('POST', `/api/admin/sdui2/screens/${S}/rollout`, { token: U.d.token, body: { rollout: b + 1 } }));
  assert.ok(await view(users[0]), `oran ${b + 1}: kova ${b} görmeli`);
  // Aşamalar: 1 → 10 → 50 → 100; bir aşamada gören, sonrakinde de görür (kimse düşmez).
  let seen = new Set();
  for (const r of [1, 10, 50, 100]) {
    ok(await api('POST', `/api/admin/sdui2/screens/${S}/rollout`, { token: U.d.token, body: { rollout: r } }));
    const now = new Set();
    for (const u of users) if (await view(u)) now.add(u.id);
    for (const id of seen) assert.ok(now.has(id), `%${r}: önceki aşamada gören düşmemeli`);
    seen = now;
  }
  assert.equal(seen.size, users.length, '%100: herkes görür');
  assert.equal(await view(users[0], { 'x-app-version': '2.163.6' }), null, 'eski sürüm (2.163.6) %100 iken de görmez');
  // Giriş yapmamış kullanıcı: sunucu SDUI'yi oturumsuz vermez (401) → uygulama yerleşik ekranı çizer. %100'de bile.
  const anon = await api('GET', `/api/sdui/v2/${S}`, { headers: V });
  assert.ok(anon.status === 401 || anon.body?.root == null, `oturumsuz istek SDUI almamalı → HTTP ${anon.status}`);

  // v2: farklı içerik
  ok(await api('POST', `/api/admin/sdui2/screens/${S}/rollout`, { token: U.d.token, body: { rollout: 100 } }));
  const v1Title = (await view(users[0])).children[0].title;
  ok(await api('PUT', `/api/admin/sdui2/screens/${S}/draft`, { token: U.d.token, body: { layout: { root: { type: 'column', children: [{ type: 'listItem', title: 'PROVA v2', action: { type: 'openScreen', screen: 'help' } }] } } } }));
  ok(await api('POST', `/api/admin/sdui2/screens/${S}/publish`, { token: U.d.token, body: { rollout: 100, minApp: '2.163.7' } }));
  assert.equal((await view(users[0])).children[0].title, 'PROVA v2');

  // Sürüme dön: v1
  const hist = (await api('GET', `/api/admin/sdui2/screens/${S}/history`, { token: U.d.token })).body.versions;
  const v1 = hist.find((v) => v.revision === p1.body.revision);
  assert.ok(v1, 'v1 geçmişte');
  ok(await api('POST', `/api/admin/sdui2/screens/${S}/rollback`, { token: U.d.token, body: { versionId: v1.id } }), 'sürüme dön');
  // DİKKAT: sürüme dön, o sürümün YAYIN ORANINI da geri getirir (v1 %1 ile yayınlanmıştı).
  assert.equal((await pubRow()).rollout, 1, 'sürüme dön v1 oranını (%1) geri getirir');
  for (const u of users) {
    const r = await view(u);
    if (bucketOf(u.id, `sdui:${S}`) < 1) assert.equal(r.children[0].title, v1Title); else assert.equal(r, null, 'kovası dışındaki yerleşik ekranda');
  }
  ok(await api('POST', `/api/admin/sdui2/screens/${S}/rollout`, { token: U.d.token, body: { rollout: 100 } }));
  assert.equal((await view(users[0])).children[0].title, v1Title, 'sürüme dön v1 içeriğini getirmeli');
  assert.equal((await pubRow()).dirty, false);

  // Acil kapat: herkesten kalkar, kayıt yöneticiyle tutulur.
  ok(await api('POST', `/api/admin/sdui2/screens/${S}/rollout`, { token: U.d.token, body: { rollout: 0 } }), 'acil kapat');
  for (const u of users) assert.equal(await view(u), null, 'acil kapat sonrası herkes yerleşik ekranda');
  assert.ok(JSON.stringify(startDraft).includes('Yardım merkezi'), 'başlangıç taslağı 137 içeriği');
  } finally {
    // Test veritabanını yayın öncesine döndür (migration provası yayınsız, elle düzenlenmemiş yuva bekler).
    await sql(`UPDATE sdui_screens SET draft = $2, published = $3, revision = $4, rollout = $5, min_app = $6, published_at = $7,
                      published_by = $8, note = $9, draft_updated_at = $10, draft_updated_by = $11 WHERE screen_id = $1`,
      [S, saved.draft, saved.published, saved.revision, saved.rollout, saved.min_app, saved.published_at, saved.published_by, saved.note,
        saved.draft_updated_at, saved.draft_updated_by]);
  }
});

test('Game Center: yönetici taslağı / owner yayını, Coin girişi, tek kullanımlık açılış, imzalı sağlayıcı sonucu, raporlar', { skip, timeout: 90000 }, async () => {
  const GAME_ORIGIN = 'https://games.e2e.example';
  // Game Center her zaman açık (bayrak yok, migration 161): herkes kataloğu görür; Ludo ve TEK yayında, ücretsiz.
  const def = await api('GET', '/api/game-center/catalog', { token: U.b.token });
  ok(def, 'her zaman açık: katalog gelir');
  for (const slug of ['ludo', 'tek']) {
    const c = def.body.games.find((x) => x.slug === slug);
    assert.ok(c, `${slug} katalogda`);
    assert.equal(c.economy, 'free', `${slug} ücretsiz masa`);
    assert.equal(c.entryUrl, undefined);
  }
  status(await api('GET', '/api/game-center/catalog'), 401, 'girişsiz');
  const adm = await register('gcadm');
  await sql(`UPDATE users SET system_role = 'admin' WHERE id = $1`, [adm.id]);
  await elevate(adm);
  status(await api('GET', '/api/admin/game-center/games', { token: U.b.token }), 403, 'normal kullanıcı panel ucunu açamaz');

  const g = await api('POST', '/api/admin/game-center/games', { token: adm.token, body: {
    slug: `e2e-fee-${tag}`, providerId: 'trlive_html5', engine: 'html5', title: 'E2E Ücretli', categoryId: 'casual',
    playModes: ['solo'], minPlayers: 1, maxPlayers: 1, economy: 'fee', mechanic: 'skill', entryOptions: [50],
    entryUrl: `${GAME_ORIGIN}/fee/index.html`, allowedOrigins: [GAME_ORIGIN] } });
  status(g, 201, 'yönetici taslak oluşturur');
  const gid = g.body.game.id;
  assert.deepEqual(g.body.game.publishErrors, []);
  status(await api('POST', `/api/admin/game-center/games/${gid}/publish`, { token: adm.token }), 403, 'yayın yalnız owner');
  status(await api('POST', `/api/admin/game-center/games/${gid}/status`, { token: adm.token, body: { status: 'published' } }), 400, 'durum ucuyla yayın yok');
  const pub = await api('POST', `/api/admin/game-center/games/${gid}/publish`, { token: U.d.token });
  ok(pub, 'owner yayını');
  assert.equal(pub.body.version, 1);

  // v2.177 merkezi görünürlük: yeni oyun gizli başlar (seçili kullanıcı, boş liste). Karar sunucuda verilir;
  // politikayı yalnız owner değiştirir, kullanıcı adıyla eşleştirme yapılmaz, istemcinin gönderdiği seviye yok sayılır.
  {
    const inCat = async (u) => (await api('GET', '/api/game-center/catalog', { token: u.token })).body.games.some((x) => x.id === gid);
    assert.equal(await inCat(U.b), false, 'yayınlanmış ama kimse seçilmemiş oyun katalogda yok');
    status(await api('POST', '/api/game-center/sessions', { token: U.b.token, body: { gameId: gid, mode: 'solo', entry: '50' } }), 404, 'gizli oyun kimliğiyle doğrudan başlatılamaz');
    const av0 = await api('GET', `/api/admin/game-center/games/${gid}/access`, { token: adm.token });
    ok(av0, 'yönetici politikayı görebilir');
    assert.equal(av0.body.access.visibilityMode, 'selected_users');
    assert.equal(av0.body.access.selectedCount, 0);
    status(await api('PUT', `/api/admin/game-center/games/${gid}/access`, { token: adm.token, body: { visibilityMode: 'all_users' } }), 403, 'politika yalnız owner');
    status(await api('PUT', `/api/admin/game-center/games/${gid}/access`, { token: U.d.token, body: { visibilityMode: 'selected_users', addUserIds: [U.b.username ?? 'gc_kullanici'] } }), 400, 'kullanıcı adı kabul edilmez, yalnız kimlik');
    const lk = await api('GET', `/api/admin/game-center/users/lookup?q=${encodeURIComponent(U.b.id)}`, { token: adm.token });
    ok(lk); assert.equal(lk.body.users[0].id, U.b.id, 'panel aramayı gerçek kimliğe çevirir');
    const p1 = await api('PUT', `/api/admin/game-center/games/${gid}/access`, { token: U.d.token, body: { visibilityMode: 'selected_users', addUserIds: [U.b.id], expectedVersion: av0.body.access.version } });
    ok(p1, 'owner seçili kullanıcı ekler');
    assert.equal(p1.body.access.selectedCount, 1);
    assert.equal(await inCat(U.b), true, 'listedeki hesap görür');
    assert.equal(await inCat(U.e), false, 'listede olmayan görmez');
    status(await api('PUT', `/api/admin/game-center/games/${gid}/access`, { token: U.d.token, body: { visibilityMode: 'all_users', expectedVersion: av0.body.access.version } }), 409, 'eski sürümle değişiklik reddedilir');
    ok(await api('PUT', `/api/admin/game-center/games/${gid}/access`, { token: U.d.token, body: { visibilityMode: 'min_level', minLevel: 300 } }), 'seviye kuralı');
    assert.equal(await inCat(U.b), false, 'seviye altı (listede olsa bile) görmez');
    // İstemci seviye/kimlik bilgisi gönderse de karar değişmez.
    const fake = await api('GET', '/api/game-center/catalog?level=300&userId=' + U.d.id, { token: U.e.token, headers: { 'X-User-Level': '300', 'X-User-Id': U.d.id } });
    ok(fake); assert.equal(fake.body.games.some((x) => x.id === gid), false, 'istemcinin bildirdiği seviye yok sayılır');
    status(await api('POST', '/api/game-center/sessions', { token: U.e.token, body: { gameId: gid, mode: 'solo', entry: '50', level: 300 } }), 404, 'gövdedeki seviye yok sayılır');
    const p3 = await api('PUT', `/api/admin/game-center/games/${gid}/access`, { token: U.d.token, body: { visibilityMode: 'all_users' } });
    ok(p3, 'herkese açık');
    assert.equal(await inCat(U.e), true);
    const hist = await api('GET', `/api/admin/game-center/games/${gid}/access/history`, { token: adm.token });
    ok(hist);
    assert.equal(hist.body.history.length, 3, 'her değişiklik denetim kaydında');
    assert.equal(hist.body.history[0].after.mode, 'all_users');
    assert.equal(hist.body.history[0].by, U.d.id);
  }

  try {
    const cat = await api('GET', '/api/game-center/catalog', { token: U.b.token });
    ok(cat);
    const card = cat.body.games.find((x) => x.id === gid);
    assert.ok(card, 'yayınlanan oyun katalogda');
    assert.equal(card.entryUrl, undefined, 'katalogda açılış adresi yok');
    const etagRes = await fetch(`${BASE}/api/game-center/catalog`, { headers: { Authorization: `Bearer ${U.b.token}` } });
    const etag = etagRes.headers.get('etag');
    await etagRes.text();
    assert.ok(etag);
    const again = await fetch(`${BASE}/api/game-center/catalog`, { headers: { Authorization: `Bearer ${U.b.token}`, 'If-None-Match': etag } });
    await again.text();
    assert.equal(again.status, 304, 'değişmeyen katalog 304');

    const c0 = await coins(U.b);
    status(await api('POST', '/api/game-center/sessions', { token: U.b.token, body: { gameId: gid, mode: 'solo', entry: '7' } }), 400, 'listede olmayan tutar');
    const s = await api('POST', '/api/game-center/sessions', { token: U.b.token, body: { gameId: gid, mode: 'solo', entry: '50' } });
    status(s, 201);
    assert.equal(await coins(U.b), c0 - 50n, 'giriş Coin düştü');
    const sid = s.body.session.id;
    status(await api('POST', `/api/game-center/sessions/${sid}/launch`, { token: U.e.token }), 403, 'oyuncu olmayan açamaz');
    const l = await api('POST', `/api/game-center/sessions/${sid}/launch`, { token: U.b.token });
    ok(l);
    assert.ok(l.body.launch.url.startsWith(`${GAME_ORIGIN}/fee/index.html#c=`), 'kod parçada (#), sorguda değil');
    assert.ok(!l.body.launch.url.includes(U.b.id), 'adreste kullanıcı kimliği yok');
    assert.deepEqual(l.body.launch.allowedOrigins, [GAME_ORIGIN]);
    const code = decodeURIComponent(l.body.launch.url.split('#c=')[1]);
    const ex = await fetch(`${BASE}/api/game-center/play/exchange`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: GAME_ORIGIN }, body: JSON.stringify({ code }) });
    assert.equal(ex.status, 200);
    assert.equal(ex.headers.get('access-control-allow-origin'), GAME_ORIGIN, 'oyun kökenine CORS açık');
    assert.equal(ex.headers.get('access-control-allow-credentials'), null, 'çerez taşınmaz');
    const exBody = await ex.json();
    status(await api('POST', '/api/game-center/play/exchange', { body: { code } }), 401, 'kod ikinci kez kullanılamaz');
    const gameTok = exBody.token;
    status(await api('GET', '/api/game-center/play/me', { token: U.b.token }), 401, 'uygulama bileti oyun bileti değildir');
    const me = await api('GET', '/api/game-center/play/me', { token: gameTok });
    ok(me);
    assert.ok(me.body.me.pid);
    assert.ok(!JSON.stringify(me.body).includes(U.b.id), 'oyun sayfasına kullanıcı kimliği gitmez');
    ok(await api('POST', '/api/game-center/play/event', { token: gameTok, body: { type: 'perf', data: { loadMs: 420 } } }));
    status(await api('POST', '/api/game-center/play/event', { token: gameTok, body: { type: 'payout', data: {} } }), 400, 'bilinmeyen olay');
    ok(await api('POST', '/api/game-center/play/end', { token: gameTok }));
    const hist = await api('GET', '/api/game-center/history', { token: U.b.token });
    ok(hist);
    const h = hist.body.items.find((x) => x.sessionId === sid);
    assert.equal(h.status, 'finished'); assert.equal(h.net, '-50');

    // Harici sağlayıcı + havuz: owner uygunluk kaydı olmadan yayın yok; imzalı sonuçla dağıtım.
    ok(await api('PUT', '/api/admin/game-center/providers', { token: adm.token, body: { id: 'e2e_ext', name: 'E2E Sağlayıcı', kind: 'external', secretEnv: 'GC_E2E_PROVIDER_KEY' } }));
    status(await api('PUT', '/api/admin/game-center/providers', { token: adm.token, body: { id: 'trlive_html5', name: 'x', kind: 'external' } }), 409, 'yerleşik sağlayıcı korunur');
    const provs = await api('GET', '/api/admin/game-center/providers', { token: adm.token });
    const ep = provs.body.providers.find((p) => p.id === 'e2e_ext');
    assert.equal(ep.secretSet, true); assert.equal(JSON.stringify(provs.body).includes('e2e-game-center-provider-secret-key'), false, 'anahtar panelde görünmez');
    const pg2 = await api('POST', '/api/admin/game-center/games', { token: adm.token, body: {
      slug: `e2e-pool-${tag}`, providerId: 'e2e_ext', engine: 'remote', title: 'E2E Havuz', categoryId: 'skill',
      playModes: ['lobby'], minPlayers: 2, maxPlayers: 2, economy: 'pool', mechanic: 'skill', entryOptions: [100], houseFeeBps: 1000,
      resultSource: 'provider_signed', entryUrl: `${GAME_ORIGIN}/pool/`, allowedOrigins: [GAME_ORIGIN] } });
    status(pg2, 201);
    const pid2 = pg2.body.game.id;
    status(await api('POST', `/api/admin/game-center/games/${pid2}/publish`, { token: U.d.token }), 409, 'uygunluk kaydı olmadan havuz yayınlanmaz');
    status(await api('PUT', `/api/admin/game-center/games/${pid2}/compliance`, { token: adm.token, body: { approved: true, legalRef: 'x', storeNote: 'y' } }), 403, 'uygunluk kaydı yalnız owner');
    ok(await api('PUT', `/api/admin/game-center/games/${pid2}/compliance`, { token: U.d.token, body: { approved: true, legalRef: 'E2E hukuk görüşü', storeNote: 'Beceri oyunu; şans yok' } }));
    ok(await api('POST', `/api/admin/game-center/games/${pid2}/publish`, { token: U.d.token }));
    ok(await api('PUT', `/api/admin/game-center/games/${pid2}/access`, { token: U.d.token, body: { visibilityMode: 'all_users' } }), 'yeni oyun gizli başlar; owner herkese açar');
    const b0 = await coins(U.b); const e0 = await coins(U.e);
    const m1 = await api('POST', '/api/game-center/match', { token: U.b.token, body: { gameId: pid2, entry: '100' } });
    const m2 = await api('POST', '/api/game-center/match', { token: U.e.token, body: { gameId: pid2, entry: '100' } });
    ok(m1); ok(m2);
    assert.equal(m1.body.session.id, m2.body.session.id);
    assert.equal(m2.body.session.status, 'playing');
    const psid = m2.body.session.id;
    const pids = (await sql(`SELECT user_id, pid FROM gc_session_players WHERE session_id = $1`, [psid])).rows;
    const pidOf = (u) => pids.find((r) => r.user_id === u.id).pid;
    const ranking = [pidOf(U.e), pidOf(U.b)];
    const ts = Math.floor(Date.now() / 1000);
    const sign = crypto0.createHmac('sha256', 'e2e-game-center-provider-secret-key').update(`${psid}|ev1|${ts}|${ranking.join(',')}`).digest('hex');
    status(await api('POST', '/api/game-center/providers/e2e_ext/result', { body: { sessionId: psid, eventId: 'ev1', ts, ranking, sign: '0'.repeat(64) } }), 401, 'imza yanlış');
    status(await api('POST', '/api/game-center/providers/e2e_ext/result', { body: { sessionId: psid, eventId: 'ev1', ts: ts - 3600, ranking, sign } }), 401, 'eski zaman');
    const res1 = await api('POST', '/api/game-center/providers/e2e_ext/result', { body: { sessionId: psid, eventId: 'ev1', ts, ranking, sign } });
    ok(res1); assert.equal(res1.body.outcome, 'settled');
    const res2 = await api('POST', '/api/game-center/providers/e2e_ext/result', { body: { sessionId: psid, eventId: 'ev1', ts, ranking, sign } });
    ok(res2); assert.equal(res2.body.duplicate, true, 'aynı olay ikinci kez işlenmez');
    assert.equal(await coins(U.e), e0 - 100n + 180n, 'birinci havuzun %90\'ını alır');
    assert.equal(await coins(U.b), b0 - 100n);

    // Panel: rapor, mutabakat, defter, güvenlik kayıtları.
    const rep = await api('GET', '/api/admin/game-center/reports?days=1', { token: adm.token });
    ok(rep);
    const pr = rep.body.games.find((x) => x.gameId === pid2);
    assert.equal(pr.coinsIn, '200'); assert.equal(pr.payouts, '180'); assert.equal(pr.platformFee, '20');
    const rec = await api('GET', '/api/admin/game-center/reconcile?days=1', { token: adm.token });
    ok(rec); assert.deepEqual(rec.body.mismatches.filter((m) => [sid, psid].includes(m.id)), []);
    const led = await api('GET', `/api/admin/game-center/ledger?sessionId=${psid}`, { token: adm.token });
    ok(led); assert.equal(led.body.items.length, 3);
    const sec = await api('GET', '/api/admin/game-center/events?source=security', { token: adm.token });
    ok(sec); assert.ok(sec.body.items.some((x) => x.type === 'provider.bad_signature'));
    status(await api('POST', `/api/admin/game-center/sessions/${psid}/cancel`, { token: adm.token }), 403, 'oturum iptali yalnız owner');
    // Oyun sunucusu (motoru sunucuda çalışan oyun) sağlayıcı kitiyle bağlanır: kodu kendisi değiştirir,
    // oyuncuyu TR Live'a doğrulatır, motorun sıralamasını imzalı bildirir. Coin'i yalnız TR Live hareket ettirir.
    {
      const { createProviderClient } = await import('../game_host/provider_kit.js');
      const kit = createProviderClient({ api: BASE, providerId: 'e2e_ext', secret: 'e2e-game-center-provider-secret-key' });
      const b1 = await coins(U.b); const e1 = await coins(U.e);
      const k1 = await api('POST', '/api/game-center/match', { token: U.b.token, body: { gameId: pid2, entry: '100' } });
      const k2 = await api('POST', '/api/game-center/match', { token: U.e.token, body: { gameId: pid2, entry: '100' } });
      ok(k1); ok(k2);
      const ksid = k2.body.session.id;
      assert.equal(await coins(U.b), b1 - 100n, 'giriş ücreti sunucuda, mevcut finans yolundan düşer');
      const tokens = {};
      for (const u of [U.b, U.e]) {
        const l = await api('POST', `/api/game-center/sessions/${ksid}/launch`, { token: u.token });
        ok(l);
        const kcode = decodeURIComponent(l.body.launch.url.split('#c=')[1]);
        const ex = await kit.exchange(kcode);
        await assert.rejects(kit.exchange(kcode), (e) => e.status === 401, 'kod tek kullanımlık');
        const who = await kit.player(ex.token);
        assert.equal(who.me.pid, ex.me.pid);
        assert.ok(!JSON.stringify(who).includes(u.id), 'oyun sunucusuna kullanıcı kimliği gitmez');
        tokens[u.id] = who.me.pid;
      }
      await assert.rejects(kit.player(U.b.token), (e) => e.status === 401, 'uygulama bileti oyun sunucusunda geçmez');
      const kr = await kit.reportResult({ sessionId: ksid, eventId: 'sonuc-1', ranking: [tokens[U.b.id], tokens[U.e.id]] });
      assert.equal(kr.outcome, 'settled');
      assert.equal((await kit.reportResult({ sessionId: ksid, eventId: 'sonuc-1', ranking: [tokens[U.b.id], tokens[U.e.id]] })).duplicate, true);
      assert.equal(await coins(U.b), b1 - 100n + 180n, 'dağıtım sunucuda, imzalı sonuca göre');
      assert.equal(await coins(U.e), e1 - 100n);
    }
    // Masasız oyun: masa yok, dokununca açılır; açılışta Coin hareketi yok. Oyun sunucusu yalnız imzalı tur
    // talebini iletir; giriş düşme, iade ve havuz dağıtımını TR Live finans yolu yapar. Ödül tutarı sağlayıcıdan alınmaz.
    {
      const { createProviderClient } = await import('../game_host/provider_kit.js');
      const kit = createProviderClient({ api: BASE, providerId: 'e2e_ext', secret: 'e2e-game-center-provider-secret-key' });
      const dg = await api('POST', '/api/admin/game-center/games', { token: adm.token, body: {
        slug: `e2e-direct-${tag}`, providerId: 'e2e_ext', engine: 'remote', title: 'E2E Masasız', categoryId: 'skill',
        playModes: ['direct'], minPlayers: 2, maxPlayers: 4, economy: 'pool', mechanic: 'skill', entryOptions: [100, 500], houseFeeBps: 1000,
        payoutBps: [7000, 3000], resultSource: 'provider_signed', entryUrl: `${GAME_ORIGIN}/masasiz/`, allowedOrigins: [GAME_ORIGIN] } });
      status(dg, 201);
      const dgid = dg.body.game.id;
      ok(await api('PUT', `/api/admin/game-center/games/${dgid}/compliance`, { token: U.d.token, body: { approved: true, legalRef: 'E2E', storeNote: 'Beceri' } }));
      ok(await api('POST', `/api/admin/game-center/games/${dgid}/publish`, { token: U.d.token }));
      ok(await api('PUT', `/api/admin/game-center/games/${dgid}/access`, { token: U.d.token, body: { visibilityMode: 'all_users' } }), 'yeni oyun gizli başlar; owner herkese açar');
      status(await api('POST', '/api/game-center/match', { token: U.b.token, body: { gameId: dgid, entry: '100' } }), 400, 'masasız oyunda lobi/masa yok');
      const b1 = await coins(U.b); const e1 = await coins(U.e);
      const seat = {};
      for (const u of [U.b, U.e]) {
        const o = await api('POST', '/api/game-center/open', { token: u.token, body: { gameId: dgid } });
        ok(o);
        assert.equal(o.body.session.direct, true);
        assert.ok(!o.body.launch.url.includes(u.id), 'açılış adresinde kişisel bilgi yok');
        const ex = await kit.exchange(decodeURIComponent(o.body.launch.url.split('#c=')[1]));
        seat[u.id] = { sid: o.body.session.id, pid: ex.me.pid };
      }
      status(await api('POST', '/api/game-center/open', { body: { gameId: dgid } }), 401, 'girişsiz açılmaz');
      assert.equal(await coins(U.b), b1, 'açılışta Coin düşmez');
      const B = seat[U.b.id]; const E = seat[U.e.id];
      // İmzasız / yanlış imzalı / eski talep reddedilir.
      const ts = Math.floor(Date.now() / 1000);
      status(await api('POST', '/api/game-center/providers/e2e_ext/ops', { body: { op: 'entry', sessionId: B.sid, pid: B.pid, round: 'k1', amount: '500', eventId: 'x1', ts, sign: '0'.repeat(64) } }), 401, 'imza yanlış');
      status(await api('POST', '/api/game-center/providers/e2e_ext/ops', { body: { op: 'win', sessionId: B.sid, round: 'k1', eventId: 'x2', ts, sign: '0'.repeat(64) } }), 400, 'ödül tutarı yazan işlem türü yok');
      await kit.roundEntry({ sessionId: B.sid, pid: B.pid, round: 'k1', amount: 500, eventId: 'k1-b' });
      await kit.roundEntry({ sessionId: E.sid, pid: E.pid, round: 'k1', amount: 500, eventId: 'k1-e' });
      assert.equal((await kit.roundEntry({ sessionId: E.sid, pid: E.pid, round: 'k1', amount: 500, eventId: 'k1-e' })).duplicate, true, 'aynı talep ikinci kez düşmez');
      assert.equal(await coins(U.b), b1 - 500n); assert.equal(await coins(U.e), e1 - 500n);
      await assert.rejects(kit.roundSettle({ sessionId: B.sid, round: 'k1', ranking: [E.pid, 'yabanci'], eventId: 'k1-s0' }), (e) => e.status === 422);
      const st = await kit.roundSettle({ sessionId: B.sid, round: 'k1', ranking: [E.pid, B.pid], eventId: 'k1-s' });
      assert.equal(st.pool, '1000'); assert.equal(st.fee, '100');
      assert.equal(await coins(U.e), e1 - 500n + 630n, 'havuz 1000, %10 platform, %70 birinciye');
      assert.equal(await coins(U.b), b1 - 500n + 270n);
      assert.equal((await kit.roundSettle({ sessionId: B.sid, round: 'k1', ranking: [B.pid, E.pid], eventId: 'k1-s2' })).already, 'settled', 'ikinci sonuç ödemez');
      // Tur iptali: herkese iade.
      await kit.roundEntry({ sessionId: B.sid, pid: B.pid, round: 'k2', amount: 100, eventId: 'k2-b' });
      assert.equal((await kit.roundRefund({ sessionId: B.sid, round: 'k2', eventId: 'k2-c' })).refunded, 1);
      assert.equal(await coins(U.b), b1 - 500n + 270n);
      // Oyuncu oyunu kapatır: ziyaret biter, Coin hareketi olmaz.
      ok(await api('POST', `/api/game-center/sessions/${B.sid}/leave`, { token: U.b.token }));
      assert.equal(await coins(U.b), b1 - 500n + 270n);
      // Test temizliği: açık oturum kalmaz (geri alma provası açık Game Center oturumunu reddeder).
      ok(await api('POST', `/api/game-center/sessions/${E.sid}/leave`, { token: U.e.token }));
      assert.equal(await coins(U.e), e1 - 500n + 630n);
      const rec2 = await api('GET', '/api/admin/game-center/reconcile?days=1', { token: adm.token });
      ok(rec2); assert.deepEqual(rec2.body.mismatches.filter((m) => [B.sid, E.sid].includes(m.id)), [], 'masasız tur defteri oturum kayıtlarıyla birebir');
    }
    // Panelden eklenen etkinlik oyunları Game Center'dan açılır: yalnız giriş kapısı; adreste kişisel bilgi yok; izin sunucuda.
    {
      const act = (await sql(
        `INSERT INTO activity_items(title, subtitle, link_url, open_mode, app_secret) VALUES($1, 'e2e', $2, 'sheet', 'e2e-secret') RETURNING id`,
        [`Renk Çarkı E2E ${tag}`, `${GAME_ORIGIN}/cark/?uid={uid}&publicId={publicId}&name={name}&avatar={avatar}&t={token}&room={roomId}`],
      )).rows[0].id;
      const old = (await sql(`INSERT INTO activity_items(title, link_url) VALUES($1, $2) RETURNING id`, [`King Bahsi ${tag}`, `${GAME_ORIGIN}/old/?t={token}`])).rows[0].id;
      const nopkg = (await sql(`INSERT INTO activity_items(title, link_url) VALUES($1, $2) RETURNING id`, [`Paketsiz ${tag}`, '{base}/g/e2e-yok-paket/?token={token}'])).rows[0].id;
      try {
        await sql(`DELETE FROM activity_access WHERE user_id = ANY($1::uuid[])`, [[U.b.id, U.e.id]]);
        assert.deepEqual((await api('GET', '/api/game-center/activities', { token: U.b.token })).body.items, [], 'etkinlik izni yoksa liste boş');
        status(await api('POST', `/api/game-center/activities/${act}/launch`, { token: U.b.token, body: {} }), 403, 'izin yoksa açılmaz');
        // Yetkisiz kullanıcı için oyunun VARLIĞI bile görünmez: gerçek ve olmayan kimlik aynı yanıtı alır, hiçbir liste adını taşımaz.
        status(await api('POST', '/api/game-center/activities/11111111-2222-4333-8444-555555555555/launch', { token: U.b.token, body: {} }), 403, 'olmayan kimlik de aynı 403');
        const hidden = await api('GET', '/api/activities', { token: U.b.token });
        ok(hidden);
        assert.deepEqual(hidden.body.items, [], 'izinsiz kullanıcıya Etkinlikler listesi boş');
        assert.ok(!JSON.stringify(hidden.body).includes('Renk Çarkı'), 'izinsiz yanıtta oyun adı yok');
        await sql(`INSERT INTO activity_access(user_id) VALUES($1)`, [U.b.id]);
        const list = await api('GET', '/api/game-center/activities', { token: U.b.token });
        ok(list);
        assert.ok(list.body.items.some((x) => x.id === act), 'izinli kullanıcı etkinliği görür');
        assert.ok(!list.body.items.some((x) => x.id === old), 'eski adlı kayıt listelenmez');
        assert.ok(!list.body.items.some((x) => x.id === nopkg), 'sunucuda paketi olmayan oyun listelenmez');
        const plain = await api('GET', '/api/activities', { token: U.b.token });
        ok(plain);
        assert.ok(!plain.body.items.some((x) => x.id === nopkg), 'Etkinlikler listesinde de paketsiz oyun kartı yok');
        assert.ok(plain.body.items.some((x) => x.id === act), 'çalışan etkinlik Etkinlikler listesinde durur');
        status(await api('POST', `/api/activities/${nopkg}/launch`, { token: U.b.token, body: {} }), 409, 'Etkinlikler uç noktası da paketsiz oyunu açmaz');
        status(await api('POST', `/api/game-center/activities/${nopkg}/launch`, { token: U.b.token, body: {} }), 409, 'paketi olmayan oyun açılmaz (Cannot GET yerine açık mesaj)');
        assert.ok(!JSON.stringify(list.body).includes('e2e-secret'), 'imza anahtarı dönmez');
        const l = await api('POST', `/api/game-center/activities/${act}/launch`, { token: U.b.token, body: { roomId: '11111111-2222-3333-4444-555555555555' } });
        ok(l);
        const u = new URL(l.body.url);
        assert.equal(u.origin, GAME_ORIGIN);
        // Etkinlikler ekranıyla birebir aynı: oyun sayfası kimliği ve adı adresten okur (boş verilirse oyun açılmaz).
        assert.equal(u.searchParams.get('uid'), U.b.id, 'uid Etkinlikler ile aynı');
        assert.ok(u.searchParams.get('name'), 'ad dolu');
        const same = await api('POST', `/api/activities/${act}/launch`, { token: U.b.token, body: { roomId: '11111111-2222-3333-4444-555555555555' } });
        ok(same);
        const su = new URL(same.body.url);
        for (const k of ['uid', 'publicId', 'name', 'avatar', 'room']) assert.equal(u.searchParams.get(k), su.searchParams.get(k), `${k} Etkinlikler ile aynı`);
        assert.ok(u.searchParams.get('t')?.length > 20, 'yalnız etkinliğe özel bilet');
        status(await api('POST', `/api/game-center/activities/${old}/launch`, { token: U.b.token, body: {} }), 404, 'eski adlı etkinlik açılmaz');
        status(await api('GET', '/api/game-center/activities'), 401, 'girişsiz');
      } finally {
        await sql(`DELETE FROM activity_access WHERE user_id = $1`, [U.b.id]);
        await sql(`DELETE FROM activity_items WHERE id = ANY($1::uuid[])`, [[act, old, nopkg]]);
      }
    }
    // Oyun tek başına kapatılır: katalogdan düşer, diğer oyun etkilenmez.
    ok(await api('POST', `/api/admin/game-center/games/${pid2}/status`, { token: adm.token, body: { status: 'disabled' } }));
    const cat2 = await api('GET', '/api/game-center/catalog', { token: U.b.token });
    assert.ok(!cat2.body.games.some((x) => x.id === pid2)); assert.ok(cat2.body.games.some((x) => x.id === gid));
  } finally {
    // (oyun durumları test içinde geri alınır)
  }
});

test('Game Center ortak lobi: davet kabulü, hazır durumu, geri sayım, bakım modu, oyuncu çıkarma, değişmedi yanıtı, panel oturum ayrıntısı', { skip, timeout: 60000 }, async () => {
  const host = await register('gclhost'); const guest = await register('gclguest'); const out = await register('gclout');
  const r = await api('POST', '/api/rooms', { token: host.token, body: { name: 'Lobi Odası' } });
  ok(r, 'oda');
  const room = r.body.room.id;
  ok(await api('POST', `/api/rooms/${room}/join`, { token: guest.token }), 'misafir odaya girer');
  const cat = await api('GET', '/api/game-center/catalog', { token: host.token });
  ok(cat);
  const ludo = cat.body.games.find((x) => x.slug === 'ludo');
  assert.ok(ludo, 'Ludo katalogda');
  assert.equal(ludo.capabilities.ready, true, 'oda masasında hazır durumu desteklenir');
  assert.equal(ludo.capabilities.adapter, 'internal_room');

  const c = await api('POST', '/api/game-center/sessions', { token: host.token, body: { gameId: ludo.id, mode: 'room', roomId: room } });
  status(c, 201);
  const sid = c.body.session.id;
  const rev0 = c.body.session.rev;
  assert.equal(typeof rev0, 'number');
  const same = await api('GET', `/api/game-center/sessions/${sid}?rev=${rev0}`, { token: host.token });
  ok(same); assert.deepEqual(same.body, { unchanged: true, rev: rev0 }, 'değişmeyen oturum yeniden gönderilmez');
  status(await api('GET', `/api/game-center/sessions/${sid}`, { token: out.token }), 404, 'odada olmayan göremez');

  // Davet: yalnız oda üyesine gider; kabul = aynı katılım kuralları.
  const inv = await api('POST', `/api/game-center/sessions/${sid}/invite`, { token: host.token, body: { userIds: [guest.id, out.id] } });
  ok(inv); assert.equal(inv.body.invited, 1, 'oda dışındakine davet gitmez');
  const mine = await api('GET', '/api/game-center/invites', { token: guest.token });
  ok(mine); assert.equal(mine.body.items.length, 1);
  const accepted = await api('POST', `/api/game-center/invites/${mine.body.items[0].id}/accept`, { token: guest.token });
  ok(accepted); assert.equal(accepted.body.session.me.joined, true);
  status(await api('POST', `/api/game-center/invites/${mine.body.items[0].id}/accept`, { token: guest.token }), 410, 'kullanılmış davet');
  const changed = await api('GET', `/api/game-center/sessions/${sid}?rev=${rev0}`, { token: host.token });
  ok(changed); assert.ok(changed.body.session.rev > rev0, 'değişince tam oturum döner');

  // Hazır durumu kapısı: hata kodu istemciye "code" olarak gider.
  const nr = await api('POST', `/api/game-center/sessions/${sid}/start`, { token: host.token, body: { requireReady: true } });
  status(nr, 409); assert.equal(nr.body.code, 'not_ready');
  const rd = await api('POST', `/api/game-center/sessions/${sid}/ready`, { token: guest.token, body: { ready: true } });
  ok(rd); assert.equal(rd.body.session.me.ready, true); assert.equal(rd.body.session.allReady, true);

  // Bakım modu: yönetici açar; yeni başlatma 409 code maintenance; katalog kartında görünür.
  status(await api('POST', `/api/admin/game-center/games/${ludo.id}/maintenance`, { token: host.token, body: { on: true } }), 403, 'normal kullanıcı bakım açamaz');
  const adm = await register('gcladm');
  await sql(`UPDATE users SET system_role = 'admin' WHERE id = $1`, [adm.id]);
  await elevate(adm);
  try {
    ok(await api('POST', `/api/admin/game-center/games/${ludo.id}/maintenance`, { token: adm.token, body: { on: true, note: 'e2e bakım' } }));
    const mt = await api('POST', `/api/game-center/sessions/${sid}/start`, { token: host.token, body: {} });
    status(mt, 409); assert.equal(mt.body.code, 'maintenance');
    const mc = await api('GET', '/api/game-center/catalog', { token: guest.token });
    assert.equal(mc.body.games.find((x) => x.id === ludo.id).maintenance, true);
  } finally {
    ok(await api('POST', `/api/admin/game-center/games/${ludo.id}/maintenance`, { token: adm.token, body: { on: false } }));
  }

  // Geri sayım: masa sahibi başlatır / durdurur.
  const cd = await api('POST', `/api/game-center/sessions/${sid}/start`, { token: host.token, body: { countdownSec: 10, requireReady: true } });
  ok(cd); assert.ok(cd.body.session.startsAt, 'geri sayım bitiş anı'); assert.equal(cd.body.session.status, 'waiting');
  status(await api('POST', `/api/game-center/sessions/${sid}/countdown/cancel`, { token: guest.token }), 403);
  const cc = await api('POST', `/api/game-center/sessions/${sid}/countdown/cancel`, { token: host.token });
  ok(cc); assert.equal(cc.body.session.startsAt, null);

  // Oyuncu çıkarma: yeniden oturamaz.
  status(await api('POST', `/api/game-center/sessions/${sid}/kick`, { token: guest.token, body: { userId: host.id } }), 403);
  const k = await api('POST', `/api/game-center/sessions/${sid}/kick`, { token: host.token, body: { userId: guest.id } });
  ok(k); assert.equal(k.body.session.players.length, 1);
  status(await api('POST', `/api/game-center/sessions/${sid}/join`, { token: guest.token }), 403, 'çıkarılan oyuncu dönemez');

  // Panel: oturum ayrıntısı (oyuncular, davetler, olay zaman çizelgesi), sözleşme özeti, sağlık yoklaması yalnız harici.
  status(await api('GET', `/api/admin/game-center/sessions/${sid}`, { token: host.token }), 403);
  const det = await api('GET', `/api/admin/game-center/sessions/${sid}`, { token: adm.token });
  ok(det);
  assert.ok(det.body.players.find((p) => p.user_id === guest.id).kicked_at, 'çıkarılma kaydı');
  assert.equal(det.body.invites[0].status, 'accepted');
  const types = det.body.events.map((e) => e.type);
  for (const t of ['session.created', 'invite.sent', 'player.ready', 'session.countdown', 'countdown.cancelled', 'player.kicked']) assert.ok(types.includes(t), t);
  const evf = await api('GET', `/api/admin/game-center/events?sessionId=${sid}&type=player.`, { token: adm.token });
  ok(evf); assert.ok(evf.body.items.length >= 2 && evf.body.items.every((e) => e.type.startsWith('player.')));
  // Alt çizgi joker değil: "player_" süzgeci "player." olaylarını getirmez.
  const evu = await api('GET', `/api/admin/game-center/events?sessionId=${sid}&type=player_`, { token: adm.token });
  ok(evu); assert.equal(evu.body.items.length, 0);
  const ct = await api('GET', '/api/admin/game-center/providers/contract', { token: adm.token });
  ok(ct); assert.equal(ct.body.version, '1');
  status(await api('POST', '/api/admin/game-center/providers/trlive_html5/health', { token: adm.token }), 400, 'yerleşik sağlayıcı yoklanmaz');
  const st = await api('GET', '/api/admin/game-center/status', { token: adm.token });
  ok(st); assert.ok(st.body.byGame.some((g) => g.game_id === ludo.id && g.waiting >= 1));

  // Masa sahibi çıkınca oda masası kapanır.
  ok(await api('POST', `/api/game-center/sessions/${sid}/leave`, { token: host.token }));
  const end = await api('GET', `/api/game-center/sessions/${sid}`, { token: host.token });
  assert.equal(end.body.session.status, 'cancelled');
});
