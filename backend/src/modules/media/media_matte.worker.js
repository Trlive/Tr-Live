// Siyah zeminli videonun maskesini çıkaran iş parçacığı (bkz. media_matte.rules.js). Kare başına ~40 ms işlemci harcar; ana iş
// parçacığında çalışsaydı bu sürede oda olayları ve mesajlar beklerdi.
//
// Akış: ffmpeg (ham kareler) → maske → ffmpeg (yan yana, kayıpsıza yakın ara dosya). Bellekte en çok 5 kare durur.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import os from 'node:os';
import { parentPort, workerData } from 'node:worker_threads';
import { lumaMax, skylineMap, solidMap, vote, soften, composePair } from './media_matte.rules.js';

const { file, out, skyline, w, h, fps, crop, matrix, range, bg, audio, timeoutMs, share } = workerData;
// Linux'ta yalnız bu iş parçacığını etkiler; buradan başlatılan ffmpeg'ler de aynı önceliği alır.
try { os.setPriority(share.nice); } catch { /* izin yoksa normal öncelik */ }
const size = w * h * 3;
const k = Math.max(1, Math.round(w / 250));

const dec = spawn('ffmpeg', ['-v', 'error', '-i', file, '-an', '-vf',
  `${crop}fps=${fps},scale=${w}:${h}:flags=lanczos:in_color_matrix=${matrix}:in_range=${range},format=gbrp`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { stdio: ['ignore', 'pipe', 'pipe'] });
const enc = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${w * 2}x${h}`, '-r', String(fps), '-i', '-',
  ...(audio ? ['-i', file, '-map', '0:v', '-map', '1:a:0', '-c:a', 'copy'] : []),
  '-vf', 'scale=out_color_matrix=bt709:out_range=limited,format=yuv444p', '-c:v', 'libx264', '-preset', 'ultrafast', '-threads', String(share.threads), '-crf', '4',
  '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', out], { stdio: ['pipe', 'ignore', 'pipe'] });
let err = '';
for (const p of [dec, enc]) { p.stderr.on('data', (d) => { if (err.length < 2000) err += d; }); p.on('error', (e) => { err += e.message; }); }
enc.stdin.on('error', () => {});
const timer = setTimeout(() => { dec.kill('SIGKILL'); enc.kill('SIGKILL'); }, timeoutMs);
const closed = (p) => new Promise((r) => { p.on('close', r); });
const done = [closed(dec), closed(enc)];

const win = []; // { rgb, inside, filled } — en çok 5 kare
let frames = 0;
let pair = Buffer.allocUnsafe(size * 2);

async function emit(i) {
  const c = win[i];
  // Ortadaki karenin iki yanındaki ikişer kareyle oylama: tek karelik kopukluk titremeye dönüşmez.
  const near = win.slice(Math.max(0, i - 2), i + 3); const mid = near.indexOf(c);
  const inside = soften(vote(near.map((x) => x.inside), mid), c.W, c.H);
  const filled = soften(vote(near.map((x) => x.filled), mid), c.W, c.H);
  // Manzara: dolu bölge doğrudan opaktır (composePair içinde 0,5-1 arası "dolu parça" demektir).
  if (c.sky) { const sky = soften(c.sky, c.W, c.H); for (let j = 0; j < sky.length; j++) { const v = 0.5 + sky[j] / 2; if (sky[j] > 0 && v > filled[j]) filled[j] = v; } }
  composePair(c.rgb, w, h, inside, filled, c.W, c.H, k, bg, pair);
  frames++;
  if (!enc.stdin.write(pair)) await once(enc.stdin, 'drain').catch(() => {});
  pair = Buffer.allocUnsafe(size * 2);
}

async function push(rgb) {
  const { m, W, H } = lumaMax(rgb, w, h, k);
  win.push({ rgb, W, H, sky: skyline ? skylineMap(m, W, H, bg) : null, ...solidMap(m, W, H, bg) });
  if (win.length > 5) win.shift();
  if (win.length === 3) await emit(0);
  if (win.length === 4) await emit(1);
  if (win.length === 5) await emit(2);
}

let part = []; let have = 0;
for await (const d of dec.stdout) {
  let o = 0;
  while (o < d.length) {
    const n = Math.min(size - have, d.length - o);
    part.push(d.subarray(o, o + n)); have += n; o += n;
    if (have === size) { const f = Buffer.concat(part, size); part = []; have = 0; await push(f); }
  }
}
// Kuyrukta kalan kareler (pencerenin sonu).
const left = win.length < 3 ? win.map((_, i) => i) : win.length === 3 ? [1, 2] : win.length === 4 ? [2, 3] : [3, 4];
for (const i of left) await emit(i);
enc.stdin.end();
const codes = await Promise.all(done);
clearTimeout(timer);
if (codes.some((c) => c !== 0) || !frames) throw new Error(`maske çıkarılamadı: ${err.slice(-300)}`);
parentPort.postMessage({ frames });
