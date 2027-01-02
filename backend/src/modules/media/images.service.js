import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../../config.js';
import { fail } from '../../shared/errors/http.js';
import { query } from '../../infrastructure/database/database.js';
import { screenImage, recordPending } from './image_moderation.service.js';
import { MAX_PIXELS, gifFrameCount } from './moderation_frames.js';
import { imageDims } from './media_optimize.service.js';
import { isAnimatedImage } from './media.service.js';

export const IMAGE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
// Kullanıcı yüklemeleri media_files'ta bu türle tutulur; yönetici varlıkları (hediye, çerçeve) ayrı türdedir
// ve kullanıcı işlemleriyle asla silinmez.
export const USER_UPLOAD_KIND = 'upload';
// Sunucunun yüklediği görsellerin adresi: /media/<uuid>.<uzantı> (veritabanı) veya eski /uploads/<uuid>.<uzantı> (disk).
export const OWN_IMAGE_RE = /^\/(?:media|uploads)\/[0-9a-f-]{36}\.(?:png|jpg|webp)$/;

export function detectImage(buf) {
  if (buf.length > 12 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/**
 * Görseli veritabanına yazar ve "/media/<id>.<uzantı>" adresini döndürür.
 * Render gibi platformlarda disk her dağıtımda sıfırlandığı için görseller artık diske yazılmaz.
 */
export async function storeImage(buf, mime, ownerId, purpose) {
  const ext = IMAGE_TYPES[mime];
  if (!ext) throw fail('Görsel biçimi geçersiz.');
  return storeScreened(buf, { kind: USER_UPLOAD_KIND, mime, ext, ownerId, purpose });
}

// Dosyası küçük ama açılınca belleği dolduran görsel ne sunucuda denetlenir ne telefonlara gönderilir. Uygulama zaten
// en çok 2048 px genişlikte gönderir. Hareketli görselin her karesi telefonda ayrı açıldığı için sınırı daha düşüktür.
const MAX_ANIMATED_PIXELS = 4_000_000;
export function assertImagePixels(buf) {
  const d = imageDims(buf);
  const anim = isAnimatedImage(buf);
  if (!d?.w || !d?.h || (anim === 'gif' && !gifFrameCount(buf))) throw fail('Görsel biçimi geçersiz.');
  if (d.w * d.h > (anim ? MAX_ANIMATED_PIXELS : MAX_PIXELS)) throw fail('Fotoğraf çok büyük. Lütfen daha küçük bir fotoğraf seçin.');
}

/**
 * Müstehcenlik denetiminden geçirip saklar (image_moderation.service.js). Açık müstehcen görsel saklanmaz (hata);
 * emin olunamayan görsel saklanır ama incelemeye düşer ve onaylanana kadar yalnız yükleyene / yetkiliye görünür.
 */
export async function storeScreened(buf, { kind, mime, ext, ownerId, purpose, meta = {} }) {
  assertImagePixels(buf);
  const scan = await screenImage(buf, { userId: ownerId, purpose });
  const m = { ...meta, purpose, ...(scan.mod ? { mod: scan.mod } : {}) };
  const r = await query(
    `INSERT INTO media_files(kind, mime, ext, size_bytes, data, meta, created_by) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [kind, mime, ext, buf.length, buf, JSON.stringify(m), ownerId ?? null],
  );
  const url = `/media/${r.rows[0].id}.${ext}`;
  if (scan.mod === 'pending') await recordPending(null, { userId: ownerId, purpose, mediaId: r.rows[0].id, url, scores: scan.scores, reason: scan.reason, error: scan.error });
  return url;
}

/** Ham bayt gövdesini doğrular, kalıcı olarak saklar ve adresini döndürür. */
export async function saveUpload(req, purpose = 'image') {
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || !buf.length) throw fail('Görsel gönderilmedi (png, jpeg veya webp).');
  const kind = detectImage(buf);
  if (!kind || kind !== req.headers['content-type']?.split(';')[0]) throw fail('Görsel biçimi geçersiz.');
  const url = await storeImage(buf, kind, req.user?.id ?? null, purpose);
  // Sahiplik kaydı: gönderide yalnızca kendi yüklediğin görsel kullanılabilsin.
  await query(`INSERT INTO upload_owners(url, owner_id) VALUES($1,$2) ON CONFLICT (url) DO NOTHING`, [url, req.user?.id ?? null]);
  return url;
}

/**
 * İstemciden gelen görsel adresi: yalnız kişinin uygulamaya kendi yüklediği dosya (boşsa null). Dış adres kabul edilmez:
 * fotoğraf denetiminden geçmez, sonradan karşı tarafta değiştirilebilir ve bakan herkesin IP adresini o siteye verir.
 */
export async function ownUploadUrl(value, userId) {
  if (value === undefined || value === null || value === '') return null;
  const url = String(value);
  if (!OWN_IMAGE_RE.test(url)) throw fail('Görsel adresi geçersiz.');
  const own = await query(`SELECT 1 FROM upload_owners WHERE url = $1 AND owner_id = $2`, [url, userId]);
  if (!own.rowCount) throw fail('Yalnızca kendi yüklediğin görseli paylaşabilirsin.', 403);
  return url;
}

/**
 * Kullanıcı yüklemesini siler. ownerId verilirse yalnızca o kişinin yüklediği kayıt silinir
 * (başkasının dosyası ya da yönetici varlığı hiçbir koşulda silinmez). purpose verilirse yalnız o amaçla yüklenen dosya silinir.
 */
export async function removeUpload(url, ownerId = null, purpose = null) {
  if (!url || typeof url !== 'string') return;
  const m = /^\/media\/([0-9a-f-]{36})\./.exec(url);
  if (m) {
    try {
      await query(
        `DELETE FROM media_files WHERE id = $1 AND kind = $2 AND ($3::uuid IS NULL OR created_by = $3) AND ($4::text IS NULL OR meta->>'purpose' = $4)`,
        [m[1], USER_UPLOAD_KIND, ownerId, purpose],
      );
      forgetMedia(m[1]);
    } catch (_) { /* yoksay */ }
    return;
  }
  if (url.startsWith('/uploads/')) {
    try { await fs.unlink(path.join(config.uploadDir, path.basename(url))); } catch (_) { /* yoksay */ }
  }
}

/**
 * Hareketli profil fotoğrafı kaydını siler. Yalnızca kullanıcının kendi yüklediği gif/webp silinir;
 * yönetici varlıkları (hediye, çerçeve) hiçbir koşulda silinmez.
 */
export async function removeAnimatedAvatar(url, userId) {
  const m = /^\/media\/([0-9a-f-]{36})\./.exec(typeof url === 'string' ? url : '');
  if (!m || !userId) return;
  try {
    await query(
      `DELETE FROM media_files WHERE id = $1 AND created_by = $2 AND kind IN ('gif','webp')
         AND (meta->>'purpose' = 'avatar_animated' OR (meta = '{}'::jsonb AND NOT EXISTS (SELECT 1 FROM users WHERE id = $2 AND system_role = 'admin')))`,
      [m[1], userId],
    );
    forgetMedia(m[1]);
  } catch (_) { /* yoksay */ }
}

/** Kullanıcının yüklediği hareketli görseli siler; yalnız o amaçla yüklenmiş dosya silinir. */
export async function removeAnimatedUpload(url, purpose) {
  const m = /^\/media\/([0-9a-f-]{36})\./.exec(typeof url === 'string' ? url : '');
  if (!m) return;
  await query(`DELETE FROM media_files WHERE id = $1 AND kind IN ('gif','webp') AND meta->>'purpose' = $2`, [m[1], purpose]);
  forgetMedia(m[1]);
}

// ---- /media/:id sunumu için küçük bellek önbelleği ----
// Profil fotoğrafları her ekranda tekrar istenir; her seferinde veritabanından okumamak için son kullanılanlar
// bellekte tutulur. Büyük dosyalar (hediye animasyonları) önbelleğe alınmaz.
const CACHE_MAX_BYTES = 48 * 1024 * 1024;
const CACHE_ITEM_MAX = 1024 * 1024;
const cache = new Map(); // id -> { mime, data }
let cacheBytes = 0;

export function cachedMedia(id) {
  const hit = cache.get(id);
  if (!hit) return null;
  cache.delete(id);
  cache.set(id, hit); // en son kullanılan sona
  return hit;
}

export function rememberMedia(id, mime, data, prot = false) {
  if (!data || data.length > CACHE_ITEM_MAX) return;
  forgetMedia(id);
  cache.set(id, { mime, data, prot: prot === true });
  cacheBytes += data.length;
  for (const [k, v] of cache) {
    if (cacheBytes <= CACHE_MAX_BYTES) break;
    cache.delete(k);
    cacheBytes -= v.data.length;
  }
}

export function forgetMedia(id) {
  const hit = cache.get(id);
  if (!hit) return;
  cache.delete(id);
  cacheBytes -= hit.data.length;
}

export const mediaCacheStats = () => ({ items: cache.size, bytes: cacheBytes });
