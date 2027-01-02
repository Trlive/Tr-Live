// Arkadaş olmayan kişiye mesaj: ücretli ve sınırlı. Arkadaşlar arasında mesaj ücretsizdir ve sınırı yoktur.
import { query } from '../../infrastructure/database/database.js';
import { fail } from '../../shared/errors/http.js';
import { areFriends } from './friends.routes.js';

/** Mesaj başına Coin ve bir kişiye gönderilebilecek toplam mesaj (tablodaki sınırla aynı: migration 177). */
export const STRANGER_COST = 1000;
export const STRANGER_MAX = 3;

const codeFail = (message, status, appCode) => Object.assign(fail(message, status), { appCode });

/** Alıcının mesaj izni, arkadaşı olmayan birine açık mı? "Takip ettiklerim": alıcı göndereni takip ediyorsa. */
async function acceptsStrangers(me, peerId, whoCanDm, run = query) {
  if (whoCanDm === 'nobody') return false;
  if (whoCanDm !== 'following') return true;
  return (await run(`SELECT 1 FROM follows WHERE follower_id = $1 AND followed_id = $2`, [peerId, me])).rowCount > 0;
}

/** Sohbet ekranına: bu kişiye şu an nasıl yazabilirim? Engel belli edilmez; gönderirken genel ret döner. */
export async function dmAccess(me, peerId, run = query) {
  if (await areFriends(me, peerId, run)) return { friends: true };
  const x = (await run(
    `SELECT u.who_can_dm, COALESCE(s.sent, 0)::int AS sent,
            (SELECT 1 FROM friend_requests WHERE requester_id = $1 AND target_id = $2 AND status = 'pending' AND created_at > NOW() - INTERVAL '7 days') IS NOT NULL AS asked,
            (SELECT 1 FROM friend_requests WHERE requester_id = $2 AND target_id = $1 AND status = 'pending' AND created_at > NOW() - INTERVAL '7 days') IS NOT NULL AS asked_me
       FROM users u LEFT JOIN dm_stranger_sends s ON s.sender_id = $1 AND s.receiver_id = u.id WHERE u.id = $2`, [me, peerId])).rows[0];
  const open = x ? await acceptsStrangers(me, peerId, x.who_can_dm, run) : false;
  return {
    friends: false, cost: STRANGER_COST, max: STRANGER_MAX, left: open ? Math.max(0, STRANGER_MAX - x.sent) : 0, closed: !open,
    request: x?.asked_me ? 'received' : x?.asked ? 'sent' : 'none',
  };
}

/**
 * Arkadaş olmayana gönderilecek tek mesajın hakkını ve Coin'ini alır. Mesajı yazan işlemin içinde çağrılır: biri olmazsa
 * hiçbiri olmaz. [agreed]: kullanıcının ekranda gördüğü ücret; gelmezse (eski uygulama) ya da değişmişse Coin düşülmez.
 * Aynı anda gelen iki istekten biri hakkı bitmiş bulur; sayaç satırı sırayla yazılır.
 */
export async function chargeStrangerMessage(run, { senderId, receiverId, whoCanDm, agreed }) {
  if (agreed !== STRANGER_COST) throw codeFail('Mesajlaşmak için önce arkadaş olmalısınız.', 403, 'dm_not_friends');
  if (!(await acceptsStrangers(senderId, receiverId, whoCanDm, run))) throw codeFail('Bu kullanıcı yalnızca arkadaşlarından mesaj alıyor.', 403, 'dm_closed');
  const s = (await run(
    `INSERT INTO dm_stranger_sends AS d(sender_id, receiver_id, sent, coins_spent) VALUES($1,$2,1,$3)
     ON CONFLICT (sender_id, receiver_id) DO UPDATE SET sent = d.sent + 1, coins_spent = d.coins_spent + EXCLUDED.coins_spent, updated_at = NOW()
       WHERE d.sent < $4 RETURNING sent`, [senderId, receiverId, STRANGER_COST, STRANGER_MAX])).rows[0];
  if (!s) throw codeFail('Arkadaş olmadan en çok 3 mesaj gönderebilirsiniz. Devam etmek için arkadaşlık isteğinizin kabul edilmesi gerekiyor.', 403, 'dm_limit');
  const u = (await run(`UPDATE users SET coins = coins - $2, updated_at = NOW() WHERE id = $1 AND coins >= $2 RETURNING coins`, [senderId, STRANGER_COST])).rows[0];
  if (!u) throw codeFail('Mesaj için 1.000 Coin gerekiyor.', 402, 'dm_coins');
  await run(
    `INSERT INTO wallet_transactions(user_id, transaction_type, coin_amount, reference_id, description) VALUES($1,'dm_message',$2,$3,'Arkadaş olmadan mesaj')`,
    [senderId, -STRANGER_COST, receiverId]);
  return String(u.coins);
}
