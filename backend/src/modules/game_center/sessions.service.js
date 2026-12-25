// Game Center oturum servisi: oda masası, lobi eşleştirmesi, tek kişilik oyun; Coin girişi, iade, havuz dağıtımı.
//
// Değişmez kurallar:
//   * Her Coin hareketi coin_adapter → activity_coins.applyOn üzerinden, oturum satırı KİLİTLİYKEN ve aynı transaction'da
//     yapılır: oturuma oturma + Coin düşme ya birlikte olur ya hiç olmaz. Kilit sırası her yerde aynıdır:
//     gc_sessions → users (applyOn içinde).
//   * Sonuç istemciden kabul edilmez. Havuzlu oyunda sıralama ya Ludo/TEK motorundan (room_games) ya da imzalı sağlayıcı
//     bildiriminden gelir. Doğrulanmış sonuç yoksa herkese iade edilir.
//   * Başlamamış masadan çıkan oyuncuya iade edilir; oyun başladıktan sonra çıkan oyuncu girişini kaybeder (havuzda kalır).
//     Oyun iptal edilirse (oda kapandı, motor iptal etti, süre doldu, sağlayıcı sonuç vermedi) herkese iade edilir.
//   * Masasız (doğrudan açılan) sağlayıcı oyunlarında oturum yalnız "ziyaret"tir (result.flow = 'direct'): Coin hareketi
//     oturumun açılıp kapanmasıyla DEĞİL, imzalı tur işlemleriyle olur (direct.service.js). Ziyaret kapanınca Coin oynamaz.
//
// Ortak lobi (migration 145): oyuncu hazır durumu, sunucu geri sayımı, masa sahibinin oyuncu çıkarması, kalıcı davetler
// ve durum sürümü (rev). Bunlar oyun KURALINA dokunmaz: oyuna özgü kısım bağdaştırıcıdadır (adapters.js). Hazır durumu
// ve geri sayım isteğe bağlıdır: eski uygulama sürümü "Başlat"a bastığında oyun eskisi gibi anında başlar.
import { query, tx } from '../../infrastructure/database/database.js';
import { hub } from '../../infrastructure/websocket/realtime.js';
import { fail } from '../../shared/errors/http.js';
import { nonOverlapping } from '../../infrastructure/queue/ticker.js';
import { SlidingWindowLimiter } from '../../middleware/security/firewall_core.js';
import { loadPublicRows } from '../users/users.service.js';
import { roomUser } from '../../shared/utils/views.js';
import * as games from '../games/games.service.js';
import { adapterFor, capabilitiesOf, MAX_COUNTDOWN_SEC } from './adapters.js';
import { playableGame, snapshotOf, gameRow } from './catalog.service.js';
import { computePayouts } from './rules.js';
import { assertGameAccess, allowedUserIds } from './access.js';
import { chargeEntry, refundEntry, payPrize, notifyWallets } from './coin_adapter.js';
import { pidFor, newCode, hashCode, CODE_TTL_SEC, signGameToken } from './tickets.js';

export const LOBBY_WAIT_MIN = 10;
export const ROOM_MANAGERS = ['owner', 'cohost', 'moderator'];

const OPEN = ['waiting', 'playing', 'settling'];

/** Masasız sağlayıcı oyunu ziyareti mi (direct.service.js). */
export const isDirect = (s) => s?.result?.flow === 'direct';

// ------------------------------------------------------------------ okuma

async function lockSession(c, id) {
  const s = (await c.query(`SELECT * FROM gc_sessions WHERE id = $1 FOR UPDATE`, [id])).rows[0];
  if (!s) throw fail('Oyun oturumu bulunamadı.', 404);
  return s;
}

const activePlayers = async (run, sid) => (await run(
  `SELECT * FROM gc_session_players WHERE session_id = $1 AND left_at IS NULL ORDER BY seat`, [sid],
)).rows;

/** Oturumun açıldığı oyun sürümünün anlık görüntüsü (0 = test taslağı → oyunun o anki satırı). */
export async function sessionSnapshot(s, run = query) {
  if (s.game_version > 0) {
    const v = (await run(`SELECT snapshot FROM gc_game_versions WHERE game_id = $1 AND version = $2`, [s.game_id, s.game_version])).rows[0];
    if (v) return v.snapshot;
  }
  const row = await gameRow(s.game_id, run);
  return row ? snapshotOf(row) : null;
}

/** Masa sahibi her zaman hazır sayılır; diğer oturan oyuncular "Hazırım" demiş mi. */
const isReady = (s, r) => r.user_id === s.host_id || Boolean(r.ready_at);

export async function sessionView(id, viewerId = null, run = query) {
  const s = (await run(`SELECT * FROM gc_sessions WHERE id = $1`, [id])).rows[0];
  if (!s) return null;
  const snap = await sessionSnapshot(s, run);
  const rows = (await run(`SELECT * FROM gc_session_players WHERE session_id = $1 ORDER BY seat`, [id])).rows;
  const users = new Map((await loadPublicRows(rows.map((r) => r.user_id), run)).map((u) => [u.id, u]));
  const active = rows.filter((r) => !r.left_at);
  const pool = rows.reduce((a, r) => a + BigInt(r.paid) - BigInt(r.refunded), 0n);
  const me = viewerId ? rows.find((r) => r.user_id === viewerId) : null;
  const ready = active.filter((r) => isReady(s, r)).length;
  const invites = s.status === 'waiting'
    ? Number((await run(`SELECT COUNT(*)::int AS n FROM gc_invites WHERE session_id = $1 AND status = 'pending' AND expires_at > NOW()`, [id])).rows[0].n)
    : 0;
  return {
    id: s.id, mode: s.mode, roomId: s.room_id, hostId: s.host_id, status: s.status, rev: Number(s.rev ?? 0),
    game: snap ? { id: snap.id, slug: snap.slug, title: snap.title, icon: snap.icon_url, engine: snap.engine, providerKind: snap.provider_kind } : null,
    capabilities: capabilitiesOf(snap),
    economy: s.economy, entryCoins: String(s.entry_coins), pool: String(s.economy === 'pool' ? pool : 0n),
    houseFeeBps: s.house_fee_bps, payoutBps: s.payout_bps, minPlayers: s.min_players, maxPlayers: s.max_players,
    resultSource: s.result_source, engineRef: s.engine_ref,
    // Geri sayım: istemci kalan süreyi startsAt − serverTime ile hesaplar (cihaz saati yanlış olsa da doğru sayar).
    startsAt: s.starts_at ?? null, serverTime: new Date().toISOString(),
    readyCount: ready, allReady: active.length > 0 && ready === active.length, pendingInvites: invites,
    players: active.map((r) => ({
      user: roomUser(users.get(r.user_id)), seat: r.seat, rank: r.rank, payout: String(r.payout),
      ready: isReady(s, r), host: r.user_id === s.host_id,
    })),
    result: s.result ? {
      ...s.result,
      payouts: (s.result.payouts ?? []).map((p) => ({ ...p, user: roomUser(users.get(p.userId)) })),
    } : null,
    direct: isDirect(s), cancelReason: s.cancel_reason, createdAt: s.created_at, startedAt: s.started_at, endedAt: s.ended_at, expiresAt: s.expires_at,
    ...(me ? {
      me: {
        joined: !me.left_at, seat: me.seat, paid: String(me.paid), refunded: String(me.refunded), payout: String(me.payout), rank: me.rank,
        isHost: s.host_id === viewerId, ready: !me.left_at && isReady(s, me), kicked: Boolean(me.kicked_at),
      },
    } : {}),
  };
}

export async function broadcastSession(id) {
  const v = await sessionView(id);
  if (!v) return null;
  if (v.roomId) hub.broadcastRoom(v.roomId, { type: 'gc_session', session: v });
  else for (const p of v.players) if (p.user?.id) hub.sendToUser(p.user.id, { type: 'gc_session', session: v });
  return v;
}

async function event(run, { gameId = null, sessionId = null, userId = null, source = 'server', type, key = null, payload = null }) {
  const r = await run(
    `INSERT INTO gc_events(game_id, session_id, user_id, source, type, event_key, payload) VALUES($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT DO NOTHING RETURNING id`,
    [gameId, sessionId, userId, source, type, key, payload ? JSON.stringify(payload) : null],
  );
  return r.rowCount > 0;
}
export { event as recordEvent };

/**
 * Kimliği doğrulanmamış isteğin (geçersiz bilet, bilinmeyen sağlayıcı, hatalı imza) güvenlik kaydı. Her tür için dakikada
 * en çok 10 satır yazılır: bu istekleri herkes gönderebilir, sınırsız kayıt sunucunun diskini doldururdu. 30 günü geçenler
 * silinir (users/privacy.service.js). İmzası doğru istekteki Coin çakışması (*.tx_conflict) buradan geçmez, hep yazılır.
 */
const securityLimiter = new SlidingWindowLimiter();
export async function recordSecurity(type, payload = null) {
  if (!securityLimiter.hit(type, 10, 60e3).allowed) return false;
  return event(query, { source: 'security', type, payload }).catch(() => false);
}

/**
 * Oyuncu satırını işlemin EN BAŞINDA kilitler (salt okuma kilidi; bakiye yazılmaz). Neden: gc_sessions.host_id ve
 * gc_session_players.user_id yabancı anahtarları kullanıcı satırına FOR KEY SHARE kilidi koyar; Coin servisi sonra aynı
 * satırı FOR UPDATE ile ister. Aynı kullanıcının iki eşzamanlı isteği bu iki kilitte birbirini bekleyip kilitlenirdi
 * (deadlock). Önce kullanıcı kilitlenince istekler sıraya girer: ikincisi birincinin sonucunu görür.
 * Kilit sırası: [eşleştirme kilidi] → kullanıcı → oturum → (Coin servisi: aynı kullanıcı, yeniden giriş).
 */
async function lockActor(c, userId) {
  const r = await c.query(`SELECT id FROM users WHERE id = $1 AND account_status = 'active' FOR UPDATE`, [userId]);
  if (!r.rowCount) throw fail('Hesap etkin değil.', 403);
}

async function assertRoomMember(run, roomId, userId) {
  const m = (await run(`SELECT role FROM room_members WHERE room_id = $1 AND user_id = $2`, [roomId, userId])).rows[0];
  if (!m) throw fail('Önce odaya girin.', 403);
  return m;
}

/** Bakımdaki oyunda yeni oturum açılmaz, masaya katılınmaz, bekleyen masa başlatılmaz (süren oyun sürer). */
export function assertNotMaintenance(g) {
  if (g?.maintenance) throw Object.assign(fail(g.maintenanceNote ? `Oyun bakımda: ${g.maintenanceNote}` : 'Oyun bakımda. Biraz sonra yeniden deneyin.', 409), { appCode: 'maintenance' });
}

/** Oyuncu satırı değişince oturumun durum sürümünü artırır (tetikleyici rev'i +1 yapar; oturum zaten kilitli). */
const touch = (c, id) => c.query(`UPDATE gc_sessions SET rev = rev + 1 WHERE id = $1`, [id]);

/** Bekleyen davetleri kapatır (masa başladı / kapandı). */
const closeInvites = (run, id, status = 'expired') => run(
  `UPDATE gc_invites SET status = $2, responded_at = NOW() WHERE session_id = $1 AND status = 'pending'`, [id, status],
);

/** Geri sayım sürüyorsa ve oyuncu sayısı en azın altına düştüyse geri sayımı durdurur. */
async function stopCountdownIfShort(c, s, reason) {
  if (!s.starts_at) return false;
  const n = (await activePlayers((t, p) => c.query(t, p), s.id)).length;
  if (n >= s.min_players) return false;
  await c.query(`UPDATE gc_sessions SET starts_at = NULL WHERE id = $1`, [s.id]);
  await event((t, p) => c.query(t, p), { gameId: s.game_id, sessionId: s.id, type: 'countdown.cancelled', payload: { reason } });
  clearCountdown(s.id);
  return true;
}

// ------------------------------------------------------------------ Coin'li oturma / çıkma

/** Oyuncuyu masaya oturtur ve (varsa) girişi aynı transaction'da düşer. Zaten oturuyorsa hiçbir şey yapmaz. */
async function seatPlayer(c, s, userId, slug) {
  const prev = (await c.query(`SELECT * FROM gc_session_players WHERE session_id = $1 AND user_id = $2`, [s.id, userId])).rows[0];
  if (prev && !prev.left_at) return { already: true, wallet: null };
  const active = await activePlayers((t, p) => c.query(t, p), s.id);
  if (active.length >= s.max_players) throw fail('Masa dolu.', 409);
  const used = new Set(active.map((r) => r.seat));
  let seat = 0;
  while (used.has(seat)) seat++;
  const attempt = prev ? prev.attempt + 1 : 1;
  if (prev) {
    await c.query(
      `UPDATE gc_session_players SET left_at = NULL, ready_at = NULL, seat = $3, attempt = $4, joined_at = NOW() WHERE session_id = $1 AND user_id = $2`,
      [s.id, userId, seat, attempt],
    );
  } else {
    await c.query(`INSERT INTO gc_session_players(session_id, user_id, seat, pid) VALUES($1,$2,$3,$4)`, [s.id, userId, seat, pidFor(s.id, userId)]);
  }
  let wallet = null;
  const entry = BigInt(s.entry_coins);
  if (entry > 0n) {
    wallet = await chargeEntry(c, { userId, sessionId: s.id, attempt, amount: entry, slug });
    await c.query(`UPDATE gc_session_players SET paid = paid + $3 WHERE session_id = $1 AND user_id = $2`, [s.id, userId, entry.toString()]);
  }
  await touch(c, s.id);
  return { already: false, wallet };
}

/** Oyuncunun ödediği ama iade edilmemiş girişini iade eder (verilen transaction içinde). */
async function refundPlayer(c, s, row, slug, reason) {
  const due = BigInt(row.paid) - BigInt(row.refunded);
  if (due <= 0n) return null;
  const w = await refundEntry(c, { userId: row.user_id, sessionId: s.id, attempt: row.attempt, amount: due, slug, reason });
  await c.query(`UPDATE gc_session_players SET refunded = refunded + $3 WHERE session_id = $1 AND user_id = $2`, [s.id, row.user_id, due.toString()]);
  return w;
}

/**
 * Masasız oyun ziyaretini kapatır. Coin'e DOKUNMAZ: tur girişleri, ödülleri ve iadeleri tura aittir (direct.service.js);
 * oyuncunun oyunu kapatması açık turdaki girişini geri getirmez. Sonuçlanmayan tur, tur süre aşımında herkese iade edilir.
 */
export async function closeDirectLocked(c, s, reason) {
  if (!OPEN.includes(s.status)) return [];
  await c.query(`UPDATE gc_session_players SET left_at = COALESCE(left_at, NOW()) WHERE session_id = $1`, [s.id]);
  await c.query(
    `UPDATE gc_sessions SET status = 'finished', ended_at = NOW(), result = COALESCE(result, '{}'::jsonb) || jsonb_build_object('closed', $2::text)
      WHERE id = $1`, [s.id, String(reason).slice(0, 60)],
  );
  await event((t, p) => c.query(t, p), { gameId: s.game_id, sessionId: s.id, type: 'session.closed', payload: { reason: String(reason).slice(0, 60) } });
  return [];
}

/** Oturumu iptal eder: herkese iade. Verilen transaction içinde; oturum kilitli olmalı. */
async function cancelLocked(c, s, reason) {
  if (isDirect(s)) return closeDirectLocked(c, s, reason);
  if (!OPEN.includes(s.status)) return [];
  const snap = await sessionSnapshot(s, (t, p) => c.query(t, p));
  const rows = (await c.query(`SELECT * FROM gc_session_players WHERE session_id = $1`, [s.id])).rows;
  const wallets = [];
  for (const r of rows) wallets.push(await refundPlayer(c, s, r, snap?.slug ?? 'game', reason));
  await c.query(`UPDATE gc_sessions SET status = 'cancelled', cancel_reason = $2, ended_at = NOW(), starts_at = NULL WHERE id = $1`, [s.id, reason]);
  await closeInvites((t, p) => c.query(t, p), s.id);
  await event((t, p) => c.query(t, p), { gameId: s.game_id, sessionId: s.id, type: 'session.cancelled', payload: { reason } });
  clearCountdown(s.id);
  return wallets;
}

/** Doğrulanmış sıralamayla oturumu bitirir (havuzluysa dağıtır). Verilen transaction içinde; oturum kilitli olmalı. */
async function settleLocked(c, s, rankedUserIds, source) {
  if (isDirect(s)) return closeDirectLocked(c, s, source);
  if (s.status !== 'playing') return [];
  const run = (t, p) => c.query(t, p);
  const snap = await sessionSnapshot(s, run);
  const slug = snap?.slug ?? 'game';
  const rows = (await run(`SELECT * FROM gc_session_players WHERE session_id = $1`, [s.id])).rows;
  const seated = new Set(rows.filter((r) => !r.left_at).map((r) => r.user_id));
  const ranked = [...new Set(rankedUserIds)].filter((u) => seated.has(u));
  const wallets = [];
  let result = { source, ranking: ranked };
  if (s.economy === 'pool') {
    const pool = rows.reduce((a, r) => a + BigInt(r.paid) - BigInt(r.refunded), 0n);
    const plan = computePayouts(pool, s.house_fee_bps, s.payout_bps, ranked);
    if (!plan) return cancelLocked(c, s, 'no_verified_result');
    for (const p of plan.payouts) {
      wallets.push(await payPrize(c, { userId: p.userId, sessionId: s.id, amount: p.amount, rank: p.rank, slug }));
      await run(`UPDATE gc_session_players SET payout = payout + $3 WHERE session_id = $1 AND user_id = $2`, [s.id, p.userId, p.amount.toString()]);
    }
    result = { ...result, pool: plan.pool.toString(), fee: plan.fee.toString(), payouts: plan.payouts.map((p) => ({ userId: p.userId, rank: p.rank, amount: p.amount.toString() })) };
  }
  for (let i = 0; i < ranked.length; i++) {
    await run(`UPDATE gc_session_players SET rank = $3 WHERE session_id = $1 AND user_id = $2`, [s.id, ranked[i], i + 1]);
  }
  await run(`UPDATE gc_sessions SET status = 'finished', result = $2, ended_at = NOW() WHERE id = $1`, [s.id, JSON.stringify(result)]);
  await event(run, { gameId: s.game_id, sessionId: s.id, type: 'session.settled', payload: { source, ranked: ranked.length } });
  return wallets;
}

async function afterCommit(id, wallets) {
  notifyWallets((wallets ?? []).filter(Boolean));
  const v = await broadcastSession(id);
  if (v?.status === 'finished' && v.roomId) hub.broadcastRoom(v.roomId, { type: 'gc_result', session: v });
  return v;
}

// ------------------------------------------------------------------ akışlar

function pickEntry(snap, entry) {
  if (snap.economy === 'free') return 0n;
  const want = String(entry ?? '');
  if (!(snap.entry_options ?? []).map(String).includes(want)) throw fail('Bu giriş tutarı bu oyunda yok.', 400);
  return BigInt(want);
}

/** Oda masası ya da tek kişilik oturum açar. Lobi eşleşmesi için quickMatch kullanılır. */
export async function createSession(user, { gameId, mode, roomId = null, entry = null, ctx = {} }) {
  const g = await playableGame(gameId, user.id, ctx);
  if (!g) throw fail('Oyun bulunamadı ya da şu an açık değil.', 404);
  const { snap, version } = g;
  if (!['room', 'solo'].includes(mode) || !(snap.play_modes ?? []).includes(mode)) throw fail('Bu oyun bu biçimde oynanamaz.', 400);
  assertNotMaintenance(g);
  await adapterFor(snap).assertAvailable(snap);
  const amount = pickEntry(snap, entry);
  if (mode === 'room') {
    if (!roomId) throw fail('Oda gerekli.', 400);
    const m = await assertRoomMember(query, roomId, user.id);
    if (!ROOM_MANAGERS.includes(m.role)) throw fail('Odada oyun masasını yalnızca oda yetkilileri açabilir.', 403);
  }
  if (mode === 'solo' && snap.min_players !== 1) throw fail('Bu oyun tek kişilik oynanamaz.', 400);
  let wallets = [];
  const id = await tx(async (c) => {
    await lockActor(c, user.id);
    if (mode === 'room') {
      const busy = (await c.query(`SELECT id FROM gc_sessions WHERE room_id = $1 AND status = ANY($2) FOR UPDATE`, [roomId, OPEN])).rows[0];
      if (busy) throw fail('Odada zaten açık bir oyun masası var.', 409);
      if (snap.provider_kind === 'internal_room' && (await games.openGameOfRoom(roomId, (t, p) => c.query(t, p)))) throw fail('Odada zaten açık bir oyun var.', 409);
    }
    const playing = mode === 'solo';
    const s = (await c.query(
      `INSERT INTO gc_sessions(game_id, game_version, mode, room_id, host_id, status, entry_coins, economy, house_fee_bps, payout_bps,
                               result_source, min_players, max_players, expires_at, started_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, NOW() + make_interval(mins => $14), ${playing ? 'NOW()' : 'NULL'}) RETURNING *`,
      [snap.id, version, mode, mode === 'room' ? roomId : null, user.id, playing ? 'playing' : 'waiting', amount.toString(), snap.economy,
        snap.house_fee_bps ?? 0, snap.payout_bps ?? [10000], snap.result_source, snap.min_players, mode === 'solo' ? 1 : snap.max_players,
        playing ? snap.max_minutes : LOBBY_WAIT_MIN],
    )).rows[0];
    const seat = await seatPlayer(c, s, user.id, snap.slug);
    wallets = [seat.wallet];
    await event((t, p) => c.query(t, p), { gameId: snap.id, sessionId: s.id, userId: user.id, type: 'session.created', payload: { mode, entry: amount.toString() } });
    return s.id;
  });
  await afterCommit(id, wallets);
  return sessionView(id, user.id);
}

/**
 * Kilitli (kullanıcı → oturum) işlem içinde masaya katılma kuralları. Davet kabulü de bu yoldan geçer: davet, katılma
 * kurallarını (oda üyeliği, kapasite, Coin girişi, çıkarılmış oyuncu) atlatmaz.
 */
async function joinLocked(c, user, s, ctx) {
  if (s.status !== 'waiting') throw fail('Bu masaya artık katılınamaz.', 409);
  if (s.starts_at) throw fail('Oyun başlamak üzere; masaya katılım kapandı.', 409);
  const prev = (await c.query(`SELECT kicked_at, left_at FROM gc_session_players WHERE session_id = $1 AND user_id = $2`, [s.id, user.id])).rows[0];
  if (prev?.kicked_at && prev.left_at) throw fail('Masa sahibi seni bu masadan çıkardı.', 403);
  if (s.mode === 'room') await assertRoomMember((t, p) => c.query(t, p), s.room_id, user.id);
  // Oyunun kullanıcıya hâlâ açık olması gerekir (kapatılan oyuna yeni oyuncu giremez).
  const g = await playableGame(s.game_id, user.id, ctx, (t, p) => c.query(t, p));
  if (!g) throw fail('Bu oyun şu an açık değil.', 409);
  assertNotMaintenance(g);
  const seat = await seatPlayer(c, s, user.id, g.snap.slug);
  let started = null;
  if (s.mode === 'lobby' && (await activePlayers((t, p) => c.query(t, p), s.id)).length >= s.max_players) {
    started = await startLocked(c, s, g.snap);
  }
  return { wallet: seat.wallet, started };
}

export async function joinSession(user, sessionId, ctx = {}) {
  let wallets = [];
  let started = null;
  await tx(async (c) => {
    await lockActor(c, user.id);
    const s = await lockSession(c, sessionId);
    const r = await joinLocked(c, user, s, ctx);
    wallets = [r.wallet];
    started = r.started;
    // Bu masaya bekleyen davetim varsa kabul edilmiş sayılır.
    await c.query(
      `UPDATE gc_invites SET status = 'accepted', responded_at = NOW() WHERE session_id = $1 AND to_user_id = $2 AND status = 'pending'`,
      [sessionId, user.id],
    );
  });
  await afterCommit(sessionId, wallets);
  if (started) await games.broadcastGame(started).catch(() => {});
  return sessionView(sessionId, user.id);
}

/** Masadan çıkış. Bekleyen masada iade; oyun sürerken giriş havuzda kalır (Ludo/TEK'te oyuncu oyundan elenir). */
export async function leaveSession(userId, sessionId, reason = 'left') {
  let wallets = [];
  let forfeitGame = null;
  await tx(async (c) => {
    const s = await lockSession(c, sessionId);
    const row = (await c.query(`SELECT * FROM gc_session_players WHERE session_id = $1 AND user_id = $2 AND left_at IS NULL`, [s.id, userId])).rows[0];
    if (!row) return;
    const snap = await sessionSnapshot(s, (t, p) => c.query(t, p));
    if (s.status === 'waiting') {
      if (s.host_id === userId && s.mode === 'room') { wallets = await cancelLocked(c, s, 'host_left'); return; }
      await c.query(`UPDATE gc_session_players SET left_at = NOW() WHERE session_id = $1 AND user_id = $2`, [s.id, userId]);
      wallets = [await refundPlayer(c, s, row, snap?.slug ?? 'game', reason)];
      await touch(c, s.id);
      if (!(await activePlayers((t, p) => c.query(t, p), s.id)).length) wallets.push(...(await cancelLocked(c, s, 'empty')));
      else await stopCountdownIfShort(c, s, 'player_left');
    } else if (s.status === 'playing') {
      await c.query(`UPDATE gc_session_players SET left_at = NOW() WHERE session_id = $1 AND user_id = $2`, [s.id, userId]);
      await touch(c, s.id);
      if (s.engine_ref) forfeitGame = s.engine_ref;
      else if (s.mode === 'solo') wallets = await settleLocked(c, s, [], 'player_end');
      else {
        const left = await activePlayers((t, p) => c.query(t, p), s.id);
        // Sağlayıcısız (sonuç kaynağı yok) çok oyunculu oyunda herkes çıkınca oturum biter; Coin dağıtımı yoktur.
        if (!left.length && s.result_source === 'none') wallets = await settleLocked(c, s, [], 'all_left');
      }
    }
    await event((t, p) => c.query(t, p), { gameId: s.game_id, sessionId: s.id, userId, type: 'player.left', payload: { status: s.status, reason } });
  });
  await afterCommit(sessionId, wallets);
  if (forfeitGame) {
    await games.mutateGame(forfeitGame, (state, row) => ({ state: games.engineOf(row).forfeit(state, userId) })).catch((e) => {
      if (e.status !== 409) throw e;
    });
  }
}

/**
 * Kilitli, bekleyen oturumu başlatır. Oyun tarafındaki kurulumu bağdaştırıcı yapar (Ludo/TEK: odada oynanan oyunu
 * oluşturur ve room_games kimliğini döner; diğerleri: yok).
 */
async function startLocked(c, s, snap) {
  const players = await activePlayers((t, p) => c.query(t, p), s.id);
  if (players.length < s.min_players) throw fail(`En az ${s.min_players} oyuncu gerekir.`, 409);
  const adapter = adapterFor(snap);
  const engineRef = await adapter.start(c, s, snap, players);
  await c.query(
    `UPDATE gc_sessions SET status = 'playing', engine_ref = $2, started_at = NOW(), starts_at = NULL, expires_at = NOW() + make_interval(mins => $3)
      WHERE id = $1`,
    [s.id, engineRef, adapter.playMinutes(snap)],
  );
  await closeInvites((t, p) => c.query(t, p), s.id);
  await event((t, p) => c.query(t, p), { gameId: s.game_id, sessionId: s.id, type: 'session.started', payload: { players: players.length, engineRef } });
  clearCountdown(s.id);
  return engineRef;
}

// ------------------------------------------------------------------ geri sayım (sunucu otoritesi)
//
// "Başlat" + geri sayım: oturuma starts_at yazılır ve herkese yayınlanır; süre dolunca SUNUCU başlatır (istemci değil).
// Süreç içi zamanlayıcı kaçarsa (yeniden başlatma) 5 sn'lik toparlama döngüsü (sweep) başlatır. Geri sayım sırasında
// masaya katılınmaz; oyuncu çıkıp sayı en azın altına düşerse geri sayım durur. Masa sahibi geri sayımı durdurabilir.

const countdownTimers = new Map();

function clearCountdown(id) {
  const t = countdownTimers.get(id);
  if (t) { clearTimeout(t); countdownTimers.delete(id); }
}

function scheduleCountdown(id, ms) {
  clearCountdown(id);
  const t = setTimeout(() => {
    countdownTimers.delete(id);
    startDue(id).catch((e) => console.error('Game Center geri sayım hatası:', e.message));
  }, Math.max(0, ms) + 50);
  t.unref?.();
  countdownTimers.set(id, t);
}

/** Süresi dolmuş geri sayımı başlatır. Tekrar çağrılması zararsızdır (kilitli denetim). */
export async function startDue(sessionId) {
  let engineRef = null;
  let changed = false;
  let wallets = [];
  await tx(async (c) => {
    const s = (await c.query(`SELECT * FROM gc_sessions WHERE id = $1 FOR UPDATE`, [sessionId])).rows[0];
    if (!s || s.status !== 'waiting' || !s.starts_at || new Date(s.starts_at) > new Date()) return;
    changed = true;
    if (await stopCountdownIfShort(c, s, 'not_enough_players')) return;
    const g = await gameRow(s.game_id, (t, p) => c.query(t, p));
    if (g?.maintenance) { wallets = await cancelLocked(c, s, 'maintenance'); return; }
    engineRef = await startLocked(c, s, await sessionSnapshot(s, (t, p) => c.query(t, p)));
  });
  if (!changed) return false;
  await afterCommit(sessionId, wallets);
  if (engineRef) await games.broadcastGame(engineRef).catch(() => {});
  return true;
}

/**
 * Masa sahibi başlatır. Seçenekler (yeni uygulama gönderir; eski uygulama göndermez → anında başlar):
 *   countdownSec  1–10: sunucu geri sayımı; 0: anında.
 *   requireReady  true: herkes hazır değilse 409 (code 'not_ready'); masa sahibi "yine de başlat" derse false gönderilir.
 */
export async function startSession(userId, sessionId, { countdownSec = 0, requireReady = false } = {}) {
  const secs = Math.min(Math.max(Math.trunc(Number(countdownSec) || 0), 0), MAX_COUNTDOWN_SEC);
  let engineRef = null;
  let countdown = false;
  await tx(async (c) => {
    const s = await lockSession(c, sessionId);
    if (s.status !== 'waiting') throw fail('Oyun başlatılamaz.', 409);
    if (s.host_id !== userId) throw fail('Oyunu yalnızca masayı açan başlatabilir.', 403);
    if (s.starts_at) { countdown = true; return; } // geri sayım zaten sürüyor (çift dokunuş)
    // Masa sahibinin oyuna erişimi hâlâ olmalı (görünürlük daraltıldıysa yeni oyun başlatılmaz; bekleyen girişler
    // masa süresi dolunca mevcut iade kuralıyla geri döner).
    await assertGameAccess((t, p) => c.query(t, p), s.game_id, userId);
    const g = await gameRow(s.game_id, (t, p) => c.query(t, p));
    assertNotMaintenance(g ? { maintenance: g.maintenance, maintenanceNote: g.maintenance_note } : null);
    const players = await activePlayers((t, p) => c.query(t, p), s.id);
    if (players.length < s.min_players) throw fail(`En az ${s.min_players} oyuncu gerekir.`, 409);
    if (requireReady && players.some((r) => !isReady(s, r))) {
      throw Object.assign(fail('Hazır olmayan oyuncular var.', 409), { appCode: 'not_ready' });
    }
    if (secs > 0) {
      await c.query(`UPDATE gc_sessions SET starts_at = NOW() + make_interval(secs => $2) WHERE id = $1`, [s.id, secs]);
      await closeInvites((t, p) => c.query(t, p), s.id);
      await event((t, p) => c.query(t, p), { gameId: s.game_id, sessionId: s.id, userId, type: 'session.countdown', payload: { seconds: secs } });
      countdown = true;
      return;
    }
    const snap = await sessionSnapshot(s, (t, p) => c.query(t, p));
    engineRef = await startLocked(c, s, snap);
  });
  if (countdown && secs > 0) scheduleCountdown(sessionId, secs * 1000);
  if (engineRef) await games.broadcastGame(engineRef).catch(() => {});
  await broadcastSession(sessionId);
  return { countdown };
}

/** Masa sahibi geri sayımı durdurur (masa açık kalır). */
export async function cancelCountdown(userId, sessionId) {
  await tx(async (c) => {
    const s = await lockSession(c, sessionId);
    if (s.host_id !== userId) throw fail('Geri sayımı yalnız masa sahibi durdurabilir.', 403);
    if (s.status !== 'waiting' || !s.starts_at) return;
    await c.query(`UPDATE gc_sessions SET starts_at = NULL WHERE id = $1`, [s.id]);
    await event((t, p) => c.query(t, p), { gameId: s.game_id, sessionId: s.id, userId, type: 'countdown.cancelled', payload: { reason: 'host' } });
  });
  clearCountdown(sessionId);
  await broadcastSession(sessionId);
}

// ------------------------------------------------------------------ hazır durumu ve masa sahibi yönetimi

/** Oturan oyuncu "Hazırım" / "Hazır değilim". Geri sayım başladıktan sonra değiştirilemez. */
export async function setReady(userId, sessionId, ready) {
  await tx(async (c) => {
    const s = await lockSession(c, sessionId);
    if (s.status !== 'waiting') throw fail('Masa artık beklemede değil.', 409);
    if (s.starts_at) throw fail('Geri sayım başladı.', 409);
    if (s.host_id === userId) return; // masa sahibi her zaman hazırdır
    const r = await c.query(
      `UPDATE gc_session_players SET ready_at = ${ready ? 'COALESCE(ready_at, NOW())' : 'NULL'}
        WHERE session_id = $1 AND user_id = $2 AND left_at IS NULL RETURNING user_id`, [s.id, userId],
    );
    if (!r.rowCount) throw fail('Bu masada oyuncu değilsin.', 403);
    await touch(c, s.id);
    await event((t, p) => c.query(t, p), { gameId: s.game_id, sessionId: s.id, userId, type: ready ? 'player.ready' : 'player.unready' });
  });
  await broadcastSession(sessionId);
  return sessionView(sessionId, userId);
}

/**
 * Masa sahibi bekleyen oda masasından bir oyuncuyu çıkarır: oyuncunun girişi (varsa) aynı işlemde iade edilir ve
 * oyuncu aynı masaya yeniden oturamaz. Yalnız oda masasında (eşleştirme lobisinde "sahip" rastgele ilk oyuncudur).
 */
export async function kickPlayer(hostId, sessionId, targetId) {
  let wallets = [];
  await tx(async (c) => {
    const s = await lockSession(c, sessionId);
    if (s.host_id !== hostId) throw fail('Oyuncuyu yalnız masa sahibi çıkarabilir.', 403);
    if (s.mode !== 'room') throw fail('Bu masada oyuncu çıkarılamaz.', 400);
    if (s.status !== 'waiting') throw fail('Oyun başladıktan sonra oyuncu çıkarılamaz.', 409);
    if (targetId === hostId) throw fail('Kendini çıkaramazsın; masayı kapatabilirsin.', 400);
    const row = (await c.query(`SELECT * FROM gc_session_players WHERE session_id = $1 AND user_id = $2 AND left_at IS NULL`, [s.id, targetId])).rows[0];
    if (!row) throw fail('Oyuncu bu masada değil.', 404);
    const snap = await sessionSnapshot(s, (t, p) => c.query(t, p));
    await c.query(`UPDATE gc_session_players SET left_at = NOW(), kicked_at = NOW(), ready_at = NULL WHERE session_id = $1 AND user_id = $2`, [s.id, targetId]);
    wallets = [await refundPlayer(c, s, row, snap?.slug ?? 'game', 'kicked')];
    await touch(c, s.id);
    await stopCountdownIfShort(c, s, 'player_kicked');
    await event((t, p) => c.query(t, p), { gameId: s.game_id, sessionId: s.id, userId: hostId, type: 'player.kicked', payload: { target: targetId } });
  });
  await afterCommit(sessionId, wallets);
  hub.sendToUser(targetId, { type: 'gc_kicked', sessionId });
  return sessionView(sessionId, hostId);
}

/** Lobi eşleştirmesi: aynı oyun + aynı giriş tutarında bekleyen masaya oturtur, yoksa yeni masa açar. */
export async function quickMatch(user, { gameId, entry = null, ctx = {} }) {
  const g = await playableGame(gameId, user.id, ctx);
  if (!g) throw fail('Oyun bulunamadı ya da şu an açık değil.', 404);
  const { snap, version } = g;
  if (!(snap.play_modes ?? []).includes('lobby')) throw fail('Bu oyun lobide oynanmaz.', 400);
  assertNotMaintenance(g);
  const amount = pickEntry(snap, entry);
  let wallets = [];
  let sid = null;
  await tx(async (c) => {
    // Aynı oyun + aynı giriş tutarındaki eşleştirmeler sıraya girer: eşzamanlı iki oyuncu iki ayrı yarım masa açmaz.
    await c.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`gc_match|${snap.id}|${amount}|${version}`]);
    await lockActor(c, user.id);
    const mine = (await c.query(
      `SELECT s.id FROM gc_sessions s JOIN gc_session_players p ON p.session_id = s.id AND p.user_id = $2 AND p.left_at IS NULL
        WHERE s.game_id = $1 AND s.mode = 'lobby' AND s.status IN ('waiting','playing') LIMIT 1`, [snap.id, user.id],
    )).rows[0];
    if (mine) { sid = mine.id; return; }
    let s = (await c.query(
      `SELECT * FROM gc_sessions s
        WHERE s.game_id = $1 AND s.mode = 'lobby' AND s.status = 'waiting' AND s.entry_coins = $2 AND s.game_version = $3 AND s.expires_at > NOW()
          AND (SELECT COUNT(*) FROM gc_session_players p WHERE p.session_id = s.id AND p.left_at IS NULL) < s.max_players
        ORDER BY s.created_at LIMIT 1 FOR UPDATE`, [snap.id, amount.toString(), version],
    )).rows[0];
    if (!s) {
      s = (await c.query(
        `INSERT INTO gc_sessions(game_id, game_version, mode, host_id, status, entry_coins, economy, house_fee_bps, payout_bps,
                                 result_source, min_players, max_players, expires_at)
         VALUES($1,$2,'lobby',$3,'waiting',$4,$5,$6,$7,$8,$9,$10, NOW() + make_interval(mins => $11)) RETURNING *`,
        [snap.id, version, user.id, amount.toString(), snap.economy, snap.house_fee_bps ?? 0, snap.payout_bps ?? [10000],
          snap.result_source, Math.max(2, snap.min_players), snap.max_players, LOBBY_WAIT_MIN],
      )).rows[0];
      await event((t, p) => c.query(t, p), { gameId: snap.id, sessionId: s.id, userId: user.id, type: 'session.created', payload: { mode: 'lobby', entry: amount.toString() } });
    }
    sid = s.id;
    wallets = [(await seatPlayer(c, s, user.id, snap.slug)).wallet];
    if ((await activePlayers((t, p) => c.query(t, p), s.id)).length >= s.max_players) await startLocked(c, s, snap);
  });
  await afterCommit(sid, wallets);
  return sessionView(sid, user.id);
}

// ------------------------------------------------------------------ davetler (kalıcı; kabul / ret / süre)

export const INVITE_TTL_MIN = 5;

/**
 * Masa daveti: masadaki bir oyuncu gönderir. Davet kalıcıdır (gc_invites): davetli kabul eder, reddeder ya da süre
 * dolar. Kimler davet edilebilir:
 *   * oda masası: yalnız o odanın üyeleri;
 *   * eşleştirme lobisi: yalnız arkadaşlar (karşılıklı onaylı arkadaşlık).
 * Engelleyen/engellenen, zaten masada olan ve masadan çıkarılan kişiye davet gitmez. Aynı kişiye bekleyen davet varsa
 * yenisi yazılmaz (bildirim seli olmaz). Geri sayım başladıysa davet gönderilmez.
 */
export async function invite(userId, sessionId, targetIds) {
  const s = (await query(`SELECT * FROM gc_sessions WHERE id = $1`, [sessionId])).rows[0];
  if (!s || s.status !== 'waiting') throw fail('Davet edilecek açık masa yok.', 409);
  if (s.starts_at) throw fail('Oyun başlamak üzere; davet gönderilemez.', 409);
  const me = (await query(`SELECT 1 FROM gc_session_players WHERE session_id = $1 AND user_id = $2 AND left_at IS NULL`, [sessionId, userId])).rowCount;
  if (!me) throw fail('Davet için masada olmalısın.', 403);
  const wanted = [...new Set(targetIds)].filter((t) => t !== userId);
  if (!wanted.length) return 0;
  // $4 oda masasında oda kimliğidir; lobide kullanılmaz (bu yüzden her iki dalda da tipli olarak gönderilir).
  const scope = s.room_id
    ? `EXISTS (SELECT 1 FROM room_members m WHERE m.room_id = $4::uuid AND m.user_id = t.id)`
    : `($4::uuid IS NULL AND EXISTS (SELECT 1 FROM friend_requests f WHERE f.status = 'accepted'
                AND ((f.requester_id = $2 AND f.target_id = t.id) OR (f.requester_id = t.id AND f.target_id = $2))))`;
  let targets = (await query(
    `SELECT t.id FROM users t
      WHERE t.id = ANY($1::uuid[]) AND t.account_status = 'active' AND ${scope}
        AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE (b.blocker_id = t.id AND b.blocked_id = $2) OR (b.blocker_id = $2 AND b.blocked_id = t.id))
        AND NOT EXISTS (SELECT 1 FROM gc_session_players p WHERE p.session_id = $3 AND p.user_id = t.id AND (p.left_at IS NULL OR p.kicked_at IS NOT NULL))`,
    [wanted, userId, sessionId, s.room_id ?? null],
  )).rows.map((r) => r.id);
  // Oyuna erişimi olmayana davet gitmez (gizli oyunun adı bildirimle sızmaz; kabul zaten katılma kuralında reddedilirdi).
  const allowed = new Set(await allowedUserIds(query, s.game_id, targets));
  targets = targets.filter((t) => allowed.has(t));
  if (!targets.length) return 0;
  const created = (await query(
    `INSERT INTO gc_invites(session_id, from_user_id, to_user_id, expires_at)
     SELECT $1, $2, t, LEAST($4::timestamptz, NOW() + make_interval(mins => $5)) FROM unnest($3::uuid[]) AS t
     ON CONFLICT (session_id, to_user_id) WHERE status = 'pending' DO NOTHING
     RETURNING id, to_user_id, expires_at`,
    [sessionId, userId, targets, s.expires_at, INVITE_TTL_MIN],
  )).rows;
  if (!created.length) return 0;
  await event(query, { gameId: s.game_id, sessionId, userId, type: 'invite.sent', payload: { count: created.length } });
  const v = await broadcastSession(sessionId);
  const from = roomUser((await loadPublicRows([userId]))[0]);
  // "session" ve "from" alanları eski uygulama sürümleri için aynen korunur; yeni sürüm "invite" ile kabul/ret gösterir.
  for (const r of created) hub.sendToUser(r.to_user_id, { type: 'gc_invite', session: v, from, invite: { id: r.id, expiresAt: r.expires_at } });
  return created.length;
}

/** Bekleyen davetlerim (süresi dolmamış, masası hâlâ beklemede). */
export async function myInvites(userId) {
  const r = await query(
    `SELECT i.id, i.session_id, i.from_user_id, i.expires_at, i.created_at
       FROM gc_invites i JOIN gc_sessions s ON s.id = i.session_id
      WHERE i.to_user_id = $1 AND i.status = 'pending' AND i.expires_at > NOW() AND s.status = 'waiting'
      ORDER BY i.created_at DESC LIMIT 20`, [userId],
  );
  const from = new Map((await loadPublicRows(r.rows.map((x) => x.from_user_id))).map((u) => [u.id, u]));
  const out = [];
  for (const x of r.rows) {
    const v = await sessionView(x.session_id, userId);
    if (v) out.push({ id: x.id, from: roomUser(from.get(x.from_user_id)), expiresAt: x.expires_at, createdAt: x.created_at, session: v });
  }
  return out;
}

/**
 * Davete yanıt. Kabul = masaya katılma (aynı kurallar: oda üyeliği, kapasite, Coin girişi). Coin'li masada uygulama
 * kabulden ÖNCE tutarı gösterip onay alır; sunucu da girişi oturmayla aynı işlemde düşer.
 */
export async function respondInvite(user, inviteId, accept, ctx = {}) {
  const inv = (await query(`SELECT * FROM gc_invites WHERE id = $1 AND to_user_id = $2`, [inviteId, user.id])).rows[0];
  if (!inv) throw fail('Davet bulunamadı.', 404);
  if (inv.status !== 'pending' || new Date(inv.expires_at) <= new Date()) throw fail('Davetin süresi doldu.', 410);
  if (!accept) {
    await query(`UPDATE gc_invites SET status = 'declined', responded_at = NOW() WHERE id = $1 AND status = 'pending'`, [inviteId]);
    await event(query, { sessionId: inv.session_id, userId: user.id, type: 'invite.declined' });
    hub.sendToUser(inv.from_user_id, { type: 'gc_invite_declined', sessionId: inv.session_id, user: roomUser((await loadPublicRows([user.id]))[0]) });
    await broadcastSession(inv.session_id);
    return null;
  }
  return joinSession(user, inv.session_id, ctx); // katılınca bekleyen davet 'accepted' olur (aynı işlemde)
}

/** Oturumun durum sürümü ve görme yetkisi (değişmediyse istemci yeniden indirmez). */
export async function sessionRev(sessionId, userId) {
  const r = (await query(
    `SELECT s.rev, s.room_id,
            EXISTS (SELECT 1 FROM gc_session_players p WHERE p.session_id = s.id AND p.user_id = $2) AS player,
            (s.room_id IS NOT NULL AND EXISTS (SELECT 1 FROM room_members m WHERE m.room_id = s.room_id AND m.user_id = $2)) AS member,
            EXISTS (SELECT 1 FROM gc_invites i WHERE i.session_id = s.id AND i.to_user_id = $2) AS invited
       FROM gc_sessions s WHERE s.id = $1`, [sessionId, userId],
  )).rows[0];
  if (!r) return null;
  return { rev: Number(r.rev), visible: r.player || r.member || r.invited };
}

/** HTML5 / sağlayıcı oyunu için tek kullanımlık açılış. Oda oyunu (Ludo/TEK) için motor bilgisini döner. */
export async function launch(userId, sessionId) {
  const s = (await query(`SELECT * FROM gc_sessions WHERE id = $1`, [sessionId])).rows[0];
  if (!s) throw fail('Oyun oturumu bulunamadı.', 404);
  const me = (await query(`SELECT 1 FROM gc_session_players WHERE session_id = $1 AND user_id = $2 AND left_at IS NULL`, [sessionId, userId])).rowCount;
  if (!me) throw fail('Bu oyunda oyuncu değilsin.', 403);
  // Yeniden bağlanma / açılış bileti: oyuna erişim hâlâ olmalı (yayından kalkan ya da görünürlüğü daraltılan oyun yeniden
  // açılmaz). Süren turun Coin'i erişime bağlı değildir: sonuç, iade ve zamanlayıcı kuralları turu tamamlar.
  await assertGameAccess(query, s.game_id, userId);
  const snap = await sessionSnapshot(s);
  if (!snap) throw fail('Oyun bulunamadı.', 404);
  if (snap.provider_kind === 'internal_room') return { kind: 'room', engine: snap.engine, engineRef: s.engine_ref, roomId: s.room_id };
  if (s.status !== 'playing') throw fail('Oyun henüz başlamadı.', 409);
  const code = newCode();
  await query(
    `INSERT INTO gc_launch_tickets(code_hash, session_id, user_id, expires_at) VALUES($1,$2,$3, NOW() + make_interval(secs => $4))`,
    [hashCode(code), sessionId, userId, CODE_TTL_SEC],
  );
  await event(query, { gameId: s.game_id, sessionId, userId, type: 'launch.issued' });
  return {
    kind: 'webview', url: `${snap.entry_url}#c=${encodeURIComponent(code)}`, allowedOrigins: snap.allowed_origins ?? [],
    openMode: snap.open_mode, orientation: snap.orientation, expiresIn: CODE_TTL_SEC, title: snap.title,
  };
}

/** Oyun sayfası/sunucusu açılış kodunu oyun biletiyle değiştirir. Kod tek kullanımlıktır. */
export async function exchange(code) {
  if (typeof code !== 'string' || code.length < 20 || code.length > 100) return null;
  const t = (await query(
    `UPDATE gc_launch_tickets SET used_at = NOW() WHERE code_hash = $1 AND used_at IS NULL AND expires_at > NOW() RETURNING session_id, user_id`,
    [hashCode(code)],
  )).rows[0];
  if (!t) return null;
  const s = (await query(`SELECT * FROM gc_sessions WHERE id = $1`, [t.session_id])).rows[0];
  const p = (await query(`SELECT * FROM gc_session_players WHERE session_id = $1 AND user_id = $2 AND left_at IS NULL`, [t.session_id, t.user_id])).rows[0];
  if (!s || !p || s.status !== 'playing') return null;
  await event(query, { gameId: s.game_id, sessionId: s.id, userId: t.user_id, type: 'launch.exchanged' });
  return { token: signGameToken({ sessionId: s.id, gameId: s.game_id, pid: p.pid }), ...(await playView(s.id, p.pid)) };
}

/** Oyun sayfasına giden görünüm: yalnız takma kimlik, görünen ad ve avatar (kullanıcı kimliği / ID numarası YOK). */
export async function playView(sessionId, pid) {
  const s = (await query(`SELECT * FROM gc_sessions WHERE id = $1`, [sessionId])).rows[0];
  if (!s) return null;
  const rows = await activePlayers(query, sessionId);
  const users = new Map((await loadPublicRows(rows.map((r) => r.user_id))).map((u) => [u.id, u]));
  const pub = (r) => { const u = roomUser(users.get(r.user_id)); return { pid: r.pid, seat: r.seat, name: u?.displayName ?? '', avatar: u?.avatarUrl ?? u?.avatar ?? '' }; };
  const me = rows.find((r) => r.pid === pid);
  return {
    session: { id: s.id, status: s.status, mode: s.mode, economy: s.economy, entryCoins: String(s.entry_coins), maxPlayers: s.max_players },
    me: me ? pub(me) : null,
    players: rows.map(pub),
  };
}

/** Oyun sayfası "bitti" der: yalnız sonuç kaynağı olmayan (ücretsiz/ücretli, havuzsuz) oyunlarda oturumu kapatır. */
export async function finishFromClient(sessionId, pid) {
  let wallets = [];
  await tx(async (c) => {
    const s = await lockSession(c, sessionId);
    if (s.status !== 'playing') return;
    if (isDirect(s)) {
      if (!(await c.query(`SELECT 1 FROM gc_session_players WHERE session_id = $1 AND pid = $2`, [sessionId, pid])).rowCount) throw fail('Oyuncu bulunamadı.', 404);
      await closeDirectLocked(c, s, 'client_finish');
      return;
    }
    if (s.result_source !== 'none' || s.economy === 'pool') throw fail('Bu oyunun sonucu sunucu tarafından bildirilir.', 403);
    const p = (await c.query(`SELECT * FROM gc_session_players WHERE session_id = $1 AND pid = $2 AND left_at IS NULL`, [sessionId, pid])).rows[0];
    if (!p) throw fail('Oyuncu bulunamadı.', 404);
    await c.query(`UPDATE gc_session_players SET left_at = NOW() WHERE session_id = $1 AND user_id = $2`, [sessionId, p.user_id]);
    if (!(await activePlayers((t, q) => c.query(t, q), sessionId)).length) wallets = await settleLocked(c, s, [], 'client_finish');
  });
  await afterCommit(sessionId, wallets);
}

/** İmzası doğrulanmış sağlayıcı sonucu (pid sıralaması). */
export async function settleFromProvider(sessionId, providerId, rankingPids, eventId) {
  let wallets = [];
  let outcome = 'settled';
  await tx(async (c) => {
    const s = await lockSession(c, sessionId);
    const snap = await sessionSnapshot(s, (t, p) => c.query(t, p));
    if (!snap || snap.provider_id !== providerId) throw fail('Oturum bu sağlayıcıya ait değil.', 403);
    if (s.result_source !== 'provider_signed') throw fail('Bu oyunda sağlayıcı sonucu kabul edilmez.', 403);
    if (isDirect(s)) throw fail('Masasız oyunda sonuç tur işlemiyle bildirilir (providers/:id/ops).', 403);
    if (s.status !== 'playing') { outcome = `already_${s.status}`; return; }
    const rows = (await c.query(`SELECT user_id, pid FROM gc_session_players WHERE session_id = $1`, [sessionId])).rows;
    const byPid = new Map(rows.map((r) => [r.pid, r.user_id]));
    const unknown = rankingPids.filter((p) => !byPid.has(p));
    if (unknown.length) throw fail('Sıralamada bu oturuma ait olmayan oyuncu var.', 422);
    wallets = await settleLocked(c, s, rankingPids.map((p) => byPid.get(p)), `provider:${eventId}`);
  });
  await afterCommit(sessionId, wallets);
  return outcome;
}

// ------------------------------------------------------------------ Ludo/TEK motor kancaları

/** Motordaki sonucu sıralı kullanıcı listesine çevirir (oyundan çıkanlar sıralamaya girmez). */
export function engineRanking(g) {
  const st = g?.state ?? {};
  if (g?.game_type === 'tek' && Array.isArray(st.result)) {
    return st.result.filter((r) => !r.left).sort((a, b) => a.rank - b.rank).map((r) => r.userId);
  }
  return g?.winner_id ? [g.winner_id] : [];
}

export async function onEngineFinished(gameId) {
  let sid = null;
  let wallets = [];
  await tx(async (c) => {
    const s = (await c.query(`SELECT * FROM gc_sessions WHERE engine_ref = $1 FOR UPDATE`, [gameId])).rows[0];
    if (!s || s.status !== 'playing') return;
    const g = (await c.query(`SELECT * FROM room_games WHERE id = $1`, [gameId])).rows[0];
    sid = s.id;
    if (!g || g.status !== 'finished') return;
    wallets = await settleLocked(c, s, engineRanking(g), 'engine');
  });
  if (sid) await afterCommit(sid, wallets);
}

export async function onEngineCancelled(ids) {
  for (const gameId of ids) {
    let sid = null;
    let wallets = [];
    await tx(async (c) => {
      const s = (await c.query(`SELECT * FROM gc_sessions WHERE engine_ref = $1 FOR UPDATE`, [gameId])).rows[0];
      if (!s || !OPEN.includes(s.status)) return;
      sid = s.id;
      wallets = await cancelLocked(c, s, 'engine_cancelled');
    });
    if (sid) await afterCommit(sid, wallets);
  }
}

export async function onUserLeftRoom(userId, roomId) {
  const s = (await query(
    `SELECT s.id FROM gc_sessions s JOIN gc_session_players p ON p.session_id = s.id AND p.user_id = $2 AND p.left_at IS NULL
      WHERE s.room_id = $1 AND s.status = 'waiting'`, [roomId, userId],
  )).rows[0];
  if (s) await leaveSession(userId, s.id, 'left_room');
}

/** Coin girişli Game Center oyunu oda yönetiminden elle iptal edilemez (kaybeden tarafın iadeye zorlaması engellenir). */
export async function guardEngineCancel(gameId) {
  const s = (await query(`SELECT economy, status FROM gc_sessions WHERE engine_ref = $1`, [gameId])).rows[0];
  if (s && s.status === 'playing' && s.economy !== 'free') {
    throw fail('Coin girişli Game Center oyunu elle iptal edilemez; oyuncular oyundan çıkabilir.', 409);
  }
}

let hooksInstalled = false;
export function installEngineHooks() {
  if (hooksInstalled) return;
  hooksInstalled = true;
  games.onGameEvent('finished', onEngineFinished);
  games.onGameEvent('cancelled', onEngineCancelled);
  games.onGameEvent('userLeft', onUserLeftRoom);
  games.onGameEvent('guardCancel', guardEngineCancel);
}

// ------------------------------------------------------------------ zamanlayıcı (toparlanma)

// Zamanlayıcıda tek bir kaydın (oturum, tur) hatası diğerlerini DURDURMAZ: hata yazılır ve sıradakine geçilir. Aynı kayıt için
// panel olayı en çok 10 dakikada bir yazılır (5 sn'lik döngü olay tablosunu doldurmasın); sunucu günlüğüne her seferinde düşer.
const sweepErrSeen = new Map();
export async function sweepError(scope, key, e, { gameId = null, sessionId = null } = {}) {
  console.error(`Game Center zamanlayıcı (${scope}) ${key}:`, e?.message ?? e);
  const k = `${scope}|${key}`;
  const now = Date.now();
  if ((sweepErrSeen.get(k) ?? 0) > now - 600e3) return;
  if (sweepErrSeen.size > 2000) sweepErrSeen.clear();
  sweepErrSeen.set(k, now);
  await event(query, {
    gameId, sessionId, source: 'server', type: 'sweep.error',
    payload: { scope, key: String(key).slice(0, 120), error: String(e?.message ?? e).slice(0, 200), status: e?.status ?? null },
  }).catch(() => {});
}

/** Süresi dolan / sahipsiz kalan oturumları kurala göre kapatır. Tek çağrı, testlerde doğrudan kullanılır. */
export async function sweep() {
  // Kaçan geri sayımlar (süreç yeniden başladıysa zamanlayıcı yoktur): sunucu başlatır.
  const countdowns = (await query(
    `SELECT id FROM gc_sessions WHERE status = 'waiting' AND starts_at IS NOT NULL AND starts_at <= NOW() LIMIT 100`,
  )).rows;
  let changed = 0;
  for (const d of countdowns) if (await startDue(d.id).catch((e) => { console.error('Game Center geri sayım:', e.message); return false; })) changed++;
  // Süresi dolan ya da masası kapanan davetler.
  await query(
    `UPDATE gc_invites i SET status = 'expired', responded_at = NOW()
      WHERE i.status = 'pending' AND (i.expires_at <= NOW() OR NOT EXISTS (SELECT 1 FROM gc_sessions s WHERE s.id = i.session_id AND s.status = 'waiting'))`,
  );
  // Yalnız işi olan masalar seçilir (sweepOne ile aynı şart): 200'den çok açık masa varken, seçilen ilk 200'ün hepsi "yapılacak
  // iş yok" çıkıp süresi dolan masa hiç sıraya giremiyordu. Yeni süresi dolan önce: kapanamayan eski masa yeniyi bekletmez.
  const due = (await query(
    `SELECT * FROM (
       SELECT s.id, s.status, s.mode, s.engine_ref, s.room_id, s.expires_at, s.expires_at < NOW() AS expired,
              (s.room_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM rooms r WHERE r.id = s.room_id AND r.is_active)) AS room_gone,
              (SELECT g.status FROM room_games g WHERE g.id = s.engine_ref) AS engine_status
         FROM gc_sessions s
        WHERE s.status IN ('waiting','playing')
          AND (s.expires_at < NOW() OR s.engine_ref IS NOT NULL OR s.room_id IS NOT NULL)
     ) d
     WHERE CASE WHEN d.engine_ref IS NULL THEN d.expired OR d.room_gone
                ELSE d.engine_status IS NULL OR d.engine_status IN ('finished','cancelled') END
     ORDER BY d.expires_at DESC LIMIT 200`,
  )).rows;
  for (const d of due) {
    try {
      changed += await sweepOne(d);
    } catch (e) {
      await sweepError('session', d.id, e, { sessionId: d.id });
    }
  }
  // Kullanılmamış/süresi geçmiş açılış kodları temizlenir (yalnız özetleri vardı).
  await query(`DELETE FROM gc_launch_tickets WHERE expires_at < NOW() - INTERVAL '1 day'`);
  for (const fn of extraSweeps) {
    try {
      changed += (await fn()) || 0;
    } catch (e) {
      await sweepError('extra', fn.name || 'sweep', e);
    }
  }
  return changed;
}

/** Zamanlayıcının tek oturum adımı (kendi transaction'ı); değişiklik sayısı döner. Hata çağıranda yalıtılır. */
async function sweepOne(d) {
  if (d.engine_ref) {
    if (d.engine_status === 'finished') { await onEngineFinished(d.engine_ref); return 1; }
    if (d.engine_status === 'cancelled' || d.engine_status == null) { await onEngineCancelled([d.engine_ref]); return 1; }
    return 0; // motor AFK korumasıyla kendisi bitirir
  }
  if (!d.expired && !d.room_gone) return 0;
  let wallets = [];
  let started = false;
  await tx(async (c) => {
    const s = await lockSession(c, d.id);
    if (!['waiting', 'playing'].includes(s.status)) return;
    if (s.status === 'waiting' && s.mode === 'lobby' && !d.room_gone) {
      const n = (await activePlayers((t, p) => c.query(t, p), s.id)).length;
      const g = await gameRow(s.game_id, (t, p) => c.query(t, p));
      if (n >= s.min_players && !g?.maintenance) { await startLocked(c, s, await sessionSnapshot(s, (t, p) => c.query(t, p))); started = true; return; }
    }
    if (s.status === 'playing' && (s.mode === 'solo' || s.result_source === 'none')) { wallets = await settleLocked(c, s, [], 'timeout'); return; }
    wallets = await cancelLocked(c, s, d.room_gone ? 'room_closed' : 'timeout');
  });
  await afterCommit(d.id, wallets);
  return wallets.length || started ? 1 : 0;
}

// Ek toparlama adımları (masasız oyunlarda sonuçlanmayan turların iadesi: direct.service.js kendini kaydeder).
const extraSweeps = [];
export function onSweep(fn) {
  if (!extraSweeps.includes(fn)) extraSweeps.push(fn);
}
export function offSweep(fn) {
  const i = extraSweeps.indexOf(fn);
  if (i >= 0) extraSweeps.splice(i, 1);
}

export function startGameCenterTicker(ms = 5000) {
  const t = setInterval(nonOverlapping(async () => {
    try { await sweep(); } catch (e) { console.error('Game Center zamanlayıcı hatası:', e.message); }
  }), ms);
  t.unref();
  return t;
}

// ------------------------------------------------------------------ geçmiş, sıralama, rapor, mutabakat

export async function history(userId, limit = 30) {
  const r = await query(
    `SELECT s.id, s.status, s.mode, s.economy, s.entry_coins, s.created_at, s.ended_at, s.cancel_reason, s.game_id, s.game_version,
            p.paid, p.refunded, p.payout, p.rank
       FROM gc_session_players p JOIN gc_sessions s ON s.id = p.session_id
      WHERE p.user_id = $1 ORDER BY p.joined_at DESC LIMIT $2`, [userId, Math.min(Math.max(limit, 1), 100)],
  );
  const titles = new Map((await query(`SELECT id, title, icon_url FROM gc_games WHERE id = ANY($1::uuid[])`, [[...new Set(r.rows.map((x) => x.game_id))]])).rows.map((g) => [g.id, g]));
  return r.rows.map((x) => ({
    sessionId: x.id, game: { id: x.game_id, title: titles.get(x.game_id)?.title ?? '', icon: titles.get(x.game_id)?.icon_url ?? '' },
    status: x.status, mode: x.mode, economy: x.economy, entryCoins: String(x.entry_coins), paid: String(x.paid), refunded: String(x.refunded),
    payout: String(x.payout), net: String(BigInt(x.payout) + BigInt(x.refunded) - BigInt(x.paid)), rank: x.rank,
    cancelReason: x.cancel_reason, createdAt: x.created_at, endedAt: x.ended_at,
  }));
}

/** Sıralama: sunucunun doğruladığı sonuçlara göre (son 30 gün) birincilik ve oynanan oyun sayısı. */
export async function leaderboard(gameId, viewerId = null) {
  const r = await query(
    `SELECT p.user_id, COUNT(*) FILTER (WHERE p.rank = 1) AS wins, COUNT(*) AS played
       FROM gc_session_players p JOIN gc_sessions s ON s.id = p.session_id
      WHERE s.status = 'finished' AND s.result_source <> 'none' AND (s.result->>'flow') IS DISTINCT FROM 'direct' AND s.ended_at > NOW() - INTERVAL '30 days'
        AND ($1::uuid IS NULL OR s.game_id = $1)
      GROUP BY p.user_id ORDER BY wins DESC, played DESC LIMIT 50`, [gameId],
  );
  const users = new Map((await loadPublicRows(r.rows.map((x) => x.user_id))).map((u) => [u.id, u]));
  const rows = r.rows.map((x, i) => ({ place: i + 1, user: roomUser(users.get(x.user_id)), wins: Number(x.wins), played: Number(x.played) }));
  return { rows, me: viewerId ? rows.find((x) => x.user?.id === viewerId) ?? null : null };
}

export async function activeFor(userId) {
  const r = await query(
    `SELECT s.id FROM gc_sessions s JOIN gc_session_players p ON p.session_id = s.id AND p.user_id = $1 AND p.left_at IS NULL
      WHERE s.status IN ('waiting','playing') ORDER BY s.created_at DESC LIMIT 5`, [userId],
  );
  return Promise.all(r.rows.map((x) => sessionView(x.id, userId)));
}

export async function roomSession(roomId, viewerId) {
  const s = (await query(`SELECT id FROM gc_sessions WHERE room_id = $1 AND status IN ('waiting','playing','settling') LIMIT 1`, [roomId])).rows[0];
  return s ? sessionView(s.id, viewerId) : null;
}

/**
 * Mutabakat: her kapanmış oturumda activity_ledger'daki net hareket, oturum kayıtlarından beklenen nete eşit mi?
 * beklenen = Σ(−giriş + iade + ödül). Uyuşmayan oturumlar listelenir (hatalı işlem tespiti).
 */
export async function reconcile(sinceDays = 30) {
  const r = await query(
    `WITH exp AS (
       SELECT s.id, s.status, SUM(p.payout + p.refunded - p.paid) AS expected
         FROM gc_sessions s JOIN gc_session_players p ON p.session_id = s.id
        WHERE s.created_at > NOW() - make_interval(days => $1)
        GROUP BY s.id, s.status),
     led AS (
       SELECT round_id AS id, SUM(amount) AS actual, COUNT(*) AS n FROM activity_ledger
        WHERE activity = 'game_center' AND created_at > NOW() - make_interval(days => $1 + 1) GROUP BY round_id)
     SELECT exp.id, exp.status, exp.expected::text, COALESCE(led.actual, 0)::text AS actual, COALESCE(led.n, 0) AS entries
       FROM exp LEFT JOIN led ON led.id = exp.id::text
      WHERE exp.expected <> COALESCE(led.actual, 0)`, [sinceDays],
  );
  const open = (await query(`SELECT COUNT(*)::int AS n FROM gc_sessions WHERE status IN ('waiting','playing','settling') AND created_at > NOW() - make_interval(days => $1)`, [sinceDays])).rows[0].n;
  return { mismatches: r.rows, openSessions: open };
}

export async function report(sinceDays = 30) {
  const r = await query(
    `SELECT g.id, g.title, g.slug, g.status,
            COUNT(DISTINCT s.id) AS sessions,
            COUNT(DISTINCT s.id) FILTER (WHERE s.status = 'finished') AS finished,
            COUNT(DISTINCT s.id) FILTER (WHERE s.status = 'cancelled') AS cancelled,
            COUNT(p.user_id) AS seats,
            COUNT(p.user_id) FILTER (WHERE p.left_at IS NOT NULL AND s.status IN ('finished','playing') AND p.rank IS NULL) AS abandoned,
            COALESCE(SUM(p.paid), 0)::text AS coins_in, COALESCE(SUM(p.refunded), 0)::text AS refunds,
            COALESCE(SUM(p.payout), 0)::text AS payouts
       FROM gc_games g
       LEFT JOIN gc_sessions s ON s.game_id = g.id AND s.created_at > NOW() - make_interval(days => $1)
       LEFT JOIN gc_session_players p ON p.session_id = s.id
      GROUP BY g.id ORDER BY sessions DESC`, [sinceDays],
  );
  const perf = new Map((await query(
    `SELECT game_id,
            AVG(NULLIF(payload->>'loadMs', '')::numeric) FILTER (WHERE type = 'perf') AS load_ms,
            COUNT(*) FILTER (WHERE type = 'error') AS errors,
            COUNT(*) FILTER (WHERE type = 'launch.issued') AS launches
       FROM gc_events WHERE created_at > NOW() - make_interval(days => $1) AND game_id IS NOT NULL GROUP BY game_id`, [sinceDays],
  )).rows.map((x) => [x.game_id, x]));
  const sec = new Map((await query(
    `SELECT game_id, COUNT(*) AS n FROM gc_events WHERE source = 'security' AND created_at > NOW() - make_interval(days => $1) GROUP BY game_id`, [sinceDays],
  )).rows.map((x) => [x.game_id, Number(x.n)]));
  return r.rows.map((x) => {
    const p = perf.get(x.id);
    const seats = Number(x.seats);
    return {
      gameId: x.id, title: x.title, slug: x.slug, status: x.status, sessions: Number(x.sessions), finished: Number(x.finished),
      cancelled: Number(x.cancelled), seats, abandonRate: seats ? Number(x.abandoned) / seats : 0,
      coinsIn: x.coins_in, refunds: x.refunds, payouts: x.payouts,
      platformFee: String(BigInt(x.coins_in) - BigInt(x.refunds) - BigInt(x.payouts)),
      avgLoadMs: p?.load_ms != null ? Math.round(Number(p.load_ms)) : null, errors: Number(p?.errors ?? 0), launches: Number(p?.launches ?? 0),
      securityEvents: sec.get(x.id) ?? 0,
    };
  });
}

/** Owner: takılı kalmış oturumu kurala göre iptal eder (herkese iade). */
export async function adminCancel(sessionId, ownerId) {
  let wallets = [];
  await tx(async (c) => {
    const s = await lockSession(c, sessionId);
    if (!OPEN.includes(s.status)) throw fail('Oturum zaten kapalı.', 409);
    wallets = await cancelLocked(c, s, 'owner_cancel');
    await event((t, p) => c.query(t, p), { gameId: s.game_id, sessionId, userId: ownerId, type: 'owner.cancel' });
  });
  const v = await afterCommit(sessionId, wallets);
  if (v?.engineRef) await games.cancelRoomGame(v.roomId).catch(() => {});
  return v;
}
