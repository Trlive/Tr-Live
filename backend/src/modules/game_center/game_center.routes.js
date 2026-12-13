// Game Center uçları.
//
//   /api/game-center/*               uygulama (oturum bileti) — 'game_center' özellik bayrağı kapalıysa 404.
//   /api/game-center/play/*          oyun sayfası (ayrı köken; tek kullanımlık kod → kısa ömürlü oyun bileti).
//                                    Coin hareketi YOKTUR; oyun sayfası sonuç bildiremez (yalnız sonuçsuz oyunda "bitti").
//   /api/game-center/providers/:id/result   harici sağlayıcı → sunucu (HMAC imzalı, zaman pencereli, tekrar korumalı).
//   /api/game-center/providers/:id/ops      masasız oyunda tur işlemi talebi (giriş / iade / sonuç); Coin'i TR Live işler.
//   /api/game-center/wallet/:id/v2/:op      ortak Coin geçidi (wallet_gateway/routes.js; owner sağlayıcı başına açar).
//   /api/admin/game-center/*         yönetim (admin + MFA). Yayın, geri alma, uygunluk kaydı ve oturum iptali YALNIZ owner.
import { Router } from 'express';
import { query, tx } from '../../infrastructure/database/database.js';
import { requireAuth, requireSuperAdmin } from '../../middleware/authentication/auth.js';
import { requireOwner } from '../../middleware/authentication/privilege.js';
import { userLimit, ipLimit } from '../../middleware/security/firewall.js';
import { allFlags, evaluate } from '../system/feature_flags.service.js';
import { fail, uuid, uuidArray, text, oneOf, positiveInt } from '../../shared/errors/http.js';
import * as catalog from './catalog.service.js';
import * as sessions from './sessions.service.js';
import { liveRooms } from './live_rooms.js';
import { readGameToken, providerSignature, safeEqual } from './tickets.js';
import { openDirect, providerOp, providerOpSignature } from './direct.service.js';
import { checkHealth, validateCatalog, CONTRACT_VERSION, SUPPORTED_API_VERSIONS, ERROR_CODES } from './provider_contract.js';
import { canSeeActivities, issueGameToken, fillLink } from '../games/activities.routes.js';
import { linkBase } from '../../shared/game_origin.js';
import { getConfig } from '../system/app_config.service.js';
import { hasLegacyTerm } from '../../shared/legacy_terms.js';
import { isPluginLinkPlayable } from '../games/plugins.service.js';
import { mountWalletAdmin } from './wallet_gateway/routes.js';
import * as access from './access.js';

export const router = Router();
export const playRouter = Router();
export const providerRouter = Router();
export const adminRouter = Router();

export const FLAG = 'game_center';

const ctxOf = (req) => ({
  userId: req.user?.id ?? null,
  appVersion: String(req.get('x-app-version') || ''),
  platform: String(req.get('x-platform') || '') || (/ios/i.test(String(req.get('user-agent') || '')) ? 'ios' : 'android'),
  country: req.user?.country ?? null,
  lang: String(req.get('accept-language') || req.user?.language || '').slice(0, 2).toLowerCase() || null,
});

export async function gameCenterOn(ctx) {
  const flag = (await allFlags()).find((f) => f.key === FLAG);
  return evaluate(flag, ctx);
}

// ------------------------------------------------------------------ uygulama

router.use(requireAuth, async (req, res, next) => {
  if (!(await gameCenterOn(ctxOf(req)))) return next(fail('Bulunamadı.', 404));
  next();
});

router.get('/status', async (req, res) => {
  res.json({ enabled: true, active: await sessions.activeFor(req.user.id) });
});

router.get('/catalog', userLimit('gc_catalog', 60, 60e3), async (req, res) => {
  const { body, etag } = await catalog.catalogFor(req.user.id, ctxOf(req));
  res.set('ETag', etag);
  res.set('Cache-Control', 'private, no-cache');
  if (req.get('if-none-match') === etag) return res.status(304).end();
  res.json(body);
});

// Ana ekran: oyun oynanan herkese açık odalar + oyun başına oynayan sayısı (yalnız okuma, 10 sn önbellek).
router.get('/live', userLimit('gc_live', 60, 60e3), async (req, res) => {
  res.json(await liveRooms());
});

// Etkinlik oyunları (Kedi Çarkı vb.): Game Center yalnız GİRİŞ KAPISIDIR. Oyun, Coin ve sonuç mevcut Etkinlikler sistemindedir
// (imzalı sağlayıcı API'si, activity_ledger); Game Center burada Coin'e hiç dokunmaz. Kimin göreceğine yönetimin verdiği
// etkinlik izni karar verir (sunucuda). Eski adlı kayıtlar listelenmez ve açılmaz (migration 131 kararı).
async function activityVisible(userId) {
  if ((await getConfig()).roomActivitiesEnabled === false) return false;
  return canSeeActivities(userId);
}

router.get('/activities', userLimit('gc_acts', 60, 60e3), async (req, res) => {
  if (!(await activityVisible(req.user.id))) return res.json({ items: [] });
  const rows = (await query(
    `SELECT id, title, subtitle, icon, link_url FROM activity_items WHERE enabled AND archived_at IS NULL ORDER BY sort_order, created_at`,
  )).rows;
  res.json({
    // Oyun paketi sunucuda yoksa/kapalıysa kart oyunculara gösterilmez (açılınca "Cannot GET" görünmesin).
    items: rows.filter((r) => r.link_url && !hasLegacyTerm(r.title) && !hasLegacyTerm(r.subtitle ?? '') && isPluginLinkPlayable(r.link_url))
      .map((r) => ({ id: r.id, title: r.title, subtitle: r.subtitle, icon: r.icon })),
  });
});

/**
 * Etkinlik oyununu açar. Adres, Etkinlikler ekranındakiyle BİREBİR aynı doldurulur ({uid} {publicId} {name} {avatar} {token} ...):
 * oyun sayfaları bu değerleri adresten okuyor; boş verildiğinde (ilk sürüm) Kedi Çarkı açılmıyordu. Game Center yalnız kapıdır.
 */
router.post('/activities/:id/launch', userLimit('gc_act_launch', 60, 60e3), async (req, res) => {
  if (!(await activityVisible(req.user.id))) throw fail('Etkinlikler için izniniz yok.', 403);
  const id = uuid(req.params.id, 'Etkinlik');
  const item = (await query(`SELECT * FROM activity_items WHERE id = $1 AND enabled AND archived_at IS NULL`, [id])).rows[0];
  if (!item || hasLegacyTerm(item.title) || hasLegacyTerm(item.subtitle ?? '')) throw fail('Etkinlik bulunamadı.', 404);
  if (!item.link_url) throw fail('Bu etkinlik yakında açılacak.', 409);
  if (!isPluginLinkPlayable(item.link_url)) throw fail('Bu oyun şu an kapalı.', 409);
  const u = (await query(`SELECT id, public_id, display_name, username, avatar_url FROM users WHERE id = $1`, [req.user.id])).rows[0];
  const roomId = typeof req.body?.roomId === 'string' && /^[0-9a-f-]{36}$/i.test(req.body.roomId) ? req.body.roomId : '';
  const lang = ['tr', 'en', 'ar', 'hi'].includes(req.body?.lang) ? req.body.lang : 'tr';
  const base = `${req.protocol}://${req.get('host')}`;
  const avatar = u.avatar_url ? (u.avatar_url.startsWith('http') ? u.avatar_url : base + u.avatar_url) : '';
  // Bizim oyun dosyalarımız ({base}/g/, {base}/games/) ayrı oyun kökeninden açılır; avatar ve diğer sayfalar API adresinden.
  const url = fillLink(item.link_url, {
    base: linkBase(item.link_url, base), uid: u.id, publicId: u.public_id ?? '', name: u.display_name || u.username, avatar, lang, roomId,
    token: issueGameToken(u.id, item.id), ts: String(Math.floor(Date.now() / 1000)),
  });
  res.json({ url, openMode: item.open_mode, title: item.title });
});

router.get('/games/:id', async (req, res) => {
  const g = await catalog.playableGame(uuid(req.params.id), req.user.id, ctxOf(req));
  if (!g) throw fail('Oyun bulunamadı.', 404);
  const fav = (await query(`SELECT 1 FROM gc_favorites WHERE user_id = $1 AND game_id = $2`, [req.user.id, g.snap.id])).rowCount > 0;
  res.json({ game: catalog.cardView(g.snap, g.version, { favorite: fav }) });
});

router.put('/favorites/:id', userLimit('gc_fav', 60, 60e3), async (req, res) => {
  const id = uuid(req.params.id);
  if (req.body?.favorite === false) await query(`DELETE FROM gc_favorites WHERE user_id = $1 AND game_id = $2`, [req.user.id, id]);
  else {
    if (!(await catalog.playableGame(id, req.user.id, ctxOf(req)))) throw fail('Oyun bulunamadı.', 404);
    await query(`INSERT INTO gc_favorites(user_id, game_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, [req.user.id, id]);
  }
  res.json({ ok: true });
});

const entryOf = (v) => (v === undefined || v === null || v === '' ? null : String(v));

router.post('/sessions', userLimit('gc_create', 20, 60e3), async (req, res) => {
  const b = req.body ?? {};
  const mode = oneOf(b.mode, ['room', 'solo'], 'Oynama biçimi');
  const s = await sessions.createSession(req.user, {
    gameId: uuid(b.gameId, 'Oyun'), mode, roomId: mode === 'room' ? uuid(b.roomId, 'Oda') : null, entry: entryOf(b.entry), ctx: ctxOf(req),
  });
  res.status(201).json({ session: s });
});

router.post('/match', userLimit('gc_match', 20, 60e3), async (req, res) => {
  const b = req.body ?? {};
  res.json({ session: await sessions.quickMatch(req.user, { gameId: uuid(b.gameId, 'Oyun'), entry: entryOf(b.entry), ctx: ctxOf(req) }) });
});

// Masasız oyun: dokununca doğrudan açılır (ziyaret oturumu + tek kullanımlık açılış). Bu adımda Coin hareketi yok.
router.post('/open', userLimit('gc_open', 30, 60e3), async (req, res) => {
  res.json(await openDirect(req.user, { gameId: uuid(req.body?.gameId, 'Oyun'), ctx: ctxOf(req) }));
});

// ?rev=N: oturum o sürümden beri değişmediyse yalnız { unchanged: true, rev } döner (yoklama trafiği azalır).
router.get('/sessions/:id', userLimit('gc_session_view', 120, 60e3), async (req, res) => {
  const id = uuid(req.params.id);
  const r = await sessions.sessionRev(id, req.user.id);
  if (!r || !r.visible) throw fail('Oyun oturumu bulunamadı.', 404);
  const known = Number(req.query.rev);
  if (req.query.rev !== undefined && Number.isSafeInteger(known) && known === r.rev) return res.json({ unchanged: true, rev: r.rev });
  const v = await sessions.sessionView(id, req.user.id);
  if (!v) throw fail('Oyun oturumu bulunamadı.', 404);
  res.json({ session: v });
});

router.get('/rooms/:roomId/session', async (req, res) => {
  const roomId = uuid(req.params.roomId);
  if (!(await query(`SELECT 1 FROM room_members WHERE room_id = $1 AND user_id = $2`, [roomId, req.user.id])).rowCount) throw fail('Önce odaya girin.', 403);
  res.json({ session: await sessions.roomSession(roomId, req.user.id) });
});

router.post('/sessions/:id/join', userLimit('gc_join', 30, 60e3), async (req, res) => {
  res.json({ session: await sessions.joinSession(req.user, uuid(req.params.id), ctxOf(req)) });
});

router.post('/sessions/:id/leave', userLimit('gc_leave', 30, 60e3), async (req, res) => {
  const id = uuid(req.params.id);
  await sessions.leaveSession(req.user.id, id);
  res.json({ session: await sessions.sessionView(id, req.user.id) });
});

// Gövde (isteğe bağlı; eski uygulama göndermez → anında başlar): { countdownSec: 0–10, requireReady: bool }
router.post('/sessions/:id/start', userLimit('gc_start', 20, 60e3), async (req, res) => {
  const id = uuid(req.params.id);
  const b = req.body ?? {};
  await sessions.startSession(req.user.id, id, { countdownSec: Number(b.countdownSec) || 0, requireReady: b.requireReady === true });
  res.json({ session: await sessions.sessionView(id, req.user.id) });
});

router.post('/sessions/:id/countdown/cancel', userLimit('gc_start', 20, 60e3), async (req, res) => {
  const id = uuid(req.params.id);
  await sessions.cancelCountdown(req.user.id, id);
  res.json({ session: await sessions.sessionView(id, req.user.id) });
});

router.post('/sessions/:id/ready', userLimit('gc_ready', 60, 60e3), async (req, res) => {
  res.json({ session: await sessions.setReady(req.user.id, uuid(req.params.id), req.body?.ready !== false) });
});

router.post('/sessions/:id/kick', userLimit('gc_kick', 30, 60e3), async (req, res) => {
  res.json({ session: await sessions.kickPlayer(req.user.id, uuid(req.params.id), uuid(req.body?.userId, 'Oyuncu')) });
});

router.post('/sessions/:id/launch', userLimit('gc_launch', 30, 60e3), async (req, res) => {
  res.json({ launch: await sessions.launch(req.user.id, uuid(req.params.id)) });
});

router.post('/sessions/:id/invite', userLimit('gc_invite', 20, 60e3), async (req, res) => {
  const n = await sessions.invite(req.user.id, uuid(req.params.id), uuidArray(req.body?.userIds ?? [], 'Davet listesi', 20));
  res.json({ invited: n });
});

router.get('/invites', userLimit('gc_invites', 60, 60e3), async (req, res) => {
  res.json({ items: await sessions.myInvites(req.user.id) });
});

router.post('/invites/:id/accept', userLimit('gc_join', 30, 60e3), async (req, res) => {
  res.json({ session: await sessions.respondInvite(req.user, uuid(req.params.id), true, ctxOf(req)) });
});

router.post('/invites/:id/decline', userLimit('gc_invite_reply', 60, 60e3), async (req, res) => {
  await sessions.respondInvite(req.user, uuid(req.params.id), false, ctxOf(req));
  res.json({ ok: true });
});

router.get('/history', async (req, res) => {
  res.json({ items: await sessions.history(req.user.id, Number(req.query.limit) || 30) });
});

router.get('/leaderboard', async (req, res) => {
  const gameId = req.query.gameId ? uuid(String(req.query.gameId), 'Oyun') : null;
  res.json(await sessions.leaderboard(gameId, req.user.id));
});

// ------------------------------------------------------------------ oyun sayfası (ayrı köken)

const bearerOf = (req) => {
  const h = String(req.get('authorization') || '');
  return h.startsWith('Bearer ') ? h.slice(7) : null;
};

/** Oyun bileti → { sessionId, pid, gameId }. Geçersizse güvenlik olayı yazılır. */
async function gameAuth(req) {
  const t = readGameToken(bearerOf(req));
  if (!t) {
    await sessions.recordEvent(query, { source: 'security', type: 'token.invalid', payload: { path: req.path } }).catch(() => {});
    throw fail('Oyun bileti geçersiz.', 401);
  }
  return t;
}

playRouter.post('/exchange', ipLimit('gc_exchange', 30, 60e3), async (req, res) => {
  const out = await sessions.exchange(req.body?.code);
  if (!out) {
    await sessions.recordEvent(query, { source: 'security', type: 'code.rejected' }).catch(() => {});
    throw fail('Açılış kodu geçersiz, süresi dolmuş ya da kullanılmış.', 401);
  }
  res.json(out);
});

playRouter.get('/me', ipLimit('gc_play_me', 120, 60e3), async (req, res) => {
  const t = await gameAuth(req);
  const v = await sessions.playView(t.sessionId, t.pid);
  if (!v?.me) throw fail('Oyuncu bulunamadı.', 404);
  res.json(v);
});

/** Oyun sayfası verisinden yalnız düz alanlar (en çok 20 anahtar, kısa metin, sonlu sayı) saklanır. */
export function flatPayload(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  for (const [k, v] of Object.entries(raw).slice(0, 20)) {
    if (!/^[a-zA-Z0-9_]{1,32}$/.test(k)) continue;
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else if (typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'string') out[k] = v.slice(0, 200);
  }
  return out;
}

const CLIENT_EVENTS = ['ready', 'perf', 'error', 'score', 'progress', 'pause', 'resume'];

/** Oyun sayfasından gelen bilgi amaçlı olaylar (puan dahil). HİÇBİRİ Coin ya da sıralama belirlemez. */
playRouter.post('/event', ipLimit('gc_play_event', 120, 60e3), async (req, res) => {
  const t = await gameAuth(req);
  const type = oneOf(req.body?.type, CLIENT_EVENTS, 'Olay türü');
  const payload = flatPayload(req.body?.data);
  const p = (await query(`SELECT user_id FROM gc_session_players WHERE session_id = $1 AND pid = $2`, [t.sessionId, t.pid])).rows[0];
  await sessions.recordEvent(query, { gameId: t.gameId, sessionId: t.sessionId, userId: p?.user_id ?? null, source: 'client', type, payload });
  res.json({ ok: true });
});

playRouter.post('/end', ipLimit('gc_play_end', 30, 60e3), async (req, res) => {
  const t = await gameAuth(req);
  await sessions.finishFromClient(t.sessionId, t.pid);
  res.json({ ok: true });
});

// ------------------------------------------------------------------ harici sağlayıcı (sunucu → sunucu)

const SIG_WINDOW_SEC = 300;

providerRouter.post('/:providerId/result', ipLimit('gc_provider', 120, 60e3), async (req, res) => {
  const providerId = text(req.params.providerId, 'Sağlayıcı', { required: true, max: 40 });
  const b = req.body ?? {};
  const p = (await query(`SELECT * FROM gc_providers WHERE id = $1 AND enabled AND kind = 'external'`, [providerId])).rows[0];
  const secret = p?.secret_env ? process.env[p.secret_env] : null;
  const security = (type, payload) => sessions.recordEvent(query, { source: 'security', type, payload: { providerId, ...payload } }).catch(() => {});
  if (!p || !secret) { await security('provider.unknown'); throw fail('Sağlayıcı tanımlı değil.', 404); }
  const sessionId = uuid(b.sessionId, 'Oturum');
  const eventId = text(b.eventId, 'Olay', { required: true, max: 80 });
  const ts = Number(b.ts);
  const ranking = Array.isArray(b.ranking) ? b.ranking.map(String) : null;
  if (!ranking || ranking.length > 20 || ranking.some((x) => x.length > 40)) throw fail('Sıralama geçersiz.', 400);
  if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > SIG_WINDOW_SEC) { await security('provider.stale', { sessionId }); throw fail('Zaman damgası geçersiz.', 401); }
  const want = providerSignature(secret, { sessionId, eventId, ts, ranking });
  if (!safeEqual(want, String(b.sign ?? ''))) { await security('provider.bad_signature', { sessionId }); throw fail('İmza geçersiz.', 401); }
  const s = (await query(`SELECT game_id FROM gc_sessions WHERE id = $1`, [sessionId])).rows[0];
  if (!s) throw fail('Oturum bulunamadı.', 404);
  // Aynı olay ikinci kez gelirse (sağlayıcı yeniden deneme) yeniden işlenmez.
  const fresh = await sessions.recordEvent(query, { gameId: s.game_id, sessionId, source: 'provider', type: 'result', key: `${providerId}:${eventId}`, payload: { ranking, ts } });
  if (!fresh) return res.json({ ok: true, duplicate: true });
  const outcome = await sessions.settleFromProvider(sessionId, providerId, ranking, eventId);
  res.json({ ok: true, outcome });
});

const OPS = ['entry', 'refund', 'settle'];

/**
 * Masasız oyun tur işlemi. Oyun sunucusu Coin'e dokunmaz: yalnız doğrulanmış işlem TALEBİNİ imzalı iletir; giriş düşme,
 * iade ve havuz dağıtımını TR Live finans yolu yapar (direct.service.js). Ödül tutarı sağlayıcıdan alınmaz.
 */
providerRouter.post('/:providerId/ops', ipLimit('gc_provider_ops', 600, 60e3), async (req, res) => {
  const providerId = text(req.params.providerId, 'Sağlayıcı', { required: true, max: 40 });
  const b = req.body ?? {};
  const p = (await query(`SELECT * FROM gc_providers WHERE id = $1 AND enabled AND kind = 'external'`, [providerId])).rows[0];
  const secret = p?.secret_env ? process.env[p.secret_env] : null;
  const security = (type, payload) => sessions.recordEvent(query, { source: 'security', type, payload: { providerId, ...payload } }).catch(() => {});
  if (!p || !secret) { await security('provider.unknown'); throw fail('Sağlayıcı tanımlı değil.', 404); }
  const op = oneOf(b.op, OPS, 'İşlem');
  const sessionId = uuid(b.sessionId, 'Oturum');
  const eventId = text(b.eventId, 'Olay', { required: true, max: 80 });
  const round = text(b.round, 'Tur', { required: true, max: 64 });
  const ts = Number(b.ts);
  const pid = b.pid === undefined || b.pid === null || b.pid === '' ? null : text(b.pid, 'Oyuncu', { max: 40 });
  const amount = b.amount === undefined || b.amount === null || b.amount === '' ? null : String(b.amount);
  if (amount !== null && !/^\d{1,12}$/.test(amount)) throw fail('Tutar geçersiz.', 400);
  const ranking = b.ranking === undefined || b.ranking === null ? null : (Array.isArray(b.ranking) ? b.ranking.map(String) : false);
  if (ranking === false || (ranking && (ranking.length > 50 || ranking.some((x) => x.length > 40)))) throw fail('Sıralama geçersiz.', 400);
  if (op === 'entry' && (!pid || amount === null)) throw fail('Giriş için oyuncu ve tutar gerekir.', 400);
  if (op === 'settle' && !ranking) throw fail('Sonuç için sıralama gerekir.', 400);
  if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > SIG_WINDOW_SEC) { await security('provider.stale', { sessionId, op }); throw fail('Zaman damgası geçersiz.', 401); }
  const want = providerOpSignature(secret, { op, eventId, ts, round, sessionId, pid, amount, ranking });
  if (!safeEqual(want, String(b.sign ?? ''))) { await security('provider.bad_signature', { sessionId, op }); throw fail('İmza geçersiz.', 401); }
  res.json(await providerOp(providerId, { op, eventId, sessionId, pid, round, amount, ranking }));
});

// ------------------------------------------------------------------ yönetim

adminRouter.use(requireAuth, requireSuperAdmin);
mountWalletAdmin(adminRouter); // ortak Coin geçidi: işlemler, uyarılar, mutabakat, telafi (owner)

adminRouter.get('/games', async (req, res) => {
  res.json({ games: await catalog.listAdminGames() });
});
adminRouter.post('/games', async (req, res) => {
  res.status(201).json({ game: await catalog.adminGame(await catalog.createGame(req.body ?? {}, req.user.id)) });
});
adminRouter.patch('/games/:id', async (req, res) => {
  const id = uuid(req.params.id);
  await catalog.updateGame(id, req.body ?? {}, req.user.id);
  res.json({ game: await catalog.adminGame(id) });
});
adminRouter.post('/games/:id/status', async (req, res) => {
  const id = uuid(req.params.id);
  await catalog.setStatus(id, oneOf(req.body?.status, ['draft', 'test', 'disabled'], 'Durum'), req.user.id);
  res.json({ game: await catalog.adminGame(id) });
});
adminRouter.post('/games/:id/maintenance', async (req, res) => {
  const id = uuid(req.params.id);
  await catalog.setMaintenance(id, req.body?.on === true, req.body?.note, req.user.id);
  res.json({ game: await catalog.adminGame(id) });
});
adminRouter.get('/games/:id/versions', async (req, res) => {
  res.json({ versions: await catalog.versions(uuid(req.params.id)) });
});
adminRouter.post('/games/:id/publish', requireOwner, async (req, res) => {
  const id = uuid(req.params.id);
  const version = await catalog.publish(id, req.user.id);
  res.json({ version, game: await catalog.adminGame(id) });
});
adminRouter.post('/games/:id/rollback', requireOwner, async (req, res) => {
  const id = uuid(req.params.id);
  await catalog.rollback(id, positiveInt(req.body?.version, 'Sürüm', 1e6), req.user.id);
  res.json({ game: await catalog.adminGame(id) });
});
adminRouter.put('/games/:id/compliance', requireOwner, async (req, res) => {
  const id = uuid(req.params.id);
  await catalog.setCompliance(id, req.body ?? {}, req.user.id);
  res.json({ game: await catalog.adminGame(id) });
});

// Erişim (görünürlük) politikası: okuma yönetici; değişiklik owner (yayınla aynı sınıf: oyunu kimin göreceğini belirler).
// Yönetici acil durumda oyunu yine "Kapalı" durumuna alabilir (POST /games/:id/status).
adminRouter.get('/games/:id/access', async (req, res) => {
  res.json({ access: await access.policyView(uuid(req.params.id), { limit: Number(req.query.limit) || 200, offset: Number(req.query.offset) || 0 }) });
});
adminRouter.put('/games/:id/access', requireOwner, async (req, res) => {
  const id = uuid(req.params.id);
  const r = await tx((c) => access.setPolicy(c, id, req.body ?? {}, req.user.id));
  res.json({ result: r, access: await access.policyView(id), game: await catalog.adminGame(id) });
});
adminRouter.get('/games/:id/access/history', async (req, res) => {
  res.json({ history: await access.policyHistory(uuid(req.params.id)) });
});
adminRouter.get('/users/lookup', async (req, res) => {
  res.json({ users: await access.lookupUsers(req.query.q) });
});

adminRouter.get('/categories', async (req, res) => {
  res.json({ categories: (await query(`SELECT * FROM gc_categories ORDER BY sort_order, id`)).rows });
});
adminRouter.put('/categories', async (req, res) => {
  res.json({ category: await catalog.upsertCategory(req.body ?? {}, req.user.id) });
});

adminRouter.get('/providers', async (req, res) => {
  res.json({ providers: (await query(`SELECT * FROM gc_providers ORDER BY id`)).rows.map(catalog.providerView) });
});
adminRouter.put('/providers', async (req, res) => {
  res.json({ provider: await catalog.upsertProvider(req.body ?? {}, req.user.id) });
});
/** Sağlayıcı sözleşmesi özeti (panelde gösterilir; gizli bilgi yok). */
adminRouter.get('/providers/contract', async (req, res) => {
  res.json({ version: CONTRACT_VERSION, supported: SUPPORTED_API_VERSIONS, errors: ERROR_CODES });
});
adminRouter.post('/providers/:id/health', async (req, res) => {
  const id = text(req.params.id, 'Sağlayıcı', { required: true, max: 40 });
  const p = (await query(`SELECT * FROM gc_providers WHERE id = $1`, [id])).rows[0];
  if (!p) throw fail('Sağlayıcı bulunamadı.', 404);
  if (p.kind !== 'external') throw fail('Sağlık yoklaması yalnız harici sağlayıcıda.', 400);
  const verdict = await checkHealth(p);
  const after = (await query(`SELECT * FROM gc_providers WHERE id = $1`, [id])).rows[0];
  res.json({ verdict, provider: catalog.providerView(after) });
});
/** Sağlayıcı kataloğunu doğrular; hiçbir şey yazmaz (taslağı yönetici oluşturur, yayını owner yapar). */
adminRouter.post('/providers/:id/catalog/validate', async (req, res) => {
  const id = text(req.params.id, 'Sağlayıcı', { required: true, max: 40 });
  const p = (await query(`SELECT id, kind FROM gc_providers WHERE id = $1`, [id])).rows[0];
  if (!p) throw fail('Sağlayıcı bulunamadı.', 404);
  if (p.kind !== 'external') throw fail('Katalog yalnız harici sağlayıcı için.', 400);
  res.json(validateCatalog(id, req.body ?? {}));
});

adminRouter.get('/status', async (req, res) => {
  const flag = (await allFlags()).find((f) => f.key === FLAG) ?? null;
  const open = (await query(`SELECT status, COUNT(*)::int AS n FROM gc_sessions WHERE status IN ('waiting','playing','settling') GROUP BY status`)).rows;
  // Oyun başına açık oturum (bekleyen / sürüyor / geri sayımda) — panel "şu an" sütunu.
  const byGame = (await query(
    `SELECT game_id, COUNT(*) FILTER (WHERE status = 'waiting')::int AS waiting, COUNT(*) FILTER (WHERE status = 'playing')::int AS playing,
            COUNT(*) FILTER (WHERE status = 'waiting' AND starts_at IS NOT NULL)::int AS countdown
       FROM gc_sessions WHERE status IN ('waiting','playing') GROUP BY game_id`,
  )).rows;
  res.json({ flag: flag ? { enabled: flag.enabled, rolloutPercent: flag.rollout_percent, allowUserIds: flag.allow_user_ids ?? [] } : null, open, byGame });
});

const days = (req) => Math.min(Math.max(Number(req.query.days) || 30, 1), 365);

adminRouter.get('/reports', async (req, res) => {
  res.json({ games: await sessions.report(days(req)) });
});
adminRouter.get('/reconcile', async (req, res) => {
  res.json(await sessions.reconcile(days(req)));
});

adminRouter.get('/sessions', async (req, res) => {
  const status = req.query.status ? oneOf(String(req.query.status), ['waiting', 'playing', 'settling', 'finished', 'cancelled'], 'Durum') : null;
  const gameId = req.query.gameId ? uuid(String(req.query.gameId), 'Oyun') : null;
  const r = await query(
    `SELECT s.id FROM gc_sessions s WHERE ($1::text IS NULL OR s.status = $1) AND ($2::uuid IS NULL OR s.game_id = $2)
      ORDER BY s.created_at DESC LIMIT 100`, [status, gameId],
  );
  res.json({ sessions: await Promise.all(r.rows.map((x) => sessions.sessionView(x.id))) });
});
/** Oturum ayrıntısı: tüm oyuncular (çıkan/çıkarılan dahil), davetler ve olay zaman çizelgesi. Salt okunur. */
adminRouter.get('/sessions/:id', async (req, res) => {
  const id = uuid(req.params.id);
  const session = await sessions.sessionView(id);
  if (!session) throw fail('Oturum bulunamadı.', 404);
  const players = (await query(
    `SELECT p.user_id, u.display_name, u.public_id, p.seat, p.pid, p.attempt, p.paid::text, p.refunded::text, p.payout::text, p.rank,
            p.joined_at, p.left_at, p.ready_at, p.kicked_at
       FROM gc_session_players p JOIN users u ON u.id = p.user_id WHERE p.session_id = $1 ORDER BY p.seat, p.joined_at`, [id],
  )).rows;
  const invites = (await query(
    `SELECT i.id, i.status, i.created_at, i.responded_at, i.expires_at, fu.display_name AS from_name, tu.display_name AS to_name
       FROM gc_invites i LEFT JOIN users fu ON fu.id = i.from_user_id LEFT JOIN users tu ON tu.id = i.to_user_id
      WHERE i.session_id = $1 ORDER BY i.created_at DESC LIMIT 100`, [id],
  )).rows;
  const events = (await query(
    `SELECT id::text, source, type, user_id, payload, created_at FROM gc_events WHERE session_id = $1 ORDER BY id LIMIT 300`, [id],
  )).rows;
  res.json({ session, players, invites, events });
});
adminRouter.post('/sessions/:id/cancel', requireOwner, async (req, res) => {
  res.json({ session: await sessions.adminCancel(uuid(req.params.id), req.user.id) });
});

/** Coin işlem geçmişi: yalnız mevcut defterden (activity_ledger, activity='game_center') okunur. */
adminRouter.get('/ledger', async (req, res) => {
  const sessionId = req.query.sessionId ? uuid(String(req.query.sessionId), 'Oturum') : null;
  const userId = req.query.userId ? uuid(String(req.query.userId), 'Kullanıcı') : null;
  const r = await query(
    `SELECT l.id::text, l.user_id, u.display_name, u.public_id, l.provider AS game, l.type, l.amount::text, l.balance_after::text,
            l.tx_id, l.round_id AS session_id, l.metadata, l.created_at
       FROM activity_ledger l JOIN users u ON u.id = l.user_id
      WHERE l.activity = 'game_center' AND ($1::text IS NULL OR l.round_id = $1) AND ($2::uuid IS NULL OR l.user_id = $2)
      ORDER BY l.id DESC LIMIT 200`, [sessionId, userId],
  );
  res.json({ items: r.rows });
});

adminRouter.get('/events', async (req, res) => {
  const source = req.query.source ? oneOf(String(req.query.source), ['client', 'provider', 'server', 'security'], 'Kaynak') : null;
  const gameId = req.query.gameId ? uuid(String(req.query.gameId), 'Oyun') : null;
  const sessionId = req.query.sessionId ? uuid(String(req.query.sessionId), 'Oturum') : null;
  const type = req.query.type ? String(req.query.type) : null;
  if (type !== null && !/^[a-z0-9_.-]{2,40}$/.test(type)) throw fail('Olay türü geçersiz.');
  // Türün başı ile süzülür. LIKE'ta "_" tek karakter joker'idir: düz alt çizgi olarak aransın diye kaçışlanır.
  const typePrefix = type === null ? null : type.replace(/_/g, '\\_');
  const r = await query(
    `SELECT e.id::text, e.game_id, g.title, e.session_id, e.user_id, e.source, e.type, e.payload, e.created_at
       FROM gc_events e LEFT JOIN gc_games g ON g.id = e.game_id
      WHERE ($1::text IS NULL OR e.source = $1) AND ($2::uuid IS NULL OR e.game_id = $2) AND ($3::uuid IS NULL OR e.session_id = $3)
        AND ($4::text IS NULL OR e.type LIKE $4 || '%')
      ORDER BY e.id DESC LIMIT 200`, [source, gameId, sessionId, typePrefix],
  );
  res.json({ items: r.rows });
});
