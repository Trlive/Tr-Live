// Müstehcenlik denetimi — gerçek PostgreSQL + gerçek HTTP (izole test veritabanında).
//  I1 normal fotoğraf (gerçek model) profil fotoğrafı olur, kayıt yazılmaz
//  I2 açık müstehcen: 422, görsel SAKLANMAZ, profil değişmez, deneme kaydedilir
//  I3 şüpheli: kabul edilir ama yalnız sahibi ve yetkili görür (başkasına / kimliksize 404, önbelleğe alınmaz)
//  I4 24 saatte 3 reddedilen deneme: yükleme 429 ile kapanır
//  I5 yetkili onaylar: herkese açılır; ikinci karar 409
//  I6 yetkili kaldırır: profil fotoğrafı boşalır, dosya silinir, uyarı (strike) yazılır
//  I7 normal kullanıcı inceleme ekranına erişemez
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
});
