// Dosya deposu istekleri süresiz beklemez (denetim M-09). Gerçek fetch; yalnız adres yerel sunucuya çevrilir.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { getObject, putObject, headObject, deleteObject, TIMEOUT_MS } from '../src/infrastructure/storage/storage.js';

let answer; let closed = 0;
const srv = http.createServer((req, res) => { req.resume(); req.socket.once('close', () => { closed += 1; }); answer(req, res); });
await new Promise((r) => { srv.listen(0, '127.0.0.1', r); });
const real = globalThis.fetch; let signal;
globalThis.fetch = (url, o) => { signal = o.signal; return real(url.replace('https://depo.test', `http://127.0.0.1:${srv.address().port}`), o); };
test.after(() => { globalThis.fetch = real; srv.closeAllConnections(); srv.close(); });
const cfg = { host: 'depo.test', bucket: 'b', accessKey: 'a', secretKey: 's', publicBase: 'https://cdn.test' }; const quick = { ...cfg, timeoutMs: 200 };

test('süreler 15–30 saniye arasındadır ve her istek için vardır', () => {
  for (const m of ['PUT', 'GET', 'HEAD', 'DELETE']) assert.ok(TIMEOUT_MS[m] >= 15_000 && TIMEOUT_MS[m] <= 30_000, m);
});

test('yanıt vermeyen depo: dört işlem de süre dolunca hatayla biter ve bağlantı kapanır', async () => {
  answer = () => {}; closed = 0; const t = Date.now();
  for (const [m, f] of [['PUT', () => putObject(quick, 'k', Buffer.from('x'), 'a/b')], ['GET', () => getObject(quick, 'k')], ['HEAD', () => headObject(quick, 'k')], ['DELETE', () => deleteObject(quick, 'k')]]) {
    await assert.rejects(f(), new RegExp(`R2 ${m} zaman aşımı`));
  }
  assert.ok(Date.now() - t < 3000); await new Promise((r) => { setTimeout(r, 100); }); assert.equal(closed, 4);
});

test('gövdesi yarıda takılan indirme de biter', async () => {
  answer = (_q, r) => { r.writeHead(200, { 'content-length': '100' }); r.write('yarım'); };
  await assert.rejects(getObject(quick, 'k'), /R2 GET zaman aşımı/);
});

test('olağan davranış değişmedi: bulunan, bulunmayan ve hatalı yanıt', async () => {
  answer = (_q, r) => r.end('merhaba'); assert.equal(String(await getObject(cfg, 'k')), 'merhaba'); assert.ok(signal instanceof AbortSignal);
  answer = (_q, r) => { r.statusCode = 404; r.end(); }; assert.equal(await getObject(cfg, 'k'), null); assert.equal(await headObject(cfg, 'k'), null);
  answer = (_q, r) => { r.statusCode = 403; r.end('yasak'); }; await assert.rejects(putObject(cfg, 'k', Buffer.from('x')), /R2 PUT 403: yasak/);
});
