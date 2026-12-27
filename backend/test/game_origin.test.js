// Ayrı oyun kökeni (v2.174.0): GAME_BASE_URL doğrulaması, bağlantı tabanı ve ana makineye göre ayırma.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { parseGameBase, gameBase, resetGameBaseForTest, linkBase, isHostedGameLink, gameHostGuard } from '../src/shared/game_origin.js';

const ORIG = process.env.GAME_BASE_URL;
afterEach(() => {
  if (ORIG === undefined) delete process.env.GAME_BASE_URL; else process.env.GAME_BASE_URL = ORIG;
  resetGameBaseForTest();
});
const withBase = (v) => { if (v === undefined) delete process.env.GAME_BASE_URL; else process.env.GAME_BASE_URL = v; resetGameBaseForTest(); };

test('GAME_BASE_URL yalnızca https://ana-makine biçiminde kabul edilir', () => {
  assert.equal(parseGameBase('https://oyun.1-2-3-4.sslip.io'), 'https://oyun.1-2-3-4.sslip.io');
  assert.equal(parseGameBase('https://Oyun.Alanadi.com/'), 'https://oyun.alanadi.com');
  assert.equal(parseGameBase('https://oyun.alanadi.com:8443'), 'https://oyun.alanadi.com:8443');
  for (const bad of ['', '   ', 'http://oyun.alanadi.com', 'https://oyun.alanadi.com/g', 'https://u:p@oyun.alanadi.com',
    'https://oyun.alanadi.com/?x=1', 'https://oyun.alanadi.com/#a', 'javascript:alert(1)', 'oyun.alanadi.com', null, undefined]) {
    assert.equal(parseGameBase(bad), null, String(bad));
  }
});

test('geçersiz GAME_BASE_URL kapalı sayılır (oyunlar ana adreste kalır)', () => {
  withBase('http://oyun.alanadi.com');
  const warn = console.warn; console.warn = () => {};
  try { assert.equal(gameBase(), null); } finally { console.warn = warn; }
});

test('{base}: yalnız bizim oyun dosyalarımız oyun kökenine gider', () => {
  assert.equal(isHostedGameLink('{base}/g/deneme/?uid={uid}'), true);
  assert.equal(isHostedGameLink('{base}/games/abc/v3/index.html?token={token}'), true);
  assert.equal(isHostedGameLink('{base}/room-activities?x=1'), false);
  assert.equal(isHostedGameLink('https://oyun.ornek.com/?uid={uid}'), false);
  assert.equal(isHostedGameLink('{base}/gx/'), false);

  withBase(undefined);
  assert.equal(linkBase('{base}/g/deneme/', 'https://api.x'), 'https://api.x', 'yapılandırma yoksa davranış aynı');
  withBase('https://oyun.x');
  assert.equal(linkBase('{base}/g/deneme/', 'https://api.x'), 'https://oyun.x');
  assert.equal(linkBase('{base}/games/a/v1/index.html', 'https://api.x'), 'https://oyun.x');
  assert.equal(linkBase('{base}/room-activities', 'https://api.x'), 'https://api.x');
});

function run(guard, { host, path, method = 'GET', url }) {
  const out = { next: false, err: null, redirect: null, headers: {} };
  const req = { method, path, originalUrl: url ?? path, get: (h) => (h.toLowerCase() === 'host' ? host : undefined) };
  const res = {
    set(k, v) { out.headers[k] = v; return this; },
    redirect(code, to) { out.redirect = [code, to]; return this; },
  };
  guard(req, res, (e) => { if (e) out.err = e; else out.next = true; });
  return out;
}

test('yapılandırma yoksa ayırma devre dışı', () => {
  withBase(undefined);
  const g = gameHostGuard();
  assert.equal(run(g, { host: 'api.x', path: '/g/deneme/' }).next, true);
  assert.equal(run(g, { host: 'api.x', path: '/api/me' }).next, true);
});

test('oyun kökeninde yalnız oyun yolları açık; panel ve API 404', () => {
  withBase('https://oyun.x');
  const g = gameHostGuard();
  for (const p of ['/g/deneme/', '/g/deneme/index.html', '/games/a/v1/index.html', '/games/_sdk.js', '/api/activity-play/abc/me']) {
    assert.equal(run(g, { host: 'oyun.x', path: p }).next, true, p);
  }
  for (const p of ['/', '/api/me', '/api/auth/login', '/yonetim/admin/', '/uploads/a.png', '/api/admin/plugins', '/api/g/deneme/x', '/health', '/gx', '/g']) {
    const r = run(g, { host: 'oyun.x', path: p });
    assert.equal(r.next, false, p);
    assert.equal(r.err?.status ?? r.err?.statusCode, 404, p);
  }
  // Büyük harfli Host da aynı makinedir.
  assert.equal(run(g, { host: 'OYUN.X', path: '/api/me' }).err != null, true);
});

test('ana adresteki oyun dosyası isteği oyun kökenine yönlenir (yalnız GET/HEAD)', () => {
  withBase('https://oyun.x');
  const g = gameHostGuard();
  const r = run(g, { host: 'api.x', path: '/games/a/v1/index.html', url: '/games/a/v1/index.html?uid=1&token=t' });
  assert.deepEqual(r.redirect, [302, 'https://oyun.x/games/a/v1/index.html?uid=1&token=t']);
  assert.equal(r.headers['Cache-Control'], 'no-store');
  assert.deepEqual(run(g, { host: 'api.x', path: '/g/deneme/', method: 'HEAD' }).redirect, [302, 'https://oyun.x/g/deneme/']);
  assert.equal(run(g, { host: 'api.x', path: '/g/deneme/', method: 'POST' }).err != null, true);
  // Ana adresin diğer yolları dokunulmadan geçer.
  for (const p of ['/api/me', '/api/activity-play/abc/me', '/room-activities', '/yonetim/admin/', '/api/rooms/games/1']) {
    assert.equal(run(g, { host: 'api.x', path: p }).next, true, p);
  }
});
