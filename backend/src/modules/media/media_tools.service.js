import { AsyncLocalStorage } from 'node:async_hooks';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fail } from '../../shared/errors/http.js';

// ffmpeg ile çalışan ortak işler: süreç başlatma, geçici dosya, dosya bilgisi, sıra, küçük resim. Şeffaf video dönüştürme:
// media_vap.service.js. Sunucuda ffmpeg yoksa hiçbiri yapılmaz; yükleme dosyayı olduğu gibi alır.

// Çalışan ağır işin kaynak payı (bkz. heavy). İşin içindeki bütün ffmpeg'ler buradan okur; parametre taşımak gerekmez.
const job = new AsyncLocalStorage();
const NORMAL = { nice: 0, threads: 2 };
export const jobShare = () => job.getStore() ?? NORMAL;

export function run(cmd, args, { input = null, timeoutMs = 240000 } = {}) {
  return new Promise((resolve, reject) => {
    let p;
    try {
      p = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      reject(e);
      return;
    }
    const { nice } = jobShare();
    if (nice && p.pid) try { os.setPriority(p.pid, nice); } catch { /* süreç bitmiş ya da izin yok: normal öncelikle sürer */ }
    const out = [];
    let err = '';
    const timer = setTimeout(() => { p.kill('SIGKILL'); }, timeoutMs);
    p.stdout.on('data', (d) => out.push(d));
    p.stderr.on('data', (d) => { if (err.length < 4000) err += d; });
    p.on('error', (e) => { clearTimeout(timer); reject(e); });
    p.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(out));
      else reject(new Error(`${cmd} ${code}: ${err.slice(-400)}`));
    });
    p.stdin.on('error', () => {});
    if (input) p.stdin.end(input); else p.stdin.end();
  });
}

let available = null;
export async function ffmpegAvailable() {
  if (available !== null) return available;
  try {
    await run('ffmpeg', ['-hide_banner', '-version'], { timeoutMs: 10000 });
    await run('ffprobe', ['-hide_banner', '-version'], { timeoutMs: 10000 });
    available = true;
  } catch {
    available = false;
  }
  return available;
}

export async function withTemp(buf, ext, fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'trmedia-'));
  const file = path.join(dir, `in.${ext}`);
  try {
    await fs.writeFile(file, buf);
    return await fn(file, dir);
  } finally {
    fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function probe(file) {
  const out = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
    'stream=width,height,r_frame_rate:format=duration', '-of', 'json', file], { timeoutMs: 30000 });
  const j = JSON.parse(out.toString());
  const s = j.streams?.[0] ?? {};
  const [a, b] = String(s.r_frame_rate ?? '25/1').split('/').map(Number);
  const fps = b ? a / b : a || 25;
  return { w: s.width | 0, h: s.height | 0, fps: Number.isFinite(fps) && fps > 0 ? fps : 25, duration: Number(j.format?.duration) || 0 };
}

/**
 * Videonun dönüştürme için gereken bütün bilgileri: boy, kare hızı ve sayısı, renk standardı, ses, kendi alfası var mı.
 * decoder: alfası ayrı akışta duran WebM'de alfayı da çözen çözücü (ffmpeg'in varsayılanı alfayı atar).
 */
export async function probeFull(file) {
  const j = JSON.parse((await run('ffprobe', ['-v', 'error', '-count_packets', '-show_entries',
    'stream=codec_type,codec_name,width,height,r_frame_rate,avg_frame_rate,pix_fmt,color_space,color_range,nb_read_packets:stream_tags=alpha_mode:format=duration', '-of', 'json', file], { timeoutMs: 60000 })).toString());
  const v = j.streams?.find((s) => s.codec_type === 'video') ?? {};
  const a = j.streams?.find((s) => s.codec_type === 'audio');
  const rate = (t) => { const [n, d] = String(t ?? '').split('/').map(Number); return n > 0 && d > 0 ? n / d : 0; };
  let fps = rate(v.r_frame_rate);
  if (!(fps > 0 && fps <= 120)) fps = rate(v.avg_frame_rate) || 25;
  const frames = Number(v.nb_read_packets) || 0;
  const duration = Number(j.format?.duration) || (frames ? frames / fps : 0);
  const known = (x) => (x && x !== 'unknown' && x !== 'unspecified' && x !== 'reserved' ? x : null);
  const vpx = v.codec_name === 'vp8' || v.codec_name === 'vp9';
  const alpha = vpx ? String(v.tags?.alpha_mode ?? v.tags?.ALPHA_MODE ?? '') === '1' : /^(rgba|bgra|argb|abgr|gbrap|yuva|ya8|pal8)/.test(v.pix_fmt ?? '');
  return {
    w: v.width | 0, h: v.height | 0, fps, frames, duration, codec: v.codec_name ?? '', space: known(v.color_space), range: known(v.color_range),
    audio: a?.codec_name ?? null, alpha, decoder: alpha && vpx ? (v.codec_name === 'vp8' ? 'libvpx' : 'libvpx-vp9') : null,
  };
}

/** VAP videodan bir kareyi şeffaf PNG ikon yapar. rgb / mask: [x, y, w, h] (renk ve maske bölgeleri); at: sürenin neresi (0-1). */
export async function iconFromRects(file, info, rgb, mask, at = 0.55) {
  const t = info.duration > 0 ? info.duration * at : 1;
  const sw = Math.min(360, rgb[2]) & ~1;
  const sh = Math.max(2, Math.round((rgb[3] * sw) / rgb[2]) & ~1);
  const raw = await run('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-filter_complex',
    `[0:v]split[x][y];[x]crop=${rgb[2]}:${rgb[3]}:${rgb[0]}:${rgb[1]},scale=${sw}:${sh},format=rgb24[c];`
    + `[y]crop=${mask[2]}:${mask[3]}:${mask[0]}:${mask[1]},scale=${sw}:${sh},format=gray[a];[c][a]alphamerge,format=rgba,unpremultiply=inplace=1[o]`,
    '-map', '[o]', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { timeoutMs: 60000 });
  if (raw.length !== sw * sh * 4) return null;
  // içeriğin kutusu
  let x0 = sw; let y0 = sh; let x1 = -1; let y1 = -1;
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      if (raw[(y * sw + x) * 4 + 3] > 20) {
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null; // tamamen boş kare
  const cw = (x1 - x0 + 1); const ch = (y1 - y0 + 1);
  return run('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${sw}x${sh}`, '-i', '-',
    '-vf', `crop=${cw}:${ch}:${x0}:${y0},scale=256:256:force_original_aspect_ratio=decrease,pad=256:256:(ow-iw)/2:(oh-ih)/2:color=black@0`,
    '-frames:v', '1', '-f', 'image2', '-c:v', 'png', '-'], { input: raw, timeoutMs: 60000 });
}

// Aynı anda tek video işlenir (sunucuda ses sunucusu da çalışıyor; işlemciyi boğmasın).
let chain = Promise.resolve();
/**
 * Ağır medya işlerini (ffmpeg) sırayla çalıştırır. Medya bütçesi de aynı sırayı kullanır. İşler düşük işlemci önceliğiyle yürür:
 * makine meşgulken oda olayları, mesajlar ve istekler önce işlenir. background: kimsenin beklemediği bakım işi (en düşük öncelik,
 * kodlamada tek iş parçacığı).
 */
export function heavy(fn, { background = false } = {}) {
  const share = background ? { nice: 19, threads: 1 } : { nice: 10, threads: 2 };
  const p = chain.then(() => job.run(share, fn));
  chain = p.catch(() => {});
  return p;
}
// Kullanıcıların yüklediği görseller için ayrı, küçük bir sıra: her yükleme kendi ffmpeg'ini başlatınca birkaç dev görsel
// sunucunun belleğini doldurabiliyordu. En çok LIGHT_MAX iş çalışır, LIGHT_WAIT iş bekler; fazlası 429 ile geri çevrilir.
const LIGHT_MAX = 2;
const LIGHT_WAIT = 50;
let lightActive = 0;
const lightQueue = [];
export async function light(fn) {
  if (lightActive < LIGHT_MAX) lightActive += 1;
  else {
    if (lightQueue.length >= LIGHT_WAIT) throw fail('Sunucu şu anda yoğun. Lütfen birazdan tekrar deneyin.', 429);
    await new Promise((r) => { lightQueue.push(r); }); // biten iş yerini sıradakine devreder
  }
  try {
    return await fn();
  } finally {
    const next = lightQueue.shift();
    if (next) next(); else lightActive -= 1;
  }
}
/**
 * Görseli tam olarak [w]x[h] boyutuna getirir (oranı korur, taşan kısmı ortadan kırpar: "cover"). Hareketli dosyada ilk kare.
 * Önce webp, olmazsa jpeg üretir. ffmpeg yoksa null döner.
 */
export async function fitImage(buf, w, h, { quality = 82 } = {}) {
  if (!(await ffmpegAvailable())) return null;
  const src = ['-v', 'error', '-threads', '1', '-max_pixels', '25000000'];
  return light(() => withTemp(buf, 'img', async (file) => {
    const vf = `scale=${w}:${h}:force_original_aspect_ratio=increase:flags=lanczos,crop=${w}:${h}`;
    try {
      const out = await run('ffmpeg', [...src, '-i', file, '-vf', vf, '-frames:v', '1', '-c:v', 'libwebp', '-quality', String(quality), '-f', 'webp', 'pipe:1'], { timeoutMs: 60000 });
      if (out.length) return { buf: out, mime: 'image/webp', ext: 'webp' };
    } catch { /* libwebp yoksa jpeg */ }
    const out = await run('ffmpeg', [...src, '-i', file, '-vf', vf, '-frames:v', '1', '-c:v', 'mjpeg', '-q:v', '3', '-f', 'image2pipe', 'pipe:1'], { timeoutMs: 60000 });
    return out.length ? { buf: out, mime: 'image/jpeg', ext: 'jpg' } : null;
  }));
}
