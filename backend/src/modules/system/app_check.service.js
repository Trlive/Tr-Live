// Uygulama özgünlük denetimi: değiştirilip yeniden imzalanmış kopyanın oturumunu kapatır. Kurallar: app_check.rules.js.
//
// Uygulama oturum açıkken POST /api/me/app-check gönderir (özgün bulunduysa haftada, değilse günde bir). Google bağlantısı için ek ayar yoktur: bildirimlerde
// kullanılan iki Firebase dosyası (FIREBASE_SERVICE_ACCOUNT, FIREBASE_GOOGLE_SERVICES) yeter; yalnız Play Console'da
// "Play Integrity API" bölümünden aynı Google projesi bağlanmış olmalıdır (docs/GOOGLE_PLAY_YAYIN.md). Bağlı değilse ya da
// Google cevap vermezse sonuç "belirsiz" olur ve kimse engellenmez.
import { query } from '../../infrastructure/database/database.js';
import { log } from '../../infrastructure/observability/log.js';
import { SCOPE_INTEGRITY, dropGoogleToken, googleToken } from '../../shared/utils/google_service_account.js';
import { firebaseAccount, pushClientConfig } from '../../shared/utils/firebase_config.js';
import { compareVersions } from './app_config.service.js';
import { DIRECT_SIGNERS, PACKAGE, fromPlay, isResigned, judgeGoogle, signerList } from './app_check.rules.js';

const DECODE = `https://playintegrity.googleapis.com/v1/${PACKAGE}:decodeIntegrityToken`;

/** Telefondan gelen belgeyi Google'a çözdürür (belgeyi yalnız Google açabilir). */
export async function decode(token) {
  const sa = firebaseAccount();
  const r = await fetch(DECODE, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await googleToken(sa, SCOPE_INTEGRITY)}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ integrityToken: token }),
    signal: AbortSignal.timeout(10000),
  });
  const j = await r.json().catch(() => ({}));
  if (r.ok) return j.tokenPayloadExternal;
  if (r.status === 401) dropGoogleToken(sa, SCOPE_INTEGRITY);
  log.warn('app_check_google_failed', { status: r.status, error: String(j.error?.message ?? '').slice(0, 300) });
  throw new Error(`Google ${r.status} ${j.error?.status ?? ''}`.trim());
}

let known = { list: [], at: 0 };
/** Bilinen gerçek Play imzaları (dakikada bir okunur). Veritabanına ulaşılamazsa son bilinen liste sürer. */
export async function playSigners() {
  if (Date.now() - known.at > 60e3) {
    known.at = Date.now();
    try { known.list = (await query('SELECT sha256 FROM app_signers ORDER BY created_at')).rows.map((r) => r.sha256); } catch { /* son bilinen */ }
  }
  return known.list;
}
export function clearSignerCache() { known = { list: [], at: 0 }; }

async function learn(signers, source) {
  const list = await playSigners();
  if (signers.every((s) => list.includes(s))) return;
  const r = await query(
    `INSERT INTO app_signers(sha256, source) SELECT unnest($1::text[]), $2 ON CONFLICT DO NOTHING RETURNING sha256`, [signers, source]);
  if (!r.rowCount) return;
  known.at = 0;
  log.info('app_signer_learned', { source, signers: r.rows.map((x) => x.sha256) });
}

/** Uygulamaya giden (gizli olmayan) bilgi: Google proje numarası ve kopyanın kendi kendini tanıması için bilinen imzalar. */
export async function appCheckConfig() {
  const play = await playSigners();
  return { project: pushClientConfig()?.senderId ?? null, signers: play.length ? [...DIRECT_SIGNERS, ...play] : [] };
}

const clip = (v, n) => (typeof v === 'string' ? v.slice(0, n) : null);

/** Uygulamanın bildirdiklerinden sonuç: 'ok' | 'modified' | 'unknown'. Sonuç cihaz oturumuna yazılır. Oturumu çağıran kapatır. */
export async function checkApp(user, body, channel) {
  const phone = { signers: signerList(body?.signers), pkg: clip(body?.pkg, 120), installer: clip(body?.installer, 120) };
  // İşletme sahibi uygulamayı Play'den kurmuşsa telefonundaki imza gerçek Play imzasıdır.
  if (user.is_owner && channel === 'play' && fromPlay(phone) && phone.signers.length) await learn(phone.signers, 'owner');
  const token = clip(body?.token, 60000);
  let r = { state: 'unknown', note: (clip(body?.note, 60) ?? '').replace(/[^\p{L}\p{N} .:_-]/gu, '') || 'belge yok' };
  if (token && pushClientConfig()) {
    try {
      r = judgeGoogle(await decode(token), { userId: user.id, play: await playSigners() });
      if (r.learned) await learn(r.signers, 'google');
    } catch (e) { r.note = String(e.message).slice(0, 60); }
  }
  if (r.state === 'unknown' && isResigned({ ...phone, play: await playSigners() })) r = { state: 'modified', note: 'imza' };
  if (user.session_id) {
    await query(`UPDATE user_sessions SET app_check = $2, app_check_note = $3, app_check_at = NOW() WHERE id = $1`, [user.session_id, r.state, r.note]);
  }
  return r;
}

/** Denetimi gönderen ilk uygulama sürümü. */
const SINCE = '2.194.0';

/** Yönetim paneli: bağlantı çalışıyor mu, hangi imzalar biliniyor, son 24 saatte ne görüldü. */
export async function appCheckStatus() {
  const [signers, day, quiet] = await Promise.all([
    query('SELECT sha256, source, created_at FROM app_signers ORDER BY created_at'),
    query(
      `SELECT app_check AS state, app_check_note AS note, COUNT(*)::int AS n FROM user_sessions
       WHERE app_check_at > NOW() - INTERVAL '24 hours' GROUP BY 1, 2 ORDER BY 3 DESC`),
    // Yeni sürüm açılışta denetimi gönderir. Göndermeyen oturumlar artıyorsa denetimi sökülmüş bir kopya dolaşıyor olabilir.
    query(
      `SELECT app_version AS v, COUNT(*)::int AS n FROM user_sessions
       WHERE platform = 'android' AND app_check_at IS NULL AND revoked_at IS NULL
         AND last_used_at BETWEEN NOW() - INTERVAL '24 hours' AND NOW() - INTERVAL '10 minutes' GROUP BY 1`),
  ]);
  const sum = (f) => day.rows.filter(f).reduce((a, x) => a + x.n, 0);
  return {
    projectId: pushClientConfig()?.projectId ?? null,
    signers: signers.rows.map((x) => ({ sha256: x.sha256, source: x.source, at: x.created_at })),
    day: {
      ok: sum((x) => x.state === 'ok'), modified: sum((x) => x.state === 'modified'), unknown: sum((x) => x.state === 'unknown'),
      google: sum((x) => x.note === 'google'), silent: quiet.rows.filter((x) => compareVersions(x.v, SINCE) >= 0).reduce((a, x) => a + x.n, 0),
      reasons: day.rows.filter((x) => x.state === 'unknown').slice(0, 5).map((x) => ({ note: x.note, n: x.n })),
    },
  };
}
