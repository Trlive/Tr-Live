import { query } from '../../infrastructure/database/database.js';
import { removeAnimatedUpload } from '../media/images.service.js';
import { notifyUser } from '../notifications/notify.service.js';
import { requireFeature } from '../system/wip.service.js';

/**
 * Oda kapağı. rooms / room_profiles.cover_url her zaman SABİT fotoğraftır; odada görünen kapak room_cover_now (migration 178)
 * ile o an hesaplanır: sahibin kendi GIF'i (hakkı sürerken), yoksa sabit fotoğraf. Hak: WIP 10–11 üyeliği ya da yönetimin /
 * etkinliğin süreli verdiği "Hareketli Oda Profili". Kullanıcıya giden her `coverUrl` buradan geçer; süre bitince sabit
 * fotoğraf kendiliğinden geri gelir.
 */
export const ROOM_COVER_ANIM = 'room_cover_animated'; // media_files.meta.purpose

export const coverSql = (alias) => `room_cover_now(${alias}.owner_id, ${alias}.room_type, ${alias}.cover_url)`;

/** Tek oda (ya da oda kaydı) satırının şu an görünen kapağı. */
export async function coverNow(row, run = query) {
  return (await run(`SELECT room_cover_now($1, $2, $3) AS url`, [row.owner_id, row.room_type, row.cover_url ?? null])).rows[0].url;
}

/** Kişinin oda kapağına GIF koyma hakkı: { until } (süresizse null; üyelik ve ödül birlikteyse geç biten), hakkı yoksa null. */
export async function roomGifRight(userId) {
  const r = (await query(
    `SELECT COUNT(*)::int AS n, BOOL_OR(x.until IS NULL) AS forever, MAX(x.until) AS until FROM (
       SELECT i.expires_at AS until FROM inventory_items i
        WHERE i.user_id = $1 AND i.item_type = 'room_cover' AND i.is_active = TRUE AND (i.expires_at IS NULL OR i.expires_at > NOW())
       UNION ALL
       SELECT uw.expires_at FROM user_wip uw JOIN wip_tiers wt ON wt.level = uw.level
        WHERE uw.user_id = $1 AND uw.is_active = TRUE AND uw.expires_at > NOW() AND COALESCE((wt.features->>'animatedRoomCover')::boolean, FALSE)) x`,
    [userId],
  )).rows[0];
  return r.n > 0 ? { until: r.forever ? null : r.until } : null;
}

export async function requireRoomGif(ownerId) {
  if (!(await roomGifRight(ownerId))) await requireFeature(ownerId, 'animatedRoomCover', 'Hareketli oda profili');
}

/** Sahibin GIF'ini değiştirir (url null: kaldırır, sabit fotoğraf görünür), eski dosyayı siler. */
export async function setAnimatedCover({ owner_id: ownerId, room_type: roomType }, url) {
  const old = (await query(`SELECT cover_anim_url FROM room_profiles WHERE owner_id = $1 AND room_type = $2`, [ownerId, roomType])).rows[0]?.cover_anim_url;
  await query(`UPDATE room_profiles SET cover_anim_url = $3, updated_at = NOW() WHERE owner_id = $1 AND room_type = $2`, [ownerId, roomType, url]);
  if (old && old !== url) await removeAnimatedUpload(old, ROOM_COVER_ANIM);
}

/** Hak verildi: kişiye GIF'i nereden koyacağı yazılır. Üst üste gelen ödüllerde (ör. her saat) günde bir kez. */
export async function notifyRoomGif(userId) {
  const told = await query(`SELECT 1 FROM user_notifications WHERE user_id = $1 AND kind = 'room_cover' AND created_at > NOW() - INTERVAL '1 day' LIMIT 1`, [userId]);
  if (told.rowCount) return;
  await notifyUser(userId, 'room_cover', 'Hareketli oda profili kazandın 🎁', 'Artık yayın kapağına kendi GIF’ini koyabilirsin: odanda sol üstteki oda adına dokun, “GIF kapak ekle”ye bas.');
}
