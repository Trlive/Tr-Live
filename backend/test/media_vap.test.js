// Şeffaf video dönüştürücüsü (media_vap / media_matte): doğru cevabı bilinen yapay efektlerle uçtan uca.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { run, withTemp, ffmpegAvailable, probeFull } from '../src/modules/media/media_tools.service.js';
import { detectMedia, ensureVapc, vapcJson, writeVapc } from '../src/modules/media/media.service.js';
import { careVap, detectLayout, fitSize, halfRects, halvesSwapped, placementOf, planLayout, prepareVideo, vapIcon } from '../src/modules/media/media_vap.service.js';
import { blackLevel, composePair, fadeSpan, lumaMax, maskFollowsBrightness, plainKind, skylineMap, solidMap } from '../src/modules/media/media_matte.rules.js';
import { N, brightnessMask, decode, effect, encode, layout, screenError } from './helpers/gift_video.js';

const skip = (await ffmpegAvailable()) ? false : 'ffmpeg yok';
const LIM = { w: 750, h: 1624, fps: 30, bytes: 6 * 1024 * 1024 };

test('dosya düzeni: maske kare bütçesine sığan en büyük boyda; toplam 1080p çözücüsünü aşmaz', () => {
  for (const [w, h, fps] of [[750, 1624, 30], [750, 1334, 30], [540, 960, 30], [752, 304, 30], [500, 500, 24]]) {
    const p = planLayout(w, h, fps);
    assert.ok(p.blocks <= 8160 && p.blocks * fps <= 245760, `${w}x${h}`);
    assert.ok(p.aw >= w * 0.5 - 2 && p.aw <= w && p.ah <= h && p.ax === w + 4 && p.ax + p.aw <= p.vw && p.vw % 16 === 0 && p.vh % 16 === 0);
    assert.ok(Math.abs(p.aw / p.ah - w / h) < 0.01, 'maske oranı görüntüyle aynı');
  }
  assert.equal(planLayout(750, 1334, 30).aw, 750); // sığıyorsa tam boy
  assert.ok(planLayout(750, 1624, 30).aw > 500); // sığmıyorsa yarımdan büyük
  assert.deepEqual(fitSize(752, 1600, 750, 1624), [752, 1600]); // az aşan görüntü boşuna bulanıklaştırılmaz
  assert.deepEqual(fitSize(1500, 3248, 750, 1624), [750, 1624]);
});

test('düzen tanıma: maske solda / sağda / üstte / altta, çarpılmış ve çarpılmamış renk', () => {
  const [w, h] = [90, 120];
  for (const side of ['left', 'right', 'top', 'bottom']) {
    for (const pre of [true, false]) {
      const f = [0.1, 0.5, 0.8].map((t) => layout(effect(w, h, t), w, h, side, pre));
      const d = detectLayout({ w: f[0].W, h: f[0].H, frames: f.map((x) => x.raw) });
      assert.deepEqual(d, { side, premultiplied: pre }, `${side} ${pre ? 'çarpılmış' : 'düz'}`);
    }
  }
  // Maskesi olmayan video (siyah zeminli efekt) yan yana sanılmamalı.
  const plain = [0.1, 0.5, 0.8].map((t) => layout(effect(180, 120, t), 180, 120, null));
  assert.equal(detectLayout({ w: 180, h: 120, frames: plain.map((x) => x.raw) }), null);
  // Tamamen siyah açılış kareleri sonucu değiştirmez.
  const f = layout(effect(w, h, 0.5), w, h, 'right', true);
  assert.deepEqual(detectLayout({ w: f.W, h: f.H, frames: [Buffer.alloc(f.raw.length), f.raw, f.raw] }), { side: 'right', premultiplied: true });
});

test('ekrandaki yer: ortadaki nesne ile kenardan kenara sahne ayrılır; tek tük parıltı kutuyu büyütmez', () => {
  const [w, h] = [100, 200];
  const mask = (fn) => { const m = Buffer.alloc(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) m[y * w + x] = fn(x, y); return m; };
  const box = placementOf(Array(10).fill(mask((x, y) => (x >= 30 && x < 70 && y >= 100 && y < 160) || (x === 2 && y === 5) ? 255 : 0)), w, h);
  assert.equal(box.e, '');
  assert.ok(Math.abs(box.b[0] - 300) <= 20 && Math.abs(box.b[1] - 500) <= 20 && Math.abs(box.b[2] - 700) <= 20 && Math.abs(box.b[3] - 800) <= 20, JSON.stringify(box.b));
  const full = placementOf(Array(10).fill(mask(() => 255)), w, h);
  assert.equal(full.e, 'ltrb'); assert.equal(full.c, 100);
  // Kenara yalnız bir karede değen parıltı "taşma" sayılmaz.
  const flash = placementOf([...Array(19).fill(mask((x) => (x > 40 && x < 60 ? 255 : 0))), mask(() => 255)], w, h);
  assert.equal(flash.e.includes('l'), false);
  // Yukarıdan inen parçalar kutuyu (b) büyütür, asıl gövde (m) yerinde kalır: canlı yayında yüzün altına inen odur.
  const body = (x, y) => x >= 30 && x < 70 && y >= 120 && y < 180;
  const fall = placementOf(Array.from({ length: 20 }, (_, k) => mask((x, y) => (body(x, y) || (k < 10 && x >= 45 && x < 55 && y >= k * 12 && y < k * 12 + 10) ? 255 : 0))), w, h);
  assert.ok(fall.b[1] <= 20, JSON.stringify(fall));
  assert.ok(fall.m[1] >= 560 && fall.m[3] <= 900 && fall.m[0] >= 290 && fall.m[2] <= 710, JSON.stringify(fall));
  // Boş maske: bütün tuval.
  assert.deepEqual(placementOf([Buffer.alloc(w * h)], w, h).m, [0, 0, 1000, 1000]);
});

test('siyah zeminli video: gövde opak, koyu iç parça opak, ışıma yarı saydam, zemin saydam; siyah hale yok', () => {
  const [w, h] = [240, 240]; const k = 1; const rgb = Buffer.alloc(w * h * 3);
  // Parlak halka içinde koyu, düzgün bir plak; çevrede siyaha sönen ışıma.
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const d = Math.hypot(x - 120, y - 120); const v = d < 26 ? 52 : d < 60 ? 205 : d < 100 ? 90 * (1 - (d - 60) / 40) ** 2 : 0; const i = (y * w + x) * 3; rgb[i] = v; rgb[i + 1] = v * 0.7; rgb[i + 2] = v * 0.5; }
  const bg = blackLevel([rgb], w, h); assert.equal(bg, 0);
  assert.equal(plainKind([rgb], w, h), 'effect');
  const { m, W, H } = lumaMax(rgb, w, h, k); const s = solidMap(m, W, H, bg);
  const out = Buffer.alloc(w * h * 6);
  composePair(rgb, w, h, Float32Array.from(s.inside, (v) => v / 255), Float32Array.from(s.filled, (v) => v / 255), W, H, k, bg, out);
  const at = (x, y) => out[(y * w * 2 + x + w) * 3];
  assert.ok(at(120, 120) > 245, `koyu plak opak olmalı: ${at(120, 120)}`);
  assert.ok(at(165, 120) > 245, `gövde opak olmalı: ${at(165, 120)}`);
  assert.equal(at(5, 5), 0);
  for (let x = 183; x < 239; x++) { const c = out[(120 * w * 2 + x) * 3]; assert.ok(at(x, 120) <= c + 30, `ışımada siyah hale (x=${x}, renk ${c}, alfa ${at(x, 120)})`); }
  // İnce bir telin çevrelediği ışıltı nesne değildir: dolmaz.
  const wire = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const d = Math.hypot(x - 120, y - 120); wire.fill(d < 58 ? 52 : d < 61 ? 220 : 0, (y * w + x) * 3, (y * w + x) * 3 + 3); }
  const u = lumaMax(wire, w, h, k); assert.equal(solidMap(u.m, u.W, u.H, 0).filled[120 * w + 120], 0);
  // Kendi arka planı olan video sahnedir.
  assert.equal(plainKind([Buffer.alloc(w * h * 3, 120)], w, h), 'scene');
});

/** Manzara: üstte siyah gökyüzü, ortada pencereleri koyu bina, altta kenardan kenara zemin. side: binanın yanında kalan boşluk. */
function skyline(w, h, side = 0.02) {
  const o = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const win = y > h * 0.5 && x % 16 < 4 && y % 16 < 4; const lit = y > h * 0.6 || (y > h * 0.36 && x > w * side && x < w * (1 - side));
      const v = lit ? (win ? 6 : 96 + ((x + y) % 7) * 4) : 0; const i = (y * w + x) * 3; o[i] = v; o[i + 1] = v * 0.8; o[i + 2] = v * 0.55;
    }
  }
  return o;
}

test('siyah gökyüzlü manzara: gökyüzü saydam, bina pencereleriyle birlikte dolu', () => {
  const [w, h] = [200, 320]; const rgb = skyline(w, h);
  assert.equal(plainKind([rgb], w, h), 'skyline');
  assert.equal(plainKind([skyline(w, h, 0.2)], w, h), 'skyline'); // dar bina, ama kenardan kenara zemin
  const { m, W, H } = lumaMax(rgb, w, h, 1); const s = skylineMap(m, W, H, 0);
  assert.equal(s[20 * W + 100], 0); // gökyüzü
  assert.ok(s[(h * 0.7 | 0) * W + 100] > 0.99); // gövde
  assert.ok(s[178 * W + 98] > 0.99, `koyu pencere delik kalmamalı: ${s[178 * W + 98]}`);
});

test('siyahtan açılan ve siyaha sönen sahne: saydamlaşma aralığı', () => {
  const lv = [0, 0, 20, 60, 100, 140, 141, 140, 139, 140, 90, 45, 3, 0];
  assert.deepEqual(fadeSpan(lv), { in: [1, 5], out: [9, 12] });
  assert.deepEqual(fadeSpan([120, 121, 119, 120, 0, 0]), { in: null, out: [3, 4] }); // aniden siyaha geçen
  assert.deepEqual(fadeSpan([90, 92, 91, 93]), { in: null, out: null });
  assert.deepEqual(fadeSpan([0, 0, 0, 0, 0]), { in: null, out: null }); // bütünüyle siyah dosya
});

test('manzara ve sahne videosu: siyah kutu görünmez', { skip }, async () => {
  const [w, h] = [160, 256];
  const make = (frames) => withTemp(Buffer.concat(frames), 'rgb', async (f, dir) => { await run('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${w}x${h}`, '-r', '16', '-i', f, '-c:v', 'libx264', '-crf', '8', '-pix_fmt', 'yuv420p', `${dir}/o.mp4`]); return fs.readFile(`${dir}/o.mp4`); });
  const mean = (o, y0, y1) => { let s = 0; for (let i = y0 * w; i < y1 * w; i++) s += o.a[i]; return s / ((y1 - y0) * w); };
  const sky = await prepareVideo(await make(Array(12).fill(skyline(w, h))), 'mp4', { limits: LIM });
  assert.equal(sky.kind, 'matte');
  const a = await decode(sky.buf, 6);
  assert.ok(mean(a, 4, 80) < 3 && mean(a, 215, 250) > 250, `gökyüzü ${mean(a, 4, 80).toFixed(1)}, zemin ${mean(a, 215, 250).toFixed(1)}`);
  // Bütün kareyi dolduran sahne, sonda siyaha söner: son karelerde maske de kapanır.
  const lit = Buffer.alloc(w * h * 3); for (let i = 0; i < lit.length; i++) lit[i] = 110 + ((i * 7) % 90);
  const dim = (k) => Buffer.from(lit.map((v) => v * k));
  const scene = await prepareVideo(await make([...Array(16).fill(lit), dim(0.7), dim(0.4), dim(0.15), ...Array(3).fill(Buffer.alloc(lit.length))]), 'mp4', { limits: LIM });
  assert.equal(scene.kind, 'scene');
  assert.ok(mean(await decode(scene.buf, 8), 100, 150) > 225);
  const end = mean(await decode(scene.buf, 21), 100, 150); assert.ok(end < 4, `son karede siyah kutu: ${end.toFixed(1)}`);
});

test('ayar kutusu: yeniden yazılınca tek kalır, video açılmaya devam eder', { skip }, async () => {
  const src = await encode(96, 128, 'left');
  const a = writeVapc(src, { info: { v: 2, f: N, w: 96, h: 128, fps: 16, videoW: 192, videoH: 128, aFrame: [0, 0, 96, 128], rgbFrame: [96, 0, 96, 128] } });
  const b = writeVapc(a, { ...vapcJson(a), tr: { b: [0, 0, 1000, 1000], e: 'lr', c: 5, not: 'x'.repeat(300) } });
  assert.equal(b.toString('latin1').split('vapc').length - 1, 1);
  assert.equal(vapcJson(b).tr.e, 'lr');
  for (const x of [a, b]) await withTemp(x, 'mp4', async (f) => { assert.equal((await probeFull(f)).frames, N); await run('ffmpeg', ['-v', 'error', '-xerror', '-i', f, '-f', 'null', '-']); });
});

test('uygun şeffaf video: görüntü verisine dokunulmaz, renk etiketi ve ayar kutusu eklenir', { skip }, async () => {
  const src = await encode(160, 240, 'right', { crf: 20 });
  const r = await prepareVideo(src, 'mp4', { limits: LIM });
  assert.equal(r.kind, 'pair'); assert.equal(r.changed, false);
  const md5 = (b) => withTemp(b, 'mp4', async (f) => (await run('ffmpeg', ['-v', 'error', '-i', f, '-map', '0:v', '-f', 'md5', '-'])).toString());
  assert.equal(await md5(r.buf), await md5(src), 'pikseller birebir aynı kalmalı');
  assert.equal((await withTemp(r.buf, 'mp4', probeFull)).space, 'smpte170m', 'etiketsiz dosyaya renk standardı yazılır');
  const j = vapcJson(r.buf);
  assert.deepEqual(j.info.rgbFrame, [0, 0, 160, 240]); assert.deepEqual(j.info.aFrame, [160, 0, 160, 240]);
  assert.ok(j.tr && Array.isArray(j.tr.b));
  assert.ok(r.icon?.length > 100 && r.icon[0] === 0x89, 'ikon üretilir');
  // İkinci kez yüklenen aynı dosya da değişmez.
  assert.equal((await prepareVideo(r.buf, 'mp4', { limits: LIM })).changed, false);
});

test('ayar kutusu uygulamanın ve panelin okuduğu düzende (ortak örnek dosyası)', { skip }, async () => {
  // mobile/test/fx_place_test.dart ve web/panel/test/fx-place.test.mjs yer bilgisini aynı örneklerden okur.
  const cases = JSON.parse(await fs.readFile(new URL('../../mobile/test/fixtures/fx_place_cases.json', import.meta.url), 'utf8'));
  const written = vapcJson((await prepareVideo(await encode(160, 240, 'left'), 'mp4', { limits: LIM })).buf);
  const type = (v) => (Array.isArray(v) ? `liste(${v.length})` : typeof v);
  const same = (want, got, at) => { for (const [k, v] of Object.entries(want)) { assert.equal(type(got[k]), type(v), at + k); if (type(v) === 'object') same(v, got[k], `${at}${k}.`); } };
  const full = cases.filter((c) => c.vapc?.tr?.m);
  assert.ok(full.length > 20);
  for (const c of full) same(c.vapc, written, '');
});

test('her düzenden gelen video ekranda gerçek efektle aynı görünür (koyu ve açık zeminde)', { skip }, async () => {
  const [w, h] = [160, 240]; const truth = effect(w, h, 8 / N);
  const cases = [['left', true], ['left', false], ['right', false], ['top', true]];
  for (const [side, pre] of cases) {
    const r = await prepareVideo(await encode(w, h, side, { pre }), 'mp4', { limits: LIM });
    const o = await decode(r.buf, 8);
    for (const bg of [20, 235]) { const e = screenError(o, truth, bg); assert.ok(e < 4.5, `${side}/${pre ? 'çarpılmış' : 'düz'} zemin ${bg}: hata ${e.toFixed(2)}`); }
    // Ön-çarpım: renk hiçbir yerde maskeyi belirgin aşmaz (aşarsa ekranda parlak hale çıkar).
    let over = 0; for (let i = 0; i < o.a.length; i++) if (Math.max(o.rgb[i * 3], o.rgb[i * 3 + 1], o.rgb[i * 3 + 2]) > o.a[i] + 30) over++;
    assert.ok(over / o.a.length < 0.01, `${side}: çarpılmamış renk kalmış`);
  }
});

test('alfalı WebM ve hareketli PNG şeffaf videoya çevrilir', { skip }, async () => {
  const [w, h] = [120, 160]; const truth = effect(w, h, 8 / N);
  const rgba = Buffer.concat(Array.from({ length: N }, (_, k) => effect(w, h, k / N)));
  for (const [ext, args] of [['webm', ['-c:v', 'libvpx', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0', '-b:v', '2M']], ['apng', ['-c:v', 'apng', '-plays', '0', '-f', 'apng']]]) {
    const buf = await withTemp(rgba, 'rgba', async (f, dir) => { await run('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-r', '16', '-i', f, ...args, `${dir}/o.${ext}`]); return fs.readFile(`${dir}/o.${ext}`); });
    assert.throws(() => detectMedia(buf), /oynamaz|desteklenmiyor/); // kullanıcı yüklemesinde hâlâ kabul edilmez
    const d = detectMedia(buf, { convert: true }); assert.equal(d.ext, ext);
    const r = await prepareVideo(buf, d.ext, { limits: LIM });
    assert.equal(r.kind, 'alpha'); assert.equal(detectMedia(r.buf).kind, 'mp4');
    const e = screenError(await decode(r.buf, 8), truth, 20); assert.ok(e < 6, `${ext}: hata ${e.toFixed(2)}`);
  }
});

test('siyah zeminli düz video: gövde opak kalır, zemin tamamen saydam', { skip }, async () => {
  const [w, h] = [200, 280];
  const r = await prepareVideo(await encode(w, h, null, { tag: ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'] }), 'mp4', { limits: LIM });
  assert.equal(r.kind, 'matte');
  const o = await decode(r.buf, 8); const truth = effect(w, h, 8 / N); let body = 0; let bodyN = 0; let zero = 0; let zeroN = 0;
  for (let i = 0; i < w * h; i++) { if (truth[i * 4 + 3] === 255) { body += o.a[i]; bodyN++; } else if (truth[i * 4 + 3] === 0) { zero += o.a[i]; zeroN++; } }
  assert.ok(body / bodyN > 240, `gövde alfası ${(body / bodyN).toFixed(0)}`); assert.ok(zero / zeroN < 3, `zemin alfası ${(zero / zeroN).toFixed(1)}`);
});

test('kendi arka planı olan video: ortası opak, dış kenarı yumuşak', { skip }, async () => {
  const buf = await withTemp(Buffer.alloc(0), 'x', async (_f, dir) => { await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=240x320:r=16:d=1', '-vf', 'eq=brightness=0.2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', `${dir}/o.mp4`]); return fs.readFile(`${dir}/o.mp4`); });
  const r = await prepareVideo(buf, 'mp4', { alpha: 'none', limits: LIM });
  assert.equal(r.kind, 'scene');
  const o = await decode(r.buf, 5); assert.ok(o.a[160 * 240 + 120] > 250); assert.ok(o.a[0] < 40 && o.a[240 * 320 - 1] < 40);
});

test('sınırı aşan dosya: boy ve kare hızı iner, ses ve süre korunur, renk BT.709 etiketli', { skip }, async () => {
  const base = await encode(300, 400, 'left', { fps: 48, n: 48 });
  const buf = await withTemp(base, 'mp4', async (f, dir) => { await run('ffmpeg', ['-v', 'error', '-y', '-i', f, '-f', 'lavfi', '-i', 'sine=d=1', '-c:v', 'copy', '-c:a', 'aac', '-shortest', `${dir}/s.mp4`]); return fs.readFile(`${dir}/s.mp4`); });
  const r = await prepareVideo(buf, 'mp4', { limits: { w: 150, h: 300, fps: 24, bytes: 1 << 20 } });
  const { info } = vapcJson(r.buf); const p = await withTemp(r.buf, 'mp4', probeFull);
  assert.deepEqual([info.w, info.h], [150, 200]); assert.ok(p.fps <= 24.5); assert.equal(p.space, 'bt709'); assert.equal(p.audio, 'aac');
  assert.ok(Math.abs(p.duration - 1) < 0.2); assert.equal(info.f, p.frames);
  const e = screenError(await decode(r.buf, 12), await (async () => { const t = effect(300, 400, 0.5); const o = Buffer.alloc(150 * 200 * 4); for (let y = 0; y < 200; y++) for (let x = 0; x < 150; x++) t.copy(o, (y * 150 + x) * 4, (y * 2 * 300 + x * 2) * 4, (y * 2 * 300 + x * 2) * 4 + 4); return o; })(), 20);
  assert.ok(e < 8, `küçültülmüş görüntü hatası ${e.toFixed(2)}`);
});

test('içine ad / fotoğraf yazılan dosyanın yerleri ve kare sayısı değişmez', { skip }, async () => {
  const noise = await withTemp(Buffer.alloc(0), 'x', async (_f, dir) => { await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'nullsrc=s=320x240:r=16:d=1,geq=random(1)*255:128:128', '-c:v', 'libx264', '-crf', '6', '-pix_fmt', 'yuv420p', `${dir}/o.mp4`]); return fs.readFile(`${dir}/o.mp4`); });
  const json = { info: { v: 2, f: 16, w: 160, h: 240, fps: 16, videoW: 320, videoH: 240, aFrame: [160, 0, 160, 240], rgbFrame: [0, 0, 160, 240], isVapx: 1, orien: 0 }, src: [{ srcId: '1', srcTag: 'avatar_left' }], frame: [{ i: 0, obj: [] }] };
  const r = await prepareVideo(writeVapc(noise, json), 'mp4', { limits: LIM });
  const j = vapcJson(r.buf); const p = await withTemp(r.buf, 'mp4', probeFull);
  assert.deepEqual(j.info, json.info); assert.deepEqual(j.src, json.src); assert.deepEqual(j.frame, json.frame);
  assert.equal(p.frames, 16); assert.deepEqual([p.w, p.h], [320, 240]); assert.ok(r.buf.length < noise.length, 'ağır dosya hafiflemeli');
});

test('kayıtlı videodan ikon: en dolu kareden, içeriğe kırpılmış', { skip }, async () => {
  const r = await prepareVideo(await encode(160, 240, 'right'), 'mp4', { limits: LIM });
  const png = await vapIcon(r.buf);
  assert.ok(png && png.readUInt32BE(16) === 256 && png.readUInt32BE(20) === 256);
  assert.equal(await vapIcon(Buffer.from('bozuk')), null);
  assert.deepEqual(halfRects(320, 240, 'right'), { rgb: [0, 0, 160, 240], mask: [160, 0, 160, 240] });
});

test('pikseli tam kare olmayan yan yana video: bölgeler dosyanın gerçek piksellerine göre yazılır', { skip }, async () => {
  const src = await encode(160, 240, 'left');
  const odd = await withTemp(src, 'mp4', async (f, dir) => { await run('ffmpeg', ['-v', 'error', '-y', '-i', f, '-vf', 'setsar=359/360', '-c:v', 'libx264', '-crf', '10', '-pix_fmt', 'yuv420p', `${dir}/o.mp4`]); return fs.readFile(`${dir}/o.mp4`); });
  const { info } = vapcJson(ensureVapc(odd, 'left').buf);
  assert.deepEqual([info.videoW, info.videoH, info.w, info.h], [320, 240, 160, 240]);
  assert.deepEqual([info.aFrame, info.rgbFrame], [[0, 0, 160, 240], [160, 0, 160, 240]]);
});

const md5 = (b) => withTemp(b, 'mp4', async (f) => (await run('ffmpeg', ['-v', 'error', '-i', f, '-map', '0:v', '-f', 'md5', '-'])).toString());

test('bakım: parlaklıktan üretilmiş eski maske onarılır, gövde dolar; ikinci bakışta dosya değişmez', { skip }, async () => {
  const [w, h] = [200, 280]; const opt = { dark: true };
  const old = await brightnessMask(w, h, opt);
  const truth = effect(w, h, 8 / N, opt);
  const body = (o) => { let s = 0; let n = 0; for (let i = 0; i < w * h; i++) if (truth[i * 4 + 3] === 255) { s += o.a[i]; n++; } return s / n; };
  assert.ok(body(await decode(old, 8)) < 170, 'sınav dosyası gerçekten bozuk olmalı');
  const r = await careVap(old, LIM);
  assert.equal(r.action, 'mask');
  const o = await decode(r.buf, 8);
  assert.ok(body(o) > 235, `gövde alfası ${body(o).toFixed(0)}`);
  assert.ok(screenError(o, truth, 235) < screenError(await decode(old, 8), truth, 235) * 0.6, 'açık zeminde hata belirgin düşmeli');
  assert.equal(vapcJson(r.buf).info.f, N); assert.equal(typeof r.place.c, 'number');
  const again = await careVap(r.buf, LIM);
  assert.deepEqual([again.action, again.buf], ['none', null]);
});

test('bakım: gerçek maskeli dosyanın görüntüsüne dokunulmaz, yalnız yer bilgisi ve renk etiketi yazılır', { skip }, async () => {
  const src = ensureVapc(await encode(160, 240, 'left', { crf: 20 }), 'left').buf;
  for (const tagOnly of [false, true]) {
    const r = await careVap(src, LIM, { tagOnly });
    assert.equal(r.action, 'tag');
    assert.equal(await md5(r.buf), await md5(src), 'pikseller birebir aynı kalmalı');
    assert.ok(vapcJson(r.buf).tr && r.place.b.length === 4);
    assert.deepEqual([(await careVap(r.buf, LIM, { tagOnly })).buf], [null]); // ikinci kez kopya üretmez
  }
  // Sınır dışı tutulan dosya: boyu aşsa da görüntüsüne dokunulmaz.
  const big = await careVap(src, { ...LIM, w: 80, h: 120 }, { tagOnly: true });
  assert.equal(big.action, 'tag'); assert.equal(await md5(big.buf), await md5(src));
  assert.equal((await careVap(src, { ...LIM, w: 80, h: 120 })).action, 'size');
});

test('bakım: renk ile maskenin yeri ters yazılmışsa düzeltilir (ekranda gri dikdörtgen görünürdü)', { skip }, async () => {
  const [w, h] = [160, 240]; const truth = effect(w, h, 8 / N);
  const wrong = ensureVapc(await encode(w, h, 'right'), 'left').buf;
  const r = await careVap(wrong, LIM);
  assert.equal(r.swapped, true); assert.equal(r.action, 'tag');
  assert.deepEqual(vapcJson(r.buf).info.rgbFrame, [0, 0, w, h]);
  assert.ok(screenError(await decode(r.buf, 8), truth, 235) < 4.5);
  assert.equal((await careVap(ensureVapc(await encode(w, h, 'left'), 'left').buf, LIM)).swapped, false);
});

test('bakım: şeffaflık ayarı hiç olmayan kayıtlı video uygulamanın biçimine çevrilir', { skip }, async () => {
  const r = await careVap(await encode(160, 240, null), LIM);
  assert.equal(r.action, 'vap'); assert.ok(vapcJson(r.buf));
  assert.equal(await careVap(await encode(160, 240, null), LIM, { tagOnly: true }), null);
});

test('maske kuralı: parlaklığın kopyası olan maske ile gerçek maske ayrılır; ters yarılar tanınır', () => {
  const [w, h] = [80, 120];
  const pair = (side, opt) => [0.1, 0.5, 0.8].map((t) => layout(effect(w, h, t, opt), w, h, side, true).raw);
  const keyed = pair('right', { dark: true }).map((f) => { const o = Buffer.from(f); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * 2 * w + x) * 3; o.fill(Math.max(o[i], o[i + 1], o[i + 2]), i + w * 3, i + w * 3 + 3); } return o; });
  assert.equal(maskFollowsBrightness(keyed, w, h), true);
  assert.equal(maskFollowsBrightness(pair('right', { dark: true }), w, h), false);
  // Gövdesi parlak nesnede gerçek maske de parlaklıkla aynı görünür; o dosyada eksik gövde çıkmadığı için dokunulmaz (yukarıdaki test).
  assert.equal(maskFollowsBrightness(pair('right'), w, h), true);
  assert.equal(halvesSwapped({ w, h, frames: pair('left') }), true);
  assert.equal(halvesSwapped({ w, h, frames: pair('right') }), false);
  assert.equal(halvesSwapped({ w, h, frames: [Buffer.alloc(w * h * 6)] }), false); // boş kare karar vermez
});
