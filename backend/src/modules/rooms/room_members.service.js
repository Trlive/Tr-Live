// Odadaki kişilerin listesi: üye listesi ucu ve odaya giriş ucu (room_entry) aynı sonucu buradan alır.
import { query } from '../../infrastructure/database/database.js';
import { hub } from '../../infrastructure/websocket/realtime.js';
import { USER_PUBLIC_COLUMNS, USER_PUBLIC_JOINS, roomUser } from '../../shared/utils/views.js';
import { SEAT_MANAGERS } from './rooms.shared.js';

/** Yetki denetimi çağırandadır. [viewerRole]: bakan kişinin odadaki rolü (odada değilse undefined). */
export async function membersView(roomId, user, viewerRole, wanted) {
  const limit = Math.max(50, Math.min(500, wanted || 300));
  // Üst sınır: kalabalık odada bu uç her çağrıldığında binlerce satır dönüyordu — üstelik
  // uygulama listeyi düzenli yeniliyor. Popüler bir yayında tek odanın trafiği sunucunun
  // tamamını yavaşlatabilirdi.
  //
  // Sıralama koltuktakileri EN BAŞA koyuyor (seat_index NULLS LAST), bu yüzden kesme yalnızca
  // dinleyicilerin kuyruğunu etkiler: koltuk çizimi, "boş koltuk var mı" ve "çıkınca oda kapanır
  // mı" hesapları olduğu gibi doğru kalır.
  //
  // `total` ile birlikte döner: arayüz "+1.742 dinleyici" diye gösterebilsin, sayı kaybolmasın.
  // Oda olay numarası VERİTABANI okumasından ÖNCE alınır: okuma sırasında olan olay "kaçmış" sayılır (en kötü durumda
  // gereksiz bir yeniden yükleme), hiçbir olay sessizce kaybolmaz. İstemci bunu abonelik onayındaki numarayla karşılaştırır.
  const seq = hub.roomSeq(roomId);
  // Hayalet dinleyicileri uygulama yöneticisi ile odanın sahibi / yardımcısı / moderatörü görür (güvenlik: odada kimin
  // olduğunu bilmeleri gerekir). Diğer herkes için listede ve sayıda yoktur.
  const isAdmin = user.system_role === 'admin' || SEAT_MANAGERS.includes(viewerRole);
  const visible = `(rm.microphone OR rm.user_id = $2 OR $3 OR NOT is_ghost(rm.user_id))`;
  const [r, c] = await Promise.all([
    query(
      `SELECT rm.role, rm.microphone, rm.seat_index, rm.joined_at, is_ghost(rm.user_id) AS ghost_now, ${USER_PUBLIC_COLUMNS}
       FROM room_members rm JOIN users u ON u.id = rm.user_id ${USER_PUBLIC_JOINS}
       WHERE rm.room_id = $1
         -- Hayalet (SWIP) dinleyiciler listede görünmez (kendisi ve uygulama yöneticisi hariç); mikrofondaysa görünür.
         AND ${visible}
       ORDER BY rm.seat_index NULLS LAST, rm.joined_at
       LIMIT $4`,
      [roomId, user.id, isAdmin, limit],
    ),
    query(
      `SELECT COUNT(*)::int AS n FROM room_members rm WHERE rm.room_id = $1 AND ${visible}`,
      [roomId, user.id, isAdmin],
    ),
  ]);
  return {
    seq,
    total: c.rows[0].n,
    truncated: c.rows[0].n > r.rowCount,
    members: r.rows.map((m) => ({
      userId: m.id, role: m.role, microphone: m.microphone, seatIndex: m.seat_index, joinedAt: m.joined_at,
      // Yalnız onu görebilenlere (yönetici / oda yetkilisi / kendisi) "hayalet" işareti.
      ghost: m.ghost_now === true && !m.microphone ? true : undefined,
      user: roomUser(m, user.id),
    })),
  };
}

export async function isFavoriteHost(userId, hostId) {
  return (await query(`SELECT 1 FROM favorite_hosts WHERE user_id = $1 AND host_id = $2`, [userId, hostId])).rowCount > 0;
}
