import { query } from '../../infrastructure/database/database.js';
import { fail } from '../../shared/errors/http.js';
import { shortCache } from '../../shared/utils/load_guard.js';

// Mikrofon emojileri. 1–MIC_EMOJI_COUNT uygulamayla gelir (mobile/lib/widgets/mic_emoji.dart, aynı sıra); 1001 ve sonrası panelden eklenir.
export const MIC_EMOJI_COUNT = 48;
export const CUSTOM_EMOJI_FIRST = 1001;
export const CUSTOM_EMOJI_MAX = 200; // aynı anda en çok: seçim penceresi ve liste yanıtı büyümesin
export const EMOJI_MAX_BYTES = 1024 * 1024;

/** Uygulamayla gelen emojilerin dosyaları (backend/assets/emoji): Google Noto Emoji Animation, CC BY 4.0; ışığı ve boyutu TR Live'da düzenlendi. */
export const NOTO_EMOJIS = new Set([
  '1f618', '1f60d', '1f970', '1f602', '1f923', '1f60e', '1f929', '1f973', '1f61c', '1f914', '1f62d', '1f621', '1f631', '1f634', '1f44f', '1f64f', '1f44b',
  '2764_fe0f', '1f525', '1f4af', '1f606', '1f605', '1f917', '1f92d', '1f979', '1f62e', '1f633', '1f92f', '1f92a', '1f644', '1f622', '1f624', '1f607', '1f608',
  '1f44d', '1f44c', '1f4aa', '1f64c', '1f495', '1f494', '1f48b', '1f339', '1f389', '1f451',
]);

const cache = shortCache(30e3, 2);
export const clearCustomEmojis = () => cache.clear();

const view = (x) => ({ id: x.id, name: x.name, url: x.image_url, minWip: x.min_wip });

/** Uygulamada seçilebilen özel emojiler (sırasıyla). */
export const customEmojis = () => cache.get('active', async () => (await query(
  `SELECT id, name, image_url, min_wip FROM mic_emojis WHERE is_active = TRUE AND deleted_at IS NULL ORDER BY sort_order, id LIMIT $1`, [CUSTOM_EMOJI_MAX],
)).rows.map(view));

/** Gönderilen numaranın karşılığı: { id, minWip } ya da özel emojide { id, name, url, minWip }; geçersizse hata. */
export async function resolveMicEmoji(value) {
  const id = Number(value);
  if (Number.isInteger(id) && id >= 1 && id <= MIC_EMOJI_COUNT) return { id, minWip: 0 };
  const own = Number.isInteger(id) && id >= CUSTOM_EMOJI_FIRST ? (await customEmojis()).find((e) => e.id === id) : null;
  if (!own) throw fail('Geçersiz emoji.');
  return own;
}

// ---- Panel ----
const MEDIA_RE = /^\/media\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(png|webp|gif)$/;

/** Görsel panelden yüklenmiş png / webp / gif olmalı ve küçük olmalı: oda açıkken herkesin telefonuna iner. */
export async function emojiImage(url) {
  const m = MEDIA_RE.exec(String(url ?? ''));
  const f = m && (await query(`SELECT size_bytes, kind FROM media_files WHERE id = $1`, [m[1]])).rows[0];
  if (!f || f.kind === 'upload') throw fail('Emoji görselini buradan yükleyin (GIF, WebP ya da PNG).');
  if (Number(f.size_bytes) > EMOJI_MAX_BYTES) throw fail('Emoji dosyası en fazla 1 MB olabilir. Daha kısa ya da küçük bir GIF/WebP yükleyin.');
  return url;
}

export async function listForPanel() {
  const r = await query(
    `SELECT e.*, f.size_bytes FROM mic_emojis e
       LEFT JOIN media_files f ON f.id::text = substring(e.image_url FROM '^/media/([0-9a-f-]{36})')
      WHERE e.deleted_at IS NULL ORDER BY e.sort_order, e.id`);
  return r.rows.map((x) => ({ ...view(x), sortOrder: x.sort_order, isActive: x.is_active, sizeBytes: x.size_bytes ?? null, createdAt: x.created_at }));
}
