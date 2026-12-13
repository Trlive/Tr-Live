// Zip okuyucusunun güvenlik sınırları (readZip): zip bombası, bildirilen boyut yalanı, sembolik bağlantı, ZIP64, şifreli
// ve aynı adın iki kez geçmesi. Oyun zip'i (extractGame) ve oyun paketi (readPackage) bu okuyucuyu kendi sınırlarıyla kullanır.
import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { readZip } from '../src/modules/assets/asset_packs.service.js';
import { extractGame } from '../src/modules/games/activity_games.service.js';
import { readPackage } from '../src/modules/games/plugins.service.js';

const crc32 = (buf) => { let c, crc = ~0; for (const b of buf) { c = (crc ^ b) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; crc = (crc >>> 8) ^ c; } return ~crc >>> 0; };

/** entries: [{ name, data, store?, usize?, csize?, mode?, flags?, unix? }] */
function zip(entries) {
  const parts = []; const central = []; let offset = 0;
  for (const e of entries) {
    const nameB = Buffer.from(e.name);
    const raw = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data ?? '');
    const comp = e.store ? raw : zlib.deflateRawSync(raw);
    const method = e.store ? 0 : 8;
    const csize = e.csize ?? comp.length;
    const usize = e.usize ?? raw.length;
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(e.flags ?? 0, 6); h.writeUInt16LE(method, 8);
    h.writeUInt32LE(crc32(raw), 14); h.writeUInt32LE(csize, 18); h.writeUInt32LE(usize, 22); h.writeUInt16LE(nameB.length, 26);
    parts.push(h, nameB, comp);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(e.unix ? (3 << 8) | 20 : 20, 4); c.writeUInt16LE(20, 6);
    c.writeUInt16LE(e.flags ?? 0, 8); c.writeUInt16LE(method, 10);
    c.writeUInt32LE(crc32(raw), 16); c.writeUInt32LE(csize, 20); c.writeUInt32LE(usize, 24); c.writeUInt16LE(nameB.length, 28);
    c.writeUInt32LE(((e.mode ?? 0o100644) << 16) >>> 0, 38); c.writeUInt32LE(offset, 42);
    central.push(c, nameB);
    offset += 30 + nameB.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}
const readAll = (buf, opts) => readZip(buf, opts).map(([n, get]) => [n, get()]);

test('normal zip açılır (deflate ve sıkıştırmasız)', () => {
  const r = readAll(zip([{ name: 'a.txt', data: 'merhaba' }, { name: 'b.txt', data: 'dünya', store: true }]));
  assert.deepEqual(r.map(([n, d]) => [n, d.toString()]), [['a.txt', 'merhaba'], ['b.txt', 'dünya']]);
});

test('zip bombası: bildirilen boyuttan büyük açılan kayıt yarıda kesilir (bellek şişmez)', () => {
  const big = Buffer.alloc(8 * 1024 * 1024, 0x41); // 8 MB → birkaç KB'a sıkışır
  const z = zip([{ name: 'bomb.js', data: big, usize: 1024 }]); // "1 KB" diye yalan söylüyor
  assert.ok(z.length < 64 * 1024);
  assert.throws(() => readAll(z), /bildirilen boyuttan büyük|tutarsız/);
});

test('kayıt başına ve toplam açılma sınırı açmadan önce denetlenir', () => {
  const mb = Buffer.alloc(1024 * 1024, 0x42);
  assert.throws(() => readAll(zip([{ name: 'x.bin', data: mb }]), { maxEntryBytes: 512 * 1024 }), /çok büyük/);
  assert.throws(() => readAll(zip([{ name: 'a', data: mb }, { name: 'b', data: mb }]), { maxTotalBytes: 1.5 * 1024 * 1024 }), /en fazla/);
  assert.throws(() => readZip(zip([{ name: 'a', data: '1' }, { name: 'b', data: '2' }]), { maxEntries: 1 }), /en fazla 1 kayıt/);
});

test('sıkıştırmasız kayıtta boyut tutarsızlığı reddedilir', () => {
  assert.throws(() => readAll(zip([{ name: 'a.txt', data: 'abc', store: true, usize: 10 }])), /tutarsız/);
});

test('sembolik bağlantı, şifreli kayıt, ZIP64 ve aynı ad iki kez reddedilir', () => {
  assert.throws(() => readZip(zip([{ name: 'link', data: '/etc/passwd', store: true, unix: true, mode: 0o120777 }])), /sembolik bağlantı/);
  assert.throws(() => readZip(zip([{ name: 'a.txt', data: 'x', flags: 1 }])), /Şifreli/);
  assert.throws(() => readZip(zip([{ name: 'a.txt', data: 'x', usize: 0xffffffff }])), /ZIP64/);
  assert.throws(() => readZip(zip([{ name: 'a.txt', data: 'x' }, { name: 'a.txt', data: 'y' }])), /iki kez/);
  // Unix'te yapılmış normal dosya (mod 100644) kabul edilir.
  assert.equal(readAll(zip([{ name: 'ok.txt', data: 'x', unix: true }]))[0][1].toString(), 'x');
});

test('oyun zip (extractGame): bomba ve 15 MB üstü dosya Türkçe hatayla reddedilir', () => {
  const big = Buffer.alloc(4 * 1024 * 1024, 0x41);
  assert.throws(() => extractGame(zip([{ name: 'index.html', data: '<html>' }, { name: 'a.js', data: big, usize: 100 }])), /a\.js açılamadı/);
  const huge = Buffer.alloc(16 * 1024 * 1024, 0x41);
  assert.throws(() => extractGame(zip([{ name: 'index.html', data: '<html>' }, { name: 'b.js', data: huge }])), /b\.js açılamadı: dosya çok büyük/);
  // İzinsiz türdeki büyük dosya açılmadan atlanır (eski davranış: .psd gibi kaynaklar sessizce atlanır).
  const r = extractGame(zip([{ name: 'index.html', data: '<html>' }, { name: 'kaynak.psd', data: huge }]));
  assert.deepEqual(r.files.map((f) => f.path), ['index.html']);
});

test('oyun paketi (readPackage): bomba 500 değil 400 döner', () => {
  const big = Buffer.alloc(4 * 1024 * 1024, 0x41);
  const z = zip([{ name: 'plugin.json', data: JSON.stringify({ id: 'ornek', name: 'Örnek' }) }, { name: 'client/index.html', data: big, usize: 10 }]);
  assert.throws(() => readPackage(z), (e) => e.status === 400 && /açılamadı/.test(e.message));
});
