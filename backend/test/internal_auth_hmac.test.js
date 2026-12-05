import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sign, verify, memoryNonceStore, MAX_SKEW_S } from '../src/infrastructure/internal_auth/hmac.js';

// Sunucular arası imza sözleşmesi (docs/IKI_SUNUCU_NIHAI_MIMARI.md §2.2; hazırlık testleri P10/P11'in birim karşılığı).
const K = 'a'.repeat(32);
const K2 = 'b'.repeat(32);
const NOW = 1_800_000_000;
const req = (headers, over = {}) => ({ method: 'POST', path: '/internal/credit', body: '{"amount":10}', headers, ...over });
const opts = (store = memoryNonceStore()) => ({ store, nowS: () => NOW });

test('geçerli imza kabul edilir', () => {
  const h = sign(K, { method: 'post', path: '/internal/credit', body: '{"amount":10}', ts: NOW });
  assert.deepEqual(verify(K, req(h), opts()), { ok: true });
});

test('başlıklar küçük harfle de okunur (Node http)', () => {
  const h = sign(K, { method: 'POST', path: '/internal/credit', body: '{"amount":10}', ts: NOW });
  const lower = Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));
  assert.equal(verify(K, req(lower), opts()).ok, true);
});

test('yanlış anahtar / değişmiş gövde / yol / yöntem → signature (P10)', () => {
  const h = sign(K, { method: 'POST', path: '/internal/credit', body: '{"amount":10}', ts: NOW });
  assert.equal(verify(K2, req(h), opts()).reason, 'signature');
  assert.equal(verify(K, req(h, { body: '{"amount":1000}' }), opts()).reason, 'signature');
  assert.equal(verify(K, req(h, { path: '/internal/debit' }), opts()).reason, 'signature');
  assert.equal(verify(K, req(h, { method: 'PUT' }), opts()).reason, 'signature');
});

test('aynı nonce ikinci kez → replay (P11)', () => {
  const store = memoryNonceStore();
  const h = sign(K, { method: 'POST', path: '/internal/credit', body: '{"amount":10}', ts: NOW });
  assert.equal(verify(K, req(h), opts(store)).ok, true);
  assert.equal(verify(K, req(h), opts(store)).reason, 'replay');
});

test('sahte imzalı istek nonce tüketmez (depo doldurulamaz)', () => {
  const store = memoryNonceStore();
  const h = sign(K2, { method: 'POST', path: '/internal/credit', body: '{"amount":10}', ts: NOW });
  assert.equal(verify(K, req(h), opts(store)).reason, 'signature');
  assert.equal(store.size(), 0);
});

test(`±${MAX_SKEW_S} sn dışı zaman → skew`, () => {
  const old = sign(K, { method: 'POST', path: '/internal/credit', body: '{"amount":10}', ts: NOW - MAX_SKEW_S - 1 });
  const edge = sign(K, { method: 'POST', path: '/internal/credit', body: '{"amount":10}', ts: NOW - MAX_SKEW_S });
  assert.equal(verify(K, req(old), opts()).reason, 'skew');
  assert.equal(verify(K, req(edge), opts()).ok, true);
});

test('anahtar değişimi: eski ve yeni birlikte kabul edilir', () => {
  const h = sign(K, { method: 'POST', path: '/internal/credit', body: '{"amount":10}', ts: NOW });
  assert.equal(verify([K2, K], req(h), opts()).ok, true);
});

test('biçim hataları ve nonce deposu olmadan kabul yok', () => {
  assert.equal(verify(K, req({}), opts()).reason, 'format');
  const h = sign(K, { method: 'POST', path: '/internal/credit', body: '{"amount":10}', ts: NOW });
  assert.equal(verify(K, req({ ...h, 'X-Nonce': 'kisa' }), opts()).reason, 'format');
  assert.equal(verify(K, req(h), { nowS: () => NOW }).reason, 'no_nonce_store');
  assert.throws(() => sign('kisa', { method: 'GET', path: '/' }), /32 karakter/);
});

test('nonce deposu süresi dolanları unutur', () => {
  let t = 0;
  const store = memoryNonceStore({ ttlMs: 1000, now: () => t });
  assert.equal(store.claim('n1'), true);
  assert.equal(store.claim('n1'), false);
  t = 1001;
  assert.equal(store.claim('n2'), true);
  assert.equal(store.size(), 1);
  assert.equal(store.claim('n1'), true);
});
