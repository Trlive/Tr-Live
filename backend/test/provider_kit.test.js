// Game Center sağlayıcı kiti (oyun sunucusu tarafı): imza TR Live ile birebir, adres/girdi denetimi, doğru uçlar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { apiBase, resultSignature, opSignature, createProviderClient } from '../game_host/provider_kit.js';
import { providerOpSignature } from '../src/modules/game_center/direct.service.js';
import { providerSignature } from '../src/modules/game_center/tickets.js';

const SECRET = 's'.repeat(40);
const SID = '11111111-2222-3333-4444-555555555555';

test('imza TR Live\'ın doğruladığı imzayla aynıdır', () => {
  const x = { sessionId: SID, eventId: 'ev-9', ts: 1700000000, ranking: ['pidA', 'pidB'] };
  assert.equal(resultSignature(SECRET, x), providerSignature(SECRET, x));
});

test('apiBase yalnız https kökeni (yerelde http://localhost) kabul eder', () => {
  assert.equal(apiBase('https://api.example.com/'), 'https://api.example.com');
  assert.equal(apiBase('http://127.0.0.1:3000'), 'http://127.0.0.1:3000');
  for (const bad of ['http://api.example.com', 'https://api.example.com/x', 'https://u:p@api.example.com', '', null]) assert.equal(apiBase(bad), null);
});

test('istemci zayıf yapılandırmayı reddeder', () => {
  assert.throws(() => createProviderClient({ api: 'http://x.com', providerId: 'deneme', secret: SECRET }));
  assert.throws(() => createProviderClient({ api: 'https://x.com', providerId: 'Deneme!', secret: SECRET }));
  assert.throws(() => createProviderClient({ api: 'https://x.com', providerId: 'deneme', secret: 'kısa' }));
});

test('uçlar, başlıklar ve imzalı sonuç gövdesi doğru; Coin çağrısı yoktur', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200, json: async () => ({ ok: true }) }; };
  const kit = createProviderClient({ api: 'https://api.example.com', providerId: 'deneme', secret: SECRET, fetchImpl, now: () => 1700000000123 });
  await kit.exchange('c'.repeat(32));
  await kit.player('tok');
  await kit.reportResult({ sessionId: SID, eventId: 'ev-1', ranking: ['pA', 'pB'] });
  assert.deepEqual(calls.map((c) => `${c.init.method} ${c.url}`), [
    'POST https://api.example.com/api/game-center/play/exchange',
    'GET https://api.example.com/api/game-center/play/me',
    'POST https://api.example.com/api/game-center/providers/deneme/result',
  ]);
  assert.equal(calls[1].init.headers.Authorization, 'Bearer tok');
  assert.ok(calls.every((c) => c.init.redirect === 'error'), 'yönlendirme izlenmez');
  const body = JSON.parse(calls[2].init.body);
  assert.equal(body.ts, 1700000000);
  assert.equal(body.sign, providerSignature(SECRET, { sessionId: SID, eventId: 'ev-1', ts: 1700000000, ranking: ['pA', 'pB'] }));
  const src = readFileSync(new URL('../game_host/provider_kit.js', import.meta.url), 'utf8');
  assert.ok(!/wallet|coins|applyOn|ledger/i.test(src.replace(/\/\/.*$/gm, '')), 'kitte Coin/cüzdan çağrısı yok');
});

test('geçersiz sıralama, olay kimliği ve hata yanıtı', async () => {
  const fetchImpl = async () => ({ ok: false, status: 401, json: async () => ({ error: 'İmza geçersiz.' }) });
  const kit = createProviderClient({ api: 'https://api.example.com', providerId: 'deneme', secret: SECRET, fetchImpl });
  await assert.rejects(kit.reportResult({ sessionId: SID, eventId: '', ranking: ['a'] }));
  await assert.rejects(kit.reportResult({ sessionId: SID, eventId: 'e', ranking: ['a,b'] }), /Sıralama/);
  await assert.rejects(kit.reportResult({ sessionId: 'x', eventId: 'e', ranking: ['a'] }), /sessionId/);
  await assert.rejects(kit.exchange('kısa'), (e) => e.status === 400);
  await assert.rejects(kit.player('t'), (e) => e.status === 401 && e.message === 'İmza geçersiz.');
});

test('masasız tur işlemi imzası TR Live ile aynı; işlemler doğru uca gider; ödül tutarı gönderilemez', async () => {
  for (const x of [
    { op: 'entry', eventId: 'e1', ts: 1700000000, round: 'r-1', sessionId: SID, pid: 'pA', amount: '500', ranking: null },
    { op: 'refund', eventId: 'e2', ts: 1700000000, round: 'r-1', sessionId: SID, pid: null, amount: null, ranking: null },
    { op: 'settle', eventId: 'e3', ts: 1700000000, round: 'r-1', sessionId: SID, pid: null, amount: null, ranking: ['pA', 'pB'] },
  ]) assert.equal(opSignature(SECRET, x), providerOpSignature(SECRET, x));
  // İşlem türü imzaya girer: giriş imzası iade olarak kullanılamaz.
  const base = { eventId: 'e', ts: 1, round: 'r', sessionId: SID, pid: 'p', amount: null, ranking: null };
  assert.notEqual(opSignature(SECRET, { ...base, op: 'entry' }), opSignature(SECRET, { ...base, op: 'refund' }));

  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, body: JSON.parse(init.body) }); return { ok: true, status: 200, json: async () => ({ ok: true }) }; };
  const kit = createProviderClient({ api: 'https://api.example.com', providerId: 'deneme', secret: SECRET, fetchImpl, now: () => 1700000000000 });
  await kit.roundEntry({ sessionId: SID, pid: 'pA', round: 'r-1', amount: 500, eventId: 'e1' });
  await kit.roundRefund({ sessionId: SID, round: 'r-1', eventId: 'e2' });
  await kit.roundSettle({ sessionId: SID, round: 'r-1', ranking: ['pA', 'pB'], eventId: 'e3' });
  assert.ok(calls.every((c) => c.url === 'https://api.example.com/api/game-center/providers/deneme/ops'));
  assert.deepEqual(calls.map((c) => c.body.op), ['entry', 'refund', 'settle']);
  assert.equal(calls[0].body.amount, '500');
  assert.equal(calls[0].body.sign, providerOpSignature(SECRET, { op: 'entry', eventId: 'e1', ts: 1700000000, round: 'r-1', sessionId: SID, pid: 'pA', amount: '500' }));
  assert.ok(!('pid' in calls[1].body) && !('amount' in calls[2].body), 'iade/sonuç tutar taşımaz');
  assert.throws(() => kit.roundEntry({ sessionId: SID, pid: 'pA', round: 'r', amount: -5, eventId: 'e' }), /amount/);
  assert.throws(() => kit.roundSettle({ sessionId: SID, round: 'r x', ranking: ['a'], eventId: 'e' }), /round/);
});
