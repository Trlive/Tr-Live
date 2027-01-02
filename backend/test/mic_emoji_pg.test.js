// Mikrofon emojileri (migration 181): uygulamayla gelen dosyalar sunucudan verilir, panelden özel emoji eklenir, WIP kilidi sunucuda denetlenir.
import test from 'node:test';
import assert from 'node:assert/strict';
import { skipPg, startPgApp } from './pg_app.js';

/** İki kareli küçük GIF (n ile her çağrıda ayrı dosya). */
const gif = (n = 0) => {
  const frame = (c) => Buffer.from([0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c, 0, 0, 0, 0, 2, 0, 2, 0, 0, 2, 3, c ? 0x4c : 0x44, 0x34, 5, 0]);
  return Buffer.concat([Buffer.from('GIF89a'), Buffer.from([2, 0, 2, 0, 0x80, 0, 0, n, 0, 0, 255, 255, 255]), frame(0), frame(1), Buffer.from([0x3b])]);
};

test('mikrofon emojileri', { skip: skipPg, timeout: 180000 }, async (t) => {
  const app = await startPgApp('micemoji');
  const { hub } = await import('../src/modules/rooms/rooms.shared.js');
  const sent = [];
  const original = hub.broadcastRoom;
  hub.broadcastRoom = function (room, e, ...rest) { if (e?.type === 'room_mic_emoji') sent.push(e); return original.call(this, room, e, ...rest); };
  try {
    const admin = await app.tokenFor(await app.mkStaff('admin'));
    const support = await app.tokenFor(await app.mkStaff('support'));
    const userId = await app.mkUser(); const user = await app.tokenFor(userId);
    const room = (await app.call('POST', '/api/rooms', { token: user, body: { name: 'Emoji odası', roomType: 'audio', seatCount: 8 } })).body.room.id;
    await app.call('POST', `/api/rooms/${room}/mic/take`, { token: user, body: { seatIndex: 1 } });
    const seat = (await app.q(`SELECT seat_index FROM room_members WHERE room_id = $1 AND user_id = $2`, [room, userId])).rows[0];
    assert.notEqual(seat?.seat_index ?? null, null, 'deneme kişisi koltukta olmalı');
    const play = (emoji, token = user) => app.call('POST', `/api/rooms/${room}/mic-emoji`, { token, body: { emoji } });
    const list = async () => (await app.call('GET', '/api/emoji/mic', { token: user })).body;
    const panel = (method, path, body, token = admin) => app.call(method, `/api/admin/mic-emojis${path}`, { token, body });
    const upload = async (buf, mime = 'image/gif') => {
      const r = await fetch(`${app.base}/api/admin/media?purpose=icon`, { method: 'POST', headers: { Authorization: `Bearer ${admin}`, 'X-App-Version': '9.9.9', 'Content-Type': mime }, body: buf });
      assert.equal(r.status, 201); return (await r.json()).url;
    };

    await t.test('uygulamayla gelen emoji dosyası sunucudan gelir; listede olmayan ad verilmez', async () => {
      const ok = await fetch(`${app.base}/api/emoji/noto/1f602`);
      assert.equal(ok.status, 200);
      assert.equal(ok.headers.get('content-type'), 'image/webp');
      assert.match(ok.headers.get('cache-control'), /max-age=2592000/);
      assert.equal(Buffer.from(await ok.arrayBuffer()).toString('latin1', 8, 12), 'WEBP');
      assert.equal((await fetch(`${app.base}/api/emoji/noto/1f602.webp?v=2`)).status, 200);
      for (const bad of ['1f600', '..%2f..%2fpackage.json', 'x']) assert.equal((await fetch(`${app.base}/api/emoji/noto/${bad}`)).status, 404, bad);
    });

    await t.test('1–48 numaralı emoji oynar; liste dışı numara oynamaz', async () => {
      for (const n of [1, 24, 48]) assert.equal((await play(n)).status, 200, String(n));
      assert.deepEqual(sent.splice(0).map((e) => [e.emoji, e.url]), [[1, undefined], [24, undefined], [48, undefined]]);
      for (const n of [0, 49, 1000, 1001, 1.5, 'abc', null]) assert.equal((await play(n)).status, 400, String(n));
      assert.equal(sent.length, 0);
    });

    let id; let url;
    await t.test('panelden eklenen emoji listeye girer ve odada adresiyle oynar', async () => {
      url = await upload(gif(1));
      const r = await panel('POST', '', { name: 'Dans eden kedi', imageUrl: url });
      assert.equal(r.status, 201, JSON.stringify(r.body)); id = r.body.id;
      assert.ok(id >= 1001);
      const l = await list();
      assert.deepEqual(l.custom, [{ id, name: 'Dans eden kedi', url, minWip: 0 }]);
      assert.equal(l.wipLevel, 0);
      assert.equal((await play(id)).status, 200);
      assert.deepEqual(sent.splice(0).map((e) => [e.emoji, e.url, e.userId]), [[id, url, userId]]);
      assert.equal((await app.q(`SELECT COUNT(*)::int AS n FROM financial_audit_logs WHERE action = 'mic_emoji_add'`)).rows[0].n, 1, 'personel işlemi kayda geçer');
    });

    await t.test('WIP kilidi: yetmeyen seviye kullanamaz, yeten kullanır', async () => {
      assert.equal((await panel('PATCH', `/${id}`, { minWip: 5 })).status, 200);
      const no = await play(id);
      assert.equal(no.status, 403); assert.match(no.body.message, /WIP 5/);
      await app.q(`INSERT INTO user_wip(user_id, level, starts_at, expires_at) VALUES($1, 5, NOW(), NOW() + INTERVAL '1 day')`, [userId]);
      assert.equal((await play(id)).status, 200);
      assert.equal((await list()).wipLevel, 5);
      await panel('PATCH', `/${id}`, { minWip: 11 });
      assert.match((await play(id)).body.message, /SWIP/);
      await panel('PATCH', `/${id}`, { minWip: 0 }); sent.length = 0;
    });

    await t.test('kapatılan ve silinen emoji listeden çıkar ve oynamaz; numarası yeniden verilmez', async () => {
      await panel('PATCH', `/${id}`, { isActive: false });
      assert.deepEqual((await list()).custom, []);
      assert.equal((await play(id)).status, 400);
      assert.equal((await panel('GET', '')).body.emojis[0].isActive, false, 'panelde görünmeye devam eder');
      await panel('PATCH', `/${id}`, { isActive: true, name: 'Kedi', sortOrder: 7 });
      assert.equal((await list()).custom[0].name, 'Kedi');
      assert.equal((await panel('DELETE', `/${id}`)).status, 200);
      assert.equal((await panel('DELETE', `/${id}`)).status, 404);
      assert.equal((await play(id)).status, 400);
      const next = (await panel('POST', '', { name: 'Yeni', imageUrl: await upload(gif(2)) })).body.id;
      assert.ok(next > id);
    });

    await t.test('yalnız yönetici ekler; görsel panelden yüklenmiş ve küçük olmalı', async () => {
      for (const token of [user, support]) assert.equal((await panel('POST', '', { name: 'X', imageUrl: url }, token)).status, 403);
      for (const bad of ['https://ornek.com/a.gif', '/uploads/a.gif', '/media/00000000-0000-4000-8000-000000000000.gif', null]) {
        assert.equal((await panel('POST', '', { name: 'X', imageUrl: bad })).status, 400, String(bad));
      }
      const big = await upload(gif(3));
      await app.q(`UPDATE media_files SET size_bytes = 2000000 WHERE id = $1`, [big.slice(7, 43)]);
      assert.match((await panel('POST', '', { name: 'X', imageUrl: big })).body.message, /1 MB/);
      for (const b of [{ minWip: 12 }, { minWip: -1 }, { isActive: 'evet' }, { name: '' }, {}]) {
        const last = (await panel('GET', '')).body.emojis.at(-1).id;
        assert.equal((await panel('PATCH', `/${last}`, b)).status, 400, JSON.stringify(b));
      }
    });
  } finally {
    hub.broadcastRoom = original;
    await app.stop();
  }
});
