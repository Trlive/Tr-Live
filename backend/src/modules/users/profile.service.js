import { query } from '../../infrastructure/database/database.js';
import { HIDDEN_NAME, selfUser } from '../../shared/utils/views.js';
import { BASE_FEATURES } from '../system/wip.service.js';
import { presenceView } from '../rooms/presence.service.js';
import { roomGifRight } from '../rooms/room_cover.service.js';
import { loadPublicRow } from './users.service.js';
import { cpLevelFor } from './levels.rules.js';
import { publicUser } from '../../shared/utils/views.js';
import { honorTitlesOf } from '../events/honor_titles.service.js';

export async function equippedItems(userId, run = query) {
  const r = await run(
    `SELECT i.id, i.item_type, i.item_key, i.item_name, i.expires_at, i.metadata,
            COALESCE(f.image_url, e.animation_url, i.metadata->>'assetUrl') AS asset_url
     FROM inventory_items i
     LEFT JOIN frames f ON i.item_type = 'frame' AND f.id::text = i.item_key
     LEFT JOIN entrance_effects e ON i.item_type = 'entrance_effect' AND e.id::text = i.item_key
     WHERE i.user_id = $1 AND i.is_active = TRUE AND (i.expires_at IS NULL OR i.expires_at > NOW())
       AND COALESCE(i.metadata->>'equipped' = 'true', FALSE)
     ORDER BY i.created_at DESC, i.id DESC`,
    [userId],
  );
  // Tür başına görünen tek eşya: takılıların en yenisi (ödül kartı kişinin kendi kartının üstüne takılır, bkz. wearPrize).
  const seen = new Set();
  return r.rows.filter((x) => !seen.has(x.item_type) && seen.add(x.item_type)).map((x) => ({
    id: x.id, itemType: x.item_type, itemKey: x.item_key, itemName: x.item_name,
    expiresAt: x.expires_at, assetUrl: x.asset_url,
  }));
}

// Profil sayfası. Gizli kullanıcılar başkalarına yalnızca minimal bilgiyle görünür.
export async function loadProfile(viewerId, targetId) {
  const r = await query(
    `SELECT u.*, uw.level AS wip_level, uw.expires_at AS wip_expires_at, wt.name AS wip_name, wt.features AS wip_features, is_ghost(u.id) AS ghost,
            CASE WHEN u.birth_date IS NULL THEN NULL ELSE DATE_PART('year', AGE(u.birth_date))::int END AS age,
            si.special_id, si.expires_at AS special_id_until, hb.badge AS host_badge, hb.expires_at AS host_badge_until,
            (SELECT substring(ci.item_key FROM 5) FROM inventory_items ci
              WHERE ci.user_id = u.id AND ci.item_type = 'colored_id' AND ci.is_active = TRUE AND (ci.expires_at IS NULL OR ci.expires_at > NOW())
                AND COALESCE(ci.metadata->>'equipped' = 'true', FALSE) ORDER BY ci.created_at DESC LIMIT 1) AS id_color
     FROM users u
     LEFT JOIN special_ids si ON si.user_id = u.id AND si.expires_at > NOW()
     LEFT JOIN host_badges hb ON hb.user_id = u.id AND hb.expires_at > NOW()
     LEFT JOIN user_wip uw ON uw.user_id = u.id AND uw.is_active = TRUE AND uw.expires_at > NOW()
     LEFT JOIN wip_tiers wt ON wt.level = uw.level
     WHERE u.id = $1`,
    [targetId],
  );
  const u = r.rows[0];
  if (!u || u.account_status === 'deleted') return null;
  const isSelf = viewerId === targetId;

  if (u.is_hidden && !isSelf) {
    // Gizli kimlik: gerçek profil hiçbir yerden açılmaz; yalnızca gizli ad ve gizli ID.
    return {
      id: u.id, isHidden: true, hiddenId: u.hidden_alias ?? null, username: HIDDEN_NAME, displayName: HIDDEN_NAME, avatarUrl: null,
      coinLevel: null, giftLevel: null,
    };
  }

  const [counts, following, friendRel, items, family, broadcaster, ownedAgency, blocked] = await Promise.all([
    query(
      `SELECT (SELECT COUNT(*)::int FROM follows WHERE followed_id = $1) AS followers,
              (SELECT COUNT(*)::int FROM follows WHERE follower_id = $1) AS following,
              (SELECT COUNT(*)::int FROM profile_visitors WHERE profile_user_id = $1 AND last_visited_at > NOW() - INTERVAL '7 days') AS visitors,
              (SELECT COUNT(*)::int FROM friend_requests WHERE status = 'accepted' AND (requester_id = $1 OR target_id = $1)) AS friends`,
      [targetId],
    ),
    isSelf ? Promise.resolve({ rowCount: 0 }) : query(`SELECT 1 FROM follows WHERE follower_id = $1 AND followed_id = $2`, [viewerId, targetId]),
    isSelf ? Promise.resolve({ rows: [] }) : query(
      `SELECT requester_id, status FROM friend_requests
       WHERE (requester_id = $1 AND target_id = $2) OR (requester_id = $2 AND target_id = $1)`,
      [viewerId, targetId],
    ),
    equippedItems(targetId),
    query(
      `SELECT f.id, f.name, f.logo_url, f.level, fm.role FROM family_members fm
       JOIN families f ON f.id = fm.family_id AND f.is_active = TRUE WHERE fm.user_id = $1`,
      [targetId],
    ),
    query(
      `SELECT b.status, a.id AS agency_id, a.name AS agency_name, a.logo_url AS agency_logo
       FROM broadcasters b LEFT JOIN agencies a ON a.id = b.agency_id AND a.status = 'active' WHERE b.user_id = $1`,
      [targetId],
    ),
    isSelf ? query(`SELECT id, name, status FROM agencies WHERE owner_id = $1 AND status <> 'rejected'`, [targetId]) : Promise.resolve({ rows: [] }),
    // Engelleme ilişkisi varsa çevrimiçi durumu gösterilmez.
    isSelf ? Promise.resolve({ rowCount: 0 }) : query(
      `SELECT 1 FROM user_blocks WHERE (blocker_id = $1 AND blocked_id = $2) OR (blocker_id = $2 AND blocked_id = $1)`,
      [viewerId, targetId],
    ),
  ]);

  const f = family.rows[0];
  const b = broadcaster.rows[0];
  // CP: onaylı CP ilişkisi varsa eşi ve yakınlık seviyesi profilde görünür.
  let cp = null;
  if (u.cp_partner_id) {
    const [pa, pb] = u.id < u.cp_partner_id ? [u.id, u.cp_partner_id] : [u.cp_partner_id, u.id];
    const [pair, partner] = await Promise.all([
      query(`SELECT exp, relation_since FROM cp_pairs WHERE user_a = $1 AND user_b = $2 AND relation = 'cp'`, [pa, pb]),
      loadPublicRow(u.cp_partner_id),
    ]);
    if (pair.rows[0] && partner) {
      cp = { partner: publicUser(partner, viewerId), level: cpLevelFor(pair.rows[0].exp), exp: String(pair.rows[0].exp), since: pair.rows[0].relation_since };
    }
  }
  // Koruyucu: sahibin seçtiği (yoksa en çok puanlı) koruyucu profilde görünür (kişi koruyucuyu kapattıysa görünmez).
  let guardian = null;
  if (u.guardian_enabled !== false) {
    const g = (await query(
      `SELECT g.guardian_id, g.points FROM guardians g JOIN users gu ON gu.id = g.guardian_id AND gu.account_status = 'active'
       WHERE g.owner_id = $1 ORDER BY (g.guardian_id = $2) DESC, g.points DESC, g.created_at ASC LIMIT 1`,
      [targetId, u.guardian_shown_id ?? null],
    )).rows[0];
    const gRow = g ? await loadPublicRow(g.guardian_id) : null;
    if (gRow) guardian = { user: publicUser(gRow, viewerId), points: String(g.points) };
  }
  const profile = {
    id: u.id,
    publicId: u.public_id ?? null,
    specialId: u.special_id ?? null,
    hostBadge: u.host_badge ?? null,
    idColor: u.id_color ?? null,
    nameColor: u.wip_features?.nameColor ?? null,
    username: u.username,
    displayName: u.display_name,
    avatarUrl: u.avatar_url,
    coverUrl: u.cover_url,
    bio: u.bio,
    gender: u.gender,
    age: u.age,
    // Ülke/Bölgeyi gizle (WIP ayrıcalığı): başkalarına "Bilinmiyor" görünür; kişinin kendisi gerçek değeri görür.
    ...(u.hide_country && !isSelf ? { country: null, city: null, locationHidden: true } : { country: u.country, city: u.city }),
    coinLevel: u.coin_level,
    giftLevel: u.gift_level,
    createdAt: u.created_at,
    isHidden: Boolean(u.is_hidden),
    // Gizli moddayken odalarda görünen gizli ID: yalnızca kişinin kendisine (Ayarlar'da gösterilir).
    ...(isSelf ? { hiddenId: u.is_hidden ? (u.hidden_alias ?? null) : null } : {}),
    // Hayalet mod şu an gerçekten etkin mi (tercih açık + SWIP üyeliği sürüyor). Yalnızca kişinin kendisine.
    ...(isSelf ? { ghostActive: u.ghost === true } : {}),
    // Kurulum adımı (kayıt ekranı) alanları: yalnızca kişinin kendisine.
    ...(isSelf ? { region: u.region ?? 'uz', countryCode: u.country_code ?? null, setupDone: u.setup_done !== false, birthDate: u.birth_date ? String(u.birth_date).slice(0, 10) : null, hasPassword: Boolean(u.password_hash), language: u.language, phone: u.phone ?? null, phoneVerified: Boolean(u.phone && u.phone_verified_at), email: u.email ?? null, emailVerified: Boolean(u.email && u.email_verified_at) } : {}),
    followers: counts.rows[0].followers,
    following: counts.rows[0].following,
    isFollowing: following.rowCount > 0,
    friends: counts.rows[0].friends,
    friendStatus: isSelf ? null : (() => {
      const rel = friendRel.rows[0];
      if (!rel) return 'none';
      if (rel.status === 'accepted') return 'friends';
      return rel.requester_id === viewerId ? 'requested' : 'incoming';
    })(),
    wip: u.wip_level ? {
      level: u.wip_level, name: u.wip_name, expiresAt: u.wip_expires_at,
      features: { ...BASE_FEATURES, ...u.wip_features },
    } : null,
    equipped: items,
    // Profil başlığındaki WIP çerçevesi: ayrıca verilmiş takılı WIP çerçevesi; üyelik çerçevesi kapatıldıysa 0.
    wipFrame: (() => {
      const f = items.find((i) => i.itemType === 'frame' && String(i.itemKey).startsWith('wip:'));
      if (f) return Number(String(f.itemKey).slice(4)) || null;
      return u.wip_hidden?.frame === true ? 0 : null;
    })(),
    cp,
    honors: await honorTitlesOf(targetId), // onur unvanları (gizli kişi yukarıda elendi; kendisi kendi unvanını görür)
    guardian,
    guardianEnabled: u.guardian_enabled !== false,
    // Çevrimiçi / son görülme (kişi gizlemediyse). Kendi profilinde gösterilmez.
    presence: isSelf || blocked.rowCount ? null : presenceView(u),
    family: f ? { id: f.id, name: f.name, logoUrl: f.logo_url, level: f.level, role: f.role } : null,
    broadcaster: b && b.status === 'approved'
      ? { status: b.status, agency: b.agency_id ? { id: b.agency_id, name: b.agency_name, logoUrl: b.agency_logo } : null }
      : null,
  };

  if (isSelf) {
    // Ajans asistanlığı (Profil → Ajans Merkezi girişi) ve bekleyen asistan davetleri.
    const assistant = await query(
      `SELECT s.agency_id, a.name,
         (SELECT COUNT(*)::int FROM agency_assistants p JOIN agencies pa ON pa.id = p.agency_id AND pa.status = 'active'
           WHERE p.user_id = $1 AND p.status = 'pending' AND p.created_at > NOW() - INTERVAL '7 days') AS invites
       FROM (SELECT 1) one
       LEFT JOIN agency_assistants s ON s.user_id = $1 AND s.status = 'active'
       LEFT JOIN agencies a ON a.id = s.agency_id AND a.status = 'active'`, [targetId],
    );
    const badge = await query(
      `SELECT (SELECT COUNT(*)::int FROM profile_visitors WHERE profile_user_id = $1 AND last_visited_at > $2
                 AND last_visited_at > NOW() - INTERVAL '7 days') AS new_visitors,
              (SELECT COUNT(*)::int FROM follows WHERE followed_id = $1 AND created_at > $3) AS new_followers,
              (SELECT COUNT(*)::int FROM friend_requests WHERE target_id = $1 AND status = 'pending') AS friend_requests`,
      [targetId, u.visitors_seen_at, u.followers_seen_at],
    );
    Object.assign(profile, selfUser(u), {
      newVisitors: badge.rows[0].new_visitors, newFollowers: badge.rows[0].new_followers, friendRequests: badge.rows[0].friend_requests,
      followers: profile.followers, following: profile.following, visitorCount: counts.rows[0].visitors,
      broadcasterStatus: b?.status ?? null,
      agencyOwned: ownedAgency.rows[0] ? { id: ownedAgency.rows[0].id, name: ownedAgency.rows[0].name, status: ownedAgency.rows[0].status } : null,
      agencyAssistant: assistant.rows[0]?.name ? { agencyId: assistant.rows[0].agency_id, agencyName: assistant.rows[0].name } : null,
      assistantInvites: assistant.rows[0]?.invites ?? 0,
      roomGif: await roomGifRight(targetId), // oda kapağına kendi GIF'ini koyabilir
      specialIdUntil: u.special_id_until ?? null, hostBadgeUntil: u.host_badge_until ?? null,
      wip: profile.wip, equipped: items, family: profile.family, broadcaster: profile.broadcaster, cp,
    });
  }
  return profile;
}
