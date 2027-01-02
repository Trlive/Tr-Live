import { query } from '../../infrastructure/database/database.js';
import { removeAnimatedUpload } from '../media/images.service.js';

/**
 * Oda kapağı. rooms / room_profiles.cover_url her zaman SABİT fotoğraftır; odada görünen kapak room_cover_now (migration 178)
 * ile o an hesaplanır: takılı "Hareketli Oda Profili" ödülü → sahibin hareketli fotoğrafı (VIP hakkı sürerken) → sabit fotoğraf.
 * Kullanıcıya giden her `coverUrl` buradan geçer; süre bitince sabit fotoğraf kendiliğinden geri gelir.
 */
export const ROOM_COVER_ANIM = 'room_cover_animated'; // media_files.meta.purpose

export const coverSql = (alias) => `room_cover_now(${alias}.owner_id, ${alias}.room_type, ${alias}.cover_url)`;

/** Tek oda (ya da oda kaydı) satırının şu an görünen kapağı. */
export async function coverNow(row, run = query) {
  return (await run(`SELECT room_cover_now($1, $2, $3) AS url`, [row.owner_id, row.room_type, row.cover_url ?? null])).rows[0].url;
}

/**
 * Sahibin hareketli kapağını değiştirir (url null: kaldırır), eski dosyayı siler. Kapağı sahibi değiştirdiyse takılı ödül
 * çıkarılır (çantada kalır): yeni seçtiği fotoğraf hemen görünsün. Yardımcı sahip, sahibin takılı ödülüne dokunamaz.
 */
export async function setAnimatedCover(room, url, byOwner) {
  const old = (await query(`SELECT cover_anim_url FROM room_profiles WHERE owner_id = $1 AND room_type = $2`, [room.owner_id, room.room_type])).rows[0]?.cover_anim_url;
  await query(`UPDATE room_profiles SET cover_anim_url = $3, updated_at = NOW() WHERE owner_id = $1 AND room_type = $2`, [room.owner_id, room.room_type, url]);
  if (old && old !== url) await removeAnimatedUpload(old, ROOM_COVER_ANIM);
  if (!byOwner) return;
  await query(
    `UPDATE inventory_items SET metadata = metadata || '{"equipped": false}'::jsonb
      WHERE user_id = $1 AND item_type = 'room_cover' AND metadata->>'equipped' = 'true'`, [room.owner_id],
  );
}
