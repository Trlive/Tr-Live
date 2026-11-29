import test from 'node:test';
import assert from 'node:assert/strict';
import { WEEKLY_PROMO_LIMIT, assertWeeklyPromo, parsePromoTargets } from '../src/modules/admin/dealer_promo.rules.js';

test('bayi ödülü: ID listesi ayrıştırma', () => {
  assert.deepEqual(parsePromoTargets('123456, 234567\n123456 ;345678'), ['123456', '234567', '345678'], 'tekrar atılır, ayraçlar');
  assert.deepEqual(parsePromoTargets(['8b0f3c2e-1d4a-4c6b-9f00-0a1b2c3d4e5f']), ['8b0f3c2e-1d4a-4c6b-9f00-0a1b2c3d4e5f']);
  assert.throws(() => parsePromoTargets(''), /En az bir bayi/);
  assert.throws(() => parsePromoTargets('12$45'), /Bayi ID geçersiz/);
  assert.throws(() => parsePromoTargets(Array.from({ length: 51 }, (_, i) => `1000${i}`)), /en fazla 50/);
});

test('bayi ödülü: haftalık 10.000.000 Coin sınırı (tüm bayiler toplamı)', () => {
  assert.equal(WEEKLY_PROMO_LIMIT, 10_000_000n);
  assert.equal(assertWeeklyPromo('0', 10_000_000n), 0n, 'tam sınır kadar verilebilir');
  assert.equal(assertWeeklyPromo('4000000', 1_000_000n), 5_000_000n);
  assert.throws(() => assertWeeklyPromo('9999999', 2n), (e) => e.status === 409 && /kalan: 1 Coin/.test(e.message));
  assert.throws(() => assertWeeklyPromo('12000000', 1n), /kalan: 0 Coin/, 'aşılmış hafta');
});
