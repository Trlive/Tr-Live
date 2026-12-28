// Müstehcenlik denetimi — gerçek PostgreSQL + gerçek HTTP (izole test veritabanında).
//  I1 normal fotoğraf (gerçek model) profil fotoğrafı olur, kayıt yazılmaz
//  I2 açık müstehcen: 422, görsel SAKLANMAZ, profil değişmez, deneme kaydedilir
//  I3 şüpheli: kabul edilir ama yalnız sahibi ve yetkili görür (başkasına / kimliksize 404, önbelleğe alınmaz)
//  I4 24 saatte 3 reddedilen deneme: yükleme 429 ile kapanır
//  I5 yetkili onaylar: herkese açılır; ikinci karar 409
//  I6 yetkili kaldırır: profil fotoğrafı boşalır, dosya silinir, uyarı (strike) yazılır
//  I7 normal kullanıcı inceleme ekranına erişemez
//  I8 kaldırılan görselin adresi hiçbir yerde kalmaz (gönderi, oda kapağı, sonraki odanın kapağı, yedek profil fotoğrafı)
//  I9 silinen hesabın başkasının odasına / ailesine yüklediği görsel de kalmaz; yönetici banner'ı silinmez
//  I10 açılınca belleği dolduran dev görsel alınmaz; aynı anda çok yükleme sunucuyu yormaz
//  I11 hareketli WebP profil fotoğrafı denetlenir ve onay beklemeden herkese görünür
//  I12 taranamayan fotoğraf sonradan kendiliğinden taranır: temiz olan herkese açılır, şüpheli olan yetkiliyi bekler,
//      hata sürerse aralık açılır; eski "açık giyim" kaydı onaylanır, yetkilinin kararına dokunulmaz
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const skip = !process.env.DATABASE_URL && 'DATABASE_URL yok';
process.env.JWT_SECRET ||= 'image-moderation-pg-test-secret-0123456789ab';
process.env.FIREWALL_ENABLED = 'false';
process.env.NODE_ENV ||= 'test';
const rnd = () => Math.random().toString(36).slice(2, 10);
const V = { 'X-App-Version': '9.9.9' };
let hasFfmpeg = true;
try { execFileSync('ffmpeg', ['-hide_banner', '-version'], { stdio: 'ignore' }); } catch { hasFfmpeg = false; }

describe('Görsel müstehcenlik denetimi (PostgreSQL + HTTP)', { skip: skip || (!hasFfmpeg && 'ffmpeg yok'), timeout: 30000 }, () => {
  let db; let server; let base; let mod;
  let alice; let bob; let at; let bt; let adminAt;
  const users = [];
  const jpg = () => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `testsrc=size=320x240:decimals=${Math.floor(Math.random() * 3)}`, '-frames:v', '1', '-f', 'mjpeg', 'pipe:1']);

  const upload = (token, buf) => fetch(`${base}/api/me/avatar`, { method: 'PUT', headers: { ...V, Authorization: `Bearer ${token}`, 'Content-Type': 'image/jpeg' }, body: buf });
  const media = (url, token) => fetch(`${base}${url}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const call = async (method, path, token) => {
    const r = await fetch(`${base}${path}`, { method, headers: { ...V, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const avatarOf = async (id) => (await db.query(`SELECT avatar_url FROM users WHERE id = $1`, [id])).rows[0].avatar_url;

  before(async () => {
    db = await import('../src/infrastructure/database/database.js');
    mod = await import('../src/modules/media/image_moderation.service.js');
    const { signToken } = await import('../src/middleware/authentication/auth.js');
    const { signAccess } = await import('../src/modules/users/sessions.service.js');
    const { app } = await import('../src/app.js');
    await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
    base = `http://127.0.0.1:${server.address().port}`;
    const mk = async (extra = '') => {
      const u = (await db.query(`INSERT INTO users(username, display_name${extra ? ', system_role, totp_enabled_at' : ''}) VALUES($1,$1${extra}) RETURNING *`, ['im_' + rnd()])).rows[0];
      users.push(u.id);
      return u;
    };
    alice = await mk(); bob = await mk();
    at = signToken(alice); bt = signToken(bob);
    const adm = await mk(`,'admin',NOW()`);
    const sid = (await db.query(`INSERT INTO user_sessions(user_id, refresh_hash, expires_at, mfa_at) VALUES($1,$2,NOW() + INTERVAL '1 hour',NOW()) RETURNING id`, [adm.id, rnd().padEnd(64, '0')])).rows[0].id;
    adminAt = signAccess(adm, sid);
  });

  after(async () => {
    mod?.setScorerForTest(null);
    if (server) await new Promise((r) => server.close(r));
    if (!db) return;
    await db.query(`DELETE FROM media_files WHERE created_by = ANY($1::uuid[])`, [users]);
    await db.query(`DELETE FROM rooms WHERE owner_id = ANY($1::uuid[])`, [users]);
    await db.query(`DELETE FROM financial_audit_logs WHERE admin_id = ANY($1::uuid[]) OR user_id = ANY($1::uuid[])`, [users]).catch(() => {});
    await db.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [users]);
    await db.closeDb?.();
  });

  test('I1 normal fotoğraf (gerçek model) kabul edilir, kayıt yazılmaz', async () => {
    const r = await upload(at, jpg());
    assert.equal(r.status, 200, await r.clone().text());
    const { url } = await r.json();
    assert.equal(await avatarOf(alice.id), url);
    assert.equal((await db.query(`SELECT COUNT(*)::int AS n FROM image_moderation WHERE user_id = $1`, [alice.id])).rows[0].n, 0);
    assert.equal((await media(url)).status, 200, 'herkese açık');
  });

  test('I2 açık müstehcen: 422, saklanmaz, profil değişmez, deneme kaydedilir', async () => {
    const before = await avatarOf(alice.id);
    const files = (await db.query(`SELECT COUNT(*)::int AS n FROM media_files WHERE created_by = $1`, [alice.id])).rows[0].n;
    mod.setScorerForTest(async () => [{ drawing: 0, hentai: 0.02, neutral: 0.03, porn: 0.93, sexy: 0.02 }]);
    const r = await upload(at, jpg());
    assert.equal(r.status, 422);
    assert.match((await r.json()).message ?? '', /topluluk kurallarına uygun değil/);
    assert.equal(await avatarOf(alice.id), before);
    assert.equal((await db.query(`SELECT COUNT(*)::int AS n FROM media_files WHERE created_by = $1`, [alice.id])).rows[0].n, files, 'görsel saklanmadı');
    const rec = (await db.query(`SELECT verdict, media_id, url, scores FROM image_moderation WHERE user_id = $1`, [alice.id])).rows;
    assert.equal(rec.length, 1);
    assert.equal(rec[0].verdict, 'rejected');
    assert.equal(rec[0].media_id, null);
    assert.equal(rec[0].url, null);
    assert.equal(rec[0].scores.porn, 0.93);
  });

  let pendingUrl; let pendingId;
  test('I3 şüpheli: kabul edilir, yalnız sahibi ve yetkili görür', async () => {
    mod.setScorerForTest(async () => [{ drawing: 0, hentai: 0.05, neutral: 0.5, porn: 0.4, sexy: 0.05 }]);
    const r = await upload(bt, jpg());
    assert.equal(r.status, 200);
    pendingUrl = (await r.json()).url;
    assert.equal(await avatarOf(bob.id), pendingUrl);
    const row = (await db.query(`SELECT id, verdict, media_id FROM image_moderation WHERE user_id = $1`, [bob.id])).rows[0];
    assert.equal(row.verdict, 'pending');
    pendingId = row.id;
    assert.equal((await db.query(`SELECT meta->>'mod' AS m FROM media_files WHERE id = $1`, [row.media_id])).rows[0].m, 'pending');
    assert.equal((await media(pendingUrl)).status, 404, 'kimliksiz göremez');
    assert.equal((await media(pendingUrl, at)).status, 404, 'başka kullanıcı göremez');
    const own = await media(pendingUrl, bt);
    assert.equal(own.status, 200, 'sahibi görür');
    assert.match(own.headers.get('cache-control') ?? '', /no-store/);
    assert.equal((await media(pendingUrl, adminAt)).status, 200, 'yetkili görür');
    const list = await call('GET', '/api/admin/image-review', adminAt);
    assert.equal(list.status, 200);
    assert.ok(list.body.items.some((x) => x.id === String(pendingId) && x.url === pendingUrl));
    assert.ok(list.body.counts.pending >= 1);
    assert.equal(list.body.scanner.ok, true, 'I1 gerçek modelle taradı');
  });

  test('I4 24 saatte 3 reddedilen deneme: yükleme kapanır', async () => {
    mod.setScorerForTest(async () => [{ drawing: 0, hentai: 0, neutral: 0.05, porn: 0.95, sexy: 0 }]);
    assert.equal((await upload(at, jpg())).status, 422);
    assert.equal((await upload(at, jpg())).status, 422);
    mod.setScorerForTest(null);
    const r = await upload(at, jpg());
    assert.equal(r.status, 429, 'üçüncü redden sonra masum fotoğraf bile kabul edilmez');
    assert.match((await r.json()).message ?? '', /24 saat/);
    const list = await call('GET', '/api/admin/image-review?verdict=rejected', adminAt);
    assert.ok(list.body.items.filter((x) => x.user?.id === alice.id).length >= 3);
    assert.ok(list.body.counts.locked >= 1);
  });

  test('I7 normal kullanıcı inceleme ekranına erişemez', async () => {
    assert.equal((await call('GET', '/api/admin/image-review', at)).status, 403);
    assert.equal((await call('POST', `/api/admin/image-review/${pendingId}/approve`, bt)).status, 403, 'kendi fotoğrafını onaylayamaz');
  });

  test('I5 onay: herkese açılır, ikinci karar 409', async () => {
    assert.equal((await call('POST', `/api/admin/image-review/${pendingId}/approve`, adminAt)).status, 200);
    assert.equal((await media(pendingUrl)).status, 200);
    assert.equal((await call('POST', `/api/admin/image-review/${pendingId}/remove`, adminAt)).status, 409);
  });

  test('I6 kaldırma: profil fotoğrafı boşalır, dosya silinir, uyarı yazılır', async () => {
    mod.setScorerForTest(async () => [{ drawing: 0, hentai: 0.5, neutral: 0.4, porn: 0.05, sexy: 0.05 }]);
    const r = await upload(bt, jpg());
    assert.equal(r.status, 200);
    const url = (await r.json()).url;
    const id = (await db.query(`SELECT id FROM image_moderation WHERE user_id = $1 AND verdict = 'pending'`, [bob.id])).rows[0].id;
    const strikes = (await db.query(`SELECT COUNT(*)::int AS n FROM moderation_strikes WHERE user_id = $1`, [bob.id])).rows[0].n;
    assert.equal((await call('POST', `/api/admin/image-review/${id}/remove`, adminAt)).status, 200);
    assert.equal(await avatarOf(bob.id), null);
    assert.equal((await media(url, adminAt)).status, 404, 'dosya silindi');
    assert.equal((await db.query(`SELECT verdict FROM image_moderation WHERE id = $1`, [id])).rows[0].verdict, 'removed');
    assert.equal((await db.query(`SELECT COUNT(*)::int AS n FROM moderation_strikes WHERE user_id = $1`, [bob.id])).rows[0].n, strikes + 1);
    mod.setScorerForTest(null);
  });

  const one = async (sql, args) => (await db.query(sql, args)).rows[0];
  const file = async (owner, purpose, meta = {}) => {
    const id = (await one(`INSERT INTO media_files(kind, mime, ext, size_bytes, data, meta, created_by) VALUES('upload','image/jpeg','jpg',1,'x',$2,$1) RETURNING id`,
      [owner, JSON.stringify({ ...meta, purpose })])).id;
    return { id, url: `/media/${id}.jpg` };
  };
  const mkRoom = async (owner, cover) => {
    const id = (await one(`INSERT INTO rooms(name, room_type, seat_count, owner_id, cover_url) VALUES('Kapak','audio',8,$1,$2) RETURNING id`, [owner, cover])).id;
    await db.query(`INSERT INTO room_profiles(owner_id, room_type, name, cover_url) VALUES($1,'audio','Kapak',$2)
      ON CONFLICT (owner_id, room_type) DO UPDATE SET cover_url = EXCLUDED.cover_url`, [owner, cover]);
    return id;
  };
  const covers = async (room, owner) => [
    (await one(`SELECT cover_url FROM rooms WHERE id = $1`, [room])).cover_url,
    (await one(`SELECT cover_url FROM room_profiles WHERE owner_id = $1 AND room_type = 'audio'`, [owner])).cover_url,
  ];

  test('I8 kaldırılan görselin adresi hiçbir yerde kalmaz, diğer görsellere dokunulmaz', async () => {
    const f = await file(bob.id, 'post', { mod: 'pending' });
    const keep = await file(bob.id, 'post');
    const review = (await one(`INSERT INTO image_moderation(user_id, purpose, verdict, media_id, url) VALUES($1,'post','pending',$2,$3) RETURNING id`, [bob.id, f.id, f.url])).id;
    const post = async (body, url) => (await one(`INSERT INTO posts(user_id, body, image_url) VALUES($1,$2,$3) RETURNING id`, [bob.id, body, url])).id;
    const photo = await post('', f.url); const texted = await post('yazılı', f.url); const other = await post('', keep.url);
    const room = await mkRoom(bob.id, f.url);
    await db.query(`UPDATE users SET avatar_url = $2, avatar_animated = TRUE, static_avatar_url = $3, cover_url = $2 WHERE id = $1`, [bob.id, keep.url, f.url]);

    assert.equal((await call('POST', `/api/admin/image-review/${review}/remove`, adminAt)).status, 200);
    const p = Object.fromEntries((await db.query(`SELECT id, is_removed, image_url FROM posts WHERE user_id = $1`, [bob.id])).rows.map((x) => [x.id, x]));
    assert.equal(p[photo].is_removed, true, 'yalnız fotoğraftan oluşan gönderi kalkar');
    assert.deepEqual([p[texted].is_removed, p[texted].image_url], [false, null], 'yazılı gönderi yazısıyla kalır');
    assert.deepEqual([p[other].is_removed, p[other].image_url], [false, keep.url]);
    assert.deepEqual(await covers(room, bob.id), [null, null]);
    const u = await one(`SELECT avatar_url, avatar_animated, static_avatar_url, cover_url FROM users WHERE id = $1`, [bob.id]);
    assert.deepEqual(u, { avatar_url: keep.url, avatar_animated: true, static_avatar_url: null, cover_url: keep.url }, 'kaldırılan yedek fotoğrafa dönülmez');
  });

  test('I9 hesap silme: yüklediği görseller kalkar, kırık adres kalmaz; uygulama görselleri durur', async () => {
    const { deleteAccount } = await import('../src/modules/users/account_delete.service.js');
    const gone = await one(`INSERT INTO users(username, display_name) VALUES($1,$1) RETURNING *`, ['im_' + rnd()]);
    users.push(gone.id);
    const cover = await file(gone.id, 'room_cover'); const logo = await file(gone.id, 'family_logo'); const still = await file(gone.id, 'avatar');
    const anim = await file(gone.id, 'avatar_animated'); const banner = await file(gone.id, 'banner'); const wait = await file(gone.id, 'dm', { mod: 'pending' });
    await db.query(`INSERT INTO image_moderation(user_id, purpose, verdict, media_id, url) VALUES($1,'dm','pending',$2,$3)`, [gone.id, wait.id, wait.url]);
    await db.query(`UPDATE users SET avatar_url = $2, avatar_animated = TRUE, static_avatar_url = $3 WHERE id = $1`, [gone.id, anim.url, still.url]);
    const room = await mkRoom(alice.id, cover.url); // yardımcı sahip olarak başkasının odasına yüklemiş
    const family = (await one(`INSERT INTO families(name, owner_id, logo_url) VALUES($1,$2,$3) RETURNING id`, ['im_' + rnd(), alice.id, logo.url])).id;
    try {
      await deleteAccount(gone.id);
      const left = (await db.query(`SELECT id FROM media_files WHERE created_by = $1`, [gone.id])).rows.map((x) => x.id);
      assert.deepEqual(left, [banner.id]);
      assert.deepEqual(await covers(room, alice.id), [null, null]);
      assert.equal((await one(`SELECT logo_url FROM families WHERE id = $1`, [family])).logo_url, null);
      const u = await one(`SELECT account_status, avatar_url, avatar_animated, static_avatar_url FROM users WHERE id = $1`, [gone.id]);
      assert.deepEqual(u, { account_status: 'deleted', avatar_url: null, avatar_animated: false, static_avatar_url: null }, 'süpürücü eski fotoğrafı geri getiremez');
      assert.equal((await one(`SELECT COUNT(*)::int AS n FROM image_moderation WHERE user_id = $1 AND verdict = 'pending'`, [gone.id])).n, 0, 'silinmiş görsel inceleme beklemez');
    } finally {
      await db.query(`DELETE FROM families WHERE id = $1`, [family]);
    }
  });

  test('I10 dev görsel alınmaz; aynı anda gelen yüklemelerde en çok 2 ffmpeg çalışır', async () => {
    mod.setScorerForTest(null);
    const ihdr = Buffer.from(await (async () => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:size=64x64', '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1']))());
    ihdr.writeUInt32BE(16000, 16); ihdr.writeUInt32BE(16000, 20); // başlığı 16000x16000 diyen küçük dosya
    const put = (buf, type) => fetch(`${base}/api/me/cover`, { method: 'PUT', headers: { ...V, Authorization: `Bearer ${bt}`, 'Content-Type': type }, body: buf });
    const before = (await one(`SELECT COUNT(*)::int AS n FROM media_files WHERE created_by = $1`, [bob.id])).n;
    const r = await put(ihdr, 'image/png');
    assert.equal(r.status, 400);
    assert.match((await r.json()).message, /çok büyük/);
    assert.equal((await one(`SELECT COUNT(*)::int AS n FROM media_files WHERE created_by = $1`, [bob.id])).n, before);
    let peak = 0;
    const watch = setInterval(() => {
      const n = execFileSync('sh', ['-c', `ps -o comm= --ppid ${process.pid} | grep -c ffmpeg || true`]).toString().trim();
      peak = Math.max(peak, Number(n));
    }, 15);
    const pics = Array.from({ length: 8 }, () => jpg());
    const all = await Promise.all(pics.map((b) => put(b, 'image/jpeg')));
    clearInterval(watch);
    assert.deepEqual(all.map((x) => x.status), Array(8).fill(200));
    assert.ok(peak <= 2, `aynı anda ${peak} ffmpeg`);
  });

  test('I11 hareketli WebP profil fotoğrafı onay beklemez', async () => {
    const lvl = (await one(`SELECT MIN(level) AS level FROM wip_tiers WHERE COALESCE((features->>'animatedAvatar')::boolean, FALSE)`)).level;
    await db.query(`INSERT INTO user_wip(user_id, level, starts_at, expires_at, is_active) VALUES($1,$2,NOW(),NOW() + INTERVAL '1 day',TRUE)`, [bob.id, lvl]);
    const webp = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=240x240:rate=10:duration=2', '-c:v', 'libwebp_anim', '-f', 'webp', 'pipe:1']);
    const r = await fetch(`${base}/api/me/avatar`, { method: 'PUT', headers: { ...V, Authorization: `Bearer ${bt}`, 'Content-Type': 'image/webp' }, body: webp });
    const b = await r.json();
    assert.deepEqual([r.status, b.animated], [200, true], JSON.stringify(b));
    assert.equal((await media(b.url)).status, 200, 'başkaları da görür');
    assert.equal((await one(`SELECT COUNT(*)::int AS n FROM image_moderation WHERE url = $1`, [b.url])).n, 0);
  });

  test('I12 taranamayan fotoğraf kendiliğinden yeniden taranır', async () => {
    const { rescanPending } = await import('../src/modules/media/image_rescan.service.js');
    const u = await one(`INSERT INTO users(username, display_name) VALUES($1,$1) RETURNING *`, ['im_' + rnd()]);
    users.push(u.id);
    const { signToken } = await import('../src/middleware/authentication/auth.js');
    const ut = signToken(u);
    const rowOf = (url) => one(`SELECT id, verdict, reason, scan_error, scan_tries, scan_next > NOW() AS later, scan_next = 'infinity' AS done FROM image_moderation WHERE url = $1`, [url]);
    const broken = async () => { throw new Error("Unrecognized option 'vsync'"); };

    mod.setScorerForTest(broken);
    const r = await upload(ut, jpg());
    assert.equal(r.status, 200);
    const { url } = await r.json();
    let row = await rowOf(url);
    assert.deepEqual([row.verdict, row.reason], ['pending', 'scan_failed']);
    assert.match(row.scan_error, /vsync/, 'neden panelde görünür');
    assert.equal((await media(url)).status, 404, 'taranmadan başkasına görünmez');

    await rescanPending(500); // tarayıcı hâlâ bozuk
    row = await rowOf(url);
    assert.deepEqual([row.verdict, row.scan_tries, row.later], ['pending', 1, true], 'aralık açılır, art arda denenmez');
    mod.setScorerForTest(async () => [{ drawing: 0, hentai: 0, neutral: 0.2, porn: 0.02, sexy: 0.78 }]);
    await rescanPending(500);
    assert.equal((await rowOf(url)).verdict, 'pending', 'sırası gelmeden taranmaz');
    await db.query(`UPDATE image_moderation SET scan_next = NOW() WHERE id = $1`, [row.id]);
    await rescanPending(500);
    row = await rowOf(url);
    assert.deepEqual([row.verdict, row.reason, row.scan_error], ['approved', 'auto', null]);
    assert.equal((await media(url)).status, 200, 'temiz fotoğraf kimse onaylamadan herkese açılır');

    // Gerçek modelle: şüpheli görünen eski kayıt ile yetkilinin kararı.
    const mk = async (scores, reason, verdict = 'pending') => {
      const f = await file(u.id, 'post', verdict === 'pending' ? { mod: 'pending' } : {});
      await db.query(`UPDATE media_files SET data = $2 WHERE id = $1`, [f.id, jpg()]);
      await db.query(`INSERT INTO image_moderation(user_id, purpose, verdict, media_id, url, scores, reason) VALUES($1,'post',$2,$3,$4,$5,$6)`, [u.id, verdict, f.id, f.url, scores, reason]);
      return f.url;
    };
    const sexy = await mk({ porn: 0.05, hentai: 0.01, sexy: 0.93 }, 'model');
    const suspect = await mk(null, 'scan_failed');
    const waiting = await mk({ porn: 0.5, hentai: 0.01, sexy: 0.2 }, 'model');
    const removed = await mk(null, 'scan_failed', 'removed');
    mod.setScorerForTest(null);
    await db.query(`UPDATE image_moderation SET scan_next = 'infinity' WHERE url = $1`, [suspect]);
    await rescanPending(500);
    assert.equal((await rowOf(sexy)).verdict, 'approved', 'yalnız açık giyim artık beklemez');
    assert.deepEqual([(await rowOf(waiting)).verdict, (await rowOf(waiting)).scan_tries], ['pending', 0], 'çıplaklık şüphesi yetkiliyi bekler');
    assert.equal((await rowOf(removed)).verdict, 'removed');
    await db.query(`UPDATE image_moderation SET scan_next = NOW() WHERE url = $1`, [suspect]);
    mod.setScorerForTest(async () => [{ drawing: 0, hentai: 0, neutral: 0.2, porn: 0.6, sexy: 0.2 }]);
    await rescanPending(500);
    row = await rowOf(suspect);
    assert.deepEqual([row.verdict, row.reason, row.done], ['pending', 'model', true]);
    assert.equal((await media(suspect)).status, 404);
    mod.setScorerForTest(null);
  });
});
