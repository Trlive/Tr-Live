import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

process.env.DATABASE_URL ||= 'postgres://x@127.0.0.1:1/x'; // bağlantı açılmaz; bağımlılıklar test içinde verilir
const { moduleGate, GATED_MODULES, flagKey } = await import('../src/middleware/hybrid/module_gate.js');

const U1 = '11111111-1111-1111-1111-111111111111';
const U2 = '22222222-2222-2222-2222-222222222222';
const flag = (o) => ({ key: 'module_families', enabled: false, rollout_percent: 0, allow_user_ids: [], deny_user_ids: [], min_app_version: '', platforms: [], ...o });

async function run(gate, { token } = {}) {
  const req = { get: (h) => (h.toLowerCase() === 'authorization' && token ? `Bearer ${token}` : '') };
  let status = 200; let body = null; let passed = false;
  const res = { status(s) { status = s; return this; }, json(b) { body = b; return this; } };
  await gate(req, res, () => { passed = true; });
  return { passed, status, body };
}
const deps = (rows, extra = {}) => ({ flags: async () => rows, auth: async (t) => ({ id: t }), log: {}, ...extra });

test('bayrak yoksa modül açık (geriye uyum: bugünkü davranış değişmez)', async () => {
  assert.equal((await run(moduleGate('families', deps([])))).passed, true);
});

test('bayrak kapalı → 503 module_disabled; açık + %100 → geçer', async () => {
  const off = await run(moduleGate('families', deps([flag()])));
  assert.deepEqual([off.passed, off.status, off.body.code, off.body.module], [false, 503, 'module_disabled', 'families']);
  assert.equal((await run(moduleGate('families', deps([flag({ enabled: true, rollout_percent: 100 })])))).passed, true);
});

test('izinli / yasaklı kullanıcı listeleri (kademeli açma ve tek kullanıcıyı kapatma)', async () => {
  const g = moduleGate('families', deps([flag({ allow_user_ids: [U1] })]));
  assert.equal((await run(g, { token: U1 })).passed, true);
  assert.equal((await run(g, { token: U2 })).passed, false);
  assert.equal((await run(g)).passed, false, 'misafir kapalı');
  const d = moduleGate('families', deps([flag({ enabled: true, rollout_percent: 100, deny_user_ids: [U2] })]));
  assert.equal((await run(d, { token: U2 })).passed, false);
  assert.equal((await run(d, { token: U1 })).passed, true);
});

test('geçersiz oturum misafir sayılır; bayraklar okunamazsa modül açık kalır (kapı arıza noktası değil)', async () => {
  const bad = moduleGate('families', deps([flag({ enabled: true, rollout_percent: 100 })], { auth: async () => { throw new Error('jwt'); } }));
  assert.equal((await run(bad, { token: 'x' })).passed, true);
  const down = moduleGate('families', { flags: async () => { throw new Error('db down'); }, log: {} });
  assert.equal((await run(down)).passed, true);
});

test('modül izolasyonu: bir modülün bayrağı diğerini etkilemez', async () => {
  const rows = [flag()];
  assert.equal((await run(moduleGate('families', deps(rows)))).passed, false);
  assert.equal((await run(moduleGate('checkin', deps(rows)))).passed, true);
});

test('bilinmeyen modül adı reddedilir; anahtar biçimi bayrak doğrulamasına uyar', () => {
  assert.throws(() => moduleGate('wallet'), /bilinmeyen modül/);
  for (const n of Object.keys(GATED_MODULES)) assert.match(flagKey(n), /^[a-z][a-z0-9_]{2,48}$/);
});

test('kapsam: çekirdek ve mali modüller kapıdan geçirilmez; kapı yönlendiricilerden ÖNCE bağlıdır', () => {
  const paths = Object.values(GATED_MODULES);
  for (const core of ['/api/auth', '/api/rooms', '/api/me', '/api/usd', '/api/dealer', '/api/admin', '/api/billing/play', '/api/store', '/api/inventory']) {
    assert.ok(!paths.some((p) => p === core || core.startsWith(`${p}/`)), `${core} kapı kapsamında olmamalı`);
  }
  const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  const gateAt = app.indexOf('app.use(path, moduleGate(name))');
  assert.ok(gateAt > 0, 'kapı app.js\'te bağlı');
  for (const p of paths) {
    const at = app.indexOf(`app.use('${p}', `);
    assert.ok(at > gateAt, `${p} yönlendiricisi kapıdan sonra bağlanmalı`);
  }
});
