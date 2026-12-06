// İç API (iki sunucu) — veritabanı gerektirmeyen testler: yapılandırma, outbox kuralları ve GERÇEK mTLS el sıkışması.
// docs/IKI_SUNUCU_NIHAI_MIMARI.md §8: P9 (sertifikasız → TLS reddi), P10 (yanlış HMAC → 401), P11 (tekrar → 401).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { internalConfig } from '../src/infrastructure/internal_auth/config.js';
import { backoffMs, classify, BACKOFF_MAX_MS } from '../src/infrastructure/internal_auth/outbox.js';
import { createInternalApp, createInternalServer } from '../src/infrastructure/internal_auth/internal_app.js';
import { internalRequest } from '../src/infrastructure/internal_auth/client.js';
import { memoryNonceStore, sign } from '../src/infrastructure/internal_auth/hmac.js';
import { hasOpenssl, makeCerts } from './helpers/internal_certs.js';

const K_AB = 'a'.repeat(40); // A → B imza anahtarı
const K_BA = 'b'.repeat(40);

describe('yapılandırma (FINANCE_MODE)', () => {
  test('varsayılan local: iç API kapalı, hiçbir ayar istenmez', () => {
    assert.deepEqual(internalConfig({}), { mode: 'local', enabled: false });
    assert.deepEqual(internalConfig({ FINANCE_MODE: 'local' }), { mode: 'local', enabled: false });
  });
  test('geçersiz mod reddedilir', () => {
    assert.throws(() => internalConfig({ FINANCE_MODE: 'b' }), /FINANCE_MODE geçersiz/);
  });
  const full = {
    FINANCE_MODE: 'remote', INTERNAL_HMAC_IN_KEYS: `${K_BA},${'c'.repeat(32)}`, INTERNAL_HMAC_OUT_KEY: K_AB,
    INTERNAL_TLS_CERT: '/x/a.crt', INTERNAL_TLS_KEY: '/x/a.key', INTERNAL_TLS_CA: '/x/ca.crt',
    INTERNAL_PEER_CN: 'trlive-b', INTERNAL_LISTEN_HOST: '10.0.1.5', INTERNAL_PEER_URL: 'https://10.0.2.7:3100', INTERNAL_PEER_NAME: 'finance',
  };
  test('remote: tam ayar kabul edilir (iki gelen anahtar = anahtar değişimi)', () => {
    const c = internalConfig(full, { exists: () => true });
    assert.equal(c.enabled, true);
    assert.equal(c.inKeys.length, 2);
    assert.equal(c.port, 3100);
  });
  test('remote: eksik/zayıf ayarla açılmaz (yarım güvenlik yok)', () => {
    assert.throws(() => internalConfig({ FINANCE_MODE: 'remote' }, { exists: () => true }), /INTERNAL_HMAC_IN_KEYS/);
    assert.throws(() => internalConfig({ ...full, INTERNAL_HMAC_OUT_KEY: 'kisa' }, { exists: () => true }), /OUT_KEY/);
    assert.throws(() => internalConfig({ ...full, INTERNAL_HMAC_OUT_KEY: K_BA }, { exists: () => true }), /AYNI olamaz/);
    assert.throws(() => internalConfig({ ...full, INTERNAL_LISTEN_HOST: '0.0.0.0' }, { exists: () => true }), /LISTEN_HOST/);
    assert.throws(() => internalConfig({ ...full, INTERNAL_PEER_URL: 'http://10.0.2.7:3100' }, { exists: () => true }), /PEER_URL/);
    assert.throws(() => internalConfig(full, { exists: () => false }), /dosyası yok/);
  });
  test('sunucu açılışı local modda iç API başlatmaz (server.js bağlantısı)', () => {
    const src = readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
    assert.match(src, /startInternal\(\{ query \}\)/);
    const idx = readFileSync(new URL('../src/infrastructure/internal_auth/index.js', import.meta.url), 'utf8');
    assert.match(idx, /if \(!cfg\.enabled\) return null;/);
  });
});

describe('outbox kuralları', () => {
  test('üstel gecikme 5 sn ile başlar, 15 dk ile sınırlanır, ±%20 sapma', () => {
    assert.equal(backoffMs(1, () => 0.5), 5000);
    assert.equal(backoffMs(2, () => 0.5), 10000);
    assert.equal(backoffMs(4, () => 0.5), 40000);
    assert.equal(backoffMs(30, () => 0.5), BACKOFF_MAX_MS);
    assert.equal(backoffMs(1, () => 0), 4000);
    assert.equal(backoffMs(1, () => 1), 6000);
  });
  test('sınıflama: 2xx gönderildi, kalıcı 4xx dead, ağ hatası / 5xx / 401 yeniden dene', () => {
    assert.equal(classify({ status: 200 }), 'sent');
    assert.equal(classify({ status: 201 }), 'sent');
    for (const s of [400, 404, 409, 413, 422]) assert.equal(classify({ status: s }), 'dead');
    for (const s of [401, 403, 408, 429, 500, 502, 503]) assert.equal(classify({ status: s }), 'retry');
    assert.equal(classify(new Error('ECONNRESET')), 'retry');
  });
});

describe('mTLS + HMAC (gerçek TLS, geçici sertifikalar)', { skip: !hasOpenssl() && 'openssl yok' }, () => {
  let certs; let server; let port; let calls;
  const asyncStore = () => { const m = memoryNonceStore(); return { claim: async (n) => m.claim(n) }; };
  before(async () => {
    certs = makeCerts();
    calls = 0;
    const app = createInternalApp({
      inKeys: [K_AB], store: asyncStore(), peerCn: 'trlive-a', log: {},
      routes: [{ method: 'POST', path: '/internal/echo', handler: (req, res) => { calls += 1; res.json({ got: req.body, peer: req.peer }); } }],
    });
    server = createInternalServer(app, certs.b); // B sunucusu
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    port = server.address().port;
  });
  after(async () => { await new Promise((r) => server.close(r)); certs.cleanup(); });

  const url = () => `https://127.0.0.1:${port}`;
  const call = (o = {}) => internalRequest({
    baseUrl: url(), path: '/internal/echo', body: { n: 1 }, outKey: K_AB, tls: certs.a, peerCn: 'trlive-b', timeoutMs: 3000, ...o,
  });

  test('geçerli sertifika + geçerli imza → 200, karşı taraf CN ile tanınır', async () => {
    const r = await call();
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { got: { n: 1 }, peer: 'trlive-a' });
  });
  test('P9: istemci sertifikası yok → TLS aşamasında reddedilir, iş yapılmaz', async () => {
    const before = calls;
    await assert.rejects(call({ tls: { ca: certs.a.ca } }), (e) => e.retryable === true);
    assert.equal(calls, before);
  });
  test('başka CA\'nın sertifikası → TLS reddi', async () => {
    await assert.rejects(call({ tls: certs.rogue }));
  });
  test('aynı CA, yanlış kimlik (CN) → 403', async () => {
    const r = await call({ tls: certs.other });
    assert.equal(r.status, 403);
  });
  test('istemci, sunucunun CN\'i beklenen değilse bağlanmaz (sahte B)', async () => {
    await assert.rejects(call({ peerCn: 'trlive-x' }), /beklenmeyen sunucu CN/);
  });
  test('P10: geçerli sertifika, yanlış HMAC anahtarı → 401', async () => {
    const r = await call({ outKey: K_BA });
    assert.equal(r.status, 401);
  });
  test('P11: aynı istek (aynı nonce) ikinci kez → 401; gövdesi değiştirilmiş istek → 401', async () => {
    const https = await import('node:https');
    const body = JSON.stringify({ n: 2 });
    const h = sign(K_AB, { method: 'POST', path: '/internal/echo', body });
    const raw = (payload) => new Promise((resolve, reject) => {
      const req = https.request({
        host: '127.0.0.1', port, path: '/internal/echo', method: 'POST', ...certs.a, agent: false,
        checkServerIdentity: () => undefined,
        headers: { ...h, 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) },
      }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
      req.on('error', reject);
      req.end(payload);
    });
    const before = calls;
    assert.equal(await raw(JSON.stringify({ n: 3 })), 401); // değişmiş gövde: imza tutmaz, nonce tüketilmez
    assert.equal(await raw(body), 200);
    assert.equal(await raw(body), 401); // tekrar oynatma
    assert.equal(calls, before + 1);
  });
  test('sunucu kapalı / zaman aşımı → retryable hata (outbox yeniden dener)', async () => {
    await assert.rejects(call({ baseUrl: 'https://127.0.0.1:1' }), (e) => e.retryable === true);
  });
});
