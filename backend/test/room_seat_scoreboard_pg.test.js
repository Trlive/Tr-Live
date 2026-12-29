// 1 numaralı koltuk (index 0) ve sayı tahtası — gerçek PostgreSQL ve gerçek HTTP uçlarıyla.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startPgApp, skipPg } from './pg_app.js';

test('1 numaralı koltuk ve sayı tahtası', { skip: skipPg, timeout: 180e3 }, async (t) => {
  const A = await startPgApp('seat', { unlockFinance: true });
  const { hub } = await import('../src/infrastructure/websocket/realtime.js');
  const events = [];
  const real = hub.broadcastRoom;
  hub.broadcastRoom = (roomId, p) => { events.push({ ...p, roomId }); return real.call(hub, roomId, p); };
  t.after(async () => { hub.broadcastRoom = real; await A.stop(); });

  const mk = async () => { const id = await A.mkUser(); return { id, token: await A.tokenFor(id) }; };
  const ok = (r, m = '') => { assert.ok(r.status < 300, `${m} ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const bad = (r, s, m = '') => assert.equal(r.status, s, `${m} ${JSON.stringify(r.body)}`);
  const open = async (owner, extra = {}) => ok(await A.call('POST', '/api/rooms', { token: owner.token, body: { name: 'Deneme Odası', seatCount: 9, ...extra } })).room;
  const join = async (u, room) => ok(await A.call('POST', `/api/rooms/${room.id}/join`, { token: u.token }), 'giriş');
  const take = (u, room, seatIndex) => A.call('POST', `/api/rooms/${room.id}/mic/take`, { token: u.token, body: seatIndex === undefined ? {} : { seatIndex } });
  const down = (u, room) => A.call('POST', `/api/rooms/${room.id}/mic/leave`, { token: u.token });
  const post = (u, room, path, body = {}) => A.call('POST', `/api/rooms/${room.id}/${path}`, { token: u.token, body });
  const seatOf = async (u, room) => (await A.one(`SELECT seat_index FROM room_members WHERE room_id = $1 AND user_id = $2`, [room.id, u.id]))?.seat_index ?? null;
  const points = (u, room, n) => A.q(`INSERT INTO room_gift_totals(room_id, user_id, total_coins, total_count) VALUES($1,$2,$3,1)
    ON CONFLICT (room_id, user_id) DO UPDATE SET total_coins = EXCLUDED.total_coins`, [room.id, u.id, n]);
  const until = async (fn, ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 50)); } return false; };

  await t.test('sesli oda: 1 numara boşken herkes oturur, doluyken oturamaz', async () => {
    const [o, a, b] = [await mk(), await mk(), await mk()];
    const room = await open(o);
    await join(a, room); await join(b, room);
    bad(await take(a, room, 0), 409, 'sahip otururken dolu');
    ok(await down(o, room));
    assert.equal(ok(await take(a, room, 0)).seatIndex, 0);
    bad(await take(b, room, 0), 409, 'dolu');
    bad(await take(o, room, 0), 409, 'sahip de dolu koltuğa oturmaz');
    ok(await A.call('POST', `/api/rooms/${room.id}/members/${a.id}/mic-off`, { token: o.token }), 'sahip indirir');
    assert.equal(ok(await take(o, room, 0)).seatIndex, 0);
  });

  await t.test('koltuk seçilmezse önce 2 ve sonrası dolar, 1 numara en son verilir', async () => {
    const o = await mk();
    const room = await open(o, { seatCount: 2 });
    const [a, b] = [await mk(), await mk()];
    await join(a, room); await join(b, room);
    ok(await down(o, room));
    assert.equal(ok(await take(a, room)).seatIndex, 1);
    assert.equal(ok(await take(b, room)).seatIndex, 0);
  });

  await t.test('1 numara kilitlenir, davet edilir; kilitliyken yalnız yetkili oturur', async () => {
    const [o, a] = [await mk(), await mk()];
    const room = await open(o);
    await join(a, room);
    ok(await down(o, room));
    ok(await post(o, room, 'seats/0/lock', { locked: true }), 'kilitle');
    bad(await take(a, room, 0), 403, 'kilitli');
    ok(await post(o, room, 'seats/0/lock', { locked: false }), 'kilidi aç');
    ok(await post(o, room, `members/${a.id}/mic-invite`, { seatIndex: 0 }), 'davet');
    ok(await take(a, room, 0));
  });

  await t.test('PK modu açıkken 1 numara oda sahibinindir (hakem yeri)', async () => {
    const [o, a] = [await mk(), await mk()];
    const room = await open(o);
    await join(a, room);
    ok(await down(o, room));
    ok(await post(o, room, 'room-pk', { mode: 'neutral', durationSeconds: 900 }), 'PK modu');
    bad(await take(a, room, 0), 403);
    ok(await take(o, room, 0));
  });

  await t.test('görüntülü odada 1. yer yayıncının kalır', async () => {
    const [o, a] = [await mk(), await mk()];
    const room = await open(o);
    await A.q(`UPDATE rooms SET room_type = 'video' WHERE id = $1`, [room.id]);
    await join(a, room);
    ok(await down(o, room));
    bad(await take(a, room, 0), 403);
    bad(await post(o, room, 'seats/0/lock', { locked: true }), 400);
  });

  await t.test('koltuktan inenin puanı sıfırlanınca herkese duyurulur', async () => {
    const [o, a, b] = [await mk(), await mk(), await mk()];
    const room = await open(o);
    await join(a, room); await join(b, room);
    ok(await take(a, room, 1)); ok(await take(b, room, 2));
    ok(await post(o, room, 'scoreboard/start', { minutes: 0, resetOnSeatLeave: true }));
    await points(a, room, 500); await points(b, room, 300);
    events.length = 0;
    ok(await take(a, room, 5)); // koltuk değiştirmek puanı silmez
    assert.equal((await A.one(`SELECT total_coins FROM room_gift_totals WHERE room_id=$1 AND user_id=$2`, [room.id, a.id])).total_coins, '500');
    ok(await down(a, room));
    const last = () => events.filter((e) => e.type === 'room_scoreboard' && e.roomId === room.id).at(-1);
    assert.ok(await until(() => last() && !last().scoreboard.some((x) => x.userId === a.id)), 'inen kişinin puanı ekranlarda kalıyor');
    assert.equal(last().scoreboard.find((x) => x.userId === b.id).coins, '300');
    events.length = 0;
    ok(await post(b, room, 'leave'));
    assert.ok(await until(() => last()?.scoreboard.length === 0), 'odadan çıkanın puanı ekranlarda kalıyor');
  });

  await t.test('süre dolunca sayım hemen biter (15 saniye beklemez)', async () => {
    const o = await mk();
    const room = await open(o);
    const { armSessionEnd } = await import('../src/modules/rooms/scoreboard.service.js');
    ok(await post(o, room, 'scoreboard/start', { minutes: 5 }));
    await points(o, room, 70);
    await A.q(`UPDATE room_scoreboard_sessions SET ends_at = NOW() + INTERVAL '700 milliseconds' WHERE room_id = $1`, [room.id]);
    armSessionEnd(room.id, new Date(Date.now() + 700));
    assert.ok(await until(() => events.some((e) => e.type === 'scoreboard_session' && e.action === 'end' && e.roomId === room.id)));
    const h = ok(await A.call('GET', `/api/rooms/${room.id}/scoreboard/history`, { token: o.token }));
    assert.equal(h.sessions[0].results[0].score, '70');
  });

  await t.test('oda kapanınca sayım sonucu kaybolmaz, yeniden açılan odanın geçmişinde görünür', async () => {
    const [o, a] = [await mk(), await mk()];
    const room = await open(o);
    await join(a, room);
    ok(await take(a, room, 1));
    ok(await post(o, room, 'scoreboard/start', { minutes: 0, resetOnSeatLeave: true, resetOnRoomLeave: true }));
    await points(a, room, 900);
    ok(await post(o, room, 'close'));
    const s = await A.one(`SELECT status, results FROM room_scoreboard_sessions WHERE room_id = $1`, [room.id]);
    assert.equal(s.status, 'ended');
    assert.equal(s.results[0]?.score, '900');
    const again = await open(o);
    assert.notEqual(again.id, room.id);
    const h = ok(await A.call('GET', `/api/rooms/${again.id}/scoreboard/history`, { token: o.token }));
    assert.equal(h.sessions.length, 1);
    // Başkasının odasının geçmişine karışmaz.
    const x = await mk();
    const other = await open(x);
    assert.equal(ok(await A.call('GET', `/api/rooms/${other.id}/scoreboard/history`, { token: x.token })).sessions.length, 0);
  });

  await t.test('sayım bilgisi sunucu saatini taşır (telefon saati yanlış olsa da kalan süre doğru)', async () => {
    const o = await mk();
    const room = await open(o);
    const s = ok(await post(o, room, 'scoreboard/start', { minutes: 5 })).session;
    assert.ok(Math.abs(new Date(s.serverTime) - Date.now()) < 5000);
    const g = ok(await A.call('GET', `/api/rooms/${room.id}/scoreboard`, { token: o.token })).session;
    assert.ok(g.serverTime);
  });
});
