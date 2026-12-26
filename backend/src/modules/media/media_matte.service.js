import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { jobShare, run } from './media_tools.service.js';
import { blackLevel, fadeSpan, plainKind } from './media_matte.rules.js';

// Saydamlığı olmayan düz video: siyah zeminliyse maskesi çıkarılır, kendi arka planı varsa "sahne" olarak bırakılır.

const TIMEOUT = 240000;

/** Eşit aralıklı kareler, ham RGB (küçültülmüş). */
async function stills(file, info, matrix, n, side, crop = '') {
  const k = Math.min(1, side / Math.max(info.w, info.h));
  const w = Math.max(8, Math.round((info.w * k) / 2) * 2); const h = Math.max(8, Math.round((info.h * k) / 2) * 2);
  const step = Math.max(1, Math.floor(info.frames / n));
  const raw = await run('ffmpeg', ['-v', 'error', '-i', file, '-an', '-vf', `select='not(mod(n-${step >> 1}\\,${step}))',${crop}scale=${w}:${h}:flags=area:in_color_matrix=${matrix}`,
    '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { timeoutMs: 120000 });
  const size = w * h * 3; const frames = [];
  for (let o = 0; o + size <= raw.length; o += size) frames.push(raw.subarray(o, o + size));
  return { w, h, frames };
}

/** Her karenin parlaklığı: en parlak bölgelerin düzeyi (0-255). */
async function levels(file, crop) {
  const side = 24;
  const raw = await run('ffmpeg', ['-v', 'error', '-i', file, '-an', '-vf', `${crop}scale=${side}:${side}:flags=area:out_range=full,format=gray`, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { timeoutMs: 120000 });
  const out = []; const size = side * side;
  for (let o = 0; o + size <= raw.length; o += size) out.push(Uint8Array.from(raw.subarray(o, o + size)).sort()[Math.floor(size * 0.97)]);
  return out;
}

/**
 * Döner: { scene: true, fade } ya da { scene: false, file, info } (yan yana: solda renk, sağda maske; ön-çarpımlı).
 * rect: siyah zeminli görüntü karenin yalnız bir bölgesindeyse [x, y, w, h] (kayıtlı şeffaf videonun renk yarısı).
 */
export async function matteVideo(file, dir, whole, matrix, lim, rect = null) {
  const info = rect ? { ...whole, w: rect[2], h: rect[3] } : whole;
  const crop = rect ? `crop=${rect[2]}:${rect[3]}:${rect[0]}:${rect[1]},` : '';
  const s = await stills(file, info, matrix, 9, 320, crop);
  if (!s.frames.length) throw new Error('video karesi okunamadı');
  const kind = plainKind(s.frames, s.w, s.h);
  if (kind === 'scene') return { scene: true, fade: fadeSpan(await levels(file, crop)) };
  const k = Math.min(1, lim.w / info.w, lim.h / info.h);
  const w = Math.max(16, Math.round((info.w * k) / 2) * 2); const h = Math.max(16, Math.round((info.h * k) / 2) * 2);
  const fps = Math.round(Math.min(info.fps, lim.fps) * 1000) / 1000;
  const out = path.join(dir, 'matte.mkv');
  const worker = new Worker(new URL('./media_matte.worker.js', import.meta.url), {
    workerData: { file, out, skyline: kind === 'skyline', w, h, fps, crop, matrix, range: info.range === 'pc' ? 'full' : 'limited', bg: blackLevel(s.frames, s.w, s.h), audio: !!info.audio, timeoutMs: TIMEOUT, share: jobShare() },
  });
  const { frames } = await new Promise((resolve, reject) => {
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', () => reject(new Error('maske iş parçacığı kapandı')));
  });
  return { scene: false, file: out, rects: { rgb: [0, 0, w, h], mask: [w, 0, w, h] }, info: { ...info, w: w * 2, h, fps, frames, space: 'bt709', range: 'tv', alpha: false, decoder: null } };
}
