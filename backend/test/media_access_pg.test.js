// Korumalı medya (hediye / çerçeve / giriş efekti) — gerçek PostgreSQL + gerçek HTTP. Yalnız izole test veritabanında.
//
// Saldırı senaryoları (2026-12-19 dijital varlık koruma çalışması):
//  M1 kimliksiz istek korumalı dosyayı alamaz (zorunluluk açıkken), kullanıcı içeriği açık kalır
//  M2 geçerli oturum token'ı ile alınır; yanıt ortak önbelleklerde saklanmaz (private)
//  M3 süresi dolmuş / sahte imzalı token ile alınamaz
//  M4 panel çerezi: geçerli çerezle alınır; süresi dolmuş, başka anahtarla imzalanmış ya da değiştirilmiş çerez reddedilir
//  M5 304 (önbellek doğrulama) yolu da izin ister: kimliksiz If-None-Match ile içerik doğrulanamaz
//  M6 hesap başına saatlik sınır: aşınca 429, sayaç tabloya yazılır, yönetim ekranında görünür
//  M7 varlık listesi (/api/assets/manifest) girişsiz verilmez
//  M8 zorunluluk kapalıyken (en düşük sürüm < 2.182.0) eski uygulamalar bozulmaz
//  M9 depo (R2) açıkken korumalı dosya kalıcı CDN yerine süreli imzalı adrese, açık dosya CDN'e yönlenir
//  M12-M16 şifreli teslim (media_seal.service.js): uygulama şifreli alır ve anahtarıyla açar; eski uygulama en düşük sürüm
//          yükseltilene kadar düz alır; sonra düz dosyayı yalnız yönetim görür; anahtar girişsiz / kapatılan oturuma verilmez
//  M17 oda içi Etkinlikler sayfası (WebView): korumalı simge sayfanın içinde gelir, <img> isteğine gerek kalmaz
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';

const skip = !process.env.DATABASE_URL && 'DATABASE_URL yok';
process.env.JWT_SECRET ||= 'media-access-pg-test-secret-0123456789abcdef';
process.env.FIREWALL_ENABLED = 'false';
process.env.NODE_ENV ||= 'test';
const rnd = () => Math.random().toString(36).slice(2, 10);
const V = { 'X-App-Version': '9.9.9' };

describe('Korumalı medya erişimi (PostgreSQL + HTTP)', { skip, timeout: 120000 }, () => {
  let db; let server; let base; let jwt; let cfgSvc; let access; let seal;
  let user; let token; let giftId; let uploadId; let avatarId;
  const media = [];

  const get = (id, headers = {}) => fetch(`${base}/media/${id}.webp`, { headers, redirect: 'manual' });
  const setKey = (k, v) => db.query(
    `INSERT INTO app_config(key, value) VALUES($1, to_jsonb($2::text)) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [k, v]);
  const setMin = async (v) => { await setKey('minAppVersion', v); cfgSvc.clearConfigCache(); };
  // protectAssets gerçek JSON boolean olarak yazılmalı (to_jsonb(text) "false" dizgesi verirdi, bu da !== false olurdu).
  const setProtect = async (on) => {
    await db.query(`INSERT INTO app_config(key, value) VALUES('protectAssets', $1::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [on ? 'true' : 'false']);
    cfgSvc.clearConfigCache();
  };
  const R2 = { r2AccountId: 'acc', r2Bucket: 'bkt', r2AccessKey: 'AK', r2SecretKey: 'SK', r2PublicBase: 'https://cdn.example.com' };
  let savedRows = [];

  before(async () => {
    db = await import('../src/infrastructure/database/database.js');
    jwt = (await import('jsonwebtoken')).default;
    cfgSvc = await import('../src/modules/system/app_config.service.js');
    access = await import('../src/modules/media/media_access.service.js');
    seal = await import('../src/modules/media/media_seal.service.js');
    const { signToken } = await import('../src/middleware/authentication/auth.js');
    const { app } = await import('../src/app.js');
    await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
    base = `http://127.0.0.1:${server.address().port}`;
    savedRows = (await db.query(`SELECT key, value FROM app_config WHERE key = ANY($1)`, [['minAppVersion', 'protectAssets', ...Object.keys(R2)]])).rows;
    user = (await db.query(`INSERT INTO users(username, display_name) VALUES($1,$1) RETURNING *`, ['med_' + rnd()])).rows[0];
    token = signToken(user);
    const png = Buffer.from('RIFF\0\0\0\0WEBPVP8 test-bytes-' + rnd());
    const ins = (kind, meta, by) => db.query(
      `INSERT INTO media_files(kind, mime, ext, size_bytes, data, meta, created_by) VALUES($1,'image/webp','webp',$2,$3,$4,$5) RETURNING id`,
      [kind, png.length, png, JSON.stringify(meta), by],
    ).then((r) => { media.push(r.rows[0].id); return r.rows[0].id; });
    giftId = await ins('webp', { purpose: 'gift' }, null);           // yönetici varlığı → korumalı
    uploadId = await ins('upload', { purpose: 'image' }, user.id);    // kullanıcı yüklemesi → açık
    avatarId = await ins('webp', { purpose: 'avatar_animated' }, user.id); // hareketli profil fotoğrafı → açık
  });

  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    if (!db) return;
    await db.query(`DELETE FROM app_config WHERE key = ANY($1)`, [['minAppVersion', 'protectAssets', ...Object.keys(R2)]]).catch(() => {});
    for (const r of savedRows) await db.query(`INSERT INTO app_config(key, value) VALUES($1,$2)`, [r.key, JSON.stringify(r.value)]).catch(() => {});
    cfgSvc.clearConfigCache();
    await db.query(`DELETE FROM media_access_stats WHERE user_id = $1`, [user?.id]).catch(() => {});
    await db.query(`DELETE FROM media_files WHERE id = ANY($1::uuid[])`, [media]).catch(() => {});
    await db.query(`DELETE FROM users WHERE id = $1`, [user?.id]).catch(() => {});
    await db.closeDb?.();
  });

  test('M8: koruma KAPALI + eski uygulama (başlıksız) dosyayı alır', async () => {
    await setProtect(false); // panelden koruma kapatılmış
    await setMin('2.181.0');  // ve en düşük sürüm 2.182 altında → zorunluluk yok
    access._resetMediaAccess();
    const r = await get(giftId);
    assert.equal(r.status, 200);
  });

  test('M1: kimliksiz istek korumalı dosyayı alamaz; kullanıcı içeriği açık', async () => {
    await setMin('2.182.0');
    access._resetMediaAccess();
    const r = await get(giftId);
    assert.equal(r.status, 401);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal((await get(uploadId)).status, 200);
    assert.equal((await get(avatarId)).status, 200);
    // Bellek önbelleğine girdikten sonra da (ikinci istek) kimliksiz alınamaz
    assert.equal((await get(giftId, { Authorization: `Bearer ${token}` })).status, 200);
    assert.equal((await get(giftId)).status, 401);
  });

  test('M2: geçerli token ile alınır; korumalı yanıt private, açık yanıt public', async () => {
    const r = await get(giftId, { Authorization: `Bearer ${token}` });
    assert.equal(r.status, 200);
    assert.match(r.headers.get('cache-control'), /^private/);
    assert.match((await get(uploadId)).headers.get('cache-control'), /^public/);
  });

  test('M3: süresi dolmuş ve sahte imzalı token reddedilir', async () => {
    const expired = jwt.sign({ sub: user.id, exp: Math.floor(Date.now() / 1000) - 60 }, process.env.JWT_SECRET, { algorithm: 'HS256' });
    assert.equal((await get(giftId, { Authorization: `Bearer ${expired}` })).status, 401);
    const forged = jwt.sign({ sub: user.id }, 'baska-anahtar-0123456789abcdef0123456789', { algorithm: 'HS256' });
    assert.equal((await get(giftId, { Authorization: `Bearer ${forged}` })).status, 401);
    const none = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: user.id })).toString('base64url')}.`;
    assert.equal((await get(giftId, { Authorization: `Bearer ${none}` })).status, 401);
  });

  test('M4: panel çerezi — geçerli alır; süresi dolmuş / değiştirilmiş / başka hesap adına uydurulmuş reddedilir', async () => {
    const s = await fetch(`${base}/api/media/session`, { method: 'POST', headers: { ...V, Authorization: `Bearer ${token}` } });
    assert.equal(s.status, 200);
    const set = s.headers.get('set-cookie');
    assert.match(set, /trl_media=/);
    assert.match(set, /HttpOnly/i);
    assert.match(set, /SameSite=Strict/i);
    assert.match(set, /Path=\/media/i);
    const cookie = set.split(';')[0];
    assert.equal((await get(giftId, { Cookie: cookie })).status, 200);
    // Süresi dolmuş (13 saat önce verilmiş)
    const old = access.issueCookieToken(user.id, Date.now() - 13 * 3600e3);
    assert.equal((await get(giftId, { Cookie: `trl_media=${old}` })).status, 401);
    // Hesap kimliği değiştirilmiş (imza tutmaz)
    const [, exp, sig] = cookie.split('=')[1].split('.');
    assert.equal((await get(giftId, { Cookie: `trl_media=${crypto.randomUUID()}.${exp}.${sig}` })).status, 401);
    // Süre uzatılmış
    assert.equal((await get(giftId, { Cookie: `trl_media=${user.id}.${Number(exp) + 86400}.${sig}` })).status, 401);
    // Girişsiz çerez alınamaz
    assert.equal((await fetch(`${base}/api/media/session`, { method: 'POST', headers: V })).status, 401);
    // Panel (X-Client: web-panel, uygulama sürüm başlığı yok) en düşük sürüm yükseltildikten sonra da çerez alabilir —
    // yoksa paneldeki bütün hediye görselleri kırılırdı.
    const pv = await fetch(`${base}/api/media/session`, { method: 'POST', headers: { 'X-Client': 'web-panel', Authorization: `Bearer ${token}` } });
    assert.equal(pv.status, 200);
    // Eski uygulama (sürüm başlığı yok) hâlâ zorunlu güncelleme alır
    assert.equal((await fetch(`${base}/api/me`, { headers: { Authorization: `Bearer ${token}` } })).status, 426);
    // Çıkış: çerez silinir (Max-Age=0 / geçmiş tarih)
    const del = await fetch(`${base}/api/media/session`, { method: 'DELETE', headers: { 'X-Client': 'web-panel', Authorization: `Bearer ${token}` } });
    assert.equal(del.status, 200);
    assert.match(del.headers.get('set-cookie'), /trl_media=;.*(Expires=Thu, 01 Jan 1970|Max-Age=0)/i);
  });

  test('M5: kimliksiz If-None-Match ile 304 alınamaz (önbellek doğrulama da izin ister)', async () => {
    const etag = `"${giftId}"`;
    assert.equal((await get(giftId, { 'If-None-Match': etag })).status, 401);
    assert.equal((await get(giftId, { 'If-None-Match': etag, Authorization: `Bearer ${token}` })).status, 304);
    access._resetMediaAccess(); // bellek bilgisi yok: veritabanından karar verilir
    assert.equal((await get(giftId, { 'If-None-Match': etag })).status, 401);
    assert.equal((await get(uploadId, { 'If-None-Match': `"${uploadId}"` })).status, 304);
  });

  test('M6: saatlik sınır aşılınca 429; sayaç tabloya yazılır ve yönetim listesinde görünür', async () => {
    access._resetMediaAccess();
    const now = Date.now();
    for (let i = 0; i < access.HOURLY_LIMIT; i++) assert.equal(access.countHit(user.id, null, now), true);
    const r = await get(giftId, { Authorization: `Bearer ${token}` });
    assert.equal(r.status, 429);
    assert.ok(r.headers.get('retry-after'));
    // Kullanıcı içeriği sınırdan etkilenmez
    assert.equal((await get(uploadId, { Authorization: `Bearer ${token}` })).status, 200);
    await access.flushCounters();
    const row = (await db.query(`SELECT SUM(hits)::int AS hits, SUM(denied)::int AS denied FROM media_access_stats WHERE user_id = $1`, [user.id])).rows[0];
    assert.equal(row.hits, access.HOURLY_LIMIT);
    assert.ok(row.denied >= 1);
    // İkinci boşaltma aynı sayıları tekrar eklemez
    await access.flushCounters();
    const again = (await db.query(`SELECT SUM(hits)::int AS hits FROM media_access_stats WHERE user_id = $1`, [user.id])).rows[0];
    assert.equal(again.hits, access.HOURLY_LIMIT);
    const top = await access.topDownloaders(24, 10);
    assert.ok(top.rows.some((x) => x.user_id === user.id && x.denied >= 1));
    access._resetMediaAccess();
  });

  test('M7: varlık listesi girişsiz verilmez, girişle verilir', async () => {
    assert.equal((await fetch(`${base}/api/assets/manifest`, { headers: V })).status, 401);
    const r = await fetch(`${base}/api/assets/manifest`, { headers: { ...V, Authorization: `Bearer ${token}` } });
    assert.equal(r.status, 200);
    assert.match(r.headers.get('cache-control'), /^private/);
  });

  test('M9: R2 açıkken korumalı dosya süreli imzalı adrese (302, no-store), açık dosya CDN adresine (308)', async () => {
    const key = (id) => `media/${id}.webp`;
    await db.query(`UPDATE media_files SET storage_key = 'media/' || id || '.webp' WHERE id = ANY($1::uuid[])`, [[giftId, uploadId]]);
    for (const [k, v] of Object.entries(R2)) await setKey(k, v);
    cfgSvc.clearConfigCache();
    access._resetMediaAccess();
    try {
      const { forgetMedia } = await import('../src/modules/media/images.service.js');
      forgetMedia(giftId); forgetMedia(uploadId);
      const p = await get(giftId, { Authorization: `Bearer ${token}` });
      assert.equal(p.status, 302);
      const loc = p.headers.get('location');
      assert.ok(loc.startsWith(`https://acc.r2.cloudflarestorage.com/bkt/${key(giftId)}?`));
      assert.match(loc, /X-Amz-Expires=600/);
      assert.match(loc, /X-Amz-Signature=[0-9a-f]{64}$/);
      assert.match(p.headers.get('cache-control'), /no-store/);
      assert.equal((await get(giftId)).status, 401); // kimliksiz: yönlendirme bile verilmez
      const pub = await get(uploadId);
      assert.equal(pub.status, 308);
      assert.equal(pub.headers.get('location'), `https://cdn.example.com/${key(uploadId)}`);
    } finally {
      await db.query(`UPDATE media_files SET storage_key = NULL WHERE id = ANY($1::uuid[])`, [[giftId, uploadId]]);
      await db.query(`DELETE FROM app_config WHERE key = ANY($1)`, [Object.keys(R2)]);
      for (const r of savedRows.filter((x) => x.key in R2)) await db.query(`INSERT INTO app_config(key, value) VALUES($1,$2)`, [r.key, JSON.stringify(r.value)]);
      cfgSvc.clearConfigCache();
    }
  });

  test('M10: koruma VARSAYILAN AÇIK — hiç ayar yokken, eski sürümde bile kimliksiz korumalı dosya alınamaz', async () => {
    await db.query(`DELETE FROM app_config WHERE key IN ('protectAssets', 'minAppVersion')`); // ayar yok → varsayılanlar
    cfgSvc.clearConfigCache();
    access._resetMediaAccess();
    assert.equal((await get(giftId)).status, 401);                                        // kimliksiz → engellenir
    assert.equal((await get(giftId, { Authorization: `Bearer ${token}` })).status, 200);  // oturumlu → alır
    assert.equal((await get(uploadId)).status, 200);                                       // kullanıcı içeriği → açık
  });

  test('M11: katalog tarama — çok sayıda FARKLI dosya isteyen hesap benzersiz sınırında reddedilir', async () => {
    access._resetMediaAccess();
    const now = Date.now();
    for (let i = 0; i < access.DISTINCT_LIMIT; i++) assert.equal(access.countHit(user.id, `id-${i}`, now), true);
    assert.equal(access.countHit(user.id, 'id-0', now), true);     // önceden görülen dosya: sorun değil
    assert.equal(access.countHit(user.id, 'id-yeni', now), false); // bir farklı dosya daha → eşik aşılır → 429
    access._resetMediaAccess();
  });

  // ---- şifreli teslim ----
  const auth = () => ({ Authorization: `Bearer ${token}` });
  const body = async (r) => Buffer.from(await r.arrayBuffer());
  const stored = async (id) => (await db.query(`SELECT data FROM media_files WHERE id = $1`, [id])).rows[0].data;
  // Dosyayı, uygulamanın yaptığı gibi, sunucudan alınan anahtarla açar.
  const unseal = async (buf) => {
    const k = await (await fetch(`${base}/api/media/key`, { headers: { ...V, ...auth() } })).json();
    const mac = (key, ...p) => { const h = crypto.createHmac('sha256', key); p.forEach((x) => h.update(x)); return h.digest(); };
    assert.equal(buf.subarray(0, 4).toString(), 'TRLB');
    assert.equal(buf.subarray(8, 12).toString('hex'), k.id);
    const key = mac(Buffer.from(k.key, 'base64'), Buffer.from('f76064e0dda5e2655eae5c635026832b984502556a549c1872c1bcc0bba9347d', 'hex'), buf.subarray(12, 28));
    const iv = Buffer.alloc(16); iv.writeUInt32LE(1, 0);
    const out = crypto.createDecipheriv('chacha20', key, iv).update(buf.subarray(32));
    return buf[5] & 1 ? zlib.gunzipSync(out) : out;
  };
  const reset = async (min, protect = true) => {
    await setProtect(protect); await setMin(min);
    access._resetMediaAccess(); seal._resetSeal();
  };

  test('M12: uygulama korumalı dosyayı şifreli alır ve açar; kullanıcı fotoğrafı düz kalır', async () => {
    await reset('2.182.0');
    const r = await get(giftId, { ...auth(), 'X-Media-Seal': '1' });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('x-media-seal'), '1');
    assert.equal(r.headers.get('content-type'), 'application/octet-stream');
    assert.match(r.headers.get('cache-control'), /^private/);
    assert.match(r.headers.get('vary'), /X-Media-Seal/);
    const buf = await body(r);
    const plain = await stored(giftId);
    assert.equal(buf.length, plain.length + 32);
    assert.ok(!buf.includes(plain.subarray(8, 24)), 'düz içerik görünmez');
    assert.deepEqual(await unseal(buf), plain);
    // Bellek önbelleğinden gelen ikinci istek de aynı.
    assert.deepEqual(await unseal(await body(await get(giftId, { ...auth(), 'X-Media-Seal': '1' }))), plain);
    const photo = await get(uploadId, { ...auth(), 'X-Media-Seal': '1' });
    assert.equal(photo.headers.get('content-type'), 'image/webp');
    assert.deepEqual(await body(photo), await stored(uploadId));
    // Şifreli istek de oturum ister.
    assert.equal((await get(giftId, { 'X-Media-Seal': '1' })).status, 401);
  });

  test('M13: eski uygulama düz alır; en düşük sürüm 2.195.0 olunca düz dosyayı yalnız yönetim görür; koruma kapalıyken herkes', async () => {
    const plain = await stored(giftId);
    await reset('2.194.0');
    assert.deepEqual(await body(await get(giftId, auth())), plain);
    await reset('2.195.0');
    const cookie = `trl_media=${access.issueCookieToken(user.id)}`;
    for (const h of [auth(), { Cookie: cookie }]) {
      const b = await body(await get(giftId, h));
      assert.equal(b.subarray(0, 4).toString(), 'TRLB');
      assert.deepEqual(await unseal(b), plain);
    }
    await db.query(`UPDATE users SET system_role = 'support' WHERE id = $1`, [user.id]);
    seal._resetSeal();
    try {
      assert.deepEqual(await body(await get(giftId, { Cookie: cookie })), plain, 'panelde görsel açılır');
    } finally { await db.query(`UPDATE users SET system_role = 'user' WHERE id = $1`, [user.id]); }
    await reset('2.195.0', false);
    assert.deepEqual(await body(await get(giftId, { ...auth(), 'X-Media-Seal': '1' })), plain, 'kapatma anahtarı');
  });

  test('M14: anahtar yalnız açık oturuma verilir', async () => {
    await reset('2.182.0');
    const { openSession } = await import('../src/modules/users/sessions.service.js');
    assert.equal((await fetch(`${base}/api/media/key`, { headers: V })).status, 401);
    const s = await openSession(user, { id: 'muhur-' + rnd(), name: 'test', platform: 'android', appVersion: '9.9.9', emulator: false }, '127.0.0.1');
    const ask = () => fetch(`${base}/api/media/key`, { headers: { ...V, Authorization: `Bearer ${s.token}` } });
    const r = await ask();
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    const k = await r.json();
    assert.deepEqual([k.v, k.id.length, Buffer.from(k.key, 'base64').length], [1, 8, 32]);
    // Değiştirilmiş uygulama bulununca oturum kapatılır (app_check): anahtar alamaz.
    await db.query(`UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1`, [user.id]);
    assert.equal((await ask()).status, 401);
  });

  test('M15: istemcideki kopya aynı türdense 304; öbür türdense dosya yeniden gelir', async () => {
    await reset('2.182.0');
    const plain = await stored(giftId);
    const tag = (await get(giftId, { ...auth(), 'X-Media-Seal': '1' })).headers.get('etag');
    assert.match(tag, new RegExp(`^"${giftId}\\.[0-9a-f]{8}"$`));
    const { forgetMedia } = await import('../src/modules/media/images.service.js');
    for (const cold of [false, true]) {
      if (cold) { forgetMedia(giftId); access._resetMediaAccess(); }
      assert.equal((await get(giftId, { ...auth(), 'X-Media-Seal': '1', 'If-None-Match': tag })).status, 304);
      if (cold) { forgetMedia(giftId); access._resetMediaAccess(); }
      const again = await get(giftId, { ...auth(), 'X-Media-Seal': '1', 'If-None-Match': `"${giftId}"` });
      assert.equal(again.status, 200);
      assert.deepEqual(await unseal(await body(again)), plain);
    }
  });

  test('M16: depo (R2) açıkken şifreli dosyayı sunucu depodan okur; depo cevap vermezse veritabanı kopyası; metin dosyası sıkıştırılır', async () => {
    await reset('2.182.0');
    const lottie = Buffer.from(JSON.stringify({ w: 750, h: 1624, layers: Array.from({ length: 400 }, (_, i) => ({ ind: i, nm: 'katman' })) }));
    const id = (await db.query(
      `INSERT INTO media_files(kind, mime, ext, size_bytes, data, meta) VALUES('lottie','application/json','json',$1,$2,'{"purpose":"gift"}') RETURNING id`, [lottie.length, lottie])).rows[0].id;
    media.push(id);
    await db.query(`UPDATE media_files SET storage_key = 'media/' || id || '.json' WHERE id = $1`, [id]);
    for (const [k, v] of Object.entries(R2)) await setKey(k, v);
    cfgSvc.clearConfigCache();
    const { forgetMedia } = await import('../src/modules/media/images.service.js');
    const real = globalThis.fetch;
    let asked = 0; let up = true;
    globalThis.fetch = (u, o) => {
      if (!String(u).startsWith('https://acc.r2.cloudflarestorage.com/')) return real(u, o);
      asked++;
      return Promise.resolve(up ? new Response(lottie, { status: 200 }) : new Response('x', { status: 503 }));
    };
    try {
      for (up of [true, false]) {
        forgetMedia(id);
        const r = await get(id, { ...auth(), 'X-Media-Seal': '1' });
        assert.equal(r.status, 200);
        const b = await body(r);
        assert.ok(b.length < lottie.length / 4, 'sıkıştırılmış gider');
        assert.deepEqual(await unseal(b), lottie);
      }
      assert.ok(asked >= 2);
    } finally {
      globalThis.fetch = real;
      await db.query(`DELETE FROM app_config WHERE key = ANY($1)`, [Object.keys(R2)]);
      for (const r of savedRows.filter((x) => x.key in R2)) await db.query(`INSERT INTO app_config(key, value) VALUES($1,$2)`, [r.key, JSON.stringify(r.value)]);
      cfgSvc.clearConfigCache();
    }
  });

  test('M17: Etkinlikler sayfası — korumalı simge sayfanın içine konur; dış adres ve emoji aynı kalır', async () => {
    const { withIcons } = await import('../src/modules/rooms/room_activities.routes.js');
    const { data } = (await db.query(`SELECT data FROM media_files WHERE id = $1`, [giftId])).rows[0];
    const own = `data:image/webp;base64,${data.toString('base64')}`;
    const gone = crypto.randomUUID();
    const rows = await withIcons([
      { icon: `/media/${giftId}.webp` }, { icon: `https://ornek.test/media/${giftId}.s125.webp` }, { icon: `/media/${gone}.png` },
      { icon: `https://ornek.com/media/${gone}.png` }, { icon: 'https://ornek.com/x.png' }, { icon: '🎲' }, { icon: null },
    ]);
    assert.deepEqual(rows.map((r) => r.icon), [own, own, '🎮', `https://ornek.com/media/${gone}.png`, 'https://ornek.com/x.png', '🎲', null]);
  });
});
