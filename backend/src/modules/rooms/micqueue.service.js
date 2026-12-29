import { query } from '../../infrastructure/database/database.js';
import { hub } from '../../infrastructure/websocket/realtime.js';
import { guestSeatStart, pickNext, hasFreeSeat } from './mic_queue.rules.js';

// Yetkilinin (veya sıranın) verdiği mikrofon daveti: istek modunda mikrofona çıkma izni. 3 dakika geçerli.
const invites = new Map();
const inviteKey = (roomId, userId) => `${roomId}:${userId}`;
export function grantMicInvite(roomId, userId) {
  invites.set(inviteKey(roomId, userId), Date.now() + 3 * 60e3);
  if (invites.size > 5000) for (const [k, t] of invites) if (t < Date.now()) invites.delete(k);
}
export function hasMicInvite(roomId, userId) {
  const t = invites.get(inviteKey(roomId, userId));
  return t !== undefined && t > Date.now();
}
export function consumeMicInvite(roomId, userId) {
  invites.delete(inviteKey(roomId, userId));
}

/** Konuklara açık ilk koltuk: sesli odada 0; görüntülü odada ve oda içi PK açıkken 1 (0 oda sahibinindir). */
export async function firstGuestSeat(roomId, roomType, run = query) {
  if (roomType === 'video') return 1;
  const pk = await run(`SELECT 1 FROM room_pk WHERE room_id = $1 AND status IN ('preparing','active') LIMIT 1`, [roomId]);
  return guestSeatStart(roomType, pk.rowCount > 0);
}

export async function isQueued(roomId, userId) {
  return (await query(`SELECT 1 FROM room_mic_queue WHERE room_id = $1 AND user_id = $2`, [roomId, userId])).rowCount > 0;
}

export async function queueOf(roomId) {
  const r = await query(`SELECT user_id FROM room_mic_queue WHERE room_id = $1 ORDER BY created_at, user_id`, [roomId]);
  return r.rows.map((x) => x.user_id);
}

export async function broadcastQueue(roomId) {
  hub.broadcastRoom(roomId, { type: 'room_mic_queue', roomId, queue: await queueOf(roomId) });
}

export async function removeFromQueue(roomId, userId) {
  const r = await query(`DELETE FROM room_mic_queue WHERE room_id = $1 AND user_id = $2`, [roomId, userId]);
  if (r.rowCount) await broadcastQueue(roomId);
  return r.rowCount > 0;
}

// Koltuk boşalınca sıradaki uygun kişiyi mikrofona davet eder (otomatik oturtmaz; kişi kabul eder).
export async function notifyNext(roomId) {
  const room = (await query(`SELECT seat_count, locked_seats, mic_request, layout, room_type FROM rooms WHERE id = $1 AND is_active = TRUE`, [roomId])).rows[0];
  if (!room) return null;
  // İstek modunda ve canlı (tekli) yayında konuk isteklerini yetkili onaylar; otomatik davet yok.
  if (room.mic_request || room.layout === 'live') return null;
  const taken = (await query(`SELECT seat_index FROM room_members WHERE room_id = $1 AND seat_index IS NOT NULL`, [roomId])).rows.map((x) => x.seat_index);
  if (!hasFreeSeat(room.seat_count, room.locked_seats, taken, await firstGuestSeat(roomId, room.room_type))) return null;
  const queue = (await query(`SELECT user_id FROM room_mic_queue WHERE room_id = $1 ORDER BY created_at, user_id`, [roomId])).rows;
  if (!queue.length) return null;
  const elig = new Set((await query(
    `SELECT user_id FROM room_members WHERE room_id = $1 AND seat_index IS NULL`, [roomId],
  )).rows.map((x) => x.user_id));
  const { next, drop } = pickNext(queue, elig);
  const rm = next ? [...drop, next] : drop;
  if (rm.length) await query(`DELETE FROM room_mic_queue WHERE room_id = $1 AND user_id = ANY($2::uuid[])`, [roomId, rm]);
  if (next) grantMicInvite(roomId, next);
  if (next) hub.sendToUser(next, { type: 'mic_invite', roomId, seatIndex: null, fromUserId: null, fromName: 'Sıra sizde' });
  if (rm.length) await broadcastQueue(roomId);
  return next;
}
