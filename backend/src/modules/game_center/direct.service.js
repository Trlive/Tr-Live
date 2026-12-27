// Game Center: masasız (doğrudan açılan) sağlayıcı oyunları (panelden eklenir).
//
// Ürün kararı: Coin'li sağlayıcı oyunlarında masa yoktur. Oyuncu oyuna dokununca oyun doğrudan açılır (odada alttan
// WebView, oda dışında tam ekran). Eşleştirme ve tur, oyun sunucusundadır. Coin hareketinin TAMAMI TR Live'dadır:
//
//   * Oyun sunucusu Coin bakiyesine dokunmaz. Yalnız doğrulanmış tur işlemi TALEBİNİ imzalı olarak bildirir
//     (POST /api/game-center/providers/:id/ops): giriş (entry), iade (refund), sonuç (settle).
//   * Coin düşme, iade ve ödül mevcut finans yolundan yapılır: coin_adapter → activity_coins.applyOn (tek users.coins,
//     activity_ledger + financial_audit_logs, (activity, tx_id) tekrar koruması). Game Center Coin üretmez.
//   * Ödül tutarını oyun sunucusu BELİRLEMEZ: yalnız sıralamayı (takma kimlik, pid) bildirir. TR Live turun havuzunu
//     defterden hesaplar (Σ giriş − Σ iade) ve oyunun platform payı + ödül paylarıyla dağıtır. Dağıtılan toplam, o turda
//     toplanan girişi hiçbir koşulda aşamaz.
//   * Giriş tutarı yalnız oyunun yayınlanmış giriş seçeneklerinden biri olabilir; bir turda herkes aynı tutarı öder; bir
//     kullanıcı bir tura bir kez girer; tur oyuncu sayısı oyunun en çok oyuncu sayısını aşamaz.
//   * Sonuçlanan ya da iptal edilen tur kapanır: kapalı tura giriş, iade ya da ikinci sonuç işlenmez.
//   * Sonucu gelmeyen tur (oyunun en uzun süresi + 10 dk) zamanlayıcıda herkese iade edilir.
//   * Oyuncunun oyunu kapatması (ziyaretin bitmesi) Coin hareketi doğurmaz; açık turdaki girişini geri getirmez.
//
// Kilit sırası: tur kilidi (advisory) → kullanıcı satırları (kimliğe göre sıralı) → oturum → (applyOn: aynı kullanıcı).
// Ek tablo yoktur (migration gerekmez): ziyaret = gc_sessions (mode 'solo', result.flow = 'direct'); tur kaydı =
// activity_ledger.metadata.round; tur kapanışı = gc_events (source 'provider', event_key 'round:<tur>').
import crypto from 'node:crypto';
import { query, tx } from '../../infrastructure/database/database.js';
import { fail } from '../../shared/errors/http.js';
import { playableGame } from './catalog.service.js';
import { assertGameAccess } from './access.js';
import { computePayouts } from './rules.js';
import { chargeRoundEntry, refundRoundEntry, payRoundPrize, notifyWallets } from './coin_adapter.js';
import { pidFor } from './tickets.js';
import {
  isDirect, sessionSnapshot, sessionView, launch, recordEvent, broadcastSession, onSweep, assertNotMaintenance, sweepError,
} from './sessions.service.js';

export const ROUND_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const ROUND_GRACE_MIN = 10;
const LEDGER_WINDOW = "INTERVAL '2 days'";

const runOf = (c) => (t, p) => c.query(t, p);
const roundKeyOf = (gameId, round) => `${gameId}:${round}`;
const closedKeyOf = (round) => `round:${round}`;

/** Oyun masasız açılabilir mi (yayın denetimi de aynı kuralı uygular: rules.publishErrors). */
export function directPlayable(snap) {
  if (!(snap?.play_modes ?? []).includes('direct')) return false;
  if (!['external', 'internal_html5'].includes(snap.provider_kind)) return false;
  if (snap.economy !== 'free' && (snap.provider_kind !== 'external' || snap.result_source !== 'provider_signed')) return false;
  return true;
}

// ------------------------------------------------------------------ açılış (uygulama)

/**
 * Oyuncu oyuna dokundu: açık ziyareti varsa onu, yoksa yeni ziyaret oturumu açar ve tek kullanımlık açılış kodu üretir.
 * Bu adımda Coin hareketi YOKTUR (giriş, oyuncu oyun içinde bir tura katılınca sağlayıcının imzalı talebiyle düşer).
 */
export async function openDirect(user, { gameId, ctx = {} }) {
  const g = await playableGame(gameId, user.id, ctx);
  if (!g) throw fail('Oyun bulunamadı ya da şu an açık değil.', 404);
  const { snap, version } = g;
  if (!directPlayable(snap)) throw fail('Bu oyun doğrudan açılmaz.', 400);
  assertNotMaintenance(g);
  if (snap.economy === 'outcome') {
    // Sağlayıcı sonuçlu oyun: Coin hareketi ortak Coin geçidinden geçer; geçit bu sağlayıcı için kapalıysa oyun açılmaz.
    const pv = (await query(`SELECT wallet_enabled FROM gc_providers WHERE id = $1`, [snap.provider_id])).rows[0];
    if (!pv?.wallet_enabled) throw Object.assign(fail('Bu oyunun Coin bağlantısı şu an kapalı.', 409), { appCode: 'wallet_disabled' });
  }
  const sid = await tx(async (c) => {
    const u = await c.query(`SELECT id FROM users WHERE id = $1 AND account_status = 'active' FOR UPDATE`, [user.id]);
    if (!u.rowCount) throw fail('Hesap etkin değil.', 403);
    const mine = (await c.query(
      `SELECT s.id FROM gc_sessions s JOIN gc_session_players p ON p.session_id = s.id AND p.user_id = $2 AND p.left_at IS NULL
        WHERE s.game_id = $1 AND s.game_version = $3 AND s.status = 'playing' AND s.result->>'flow' = 'direct' AND s.expires_at > NOW()
        ORDER BY s.created_at DESC LIMIT 1 FOR UPDATE OF s`, [snap.id, user.id, version],
    )).rows[0];
    if (mine) {
      await c.query(`UPDATE gc_sessions SET expires_at = NOW() + make_interval(mins => $2) WHERE id = $1`, [mine.id, snap.max_minutes ?? 30]);
      return mine.id;
    }
    const s = (await c.query(
      `INSERT INTO gc_sessions(game_id, game_version, mode, host_id, status, entry_coins, economy, house_fee_bps, payout_bps,
                               result_source, min_players, max_players, expires_at, started_at, result)
       VALUES($1,$2,'solo',$3,'playing',0,$4,$5,$6,$7,1,1, NOW() + make_interval(mins => $8), NOW(), '{"flow":"direct"}'::jsonb) RETURNING id`,
      [snap.id, version, user.id, snap.economy, snap.house_fee_bps ?? 0, snap.payout_bps ?? [10000], snap.result_source, snap.max_minutes ?? 30],
    )).rows[0];
    await c.query(`INSERT INTO gc_session_players(session_id, user_id, seat, pid) VALUES($1,$2,0,$3)`, [s.id, user.id, pidFor(s.id, user.id)]);
    await recordEvent(runOf(c), { gameId: snap.id, sessionId: s.id, userId: user.id, type: 'session.created', payload: { mode: 'direct' } });
    return s.id;
  });
  const l = await launch(user.id, sid);
  return { session: await sessionView(sid, user.id), launch: l };
}

// ------------------------------------------------------------------ tur kayıtları (defterden)

/** Turun giriş/iade/ödül satırları (yalnız game_center defteri; tur anahtarıyla). */
async function roundRows(run, slug, roundKey) {
  return (await run(
    `SELECT user_id, round_id AS session_id, type, amount, metadata->>'pid' AS pid, metadata->>'kind' AS kind
       FROM activity_ledger
      WHERE activity = 'game_center' AND provider = $1 AND metadata->>'round' = $2 AND created_at > NOW() - ${LEDGER_WINDOW}
      ORDER BY id`, [slug, roundKey],
  )).rows;
}

/** Tur durumu: katılımcılar (iade edilmemiş giriş), havuz, tur tutarı. */
export function roundState(rows) {
  const entrants = new Map(); // userId → { userId, sessionId, pid, amount, refunded, paid }
  let pool = 0n;
  let paidOut = 0n;
  for (const r of rows) {
    const amt = BigInt(r.amount);
    if (r.kind === 'round_entry') {
      entrants.set(r.user_id, { userId: r.user_id, sessionId: r.session_id, pid: r.pid, amount: -amt, refunded: false, paid: false });
      pool += -amt;
    } else if (r.kind === 'round_refund') {
      const e = entrants.get(r.user_id);
      if (e) e.refunded = true;
      pool -= amt;
    } else if (r.kind === 'round_prize') {
      const e = entrants.get(r.user_id);
      if (e) e.paid = true;
      paidOut += amt;
    }
  }
  const live = [...entrants.values()].filter((e) => !e.refunded);
  return { entrants, live, pool, paidOut, amount: live[0]?.amount ?? [...entrants.values()][0]?.amount ?? null };
}

async function roundClosed(run, gameId, round) {
  return (await run(`SELECT payload FROM gc_events WHERE game_id = $1 AND source = 'provider' AND event_key = $2`, [gameId, closedKeyOf(round)])).rows[0] ?? null;
}

async function closeRound(run, gameId, round, type, payload) {
  const ok = await recordEvent(run, { gameId, source: 'provider', type, key: closedKeyOf(round), payload });
  if (!ok) throw fail('Tur zaten kapanmış.', 409);
}

const lockRound = (c, roundKey) => c.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`gc_round|${roundKey}`]);
const lockUsers = (c, ids) => c.query(`SELECT id FROM users WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [[...new Set(ids)]]);

/** Turun tüm iade edilmemiş girişlerini iade eder (tur kilitliyken). */
async function refundAll(c, slug, gameId, round, st, reason) {
  const wallets = [];
  for (const e of st.live) {
    wallets.push(await refundRoundEntry(c, {
      userId: e.userId, sessionId: e.sessionId, round, roundKey: roundKeyOf(gameId, round), pid: e.pid, amount: e.amount, slug, reason,
    }));
    await c.query(`UPDATE gc_session_players SET refunded = refunded + $3 WHERE session_id = $1 AND user_id = $2`, [e.sessionId, e.userId, e.amount.toString()]);
  }
  return wallets;
}

// ------------------------------------------------------------------ tur işlemleri (imzası doğrulanmış sağlayıcı talebi)

const norm = (v) => (v === undefined || v === null || v === '' ? null : String(v));
/** Kayıtlı işlem (gc_events satırı) ile yeni istek aynı içerikte mi (işlem türü, oturum, tur, oyuncu, tutar, sıralama). */
export function sameOp(prev, { sessionId, op, round, pid, amount, ranking }) {
  const p = prev.payload ?? {};
  return prev.type === `op.${op}` && String(prev.session_id ?? '') === String(sessionId ?? '') && norm(p.round) === norm(round)
    && norm(p.pid) === norm(pid) && norm(p.amount) === norm(amount)
    && (p.ranking ?? []).map(String).join(',') === (ranking ?? []).map(String).join(',');
}

/** Talep edilen oturum bu sağlayıcının masasız oyununa ait mi; anlık görüntüyle döner. */
async function directSessionOf(run, sessionId, providerId) {
  const s = (await run(`SELECT * FROM gc_sessions WHERE id = $1`, [sessionId])).rows[0];
  if (!s) throw fail('Oturum bulunamadı.', 404);
  const snap = await sessionSnapshot(s, run);
  if (!snap || snap.provider_id !== providerId) throw fail('Oturum bu sağlayıcıya ait değil.', 403);
  if (!isDirect(s)) throw fail('Bu oturum masasız oyun oturumu değil.', 403);
  return { s, snap };
}

/**
 * Doğrulanmış tur işlemi. op:
 *   entry  { sessionId, pid, round, amount }  oyuncu tura katıldı → giriş düşer.
 *   refund { sessionId, pid, round }           tek oyuncunun girişi iade (tur başlamadan ayrıldı vb.).
 *   refund { sessionId, round }                tur iptal → herkese iade, tur kapanır.
 *   settle { sessionId, round, ranking }       tur bitti → havuz TR Live'da hesaplanır ve dağıtılır, tur kapanır.
 * sessionId her işlemde turdaki oyunculardan birinin oturumudur (oyun ve sağlayıcı bağı bununla doğrulanır).
 * eventId: sağlayıcının işlem kimliği; aynı kimlik ikinci kez işlenmez (aynı transaction'da kaydedilir).
 */
export async function providerOp(providerId, args) {
  let res = null;
  await tx(async (c) => { res = await providerOpOn(c, providerId, args); }).catch(async (e) => {
    if (e.gcConflict) {
      const k = e.gcConflict;
      await recordEvent(query, { gameId: k.gameId, sessionId: k.sessionId, source: 'security', type: 'provider.tx_conflict', payload: { providerId, op: k.op, eventId: k.eventId, round: k.round } }).catch(() => {});
    }
    throw e;
  });
  notifyWallets(res.wallets.filter(Boolean));
  if (res.wallets.length) await broadcastSession(args.sessionId).catch(() => {});
  return res.out;
}

/**
 * providerOp'un çekirdeği, ÇAĞIRANIN transaction'ı içinde (ortak Coin geçidi aynı işlemde kendi kaydını da yazar).
 * Dönen: { out, wallets } — cüzdan bildirimi ve oturum yayını COMMIT sonrası çağıranın işidir.
 * Aynı olay kimliği farklı içerikle gelirse 409 fırlatır; hata nesnesinde gcConflict bulunur (güvenlik kaydı için).
 */
export async function providerOpOn(c, providerId, { op, eventId, sessionId, pid = null, round, amount = null, ranking = null }) {
  if (!ROUND_RE.test(String(round ?? ''))) throw fail('Tur kimliği geçersiz.', 400);
  const { snap } = await directSessionOf(runOf(c), sessionId, providerId);
  const gameId = snap.id;
  const slug = snap.slug;
  const roundKey = roundKeyOf(gameId, round);
  let wallets = [];
  let out = null;
  {
    const run = runOf(c);
    await lockRound(c, roundKey);
    const key = `${providerId}:op:${eventId}`;
    const fresh = await recordEvent(run, { gameId, sessionId, source: 'provider', type: `op.${op}`, key, payload: { round, pid, amount, ranking } });
    if (!fresh) {
      // Aynı işlem kimliği: içerik aynıysa tekrar (yeniden işlenmez); farklıysa çakışma — sessizce "tekrar" sayılmaz.
      const prev = (await run(`SELECT session_id, type, payload FROM gc_events WHERE game_id = $1 AND source = 'provider' AND event_key = $2`, [gameId, key])).rows[0];
      if (prev && !sameOp(prev, { sessionId, op, round, pid, amount, ranking })) {
        throw Object.assign(fail('Bu işlem kimliği daha önce farklı içerikle kullanıldı.', 409), {
          appCode: 'TX_CONFLICT', gcConflict: { gameId, sessionId, op, eventId, round },
        });
      }
      return { out: { ok: true, duplicate: true }, wallets };
    }
    const closed = await roundClosed(run, gameId, round);
    const st = roundState(await roundRows(run, slug, roundKey));

    if (op === 'entry') {
      if (closed) throw fail('Tur kapanmış.', 409);
      if (snap.economy === 'free') throw fail('Bu oyunda Coin girişi yok.', 400);
      const amt = String(amount ?? '');
      if (!(snap.entry_options ?? []).map(String).includes(amt)) throw fail('Bu giriş tutarı bu oyunda yok.', 400);
      const p = (await run(`SELECT user_id FROM gc_session_players WHERE session_id = $1 AND pid = $2 AND left_at IS NULL`, [sessionId, String(pid ?? '')])).rows[0];
      if (!p) throw fail('Oyuncu bu oturumda değil.', 404);
      await lockUsers(c, [p.user_id]);
      // Yeni tura Coin girişi = yeni harcama: oyun yayında, bakımda değil ve oyuncunun erişimi hâlâ var olmalı.
      // (İade ve sonuç bu koşula bağlı değildir; süren tur yarım kalmaz.)
      const gs = (await run(`SELECT maintenance FROM gc_games WHERE id = $1`, [gameId])).rows[0];
      if (gs?.maintenance) throw Object.assign(fail('Oyun bakımda; yeni tur girişi alınmıyor.', 409), { appCode: 'maintenance' });
      await assertGameAccess(run, gameId, p.user_id);
      // NO KEY UPDATE: işlem kaydının (gc_events → gc_sessions) KEY SHARE kilidiyle çakışmaz; aynı oturumun iki farklı turdaki
      // eşzamanlı girişi birbirini kilitlemez.
      const s = (await run(`SELECT * FROM gc_sessions WHERE id = $1 FOR NO KEY UPDATE`, [sessionId])).rows[0];
      if (s.status !== 'playing') throw fail('Oyuncunun oturumu kapalı.', 409);
      if (st.entrants.has(p.user_id)) throw fail('Oyuncu bu tura zaten katıldı.', 409);
      if (st.amount !== null && st.amount !== BigInt(amt)) throw fail('Turda herkes aynı giriş tutarını öder.', 409);
      if (st.live.length >= snap.max_players) throw fail('Tur dolu.', 409);
      wallets = [await chargeRoundEntry(c, { userId: p.user_id, sessionId, round, roundKey, pid, amount: amt, slug })];
      await run(`UPDATE gc_session_players SET paid = paid + $3 WHERE session_id = $1 AND user_id = $2`, [sessionId, p.user_id, amt]);
      await run(`UPDATE gc_sessions SET expires_at = GREATEST(expires_at, NOW() + make_interval(mins => $2)) WHERE id = $1`, [sessionId, snap.max_minutes ?? 30]);
      out = { ok: true, op, round, amount: amt, players: st.live.length + 1 };
      return { out, wallets };
    }

    if (op === 'refund') {
      if (closed) throw fail('Tur kapanmış.', 409);
      if (pid) {
        const e = st.live.find((x) => x.sessionId === sessionId && x.pid === String(pid));
        if (!e) throw fail('Bu oyuncunun turda iade edilecek girişi yok.', 404);
        await lockUsers(c, [e.userId]);
        wallets = await refundAll(c, slug, gameId, round, { live: [e] }, 'provider_refund');
        out = { ok: true, op, round, refunded: 1 };
        return { out, wallets };
      }
      if (![...st.entrants.values()].some((e) => e.sessionId === sessionId)) throw fail('Oturum bu turda değil.', 403);
      await lockUsers(c, st.live.map((e) => e.userId));
      wallets = await refundAll(c, slug, gameId, round, st, 'round_cancelled');
      await closeRound(run, gameId, round, 'round.cancelled', { reason: 'provider', refunded: st.live.length });
      out = { ok: true, op, round, refunded: st.live.length, closed: true };
      return { out, wallets };
    }

    if (op === 'settle') {
      if (closed) { out = { ok: true, op, round, already: closed.payload?.result ?? 'closed' }; return { out, wallets }; }
      if (![...st.entrants.values()].some((e) => e.sessionId === sessionId)) throw fail('Oturum bu turda değil.', 403);
      const byPid = new Map(st.live.map((e) => [e.pid, e]));
      const ranked = [...new Set((ranking ?? []).map(String))];
      if (ranked.some((x) => !byPid.has(x))) throw fail('Sıralamada bu turun katılımcısı olmayan oyuncu var.', 422);
      await lockUsers(c, st.live.map((e) => e.userId));
      const rankedEntrants = ranked.map((x) => byPid.get(x));
      // Ücret ve paylar oyunun yayınlanmış sürümünden (katılımcının ziyaret oturumuna sabitlenen değerler) gelir.
      const terms = (await run(`SELECT economy, house_fee_bps, payout_bps FROM gc_sessions WHERE id = $1`, [sessionId])).rows[0];
      if (terms.economy !== 'pool') {
        // fee: giriş katılım ücretidir, Coin ödülü yoktur. free: Coin yok.
        await closeRound(run, gameId, round, 'round.settled', { result: 'settled', economy: terms.economy, ranked: ranked.length });
        out = { ok: true, op, round, payouts: [] };
        return { out, wallets };
      }
      const plan = computePayouts(st.pool, terms.house_fee_bps, terms.payout_bps, rankedEntrants.map((e) => e.userId));
      if (!plan) {
        // Doğrulanmış sıralama yok → herkese iade.
        wallets = await refundAll(c, slug, gameId, round, st, 'no_verified_result');
        await closeRound(run, gameId, round, 'round.cancelled', { reason: 'no_verified_result', refunded: st.live.length });
        out = { ok: true, op, round, refunded: st.live.length, closed: true };
        return { out, wallets };
      }
      const total = plan.payouts.reduce((a, p) => a + p.amount, 0n);
      if (total + plan.fee !== plan.pool || plan.pool > st.pool) throw fail('Dağıtım havuzu aşamaz.', 500);
      const payouts = [];
      for (const p of plan.payouts) {
        const e = rankedEntrants[p.rank - 1];
        wallets.push(await payRoundPrize(c, { userId: e.userId, sessionId: e.sessionId, round, roundKey, pid: e.pid, amount: p.amount, rank: p.rank, slug }));
        await run(`UPDATE gc_session_players SET payout = payout + $3 WHERE session_id = $1 AND user_id = $2`, [e.sessionId, e.userId, p.amount.toString()]);
        payouts.push({ pid: e.pid, rank: p.rank, amount: p.amount.toString() });
      }
      await closeRound(run, gameId, round, 'round.settled', { result: 'settled', pool: plan.pool.toString(), fee: plan.fee.toString(), payouts });
      out = { ok: true, op, round, pool: plan.pool.toString(), fee: plan.fee.toString(), payouts };
      return { out, wallets };
    }
    throw fail('İşlem türü geçersiz.', 400);
  }
}

// ------------------------------------------------------------------ zamanlayıcı: sonuçlanmayan turların iadesi

let lastRoundSweep = 0;

/**
 * Oyunun en uzun süresi + ROUND_GRACE_MIN dakikayı geçip kapanmamış turları herkese iade ederek kapatır.
 * force: zaman sınırlamasını (30 sn'de bir) atlar. graceMin: testte süreyi kısaltmak için.
 */
export async function sweepRounds({ force = false, graceMin = ROUND_GRACE_MIN } = {}) {
  if (!force && Date.now() - lastRoundSweep < 30e3) return 0;
  lastRoundSweep = Date.now();
  const due = (await query(
    `SELECT l.provider AS slug, l.metadata->>'round' AS round_key, MIN(l.created_at) AS first_at
       FROM activity_ledger l
      WHERE l.activity = 'game_center' AND l.metadata->>'kind' = 'round_entry'
        AND l.created_at > NOW() - ${LEDGER_WINDOW} AND l.created_at < NOW() - make_interval(mins => $1)
        AND NOT EXISTS (SELECT 1 FROM gc_events e
                         WHERE e.game_id = split_part(l.metadata->>'round', ':', 1)::uuid AND e.source = 'provider'
                           AND e.event_key = 'round:' || substr(l.metadata->>'round', 38))
      GROUP BY 1, 2
      LIMIT 200`, [graceMin],
  )).rows;
  let changed = 0;
  for (const d of due) {
    try {
      changed += await sweepRound(d, graceMin);
    } catch (e) {
      await sweepError('round', d.round_key, e, { gameId: String(d.round_key).split(':')[0] });
    }
  }
  return changed;
}

/** Zamanlayıcının tek tur adımı (kendi transaction'ı). Hata çağıranda yalıtılır: bir tur diğerlerinin iadesini durdurmaz. */
async function sweepRound(d, graceMin) {
  const [gameId, ...rest] = String(d.round_key).split(':');
  const round = rest.join(':');
  if (!ROUND_RE.test(round)) return 0;
  const g = (await query(`SELECT max_minutes FROM gc_games WHERE id = $1`, [gameId])).rows[0];
  const limitMs = ((g?.max_minutes ?? 30) + graceMin) * 60e3;
  if (Date.now() - new Date(d.first_at).getTime() < limitMs) return 0;
  if (await roundClosed(query, gameId, round)) return 0;
  let wallets = [];
  await tx(async (c) => {
    const run = runOf(c);
    await lockRound(c, d.round_key);
    if (await roundClosed(run, gameId, round)) return;
    const st = roundState(await roundRows(run, d.slug, d.round_key));
    await lockUsers(c, st.live.map((e) => e.userId));
    wallets = await refundAll(c, d.slug, gameId, round, st, 'round_timeout');
    await closeRound(run, gameId, round, 'round.cancelled', { reason: 'timeout', refunded: st.live.length });
  });
  notifyWallets(wallets.filter(Boolean));
  return 1;
}

onSweep(() => sweepRounds());

/** Sağlayıcı tur işlemi imzası: HMAC-SHA256(anahtar, op|işlem|eventId|ts|tur|oturum|pid|tutar|pid1,pid2,…). */
export function providerOpSignature(secret, { op, eventId, ts, round, sessionId, pid, amount, ranking }) {
  const msg = ['op', op, eventId, ts, round, sessionId ?? '', pid ?? '', amount ?? '', (ranking ?? []).join(',')].join('|');
  return crypto.createHmac('sha256', String(secret)).update(msg).digest('hex');
}
