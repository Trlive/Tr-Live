// Müstehcenlik denetimi: karar eşikleri + gerçek model ile masum görsel (ffmpeg varsa).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { verdictFor, worstFrame, classifyFrames, scannerSelfTest } from '../src/modules/media/image_moderation.service.js';
import { decodeFrames, gifFrameCount, isAnimatedPng, webpFrames, spread, SIZE, SAMPLES } from '../src/modules/media/moderation_frames.js';
import { assertImagePixels } from '../src/modules/media/images.service.js';
import { light } from '../src/modules/media/media_tools.service.js';
import zlib from 'node:zlib';

const f = (o) => ({ drawing: 0, hentai: 0, neutral: 0, porn: 0, sexy: 0, ...o });

test('karar eşikleri: açık müstehcen reddedilir, şüpheli incelemeye düşer, normal geçer', () => {
  assert.equal(verdictFor([f({ neutral: 0.99 })]), 'ok');
  assert.equal(verdictFor([f({ drawing: 0.95 })]), 'ok');
  assert.equal(verdictFor([f({ porn: 0.9 })]), 'reject');
  assert.equal(verdictFor([f({ hentai: 0.85 })]), 'reject');
  assert.equal(verdictFor([f({ porn: 0.5, hentai: 0.4 })]), 'reject', 'iki sınıfın toplamı yüksekse reddedilir');
  assert.equal(verdictFor([f({ porn: 0.4 })]), 'review');
  assert.equal(verdictFor([f({ hentai: 0.5 })]), 'review');
  assert.equal(verdictFor([f({ sexy: 0.97 })]), 'ok', 'açık giyim tek başına incelemeye düşmez');
  assert.equal(verdictFor([f({ sexy: 0.6, porn: 0.36 })]), 'review', 'çıplaklık şüphesi varsa düşer');
  // Hareketli görsel: tek kötü kare yeter.
  assert.equal(verdictFor([f({ neutral: 1 }), f({ neutral: 1 }), f({ porn: 0.95 })]), 'reject');
  assert.deepEqual(worstFrame([f({ neutral: 1 }), f({ porn: 0.4 })]).porn, 0.4);
});

let hasFfmpeg = true;
try { execFileSync('ffmpeg', ['-hide_banner', '-version'], { stdio: 'ignore' }); } catch { hasFfmpeg = false; }

test('gerçek model: masum görseller (sabit + hareketli) geçer, görsel başına makul süre', { skip: !hasFfmpeg && 'ffmpeg yok', timeout: 60000 }, async () => {
  const jpg = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=480x360', '-frames:v', '1', '-f', 'mjpeg', 'pipe:1']);
  const gif = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10', '-t', '3', '-f', 'gif', 'pipe:1']);
  const png = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x3366cc:size=200x200', '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1']);
  for (const [name, buf, minFrames] of [['jpg', jpg, 1], ['gif', gif, 2], ['png', png, 1]]) {
    const { frames, n } = await decodeFrames(buf);
    assert.ok(n >= minFrames && n <= SAMPLES, `${name}: kare sayısı ${n}`);
    const t0 = Date.now();
    const scores = await classifyFrames(frames, n);
    assert.equal(scores.length, n);
    for (const s of scores) {
      const sum = Object.values(s).reduce((a, b) => a + b, 0);
      assert.ok(Math.abs(sum - 1) < 0.02, `${name}: olasılıklar toplamı ${sum}`);
    }
    assert.equal(verdictFor(scores), 'ok', `${name}: ${JSON.stringify(scores)}`);
    assert.ok(Date.now() - t0 < 10000, `${name}: ${Date.now() - t0} ms`);
  }
  await assert.rejects(decodeFrames(Buffer.from('bu bir görsel değil')), 'çözülemeyen veri hata verir');
});

// ---- Kare örnekleme ve sunucuyu yormama ----
const ff = (...a) => execFileSync('ffmpeg', ['-v', 'error', ...a], { maxBuffer: 1 << 26, timeout: 20000 });
/** Karedeki ortalama renk [r, g, b]. */
const mean = (frames, i) => {
  const per = SIZE * SIZE * 3; const t = [0, 0, 0];
  for (let o = i * per; o < (i + 1) * per; o += 3) for (let k = 0; k < 3; k++) t[k] += frames[o + k];
  return t.map((v) => Math.round(v / (SIZE * SIZE)));
};
const isRed = ([r, g, b]) => r > 200 && g < 60 && b < 60;

test('hareketli görselin tamamına bakılır: yalnız sonda ya da arada olan içerik de denetlenen karelerdedir', { skip: !hasFfmpeg && 'ffmpeg yok' }, async () => {
  assert.deepEqual(spread(3), [0, 1, 2]);
  assert.deepEqual([spread(60).length, spread(60)[0], spread(60).at(-1)], [SAMPLES, 0, 59]);
  // 60 kare mavi; 5.–14. kareler (eski örnekleme 0/15/30/45'e bakıyordu) ya da 50. kareden sonrası kırmızı.
  for (const when of ['between(n,5,14)', 'gte(n,50)']) {
    const src = ['-f', 'lavfi', '-i', 'color=c=blue:size=120x90:rate=10', '-vf', `drawbox=color=red:t=fill:enable='${when}'`, '-frames:v', '60'];
    const gif = ff(...src, '-f', 'gif', 'pipe:1');
    const total = gifFrameCount(gif);
    assert.ok(total >= 2 && total <= 60, `gif kare: ${total}`);
    const webp = ff(...src, '-c:v', 'libwebp_anim', '-lossless', '1', '-f', 'webp', 'pipe:1');
    for (const [name, buf] of [['gif', gif], ['webp', webp]]) {
      const { frames, n } = await decodeFrames(buf);
      assert.ok(Array.from({ length: n }, (_, i) => mean(frames, i)).some(isRed), `${name} ${when}: kırmızı bölüm görülmedi (${n} kare)`);
    }
  }
});

test('hareketli WebP çözülür: parça kareler doğru yere bindirilir', { skip: !hasFfmpeg && 'ffmpeg yok' }, async () => {
  const src = ['-f', 'lavfi', '-i', 'testsrc=size=300x200:rate=10:duration=2'];
  const webp = ff(...src, '-c:v', 'libwebp_anim', '-quality', '90', '-f', 'webp', 'pipe:1');
  const info = webpFrames(webp);
  assert.deepEqual([info.W, info.H, info.frames.length], [300, 200, 20]);
  assert.ok(info.frames.slice(1).some((f) => f.w * f.h < 300 * 200), 'örnekte parça kare olmalı');
  const { frames, n } = await decodeFrames(webp);
  assert.equal(n, SAMPLES);
  // Aynı karelerin ffmpeg'in doğrudan ürettiği hâliyle karşılaştır.
  const ref = ff(...src, '-vf', `select='${spread(20).map((i) => `eq(n\\,${i})`).join('+')}',scale=${SIZE}:${SIZE}:flags=bilinear`, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1');
  assert.equal(ref.length, frames.length);
  let diff = 0;
  for (let i = 0; i < ref.length; i++) diff += Math.abs(ref[i] - frames[i]);
  assert.ok(diff / ref.length < 12, `ortalama fark ${diff / ref.length}`);
  const scores = await classifyFrames(frames, n);
  assert.equal(verdictFor(scores), 'ok', JSON.stringify(worstFrame(scores)));
  // Yarım kalmış / bozuk dosya "sorunsuz" sayılmaz.
  await assert.rejects(decodeFrames(webp.subarray(0, webp.length - 40)));
});

/** Yalnız başlığı büyük olan png (içeriği sıfır): küçük dosya, açılınca dev. */
const png = (w, h) => {
  const chunk = (t, d) => { const c = Buffer.concat([Buffer.from(t), d]); const o = Buffer.alloc(12 + d.length); o.writeUInt32BE(d.length, 0); c.copy(o, 4); o.writeUInt32BE(zlib.crc32(c), 8 + d.length); return o; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 1;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.alloc((Math.ceil(w / 8) + 1) * h))), chunk('IEND', Buffer.alloc(0))]);
};

test('hareketli PNG: yalnız ilk karesi denetlenip kabul edilmez, insan incelemesine düşer', { skip: !hasFfmpeg && 'ffmpeg yok' }, async () => {
  const u32 = (...v) => { const b = Buffer.alloc(v.length * 4); v.forEach((x, i) => b.writeUInt32BE(x, i * 4)); return b; };
  const chunk = (t, d) => { const c = Buffer.concat([Buffer.from(t), d]); return Buffer.concat([u32(d.length), c, u32(zlib.crc32(c))]); };
  const px = (r, g, b) => zlib.deflateSync(Buffer.concat(Array.from({ length: 64 }, () => Buffer.concat([Buffer.alloc(1), Buffer.alloc(64 * 3, Buffer.from([r, g, b]))]))));
  const control = (seq) => chunk('fcTL', Buffer.concat([u32(seq, 64, 64, 0, 0), Buffer.from([0, 1, 0, 10, 0, 0])]));
  const head = [Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', Buffer.concat([u32(64, 64), Buffer.from([8, 2, 0, 0, 0])]))];
  // Animasyon parçasından önce uzun açıklama: ffmpeg dosyayı sıradan PNG sanıp yalnız ilk (yeşil) kareyi verir.
  const note = chunk('tEXt', Buffer.concat([Buffer.from('Comment\0'), Buffer.alloc(200000, 'x')]));
  const still = Buffer.concat([...head, note, chunk('IDAT', px(0, 128, 0)), chunk('IEND', Buffer.alloc(0))]);
  const anim = Buffer.concat([...head, note, chunk('acTL', u32(2, 0)), control(0), chunk('IDAT', px(0, 128, 0)),
    control(1), chunk('fdAT', Buffer.concat([u32(2), px(255, 0, 0)])), chunk('IEND', Buffer.alloc(0))]);
  assert.equal((await decodeFrames(still)).n, 1, 'açıklaması uzun olan durağan PNG çözülür');
  assert.deepEqual([isAnimatedPng(still), isAnimatedPng(anim)], [false, true]);
  await assert.rejects(decodeFrames(anim), /hareketli png/);
});

test('küçük dosyalı dev görsel alınmaz ve çözülmez', async () => {
  const bomb = png(16000, 16000);
  assert.ok(bomb.length < 200 * 1024, `dosya ${bomb.length}`);
  assert.throws(() => assertImagePixels(bomb), (e) => e.status === 400 && /çok büyük/.test(e.message));
  assert.throws(() => assertImagePixels(Buffer.from('89504e470d0a1a0a0000', 'hex')), (e) => e.status === 400);
  assertImagePixels(png(1280, 6000)); // uzun ekran görüntüsü
  assertImagePixels(png(4000, 3000)); // 12 MP fotoğraf
  if (hasFfmpeg) {
    await assert.rejects(decodeFrames(bomb), 'başlık denetimi atlansa bile ffmpeg çözmez');
    assert.equal((await decodeFrames(png(1280, 6000))).n, 1);
  }
});

test('görsel işleri sırası: aynı anda en çok 2, sıra dolunca 429, hata yeri boşaltır', async () => {
  let now = 0; let peak = 0; let done = 0;
  const job = () => light(async () => { now += 1; peak = Math.max(peak, now); await new Promise((r) => { setTimeout(r, 2); }); now -= 1; done += 1; });
  const all = await Promise.allSettled(Array.from({ length: 60 }, job));
  assert.equal(peak, 2);
  const busy = all.filter((r) => r.status === 'rejected');
  assert.deepEqual([busy.length, done], [8, 52]); // 2 çalışan + 50 bekleyen
  assert.ok(busy.every((r) => r.reason.status === 429));
  await assert.rejects(light(async () => { throw new Error('x'); }), /x/);
  await Promise.all(Array.from({ length: 10 }, job));
  assert.deepEqual([peak, now, done], [2, 0, 62]);
});

test('GIF: başlığında küçük alan yazıp büyük kare taşıyan dosya alınmaz', { skip: !hasFfmpeg && 'ffmpeg yok' }, async () => {
  const gif = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=240x240:rate=5', '-t', '1', '-f', 'gif', 'pipe:1']);
  assert.equal(gifFrameCount(gif), 5);
  assertImagePixels(gif);
  const lying = Buffer.from(gif);
  lying.writeUInt16LE(16, 6); lying.writeUInt16LE(16, 8); // telefon 240x240 gösterir, denetim yalnız 16x16 köşeyi görürdü
  assert.equal(gifFrameCount(lying), 0);
  assert.throws(() => assertImagePixels(lying), /geçersiz/);
  await assert.rejects(decodeFrames(lying));
  assert.equal(gifFrameCount(gif.subarray(0, 12)), 0, 'yarım dosya');
});

test('tarayıcı öz denetimi: gerçek ffmpeg + gerçek model çalışır', { skip: !hasFfmpeg && 'ffmpeg yok', timeout: 60000 }, async () => {
  const s = await scannerSelfTest();
  assert.deepEqual([s.ok, s.reason, s.detail], [true, null, null]);
});
