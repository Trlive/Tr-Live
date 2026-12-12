// Süreç içi okuma önbelleği (src/infrastructure/cache/read_cache.js) ve oda listesi önbelleğinin güvenlik sınırları.
// Veritabanı gerekmez: load() sahte bir okuma, saat sahte saattir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createReadCache, readCacheStats } from '../src/infrastructure/cache/read_cache.js';

let seq = 0;
const make = (o = {}) => {
  const clock = { t: 1_000_000 };
  const cache = createReadCache({ name: `t${++seq}`, ttlMs: 3000, jitter: 0, now: () => clock.t, ...o });
  return { cache, clock };
};
const deferred = () => { let resolve; let reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

test('ıska → okuma; isabet → okuma yok; süre dolunca yeniden okunur', async () => {
  const { cache, clock } = make();
  let calls = 0;
  const load = async () => { calls += 1; return { n: calls }; };
  assert.deepEqual(await cache.get('k', load), { n: 1 });
  assert.deepEqual(await cache.get('k', load), { n: 1 }, 'TTL içinde önbellekten');
  assert.equal(calls, 1);
  clock.t += 2999;
  await cache.get('k', load);
  assert.equal(calls, 1, 'süre dolmadan okunmaz');
  clock.t += 2;
  assert.deepEqual(await cache.get('k', load), { n: 2 }, 'süre dolunca veritabanından');
  const s = cache.stats();
  assert.equal(s.hits, 2);
  assert.equal(s.misses, 2);
});

test('anahtarlar ayrıdır (farklı süzgeç başka sonuç)', async () => {
  const { cache } = make();
  assert.equal(await cache.get('a', async () => 'A'), 'A');
  assert.equal(await cache.get('b', async () => 'B'), 'B');
  assert.equal(await cache.get('a', async () => 'X'), 'A');
});

test('TTL sapması: süreler ±%15 içinde dağılır, hepsi aynı anda düşmez', async () => {
  const clock = { t: 0 };
  let r = 0;
  const randoms = [0, 1, 0.5];
  const cache = createReadCache({ name: `t${++seq}`, ttlMs: 1000, jitter: 0.15, now: () => clock.t, random: () => randoms[r++ % 3] });
  for (const k of ['x', 'y', 'z']) await cache.get(k, async () => k);
  let reads = 0;
  const load = async () => { reads += 1; return 'yeni'; };
  clock.t = 851; // en kısa: 1000 * 0.85 = 850
  await cache.get('x', load); await cache.get('y', load); await cache.get('z', load);
  assert.equal(reads, 1, 'yalnız en kısa süreli anahtar düştü');
  clock.t = 1001;
  await cache.get('z', load);
  assert.equal(reads, 2, 'ortadaki (sapmasız) 1000 ms');
  clock.t = 1149;
  await cache.get('y', load);
  assert.equal(reads, 2, 'en uzun 1150 ms dolmadı');
});

test('stampede: süre dolunca 200 eşzamanlı istek TEK okuma bekler', async () => {
  const { cache } = make();
  const d = deferred();
  let calls = 0;
  const load = () => { calls += 1; return d.promise; };
  const all = Promise.all(Array.from({ length: 200 }, () => cache.get('liste', load)));
  await Promise.resolve();
  d.resolve(['oda']);
  const out = await all;
  assert.equal(calls, 1);
  assert.ok(out.every((x) => x[0] === 'oda'));
  assert.equal(cache.stats().coalesced, 199);
});

test('geçersiz kılma: sonraki istek yeni veriyi okur', async () => {
  const { cache } = make();
  let v = 'eski';
  const load = async () => v;
  assert.equal(await cache.get('k', load), 'eski');
  v = 'yeni';
  cache.invalidate();
  assert.equal(await cache.get('k', load), 'yeni');
});

test('yarış: temizlikten ÖNCE başlamış eski okuma, bitince önbelleğe eski veriyi yazamaz', async () => {
  const { cache } = make();
  const slow = deferred();
  const first = cache.get('k', () => slow.promise); // A: eski veriyi okumaya başladı
  cache.invalidate(); // B: veritabanı güncellendi + temizlik
  // Temizlikten sonra gelen istek eski uçuşa katılmaz, yeni okuma başlatır.
  const second = cache.get('k', async () => 'yeni');
  slow.resolve('eski');
  assert.equal(await first, 'eski', 'eski isteği bekleyen kendi sonucunu alır');
  assert.equal(await second, 'yeni');
  let calls = 0;
  assert.equal(await cache.get('k', async () => { calls += 1; return 'baska'; }), 'yeni', 'önbellekte eski değil yeni veri var');
  assert.equal(calls, 0);
  assert.equal(cache.stats().staleDiscarded, 1);
});

test('yarış: yeni okuma önce, eski okuma sonra bitse de önbellek yeni kalır', async () => {
  const { cache } = make();
  const slow = deferred();
  const first = cache.get('k', () => slow.promise);
  cache.invalidate();
  assert.equal(await cache.get('k', async () => 'yeni'), 'yeni');
  slow.resolve('eski');
  await first;
  assert.equal(await cache.get('k', async () => 'X'), 'yeni');
});

test('okuma hatası önbelleğe yazılmaz, bekleyen herkese döner, sonraki istek yeniden dener', async () => {
  const { cache } = make();
  const d = deferred();
  const a = cache.get('k', () => d.promise);
  const b = cache.get('k', () => d.promise);
  d.reject(new Error('db kapalı'));
  await assert.rejects(a, /db kapalı/);
  await assert.rejects(b, /db kapalı/);
  assert.equal(cache.size(), 0);
  assert.equal(await cache.get('k', async () => 'tamam'), 'tamam', 'hata sonrası takılı uçuş kalmaz');
  assert.equal(cache.stats().errors, 1);
});

test('senkron fırlatan okuma da reddedilen söz olur (sunucu çökmez)', async () => {
  const { cache } = make();
  await assert.rejects(cache.get('k', () => { throw new Error('senkron'); }), /senkron/);
  assert.equal(await cache.get('k', async () => 1), 1);
});

test('boyut tavanı: en eski anahtar atılır, bellek sınırsız büyümez', async () => {
  const { cache } = make({ max: 3 });
  for (const k of ['a', 'b', 'c', 'd']) await cache.get(k, async () => k);
  assert.equal(cache.size(), 3);
  let calls = 0;
  await cache.get('a', async () => { calls += 1; return 'a2'; });
  assert.equal(calls, 1, 'a atılmıştı');
  assert.equal(cache.stats().evictions, 2);
});

test('iki uygulama süreci: ayrı kopyalar; tutarsızlık en çok TTL kadar sürer', async () => {
  const clock = { t: 0 };
  const mk = () => createReadCache({ name: `t${++seq}`, ttlMs: 3000, jitter: 0.15, now: () => clock.t, random: () => 1 });
  const s1 = mk(); const s2 = mk();
  let db = 'v1';
  const load = async () => db;
  assert.equal(await s1.get('k', load), 'v1');
  assert.equal(await s2.get('k', load), 'v1');
  db = 'v2';
  s1.invalidate(); // değişiklik s1'de yapıldı; s2 bunu bilmiyor
  assert.equal(await s1.get('k', load), 'v2');
  assert.equal(await s2.get('k', load), 'v1', 's2 eski kopyayı TTL dolana dek sunabilir');
  clock.t = 3450; // en uzun süre: 3000 * 1.15
  assert.equal(await s2.get('k', load), 'v2', 'TTL + sapma sonunda iki süreç aynı veriyi sunar');
});

test('yönetim istatistiği: isabet oranı ve ortalama okuma süresi', async () => {
  const { cache } = make();
  await cache.get('k', async () => 1);
  await cache.get('k', async () => 1);
  const s = readCacheStats().find((x) => x.name === cache.name);
  assert.equal(s.hitRate, 0.5);
  assert.equal(typeof s.avgLoadMs, 'number');
});

test('oda listesi önbelleği: yalnız herkese açık liste; gizli oda görüntüleyicisi, arama ve arkadaş/yakın süzgeci önbelleksiz', () => {
  const src = readFileSync(new URL('../src/modules/rooms/rooms.routes.js', import.meta.url), 'utf8');
  const route = src.slice(src.indexOf("router.get('/', optionalAuth"), src.indexOf('async function seesHiddenRoom'));
  assert.match(route, /const shared = !q && region !== 'friends' && region !== 'near' && !\(req\.user && \(await seesHiddenRoom\(req\.user\.id\)\)\);/);
  // Önbelleğe giden okuma kullanıcı kimliği ($3), arama ($4) ve kimlik araması ($7) olmadan yapılır: sonuç kullanıcıya bağlı değil.
  assert.match(route, /loadRoomList\(\[type, tag, null, null, region, fresh, null, country\]\)/);
  // Anahtar yalnız süzgeçlerden oluşur; kişiye özel biçimlendirme (gizli sahip) her istekte görüntüleyiciye göre yapılır.
  assert.match(route, /roomListKey\(\{ type, tag, region, fresh, country \}\)/);
  assert.match(route, /owner: roomUser\(x, req\.user\?\.id \?\? null\)/);
  // Liste sorgusunda $3 yalnız gizli oda ve arkadaş/yakın koşullarında geçer (başka kişiye özel koşul yok).
  const sql = src.slice(src.indexOf('async function loadRoomList'), src.indexOf('ORDER BY member_count DESC'));
  const uses = sql.split('\n').filter((l) => l.includes('$3'));
  assert.equal(uses.length, 3, uses.join('\n'));
  assert.ok(uses[0].includes('r.is_hidden = FALSE OR r.owner_id = $3'));
  assert.ok(uses[1].includes("$5 = 'friends'"));
  assert.ok(uses[2].includes("$5 = 'near'"));
});

test('oda listesi önbelleği: açma, ayar değişikliği, kapak ve kapatma işlemden SONRA önbelleği boşaltır', () => {
  const rd = (f) => readFileSync(new URL(`../src/modules/rooms/${f}`, import.meta.url), 'utf8');
  const shared = rd('rooms.shared.js');
  const open = shared.slice(shared.indexOf('export async function openFromProfile'));
  assert.match(open, /\}\);\n {2}if \(out\.created\) invalidateRoomList\(\);/, 'oda açma işlemi kaydedildikten sonra');
  const svc = rd('rooms.service.js');
  const close = svc.slice(svc.indexOf('export async function closeRoom'), svc.indexOf('export async function leaveRoom'));
  assert.ok(close.indexOf('invalidateRoomList()') > close.indexOf('const closed = await tx('), 'kapatma işleminden sonra');
  assert.match(close, /if \(closed\) \{\n\s+invalidateRoomList\(\);/);
  const routes = rd('rooms.routes.js');
  assert.match(routes, /RETURNING \*`, values\)\)\.rows\[0\];\n {2}\}\);\n {2}invalidateRoomList\(\);/, 'ayar güncellemesinden sonra');
  assert.match(routes, /UPDATE rooms SET cover_url = \$2 WHERE id = \$1`, \[roomId, url\]\);\n {2}invalidateRoomList\(\);/);
});

test('finans ve yetki: okuma önbelleğini yalnız oda listesi ve yönetim istatistiği kullanır', () => {
  // Bakiye, cüzdan, hediye, maaş, ajans, bayi, ödeme, oyun, yetki ve oturum kodu bu önbelleği içe aktarmaz.
  const root = new URL('../src/', import.meta.url);
  const users = readdirSync(root, { recursive: true })
    .filter((f) => f.endsWith('.js') && !f.includes('/tests/'))
    .filter((f) => /read_cache\.js'|room_list_cache\.js'/.test(readFileSync(new URL(f, root), 'utf8')))
    .sort();
  assert.deepEqual(users, [
    'modules/admin/admin_observability.routes.js',
    'modules/rooms/room_list_cache.js',
    'modules/rooms/rooms.routes.js',
    'modules/rooms/rooms.service.js',
    'modules/rooms/rooms.shared.js',
  ]);
});
