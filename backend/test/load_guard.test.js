import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shortCache, workSlots } from '../src/shared/utils/load_guard.js';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

test('kısa önbellek: aynı anda gelenler tek yüklemeyi paylaşır, süresi dolunca yenilenir, hata saklanmaz', async () => {
  const c = shortCache(1000, 3);
  let n = 0;
  const load = async () => { n += 1; await tick(5); return n; };
  assert.deepEqual(await Promise.all([c.get('a', load, 0), c.get('a', load, 1), c.get('a', load, 999)]), [1, 1, 1]);
  assert.equal(await c.get('a', load, 1000), 2);
  assert.equal(await c.get('b', load, 1000), 3);
  await assert.rejects(c.get('x', async () => { throw new Error('db'); }, 1000), /db/);
  assert.equal(await c.get('x', load, 1001), 4, 'hata sonrası yeniden yüklenir');
  c.clear();
  assert.equal(await c.get('a', load, 1002), 5, 'boşaltılınca yeniden yüklenir');
  // Boşaltma sırasında süren eski yükleme yeni kaydı bozmaz.
  let failOld; const old = c.get('k', () => new Promise((_, rej) => { failOld = rej; }), 1003);
  c.clear();
  const fresh = c.get('k', load, 1003);
  failOld(new Error('eski'));
  await assert.rejects(old, /eski/);
  assert.equal(await fresh, 6);
  assert.equal(await c.get('k', load, 1004), 6);
  // Üst sınır: çok sayıda farklı anahtar belleği doldurmaz.
  for (let i = 0; i < 50; i += 1) await c.get(`t${i}`, async () => i, 1005);
  assert.equal(await c.get('t49', load, 1006), 49);
});

test('iş sırası: toplam ve anahtar başına sınır, sıra korunur, dolu anahtar diğerini bekletmez', async () => {
  const slots = workSlots({ total: 3, perKey: 2, maxWaitMs: 1000 });
  const log = []; const gates = {};
  const job = (key, id) => slots(key, () => new Promise((r) => { log.push(id); gates[id] = r; }));
  const all = [job('a', 'a1'), job('a', 'a2'), job('a', 'a3'), job('b', 'b1'), job('b', 'b2'), job('a', 'a4')];
  await tick();
  assert.deepEqual(log, ['a1', 'a2', 'b1'], "a odası iki yerle sınırlı; b odası a'nın sırasını beklemez");
  assert.deepEqual(slots.stats(), { running: 3, waiting: 3 });
  gates.b1(); await tick();
  assert.deepEqual(log.slice(3), ['b2'], 'a dolu olduğundan sıradaki uygun iş b2');
  gates.a1(); await tick();
  gates.a2(); await tick();
  assert.deepEqual(log.slice(4), ['a3', 'a4'], 'aynı anahtarın işleri geliş sırasıyla');
  for (const k of ['b2', 'a3', 'a4']) gates[k]();
  await Promise.all(all);
  assert.deepEqual(slots.stats(), { running: 0, waiting: 0 });
});

test('iş sırası: hata yer sızdırmaz; süresinde sıra gelmezse iş hiç başlamaz', async () => {
  const slots = workSlots({ total: 1, perKey: 1, maxWaitMs: 40 });
  await assert.rejects(slots('a', async () => { throw new Error('x'); }), /x/);
  assert.deepEqual(slots.stats(), { running: 0, waiting: 0 });
  let release; let started = false;
  const first = slots('a', () => new Promise((r) => { release = r; }));
  await assert.rejects(slots('a', async () => { started = true; }), (e) => e.status === 503 && /yoğun/.test(e.message));
  assert.equal(started, false);
  release(7);
  assert.equal(await first, 7);
  assert.equal(await slots('b', async () => 8), 8);
  assert.deepEqual(slots.stats(), { running: 0, waiting: 0 });
});
