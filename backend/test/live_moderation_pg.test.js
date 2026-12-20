// Canlı yayın denetimi — gerçek PostgreSQL + gerçek HTTP (izole test veritabanında).
//  L1 moderatör sigara ihlali verir → yalnız uyarı (yayın sürer)
//  L2 ikinci ihlal (toplam 2 puan) → 1 saat yasak: mikrofon 403, oda açma 403, koltuktan indirilir
//  L3 iptal (itiraz kabul) → yasak kalan ihlallere göre yeniden hesaplanır
//  L4 yapay zekâ: ilk açık kare yalnız tekrar ister, ikinci açık kare → çıplaklık ihlali + 24 saat; sahibi olduğu oda kapanır
//  L5 koltukta olmayan / sesli odadaki kişinin karesi taranmaz
//  L6 şüpheli kare: puansız uyarı, 15 dakikada bir
//  L7 şikâyet akışı: kullanıcı "sigara" şikâyeti → panelde görünür → ihlal verilince şikâyet kapanır; reddetme çalışır
//  L8 normal kullanıcı yönetim ucuna giremez; kendine ihlal verilemez
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

const skip = !process.env.DATABASE_URL && 'DATABASE_URL yok';
process.env.JWT_SECRET ||= 'live-moderation-pg-test-secret-0123456789ab';
process.env.FIREWALL_ENABLED = 'false';
process.env.NODE_ENV ||= 'test';
const rnd = () => Math.random().toString(36).slice(2, 10);
const V = { 'X-App-Version': '9.9.9' };
// 1×1 PNG (puanlama testte taklit edilir; görsel yalnız biçim denetiminden geçmeli)
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

describe('Canlı yayın denetimi (PostgreSQL + HTTP)', { skip, timeout: 30000 }, () => {
  let db; let server; let base; let img; let live;
  let adm; let admT; let u1; let u1T; let u2; let u2T; let u3; let u3T;
  const users = []; const rooms = [];

  const call = async (method, path, token, body) => {
    const r = await fetch(`${base}${path}`, { method, headers: { ...V, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const frame = async (token, roomId) => {
    const r = await fetch(`${base}/api/live-moderation/frame?roomId=${roomId}`, { method: 'POST', headers: { ...V, Authorization: `Bearer ${token}`, 'Content-Type': 'image/png' }, body: PNG });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const bannedUntil = async (id) => (await db.query(`SELECT live_banned_until FROM users WHERE id = $1`, [id])).rows[0].live_banned_until;
  const mkRoom = async (owner, type = 'video') => {
    const id = (await db.query(`INSERT INTO rooms(name, owner_id, room_type) VALUES('lm test', $1, $2) RETURNING id`, [owner.id, type])).rows[0].id;
    rooms.push(id);
    await db.query(`INSERT INTO room_members(room_id, user_id, role, seat_index) VALUES($1,$2,'owner',0)`, [id, owner.id]);
    return id;
  };
  const seat = (roomId, u, idx) => db.query(`INSERT INTO room_members(room_id, user_id, role, seat_index) VALUES($1,$2,'user',$3)`, [roomId, u.id, idx]);

  before(async () => {
    db = await import('../src/infrastructure/database/database.js');
    img = await import('../src/modules/media/image_moderation.service.js');
    live = await import('../src/modules/moderation/live_moderation.service.js');
    const { signToken } = await import('../src/middleware/authentication/auth.js');
    const { signAccess } = await import('../src/modules/users/sessions.service.js');
    const { app } = await import('../src/app.js');
    await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
    base = `http://127.0.0.1:${server.address().port}`;
    const mk = async (extra = '') => {
      const u = (await db.query(`INSERT INTO users(username, display_name${extra ? ', system_role, totp_enabled_at' : ''}) VALUES($1,$1${extra}) RETURNING *`, ['lm_' + rnd()])).rows[0];
      users.push(u.id);
      return u;
    };
    u1 = await mk(); u2 = await mk(); u3 = await mk();
    u1T = signToken(u1); u2T = signToken(u2); u3T = signToken(u3);
    adm = await mk(`,'admin',NOW()`);
    const sid = (await db.query(`INSERT INTO user_sessions(user_id, refresh_hash, expires_at, mfa_at) VALUES($1,$2,NOW() + INTERVAL '1 hour',NOW()) RETURNING id`, [adm.id, rnd().padEnd(64, '0')])).rows[0].id;
    admT = signAccess(adm, sid);
    live.resetFrameStateForTest();
  });

  after(async () => {
    img?.setScorerForTest(null);
    live?.resetFrameStateForTest();
    if (server) await new Promise((r) => server.close(r));
    if (!db) return;
    await db.query(`DELETE FROM reports WHERE reporter_id = ANY($1::uuid[])`, [users]).catch(() => {});
    await db.query(`DELETE FROM financial_audit_logs WHERE admin_id = ANY($1::uuid[]) OR user_id = ANY($1::uuid[])`, [users]).catch(() => {});
    await db.query(`DELETE FROM live_violations WHERE user_id = ANY($1::uuid[])`, [users]);
    await db.query(`DELETE FROM rooms WHERE id = ANY($1::uuid[])`, [rooms]).catch(() => {});
    await db.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [users]);
    await db.closeDb?.();
  });

  test('L1 sigara ihlali: yalnız uyarı, yasak yok', async () => {
    const r = await call('POST', '/api/admin/live-violations', admT, { userId: u1.id, category: 'smoking', note: 'test' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.action, 'warning');
    assert.equal(r.body.total, 1);
    assert.equal(await bannedUntil(u1.id), null);
    const audit = (await db.query(`SELECT COUNT(*)::int AS n FROM financial_audit_logs WHERE admin_id = $1 AND action = 'live_violation'`, [adm.id])).rows[0].n;
    assert.equal(audit, 1, 'denetim kaydı');
  });

  test('L2 ikinci ihlal → 1 saat yasak; mikrofon ve oda açma 403; koltuktan inilir', async () => {
    const roomId = await mkRoom(u2);
    await seat(roomId, u1, 1);
    const r = await call('POST', '/api/admin/live-violations', admT, { userId: u1.id, category: 'alcohol' });
    assert.equal(r.status, 201);
    assert.equal(r.body.action, 'ban');
    assert.equal(r.body.banMinutes, 60);
    const until = await bannedUntil(u1.id);
    assert.ok(until && new Date(until) - Date.now() > 55 * 60e3);
    const m = (await db.query(`SELECT seat_index FROM room_members WHERE room_id = $1 AND user_id = $2`, [roomId, u1.id])).rows[0];
    assert.equal(m?.seat_index ?? null, null, 'koltuktan indirildi');
    const mic = await call('POST', `/api/rooms/${roomId}/mic/take`, u1T, {});
    assert.equal(mic.status, 403);
    assert.match(mic.body.message, /tarihine kadar yayın yapamazsınız/);
    const open = await call('POST', '/api/rooms', u1T, { roomType: 'video', name: 'deneme', setup: true });
    assert.equal(open.status, 403);
    const me = await call('GET', '/api/live-moderation/me', u1T);
    assert.equal(me.status, 200);
    assert.equal(me.body.points, 2);
    assert.ok(me.body.liveBannedUntil);
  });

  test('L3 iptal: yasak kalkar (kalan ihlal yalnız uyarı)', async () => {
    const last = (await db.query(`SELECT id FROM live_violations WHERE user_id = $1 AND action = 'ban'`, [u1.id])).rows[0].id;
    const r = await call('POST', `/api/admin/live-violations/${last}/revoke`, admT);
    assert.equal(r.status, 200);
    assert.equal(r.body.liveBannedUntil, null);
    assert.equal(await bannedUntil(u1.id), null);
    assert.equal((await call('POST', `/api/admin/live-violations/${last}/revoke`, admT)).status, 409, 'ikinci iptal');
  });

  test('L4 yapay zekâ: ilk açık kare tekrar ister, ikincisi 24 saat yasak + oda kapanır', async () => {
    const roomId = await mkRoom(u3);
    img.setScorerForTest(async () => [{ drawing: 0, hentai: 0.01, neutral: 0.02, porn: 0.95, sexy: 0.02 }]);
    const a = await frame(u3T, roomId);
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.deepEqual([a.body.recheck, a.body.action], [true, null]);
    assert.equal(await bannedUntil(u3.id), null, 'tek kare yayını kesmez');
    const b = await frame(u3T, roomId);
    assert.equal(b.body.action, 'ban');
    const v = (await db.query(`SELECT category, source, points, ban_minutes, scores FROM live_violations WHERE user_id = $1`, [u3.id])).rows[0];
    assert.deepEqual([v.category, v.source, v.points, v.ban_minutes], ['nudity', 'ai', 3, 1440]);
    assert.ok(v.scores.porn > 0.9, 'puanlar kayıtlı (kare değil)');
    assert.equal((await db.query(`SELECT is_active FROM rooms WHERE id = $1`, [roomId])).rows[0].is_active, false, 'oda kapandı');
  });

  test('L5 koltukta olmayan / sesli oda: kare taranmaz', async () => {
    const vroom = await mkRoom(u2);
    await db.query(`INSERT INTO room_members(room_id, user_id, role) VALUES($1,$2,'user')`, [vroom, u1.id]);
    const r1 = await frame(u1T, vroom);
    assert.equal(r1.body.skipped, true);
    const aroom = await mkRoom(adm, 'audio');
    await seat(aroom, u1, 2);
    const r2 = await frame(u1T, aroom);
    assert.equal(r2.body.skipped, true);
    const bad = await fetch(`${base}/api/live-moderation/frame?roomId=${vroom}`, { method: 'POST', headers: { ...V, Authorization: `Bearer ${u1T}`, 'Content-Type': 'image/png' }, body: Buffer.from('xx') });
    assert.equal(bad.status, 400);
  });

  test('L6 şüpheli kare: puansız uyarı, 15 dakikada bir', async () => {
    live.resetFrameStateForTest();
    const roomId = await mkRoom(adm); // yöneticinin odası; koltuğa u2 oturur
    await seat(roomId, u2, 3);
    img.setScorerForTest(async () => [{ drawing: 0, hentai: 0, neutral: 0.05, porn: 0.55, sexy: 0.4 }]);
    const a = await frame(u2T, roomId);
    assert.equal(a.body.action, 'warning');
    const b = await frame(u2T, roomId);
    assert.equal(b.body.action, null, 'bekleme süresinde ikinci uyarı yok');
    const v = (await db.query(`SELECT points, category FROM live_violations WHERE user_id = $1`, [u2.id])).rows;
    assert.deepEqual(v.map((x) => [x.category, x.points]), [['suggestive', 0]]);
    assert.equal(await bannedUntil(u2.id), null);
    img.setScorerForTest(null);
  });

  test('L7 şikâyet akışı: sigara şikâyeti panelde → ihlal verilince kapanır; reddetme', async () => {
    const r = await call('POST', '/api/reports', u2T, { kind: 'user', targetUserId: u1.id, reason: 'smoking', details: 'yayında sigara' });
    assert.ok([200, 201].includes(r.status), JSON.stringify(r.body));
    const list = await call('GET', '/api/admin/live-violations', admT);
    assert.equal(list.status, 200);
    const rep = list.body.reports.find((x) => x.target?.id === u1.id && x.reason === 'smoking');
    assert.ok(rep, 'şikâyet listede');
    assert.equal(rep.category, 'smoking');
    const give = await call('POST', '/api/admin/live-violations', admT, { reportId: rep.id, category: rep.category });
    assert.equal(give.status, 201);
    const st = (await db.query(`SELECT status FROM reports WHERE id = $1`, [rep.id])).rows[0].status;
    assert.equal(st, 'resolved');
    assert.equal((await call('POST', '/api/admin/live-violations', admT, { reportId: rep.id, category: 'smoking' })).status, 409);
    await call('POST', '/api/reports', u3T, { kind: 'user', targetUserId: u1.id, reason: 'alcohol' });
    const rep2 = (await call('GET', '/api/admin/live-violations', admT)).body.reports.find((x) => x.target?.id === u1.id && x.reason === 'alcohol');
    assert.equal((await call('POST', `/api/admin/live-violations/reports/${rep2.id}/dismiss`, admT)).status, 200);
    assert.equal((await call('POST', `/api/admin/live-violations/reports/${rep2.id}/dismiss`, admT)).status, 409);
  });

  test('L8 yetki: normal kullanıcı giremez; kendine ihlal verilemez; geçersiz kategori', async () => {
    assert.equal((await call('GET', '/api/admin/live-violations', u1T)).status, 403);
    assert.equal((await call('POST', '/api/admin/live-violations', u1T, { userId: u2.id, category: 'smoking' })).status, 403);
    assert.equal((await call('POST', '/api/admin/live-violations', admT, { userId: adm.id, category: 'smoking' })).status, 400);
    assert.equal((await call('POST', '/api/admin/live-violations', admT, { userId: u2.id, category: 'xx' })).status, 400);
  });
});
