import crypto from 'node:crypto';
import { Router } from 'express';
import { authenticateToken } from '../../middleware/authentication/auth.js';
import { isUuid } from '../../shared/errors/http.js';
import { ipLimit } from '../../middleware/security/firewall.js';
import { isRoomMember } from './rooms.service.js';
import { getConfig } from '../system/app_config.service.js';
import { query } from '../../infrastructure/database/database.js';
import { canSeeActivities } from '../games/activities.routes.js';
import { r2Config } from '../../infrastructure/storage/storage.js';
import { readMediaBytes } from '../media/media_bytes.service.js';
import { renderActivitiesPage, renderErrorPage, safeVersion } from './activities_page.routes.js';

const OWN_ICON = /^(?:https:\/\/[^/]+)?\/media\/([0-9a-f-]{36})(?:\.s\d{3})?\.[a-z0-9]{2,5}$/;

/** Depomuzdaki simge korumalıdır: <img> isteğiyle gelmez, uygulamaya da şifreli gider. Bu yüzden sayfanın içine konur. */
export async function withIcons(rows) {
  const idOf = (r) => OWN_ICON.exec(r.icon ?? '')?.[1];
  const ids = rows.map(idOf).filter(Boolean);
  if (!ids.length) return rows;
  const found = (await query(
    `SELECT id, mime, data, storage_key, size_bytes, sha256 FROM media_files WHERE id = ANY($1::uuid[]) AND mime LIKE 'image/%' AND size_bytes <= 1048576`, [ids],
  ).catch(() => ({ rows: [] }))).rows;
  const r2 = r2Config(await getConfig());
  const inline = new Map(await Promise.all(found.map(async (m) => {
    const data = await readMediaBytes(m, r2).catch(() => null);
    return [m.id, data?.length ? `data:${m.mime};base64,${data.toString('base64')}` : null];
  })));
  // Dosya yoksa: kendi yolumuzdaki kırık simge yerine oyun simgesi; başka sitenin adresi olduğu gibi kalır.
  return rows.map((r) => (idOf(r) ? { ...r, icon: inline.get(idOf(r)) ?? (r.icon.startsWith('/') ? '🎮' : r.icon) } : r));
}

// GET /room-activities?roomId=<uuid>
// Uygulamadaki WebView penceresinin açtığı SABİT H5 sayfası. Adres veritabanından okunmaz, dışarıdan değişmez.
// İlk istek `Authorization: Bearer <token>` başlığıyla gelir; token geçerli değilse ya da kişi odada değilse sayfa verilmez.
export const router = Router();

router.get('/', ipLimit('room_activities', 600, 3600e3), async (req, res) => {
  const nonce = crypto.randomBytes(16).toString('base64');
  res.set({
    // Bu sayfa yalnızca kendi betiğini (nonce) çalıştırır, yalnızca kendi sunucusuna bağlanır; çerçeveye alınamaz.
    'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; img-src 'self' data: blob: https:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  const page = (status, text) => res.status(status).type('html').send(renderErrorPage(text, nonce));

  // Genel anahtar kapalıysa rota yoktur (herkes için aynı).
  if ((await getConfig()).roomActivitiesEnabled === false) return page(404, 'Etkinlikler şu an kapalı.');

  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  let user;
  try { user = await authenticateToken(token); } catch (e) {
    if (e?.status === 401) return page(401, 'Oturum doğrulanamadı. Pencereyi kapatıp yeniden aç.');
    throw e; // veritabanı hatası vb.: ortak hata yöneticisine gider
  }

  if (!(await canSeeActivities(user.id))) return page(403, 'Etkinlikler için izniniz yok.');

  const roomId = String(req.query.roomId ?? '');
  if (!isUuid(roomId)) return page(400, 'Oda bilgisi geçersiz.');
  if (!(await isRoomMember(user.id, roomId))) return page(403, 'Bu etkinliklere yalnızca odadaki üyeler katılabilir.');

  // Yönetimden eklenen etkinlikler (bağlantı yapıştırılınca "Yakında" kalkar, dokununca uygulama açar).
  const items = (await query(`SELECT id, title, subtitle, icon, link_url FROM activity_items WHERE enabled ORDER BY sort_order, created_at`)
    .catch(() => ({ rows: null }))).rows;
  res.type('html').send(renderActivitiesPage({
    roomId, appVersion: safeVersion(req.get('X-App-Version')), nonce,
    items: items ? (await withIcons(items)).map((r) => ({ id: r.id, title: r.title, subtitle: r.subtitle, icon: r.icon, ready: !!r.link_url })) : undefined,
  }));
});
