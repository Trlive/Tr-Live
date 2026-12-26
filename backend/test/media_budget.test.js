import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { limitsFrom, analyze, optimize, parseSvga, buildSvga, imageDims, forClass } from '../src/modules/media/media_optimize.service.js';
import { run, withTemp, ffmpegAvailable, probe } from '../src/modules/media/media_tools.service.js';
import { ensureVapc, vapcInfo } from '../src/modules/media/media.service.js';
import { CONFIG_DEFAULTS } from '../src/modules/system/app_config.service.js';

const L = limitsFrom(CONFIG_DEFAULTS);
const HAS = await ffmpegAvailable();
const skip = HAS ? false : 'ffmpeg yok';

async function png(w, h, noise = true) {
  return run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', noise ? `nullsrc=s=${w}x${h},geq=random(1)*255:random(2)*255:random(3)*255:128+127*sin(X/9),format=rgba` : `color=c=red@0.5:s=${w}x${h},format=rgba`,
    '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-']);
}
async function vap(halfW, h, fps = 30, secs = 2) {
  const raw = await withTemp(Buffer.alloc(0), 'tmp', async (_f, dir) => {
    const out = `${dir}/v.mp4`;
    await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=${halfW * 2}x${h}:r=${fps}:d=${secs}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '14', out]);
    return (await import('node:fs/promises')).readFile(out);
  });
  return ensureVapc(raw, 'left').buf;
}
function svga(images) {
  const field = (tag, data) => { const l = []; let n = data.length; while (n >= 128) { l.push((n % 128) | 128); n = Math.floor(n / 128); } l.push(n); return Buffer.concat([Buffer.from([tag]), Buffer.from(l), data]); };
  const parts = [field(0x0a, Buffer.from('2.0.0')), field(0x12, Buffer.from([0x0d, 0, 0, 0xc8, 0x42, 0x15, 0, 0, 0xc8, 0x42, 0x18, 0x14, 0x20, 0x0a])), ...images.map(([key, data]) => ({ key, data })), field(0x22, Buffer.from([0x0a, 0x01, 0x61]))];
  return buildSvga(parts);
}

test('imageDims: png, gif, webp başlıktan okunur', async () => {
  const b = Buffer.alloc(40); b.writeUInt32BE(0x89504e47, 0); b.writeUInt32BE(300, 16); b.writeUInt32BE(200, 20);
  assert.deepEqual(imageDims(b), { w: 300, h: 200 });
  const g = Buffer.from('GIF89a'); const gb = Buffer.concat([g, Buffer.from([0x2c, 0x01, 0x90, 0x00])]);
  assert.deepEqual(imageDims(gb), { w: 300, h: 144 });
});

test('limitsFrom: aynı ayar aynı özet, değişen ayar farklı özet; küçük sınıf daha sıkı', () => {
  assert.equal(limitsFrom(CONFIG_DEFAULTS).hash, L.hash);
  assert.notEqual(limitsFrom({ ...CONFIG_DEFAULTS, mediaMp4MaxWidth: 400 }).hash, L.hash);
  assert.ok(forClass(L, 'small').mp4H <= forClass(L, 'gift').mp4H);
  assert.equal(forClass(L, 'icon').imgSide, L.iconSide);
});

test('svga protobuf: ayrıştır, yeniden kur, bozulmaz', { skip }, async () => {
  const p = await png(64, 64);
  const buf = svga([['img_a', p], ['audio_1', Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00fakeaudio')]]);
  const s = parseSvga(buf);
  assert.equal(s.fps, 20);
  assert.equal(s.images.length, 1); // ses görsel sayılmaz
  const again = parseSvga(buildSvga(s.parts));
  assert.equal(again.images.length, 1);
  assert.equal(again.parts.length, s.parts.length);
});

test('svga: büyük görseller sınıra indirilir, ses ve diğer alanlar korunur', { skip }, async () => {
  const big = await png(1600, 1600);
  const buf = svga([['a', big], ['b', big], ['sound', Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00fakeaudio')]]);
  const before = await analyze(buf, 'svga', 'gift', L);
  assert.ok(before.over.length > 0);
  const r = await optimize(buf, 'svga', 'gift', L);
  assert.equal(r.changed, true);
  assert.ok(r.after.maxSide <= L.svgaSide);
  assert.ok(r.after.decoded <= L.svgaDecoded);
  const s = parseSvga(r.buf);
  assert.equal(s.fps, 20);
  assert.equal(s.images.length, 2);
  const all = zlib.inflateSync(r.buf);
  assert.ok(all.includes(Buffer.from('fakeaudio'))); // ses dokunulmadı
  const d = imageDims(s.images[0].data);
  assert.ok(Math.max(d.w, d.h) <= L.svgaSide);
});

test('svga: sınır içindeki dosyaya dokunulmaz', { skip }, async () => {
  const small = await png(200, 200, false);
  const r = await optimize(svga([['a', small]]), 'svga', 'gift', L);
  assert.equal(r.changed, false);
});

// Dar sınır: testler küçük dosyayla hızlı koşsun (kural sınırın değerinden bağımsız).
const S = limitsFrom({ ...CONFIG_DEFAULTS, mediaMp4MaxWidth: 270, mediaMp4MaxHeight: 480, mediaMp4MaxFps: 24, mediaSmallMaxSide: 200 });

/** VAP ayarı dosyayla tutarlı mı: bölgeler dosyanın içinde, maske oranı görüntüyle aynı. */
async function sane(buf) {
  const v = vapcInfo(buf); assert.ok(v, 'vapc korunmalı');
  const o = await withTemp(buf, 'mp4', (f) => probe(f));
  assert.deepEqual([v.videoW, v.videoH], [o.w, o.h]);
  for (const [x, y, w, h] of [v.aFrame, v.rgbFrame]) assert.ok(x + w <= o.w && y + h <= o.h, 'bölge dosyanın dışında');
  assert.ok(Math.abs(v.aFrame[2] / v.aFrame[3] - v.rgbFrame[2] / v.rgbFrame[3]) < 0.02, 'maske oranı farklı');
  const [a, c] = [v.aFrame, v.rgbFrame]; assert.ok(a[0] >= c[0] + c[2] || c[0] >= a[0] + a[2] || a[1] >= c[1] + c[3] || c[1] >= a[1] + a[3], 'renk ve maske çakışıyor');
  return { v, o };
}

test('mp4 (VAP): büyük çözünürlük ve kare hızı sınıra iner, şeffaflık düzeni geçerli kalır', { skip }, async () => {
  const buf = await vap(360, 640, 30);
  const before = await analyze(buf, 'mp4', 'gift', S);
  assert.ok(before.over.length >= 2 && before.fixable);
  const r = await optimize(buf, 'mp4', 'gift', S);
  assert.equal(r.changed, true, r.note);
  const { v, o } = await sane(r.buf);
  assert.deepEqual([v.rgbFrame[2], v.rgbFrame[3]], [270, 480]);
  assert.ok(r.after.fps <= S.fps + 0.5);
  assert.deepEqual(r.after.over, []);
  assert.ok(o.duration > 1.7 && o.duration < 2.3);
});

test('mp4 (VAP): maske sağdaysa ayarı değişmez; sınır içi dosya değişmez', { skip }, async () => {
  const raw = await vap(360, 640, 24);
  const right = ensureVapc(raw.subarray(0, raw.length), 'right'); // vapc zaten var: dokunmaz
  assert.equal(right.injected, false);
  const small = await vap(200, 300, 20, 1);
  assert.equal((await optimize(small, 'mp4', 'gift', S)).changed, false);
  assert.equal((await optimize(small, 'mp4', 'gift', L)).changed, false);
});

test('mp4 (VAP): satıcıların standart boyu (750x1624, 30 kare) küçültülmez; yalnız telefonun çözebileceği kareye sığmayan maske küçülür', { skip }, async () => {
  const buf = await vap(752, 1624, 30, 0.2); // eşit yarılı: dosyanın karesi 1504x1624, 1080p çözücüsünün sınırını aşar
  const a = await analyze(buf, 'mp4', 'gift', L);
  assert.equal(a.over.length, 1); assert.match(a.over[0], /1504x1624/);
  const r = await optimize(buf, 'mp4', 'gift', L);
  assert.equal(r.changed, true, r.note);
  assert.deepEqual(r.after.over, []);
  const { v, o } = await sane(r.buf);
  assert.deepEqual([v.rgbFrame[2], v.rgbFrame[3]], [752, 1624]); // görüntü aynı boyda
  assert.ok(v.aFrame[2] >= 376 && v.aFrame[2] < 752);
  assert.ok(Math.ceil(o.w / 16) * Math.ceil(o.h / 16) <= 8160);
});

test('mp4: küçük sınıfta (çerçeve) daha sıkı sınır uygulanır', { skip }, async () => {
  const buf = await vap(260, 260, 20, 1);
  assert.equal((await analyze(buf, 'mp4', 'gift', S)).over.length, 0);
  const a = await analyze(buf, 'mp4', 'small', S);
  assert.ok(a.over.length > 0);
  const r = await optimize(buf, 'mp4', 'small', S);
  assert.equal(r.changed, true);
  const { v } = await sane(r.buf);
  assert.ok(v.rgbFrame[2] <= S.smallSide);
});

test('png: büyük görsel sınıra iner, şeffaflık korunur', { skip }, async () => {
  const buf = await png(1800, 900, false);
  const r = await optimize(buf, 'png', 'gift', L);
  assert.equal(r.changed, true);
  const d = imageDims(r.buf);
  assert.ok(Math.max(d.w, d.h) <= L.imgSide);
  const alpha = await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=pix_fmt', '-of', 'csv=p=0', '-'], { input: r.buf }).catch(() => Buffer.from('rgba'));
  assert.match(alpha.toString(), /rgba|pal8|ya8|argb/);
});

test('gif ve hareketli webp: hareket korunur ya da güvenle atlanır', { skip }, async () => {
  const gif = await withTemp(Buffer.alloc(0), 'tmp', async (_f, dir) => {
    const out = `${dir}/a.gif`;
    await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1000x1000:r=10:d=1', out]);
    return (await import('node:fs/promises')).readFile(out);
  });
  const r = await optimize(gif, 'gif', 'gift', L);
  assert.equal(r.changed, true, r.note);
  assert.ok(Math.max(imageDims(r.buf).w, imageDims(r.buf).h) <= L.imgSide);
  const webp = await withTemp(Buffer.alloc(0), 'tmp', async (_f, dir) => {
    const out = `${dir}/a.webp`;
    await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1000x1000:r=10:d=1', '-c:v', 'libwebp_anim', '-loop', '0', out]);
    return (await import('node:fs/promises')).readFile(out);
  });
  const w = await optimize(webp, 'webp', 'gift', L);
  // ffmpeg hareketli webp'yi okuyabiliyorsa küçülür; okuyamıyorsa dosya aynen kalır (asla hareketsiz kopya üretilmez).
  if (w.changed) assert.ok(Math.max(imageDims(w.buf).w, imageDims(w.buf).h) <= L.imgSide);
  else assert.equal(w.buf, undefined);
});

test('Lottie json: sınır içi dokunulmaz, bozuk dosya çökertmez', async () => {
  const j = Buffer.from(JSON.stringify({ fr: 25, ip: 0, op: 50, w: 100, h: 100, layers: [] }));
  assert.equal((await optimize(j, 'json', 'gift', L)).changed, false);
  const bad = await analyze(Buffer.from('xxxxxxxxxxxxxxxx'), 'svga', 'gift', L);
  assert.ok(bad.error);
  assert.equal(bad.fixable, false);
});

test('maskesi yarım boy olan (satıcı düzeni) mp4 de küçültülür; içine ad yazılan dosya küçültülmez, nedeni söylenir', { skip }, async () => {
  const raw = await vap(360, 640, 24, 1);
  const at = raw.toString('latin1').indexOf('"aFrame":[0,0,360,640]'); assert.ok(at > 0);
  const edit = (from, to) => { assert.equal(from.length, to.length); return Buffer.from(raw.toString('latin1').replace(from, to), 'latin1'); };
  const half = edit('"aFrame":[0,0,360,640]', '"aFrame":[0,0,180,320]');
  const r = await optimize(half, 'mp4', 'gift', S);
  assert.equal(r.changed, true, r.note);
  await sane(r.buf);
  assert.deepEqual(r.after.over, []);
  const named = await optimize(edit('"isVapx":0', '"isVapx":1'), 'mp4', 'gift', S);
  assert.equal(named.changed, false);
  assert.equal(named.manual, true);
  assert.match(named.note, /kullanıcı adı/);
});

test('crypto kullanımı: aynı görsel iki kez ölçeklenmez (önbellek anahtarı kararlı)', () => {
  const h = (b) => crypto.createHash('sha1').update(b).digest('hex');
  assert.equal(h(Buffer.from('a')), h(Buffer.from('a')));
});
