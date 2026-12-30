// Odaya giriş: uygulamanın girişten hemen sonra ayrı ayrı istediği bilgiler tek yanıtta (denetim M-06).
//
// Her parça, eski ucuyla AYNI fonksiyondan gelir; eski uçlar yüklü eski uygulamalar için aynen durur. Yalnız odadaki kişi okuyabilir:
// oda şifresi, gizlilik, yasak ve engel denetimleri girişte (POST /join) yapılır, buraya o girişin üyeliğiyle gelinir.
import { Router } from 'express';
import { requireAuth } from '../../middleware/authentication/auth.js';
import { userLimit } from '../../middleware/security/firewall.js';
import { query } from '../../infrastructure/database/database.js';
import { fail, uuid } from '../../shared/errors/http.js';
import { log } from '../../infrastructure/observability/log.js';
import { activeRoom, memberOf } from '../rooms/rooms.shared.js';
import { membersView, isFavoriteHost } from '../rooms/room_members.service.js';
import { scoreboardView } from '../rooms/scoreboard.service.js';
import { queueOf } from '../rooms/micqueue.service.js';
import { activePkOfRoom, pkView } from '../rooms/pk.service.js';
import { activeRoomPk, roomPkView } from '../rooms/room_pk.service.js';
import { rocketView } from '../rooms/rocket.service.js';
import { recentMessages } from '../messaging/room_messages.service.js';
import { openBags } from '../gifts/luckybag.routes.js';
import { musicState } from '../music/music.service.js';
import { openGameOfRoom, gameView } from '../games/games.service.js';
import { canSeeActivities } from '../games/activities.routes.js';
import { hostStanding } from '../analytics/leaderboards.routes.js';
import { appConfigFor } from '../system/system.routes.js';

export const router = Router();

const MESSAGES = 50; // ilk ekrana yeter; eski ucun varsayılanıyla aynı
const LANES = 4;     // bir giriş, bağlantı havuzunda en çok bu kadar işi aynı anda yürütür

/**
 * İşleri en çok [LANES] koldan yürütür. Üyeler ve mesajlar olmadan oda açılamaz: onlardaki hata isteği düşürür (uygulama eski uçlara
 * döner). Diğer parçalardan biri alınamazsa yalnız o parça null olur, oda yine açılır.
 */
export async function collectParts(parts, required, onError) {
  const out = {}; const list = Object.entries(parts); let next = 0;
  const lane = async () => {
    while (next < list.length) {
      const [name, load] = list[next]; next += 1;
      try { out[name] = await load(); } catch (e) {
        if (required.includes(name)) { next = list.length; throw e; }
        out[name] = null; onError(name, e);
      }
    }
  };
  await Promise.all(Array.from({ length: LANES }, lane));
  return out;
}

router.get('/:roomId/entry', requireAuth, userLimit('room_entry', 60, 60e3), async (req, res) => {
  const roomId = uuid(req.params.roomId, 'Oda');
  const me = req.user.id;
  const room = await activeRoom(roomId);
  const member = await memberOf(roomId, me);
  if (!member) throw fail('Önce odaya girin.', 403);
  const video = room.room_type === 'video';
  res.json(await collectParts({
    members: () => membersView(roomId, req.user, member.role),
    messages: () => recentMessages(roomId, member.joined_at, me, MESSAGES),
    config: () => appConfigFor(req),
    scoreboard: () => scoreboardView(roomId),
    micQueue: async () => ({ queue: await queueOf(roomId) }),
    pk: async () => { const id = await activePkOfRoom(roomId); return { pk: id ? await pkView(id) : null }; },
    ...(video ? {} : { roomPk: async () => { const p = await activeRoomPk(roomId); return { pk: p ? await roomPkView(p.id) : null }; } }),
    luckyBags: async () => ({ bags: await openBags(roomId, me) }),
    music: async () => ({ state: await musicState(roomId) }),
    rocket: async () => ({ rocket: await rocketView(roomId, me) }),
    game: async () => { const g = await openGameOfRoom(roomId); return { game: g ? await gameView(g.id, query, me) : null }; },
    ...(room.owner_id === me ? {} : { favorite: async () => ({ favorite: await isFavoriteHost(me, room.owner_id) }) }),
    standing: () => hostStanding(room.owner_id),
    activities: async () => ({ allowed: await canSeeActivities(me) }),
  }, ['members', 'messages'], (part, error) => log.warn('room_entry_part_failed', { roomId, part, error })));
});
