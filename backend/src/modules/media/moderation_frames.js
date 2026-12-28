// Müstehcenlik denetimi için görselden kare çıkarma. Sabit görselde 1, hareketlide en çok SAMPLES kare; kareler görselin
// TAMAMINA yayılır (yalnız ilk karelere bakmak sonrakileri denetim dışında bırakıyordu).
// ffmpeg hareketli WebP okuyamaz: dosyadaki her kare ayrı bir durağan WebP yapılıp verilir ve burada üst üste bindirilir.
import { run } from './media_tools.service.js';
import { isAnimatedImage } from './media.service.js';

export const SIZE = 224;
export const SAMPLES = 8;
// Açılınca bundan büyük olan görsel çözülmez (2 MB'lık 16000x16000 png açılınca ~2 GB yer kaplıyordu).
export const MAX_PIXELS = 25_000_000;
const MAX_WEBP_FRAMES = 150;
const IN = ['-v', 'error', '-threads', '1', '-max_pixels', String(MAX_PIXELS)];

/** 0..n-1 arasından en çok k sayı: ilk ve son dâhil, eşit aralıklı. */
export const spread = (n, k = SAMPLES) => (n <= k ? [...Array(n).keys()] : Array.from({ length: k }, (_, i) => Math.round((i * (n - 1)) / (k - 1))));

/**
 * GIF'teki kare sayısı (blokları gezer, açmaz). Yapısı bozuksa ya da bir kare başlıkta yazan alanın dışına taşıyorsa 0:
 * sunucu başlıktaki alana bakar, telefon ise görüntüyü kareye göre büyütür (16x16 diyen dosyadan 12000x12000 çıkabilir).
 */
export function gifFrameCount(b) {
  const table = (flags) => (flags & 0x80 ? 3 * (2 << (flags & 7)) : 0);
  let o = 13 + table(b[10]);
  let n = 0;
  if (b.length < 13) return 0;
  const [W, H] = [b.readUInt16LE(6), b.readUInt16LE(8)];
  const skipBlocks = () => { while (o < b.length && b[o]) o += b[o] + 1; o += 1; };
  while (o < b.length) {
    const type = b[o]; o += 1;
    if (type === 0x3b) break;
    if (type === 0x21) { o += 1; skipBlocks(); } else if (type === 0x2c) {
      if (o + 9 > b.length) return 0;
      const [x, y, w, h] = [0, 2, 4, 6].map((k) => b.readUInt16LE(o + k));
      if (x + w > W || y + h > H) return 0;
      n += 1; o += 10 + table(b[o + 8]); skipBlocks();
    } else return 0;
  }
  return n;
}

/** Hareketli PNG (APNG) mi: görüntü verisinden (IDAT) önce animasyon parçası (acTL) var mı? Telefonlar da buna bakar. */
export function isAnimatedPng(b) {
  if (b.length < 8 || b.readUInt32BE(0) !== 0x89504e47) return false;
  for (let o = 8; o + 8 <= b.length; o += 12 + b.readUInt32BE(o)) {
    const id = b.toString('latin1', o + 4, o + 8);
    if (id === 'acTL') return true;
    if (id === 'IDAT') return false;
  }
  return false;
}

/** Hareketli WebP → { W, H, frames: [{ x, y, w, h, blend, clear, still }] }; still: tek başına açılabilen WebP. */
export function webpFrames(b) {
  const chunk = (id, data) => {
    const h = Buffer.alloc(8); h.write(id, 0, 'latin1'); h.writeUInt32LE(data.length, 4);
    return Buffer.concat([h, data, Buffer.alloc(data.length & 1)]);
  };
  const walk = function* (from, to) {
    for (let o = from; o + 8 <= to;) {
      const len = b.readUInt32LE(o + 4);
      if (o + 8 + len > to) throw new Error('webp bozuk');
      yield { id: b.toString('latin1', o, o + 4), at: o + 8, len };
      o += 8 + len + (len & 1);
    }
  };
  const frames = [];
  for (const c of walk(12, b.length)) {
    if (c.id !== 'ANMF') continue;
    if (frames.length >= MAX_WEBP_FRAMES) throw new Error('webp: kare sayısı çok');
    const u24 = (o) => b.readUIntLE(c.at + o, 3);
    const [w, h, flags] = [u24(6) + 1, u24(9) + 1, b[c.at + 15]];
    const parts = [...walk(c.at + 16, c.at + c.len)].filter((p) => ['ALPH', 'VP8 ', 'VP8L'].includes(p.id));
    const body = parts.map((p) => chunk(p.id, b.subarray(p.at, p.at + p.len)));
    if (parts.some((p) => p.id === 'ALPH')) {
      const x = Buffer.alloc(10); x[0] = 0x10; x.writeUIntLE(w - 1, 4, 3); x.writeUIntLE(h - 1, 7, 3);
      body.unshift(chunk('VP8X', x));
    }
    if (!body.length) throw new Error('webp: boş kare');
    frames.push({ x: u24(0) * 2, y: u24(3) * 2, w, h, blend: !(flags & 2), clear: !!(flags & 1), still: chunk('RIFF', Buffer.concat([Buffer.from('WEBP'), ...body])) });
  }
  return { W: 1 + b.readUIntLE(24, 3), H: 1 + b.readUIntLE(27, 3), frames };
}

async function decodeWebpAnim(buf) {
  const { W, H, frames } = webpFrames(buf);
  if (!frames.length) throw new Error('görsel çözülemedi');
  const raw = await run('ffmpeg', [...IN, '-f', 'webp_pipe', '-i', 'pipe:0', '-vf', `scale=${SIZE}:${SIZE}:flags=bilinear,format=rgba`,
    '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1'], { input: Buffer.concat(frames.map((f) => f.still)), timeoutMs: 15000 });
  const per = SIZE * SIZE * 4;
  if (raw.length !== per * frames.length) throw new Error('görsel çözülemedi');
  const wanted = new Set(spread(frames.length));
  const canvas = Buffer.alloc(SIZE * SIZE * 3, 255);
  const out = [];
  frames.forEach((f, i) => {
    const px = raw.subarray(i * per, (i + 1) * per);
    const x0 = Math.floor((f.x * SIZE) / W); const x1 = Math.min(SIZE, Math.max(x0 + 1, Math.ceil(((f.x + f.w) * SIZE) / W)));
    const y0 = Math.floor((f.y * SIZE) / H); const y1 = Math.min(SIZE, Math.max(y0 + 1, Math.ceil(((f.y + f.h) * SIZE) / H)));
    for (let y = y0; y < y1; y++) {
      const sy = Math.floor(((y - y0) * SIZE) / (y1 - y0)) * SIZE;
      for (let x = x0; x < x1; x++) {
        const s = (sy + Math.floor(((x - x0) * SIZE) / (x1 - x0))) * 4;
        const d = (y * SIZE + x) * 3;
        const a = f.blend ? px[s + 3] : 255;
        for (let k = 0; k < 3; k++) canvas[d + k] = (px[s + k] * a + canvas[d + k] * (255 - a)) / 255;
      }
    }
    if (wanted.has(i)) out.push(Buffer.from(canvas));
    if (f.clear) for (let y = y0; y < y1; y++) canvas.fill(255, (y * SIZE + x0) * 3, (y * SIZE + x1) * 3);
  });
  return { frames: Buffer.concat(out), n: out.length };
}

/** Görseli SIZE x SIZE RGB karelere çevirir: { frames, n }. Çözülemezse hata. */
export async function decodeFrames(buf) {
  const anim = isAnimatedImage(buf);
  if (anim === 'webp') return decodeWebpAnim(buf);
  // ffmpeg bazı APNG'lerin yalnız ilk karesini veriyor; gerisi denetimsiz kalırdı. Çözülemedi sayılır: insan inceler.
  if (isAnimatedPng(buf)) throw new Error('hareketli png');
  const total = anim === 'gif' ? gifFrameCount(buf) : 1;
  if (!total) throw new Error('görsel çözülemedi');
  const pick = spread(total);
  const raw = await run('ffmpeg', [...IN, '-i', 'pipe:0',
    '-vf', `select='${pick.map((i) => `eq(n\\,${i})`).join('+')}',scale=${SIZE}:${SIZE}:flags=bilinear`, '-fps_mode', 'passthrough',
    '-frames:v', String(pick.length), '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { input: buf, timeoutMs: 15000 });
  const per = SIZE * SIZE * 3;
  const n = Math.floor(raw.length / per);
  if (n < 1) throw new Error('görsel çözülemedi');
  return { frames: raw.subarray(0, n * per), n };
}
