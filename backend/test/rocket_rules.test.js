// Roket Patlaması saf kuralları: tur sınırları, yakıt/taşma, BUFF, ödül seçimi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roundStartOf, ROUND_MS, applyFuel, pickRewards, BUFF_MS, rocketRulesText, rocketRules } from '../src/modules/rooms/rocket.rules.js';

const T = { 1: 100n, 2: 150n, 3: 400n, 4: 900n, 5: 1000n };
const utc = (s) => Date.parse(s);

test('tur: 24 saat, her gün 00:00 Türkiye saati (21:00 GMT+0)', () => {
  assert.equal(ROUND_MS, 24 * 3600e3);
  assert.equal(roundStartOf(utc('2026-03-10T21:00:00Z')), utc('2026-03-10T21:00:00Z'));
  assert.equal(roundStartOf(utc('2026-03-11T12:00:00Z')), utc('2026-03-10T21:00:00Z'), 'öğlen hâlâ aynı gün');
  assert.equal(roundStartOf(utc('2026-03-11T20:59:59Z')), utc('2026-03-10T21:00:00Z'));
  assert.equal(roundStartOf(utc('2026-03-11T21:00:00Z')), utc('2026-03-11T21:00:00Z'), 'Türkiye gece yarısı yeni tur');
  assert.equal(roundStartOf(utc('2026-03-11T21:00:00Z')) - roundStartOf(utc('2026-03-11T20:59:59Z')), ROUND_MS);
});

test('yakıt: hedefin altında patlamaz, hedefte patlar, taşan sonraki seviyeye geçer', () => {
  const now = Date.now();
  let r = applyFuel({ level: 1, fuel: 0n, buffUntil: 0 }, T, 60n, now);
  assert.deepEqual(r.state, { level: 1, fuel: 60n, buffUntil: 0 });
  assert.equal(r.steps.length, 1);
  r = applyFuel(r.state, T, 60n, now);
  assert.equal(r.state.level, 2);
  assert.equal(r.state.fuel, 20n);
  assert.deepEqual(r.steps.map((s) => [s.level, s.add, s.exploded]), [[1, 40n, true], [2, 20n, false]]);
});

test('tek hediye birden çok seviyeyi patlatabilir; 5. seviye sonrası tur biter ve yakıt işlemez', () => {
  const now = Date.now();
  let r = applyFuel({ level: 4, fuel: 800n, buffUntil: 0 }, T, 5000n, now);
  assert.equal(r.state.level, 6);
  assert.deepEqual(r.steps.map((s) => s.level), [4, 5]);
  assert.ok(r.steps.every((s) => s.exploded));
  r = applyFuel(r.state, T, 100n, now);
  assert.equal(r.steps.length, 0);
});

test('BUFF: combo 5 ile başlar, 5 dk 2 kat, sürerken yeniden tetiklenmez, bitince yeniden başlayabilir', () => {
  const t0 = 1_000_000;
  let r = applyFuel({ level: 5, fuel: 0n, buffUntil: 0 }, T, 10n, t0, 5);
  assert.equal(r.buffStarted, true);
  assert.equal(r.state.buffUntil, t0 + BUFF_MS);
  assert.equal(r.state.fuel, 20n);
  const until = r.state.buffUntil;
  r = applyFuel(r.state, T, 10n, t0 + 1000, 9);
  assert.equal(r.buffStarted, false);
  assert.equal(r.state.buffUntil, until, 'BUFF sürerken süre uzamaz');
  assert.equal(r.state.fuel, 40n);
  r = applyFuel(r.state, T, 10n, until + 1, 1);
  assert.equal(r.state.fuel, 50n, 'BUFF bitti: tek kat');
  r = applyFuel(r.state, T, 10n, until + 2, 5);
  assert.equal(r.buffStarted, true);
  r = applyFuel({ level: 1, fuel: 0n, buffUntil: 0 }, T, 10n, t0, 4);
  assert.equal(r.buffStarted, false, 'combo 4 tetiklemez');
});

test('ödül: 1. MVP ödülleri, 2-3. kesin havuz, diğerleri rastgele ve asgari katkı şartlı', () => {
  const mvp = [{ id: 'm1' }, { id: 'm2' }];
  const pool = [{ id: 'p1' }, { id: 'p2' }];
  const contribs = [
    { userId: 'a', fuel: 500n }, { userId: 'b', fuel: 300n }, { userId: 'c', fuel: 100n },
    { userId: 'd', fuel: 50n }, { userId: 'e', fuel: 0n },
  ];
  const all = pickRewards(contribs, 1000n, mvp, pool, () => 0); // rng 0 → hep ilk, olasılık geçer
  assert.deepEqual(all.find((x) => x.userId === 'a').items, mvp);
  assert.equal(all.find((x) => x.userId === 'b').items.length, 1);
  assert.equal(all.find((x) => x.userId === 'c').items.length, 1);
  assert.equal(all.find((x) => x.userId === 'd').items.length, 1);
  assert.equal(all.find((x) => x.userId === 'e'), undefined, 'asgari katkının altı ödül almaz');
  const none = pickRewards(contribs, 1000n, mvp, pool, () => 0.99); // olasılık tutmaz
  assert.deepEqual(none.map((x) => x.userId), ['a', 'b', 'c'], 'ilk 3 her zaman');
  assert.deepEqual(pickRewards(contribs, 1000n, [], [], () => 0), []);
  assert.equal(pickRewards(contribs, 1000n, [], pool, () => 0)[0].items.length, 1, 'MVP ödülü yoksa havuzdan');
});

test('kurallar metni: kendine hediye, tüm odalara duyuru, tur saatleri ve Coin vaadi yok', () => {
  const t = rocketRulesText.join('\n');
  assert.match(t, /tüm odalara/);
  assert.match(t, /her gün 00:00/);
  assert.match(t, /kaldığı yerden devam/);
  assert.match(t, /Kendine gönderilen/);
  assert.match(rocketRules(true)[0], /kendine gönderilenler dahil/);
  assert.match(rocketRules(false)[0], /Kendine gönderilen hediye yakıt sayılmaz/);
  assert.equal(rocketRules(true).length, rocketRulesText.length);
  assert.doesNotMatch(t, /Coin kazan|Coin ödül/i);
});
