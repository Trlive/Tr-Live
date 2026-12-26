// Yapay hediye videoları: doğru cevabı bilinen efekt, istenen maske düzeninde. Gerçek satıcı dosyaları depoya konmaz.
import fs from 'node:fs/promises';
import { run, withTemp } from '../../src/modules/media/media_tools.service.js';
import { vapcJson, writeVapc } from '../../src/modules/media/media.service.js';

/** Yapay efekt: opak desenli kutu + çevresinde siyaha sönen ışıma + yarı saydam şerit. Düz (çarpılmamış) RGBA kare. */
export function effect(w, h, t, { bleed = false, dark = false } = {}) {
  const b = Buffer.alloc(w * h * 4);
  const cx = w * (0.5 + 0.06 * Math.sin(t * 6)); const cy = h * 0.55; const r = Math.min(w, h) * 0.26;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4; const dx = Math.abs(x - cx); const dy = Math.abs(y - cy); const d = Math.max(dx, dy);
      let c = [0, 0, 0]; let a = 0;
      if (d <= r) {
        // dark: gövdesi koyu nesne (parlaklıktan maske çıkaran eski yöntem bunu cam gibi yapardı)
        c = dark && d < r * 0.86 ? [70, 40 + ((x >> 3) % 2) * 24, 96 - ((y >> 3) % 2) * 20] : [230, 60 + ((x >> 3) % 2) * 40, 190 - ((y >> 3) % 2) * 30]; a = 255;
      } else {
        const g = Math.max(0, 1 - (d - r) / (r * 0.9)); a = Math.round(150 * g * g); c = [255, 200, 60];
        if (bleed && y < h * 0.22) { a = 200; c = [80, 160, 255]; }
      }
      b[i] = c[0]; b[i + 1] = c[1]; b[i + 2] = c[2]; b[i + 3] = a;
    }
  }
  return b;
}

/** Kareleri verilen düzende ham RGB'ye dizer. side: maskenin yeri; pre: renk maskeyle çarpılmış mı. side null: siyah zeminli düz video. */
export function layout(frame, w, h, side, pre) {
  if (!side) { const o = Buffer.alloc(w * h * 3); for (let i = 0; i < w * h; i++) for (let c = 0; c < 3; c++) o[i * 3 + c] = (frame[i * 4 + c] * frame[i * 4 + 3]) / 255; return { raw: o, W: w, H: h }; }
  const horiz = side === 'left' || side === 'right'; const W = horiz ? w * 2 : w; const H = horiz ? h : h * 2; const o = Buffer.alloc(W * H * 3);
  const [mx, my, cx, cy] = { left: [0, 0, w, 0], right: [w, 0, 0, 0], top: [0, 0, 0, h], bottom: [0, h, 0, 0] }[side];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4; const a = frame[i + 3]; const m = ((y + my) * W + x + mx) * 3; const k = ((y + cy) * W + x + cx) * 3;
      o[m] = o[m + 1] = o[m + 2] = a;
      for (let c = 0; c < 3; c++) o[k + c] = pre ? (frame[i + c] * a) / 255 : frame[i + c];
    }
  }
  return { raw: o, W, H };
}

export const N = 16;
export async function encode(w, h, side, { pre = true, fps = 16, crf = 8, tag = [], n = N, opt = {}, args = null, ext = 'mp4' } = {}) {
  const frames = Array.from({ length: n }, (_, k) => layout(effect(w, h, k / n, opt), w, h, side, pre));
  return withTemp(Buffer.concat(frames.map((f) => f.raw)), 'rgb', async (file, dir) => {
    await run('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${frames[0].W}x${frames[0].H}`, '-r', String(fps), '-i', file,
      ...(args ?? ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf), '-pix_fmt', 'yuv420p', ...tag, '-movflags', '+faststart']), `${dir}/o.${ext}`]);
    return fs.readFile(`${dir}/o.${ext}`);
  });
}

/** Üretilen dosyayı oynatıcının gördüğü gibi çözer: k. karenin ön-çarpımlı rengi ve maskesi, görüntü boyunda. */
export async function decode(buf, k) {
  const { info } = vapcJson(buf); const [rx, ry, w, h] = info.rgbFrame; const [ax, ay, aw, ah] = info.aFrame;
  const cut = (x, y, cw, ch, pix) => withTemp(buf, 'mp4', (f) => run('ffmpeg', ['-v', 'error', '-i', f, '-vf', `select='eq(n,${k})',format=gbrp,crop=${cw}:${ch}:${x}:${y},scale=${w}:${h}:flags=bilinear`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', pix, '-']));
  return { w, h, rgb: await cut(rx, ry, w, h, 'rgb24'), a: await cut(ax, ay, aw, ah, 'gray') };
}

/** Ekrandaki sonuç (verilen zeminde) gerçek efektten ortalama kaç birim sapıyor? */
export function screenError(out, truth, bg) {
  let e = 0; const n = out.w * out.h;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) {
      const want = (truth[i * 4 + c] * truth[i * 4 + 3]) / 255 + (1 - truth[i * 4 + 3] / 255) * bg;
      const got = Math.min(255, out.rgb[i * 3 + c] + (1 - out.a[i] / 255) * bg);
      e += Math.abs(want - got);
    }
  }
  return e / (n * 3);
}

/** Eski dönüştürücünün çıktısı: solda renk (siyah zeminli), sağda "ne kadar parlaksa o kadar dolu" maske. */
export async function brightnessMask(w, h, opt = {}) {
  const frames = Array.from({ length: N }, (_, k) => {
    const o = layout(effect(w, h, k / N, opt), w, h, 'right', true).raw;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * 2 * w + x) * 3; o.fill(Math.max(o[i], o[i + 1], o[i + 2]), i + w * 3, i + w * 3 + 3); }
    return o;
  });
  const buf = await withTemp(Buffer.concat(frames), 'rgb', async (file, dir) => {
    await run('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${w * 2}x${h}`, '-r', '16', '-i', file, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${dir}/o.mp4`]);
    return fs.readFile(`${dir}/o.mp4`);
  });
  return writeVapc(buf, { info: { v: 2, f: N, w, h, fps: 16, videoW: w * 2, videoH: h, aFrame: [w, 0, w, h], rgbFrame: [0, 0, w, h], isVapx: 0, orien: 0 } });
}
