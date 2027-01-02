// Odanın son mesajları: sohbet ucu ve odaya giriş ucu (room_entry) aynı sonucu buradan alır.
import { query } from '../../infrastructure/database/database.js';
import { USER_PUBLIC_COLUMNS, USER_PUBLIC_JOINS, roomUser } from '../../shared/utils/views.js';

/** Yetki denetimi çağırandadır. [joinedAt]: bakan kişinin odaya girdiği an. */
export async function recentMessages(roomId, joinedAt, viewerId, limit = 50) {
  // Yalnızca odaya girdiği andan sonraki mesajlar: girmeden önce konuşulanlar yeni gelene gösterilmez (herkes için aynı).
  const r = await query(
    `SELECT m.id AS message_id, m.body, m.created_at AS message_at, m.sender_hidden, m.sender_alias, ${USER_PUBLIC_COLUMNS}
     FROM room_messages m JOIN users u ON u.id = m.user_id ${USER_PUBLIC_JOINS}
     WHERE m.room_id = $1 AND m.deleted = FALSE AND m.created_at >= $3
       AND m.created_at > COALESCE((SELECT chat_cleared_at FROM rooms WHERE id = $1), '-infinity'::timestamptz)
     ORDER BY m.created_at DESC LIMIT $2`,
    [roomId, limit, joinedAt],
  );
  // Gönderirken gizliyse o anki gizli kimliğiyle; şu an gizliyse de maskeli (eski mesajlardan kim olduğu çıkarılamasın).
  return r.rows.reverse().map((x) => ({
    id: x.message_id, roomId, text: x.body, createdAt: x.message_at,
    user: roomUser(x.sender_hidden ? { ...x, is_hidden: true, hidden_alias: x.sender_alias } : x, viewerId),
  }));
}
