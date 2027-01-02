import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { jwtKey, jwtSecret } from '../../config.js';
import { query } from '../../infrastructure/database/database.js';
import { compareVersions } from '../system/app_config.service.js';
import { log } from '../../infrastructure/observability/log.js';

/// Korumalı medya: hediye animasyonları, çerçeveler, giriş efektleri, rozet/tema gibi YÖNETİCİ varlıkları.
///
/// Sorun (2026-12-19 denetimi, AV-01/AV-02): `/media/<uuid>` kimliksiz sunuluyordu ve `/api/assets/manifest`
/// girişsiz okunabiliyordu; tek komutla bütün hediye/efekt kataloğunun adresi alınıp hepsi indirilebiliyordu.
///
/// Çözüm:
/// - Yönetici varlığı yalnız oturumu olan isteğe verilir: uygulama `Authorization: Bearer` (erişim token'ı) gönderir,
///   aynı alan adındaki yönetim paneli `trl_media` çerezini (HttpOnly, SameSite=Strict, 12 saat) kullanır.
/// - Kullanıcının kendi yüklediği içerik (profil fotoğrafı, gönderi, oda kapağı/teması) eskisi gibi açık kalır.
/// - Depo (R2) açıksa korumalı dosya kalıcı CDN adresi yerine 10 dakikalık imzalı adrese yönlendirilir.
/// - Kullanıcı başına saatlik indirme sınırı + saatlik sayaç tablosu (`media_access_stats`) — toplu çekme izlenir.
///
/// Zorunluluk varsayılan olarak açıktır (panel: Uygulama ayarları → Varlık koruması). 2.182'den eski uygulama bu başlığı
/// göndermez, korumalı görselleri açamaz. Koruma kapatılırsa korumalı dosyaya kimliksiz istekler yalnızca sayılır (denied_would).

export const MEDIA_AUTH_SINCE = '2.182.0';
export const COOKIE = 'trl_media';
export const COOKIE_TTL_S = 12 * 3600;
export const HOURLY_LIMIT = 1500; // bir hesabın saatte indirebileceği korumalı dosya (tüm katalog ön indirmesi ~birkaç yüz)
// Bir hesabın saatte isteyebileceği FARKLI korumalı dosya. Normal kullanıcı aynı birkaç yüz dosyayı görür; bütün kataloğu
// sırayla çeken hesap bunu aşar: istek reddedilir (429), yönetim uyarısı düşer.
export const DISTINCT_LIMIT = 1200;
export const PRESIGN_TTL_S = 600;

// Kullanıcı içeriği: koruma yok (her ekranda, web sayfalarında ve paylaşımlarda görünmesi gerekir).
const USER_PURPOSES = new Set(['avatar_animated', 'room_cover_animated', 'custom_theme', 'custom_theme_thumb', 'room_theme', 'room_theme_thumb']);

/** Satır korumalı mı? kind='upload' kullanıcı yüklemesidir; amaç (purpose) kullanıcı içeriği ise açıktır. */
export function isProtectedRow(row) {
  if (!row) return false;
  if (row.kind === 'upload') return false;
  return !USER_PURPOSES.has(String(row.purpose ?? ''));
}

/// Korumalı medya oturum ister mi? `protectAssets` kapatılmadıkça (varsayılan açık) ya da "en düşük sürüm" 2.182+ iken evet.
export const enforced = (cfg) => cfg?.protectAssets !== false || compareVersions(cfg?.minAppVersion ?? '0.0.0', MEDIA_AUTH_SINCE) >= 0;

const cookieKey = () => crypto.createHash('sha256').update(`trlive-media-cookie-v1:${jwtSecret()}`).digest();

/** Panel çerezi: "<uid>.<exp>.<imza>" — veritabanına gitmeden doğrulanır. */
export function issueCookieToken(uid, now = Date.now()) {
  const exp = Math.floor(now / 1000) + COOKIE_TTL_S;
  const body = `${uid}.${exp}`;
  const sig = crypto.createHmac('sha256', cookieKey()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyCookieToken(tok, now = Date.now()) {
  if (typeof tok !== 'string' || tok.length > 200) return null;
  const parts = tok.split('.');
  if (parts.length !== 3) return null;
  const [uid, expS, sig] = parts;
  if (!/^[0-9a-f-]{36}$/.test(uid) || !/^\d{1,12}$/.test(expS)) return null;
  const want = crypto.createHmac('sha256', cookieKey()).update(`${uid}.${expS}`).digest();
  let got;
  try { got = Buffer.from(sig, 'base64url'); } catch { return null; }
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  if (Number(expS) * 1000 <= now) return null;
  return uid;
}

function readCookie(header, name) {
  if (typeof header !== 'string') return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

/**
 * İsteği yapan hesap (yoksa null). Erişim token'ı yalnız imza + süre ile doğrulanır (veritabanı okunmaz):
 * medya her ekranda yüzlerce kez istenir. Kapatılan oturumun token'ı en fazla kalan süresi (≤1 saat) kadar dosya alabilir.
 */
export function requesterId(req) {
  const h = req.headers.authorization;
  if (typeof h === 'string' && h.startsWith('Bearer ')) {
    try {
      const p = jwt.verify(h.slice(7), jwtKey(), { algorithms: ['HS256'] });
      if (typeof p.sub === 'string') return p.sub;
    } catch { /* geçersiz/süresi dolmuş */ }
  }
  return verifyCookieToken(readCookie(req.headers.cookie, COOKIE));
}

// ---- korumalı mı? (büyük dosyalar bellek önbelleğine girmez; 304 ve ret yolunda veritabanına gitmemek için) ----
const PROT_MAX = 20000;
const protMemo = new Map();
export function rememberProtected(id, prot) {
  protMemo.delete(id);
  protMemo.set(id, prot);
  if (protMemo.size > PROT_MAX) protMemo.delete(protMemo.keys().next().value);
}
export const knownProtected = (id) => (protMemo.has(id) ? protMemo.get(id) : null);

// ---- hız sınırı + sayaç ----
const counters = new Map(); // `${uid}|${hourStart}` -> { uid, hour, hits, denied }
let warned = new Set();
const hourOf = (now) => Math.floor(now / 3_600_000) * 3_600_000;

/** Korumalı dosya isteğini sayar; sınır aşıldıysa false döner (429). [id]: istenen dosyanın kimliği (farklı dosya sayımı için). */
export function countHit(uid, id = null, now = Date.now()) {
  const hour = hourOf(now);
  const k = `${uid}|${hour}`;
  let c = counters.get(k);
  if (!c) counters.set(k, (c = { uid, hour, hits: 0, denied: 0, flushedHits: 0, flushedDenied: 0, seen: new Set() }));
  // Farklı dosya sayısı: tarama bunu hızla şişirir. Bellek sınırı için küme en çok DISTINCT_LIMIT+1 kimlik tutar
  // (eşiği aştığını bilmek yeter; aşıldıktan sonra yeni kimlik eklenmez).
  if (id && c.seen.size <= DISTINCT_LIMIT && !c.seen.has(id)) c.seen.add(id);
  const tooMany = c.hits >= HOURLY_LIMIT || c.seen.size > DISTINCT_LIMIT;
  if (tooMany) {
    c.denied++;
    if (!warned.has(k)) {
      warned.add(k);
      log.warn('media_abuse', { userId: uid, hits: c.hits, distinct: c.seen.size, limit: HOURLY_LIMIT, distinctLimit: DISTINCT_LIMIT });
    }
    return false;
  }
  c.hits++;
  return true;
}

let anonDenied = 0;
let anonWould = 0;
export function countAnon(blocked) { if (blocked) anonDenied++; else anonWould++; }

/** Sayaçları tabloya yazar (dakikada bir). Kayıt kaybı medya sunumunu asla durdurmaz. */
export async function flushCounters(now = Date.now()) {
  const rows = [];
  for (const [k, c] of counters) {
    const dh = c.hits - c.flushedHits;
    const dd = c.denied - c.flushedDenied;
    if (dh || dd) rows.push({ c, dh, dd });
    if (c.hour < hourOf(now) - 3_600_000) { counters.delete(k); warned.delete(k); }
  }
  const anon = { denied: anonDenied, would: anonWould };
  anonDenied = 0; anonWould = 0;
  for (const { c, dh, dd } of rows) {
    await query(
      `INSERT INTO media_access_stats(user_id, hour, hits, denied) VALUES($1, to_timestamp($2 / 1000.0), $3, $4)
       ON CONFLICT (user_id, hour) DO UPDATE SET hits = media_access_stats.hits + EXCLUDED.hits,
         denied = media_access_stats.denied + EXCLUDED.denied`,
      [c.uid, c.hour, dh, dd],
    ).then(() => { c.flushedHits += dh; c.flushedDenied += dd; }, () => {});
  }
  if (anon.denied || anon.would) log.info('media_anon', anon);
  return { users: rows.length, ...anon };
}

export function startMediaAccessTicker() {
  const t = setInterval(() => { flushCounters().catch(() => {}); }, 60_000);
  t.unref?.();
  return t;
}

/** Yönetim: son N saatte en çok korumalı dosya indiren hesaplar. */
export async function topDownloaders(hours = 24, limit = 50) {
  const h = Math.max(1, Math.min(24 * 30, Number(hours) || 24));
  const l = Math.max(1, Math.min(500, Number(limit) || 50));
  const r = await query(
    `SELECT s.user_id, u.username, SUM(s.hits)::int AS hits, SUM(s.denied)::int AS denied, MAX(s.hour) AS last_hour
       FROM media_access_stats s LEFT JOIN users u ON u.id = s.user_id
      WHERE s.hour >= NOW() - make_interval(hours => $1)
      GROUP BY s.user_id, u.username ORDER BY SUM(s.denied) DESC, SUM(s.hits) DESC LIMIT $2`,
    [h, l],
  );
  return { hours: h, limit: HOURLY_LIMIT, rows: r.rows };
}

/** Testler için. */
export function _resetMediaAccess() { counters.clear(); warned = new Set(); protMemo.clear(); anonDenied = 0; anonWould = 0; }

/** İncelemedeki görseli (meta.mod = 'pending') görebilir mi: yükleyen kişi ya da yetkili (admin / yardımcı admin). */
export async function canSeePending(uid, ownerId) {
  if (!uid) return false;
  if (ownerId && String(uid) === String(ownerId)) return true;
  try {
    return (await query(`SELECT 1 FROM users WHERE id = $1 AND system_role IN ('admin','support')`, [uid])).rowCount > 0;
  } catch {
    return false;
  }
}
