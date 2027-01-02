// LiveKit oda yönetimi (denetim M-12): hata yutulmaz; sınırlı yeniden denenir, ölçümlere ve yapılandırılmış kayda yazılır.
// Gerçek SDK, LiveKit'i taklit eden yerel bir sunucuya bağlanır.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const hits = []; let answer = (_n, res) => { res.setHeader('content-type', 'application/json'); res.end('{}'); };
const srv = http.createServer((req, res) => { hits.push(req.url.split('/').pop()); req.resume(); answer(hits.length, res, req); });
await new Promise((r) => { srv.listen(0, '127.0.0.1', r); });
Object.assign(process.env, { LIVEKIT_URL: 'ws://x', LIVEKIT_API_URL: `http://127.0.0.1:${srv.address().port}`, LIVEKIT_API_KEY: 'anahtar', LIVEKIT_API_SECRET: 'gizli-sir-gizli-sir-gizli-sir-32', LIVEKIT_API_TIMEOUT_SECONDS: '0.3' });
const { removeParticipant, deleteRoom, setCanPublish } = await import('../src/infrastructure/livekit/livekit.js');
const { snapshot, resetMetrics } = await import('../src/infrastructure/observability/metrics.js');
test.after(() => { srv.closeAllConnections(); srv.close(); });

const fail = (status, code) => (_n, res) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ code, msg: 'x' })); };
const ok = (_n, res) => { res.setHeader('content-type', 'application/json'); res.end('{}'); };
async function run(fn, a) {
  hits.length = 0; resetMetrics(); answer = a; const lines = []; const real = process.stderr.write; process.stderr.write = (s) => { lines.push(String(s)); return true; };
  try { const result = await fn(); return { result, tries: hits.length, calls: snapshot().calls, logs: lines.filter((l) => l.startsWith('{')).map((l) => JSON.parse(l)) }; } finally { process.stderr.write = real; }
}

test('başarılı çağrı tek denemedir; ölçüme sayılır, kayda yazılmaz', async () => {
  const r = await run(() => removeParticipant('oda', 'kisi'), ok);
  assert.equal(r.result, true); assert.equal(r.tries, 1); assert.deepEqual(r.logs, []);
  assert.deepEqual(r.calls['livekit.removeParticipant'], { count: 1, retries: 0, failures: 0, lastError: null, lastAt: null });
});

test('geçici hata sonra düzelirse iş tamamlanır; yeniden deneme sayılır, hata sayılmaz', async () => {
  const r = await run(() => deleteRoom('oda'), (n, res) => (n < 3 ? fail(503, 'unavailable') : ok)(n, res));
  assert.equal(r.result, true); assert.equal(r.tries, 3); assert.equal(r.calls['livekit.deleteRoom'].retries, 2); assert.equal(r.calls['livekit.deleteRoom'].failures, 0); assert.deepEqual(r.logs, []);
});

test('hep hata: en çok 3 deneme, fırlatmaz; kayıt ve ölçüm nedeni gösterir, anahtar sızmaz', async () => {
  const r = await run(() => removeParticipant('oda-1', 'kisi-1'), fail(500, 'internal'));
  assert.equal(r.result, false); assert.equal(r.tries, 3); assert.equal(r.logs.length, 1);
  const { event, level, op, room, identity, attempts, reason } = r.logs[0];
  assert.deepEqual({ event, level, op, room, identity, attempts, reason }, { event: 'livekit_call_failed', level: 'warn', op: 'removeParticipant', room: 'oda-1', identity: 'kisi-1', attempts: 3, reason: 'internal' });
  const c = r.calls['livekit.removeParticipant']; assert.equal(c.failures, 1); assert.equal(c.lastError, 'internal'); assert.ok(c.lastAt);
  assert.doesNotMatch(JSON.stringify(r.logs), /gizli-sir|Bearer/);
});

test('kişi ya da oda zaten yoksa hata değildir ve yinelenmez', async () => {
  for (const f of [() => removeParticipant('o', 'k'), () => deleteRoom('o'), () => setCanPublish('o', 'k', false)]) {
    const r = await run(f, fail(404, 'not_found')); assert.equal(r.result, true); assert.equal(r.tries, 1); assert.deepEqual(r.logs, []);
  }
});

test('yetki / geçersiz istek hatası yinelenmez ama kaydedilir', async () => {
  const r = await run(() => deleteRoom('o'), fail(401, 'unauthenticated')); assert.equal(r.result, false); assert.equal(r.tries, 1); assert.equal(r.logs[0].reason, 'unauthenticated');
});

test('yanıt gelmezse çıkarma yinelenmez (kişi yeniden girmiş olabilir); mikrofon izni ise yinelenir', async () => {
  const silent = () => {};
  let r = await run(() => removeParticipant('o', 'k'), silent); assert.equal(r.result, false); assert.equal(r.tries, 1); assert.equal(r.logs[0].reason, 'timeout');
  r = await run(() => removeParticipant('o', 'k'), (_n, res, req) => req.socket.destroy()); assert.equal(r.result, false); assert.equal(r.tries, 1);
  r = await run(() => setCanPublish('o', 'k', false), silent); assert.equal(r.result, false); assert.equal(r.tries, 3); assert.equal(r.logs[0].event, 'livekit_permission_update_failed');
});

test('LiveKit kapalıyken (bağlantı reddi) 3 deneme bir saniyeyi geçmez', async () => {
  const free = http.createServer(); await new Promise((r) => { free.listen(0, '127.0.0.1', r); }); const { port } = free.address(); await new Promise((r) => { free.close(r); });
  const url = process.env.LIVEKIT_API_URL; process.env.LIVEKIT_API_URL = `http://127.0.0.1:${port}`; const t = Date.now();
  try { const r = await run(() => removeParticipant('o', 'k'), ok); assert.equal(r.result, false); assert.equal(r.calls['livekit.removeParticipant'].retries, 2); assert.equal(r.logs[0].reason, 'ECONNREFUSED'); assert.ok(Date.now() - t < 1000); } finally { process.env.LIVEKIT_API_URL = url; }
});
