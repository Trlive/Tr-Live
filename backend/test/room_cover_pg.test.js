// Hareketli oda profili (migration 178): oda sahibi kapağa kendi GIF'ini koyar. Hak WIP 10–11 üyeliğiyle ya da süreli ödülle gelir.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { skipPg, startPgApp } from './pg_app.js';

/** İki kareli en küçük GIF (bir renk fazla bayt ile her çağrıda ayrı dosya). */
const gif = (n = 0) => {
  const frame = (c) => Buffer.from([0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c, 0, 0, 0, 0, 2, 0, 2, 0, 0, 2, 3, c ? 0x4c : 0x44, 0x34, 5, 0]);
  return Buffer.concat([Buffer.from('GIF89a'), Buffer.from([2, 0, 2, 0, 0x80, 0, 0, n, 0, 0, 255, 255, 255]), frame(0), frame(1), Buffer.from([0x3b])]);
};
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

let app;
const wip = (id, level, days = 30) => app.q(
  `INSERT INTO user_wip(user_id, level, starts_at, expires_at) VALUES($1,$2,NOW(),NOW() + $3 * INTERVAL '1 day')
   ON CONFLICT (user_id) DO UPDATE SET level = EXCLUDED.level, expires_at = EXCLUDED.expires_at, is_active = TRUE`, [id, level, days]);
const person = async () => { const id = await app.mkUser(); return { id, token: await app.tokenFor(id) }; };
async function host(level) {
  const u = await person();
  if (level) await wip(u.id, level);
  const r = await app.call('POST', '/api/rooms', { token: u.token, body: { name: 'Deneme odası', roomType: 'audio', seatCount: 8 } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { ...u, room: r.body.room.id };
}
async function put(u, room, buf, mime) {
  const r = await fetch(`${app.base}/api/rooms/${room}/cover`, { method: 'PUT', headers: { Authorization: `Bearer ${u.token}`, 'X-App-Version': '9.9.9', 'Content-Type': mime }, body: buf });
  return { status: r.status, body: await r.json() };
}
/** Aynı odanın kapağı: oda sayfası, ana sayfa listesi ve "odalarım" aynı adresi göstermeli. */
async function covers(u, viewer) {
  const one = (await app.call('GET', `/api/rooms/${u.room}`, { token: viewer.token })).body;
  const list = (await app.call('GET', '/api/rooms?type=audio', { token: viewer.token })).body.rooms.find((x) => x.id === u.room);
  const mine = (await app.call('GET', '/api/rooms/mine', { token: u.token })).body.rooms.audio;
  const out = { page: (one.room ?? one).coverUrl, list: list?.coverUrl, mine: mine.coverUrl };
  assert.deepEqual([out.list, out.mine], [out.page, out.page], JSON.stringify(out));
  return out.page;
}
const fileExists = async (url) => (await app.q(`SELECT 1 FROM media_files WHERE id = $1`, [url.split('/')[2].split('.')[0]])).rowCount === 1;
const clearList = async () => (await import('../src/modules/rooms/room_list.js')).roomList.clear();

test('hareketli oda profili', { skip: skipPg, timeout: 180000 }, async (t) => {
  app = await startPgApp('cover');
  try {
    const admin = await app.mkStaff('admin'); const adminToken = await app.tokenFor(admin);
    const viewer = await person();
    const right = (await app.call('GET', '/api/admin/grantables?category=room_cover', { token: adminToken })).body.items;
    const grant = (userId, days = 3) => app.call('POST', `/api/admin/users/${userId}/grant`, { token: adminToken, body: { category: 'room_cover', itemKey: right[0].key, days } });
    const endRight = (userId) => app.q(`UPDATE inventory_items SET expires_at = NOW() - INTERVAL '1 second' WHERE user_id = $1 AND item_type = 'room_cover'`, [userId]);
    const me = async (u) => (await app.call('GET', '/api/me', { token: u.token })).body.user;
    const sheet = async (u, room = u.room) => (await app.call('GET', `/api/rooms/${room}/managers`, { token: u.token })).body.roomGif; // oda bilgisi penceresi

    await t.test('WIP 9 hareketli fotoğraf koyamaz; WIP 10 ve 11 koyar', async () => {
      for (const level of [0, 9]) {
        const u = await host(level);
        const r = await put(u, u.room, gif(), 'image/gif');
        assert.equal(r.status, 403, JSON.stringify(r.body));
        assert.match(r.body.message, /10/);
        assert.equal(await covers(u, viewer), null);
      }
      for (const level of [10, 11]) {
        const u = await host(level);
        const r = await put(u, u.room, gif(level), 'image/gif');
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(r.body.animated, true);
        assert.match(r.body.url, /\.gif$/);
        assert.equal(await covers(u, viewer), r.body.url);
      }
    });

    await t.test('hareketli fotoğrafı herkes açabilir (kullanıcı içeriği)', async () => {
      const u = await host(10);
      const { body } = await put(u, u.room, gif(1), 'image/gif');
      const r = await fetch(app.base + body.url);
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('content-type'), 'image/gif');
    });

    await t.test('üyelik bitince sabit fotoğraf kendiliğinden geri gelir', async () => {
      const u = await host(10);
      const still = (await put(u, u.room, png, 'image/png')).body.url;
      const anim = (await put(u, u.room, gif(2), 'image/gif')).body.url;
      assert.equal(await covers(u, viewer), anim);
      await app.q(`UPDATE user_wip SET expires_at = NOW() - INTERVAL '1 second' WHERE user_id = $1`, [u.id]);
      await clearList();
      assert.equal(await covers(u, viewer), still);
      await wip(u.id, 11); await clearList();
      assert.equal(await covers(u, viewer), anim, 'üyelik yenilenince geri gelir');
    });

    await t.test('yeni sabit fotoğraf hareketliyi kaldırır, eski dosya silinir', async () => {
      const u = await host(11);
      const first = (await put(u, u.room, gif(3), 'image/gif')).body.url;
      const second = (await put(u, u.room, gif(4), 'image/gif')).body.url;
      assert.equal(await fileExists(first), false);
      const still = await put(u, u.room, png, 'image/png');
      assert.equal(still.body.animated, false);
      assert.equal(await covers(u, viewer), still.body.url);
      assert.equal(await fileExists(second), false);
    });

    await t.test('5 MB üstü hareketli, 3 MB üstü sabit fotoğraf alınmaz; yabancı değiştiremez', async () => {
      const u = await host(10);
      assert.equal((await put(u, u.room, Buffer.concat([gif(), Buffer.alloc(5 * 1024 * 1024)]), 'image/gif')).status, 400);
      assert.equal((await put(u, u.room, Buffer.concat([png, Buffer.alloc(3 * 1024 * 1024)]), 'image/png')).status, 400);
      assert.equal((await put(viewer, u.room, gif(), 'image/gif')).status, 403);
      assert.equal(await covers(u, viewer), null);
    });

    await t.test('ödül alan kullanıcı kendi GIF’ini koyar; süre bitince sabit fotoğraf döner, yenilenince GIF geri gelir', async () => {
      assert.equal(right.length, 1, 'panelde seçilecek tek hak var, dosya yüklenmez');
      const u = await host(0);
      const still = (await put(u, u.room, png, 'image/png')).body.url;
      assert.equal((await put(u, u.room, gif(1), 'image/gif')).status, 403, 'haktan önce koyamaz');
      assert.deepEqual([await sheet(u), (await me(u)).roomGif], [null, null], 'hakkı olmayana seçenek gitmez');
      const g = await grant(u.id);
      assert.equal(g.status, 201, JSON.stringify(g.body));
      assert.equal(await covers(u, viewer), still, 'hak tek başına görünümü değiştirmez');
      const info = await sheet(u);
      assert.ok(Math.abs(new Date(info.until) - Date.now() - 3 * 86400e3) < 60e3, 'süresi 3 gün');
      assert.deepEqual((await me(u)).roomGif, info);
      assert.equal(await sheet(viewer, u.room), null, 'odadaki başka kimse görmez');
      const own = await put(u, u.room, gif(1), 'image/gif');
      assert.equal(own.status, 200, JSON.stringify(own.body));
      assert.match(own.body.url, /\.gif$/);
      assert.equal(await covers(u, viewer), own.body.url);
      await endRight(u.id); await clearList();
      assert.equal(await covers(u, viewer), still);
      assert.deepEqual([await sheet(u), (await me(u)).roomGif], [null, null], 'süre bitince seçenek de kalkar');
      // Hak yenilenir: saklı GIF açık odada kendiliğinden görünür (odadakilere olay gider).
      const { hub } = await import('../src/infrastructure/websocket/realtime.js');
      const events = []; const send = hub.broadcastRoom;
      hub.broadcastRoom = (room, e, ...x) => { if (room === u.room) events.push(e); return send.call(hub, room, e, ...x); };
      await grant(u.id);
      for (let i = 0; i < 40 && !events.some((e) => e.type === 'room_cover'); i += 1) await new Promise((ok) => { setTimeout(ok, 25); });
      hub.broadcastRoom = send;
      assert.equal(events.find((e) => e.type === 'room_cover')?.coverUrl, own.body.url);
      await clearList();
      assert.equal(await covers(u, viewer), own.body.url);
    });

    await t.test('ödül alana nereden GIF koyacağı yazılır; aynı gün ikinci kez yazılmaz', async () => {
      const u = await host(0);
      const told = async () => (await app.q(`SELECT title, body FROM user_notifications WHERE user_id = $1 AND kind = 'room_cover'`, [u.id])).rows;
      await grant(u.id);
      for (let i = 0; i < 40 && !(await told()).length; i += 1) await new Promise((ok) => { setTimeout(ok, 25); });
      assert.match((await told())[0].body, /GIF kapak ekle/);
      await grant(u.id);
      await new Promise((ok) => { setTimeout(ok, 300); });
      assert.equal((await told()).length, 1);
    });

    await t.test('yardımcı sahip GIF koyamaz, seçenek ona gitmez: kendi üyeliği ya da sahibin hakkı yetmez', async () => {
      const u = await host(0);
      const helper = await person(); await wip(helper.id, 11);
      await app.q(`INSERT INTO room_members(room_id, user_id, role) VALUES($1,$2,'cohost')`, [u.room, helper.id]);
      await grant(u.id);
      assert.equal(await sheet(helper, u.room), null);
      assert.equal((await put(helper, u.room, gif(4), 'image/gif')).status, 403);
      assert.equal(await covers(u, viewer), null);
      const r = await put(u, u.room, gif(4), 'image/gif');
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(await covers(u, viewer), r.body.url);
    });

    await t.test('satılmaz, resim yüklenerek yenisi eklenmez, silinmez', async () => {
      const id = right[0].key;
      assert.equal((await app.one(`SELECT for_sale FROM store_items WHERE id = $1`, [id])).for_sale, false);
      const e = await app.call('POST', `/api/admin/store/items/${id}/edit`, { token: adminToken, body: { forSale: true, priceCoins: '100' } });
      assert.equal(e.status, 200, JSON.stringify(e.body));
      assert.equal((await app.one(`SELECT for_sale FROM store_items WHERE id = $1`, [id])).for_sale, false);
      await assert.rejects(app.q(`UPDATE store_items SET for_sale = TRUE WHERE id = $1`, [id]), /store_items_room_cover_grant_only/);
      const add = await app.call('POST', '/api/admin/store/items', { token: adminToken, body: { category: 'room_cover', name: 'Hazır resim', imageUrl: '/media/00000000-0000-0000-0000-000000000000.gif', priceCoins: '0' } });
      assert.equal(add.status, 400);
      assert.equal((await app.call('DELETE', `/api/admin/store/items/${id}`, { token: adminToken })).status, 409);
      assert.equal((await app.q(`SELECT 1 FROM store_items WHERE category = 'room_cover'`)).rowCount, 1);
    });

    await t.test('fotoğraf uygunsuz bulunup kaldırılırsa sabit kapağa döner', async () => {
      const u = await host(10);
      const still = (await put(u, u.room, png, 'image/png')).body.url;
      const anim = (await put(u, u.room, gif(7), 'image/gif')).body.url;
      const { detachUploads } = await import('../src/modules/media/media_refs.service.js');
      const { tx } = await import('../src/infrastructure/database/database.js');
      await tx((c) => detachUploads(c, [anim])); await clearList();
      assert.equal(await covers(u, viewer), still);
    });

    await t.test('geri alma betiği çalışır, sabit kapaklar durur', async () => {
      const u = await host(10);
      const still = (await put(u, u.room, png, 'image/png')).body.url;
      await app.q(await readFile(new URL('../../tools/sql/geri_al_178_animated_room_cover.sql', import.meta.url), 'utf8'));
      assert.equal((await app.one(`SELECT cover_url FROM rooms WHERE id = $1`, [u.room])).cover_url, still);
      assert.equal((await app.q(`SELECT 1 FROM pg_proc WHERE proname IN ('room_cover_now', 'room_gif_right')`)).rowCount, 0);
      assert.equal((await app.q(`SELECT 1 FROM store_items WHERE category = 'room_cover'`)).rowCount, 0);
      await app.q(await readFile(new URL('../src/migrations/178_animated_room_cover.sql', import.meta.url), 'utf8'));
    });
  } finally { await app.stop(); }
});
