// Kişiye özel telefon bildirimleri (arkadaşlık isteği, yeni takipçi, arkadaşın oda açması).
// Kayıt veritabanına yazılır ve kullanıcıya soketten anında gönderilir; uygulama kapalıyken gelenler,
// Firebase ayarlıysa telefona düşer (fcm.service.js), değilse uygulama açılınca /api/me/notifications/pending ile alınır.
// Hata asıl işlemi bozmaz.
import { translateMessage, SERVER_LANGS } from '../../shared/i18n/translate.js';
import { query } from '../../infrastructure/database/database.js';
import { hub } from '../../infrastructure/websocket/realtime.js';
import { pushToUsers, purgePushTokens } from './fcm.service.js';

/** Tercih anahtarları: friend (arkadaşlık), follow (takipçi), room (arkadaş oda açtı), message (özel mesaj). Yoksa açık. */
export const NOTIFY_KINDS = {
  friend_request: 'friend', friend_accept: 'friend', follow: 'follow', room_open: 'room',
  post_like: 'moment', post_comment: 'moment', family_notice: 'family', family_join: 'family', family_request: 'family',
};

const clip = (s, n) => String(s ?? '').slice(0, n);

function push(rows) {
  for (const row of rows) {
    hub.sendToUser(row.user_id, {
      type: 'notify', id: String(row.id), kind: row.kind, title: row.title, body: row.body, data: row.data ?? {},
    });
  }
  // Beklenmez: yavaş Google yanıtı asıl işlemi tutmasın (hata içeride yakalanır). Oda daveti yarım saat sonra anlamsızdır.
  void pushToUsers(rows.map((row) => ({
    userId: row.user_id, title: row.title, body: row.body, kind: row.kind, data: row.data, tag: `n-${row.id}`,
    ...(row.kind === 'room_open' ? { ttlSec: 1800 } : {}),
  })));
}

/** Özel mesaj: yalnız telefon bildirimi (uygulama içi liste ve rozet mesajın kendisinden gelir). Gizli kişinin adı yazılmaz. */
export function pushDm(sender, receiverId, message) {
  const name = clip(sender.is_hidden ? 'Gizli Kullanıcı' : (sender.display_name || sender.username), 40);
  void pushToUsers([{
    userId: receiverId, title: name, body: clip(message.body || '📷 Fotoğraf', 200), kind: 'dm', channel: 'trlive_messages',
    tag: `dm-${sender.id}`, data: { userId: sender.id, displayName: name },
  }]);
}

/** Yalnız telefon bildirimi (uygulama içinde kendi ekranı olanlar için: ajans daveti). Alıcının dilinde; hata fırlatmaz. */
export async function pushOnly(userId, { kind, title, body, channel, tag, data = {} }) {
  try {
    const lang = String((await query(`SELECT language FROM users WHERE id = $1`, [userId])).rows[0]?.language ?? 'tr').slice(0, 2).toLowerCase();
    await pushToUsers([{ userId, kind, channel, tag, data, title: clip(translateMessage(title, lang), 80), body: clip(translateMessage(body, lang), 300) }]);
  } catch (error) {
    console.error('[bildirim]', kind, error.message);
  }
}

/** "TR Live Ekibi" sohbetine (Mesajlar) kişiye özel mesaj + telefon bildirimi (ör. web yükleme kodu). */
export const teamMessage = (userId, body, data = {}) => notifyUser(userId, 'team_message', 'TR Live Ekibi', body, { channel: 'team', ...data });

/** Tek kişiye bildirim (kişi bu türü kapattıysa gönderilmez). */
export async function notifyUser(userId, kind, title, body, data = {}) {
  try {
    const pref = NOTIFY_KINDS[kind];
    // Bildirim alıcının dilinde saklanır (uygulamanın bildirdiği dil; sözlüğü olmayan dil İngilizce alır).
    const lang = String((await query(`SELECT language FROM users WHERE id = $1`, [userId])).rows[0]?.language ?? 'tr').slice(0, 2).toLowerCase();
    title = translateMessage(title, lang);
    body = translateMessage(body, lang);
    const r = await query(
      `INSERT INTO user_notifications(user_id, kind, title, body, data)
       SELECT $1, $2, $3, $4, $5 FROM users u
       WHERE u.id = $1 AND u.account_status = 'active' AND COALESCE((u.notify_prefs->>$6)::boolean, TRUE)
       RETURNING id, user_id, kind, title, body, data`,
      [userId, kind, clip(title, 80), clip(body, 300), JSON.stringify(data), pref ?? kind],
    );
    push(r.rows);
  } catch (error) {
    console.error('[bildirim]', kind, error.message);
  }
}

/**
 * Oda açıldı: sahibin arkadaşlarına "X oda açtı" bildirimi. Aynı kişiye aynı sahipten 30 dakikada bir kez
 * (oda kapatılıp açılınca bildirim yağmasın). Gizli kullanıcı / gizli oda için çağrılmaz.
 */
export async function notifyFriendsRoomOpen(owner, room) {
  try {
    const name = clip(owner.display_name || owner.username, 40);
    // Her arkadaş kendi dilinde alır: dil → [başlık, metin]. Dili kayıtlı olmayan Türkçe alır.
    const title = '🎙️ Arkadaşın oda açtı';
    const body = clip(`${name} şu an "${room.name}" odasında. Hemen katıl!`, 300);
    const texts = Object.fromEntries(SERVER_LANGS.map((l) => [l, [clip(translateMessage(title, l), 80), clip(translateMessage(body, l), 300)]]));
    const r = await query(
      `INSERT INTO user_notifications(user_id, kind, title, body, data)
       SELECT f.uid, 'room_open', COALESCE($5::jsonb -> LEFT(u.language, 2) ->> 0, $2),
              COALESCE($5::jsonb -> LEFT(u.language, 2) ->> 1, $3), $4::jsonb FROM (
         SELECT CASE WHEN fr.requester_id = $1 THEN fr.target_id ELSE fr.requester_id END AS uid
         FROM friend_requests fr WHERE fr.status = 'accepted' AND (fr.requester_id = $1 OR fr.target_id = $1)
       ) f JOIN users u ON u.id = f.uid
       WHERE u.account_status = 'active' AND COALESCE((u.notify_prefs->>'room')::boolean, TRUE)
         AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE (b.blocker_id = f.uid AND b.blocked_id = $1) OR (b.blocker_id = $1 AND b.blocked_id = f.uid))
         AND NOT EXISTS (SELECT 1 FROM user_notifications n WHERE n.user_id = f.uid AND n.kind = 'room_open'
                         AND n.data->>'ownerId' = $1::text AND n.created_at > NOW() - INTERVAL '30 minutes')
       RETURNING id, user_id, kind, title, body, data`,
      [owner.id, title, body, JSON.stringify({ ownerId: owner.id, roomId: room.id, roomName: room.name }), JSON.stringify(texts)],
    );
    push(r.rows);
  } catch (error) {
    console.error('[bildirim] oda açıldı:', error.message);
  }
}

/** Eski bildirimler (30 günden eski) temizlenir; sunucu açılışında ve günde bir. */
export function startNotificationJanitor() {
  const run = () => {
    query(`DELETE FROM user_notifications WHERE created_at < NOW() - INTERVAL '30 days'`).catch(() => {});
    purgePushTokens().catch(() => {});
  };
  setTimeout(run, 60e3).unref();
  const t = setInterval(run, 24 * 3600e3);
  t.unref();
  return t;
}
