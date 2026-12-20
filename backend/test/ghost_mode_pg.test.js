// Hayalet mod (SWIP) — gerçek PostgreSQL + HTTP:
//  G1 hayalet dinleyici odada gerçek üyedir (room_members satırı), herkese açık sayıda ve listede yoktur
//  G2 oda sahibi ve moderatör hayaleti görür ("ghost" işaretiyle); sıradan dinleyici görmez; kendisi kendini görür
//  G3 mikrofona çıkınca herkes görür
//  G4 oda yasağı hayalete de uygulanır (hayalet mod yasağı aşamaz)
//  G5 SWIP süresi bitince hayalet mod kendiliğinden kapanır (görünür olur)
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

const skip = !process.env.DATABASE_URL && 'DATABASE_URL yok';
process.env.NODE_ENV ||= 'test';
const rnd = () => Math.random().toString(36).slice(2, 10);

describe('Hayalet mod (PostgreSQL)', { skip, timeout: 60000 }, () => {
  let db; let server; let base; let room; const U = {}; const T = {};
  const call = async (method, path, token, body) => {
    const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const listOf = async (who) => (await call('GET', `/api/rooms/${room.id}/members`, T[who])).body;

  before(async () => {
    db = await import('../src/infrastructure/database/database.js');
    const { signToken } = await import('../src/middleware/authentication/auth.js');
    for (const k of ['host', 'mod', 'viewer', 'ghost', 'banned']) {
      U[k] = (await db.query(`INSERT INTO users(username, display_name) VALUES($1,$1) RETURNING *`, ['gh_' + k + '_' + rnd()])).rows[0];
      T[k] = signToken(U[k]);
    }
    for (const k of ['ghost', 'banned']) {
      await db.query(`UPDATE users SET ghost_mode = TRUE WHERE id = $1`, [U[k].id]);
      await db.query(`INSERT INTO user_wip(user_id, level, starts_at, expires_at) VALUES($1, 11, NOW(), NOW() + INTERVAL '1 day')`, [U[k].id]);
    }
    room = (await db.query(
      `INSERT INTO rooms(name, room_type, seat_count, owner_id, tags, theme, room_number) VALUES('Hayalet testi','audio',8,$1,'{}','default',$2) RETURNING *`,
      [U.host.id, 900000000 + Math.floor(Math.random() * 99999999)],
    )).rows[0];
    await db.query(`INSERT INTO room_members(room_id, user_id, role, microphone, seat_index) VALUES($1,$2,'owner',TRUE,0)`, [room.id, U.host.id]);
    await db.query(`INSERT INTO room_members(room_id, user_id, role) VALUES($1,$2,'moderator'),($1,$3,'user'),($1,$4,'user')`, [room.id, U.mod.id, U.viewer.id, U.ghost.id]);
    const { app } = await import('../src/app.js');
    await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    server?.close();
    if (!db) return;
    await db.query(`DELETE FROM rooms WHERE id = $1`, [room?.id]).catch(() => {});
    await db.query(`DELETE FROM room_bans WHERE owner_id = $1`, [U.host?.id]).catch(() => {});
    await db.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [Object.values(U).map((u) => u.id)]).catch(() => {});
  });

  test('G1 + G2 hayalet gerçek üye; yalnız sahip / moderatör / kendisi görür', async () => {
    assert.equal((await db.query(`SELECT is_ghost($1) AS g`, [U.ghost.id])).rows[0].g, true);
    assert.equal((await db.query(`SELECT COUNT(*)::int AS n FROM room_members WHERE room_id = $1`, [room.id])).rows[0].n, 4, 'gerçek üye sayısı hayaleti içerir');
    const pub = (await db.query(
      `SELECT COUNT(*)::int AS n FROM room_members rm WHERE rm.room_id = $1 AND (rm.microphone OR rm.user_id NOT IN (SELECT id FROM active_ghosts))`, [room.id])).rows[0].n;
    assert.equal(pub, 3, 'herkese açık sayı hayaleti göstermez');

    const v = await listOf('viewer');
    assert.equal(v.total, 3);
    assert.ok(!v.members.some((m) => m.userId === U.ghost.id), 'sıradan dinleyici hayaleti görmez');
    for (const who of ['host', 'mod']) {
      const l = await listOf(who);
      assert.equal(l.total, 4, `${who} hayaleti sayar`);
      const g = l.members.find((m) => m.userId === U.ghost.id);
      assert.ok(g && g.ghost === true, `${who} hayaleti işaretli görür`);
      assert.ok(!l.members.some((m) => m.userId !== U.ghost.id && m.ghost), 'başkası hayalet işaretlenmez');
    }
    const self = await listOf('ghost');
    assert.ok(self.members.some((m) => m.userId === U.ghost.id), 'kendisi kendini görür');
  });

  test('G3 mikrofona çıkınca herkes görür', async () => {
    await db.query(`UPDATE room_members SET microphone = TRUE, seat_index = 3 WHERE room_id = $1 AND user_id = $2`, [room.id, U.ghost.id]);
    const v = await listOf('viewer');
    const g = v.members.find((m) => m.userId === U.ghost.id);
    assert.ok(g && g.ghost === undefined);
    await db.query(`UPDATE room_members SET microphone = FALSE, seat_index = NULL WHERE room_id = $1 AND user_id = $2`, [room.id, U.ghost.id]);
  });

  test('G4 oda yasağı hayalete de uygulanır', async () => {
    await db.query(`INSERT INTO room_bans(owner_id, room_type, user_id, kind, banned_by) VALUES($1,'audio',$2,'block',$1)`, [U.host.id, U.banned.id]);
    const r = await call('POST', `/api/rooms/${room.id}/join`, T.banned, {});
    assert.equal(r.status, 403);
    assert.equal((await db.query(`SELECT 1 FROM room_members WHERE room_id = $1 AND user_id = $2`, [room.id, U.banned.id])).rowCount, 0);
  });

  test('G5 SWIP süresi bitince hayalet mod kapanır', async () => {
    await db.query(`UPDATE user_wip SET expires_at = NOW() - INTERVAL '1 minute' WHERE user_id = $1`, [U.ghost.id]);
    assert.equal((await db.query(`SELECT is_ghost($1) AS g`, [U.ghost.id])).rows[0].g, false);
    const v = await listOf('viewer');
    assert.ok(v.members.some((m) => m.userId === U.ghost.id));
  });
});
