import test from 'node:test';
import assert from 'node:assert/strict';
import { clientChannel, countrySet, externalPaymentAllowed } from '../src/modules/payments/billing_choice.rules.js';

const req = (h) => ({ get: (k) => h[k.toLowerCase()] });

test('istemci kanalı ve Play ülkesi başlıktan okunur', () => {
  assert.deepEqual(clientChannel(req({ 'x-app-channel': 'PLAY', 'x-play-country': 'tr' })), { channel: 'play', country: 'TR' });
  assert.deepEqual(clientChannel(req({ 'x-app-channel': 'direct' })), { channel: 'direct', country: '' });
  assert.deepEqual(clientChannel(req({ 'x-app-channel': 'x', 'x-play-country': 'TUR' })), { channel: '', country: '' });
  assert.deepEqual([...countrySet(' us,gb , x1,DE')], ['US', 'GB', 'DE']);
});

test('Play dışı ödeme: yan yüklenen sürüm ve web her zaman; Play sürümü yalnızca açık ve izinli ülkede', () => {
  const on = { altBillingEnabled: true, altBillingCountries: 'US,GB' };
  assert.equal(externalPaymentAllowed({ channel: '', country: '' }, {}), true, 'web paneli');
  assert.equal(externalPaymentAllowed({ channel: 'direct', country: '' }, {}), true, 'yan yüklenen APK');
  assert.equal(externalPaymentAllowed({ channel: 'play', country: 'US' }, on), true);
  assert.equal(externalPaymentAllowed({ channel: 'play', country: 'TR' }, on), false);
  assert.equal(externalPaymentAllowed({ channel: 'play', country: '' }, on), false, 'ülke bilinmiyor');
  assert.equal(externalPaymentAllowed({ channel: 'play', country: 'US' }, { ...on, altBillingEnabled: false }), false, 'program kapalı');
});
