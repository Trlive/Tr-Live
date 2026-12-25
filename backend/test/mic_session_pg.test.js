// Mikrofon oturumu maaş saatinin kaynağıdır (payroll/agency_metrics). Kural: kişi koltuktaysa tam bir açık oturumu vardır,
// koltukta / odada değilse açık oturumu yoktur. İstekler aynı anda gelse de bozulmamalı.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startPgApp, skipPg, rnd } from './pg_app.js';

describe('Mikrofon oturumu (PostgreSQL + HTTP)', { skip: skipPg }, () => {
  let app, room, owner, ownerToken;
  const U = [];
  const openOf = async (userId) => Number((await app.one(`SELECT COUNT(*)::int AS n FROM mic_sessions WHERE user_id = $1 AND ended_at IS NULL`, [userId])).n);
  const seatOf = async (userId) => (await app.one(`SELECT seat_index FROM room_members WHERE room_id = $1 AND user_id = $2`, [room, userId]))?.seat_index;
  const enter = (u) => app.q(`INSERT INTO room_members(room_id, user_id, role) VALUES($1,$2,'user') ON CONFLICT DO NOTHING`, [room, u.id]);

  before(async () => {
    app = await startPgApp('mic');
    owner = await app.mkUser();
    ownerToken = await app.tokenFor(owner);
    room = (await app.one(`INSERT INTO rooms(name, room_type, seat_count, owner_id) VALUES($1,'audio',12,$2) RETURNING id`, [`oda ${rnd()}`, owner])).id;
    await app.q(`INSERT INTO room_members(room_id, user_id, role, microphone, seat_index) VALUES($1,$2,'owner',TRUE,0)`, [room, owner]);
    await app.q(`INSERT INTO mic_sessions(user_id, room_id) VALUES($1,$2)`, [owner, room]);
    for (let i = 0; i < 8; i++) { const id = await app.mkUser(); U.push({ id, token: await app.tokenFor(id) }); }
  });
  after(async () => { await app?.stop(); });

  test('koltuk isteği yoldayken odadan çıkan kişinin süresi saymaya devam etmez', async () => {
    let left = 0;
    for (let round = 0; round < 3; round++) for (const u of U) {
      await enter(u);
      const [take, leave] = await Promise.all([
        app.call('POST', `/api/rooms/${room}/mic/take`, { token: u.token }),
        app.call('POST', `/api/rooms/${room}/leave`, { token: u.token }),
      ]);
      assert.ok([200, 403].includes(take.status), `koltuk: ${take.status}`);
      assert.equal(leave.status, 200);
      assert.equal(await seatOf(u.id), undefined, 'kişi odadan çıktı');
      left += await openOf(u.id);
    }
    assert.equal(left, 0, 'odada olmayan kişilerin açık kalan mikrofon oturumu');
  });

  test('indirme ile yeniden çıkma aynı anda: koltuktaysa bir oturum, değilse sıfır', async () => {
    const bad = [];
    for (let round = 0; round < 4; round++) for (const u of U) {
      await enter(u);
      await app.call('POST', `/api/rooms/${room}/mic/take`, { token: u.token });
      await Promise.all([
        app.call('POST', `/api/rooms/${room}/mic/leave`, { token: u.token }),
        app.call('POST', `/api/rooms/${room}/mic/take`, { token: u.token }),
      ]);
      const seated = (await seatOf(u.id)) !== null;
      if ((await openOf(u.id)) !== (seated ? 1 : 0)) bad.push(seated ? 'koltukta ama süresi sayılmıyor' : 'koltukta değil ama süresi sayılıyor');
    }
    assert.deepEqual(bad, []);
  });

  test('istek modunda koltuktan indirilen kişi, yoldaki eski isteğiyle izinsiz geri çıkamaz', async () => {
    await app.q(`UPDATE rooms SET mic_request = TRUE WHERE id = $1`, [room]);
    await app.q(`DELETE FROM room_members WHERE room_id = $1 AND user_id <> $2`, [room, owner]); // önceki testin koltukları boşalsın
    const u = U[0];
    await enter(u);
    const seatAgain = () => app.q(`UPDATE room_members SET seat_index = 5, microphone = TRUE WHERE room_id = $1 AND user_id = $2`, [room, u.id]);
    let slipped = 0;
    for (let round = 0; round < 12; round++) {
      await seatAgain();
      const [take, off] = await Promise.all([
        app.call('POST', `/api/rooms/${room}/mic/take`, { token: u.token, body: { seatIndex: 6 } }),
        app.call('POST', `/api/rooms/${room}/members/${u.id}/mic-off`, { token: ownerToken }),
      ]);
      assert.ok([200, 409].includes(take.status), `${take.status}`);
      assert.equal(off.status, 200, JSON.stringify(off.body));
      if ((await seatOf(u.id)) !== null) slipped++;
    }
    assert.equal(slipped, 0, 'yetkili indirdiği hâlde koltukta kalan');
    await app.q(`UPDATE rooms SET mic_request = FALSE WHERE id = $1`, [room]);
  });

  test('oda temizleyici sahipsiz oturumu kapatır, koltuktakine dokunmaz', async () => {
    const { closeStaleMicSessions } = await import('../src/modules/rooms/mic.service.js');
    const ghost = await app.mkUser();
    await app.q(`INSERT INTO mic_sessions(user_id, room_id, started_at) VALUES($1,$2, NOW() - INTERVAL '8 hours')`, [ghost, room]);
    assert.ok((await closeStaleMicSessions()) >= 1);
    assert.equal(await openOf(ghost), 0);
    assert.equal(await openOf(owner), 1);
  });
});
