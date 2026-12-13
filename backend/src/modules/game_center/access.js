// Game Center — merkezi erişim (görünürlük) kararı. TEK karar noktası; mobil uygulama yalnız sunucunun döndürdüğünü gösterir.
//
// Aynı karar şu noktaların hepsinde uygulanır (giriş noktası → çağrı):
//   oyun listesi / ayrıntı / favori       catalog.playableGames → decide()
//   oda masası, tek kişilik, lobi, katılma catalog.playableGame (createSession, quickMatch, joinLocked)
//   masasız açılış (sağlayıcı oyunu)       catalog.playableGame (direct.openDirect)
//   masayı başlatma (masa sahibi)          assertGameAccess (sessions.startSession)
//   yeniden bağlanma / açılış bileti       assertGameAccess (sessions.launch)
//   davet                                  allowedUserIds (sessions.invite: erişimi olmayana davet gitmez)
//   yeni harcama (tur girişi, geçit debit) assertGameAccess (direct.providerOpOn 'entry', wallet_gateway outcome.debit)
//
// Kararın girdileri YALNIZ veritabanından okunur: kullanıcı kimliği oturum biletinden (requireAuth), seviye users satırından
// (gönderilen Coin + yönetim farkı → Seviye Merkezi seviyesi), seçili kullanıcı listesi gc_game_access'ten. İstemcinin
// gönderdiği hiçbir başlık ya da gövde alanı (seviye, kullanıcı kimliği) karara girmez.
// Önbellek YOKTUR: politika her istekte okunur, iki sunucu süreci aynı anda aynı kararı verir.
//
// Erişimi kalkan oyuncu: yeni oturum açamaz, masaya katılamaz, açılış bileti alamaz, yeni tura Coin yatıramaz. Süren turun
// kazanç / iade / kapanış işlemleri (sağlayıcı credit, refund, settle, rollback; masa sonucu ve zamanlayıcı iadeleri) erişime
// BAĞLI DEĞİLDİR: Coin yarım kalmaz, mevcut iade ve mutabakat kurallarıyla tamamlanır.
import { query } from '../../infrastructure/database/database.js';
import { fail } from '../../shared/errors/http.js';
import { levelFromExp, levelExp, MAX_LEVEL } from '../users/levels.rules.js';

export const VISIBILITY_MODES = Object.freeze(['all_users', 'min_level', 'selected_users']);
export const MAX_ALLOWLIST = 5000;

/**
 * Saf karar. game: { status, published_version, test_user_ids, visibility_mode, min_level }; allowlisted: bu kullanıcı listede mi.
 * viewer: { id, level, active }. Dönen: { ok, reason, tester }.
 *   reason: inactive | unpublished | level | not_selected | policy
 * Test durumundaki oyunun test listesindeki kişi TASLAĞI görür (açıkça adıyla seçilmiştir; görünürlük kuralı ona uygulanmaz).
 * Bilinmeyen görünürlük değeri → kapalı (fail closed).
 */
export function decide(game, viewer, allowlisted = false) {
  if (!viewer || viewer.active !== true) return { ok: false, reason: 'inactive' };
  const g = game ?? {};
  if (g.status === 'test' && (g.test_user_ids ?? []).includes(viewer.id)) return { ok: true, tester: true };
  if (!['published', 'test'].includes(g.status) || !g.published_version) return { ok: false, reason: 'unpublished' };
  switch (g.visibility_mode) {
    case 'all_users': return { ok: true };
    case 'min_level': return Number(viewer.level) >= Number(g.min_level ?? 0) ? { ok: true } : { ok: false, reason: 'level' };
    case 'selected_users': return allowlisted ? { ok: true } : { ok: false, reason: 'not_selected' };
    default: return { ok: false, reason: 'policy' };
  }
}

/** Kullanıcının karar girdileri (veritabanından). Hesap yoksa ya da etkin değilse active=false. */
export async function viewerOf(run, userId) {
  if (!userId) return { id: null, level: 0, active: false };
  const u = (await run(`SELECT id, account_status, total_sent_coins, level_exp_bonus FROM users WHERE id = $1`, [userId])).rows[0];
  if (!u) return { id: userId, level: 0, active: false };
  return { id: u.id, level: levelFromExp(levelExp(u.total_sent_coins, u.level_exp_bonus)), active: u.account_status === 'active' };
}

/** Kullanıcı seviyesi (karar ile aynı hesap; panelde gösterilir). */
export const levelOfRow = (u) => levelFromExp(levelExp(u.total_sent_coins, u.level_exp_bonus));

const POLICY_SQL = `SELECT g.id, g.status, g.published_version, g.test_user_ids, g.visibility_mode, g.min_level,
                           EXISTS (SELECT 1 FROM gc_game_access a WHERE a.game_id = g.id AND a.user_id = $2) AS allowlisted
                      FROM gc_games g WHERE g.id = $1`;

/** Tek oyun için karar (oturum içi işlemler). */
export async function gameAccess(run, gameId, userId) {
  const g = (await run(POLICY_SQL, [gameId, userId])).rows[0];
  if (!g) return { ok: false, reason: 'unpublished' };
  return decide(g, await viewerOf(run, userId), g.allowlisted === true);
}

const DENY_MESSAGE = {
  inactive: 'Hesap etkin değil.',
  unpublished: 'Bu oyun şu an açık değil.',
  level: 'Bu oyun senin seviyende açık değil.',
  not_selected: 'Bu oyun sana açık değil.',
  policy: 'Bu oyun sana açık değil.',
};

/** Erişim yoksa 403 (appCode game_access) fırlatır. Oturum içindeki yeni işlemler için. */
export async function assertGameAccess(run, gameId, userId) {
  const d = await gameAccess(run, gameId, userId);
  if (!d.ok) throw Object.assign(fail(DENY_MESSAGE[d.reason] ?? DENY_MESSAGE.policy, 403), { appCode: 'game_access', reason: d.reason });
  return d;
}

/** Verilen kullanıcılardan bu oyuna erişimi olanlar (davet süzgeci). */
export async function allowedUserIds(run, gameId, userIds) {
  if (!userIds.length) return [];
  const g = (await run(POLICY_SQL, [gameId, null])).rows[0];
  if (!g) return [];
  const users = (await run(
    `SELECT u.id, u.account_status, u.total_sent_coins, u.level_exp_bonus,
            EXISTS (SELECT 1 FROM gc_game_access a WHERE a.game_id = $1 AND a.user_id = u.id) AS allowlisted
       FROM users u WHERE u.id = ANY($2::uuid[])`, [gameId, userIds],
  )).rows;
  return users
    .filter((u) => decide(g, { id: u.id, level: levelOfRow(u), active: u.account_status === 'active' }, u.allowlisted === true).ok)
    .map((u) => u.id);
}

// ------------------------------------------------------------------ yönetim (politika değişikliği: owner)

/** Panelden gelen politika alanlarını doğrular. */
export function normalizePolicyInput(b = {}) {
  const mode = String(b.visibilityMode ?? '');
  if (!VISIBILITY_MODES.includes(mode)) throw fail('Görünürlük biçimi geçersiz (all_users / min_level / selected_users).');
  const lvl = b.minLevel === undefined || b.minLevel === null || b.minLevel === '' ? 0 : Number(b.minLevel);
  if (!Number.isInteger(lvl) || lvl < 0 || lvl > MAX_LEVEL) throw fail(`En düşük seviye 0–${MAX_LEVEL} arasında tam sayı olmalı.`);
  if (mode === 'min_level' && lvl < 1) throw fail('Seviye kuralında en düşük seviye en az 1 olmalı.');
  const ids = (v, field) => {
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v) || v.length > 500) throw fail(`${field} geçersiz (en çok 500 kimlik).`);
    const out = [...new Set(v.map(String))];
    if (out.some((x) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x))) throw fail(`${field}: yalnız hesap kimliği (UUID) kabul edilir.`);
    return out.map((x) => x.toLowerCase());
  };
  const add = ids(b.addUserIds, 'Eklenecek kullanıcılar');
  const remove = ids(b.removeUserIds, 'Çıkarılacak kullanıcılar');
  if (add.some((x) => remove.includes(x))) throw fail('Aynı kullanıcı hem eklenip hem çıkarılamaz.');
  const expected = b.expectedVersion === undefined || b.expectedVersion === null ? null : Number(b.expectedVersion);
  if (expected !== null && (!Number.isInteger(expected) || expected < 1)) throw fail('Politika sürümü geçersiz.');
  return { mode, minLevel: mode === 'min_level' ? lvl : 0, add, remove, expected };
}

/**
 * Politika değişikliği (owner). Tek işlem: oyun satırı kilitlenir; beklenen sürüm tutmazsa 409 (başka biri değiştirmiş).
 * Eklenecek kimlikler gerçek ve ETKİN hesap olmalıdır (kullanıcı adıyla eşleştirme yok). Denetim: gc_events 'owner.access'.
 */
export async function setPolicy(c, gameId, body, ownerId) {
  const p = normalizePolicyInput(body);
  const run = (t, v) => c.query(t, v);
  const cur = (await run(`SELECT id, visibility_mode, min_level, access_version FROM gc_games WHERE id = $1 FOR UPDATE`, [gameId])).rows[0];
  if (!cur) throw fail('Oyun bulunamadı.', 404);
  if (p.expected !== null && p.expected !== cur.access_version) {
    throw Object.assign(fail('Görünürlük başka bir yönetici tarafından değiştirildi; sayfayı yenileyip yeniden deneyin.', 409), { appCode: 'access_version' });
  }
  if (p.add.length) {
    const ok = (await run(`SELECT id FROM users WHERE id = ANY($1::uuid[]) AND account_status = 'active'`, [p.add])).rows.map((r) => r.id);
    const missing = p.add.filter((x) => !ok.includes(x));
    if (missing.length) throw Object.assign(fail(`Bulunamayan ya da etkin olmayan hesap: ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? '…' : ''}`, 400), { missing });
  }
  const count = Number((await run(`SELECT COUNT(*)::int AS n FROM gc_game_access WHERE game_id = $1`, [gameId])).rows[0].n);
  if (count + p.add.length > MAX_ALLOWLIST) throw fail(`Seçili kullanıcı listesi en çok ${MAX_ALLOWLIST} kişi olabilir.`);
  const added = p.add.length ? (await run(
    `INSERT INTO gc_game_access(game_id, user_id, added_by) SELECT $1, u, $3 FROM unnest($2::uuid[]) AS u
     ON CONFLICT DO NOTHING RETURNING user_id`, [gameId, p.add, ownerId],
  )).rows.map((r) => r.user_id) : [];
  const removed = p.remove.length ? (await run(
    `DELETE FROM gc_game_access WHERE game_id = $1 AND user_id = ANY($2::uuid[]) RETURNING user_id`, [gameId, p.remove],
  )).rows.map((r) => r.user_id) : [];
  const changed = cur.visibility_mode !== p.mode || cur.min_level !== p.minLevel || added.length || removed.length;
  if (!changed) return { version: cur.access_version, changed: false };
  const version = (await run(
    `UPDATE gc_games SET visibility_mode = $2, min_level = $3, access_version = access_version + 1, access_updated_by = $4,
            access_updated_at = NOW(), updated_at = NOW() WHERE id = $1 RETURNING access_version`,
    [gameId, p.mode, p.minLevel, ownerId],
  )).rows[0].access_version;
  await run(
    `INSERT INTO gc_events(game_id, user_id, source, type, payload) VALUES($1,$2,'server','owner.access',$3)`,
    [gameId, ownerId, JSON.stringify({
      version, before: { mode: cur.visibility_mode, minLevel: cur.min_level }, after: { mode: p.mode, minLevel: p.minLevel },
      added: added.slice(0, 100), removed: removed.slice(0, 100), addedCount: added.length, removedCount: removed.length,
    })],
  );
  return { version, changed: true, added: added.length, removed: removed.length };
}

/** Panel: politika + seçili kullanıcılar (sayfalı) + kişi sayısı. */
export async function policyView(gameId, { limit = 200, offset = 0 } = {}) {
  const g = (await query(
    `SELECT g.id, g.visibility_mode, g.min_level, g.access_version, g.access_updated_at, g.access_updated_by,
            ub.display_name AS updated_by_name, (SELECT COUNT(*)::int FROM gc_game_access a WHERE a.game_id = g.id) AS selected_count
       FROM gc_games g LEFT JOIN users ub ON ub.id = g.access_updated_by WHERE g.id = $1`, [gameId],
  )).rows[0];
  if (!g) throw fail('Oyun bulunamadı.', 404);
  const users = (await query(
    `SELECT a.user_id, a.added_at, u.public_id, u.display_name, u.username, u.account_status, u.total_sent_coins, u.level_exp_bonus,
            ab.display_name AS added_by_name
       FROM gc_game_access a JOIN users u ON u.id = a.user_id LEFT JOIN users ab ON ab.id = a.added_by
      WHERE a.game_id = $1 ORDER BY a.added_at DESC LIMIT $2 OFFSET $3`, [gameId, Math.min(500, limit), Math.max(0, offset)],
  )).rows;
  return {
    visibilityMode: g.visibility_mode, minLevel: g.min_level, version: g.access_version,
    updatedAt: g.access_updated_at, updatedBy: g.access_updated_by, updatedByName: g.updated_by_name ?? null,
    selectedCount: g.selected_count,
    users: users.map((u) => ({
      id: u.user_id, publicId: u.public_id ?? null, displayName: u.display_name || u.username, level: levelOfRow(u),
      active: u.account_status === 'active', addedAt: u.added_at, addedByName: u.added_by_name ?? null,
    })),
  };
}

/** Panel: politika değişiklik geçmişi (denetim kaydı). */
export async function policyHistory(gameId, limit = 50) {
  return (await query(
    `SELECT e.id, e.created_at, e.user_id, u.display_name AS by_name, e.payload
       FROM gc_events e LEFT JOIN users u ON u.id = e.user_id
      WHERE e.game_id = $1 AND e.type = 'owner.access' ORDER BY e.id DESC LIMIT $2`, [gameId, Math.min(200, limit)],
  )).rows.map((r) => ({ id: String(r.id), at: r.created_at, by: r.user_id, byName: r.by_name ?? null, ...r.payload }));
}

/** Panel: kullanıcı bulma (gerçek kimliğe çevirmek için). Herkese açık ID numarası ya da tam kullanıcı adı / kimlik. */
export async function lookupUsers(q) {
  const s = String(q ?? '').trim();
  if (!s || s.length > 80) return [];
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
  const rows = (await query(
    `SELECT id, public_id, display_name, username, account_status, total_sent_coins, level_exp_bonus FROM users
      WHERE ${isUuid ? 'id = $1::uuid' : '(public_id = $1 OR lower(username) = lower($1))'} LIMIT 5`, [s],
  )).rows;
  return rows.map((u) => ({ id: u.id, publicId: u.public_id ?? null, displayName: u.display_name || u.username, level: levelOfRow(u), active: u.account_status === 'active' }));
}
