// Kullanıcı görsellerinde müstehcenlik denetimi (profil/kapak fotoğrafı, hareketli profil fotoğrafı, oda kapağı,
// an paylaşımı, aile logosu, özel mesaj görseli). Tamamen kendi sunucumuzda çalışır; görsel dışarı gönderilmez.
//
// Akış: ffmpeg görseli 224x224 RGB karelere çevirir (hareketli görselde en fazla 4 kare) → ayrı iş parçacığındaki
// MobileNetV2 modeli her kareye 5 sınıf olasılığı verir → en kötü kareye göre karar:
//   * reject  — açık müstehcen: görsel SAKLANMAZ, kullanıcıya "uygun değil" denir, deneme kaydedilir.
//   * review  — emin olunamayan: görsel saklanır ama yalnız yükleyen kişi ve yetkililer görür (media_files.meta.mod =
//               'pending'); Yönetim → Fotoğraf İnceleme'de onaylanır ya da kaldırılır.
//   * ok      — normal.
// 24 saatte 3 reddedilen deneme: o hesabın görsel yüklemesi 24 saat kapanır.
// Model kişinin yaşını anlayamaz; "reşit olmayan" şikâyetleri insan incelemesinde kalır.
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { run } from './media_tools.service.js';
import { query } from '../../infrastructure/database/database.js';
import { fail } from '../../shared/errors/http.js';
import { log } from '../../infrastructure/observability/log.js';

const SIZE = 224;
const MAX_FRAMES = 4;
const SCAN_TIMEOUT_MS = 15000;
export const STRIKE_LIMIT = 3;
// Yetkililerin yüklediği duyuru görselleri denetlenmez.
const EXEMPT_PURPOSES = new Set(['banner', 'announcement']);

export const REJECT_MESSAGE = 'Bu fotoğraf topluluk kurallarına uygun değil. Lütfen başka bir fotoğraf seçin.';
export const LOCK_MESSAGE = 'Uygunsuz fotoğraf denemeleri nedeniyle fotoğraf yükleme 24 saat kapalı.';

/** Kare puanlarından karar. Eşikler: açık içerikte kaçırmamak ile masum fotoğrafı reddetmemek arasında denge. */
export function verdictFor(frames) {
  let porn = 0, hentai = 0, sexy = 0, explicit = 0;
  for (const f of frames) {
    porn = Math.max(porn, f.porn ?? 0);
    hentai = Math.max(hentai, f.hentai ?? 0);
    sexy = Math.max(sexy, f.sexy ?? 0);
    explicit = Math.max(explicit, (f.porn ?? 0) + (f.hentai ?? 0));
  }
  if (porn >= 0.75 || hentai >= 0.8 || explicit >= 0.85) return 'reject';
  if (porn >= 0.35 || hentai >= 0.45 || explicit >= 0.5 || sexy >= 0.85) return 'review';
  return 'ok';
}

/** En kötü karenin puanları (kayıt ve panel için). */
export function worstFrame(frames) {
  return frames.reduce((a, f) => (((f.porn ?? 0) + (f.hentai ?? 0) + (f.sexy ?? 0) / 2) > ((a.porn ?? 0) + (a.hentai ?? 0) + (a.sexy ?? 0) / 2) ? f : a), frames[0] ?? {});
}

// ---- Görseli karelere çevir (ffmpeg) ----
export async function decodeFrames(buf) {
  const raw = await run('ffmpeg', ['-v', 'error', '-i', 'pipe:0',
    '-vf', `select='eq(n\\,0)+not(mod(n\\,15))',scale=${SIZE}:${SIZE}:flags=bilinear`, '-vsync', '0',
    '-frames:v', String(MAX_FRAMES), '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { input: buf, timeoutMs: SCAN_TIMEOUT_MS });
  const per = SIZE * SIZE * 3;
  const n = Math.floor(raw.length / per);
  if (n < 1) throw new Error('görsel çözülemedi');
  return { frames: raw.subarray(0, n * per), n };
}

// ---- Sınıflandırıcı iş parçacığı ----
let worker = null;
let seq = 0;
const waiting = new Map();
function getWorker() {
  if (worker) return worker;
  worker = new Worker(fileURLToPath(new URL('./nsfw_worker.js', import.meta.url)));
  worker.on('message', ({ id, scores, error }) => {
    const w = waiting.get(id);
    if (!w) return;
    waiting.delete(id);
    clearTimeout(w.timer);
    if (error) w.reject(new Error(error)); else w.resolve(scores);
  });
  const down = (e) => {
    worker = null;
    for (const [, w] of waiting) { clearTimeout(w.timer); w.reject(e instanceof Error ? e : new Error('sınıflandırıcı kapandı')); }
    waiting.clear();
  };
  worker.on('error', down);
  worker.on('exit', (code) => { if (code !== 0) down(new Error(`sınıflandırıcı çıktı: ${code}`)); else worker = null; });
  // Dinleyiciler bağlandıktan SONRA: 'message' dinleyicisi iş parçacığını yeniden bağlar; süreç onu beklemesin.
  worker.unref();
  return worker;
}

export function classifyFrames(frames, n) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => { waiting.delete(id); reject(new Error('sınıflandırma zaman aşımı')); }, SCAN_TIMEOUT_MS);
    waiting.set(id, { resolve, reject, timer });
    const copy = new Uint8Array(frames); // aktarılabilir kopya (Buffer havuzunu taşımamak için)
    getWorker().postMessage({ id, frames: copy.buffer, n }, [copy.buffer]);
  });
}

let ffmpegMissingLogged = false;
// Yönetim ekranında gösterilir: tarayıcı son denemede çalıştı mı? (ffmpeg yoksa / model yüklenemediyse uyarı çıkar)
let scannerState = { ok: null, reason: null, at: null };
export const scannerStatus = () => ({ ...scannerState });
const mark = (ok, reason = null) => { scannerState = { ok, reason, at: new Date().toISOString() }; };
// Yalnız testler: gerçek müstehcen görsel kullanmadan reddetme/inceleme yollarını sınamak için sınıflandırıcı yerine geçer.
let testScorer = null;
export function setScorerForTest(fn) { testScorer = fn; }

/** Görselin en kötü karesinin puanları (veritabanına yazmaz; canlı yayın karesi için). Çözülemezse hata fırlatır. */
export async function scoreImage(buf) {
  if (testScorer) return worstFrame(await testScorer(buf));
  const { frames, n } = await decodeFrames(buf);
  const scores = worstFrame(await classifyFrames(frames, n));
  mark(true);
  return scores;
}

/**
 * Görseli denetler. Açık müstehcense hata fırlatır (görsel saklanmamalı). Aksi hâlde { mod } döner:
 * mod = 'pending' ise görsel saklanırken meta.mod = 'pending' yazılmalı ve recordPending çağrılmalı.
 */
export async function screenImage(buf, { userId, purpose }) {
  if (!userId || EXEMPT_PURPOSES.has(purpose)) return { mod: null };
  const strikes = (await query(
    `SELECT COUNT(*)::int AS n FROM image_moderation WHERE user_id = $1 AND verdict = 'rejected' AND created_at > NOW() - INTERVAL '24 hours'`,
    [userId],
  )).rows[0].n;
  if (strikes >= STRIKE_LIMIT) throw fail(LOCK_MESSAGE, 429);
  let scores;
  try {
    if (testScorer) scores = await testScorer(buf);
    else {
      const { frames, n } = await decodeFrames(buf);
      scores = await classifyFrames(frames, n);
      mark(true);
    }
  } catch (e) {
    if (!testScorer) mark(false, e?.code === 'ENOENT' ? 'ffmpeg_missing' : 'scan_failed');
    if (e?.code === 'ENOENT') {
      // Sunucuda ffmpeg yoksa denetim yapılamaz; her fotoğrafı gizlemek uygulamayı kullanılmaz yapardı.
      if (!ffmpegMissingLogged) { ffmpegMissingLogged = true; log.error('image_moderation_off', { message: 'ffmpeg bulunamadı' }); }
      return { mod: null };
    }
    log.error('image_moderation_scan_failed', { purpose, message: String(e?.message ?? e).slice(0, 200) });
    return { mod: 'pending', scores: null, reason: 'scan_failed' };
  }
  const verdict = verdictFor(scores);
  const worst = worstFrame(scores);
  if (verdict === 'reject') {
    await query(
      `INSERT INTO image_moderation(user_id, purpose, verdict, scores, reason) VALUES($1,$2,'rejected',$3,'model')`,
      [userId, purpose, JSON.stringify(worst)],
    );
    throw fail(REJECT_MESSAGE, 422);
  }
  return verdict === 'review' ? { mod: 'pending', scores: worst, reason: 'model' } : { mod: null, scores: worst };
}

/** İncelemeye düşen görseli sıraya yazar. */
export async function recordPending(c, { userId, purpose, mediaId, url, scores, reason }) {
  await (c ?? { query }).query(
    `INSERT INTO image_moderation(user_id, purpose, verdict, media_id, url, scores, reason) VALUES($1,$2,'pending',$3,$4,$5,$6)`,
    [userId, purpose, mediaId, url, scores ? JSON.stringify(scores) : null, reason ?? 'model'],
  );
}
