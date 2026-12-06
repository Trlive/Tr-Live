// Game Center sağlayıcı kiti (oyun sunucusu tarafı): imza TR Live ile birebir, adres/girdi denetimi, doğru uçlar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { apiBase, resultSignature, createProviderClient } from '../game_host/provider_kit.js';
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
  assert.throws(() => createProviderClient({ api: 'http://x.com', providerId: 'king', secret: SECRET }));
  assert.throws(() => createProviderClient({ api: 'https://x.com', providerId: 'King!', secret: SECRET }));
  assert.throws(() => createProviderClient({ api: 'https://x.com', providerId: 'king', secret: 'kısa' }));
});

test('uçlar, başlıklar ve imzalı sonuç gövdesi doğru; Coin çağrısı yoktur', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200, json: async () => ({ ok: true }) }; };
  const kit = createProviderClient({ api: 'https://api.example.com', providerId: 'king', secret: SECRET, fetchImpl, now: () => 1700000000123 });
  await kit.exchange('c'.repeat(32));
  await kit.player('tok');
  await kit.reportResult({ sessionId: SID, eventId: 'ev-1', ranking: ['pA', 'pB'] });
  assert.deepEqual(calls.map((c) => `${c.init.method} ${c.url}`), [
    'POST https://api.example.com/api/game-center/play/exchange',
    'GET https://api.example.com/api/game-center/play/me',
    'POST https://api.example.com/api/game-center/providers/king/result',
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
  const kit = createProviderClient({ api: 'https://api.example.com', providerId: 'king', secret: SECRET, fetchImpl });
  await assert.rejects(kit.reportResult({ sessionId: SID, eventId: '', ranking: ['a'] }));
  await assert.rejects(kit.reportResult({ sessionId: SID, eventId: 'e', ranking: ['a,b'] }), /Sıralama/);
  await assert.rejects(kit.reportResult({ sessionId: 'x', eventId: 'e', ranking: ['a'] }), /sessionId/);
  await assert.rejects(kit.exchange('kısa'), (e) => e.status === 400);
  await assert.rejects(kit.player('t'), (e) => e.status === 401 && e.message === 'İmza geçersiz.');
});
