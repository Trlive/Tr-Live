import { query, tx } from '../../infrastructure/database/database.js';

// Mikrofon oturumları yayın saatini (maaş) hesaplar. Bir kullanıcı aynı anda tek odada sayılır (çift sayımı önler).
// Kural: koltuk (room_members.microphone) ile oturum aynı işlemde değişir. Ayrı ayrı yazılırsa araya giren istek ya odada
// olmayan kişinin süresini saydırır ya da koltuktaki kişinin süresini hiç saydırmaz.
export async function openMicSession(userId, roomId, run = query) {
  await run(`UPDATE mic_sessions SET ended_at = NOW() WHERE user_id = $1 AND ended_at IS NULL AND room_id <> $2`, [userId, roomId]);
  await run(`INSERT INTO mic_sessions(user_id, room_id) VALUES($1,$2) ON CONFLICT (user_id, room_id) WHERE ended_at IS NULL DO NOTHING`, [userId, roomId]);
}

export async function closeMicSessions(userId, roomId, run = query) {
  await run(`UPDATE mic_sessions SET ended_at = NOW() WHERE user_id = $1 AND room_id = $2 AND ended_at IS NULL`, [userId, roomId]);
}

/** Kişiyi koltuktan dinleyiciye indirir ve oturumunu kapatır. */
export const unseat = (userId, roomId) => tx(async (c) => {
  await c.query(`UPDATE room_members SET seat_index = NULL, microphone = FALSE WHERE room_id = $1 AND user_id = $2`, [roomId, userId]);
  await closeMicSessions(userId, roomId, (t, p) => c.query(t, p));
});

export async function closeRoomMicSessions(roomId, run = query) {
  await run(`UPDATE mic_sessions SET ended_at = NOW() WHERE room_id = $1 AND ended_at IS NULL`, [roomId]);
}

// Koltukta olmayan kişinin açık kalmış oturumunu kapatır (açılışta ve oda temizleyicide: sunucu çöktü, hesap silindi).
export async function closeStaleMicSessions(run = query) {
  const r = await run(
    `UPDATE mic_sessions s SET ended_at = NOW()
     WHERE s.ended_at IS NULL AND NOT EXISTS (
       SELECT 1 FROM room_members m WHERE m.room_id = s.room_id AND m.user_id = s.user_id AND m.microphone = TRUE)`,
  );
  return r.rowCount;
}
