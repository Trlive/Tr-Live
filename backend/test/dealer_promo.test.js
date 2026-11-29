import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePromoTargets } from '../src/modules/admin/dealer_promo.rules.js';

test('bayi ödülü: ID listesi ayrıştırma (haftalık Coin sınırı kaldırıldı)', () => {
  assert.deepEqual(parsePromoTargets('123456, 234567\n123456 ;345678'), ['123456', '234567', '345678'], 'tekrar atılır, ayraçlar');
  assert.deepEqual(parsePromoTargets(['8b0f3c2e-1d4a-4c6b-9f00-0a1b2c3d4e5f']), ['8b0f3c2e-1d4a-4c6b-9f00-0a1b2c3d4e5f']);
  assert.throws(() => parsePromoTargets(''), /En az bir bayi/);
  assert.throws(() => parsePromoTargets('12$45'), /Bayi ID geçersiz/);
  assert.throws(() => parsePromoTargets(Array.from({ length: 51 }, (_, i) => `1000${i}`)), /en fazla 50/);
});
