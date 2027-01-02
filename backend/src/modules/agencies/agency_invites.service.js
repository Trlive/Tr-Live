// Yayıncı davetleri ve hoş geldin paketleri (Ajans Merkezi → Yayıncı Merkezi).
//
//  - Ajans sahibi ya da asistanı bir ya da birden çok ID yazar ("," veya ";" ile ayrılmış); her ID'nin sonucu ayrı döner.
//  - Davet 7 gün geçerlidir (BROADCASTER_INVITE_DAYS); yanıtlanmayan davet 'expired' olur ve davet geçmişinde görünür.
//  - Herhangi bir ajanstaki yayıncı davet edilemez (panelden açılabilir: inviteOtherAgency → kabul ederse ajans değiştirme isteği).
//  - Davet, kişinin uygulamadaki "Ajans Mesajı" kartına ve telefon bildirimine düşer.
import { query, tx } from '../../infrastructure/database/database.js';
import { hub } from '../../infrastructure/websocket/realtime.js';
import { fail } from '../../shared/errors/http.js';
import { notifyUser, pushOnly } from '../notifications/notify.service.js';
import { loadPayConfig } from '../payroll/agency_metrics.service.js';
import { grantWip } from '../payroll/agency_rewards.service.js';
import { grantStoreItem } from '../rooms/rocket.service.js';
import { ghostNow, refreshGhost } from '../rooms/ghost.service.js';
import { announceUserChange } from '../users/users.service.js';
import { pauseLowerWip } from '../users/wip_pause.service.js';
import { HIDDEN_NAME } from '../../shared/utils/views.js';
import { BROADCASTER_INVITE_DAYS, expireBroadcasterInvites } from './agency_ops.service.js';

export const INVITE_BATCH_MAX = 20;
const OPEN_INVITES_MAX = 200; // bir ajansın yanıt bekleyen daveti (rastgele ID'lere toplu davet gönderilmesin)

const member = (x) => ({ id: x.id, username: x.username, displayName: x.display_name, avatarUrl: x.avatar_url, publicId: x.public_id ?? undefined });
const expiryOf = (createdAt) => new Date(new Date(createdAt).getTime() + BROADCASTER_INVITE_DAYS * 86400e3);

/** "123, 456; 789" → ["123","456","789"] (yinelenen atılır). */
export function parseIds(raw) {
  const parts = (Array.isArray(raw) ? raw.join(',') : String(raw ?? '')).split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
  return [...new Set(parts)];
}

/** Kullanıcı numarası (ya da süresi geçmemiş özel ID) → etkin kullanıcılar. Dönüş: Map numara → satır. */
async function usersByIds(ids, run = query) {
  const r = await run(
    `SELECT u.id, u.username, u.display_name, u.avatar_url, u.public_id, s.special_id
       FROM users u LEFT JOIN special_ids s ON s.user_id = u.id AND s.expires_at > NOW()
      WHERE (u.public_id = ANY($1::text[]) OR s.special_id = ANY($1::text[])) AND u.account_status = 'active'`, [ids],
  );
  const out = new Map();
  for (const u of r.rows) {
    if (u.special_id && ids.includes(u.special_id)) out.set(u.special_id, u);
    if (ids.includes(u.public_id)) out.set(u.public_id, u);
  }
  return out;
}

/** Tek kullanıcı numarası → satır (yoksa 404). */
export async function userByPublicId(raw, run = query) {
  const id = String(raw ?? '').trim();
  if (!/^[0-9A-Za-z]{1,20}$/.test(id)) throw fail('Geçerli bir ID girin.');
  const u = (await usersByIds([id], run)).get(id);
  if (!u) throw fail('Bu ID ile kullanıcı bulunamadı.', 404);
  return u;
}

// Türkçe harf ayrımı gözetilmez: "cinar" yazan "Çınar"ı, "ipek" yazan "İpek"i bulur. İki taraf da aynı biçime çevrilir.
const TR_FROM = 'ıİçÇğĞöÖşŞüÜ';
const TR_TO = 'iiccggoossuu';
const foldText = (s) => s.replace(/[ıİçÇğĞöÖşŞüÜ]/g, (c) => TR_TO[TR_FROM.indexOf(c)]).toLowerCase();
const foldSql = (col) => `lower(translate(${col}, '${TR_FROM}', '${TR_TO}'))`;

/**
 * Ara: isim / kullanıcı adı / ID ile kişi bulur; virgülle ayrılmış birden çok ID de yazılabilir. Gizli kullanıcı yalnız tam ID'siyle ve
 * adı gizli olarak çıkar; engelleşilen kişiler çıkmaz. Her kişinin durumu birlikte döner (ajansta mı, daveti / paketi var mı): gitmeyecek
 * davet baştan görülür. Son söz yine gönderme ucundadır.
 */
export async function findPeople(acc, viewer, raw) {
  const q = String(raw ?? '').trim().replace(/^@/, '');
  const many = /[,;]/.test(q) || /^\d+(\s+\d+)+$/.test(q);
  if (q.length < 2) throw fail('Arama için en az 2 karakter girin.');
  if (!many && q.length > 50) throw fail('Arama metni çok uzun.');
  const ids = (many ? parseIds(q) : [q]).filter((x) => /^[0-9A-Za-z]{1,20}$/.test(x));
  if (many && parseIds(q).length > INVITE_BATCH_MAX) throw fail(`Tek seferde en fazla ${INVITE_BATCH_MAX} ID yazılabilir.`);
  const like = many ? null : `%${foldText(q).replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const rows = (await query(
    `SELECT u.id, u.username, u.display_name, u.avatar_url, u.public_id, u.is_hidden, s.special_id, b.agency_id, b.status AS host_status,
       (u.public_id = ANY($1::text[]) OR COALESCE(s.special_id = ANY($1::text[]), FALSE)) AS exact,
       EXISTS (SELECT 1 FROM agency_requests r WHERE r.agency_id = $3 AND r.user_id = u.id AND r.status = 'pending'
                  AND r.created_at > NOW() - ($5::int * INTERVAL '1 day')) AS invited,
       EXISTS (SELECT 1 FROM agency_welcome_packs w WHERE w.agency_id = $3 AND w.user_id = u.id) AS packed
     FROM users u LEFT JOIN special_ids s ON s.user_id = u.id AND s.expires_at > NOW() LEFT JOIN broadcasters b ON b.user_id = u.id
     WHERE u.account_status = 'active'
       AND (u.public_id = ANY($1::text[]) OR s.special_id = ANY($1::text[])
            OR (u.is_hidden = FALSE AND (${foldSql('u.username')} LIKE $2 ESCAPE '\\' OR ${foldSql('u.display_name')} LIKE $2 ESCAPE '\\')))
       AND NOT EXISTS (SELECT 1 FROM user_blocks x WHERE (x.blocker_id = $4 AND x.blocked_id = u.id) OR (x.blocker_id = u.id AND x.blocked_id = $4))
     ORDER BY exact DESC, (lower(u.username) = $6) DESC, u.username LIMIT 20`,
    [ids, like, acc.agency.id, viewer.id, BROADCASTER_INVITE_DAYS, q.toLowerCase()],
  )).rows;
  const typed = (u) => ids.find((x) => x === u.public_id || x === u.special_id);
  return {
    people: rows.map((u) => ({
      ...(u.is_hidden ? { id: u.id, username: HIDDEN_NAME, displayName: HIDDEN_NAME, avatarUrl: null, publicId: typed(u) } : member(u)),
      exact: u.exact === true, self: u.id === viewer.id,
      host: u.host_status === 'suspended' ? 'suspended' : (u.agency_id ? (u.agency_id === acc.agency.id ? 'mine' : 'other') : null),
      invited: u.invited, packed: u.packed,
    })),
    missing: many ? ids.filter((x) => !rows.some((u) => x === u.public_id || x === u.special_id)) : [],
  };
}

/** Yayıncı daveti (ajans sahibi ya da asistan). */
export async function sendBroadcasterInvite(acc, inviter, userId) {
  const a = acc.agency;
  if (a.status !== 'active') throw fail('Ajans henüz aktif değil.', 409);
  if (userId === inviter.id) throw fail('Kendinizi davet edemezsiniz.');
  const target = (await query(
    `SELECT account_status, EXISTS (SELECT 1 FROM user_blocks b WHERE b.blocker_id = $1 AND b.blocked_id = $2) AS blocked FROM users WHERE id = $1`, [userId, inviter.id],
  )).rows[0];
  if (!target || target.account_status !== 'active') throw fail('Kullanıcı bulunamadı.', 404);
  if (target.blocked) throw fail('Bu kullanıcı davet edilemez.', 403);
  const b = (await query(`SELECT status, agency_id FROM broadcasters WHERE user_id = $1`, [userId])).rows[0];
  if (b?.status === 'suspended') throw fail('Bu kullanıcının yayıncılığı askıya alınmış; davet edilemez.', 409);
  if (b?.agency_id === a.id) throw fail('Bu yayıncı zaten ajansınızda.', 409);
  const other = Boolean(b?.agency_id);
  if (other && !(await loadPayConfig()).settings.inviteOtherAgency) throw fail('Herhangi bir ajansta bulunan yayıncılar davet edilemez.', 409);
  if ((await query(`SELECT 1 FROM agency_transfers WHERE user_id = $1 AND status IN ('pending_source','pending_platform')`, [userId])).rowCount) {
    throw fail('Bu yayıncının bekleyen bir transfer isteği var.', 409);
  }
  await expireBroadcasterInvites(query, { userId });
  const open = (await query(`SELECT COUNT(*)::int AS n FROM agency_requests WHERE agency_id = $1 AND status = 'pending'`, [a.id])).rows[0].n;
  if (open >= OPEN_INVITES_MAX) throw fail('Yanıt bekleyen çok fazla davetiniz var. Önce eski davetleri geri alın ya da sonuçlanmasını bekleyin.', 429);
  let id;
  try {
    id = (await query(
      `INSERT INTO agency_requests(agency_id, user_id, direction, invited_by) VALUES($1,$2,'invite',$3) RETURNING id`,
      [a.id, userId, acc.role === 'assistant' ? inviter.id : null],
    )).rows[0].id;
  } catch (error) {
    if (error.code === '23505') throw fail('Bu kullanıcı için bekleyen bir davet zaten var.', 409);
    throw error;
  }
  // Davet, kullanıcının Mesajlar sayfasındaki "Ajans Mesajı" sohbetine düşer; uygulama kapalıysa telefon bildirimi gider.
  hub.sendToUser(userId, { type: 'agency_invite', requestId: id, agency: { id: a.id, name: a.name, logoUrl: a.logo_url }, transfer: other });
  void pushOnly(userId, {
    kind: 'agency_invite', title: 'Ajans Mesajı', body: `"${a.name}" ajansı seni yayıncı olarak davet etti. ${BROADCASTER_INVITE_DAYS} gün içinde yanıtla.`,
    channel: 'trlive_messages', tag: `ajans-${id}`, data: { requestId: id },
  });
  return { requestId: id, transfer: other };
}

/** Birden çok ID'ye davet. Dönüş: [{ id, ok, name, message }] — biri başarısız olsa da diğerleri gider. */
export async function inviteMany(acc, inviter, raw) {
  const ids = parseIds(raw);
  if (!ids.length) throw fail('En az bir ID yazın.');
  if (ids.length > INVITE_BATCH_MAX) throw fail(`Tek seferde en fazla ${INVITE_BATCH_MAX} ID yazılabilir.`);
  const found = await usersByIds(ids.filter((x) => /^[0-9A-Za-z]{1,20}$/.test(x)));
  const results = [];
  for (const id of ids) {
    const u = found.get(id);
    if (!u) { results.push({ id, ok: false, name: null, message: 'Bu ID ile kullanıcı bulunamadı.' }); continue; }
    try {
      await sendBroadcasterInvite(acc, inviter, u.id);
      results.push({ id, ok: true, name: u.display_name || u.username, message: 'Davet gönderildi.' });
    } catch (error) {
      if (!error.status) throw error;
      results.push({ id, ok: false, name: u.display_name || u.username, message: error.message });
    }
  }
  return results;
}

/** Davetin görünen durumu: pending · expired · joined · transfer (eski ajansın onayı bekleniyor) · rejected · cancelled. */
export function inviteState(q) {
  if (q.status === 'pending') return expiryOf(q.created_at) <= new Date() ? 'expired' : 'pending';
  if (q.status !== 'accepted') return q.status;
  if (q.transfer_status === 'pending_source' || q.transfer_status === 'pending_platform') return 'transfer';
  return q.transfer_status === 'rejected' || q.transfer_status === 'cancelled' ? 'rejected' : 'joined';
}
const TRANSFER_OF = `LEFT JOIN LATERAL (
    SELECT t.status FROM agency_transfers t WHERE t.user_id = q.user_id AND t.to_agency_id = q.agency_id AND t.kind = 'transfer' AND t.created_at >= q.created_at
     ORDER BY t.created_at LIMIT 1) tr ON TRUE`;

/** Davet geçmişi (son 300 davet). Asistan yalnız kendi davetlerini görür. */
export async function inviteHistory(acc, userId, state = 'all') {
  const rows = (await query(
    `SELECT q.id AS request_id, q.status, q.created_at, q.responded_at, q.invited_by, iu.display_name AS invited_by_name, tr.status AS transfer_status,
       u.id, u.username, u.display_name, u.avatar_url, u.public_id
     FROM agency_requests q JOIN users u ON u.id = q.user_id LEFT JOIN users iu ON iu.id = q.invited_by ${TRANSFER_OF}
     WHERE q.agency_id = $1 AND q.direction = 'invite' AND ($2::uuid IS NULL OR q.invited_by = $2)
     ORDER BY q.created_at DESC LIMIT 300`, [acc.agency.id, acc.role === 'assistant' ? userId : null],
  )).rows.map((q) => ({
    id: q.request_id, state: inviteState(q), createdAt: q.created_at, expiresAt: expiryOf(q.created_at), respondedAt: q.responded_at,
    user: member(q), invitedBy: q.invited_by ? { id: q.invited_by, displayName: q.invited_by_name } : null,
  }));
  const counts = { all: rows.length };
  for (const r of rows) counts[r.state] = (counts[r.state] ?? 0) + 1;
  const { settings } = await loadPayConfig();
  return {
    inviteDays: BROADCASTER_INVITE_DAYS, inviteOtherAgency: settings.inviteOtherAgency === true, batchMax: INVITE_BATCH_MAX,
    counts, invites: state === 'all' ? rows : rows.filter((r) => r.state === state),
  };
}

/** Davet edilen kişinin "Ajans Mesajı" kartları: davet eden, ajans (ad, ID, üye sayısı), durum. Son 30 gün. */
export async function invitesFor(userId) {
  const rows = (await query(
    `SELECT q.id AS request_id, q.status, q.created_at, q.responded_at, tr.status AS transfer_status,
       a.id AS agency_id, a.name AS agency_name, a.logo_url, a.agency_code, a.status AS agency_status,
       (SELECT COUNT(*)::int FROM broadcasters b WHERE b.agency_id = a.id AND b.status = 'approved') AS hosts,
       (SELECT b.agency_id FROM broadcasters b WHERE b.user_id = q.user_id AND b.status = 'approved') AS current_agency,
       u.id, u.username, u.display_name, u.avatar_url, u.public_id
     FROM agency_requests q JOIN agencies a ON a.id = q.agency_id JOIN users u ON u.id = COALESCE(q.invited_by, a.owner_id) ${TRANSFER_OF}
     WHERE q.user_id = $1 AND q.direction = 'invite' AND q.created_at > NOW() - INTERVAL '30 days'
     ORDER BY q.created_at DESC LIMIT 30`, [userId],
  )).rows;
  return rows.map((q) => {
    const state = inviteState(q);
    return {
      id: q.request_id, state: state === 'pending' && q.agency_status !== 'active' ? 'cancelled' : state,
      createdAt: q.created_at, expiresAt: expiryOf(q.created_at), respondedAt: q.responded_at,
      transfer: Boolean(q.current_agency && q.current_agency !== q.agency_id),
      inviter: member(q),
      agency: { id: q.agency_id, name: q.agency_name, logoUrl: q.logo_url, agencyCode: q.agency_code ?? null, hosts: q.hosts },
    };
  });
}

// ---------------------------------------------------------------- Hoş geldin paketi
// Süreli WIP 10 üyeliği ve süs eşyaları (çerçeve, sohbet balonu, giriş efekti). Coin içermez, satılmaz.
const PACK_ITEMS = ['style:frame_sapphire', 'style:bubble_sapphire', 'style:entry_sapphire'];
const PACK_WIP = 10;

const packItems = async (run = query) => (await run(
  `SELECT id, name, category, image_url, ref_id FROM store_items WHERE image_url = ANY($1::text[]) AND is_active = TRUE ORDER BY array_position($1::text[], image_url)`,
  [PACK_ITEMS],
)).rows;

export async function welcomePacks(agencyId) {
  const { settings } = await loadPayConfig();
  const sent = (await query(
    `SELECT w.created_at, w.days, u.id, u.username, u.display_name, u.avatar_url, u.public_id FROM agency_welcome_packs w JOIN users u ON u.id = w.user_id
     WHERE w.agency_id = $1 ORDER BY w.created_at DESC`, [agencyId],
  )).rows;
  return {
    total: settings.welcomePackCount, sent: sent.length, remaining: Math.max(0, settings.welcomePackCount - sent.length), days: settings.welcomePackDays,
    wip: settings.welcomePackWipDays > 0 ? { level: PACK_WIP, days: settings.welcomePackWipDays } : null,
    items: (await packItems()).map((i) => ({ name: i.name, category: i.category, imageUrl: i.image_url })),
    recipients: sent.slice(0, 50).map((x) => ({ ...member(x), createdAt: x.created_at, days: x.days })),
  };
}

/**
 * Bir kişiye hoş geldin paketi gönderir (ajans sahibi). Aynı kişiye aynı ajanstan bir kez.
 * WIP 10: daha yüksek üyeliği olana eklenmez; WIP 10 olanın süresi uzar; daha düşük üyeliğin kalan süresi saklanır, hediye bitince sürer.
 */
export async function sendWelcomePack(acc, sender, rawId) {
  const a = acc.agency;
  const u = await userByPublicId(rawId);
  if (u.id === sender.id) throw fail('Paketi kendinize gönderemezsiniz.');
  const { settings } = await loadPayConfig();
  const days = settings.welcomePackDays;
  const wipDays = settings.welcomePackWipDays;
  const wasGhost = await ghostNow(u.id);
  const gift = await tx(async (c) => {
    const run = (t, p) => c.query(t, p);
    await run(`SELECT 1 FROM agencies WHERE id = $1 FOR UPDATE`, [a.id]); // aynı anda iki gönderim sınırı aşmasın
    const n = (await run(`SELECT COUNT(*)::int AS n FROM agency_welcome_packs WHERE agency_id = $1`, [a.id])).rows[0].n;
    if (n >= settings.welcomePackCount) throw fail('Hoş geldin paketiniz kalmadı.', 409);
    const items = await packItems(run);
    if (!items.length) throw fail('Hoş geldin paketi şu an hazır değil.', 409);
    const paused = wipDays > 0 ? await pauseLowerWip(run, u.id, PACK_WIP) : null;
    const wip = wipDays > 0 && !(await grantWip(c, u.id, PACK_WIP, wipDays)).skipped;
    const given = items.map((i) => ({ id: i.id, name: i.name, category: i.category }));
    if (wip) given.unshift({ name: `WIP ${PACK_WIP}`, category: 'wip', days: wipDays });
    const ins = await run(
      `INSERT INTO agency_welcome_packs(agency_id, user_id, sent_by, items, days) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id`,
      [a.id, u.id, sender.id, JSON.stringify(given), days],
    );
    if (!ins.rowCount) throw fail('Bu kişiye daha önce hoş geldin paketi gönderildi.', 409);
    // WIP üyeliğinin kendi çerçevesi, balonu ve giriş efekti görünsün: paketteki eşyalar çantaya girer, kişi isterse takar.
    for (const item of items) await grantStoreItem(run, u.id, item, days, 'Hoş geldin paketi', { wear: wipDays === 0 });
    return { wip, paused };
  });
  await refreshGhost(u.id, wasGhost);
  announceUserChange(u.id); // üyelik ve görünüm odada hemen değişsin
  await notifyUser(u.id, 'agency_notice', 'Hoş geldin paketi 🎁', gift.wip
    ? `"${a.name}" ajansı sana ${wipDays} günlük WIP ${PACK_WIP} üyeliği ile ${days} günlük çerçeve, sohbet balonu ve giriş efekti gönderdi. Görünüm'den kullanabilirsin.`
    : `"${a.name}" ajansı sana ${days} günlük çerçeve, sohbet balonu ve giriş efekti gönderdi. Görünüm'den kullanabilirsin.`, { agencyId: a.id });
  if (gift.paused) {
    await notifyUser(u.id, 'agency_notice', 'WIP üyeliğin duruyor',
      `WIP ${gift.paused} üyeliğinin kalan süresi saklandı. Hediye WIP ${PACK_WIP} bitince kaldığı yerden devam eder.`, { agencyId: a.id });
  }
  return { name: u.display_name || u.username, wip: gift.wip, wipKept: wipDays > 0 && !gift.wip };
}
