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
import { query, tx } from '../../infrastructure/database/database.js';
import { hub } from '../../infrastructure/websocket/realtime.js';
import { fail } from '../../shared/errors/http.js';
import { nonOverlapping } from '../../infrastructure/queue/ticker.js';
import { loadPublicRows } from '../users/users.service.js';
import { roomUser } from '../../shared/utils/views.js';
import { getConfig } from '../system/app_config.service.js';
import * as games from '../games/games.service.js';
import { playableGame, snapshotOf, gameRow } from './catalog.service.js';
import { computePayouts } from './rules.js';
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

export async function sessionView(id, viewerId = null, run = query) {
  const s = (await run(`SELECT * FROM gc_sessions WHERE id = $1`, [id])).rows[0];
  if (!s) return null;
  const snap = await sessionSnapshot(s, run);
  const rows = (await run(`SELECT * FROM gc_session_players WHERE session_id = $1 ORDER BY seat`, [id])).rows;
  const users = new Map((await loadPublicRows(rows.map((r) => r.user_id), run)).map((u) => [u.id, u]));
  const active = rows.filter((r) => !r.left_at);
  const pool = rows.reduce((a, r) => a + BigInt(r.paid) - BigInt(r.refunded), 0n);
  const me = viewerId ? rows.find((r) => r.user_id === viewerId) : null;
  return {
    id: s.id, mode: s.mode, roomId: s.room_id, hostId: s.host_id, status: s.status,
    game: snap ? { id: snap.id, slug: snap.slug, title: snap.title, icon: snap.icon_url, engine: snap.engine, providerKind: snap.provider_kind } : null,
    economy: s.economy, entryCoins: String(s.entry_coins), pool: String(s.economy === 'pool' ? pool : 0n),
    houseFeeBps: s.house_fee_bps, payoutBps: s.payout_bps, minPlayers: s.min_players, maxPlayers: s.max_players,
    resultSource: s.result_source, engineRef: s.engine_ref,
    players: active.map((r) => ({ user: roomUser(users.get(r.user_id)), seat: r.seat, rank: r.rank, payout: String(r.payout) })),
    result: s.result ? {
      ...s.result,
      payouts: (s.result.payouts ?? []).map((p) => ({ ...p, user: roomUser(users.get(p.userId)) })),
    } : null,
    direct: isDirect(s), cancelReason: s.cancel_reason, createdAt: s.created_at, startedAt: s.started_at, endedAt: s.ended_at, expiresAt: s.expires_at,
    ...(me ? { me: { joined: !me.left_at, seat: me.seat, paid: String(me.paid), refunded: String(me.refunded), payout: String(me.payout), rank: me.rank, isHost: s.host_id === viewerId } } : {}),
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
    await c.query(`UPDATE gc_session_players SET left_at = NULL, seat = $3, attempt = $4, joined_at = NOW() WHERE session_id = $1 AND user_id = $2`, [s.id, userId, seat, attempt]);
  } else {
    await c.query(`INSERT INTO gc_session_players(session_id, user_id, seat, pid) VALUES($1,$2,$3,$4)`, [s.id, userId, seat, pidFor(s.id, userId)]);
  }
  let wallet = null;
  const entry = BigInt(s.entry_coins);
  if (entry > 0n) {
    wallet = await chargeEntry(c, { userId, sessionId: s.id, attempt, amount: entry, slug });
    await c.query(`UPDATE gc_session_players SET paid = paid + $3 WHERE session_id = $1 AND user_id = $2`, [s.id, userId, entry.toString()]);
  }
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
  await c.query(`UPDATE gc_sessions SET status = 'cancelled', cancel_reason = $2, ended_at = NOW() WHERE id = $1`, [s.id, reason]);
  await event((t, p) => c.query(t, p), { gameId: s.game_id, sessionId: s.id, type: 'session.cancelled', payload: { reason } });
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
  if (snap.provider_kind === 'internal_room' && snap.engine === 'tek' && (await getConfig()).cardGameEnabled === false) throw fail('Bu oyun şu an kapalı.', 403);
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

export async function joinSession(user, sessionId, ctx = {}) {
  let wallets = [];
  let started = null;
  await tx(async (c) => {
    await lockActor(c, user.id);
    const s = await lockSession(c, sessionId);
    if (s.status !== 'waiting') throw fail('Bu masaya artık katılınamaz.', 409);
    if (s.mode === 'room') await assertRoomMember((t, p) => c.query(t, p), s.room_id, user.id);
    // Oyunun kullanıcıya hâlâ açık olması gerekir (kapatılan oyuna yeni oyuncu giremez).
    const g = await playableGame(s.game_id, user.id, ctx, (t, p) => c.query(t, p));
    if (!g) throw fail('Bu oyun şu an açık değil.', 409);
    const seat = await seatPlayer(c, s, user.id, g.snap.slug);
    wallets = [seat.wallet];
    if (s.mode === 'lobby' && (await activePlayers((t, p) => c.query(t, p), s.id)).length >= s.max_players) {
      started = await startLocked(c, s, g.snap);
    }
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
      if (!(await activePlayers((t, p) => c.query(t, p), s.id)).length) wallets.push(...(await cancelLocked(c, s, 'empty')));
    } else if (s.status === 'playing') {
      await c.query(`UPDATE gc_session_players SET left_at = NOW() WHERE session_id = $1 AND user_id = $2`, [s.id, userId]);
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

/** Kilitli, bekleyen oturumu başlatır. Ludo/TEK ise odada oynanan oyunu oluşturur; room_games kimliğini döner. */
async function startLocked(c, s, snap) {
  const players = await activePlayers((t, p) => c.query(t, p), s.id);
  if (players.length < s.min_players) throw fail(`En az ${s.min_players} oyuncu gerekir.`, 409);
  let engineRef = null;
  if (snap.provider_kind === 'internal_room') {
    engineRef = await games.createLinkedGame(c, { roomId: s.room_id, type: snap.engine, hostId: s.host_id, userIds: players.map((p) => p.user_id) });
  }
  const minutes = snap.provider_kind === 'internal_room' ? Math.max(snap.max_minutes ?? 30, 120) : (snap.max_minutes ?? 30);
  await c.query(
    `UPDATE gc_sessions SET status = 'playing', engine_ref = $2, started_at = NOW(), expires_at = NOW() + make_interval(mins => $3) WHERE id = $1`,
    [s.id, engineRef, minutes],
  );
  await event((t, p) => c.query(t, p), { gameId: s.game_id, sessionId: s.id, type: 'session.started', payload: { players: players.length, engineRef } });
  return engineRef;
}

export async function startSession(userId, sessionId) {
  let engineRef = null;
  await tx(async (c) => {
    const s = await lockSession(c, sessionId);
    if (s.status !== 'waiting') throw fail('Oyun başlatılamaz.', 409);
    if (s.host_id !== userId) throw fail('Oyunu yalnızca masayı açan başlatabilir.', 403);
    const snap = await sessionSnapshot(s, (t, p) => c.query(t, p));
    engineRef = await startLocked(c, s, snap);
  });
  if (engineRef) await games.broadcastGame(engineRef).catch(() => {});
  await broadcastSession(sessionId);
}

/** Lobi eşleştirmesi: aynı oyun + aynı giriş tutarında bekleyen masaya oturtur, yoksa yeni masa açar. */
export async function quickMatch(user, { gameId, entry = null, ctx = {} }) {
  const g = await playableGame(gameId, user.id, ctx);
  if (!g) throw fail('Oyun bulunamadı ya da şu an açık değil.', 404);
  const { snap, version } = g;
  if (!(snap.play_modes ?? []).includes('lobby')) throw fail('Bu oyun lobide oynanmaz.', 400);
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

/** Masa davet: yalnız oda üyelerine, masadaki bir oyuncu gönderebilir. */
export async function invite(userId, sessionId, targetIds) {
  const s = (await query(`SELECT * FROM gc_sessions WHERE id = $1`, [sessionId])).rows[0];
  if (!s || s.status !== 'waiting') throw fail('Davet edilecek açık masa yok.', 409);
  const me = (await query(`SELECT 1 FROM gc_session_players WHERE session_id = $1 AND user_id = $2 AND left_at IS NULL`, [sessionId, userId])).rowCount;
  if (!me) throw fail('Davet için masada olmalısın.', 403);
  let targets = targetIds;
  if (s.room_id) {
    targets = (await query(`SELECT user_id FROM room_members WHERE room_id = $1 AND user_id = ANY($2::uuid[])`, [s.room_id, targetIds])).rows.map((r) => r.user_id);
  }
  const v = await sessionView(sessionId);
  const from = roomUser((await loadPublicRows([userId]))[0]);
  for (const t of targets) if (t !== userId) hub.sendToUser(t, { type: 'gc_invite', session: v, from });
  return targets.filter((t) => t !== userId).length;
}

/** HTML5 / sağlayıcı oyunu için tek kullanımlık açılış. Oda oyunu (Ludo/TEK) için motor bilgisini döner. */
export async function launch(userId, sessionId) {
  const s = (await query(`SELECT * FROM gc_sessions WHERE id = $1`, [sessionId])).rows[0];
  if (!s) throw fail('Oyun oturumu bulunamadı.', 404);
  const me = (await query(`SELECT 1 FROM gc_session_players WHERE session_id = $1 AND user_id = $2 AND left_at IS NULL`, [sessionId, userId])).rowCount;
  if (!me) throw fail('Bu oyunda oyuncu değilsin.', 403);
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

/** Süresi dolan / sahipsiz kalan oturumları kurala göre kapatır. Tek çağrı, testlerde doğrudan kullanılır. */
export async function sweep() {
  const due = (await query(
    `SELECT s.id, s.status, s.mode, s.engine_ref, s.room_id, s.expires_at < NOW() AS expired,
            (s.room_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM rooms r WHERE r.id = s.room_id AND r.is_active)) AS room_gone,
            (SELECT g.status FROM room_games g WHERE g.id = s.engine_ref) AS engine_status
       FROM gc_sessions s
      WHERE s.status IN ('waiting','playing')
        AND (s.expires_at < NOW() OR s.engine_ref IS NOT NULL OR s.room_id IS NOT NULL)
      LIMIT 200`,
  )).rows;
  let changed = 0;
  for (const d of due) {
    if (d.engine_ref) {
      if (d.engine_status === 'finished') { await onEngineFinished(d.engine_ref); changed++; continue; }
      if (d.engine_status === 'cancelled' || d.engine_status == null) { await onEngineCancelled([d.engine_ref]); changed++; continue; }
      continue; // motor AFK korumasıyla kendisi bitirir
    }
    if (!d.expired && !d.room_gone) continue;
    let wallets = [];
    let started = false;
    await tx(async (c) => {
      const s = await lockSession(c, d.id);
      if (!['waiting', 'playing'].includes(s.status)) return;
      if (s.status === 'waiting' && s.mode === 'lobby' && !d.room_gone) {
        const n = (await activePlayers((t, p) => c.query(t, p), s.id)).length;
        if (n >= s.min_players) { await startLocked(c, s, await sessionSnapshot(s, (t, p) => c.query(t, p))); started = true; return; }
      }
      if (s.status === 'playing' && (s.mode === 'solo' || s.result_source === 'none')) { wallets = await settleLocked(c, s, [], 'timeout'); return; }
      wallets = await cancelLocked(c, s, d.room_gone ? 'room_closed' : 'timeout');
    });
    await afterCommit(d.id, wallets);
    if (wallets.length || started) changed++;
  }
  // Kullanılmamış/süresi geçmiş açılış kodları temizlenir (yalnız özetleri vardı).
  await query(`DELETE FROM gc_launch_tickets WHERE expires_at < NOW() - INTERVAL '1 day'`);
  for (const fn of extraSweeps) changed += (await fn()) || 0;
  return changed;
}

// Ek toparlama adımları (masasız oyunlarda sonuçlanmayan turların iadesi: direct.service.js kendini kaydeder).
const extraSweeps = [];
export function onSweep(fn) {
  if (!extraSweeps.includes(fn)) extraSweeps.push(fn);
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
