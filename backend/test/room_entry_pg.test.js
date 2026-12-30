// Odaya giriş ucu (denetim M-06): her parça eski ucun yanıtıyla aynı, yetki kuralları korunuyor, mesajlar sınırlı.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startPgApp, skipPg } from './pg_app.js';

test('GET /api/rooms/:id/entry', { skip: skipPg, timeout: 180e3 }, async (t) => {
  const A = await startPgApp('entry', { unlockFinance: true });
  t.after(() => A.stop());
  const { collectParts } = await import('../src/modules/room_entry/room_entry.routes.js');
  const { snapshot } = await import('../src/infrastructure/observability/metrics.js');
  const mk = async (role) => { const id = await A.mkUser(role); return { id, token: await A.tokenFor(id) }; };
  const get = (u, path) => A.call('GET', path, { token: u?.token });
  const ok = (r, m = '') => { assert.ok(r.status < 300, `${m} ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const post = async (u, path, body = {}) => ok(await A.call('POST', path, { token: u.token, body }), path);
  const open = async (o, extra = {}) => (await post(o, '/api/rooms', { name: 'Giriş Odası', roomType: 'audio', seatCount: 9, ...extra })).room;
  const entry = (u, room) => get(u, `/api/rooms/${room.id}/entry`);

  // Saniye / saat ilerledikçe değişen alanlar iki istek arasında farklı olabilir.
  const still = (v) => JSON.parse(JSON.stringify(v, (k, x) => (['serverTime', 'positionMs', 'remainingSeconds', 'introSeconds', 'seq'].includes(k) ? undefined : x)));
  const old = async (u, room, ownerId, video) => {
    const p = `/api/rooms/${room.id}`; const g = async (path) => ok(await get(u, path), path);
    const [members, messages, config, scoreboard, micQueue, pk, luckyBags, music, rocket, game, standing, activities] = await Promise.all([
      g(`${p}/members`), g(`${p}/messages`), g('/api/app/config'), g(`${p}/scoreboard`), g(`${p}/mic/queue`), g(`${p}/pk`), g(`${p}/lucky-bags`), g(`${p}/music`),
      g(`${p}/rocket`), g(`${p}/game?type=any`), g(`/api/leaderboards/hourly/host/${ownerId}`), g('/api/activities/access')]);
    const out = { members, messages: messages.messages, config, scoreboard, micQueue, pk, luckyBags, music, rocket: { rocket: rocket.rocket }, game: { game: game.game }, standing, activities };
    if (!video) out.roomPk = { pk: (await g(`${p}/room-pk`)).pk };
    if (u.id !== ownerId) out.favorite = await g(`/api/rooms/hosts/${ownerId}/favorite`);
    return out;
  };

  const [o, a, b, c] = [await mk(), await mk(), await mk(), await mk()];
  const room = await open(o);
  await post(a, `/api/rooms/${room.id}/join`); await post(b, `/api/rooms/${room.id}/join`);

  await t.test('dolu oda: bütün parçalar eski uçlarla birebir aynı (sahip ve dinleyici için)', async () => {
    await post(a, `/api/rooms/${room.id}/mic/take`, { seatIndex: 2 });
    await A.q(`INSERT INTO room_mic_queue(room_id, user_id) VALUES($1,$2)`, [room.id, b.id]);
    for (const [u, text] of [[o, 'merhaba'], [a, 'selam'], [b, 'nasılsınız']]) await post(u, `/api/rooms/${room.id}/messages`, { text });
    await post(b, `/api/rooms/hosts/${o.id}/favorite`);
    await post(o, `/api/rooms/${room.id}/scoreboard/start`, { minutes: 0 });
    await A.q(`INSERT INTO room_gift_totals(room_id, user_id, total_coins, total_count) VALUES($1,$2,900,4) ON CONFLICT (room_id, user_id) DO UPDATE SET total_coins = 900`, [room.id, a.id]);
    await A.q(`INSERT INTO lucky_bags(room_id, sender_id, kind, tier, total_coins, slots, amounts, status, expires_at) VALUES($1,$2,'normal','x',1000,2,'{400,600}','open',NOW() + INTERVAL '10 minutes')`, [room.id, a.id]);
    for (const u of [o, b]) {
      const e = ok(await entry(u, room)); assert.deepEqual(still(e), still(await old(u, room, o.id, false)));
      assert.equal(e.members.members.length, 3); assert.equal(e.messages.length, 3); assert.equal(e.scoreboard.scoreboard[0].coins, '900'); assert.ok(e.scoreboard.session);
      assert.deepEqual(e.micQueue.queue, [b.id]); assert.equal(e.luckyBags.bags.length, 1); assert.equal(typeof e.members.seq, 'number');
      assert.equal(e.favorite?.favorite, u === o ? undefined : true); assert.ok(e.rocket.rocket.levels.length === 5);
    }
  });

  await t.test('yetki: girmeyen 403, girişsiz 401, kapalı ve olmayan oda 404, atılan ve engellenen 403', async () => {
    assert.equal((await entry(c, room)).status, 403); assert.equal((await entry(null, room)).status, 401);
    assert.equal((await entry(c, { id: '00000000-0000-4000-8000-000000000000' })).status, 404); assert.equal((await entry(c, { id: 'x' })).status, 400);
    const admin = await mk('admin'); assert.equal((await entry(admin, room)).status, 403, 'yönetici de odaya girmeden okuyamaz');
    const [k, e] = [await mk(), await mk()]; await post(k, `/api/rooms/${room.id}/join`); await post(e, `/api/rooms/${room.id}/join`); ok(await entry(k, room));
    ok(await A.call('POST', `/api/rooms/${room.id}/members/${k.id}/kick`, { token: o.token, body: {} })); assert.equal((await entry(k, room)).status, 403);
    await A.q(`UPDATE users SET account_status = 'banned' WHERE id = $1`, [e.id]); assert.ok([401, 403].includes((await entry(e, room)).status));
  });

  await t.test('gizli ve şifreli oda: yalnız odadaki okur; şifre ve davet kodu sızmaz', async () => {
    const s = await mk(); const r = await open(s, { hidden: true }); await A.q(`UPDATE rooms SET is_hidden = TRUE, join_code = 'GZLKOD', password_hash = 'ozet' WHERE id = $1`, [r.id]);
    assert.equal((await entry(c, r)).status, 403); const e = ok(await entry(s, r)); assert.doesNotMatch(JSON.stringify(e), /GZLKOD|ozet|password/i);
  });

  await t.test('mesajlar: en çok 50, yalnız girişten sonrakiler, silinen ve temizlenen yok', async () => {
    const v = await mk(); await post(v, `/api/rooms/${room.id}/join`); assert.deepEqual(ok(await entry(v, room)).messages, []);
    await A.q(`INSERT INTO room_messages(room_id, user_id, body, created_at) SELECT $1, $2, 'm'||g, clock_timestamp() + g * INTERVAL '1 millisecond' FROM generate_series(1,130) g`, [room.id, a.id]);
    const m = ok(await entry(v, room)).messages; assert.equal(m.length, 50); assert.equal(m[0].text, 'm81'); assert.equal(m[49].text, 'm130');
    assert.equal(ok(await get(v, `/api/rooms/${room.id}/entry?limit=5000`)).messages.length, 50);
    await A.q(`UPDATE room_messages SET deleted = TRUE WHERE room_id = $1 AND body = 'm130'`, [room.id]); assert.equal(ok(await entry(v, room)).messages[49].text, 'm129');
  });

  await t.test('hayalet dinleyici: yetkili görür, dinleyici görmez (eski uçla aynı)', async () => {
    const g = await mk(); await post(g, `/api/rooms/${room.id}/join`);
    await A.q(`UPDATE users SET ghost_mode = TRUE WHERE id = $1`, [g.id]);
    await A.q(`INSERT INTO user_wip(user_id, level, is_active, starts_at, expires_at) SELECT $1, level, TRUE, NOW(), NOW() + INTERVAL '1 day' FROM wip_tiers WHERE (features->>'ghostMode')::boolean ORDER BY level LIMIT 1`, [g.id]);
    assert.equal((await A.one(`SELECT is_ghost($1) AS g`, [g.id])).g, true);
    const sees = async (u) => ok(await entry(u, room)).members.members.some((m) => m.userId === g.id);
    assert.equal(await sees(o), true); assert.equal(await sees(b), false); assert.equal(await sees(g), true);
    for (const u of [o, b]) { const e = ok(await entry(u, room)); assert.deepEqual(still(e.members), still(ok(await get(u, `/api/rooms/${room.id}/members`)))); }
  });

  await t.test('kalabalık oda: liste 300 kişide kesilir (istenirse en çok 500), koltuktakiler başta, toplam doğru', async () => {
    await A.q(`WITH u AS (INSERT INTO users(username, display_name) SELECT 'kalabalik_'||g, 'K'||g FROM generate_series(1,520) g RETURNING id) INSERT INTO room_members(room_id, user_id, role) SELECT $1, id, 'user' FROM u`, [room.id]);
    const e = ok(await entry(o, room)).members; const all = (await A.one(`SELECT COUNT(*)::int AS n FROM room_members WHERE room_id = $1`, [room.id])).n;
    assert.equal(e.members.length, 300); assert.equal(e.total, all); assert.equal(e.truncated, true); assert.deepEqual(e.members.slice(0, 3).map((m) => m.seatIndex), [0, 2, null]);
    assert.equal(ok(await get(o, `/api/rooms/${room.id}/members?limit=9999`)).members.length, 500);
    await A.q(`DELETE FROM users WHERE username LIKE 'kalabalik_%'`);
  });

  await t.test('görüntülü oda: oda içi PK istenmez, kalanı eski uçlarla aynı', async () => {
    const h = await mk(); const { id } = await A.one(`INSERT INTO rooms(owner_id, name, room_type, seat_count) VALUES($1,'V','video',4) RETURNING id`, [h.id]);
    await A.q(`INSERT INTO room_members(room_id, user_id, role, microphone, seat_index) VALUES($1,$2,'owner',TRUE,0),($1,$3,'user',FALSE,NULL)`, [id, h.id, c.id]);
    const e = ok(await entry(c, { id })); assert.ok(!('roomPk' in e)); assert.deepEqual(still(e), still(await old(c, { id }, h.id, true)));
  });

  await t.test('11 ayrı isteğe göre daha az veritabanı sorgusu', async () => {
    const n = async (f) => { const q = snapshot().queries.count; await f(); return snapshot().queries.count - q; };
    await entry(b, room); const one = await n(() => entry(b, room)); const many = await n(() => old(b, room, o.id, false));
    t.diagnostic(`sorgu: tek istek ${one}, ayrı istekler ${many}`); assert.ok(one < many, `${one} < ${many}`);
  });

  await t.test('bir parça alınamazsa yalnız o null olur; üyeler ya da mesajlar alınamazsa istek düşer', async () => {
    const lost = []; const r = await collectParts({ members: async () => 1, messages: async () => 2, music: async () => { throw new Error('x'); }, pk: async () => 3 }, ['members', 'messages'], (n) => lost.push(n));
    assert.deepEqual(r, { members: 1, messages: 2, music: null, pk: 3 }); assert.deepEqual(lost, ['music']);
    await assert.rejects(collectParts({ members: async () => { throw new Error('üye'); }, pk: async () => 3 }, ['members'], () => {}), /üye/);
    let now = 0; let top = 0; const job = async () => { now += 1; top = Math.max(top, now); await new Promise((r2) => { setTimeout(r2, 5); }); now -= 1; };
    await collectParts(Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`p${i}`, job])), [], () => {}); assert.equal(top, 4);
  });
});
