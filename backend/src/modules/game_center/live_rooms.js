// Game Center ana ekranı için "şu an oyun oynanan odalar" ve oyun başına oynayan sayısı.
//
// Yalnız OKUR (Coin, oturum, oda durumu değişmez). Gizli odalar listelenmez; şifreli oda kilitli olarak gösterilir.
// Herkese aynı sonuç döndüğü için 10 sn önbelleklenir (ana ekran her açılışta veritabanını yormasın).
import { query } from '../../infrastructure/database/database.js';
import { loadPublicRows } from '../users/users.service.js';
import { roomUser } from '../../shared/utils/views.js';
import { coverSql } from '../rooms/room_cover.service.js';

export const LIVE_ROOMS_LIMIT = 20;
const TTL_MS = 10_000;
const MAX_SEATS = { ludo: 4, tek: 9 };

let cache = null; // { at, value }

/** Önbelleği boşaltır (testler için). */
export function resetLiveRoomsCache() { cache = null; }

export async function liveRooms(now = Date.now()) {
  if (cache && now - cache.at < TTL_MS) return cache.value;
  const r = await query(
    `SELECT r.id, r.name, ${coverSql('r')} AS cover_url, r.room_type, r.owner_id, (r.password_hash IS NOT NULL) AS locked,
            g.game_type, g.status,
            (SELECT COUNT(*)::int FROM room_game_players p WHERE p.game_id = g.id) AS players,
            (SELECT COUNT(*)::int FROM room_members rm WHERE rm.room_id = r.id
               AND (rm.microphone OR rm.user_id NOT IN (SELECT id FROM active_ghosts))) AS member_count
       FROM room_games g JOIN rooms r ON r.id = g.room_id
      WHERE g.status IN ('waiting','playing') AND r.is_active = TRUE AND r.is_hidden = FALSE
      ORDER BY (g.status = 'waiting') DESC, member_count DESC, g.created_at DESC
      LIMIT $1`, [LIVE_ROOMS_LIMIT],
  );
  const owners = new Map((await loadPublicRows([...new Set(r.rows.map((x) => x.owner_id))])).map((u) => [u.id, u]));
  const rooms = r.rows.map((x) => ({
    id: x.id,
    name: x.name,
    cover: x.cover_url ?? '',
    roomType: x.room_type,
    locked: x.locked,
    owner: roomUser(owners.get(x.owner_id)),
    memberCount: x.member_count,
    game: { engine: x.game_type, status: x.status, players: x.players, maxPlayers: MAX_SEATS[x.game_type] ?? 4 },
  }));

  // Oyun başına oynayan: odadaki Ludo/TEK masaları (motor türüne göre) + odadışı Game Center oturumları (oyuna göre).
  // Oda masasının Game Center oturumu da masanın kendisini sayar; çift saymamak için internal_room oturumları dışarıda.
  const byEngine = Object.fromEntries((await query(
    `SELECT g.game_type AS engine, COUNT(p.*)::int AS n
       FROM room_games g JOIN rooms r ON r.id = g.room_id JOIN room_game_players p ON p.game_id = g.id
      WHERE g.status IN ('waiting','playing') AND r.is_active = TRUE GROUP BY g.game_type`,
  )).rows.map((x) => [x.engine, x.n]));
  const byGame = Object.fromEntries((await query(
    `SELECT s.game_id, COUNT(*)::int AS n
       FROM gc_session_players p JOIN gc_sessions s ON s.id = p.session_id JOIN gc_games gg ON gg.id = s.game_id
                                  JOIN gc_providers pr ON pr.id = gg.provider_id
      WHERE s.status IN ('waiting','playing') AND p.left_at IS NULL AND pr.kind <> 'internal_room'
      GROUP BY s.game_id`,
  )).rows.map((x) => [x.game_id, x.n]));

  const value = { rooms, playing: { byEngine, byGame } };
  cache = { at: now, value };
  return value;
}
