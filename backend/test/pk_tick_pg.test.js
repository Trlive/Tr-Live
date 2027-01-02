// PK saat yayını (denetim M-11): karşılaşma sayısından bağımsız tek sorgu; giden mesaj eskisiyle birebir aynı.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startPgApp, skipPg } from './pg_app.js';

test('PK saat yayını', { skip: skipPg, timeout: 180e3 }, async (t) => {
  const A = await startPgApp('pktick');
  const { hub } = await import('../src/infrastructure/websocket/realtime.js');
  const { tickPk, pkView, finishPk } = await import('../src/modules/rooms/pk.service.js');
  const { snapshot } = await import('../src/infrastructure/observability/metrics.js');
  const real = hub.broadcastRoom; let sent = [];
  hub.broadcastRoom = (room, p) => { sent.push([room, p]); };
  t.after(async () => { hub.broadcastRoom = real; await A.stop(); });

  const room = async () => { const id = await A.mkUser(); return { host: id, id: (await A.one(`INSERT INTO rooms(owner_id, name, room_type, seat_count) VALUES($1,'PK','video',9) RETURNING id`, [id])).id }; };
  const battle = async (status, a, b, ends) => {
    const [x, y] = [await room(), await room()];
    const { id } = await A.one(`INSERT INTO pk_battles(room_a, room_b, host_a, host_b, status, duration_seconds, score_a, score_b, started_at, ends_at)
      VALUES($1,$2,$3,$4,$5,300,$6,$7,NOW(), NOW() + $8::int * INTERVAL '1 second') RETURNING id`, [x.id, y.id, x.host, y.host, status, a, b, ends]);
    await A.q(`INSERT INTO pk_supporters(battle_id, room_id, user_id, coins) VALUES($1,$2,$3,$4)`, [id, x.id, y.host, 5]);
    return id;
  };
  const sort = (l) => l.map(([r, p]) => `${p.pkId} ${r} ${JSON.stringify(p)}`).sort();
  // Eski yöntem (2.198.0): her karşılaşma için pkView.
  const old = async () => {
    const out = [];
    for (const b of (await A.q(`SELECT id FROM pk_battles WHERE status = 'active'`)).rows) {
      const v = await pkView(b.id); const msg = { type: 'pk_tick', pkId: v.id, remainingSeconds: v.remainingSeconds, scoreA: v.a.score, scoreB: v.b.score };
      out.push([v.a.roomId, msg], [v.b.roomId, msg]);
    }
    return out;
  };
  const tick = async () => { sent = []; const q = snapshot().queries.count; await tickPk(); return { sent, queries: snapshot().queries.count - q }; };

  await t.test('karşılaşma yoksa yayın yok', async () => { const r = await tick(); assert.deepEqual(r.sent, []); assert.equal(r.queries, 1); });

  await battle('pending', 0, 0, 300); await battle('finished', 9, 1, -5); await battle('cancelled', 0, 0, 100);
  await battle('active', 0, 0, 300); await battle('active', '9007199254740993', 12, 45); await battle('active', 3, 4, -2);
  for (let i = 0; i < 17; i += 1) await battle('active', i, i * 2, 60 + i);

  await t.test('20 karşılaşma: aynı odalara aynı mesajlar, tek sorgu', async () => {
    let before; let r;
    for (let i = 0; i < 5; i += 1) { before = sort(await old()); r = await tick(); if (sort(r.sent).join() === before.join()) break; }   // iki okuma arasında saniye değişmiş olabilir
    assert.deepEqual(sort(r.sent), before); assert.equal(r.sent.length, 40); assert.equal(r.queries, 1);
    const big = r.sent.find(([, p]) => p.scoreA.length > 10)[1]; assert.equal(big.scoreA, '9007199254740993', 'büyük puan yuvarlanmaz');
    assert.deepEqual(Object.keys(big), ['type', 'pkId', 'remainingSeconds', 'scoreA', 'scoreB']);
    assert.ok(r.sent.some(([, p]) => p.remainingSeconds === 0), 'süresi dolan eksiye düşmez');
  });

  await t.test('biten karşılaşma için saat yayını durur', async () => {
    const id = (await A.one(`SELECT id FROM pk_battles WHERE status = 'active' LIMIT 1`)).id; await finishPk(id);
    const r = await tick(); assert.equal(r.sent.length, 38); assert.ok(r.sent.every(([, p]) => p.pkId !== id));
  });
});
