// Game Center oyun sunucusu (ayrı köken): güvenlik başlıkları, yol güvenliği, yöntem kısıtı, yapılandırma.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { apiOrigin, resolvePath, securityHeaders, createGameHost } from '../game_host/server.js';

test('apiOrigin: yalnız https kökeni (yerelde http://localhost); yol/sorgu/kimlik bilgisi reddedilir', () => {
  assert.equal(apiOrigin('https://api.example.com'), 'https://api.example.com');
  assert.equal(apiOrigin('https://api.example.com/'), 'https://api.example.com');
  assert.equal(apiOrigin('http://localhost:3000'), 'http://localhost:3000');
  for (const bad of ['http://api.example.com', 'https://api.example.com/v1', 'https://api.example.com?x=1', 'https://u:p@api.example.com',
    'javascript:alert(1)', '', null, 'api.example.com']) {
    assert.equal(apiOrigin(bad), null, String(bad));
  }
});

test('resolvePath: public/ dışına çıkan, gizli, ters bölü ve NUL içeren yollar reddedilir', () => {
  assert.ok(resolvePath('/games/refleks/v1/').endsWith('/public/games/refleks/v1/index.html'));
  assert.ok(resolvePath('/sdk/trgc.js?x=1').endsWith('/public/sdk/trgc.js'));
  for (const bad of ['/../server.js', '/games/../../package.json', '/%2e%2e/server.js', '/.env', '/games/.git/config',
    '/a\\b', '/a%00b', '/%E0%A4%A']) {
    assert.equal(resolvePath(bad), null, bad);
  }
});

test('güvenlik başlıkları: sıkı CSP, kamera/mikrofon kapalı, çerçeve yok, yönlendiren yok', () => {
  const h = securityHeaders('https://api.example.com');
  const csp = h['Content-Security-Policy'];
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /connect-src 'self' https:\/\/api\.example\.com(;|$)/);
  assert.match(csp, /script-src 'self'(;|$)/, 'satır içi / uzak script yok');
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(h['Permissions-Policy'], /camera=\(\)/);
  assert.match(h['Permissions-Policy'], /microphone=\(\)/);
  assert.match(h['Permissions-Policy'], /geolocation=\(\)/);
  assert.equal(h['Referrer-Policy'], 'no-referrer');
  assert.equal(h['X-Content-Type-Options'], 'nosniff');
});

test('geçersiz API kökeniyle sunucu başlamaz', () => {
  assert.throws(() => createGameHost({ api: null }), /GAME_API_ORIGIN/);
});

test('örnek oyun ve SDK: satır içi script yok, kişisel bilgi/Coin işlemi yok, kod adresten silinir', () => {
  const html = readFileSync(new URL('../game_host/public/games/refleks/v1/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, 'CSP ile uyumlu: satır içi script yok');
  assert.doesNotMatch(html, /https?:\/\//, 'dış kaynak yüklenmez');
  const sdk = readFileSync(new URL('../game_host/public/sdk/trgc.js', import.meta.url), 'utf8');
  assert.match(sdk, /history\.replaceState/, 'açılış kodu adresten silinir');
  assert.match(sdk, /credentials: 'omit'/, 'çerez gönderilmez');
  assert.doesNotMatch(sdk, /localStorage|sessionStorage|indexedDB|document\.cookie/, 'bilet depolamaya yazılmaz');
  assert.doesNotMatch(sdk + readFileSync(new URL('../game_host/public/games/refleks/v1/game.js', import.meta.url), 'utf8'),
    /\/api\/(wallet|coins|game-center\/sessions|admin)/, 'oyun sayfası yalnız /play uçlarını çağırır');
});

describe('oyun sunucusu HTTP', () => {
  let server;
  let base;
  before(async () => {
    server = createGameHost({ api: 'https://api.example.com' });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => new Promise((r) => server.close(r)));

  test('oyun sayfası: 200, HTML, güvenlik başlıkları, önbelleksiz HTML', async () => {
    const r = await fetch(`${base}/games/refleks/v1/`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/html/);
    assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.match(r.headers.get('permissions-policy'), /microphone=\(\)/);
    assert.equal(r.headers.get('cache-control'), 'no-cache');
    assert.match(await r.text(), /<title>Refleks<\/title>/);
  });

  test('sürümlü dosya uzun önbellekli; SDK ve yapılandırma her açılışta denetlenir', async () => {
    const js = await fetch(`${base}/games/refleks/v1/game.js`);
    assert.equal(js.status, 200);
    assert.match(js.headers.get('cache-control'), /immutable/);
    await js.arrayBuffer();
    const cfg = await fetch(`${base}/sdk/config.js`);
    assert.equal(cfg.headers.get('cache-control'), 'no-cache');
    assert.equal(await cfg.text(), 'window.TRGC_CONFIG=Object.freeze({"api":"https://api.example.com"});\n');
  });

  test('yol aşımı, gizli dosya, bilinmeyen tür ve olmayan dosya 404', async () => {
    for (const p of ['/../server.js', '/%2e%2e/server.js', '/.env', '/games/refleks/v1/nope.js', '/server.js', '/games/refleks/v1/x.exe']) {
      const r = await fetch(base + p);
      assert.equal(r.status, 404, p);
      await r.arrayBuffer();
    }
  });

  test('yalnız GET/HEAD; sağlık ucu', async () => {
    const r = await fetch(`${base}/games/refleks/v1/`, { method: 'POST', body: 'x' });
    assert.equal(r.status, 405);
    assert.equal(r.headers.get('allow'), 'GET, HEAD');
    await r.arrayBuffer();
    const h = await fetch(`${base}/games/refleks/v1/`, { method: 'HEAD' });
    assert.equal(h.status, 200);
    const z = await fetch(`${base}/healthz`);
    assert.equal(await z.text(), 'ok');
  });
});
