// Uygulama kapalıyken telefon bildirimi: Firebase Cloud Messaging (HTTP v1; ücretsiz, ek paket yok).
//
// Ayarlar (sunucu paneli): FIREBASE_SERVICE_ACCOUNT (gizli; Firebase → Hizmet hesapları → yeni özel anahtar) ve
// FIREBASE_GOOGLE_SERVICES (google-services.json; gizli değildir, uygulamaya /api/app/config ile gider). İkisi birden
// yoksa hiçbir şey gönderilmez ve uygulama eskisi gibi çalışır (açıkken soket, kapalıyken gelenler açılınca).
//
// Uygulama ön plandayken Android bu bildirimi göstermez (soket gösterir); arka planda / kapalıyken sistem gösterir.
// Jeton cihaz oturumuna bağlıdır: çıkış yapılan, kapatılan ya da süresi dolan oturuma bildirim gitmez.
import { query } from '../../infrastructure/database/database.js';
import { log } from '../../infrastructure/observability/log.js';
import { serviceJwt, SCOPE_FCM } from '../../shared/utils/google_service_account.js';
import { firebaseAccount, pushClientConfig } from '../../shared/utils/firebase_config.js';

const TOPIC_ALL = 'duyuru';
const PARALLEL = 20;

let lastError = null;
let cached = { token: null, until: 0 };
async function accessToken() {
  if (cached.token && Date.now() < cached.until) return cached.token;
  const sa = firebaseAccount();
  const r = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: serviceJwt(sa, undefined, SCOPE_FCM) }),
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`Google girişi başarısız (${r.status} ${j.error ?? ''})`.trim());
  cached = { token: j.access_token, until: Date.now() + (Number(j.expires_in ?? 3600) - 120) * 1000 };
  return cached.token;
}

/** FCM iletisi (saf). target: { token } ya da { topic }. */
export function buildMessage(target, n) {
  return {
    message: {
      ...target,
      notification: { title: n.title, body: n.body },
      data: { kind: String(n.kind), data: JSON.stringify(n.data ?? {}) },
      android: {
        priority: 'HIGH', ttl: `${n.ttlSec ?? 86400}s`,
        notification: { channel_id: n.channel ?? 'trlive_social', ...(n.tag ? { tag: String(n.tag) } : {}) },
      },
    },
  };
}

/** Yanıt, jetonun artık geçersiz olduğunu mu söylüyor (uygulama silinmiş)? Yalnız kesin kodlar: ayar hatası jeton sildirmez. */
export function isDeadToken(status, body) {
  const codes = (body?.error?.details ?? []).map((d) => d?.errorCode);
  return status === 404 && codes.includes('UNREGISTERED');
}

async function send(projectId, target, n) {
  for (let attempt = 0; ; attempt += 1) {
    const r = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(buildMessage(target, n)),
      signal: AbortSignal.timeout(15000),
    });
    if (r.ok) { await r.arrayBuffer().catch(() => {}); lastError = null; return; }
    const j = await r.json().catch(() => ({}));
    if (target.token && isDeadToken(r.status, j)) {
      await query(`DELETE FROM push_tokens WHERE token = $1`, [target.token]);
      return;
    }
    if (r.status === 401) cached = { token: null, until: 0 };
    if (attempt === 0 && (r.status === 401 || r.status === 429 || r.status >= 500)) {
      await new Promise((ok) => { setTimeout(ok, r.status === 401 ? 0 : 1500); });
      continue;
    }
    throw new Error(`FCM ${r.status} ${j.error?.status ?? ''}`.trim());
  }
}

function failed(e) {
  lastError = { message: String(e.message).slice(0, 200), at: new Date().toISOString() };
  log.warn('fcm_send_failed', { error: e.message });
}

/** Kişilerin açık oturumlu telefonlarına gönderir. items: [{ userId, title, body, kind, data, tag?, ttlSec?, channel? }]. Hata fırlatmaz. */
export async function pushToUsers(items) {
  const cfg = pushClientConfig();
  if (!cfg || !items.length) return;
  try {
    const byUser = new Map(items.map((i) => [String(i.userId), i]));
    const r = await query(
      `SELECT t.token, t.user_id FROM push_tokens t
         JOIN user_sessions s ON s.id = t.session_id AND s.user_id = t.user_id AND s.revoked_at IS NULL AND s.expires_at > NOW()
         JOIN users u ON u.id = t.user_id AND u.account_status = 'active'
        WHERE t.user_id = ANY($1::uuid[])`,
      [[...byUser.keys()]],
    );
    const queue = r.rows;
    const worker = async () => {
      for (let row = queue.pop(); row; row = queue.pop()) {
        try { await send(cfg.projectId, { token: row.token }, byUser.get(String(row.user_id))); } catch (e) { failed(e); }
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, worker));
  } catch (e) { failed(e); }
}

/** Duyuru (yönetim bildirimi, etkinlik / ekip / ödül kartı): konuya abone bütün telefonlara tek istek. Hata fırlatmaz.
 *  channel: dokununca açılacak resmî kanal (team | event | reward); yoksa yalnız uygulama açılır. */
export async function pushToAll({ id, title, body, channel = null }) {
  const cfg = pushClientConfig();
  if (!cfg) return;
  try {
    await send(cfg.projectId, { topic: TOPIC_ALL }, { title, body: String(body).slice(0, 300), kind: 'announce', data: channel ? { channel } : {}, tag: `duyuru-${id}`, channel: 'trlive_announce' });
  } catch (e) { failed(e); }
}

/** Telefonun jetonunu bu cihaz oturumuna bağlar (aynı telefonda hesap değişirse jeton yeni hesaba geçer). */
export async function savePushToken(userId, sessionId, token) {
  await query(
    `INSERT INTO push_tokens(token, user_id, session_id) VALUES($1, $2, $3)
     ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, session_id = EXCLUDED.session_id, updated_at = NOW()`,
    [token, userId, sessionId],
  );
  // Bir telefonda (oturumda) tek jeton tutulur: jeton değişince eskisi birikmesin.
  await query(`DELETE FROM push_tokens WHERE session_id = $1 AND token <> $2`, [sessionId, token]);
}

/** Yönetim ekranı: kapalı telefona bildirim çalışıyor mu. */
export async function pushStatus() {
  const n = (await query(`SELECT COUNT(*)::int AS n FROM push_tokens t JOIN user_sessions s ON s.id = t.session_id AND s.revoked_at IS NULL AND s.expires_at > NOW()`)).rows[0].n;
  return { configured: Boolean(pushClientConfig()), phones: n, lastError };
}

/** Kapanmış oturumların jetonları silinir (bildirim temizliğiyle birlikte günde bir). */
export const purgePushTokens = () => query(
  `DELETE FROM push_tokens t USING user_sessions s WHERE s.id = t.session_id AND (s.revoked_at IS NOT NULL OR s.expires_at <= NOW())`,
);
