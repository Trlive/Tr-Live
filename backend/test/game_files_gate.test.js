// Oyun dosyalarının giriş şartı (v2.195.0): sayfa, görsel, ses ve betikler yalnız uygulamadan açılan oyuna verilir.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';

process.env.JWT_SECRET ||= 'oyun-dosyasi-birim-testi-anahtari-1234567890';
const gate = await import('../src/modules/games/game_files_gate.js');
const { pluginClientRouter, _live } = await import('../src/modules/games/plugins.service.js');
const { getConfig, clearConfigCache } = await import('../src/modules/system/app_config.service.js');
const { resetGameBaseForTest } = await import('../src/shared/game_origin.js');

const UUID = '11111111-2222-4333-8444-555555555555';
let srv; let base;
const file = (s) => Buffer.from(s);
const game = () => ({ manifest: {}, enabled: true, error: null, client: new Map([['index.html', file('<html>oyun</html>')], ['js/oyun.js', file('let a=1')], ['img/a.png', file('PNG')]]) });

before(async () => {
  const app = express();
  app.use('/g', pluginClientRouter);
  srv = http.createServer(app);
  await new Promise((ok) => { srv.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${srv.address().port}`;
  _live.set('deneme', game());
  _live.set('digeri', game());
});
after(() => { _live.clear(); srv.close(); clearConfigCache(); });
beforeEach(async () => { clearConfigCache(); (await getConfig()).protectAssets = true; });

const get = (path, headers = {}) => fetch(base + path, { headers, redirect: 'manual' });
const cookieOf = (r) => (r.headers.get('set-cookie') ?? '').split(';')[0];
const passUrl = (path, now) => gate.withGamePass(base + path, base, now);

test('adresi bilen ama uygulamadan açmayan kişi hiçbir oyun dosyasını alamaz', async () => {
  for (const p of ['/g/deneme/', '/g/deneme/index.html', '/g/deneme/js/oyun.js', '/g/deneme/img/a.png', '/g/deneme/yok.png']) {
    const r = await get(p);
    assert.equal(r.status, 403, p);
    assert.equal(r.headers.get('cache-control'), 'no-store', p);
    assert.ok(!(await r.text()).includes('oyun.js'), p);
  }
  // Sayfa isteği boş ekran değil, kısa açıklama verir; dili adresten gelir.
  assert.match(await (await get('/g/deneme/')).text(), /TR Live uygulamasından açılır/);
  assert.match(await (await get('/g/deneme/?lang=en')).text(), /opens from the TR Live app/);
  assert.match(await (await get('/g/deneme/?lang=ar')).text(), /dir="rtl"/);
  // Olmayan paket kapıya gelmeden 404 (eski davranış).
  assert.equal((await get('/g/olmayan/')).status, 404);
});

test('uygulamadan açılınca sayfa ve dosyaları gelir; yenileme de çerezle çalışır', async () => {
  const r = await fetch(passUrl('/g/deneme/?uid=1&name=Ay%C5%9Fe%20N'), { redirect: 'manual' });
  assert.equal(r.status, 200);
  assert.equal(await r.text(), '<html>oyun</html>');
  const set = r.headers.get('set-cookie');
  assert.match(set, /^trl_game=/);
  assert.match(set, /Path=\/g\/deneme\//);
  assert.match(set, /HttpOnly/);
  assert.match(set, /SameSite=Lax/i);
  assert.match(r.headers.get('cache-control'), /private/);
  const cookie = cookieOf(r);
  for (const p of ['/g/deneme/js/oyun.js', '/g/deneme/img/a.png', '/g/deneme/']) assert.equal((await get(p, { cookie })).status, 200, p);
  assert.equal((await get('/g/deneme/yok.png', { cookie })).status, 404);
  // 304 yalnız geçişi olana. (fetch, If-None-Match verilince kendiliğinden "no-cache" ekler; ham istek kullanılır.)
  const etag = (await get('/g/deneme/js/oyun.js', { cookie })).headers.get('etag');
  const raw = (headers) => new Promise((ok, no) => { http.get(`${base}/g/deneme/js/oyun.js`, { headers }, (x) => { x.resume(); ok(x.statusCode); }).on('error', no); });
  assert.equal(await raw({ cookie, 'if-none-match': etag }), 304);
  assert.equal(await raw({ 'if-none-match': etag }), 403);
  // Sondaki eğik çizgisi eksik adres yönlenir ve geçiş korunur.
  const red = await fetch(passUrl('/g/deneme?uid=1'), { redirect: 'manual' });
  assert.equal(red.status, 301);
  assert.match(red.headers.get('location'), /^\/g\/deneme\/\?uid=1&gp=/);
});

test('bir oyunun geçişi ya da çerezi başka oyunda geçmez; süresi dolan ve oynanmış olan reddedilir', async () => {
  const ok = await fetch(passUrl('/g/deneme/'));
  const cookie = cookieOf(ok);
  assert.equal((await get('/g/digeri/', { cookie })).status, 403, 'başka oyunun çerezi');
  const pass = new URL(passUrl('/g/deneme/')).searchParams.get('gp');
  assert.equal((await get(`/g/digeri/?gp=${pass}`)).status, 403, 'başka oyunun geçişi');
  assert.equal((await get('/g/deneme/', { cookie: `trl_game=${pass}` })).status, 403, 'geçiş çerez yerine kullanılamaz');
  const old = new URL(passUrl('/g/deneme/', Date.now() - (gate.PASS_TTL_S + 5) * 1000)).searchParams.get('gp');
  assert.equal((await get(`/g/deneme/?gp=${old}`)).status, 403, '10 dakikadan eski adres');
  const [exp, sig] = pass.split('.');
  for (const bad of [`${Number(exp) + 9999}.${sig}`, `${exp}.${sig.slice(0, -2)}AA`, `${exp}.`, '', 'x', `${exp}.${'A'.repeat(43)}`]) {
    assert.equal((await get(`/g/deneme/?gp=${encodeURIComponent(bad)}`)).status, 403, bad);
  }
  assert.equal((await get(`/g/deneme/?gp=${pass}&gp=${pass}`)).status, 403, 'yinelenen değer');
});

test('çerez yarı ömrünü geçince yeni açılışta tazelenir; geçişsiz istekte kalan süresi kadar geçer', async () => {
  const now = Date.now();
  const taze = gate.issue('cookie', 'g/deneme', gate.COOKIE_TTL_S, now);
  const eski = gate.issue('cookie', 'g/deneme', 60, now);
  const p = passUrl('/g/deneme/').slice(base.length);
  assert.equal((await get(p, { cookie: `trl_game=${taze}` })).headers.get('set-cookie'), null, 'taze çerez yeniden yazılmaz');
  assert.match((await get(p, { cookie: `trl_game=${eski}` })).headers.get('set-cookie'), /^trl_game=/);
  assert.equal((await get('/g/deneme/js/oyun.js', { cookie: `trl_game=${eski}` })).status, 200);
});

test('varlık koruması kapatılırsa eski davranış (tek kaçış anahtarı)', async () => {
  (await getConfig()).protectAssets = false;
  assert.equal((await get('/g/deneme/js/oyun.js')).status, 200);
});

test('withGamePass yalnız bizim oyun adreslerimize dokunur, adresin kalanını bire bir korur', () => {
  const add = (u) => gate.withGamePass(u, 'https://api.x');
  for (const same of ['https://api.x/room-activities?x=1', 'https://baska.site/g/deneme/?a=1', 'https://api.x/gx/', 'https://api.x/games/_sdk.js', 'bozuk', '']) assert.equal(add(same), same);
  const q = 'https://api.x/g/deneme/?name=Ay%C5%9Fe%20N&t=a%2Bb';
  assert.ok(add(q).startsWith(`${q}&gp=`));
  assert.ok(add('https://api.x/g/deneme/').startsWith('https://api.x/g/deneme/?gp='));
  assert.match(add(`https://api.x/games/${UUID}/v3/index.html#c=kod`), /\/index\.html\?gp=[^#]+#c=kod$/);
  process.env.GAME_BASE_URL = 'https://oyun.x'; resetGameBaseForTest();
  try { assert.match(add('https://oyun.x/g/deneme/'), /\?gp=/); } finally { delete process.env.GAME_BASE_URL; resetGameBaseForTest(); }
  assert.equal(gate.scopeOf('/games/_sdk.js'), null);
  assert.equal(gate.scopeOf(`/games/${UUID.toUpperCase()}/v1/`), `games/${UUID}`);
});
