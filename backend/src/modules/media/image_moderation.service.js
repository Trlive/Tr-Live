// Kullanıcı görsellerinde müstehcenlik denetimi (profil/kapak fotoğrafı, hareketli profil fotoğrafı, oda kapağı,
// an paylaşımı, aile logosu, özel mesaj görseli). Tamamen kendi sunucumuzda çalışır; görsel dışarı gönderilmez.
//
// Akış: ffmpeg görseli 224x224 RGB karelere çevirir (hareketli görselde tamamına yayılmış en çok 8 kare; moderation_frames.js) → ayrı iş parçacığındaki
// MobileNetV2 modeli her kareye 5 sınıf olasılığı verir → en kötü kareye göre karar:
//   * reject  — açık müstehcen: görsel SAKLANMAZ, kullanıcıya "uygun değil" denir, deneme kaydedilir.
//   * review  — çıplaklık şüphesi: görsel saklanır ama yalnız yükleyen kişi ve yetkililer görür (media_files.meta.mod =
//               'pending'); Yönetim → Fotoğraf İnceleme'de onaylanır ya da kaldırılır. Açık giyim (mayo, dekolte) tek
//               başına şüphe SAYILMAZ (sahip kararı, 2.198.0).
//   * ok      — normal: kimseye sorulmadan yayına girer.
// Tarama yapılamazsa görsel bekler; image_rescan.service.js dakikada bir yeniden dener ve temiz çıkanı kendisi onaylar.
// 24 saatte 3 reddedilen deneme: o hesabın görsel yüklemesi 24 saat kapanır.
// Model kişinin yaşını anlayamaz; "reşit olmayan" şikâyetleri insan incelemesinde kalır.
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { light } from './media_tools.service.js';
import { decodeFrames } from './moderation_frames.js';
import { query } from '../../infrastructure/database/database.js';
import { fail } from '../../shared/errors/http.js';
import { log } from '../../infrastructure/observability/log.js';

const SCAN_TIMEOUT_MS = 15000;
const COLD_TIMEOUT_MS = 45000; // model daha belleğe alınmamışken ilk tarama uzun sürebilir
export const STRIKE_LIMIT = 3;
// Yetkililerin yüklediği duyuru görselleri denetlenmez.
const EXEMPT_PURPOSES = new Set(['banner', 'announcement']);

export const REJECT_MESSAGE = 'Bu fotoğraf topluluk kurallarına uygun değil. Lütfen başka bir fotoğraf seçin.';
export const LOCK_MESSAGE = 'Uygunsuz fotoğraf denemeleri nedeniyle fotoğraf yükleme 24 saat kapalı.';

/** Kare puanlarından karar. Eşikler: açık içerikte kaçırmamak ile masum fotoğrafı reddetmemek arasında denge. */
export function verdictFor(frames) {
  let porn = 0, hentai = 0, explicit = 0;
  for (const f of frames) {
    porn = Math.max(porn, f.porn ?? 0);
    hentai = Math.max(hentai, f.hentai ?? 0);
    explicit = Math.max(explicit, (f.porn ?? 0) + (f.hentai ?? 0));
  }
  if (porn >= 0.75 || hentai >= 0.8 || explicit >= 0.85) return 'reject';
  if (porn >= 0.35 || hentai >= 0.45 || explicit >= 0.5) return 'review';
  return 'ok';
}

/** En kötü karenin puanları (kayıt ve panel için). */
export function worstFrame(frames) {
  return frames.reduce((a, f) => (((f.porn ?? 0) + (f.hentai ?? 0) + (f.sexy ?? 0) / 2) > ((a.porn ?? 0) + (a.hentai ?? 0) + (a.sexy ?? 0) / 2) ? f : a), frames[0] ?? {});
}

// ---- Sınıflandırıcı iş parçacığı ----
let worker = null;
let warm = false; // bu iş parçacığı en az bir kez sonuç verdi mi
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
    if (!error) warm = true;
    if (error) w.reject(new Error(error)); else w.resolve(scores);
  });
  const down = (e) => {
    worker = null; warm = false;
    for (const [, w] of waiting) { clearTimeout(w.timer); w.reject(e instanceof Error ? e : new Error('sınıflandırıcı kapandı')); }
    waiting.clear();
  };
  worker.on('error', down);
  worker.on('exit', (code) => { if (code !== 0) down(new Error(`sınıflandırıcı çıktı: ${code}`)); else { worker = null; warm = false; } });
  // Dinleyiciler bağlandıktan SONRA: 'message' dinleyicisi iş parçacığını yeniden bağlar; süreç onu beklemesin.
  worker.unref();
  return worker;
}

export function classifyFrames(frames, n) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => { waiting.delete(id); reject(new Error('sınıflandırma zaman aşımı')); }, warm ? SCAN_TIMEOUT_MS : COLD_TIMEOUT_MS);
    waiting.set(id, { resolve, reject, timer });
    const copy = new Uint8Array(frames); // aktarılabilir kopya (Buffer havuzunu taşımamak için)
    getWorker().postMessage({ id, frames: copy.buffer, n }, [copy.buffer]);
  });
}

let ffmpegMissingLogged = false;
// Yönetim ekranında gösterilir: tarayıcı son denemede çalıştı mı? (ffmpeg yoksa / model yüklenemediyse uyarı çıkar)
let scannerState = { ok: null, reason: null, detail: null, at: null };
export const scannerStatus = () => ({ ...scannerState });
const errText = (e) => String(e?.message ?? e).replace(/\s+/g, ' ').trim().slice(0, 200);
const mark = (ok, reason = null, e = null) => { scannerState = { ok, reason, detail: e ? errText(e) : null, at: new Date().toISOString() }; };
// Yalnız testler: gerçek müstehcen görsel kullanmadan reddetme/inceleme yollarını sınamak için sınıflandırıcı yerine geçer.
let testScorer = null;
export function setScorerForTest(fn) { testScorer = fn; }

/** Çöz + sınıflandır. Aynı anda en çok birkaç görsel işlenir (light); sıra dolmuşsa 429. */
const scanFrames = (buf) => light(async () => {
  const { frames, n } = await decodeFrames(buf);
  return classifyFrames(frames, n);
});

/**
 * Bütün karelerin puanları. Geçici bir hatada (yoğun makine, yeni açılan iş parçacığı) bir kez daha dener.
 * ffmpeg yoksa (ENOENT) ya da sıra doluysa (429) yinelemenin faydası yoktur.
 */
export async function scanImage(buf) {
  if (testScorer) return testScorer(buf);
  let scores;
  try { scores = await scanFrames(buf); } catch (e) {
    if (e?.status || e?.code === 'ENOENT') throw e;
    scores = await scanFrames(buf);
  }
  mark(true);
  return scores;
}

/**
 * Sunucu açılınca bir kez: tarayıcı gerçekten çalışıyor mu, model belleğe alındı mı? Sonuç yönetim ekranında görünür.
 * (Aralık 2026'da sunucu imajındaki ffmpeg 9 bir seçeneği kaldırdı; hiçbir fotoğraf taranamadı ve hepsi sessizce incelemeye düştü.)
 */
export async function scannerSelfTest() {
  // 8x8 gri PNG
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAAAAADhZOFXAAAADklEQVR4nGNogAIGyhgAgIQgAQ2AJGEAAAAASUVORK5CYII=', 'base64');
  try { await scanImage(png); } catch (e) {
    if (e?.status) return scannerStatus(); // sıra dolu: tarayıcı çalışıyor
    mark(false, e?.code === 'ENOENT' ? 'ffmpeg_missing' : 'scan_failed', e);
    log.error('image_scanner_down', { message: scannerState.detail });
  }
  return scannerStatus();
}

/** Görselin en kötü karesinin puanları (veritabanına yazmaz; canlı yayın karesi için). Çözülemezse hata fırlatır. */
export async function scoreImage(buf) {
  return worstFrame(await scanImage(buf));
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
    scores = await scanImage(buf);
  } catch (e) {
    if (e?.status) throw e; // sıra dolu: görsel saklanmaz, kullanıcı birazdan yeniden dener
    if (!testScorer) mark(false, e?.code === 'ENOENT' ? 'ffmpeg_missing' : 'scan_failed', e);
    if (e?.code === 'ENOENT') {
      // Sunucuda ffmpeg yoksa denetim yapılamaz; her fotoğrafı gizlemek uygulamayı kullanılmaz yapardı.
      if (!ffmpegMissingLogged) { ffmpegMissingLogged = true; log.error('image_moderation_off', { message: 'ffmpeg bulunamadı' }); }
      return { mod: null };
    }
    log.error('image_moderation_scan_failed', { purpose, message: errText(e) });
    return { mod: 'pending', scores: null, reason: 'scan_failed', error: errText(e) };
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
export async function recordPending(c, { userId, purpose, mediaId, url, scores, reason, error }) {
  await (c ?? { query }).query(
    `INSERT INTO image_moderation(user_id, purpose, verdict, media_id, url, scores, reason, scan_error) VALUES($1,$2,'pending',$3,$4,$5,$6,$7)`,
    [userId, purpose, mediaId, url, scores ? JSON.stringify(scores) : null, reason ?? 'model', error ?? null],
  );
}
