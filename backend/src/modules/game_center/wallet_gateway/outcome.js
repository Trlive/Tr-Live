// Ortak Coin geçidi — model B: sonucu sağlayıcının belirlediği tur (slot, fishing benzeri).
//
// Coin hareketinin tamamı TR Live finans çekirdeğindedir (common.coin → activity_coins.applyOn). Sağlayıcı veritabanına
// erişmez, bakiye yazmaz: yalnız imzalı işlem talebi gönderir; her talep oyunun YAYINLANMIŞ sınırlarıyla denetlenir.
//
//   debit    oyuncu tur için Coin harcar.  Etkin hesap, açık oturum, yayında ve bakımda olmayan oyun, oyuncunun erişimi
//            (access.js: görünürlük / seviye / seçili kullanıcı), sınırlar (limits.js).
//   credit   doğrulanmış tur kazancı.      Tur açık olmalı; turda harcama olmalı; toplam kazanç ≤ min(harcama × kat, tur sınırı).
//            Hesap sonradan askıya alınmışsa kazanç yine yazılır (Coin dondurulmuş kalır). final (varsayılan) turu kapatır.
//   refund   tur iptali: kazanç yazılmamış turdaki tüm harcamalar iade edilir, tur kapanır.
//   settle   turu Coin hareketi olmadan kapatır.
//   rollback (core.js) tek harcamanın geri alınması; kazançlı ya da kapanmış turda reddedilir.
// Bir tur tek oturuma (tek oyuncuya) bağlıdır: ilk harcama turu o oturuma bağlar.
import {
  gw, runOf, lockRound, lockUser, playerOf, moveCoin, ledgerId, refundLedgerId, outcomeRound, outcomeRoundClosed, closeOutcomeRound,
} from './common.js';
import { debitCheck, creditCheck } from './limits.js';
import { gameAccess } from '../access.js';

const roundKeyOf = (gameId, round) => `${gameId}:${round}`;
const meta = (snap, kind, round, pid, providerTx, extra = {}) => ({ game: snap.slug, kind, round: roundKeyOf(snap.id, round), pid, providerTx, ...extra });

/** Son 24 saatte / bu oturumda net harcama (harcama − iade); yalnız uygulanmış işlemler. */
async function netDebits(run, where, params) {
  const r = await run(
    `SELECT COALESCE(-SUM(amount), 0)::text AS net FROM gc_wallet_tx
      WHERE model = 'outcome' AND http_status = 200 AND op IN ('debit', 'rollback', 'refund') AND ${where}`, params,
  );
  return BigInt(r.rows[0].net);
}

export async function debit(c, P, req, row, { s, snap }) {
  const run = runOf(c);
  const amt = BigInt(req.amount);
  row.amount = (-amt).toString();
  await lockRound(c, snap.id, req.round);
  const tomb = (await run(
    `SELECT 1 FROM gc_wallet_tx WHERE provider_id = $1 AND op = 'rollback' AND ref_tx_id = $2 AND http_status = 200`, [P.id, req.txId],
  )).rowCount;
  if (tomb) throw gw('ROLLED_BACK', 'Bu işlem daha önce geri alındı; harcama yapılmadı.', 409);
  if (await outcomeRoundClosed(run, snap.id, req.round)) throw gw('ROUND_CLOSED', 'Tur kapanmış.', 409);
  const p = await playerOf(run, s.id, req.pid);
  row.userId = p.user_id;
  await lockUser(c, p.user_id);
  const cur = (await run(`SELECT status, expires_at FROM gc_sessions WHERE id = $1 FOR NO KEY UPDATE`, [s.id])).rows[0];
  if (cur.status !== 'playing' || new Date(cur.expires_at) <= new Date()) throw gw('SESSION_CLOSED', 'Oyuncunun oyun oturumu kapalı.', 409);
  const g = (await run(`SELECT status, maintenance FROM gc_games WHERE id = $1`, [snap.id])).rows[0];
  if (!g || !['published', 'test'].includes(g.status)) throw gw('GAME_UNAVAILABLE', 'Oyun şu an açık değil.', 409);
  if (g.maintenance) throw gw('GAME_MAINTENANCE', 'Oyun bakımda; yeni harcama alınmıyor.', 409);
  // Merkezi erişim kararı (görünürlük, seviye, seçili kullanıcı): erişimi kalkan oyuncu yeni harcama yapamaz.
  // credit / refund / settle / rollback bu koşula bağlı değildir (açık tur yarım kalmaz).
  // Etkin olmayan hesap sağlayıcıya önceki sürümdeki kodla (ACCOUNT_INACTIVE) bildirilir; sözleşme değişmez.
  const acc = await gameAccess(run, snap.id, p.user_id);
  if (!acc.ok && acc.reason === 'inactive') throw gw('ACCOUNT_INACTIVE', 'Hesap etkin değil.', 403);
  if (!acc.ok) throw gw('ACCESS_DENIED', 'Oyuncunun bu oyuna erişimi yok; yeni harcama alınmıyor.', 403);
  const st = await outcomeRound(run, P.id, snap.id, req.round);
  if (st.sessionId && st.sessionId !== s.id) throw gw('ROUND_MISMATCH', 'Bu tur başka bir oturuma bağlı.', 409);
  if (st.credited > 0n) throw gw('ROUND_HAS_WIN', 'Kazancı yazılmış tura yeni harcama eklenemez.', 409);
  // Aynı bağlantıda (transaction) sorgular sırayla çalışır; paralel sorgu pg istemcisinde desteklenmez.
  const sessionNet = await netDebits(run, 'session_id = $1', [s.id]);
  const dailyNet = await netDebits(run, `user_id = $1 AND game_id = $2 AND created_at > NOW() - INTERVAL '24 hours'`, [p.user_id, snap.id]);
  const providerDailyNet = await netDebits(run, `user_id = $1 AND provider_id = $2 AND created_at > NOW() - INTERVAL '24 hours'`, [p.user_id, P.id]);
  const bad = debitCheck({ limits: snap.outcome_limits, providerLimits: P.limits ?? {}, amount: amt, sessionNet, dailyNet, providerDailyNet });
  if (bad) throw gw(bad.code, bad.message, 422);
  const w = await moveCoin(c, p.user_id, {
    provider: snap.slug, type: 'spend', delta: -Number(amt), txId: ledgerId(P.id, req.txId), roundId: s.id,
    meta: meta(snap, 'outcome_debit', req.round, req.pid, req.txId),
  });
  row.ledgerTxId = ledgerId(P.id, req.txId);
  await run(`UPDATE gc_session_players SET paid = paid + $3 WHERE session_id = $1 AND user_id = $2`, [s.id, p.user_id, amt.toString()]);
  await run(`UPDATE gc_sessions SET expires_at = GREATEST(expires_at, NOW() + make_interval(mins => $2)) WHERE id = $1`, [s.id, snap.max_minutes ?? 30]);
  return { body: { ok: true, txId: req.txId, round: req.round, balance: w.balanceText }, wallets: [w] };
}

export async function credit(c, P, req, row, { s, snap }) {
  const run = runOf(c);
  const amt = BigInt(req.amount);
  row.amount = amt.toString();
  await lockRound(c, snap.id, req.round);
  if (await outcomeRoundClosed(run, snap.id, req.round)) throw gw('ROUND_CLOSED', 'Tur kapanmış; kazanç yazılamaz.', 409);
  const p = await playerOf(run, s.id, req.pid, { left: true });
  row.userId = p.user_id;
  await lockUser(c, p.user_id);
  const st = await outcomeRound(run, P.id, snap.id, req.round);
  if (st.sessionId && st.sessionId !== s.id) throw gw('ROUND_MISMATCH', 'Bu tur başka bir oturuma bağlı.', 409);
  if (amt > 0n) {
    const bad = creditCheck({ limits: snap.outcome_limits, spent: st.spent, credited: st.credited, amount: amt });
    if (bad) throw gw(bad.code, bad.message, 422);
  }
  let w = null;
  if (amt > 0n) {
    w = await moveCoin(c, p.user_id, {
      allowInactive: true, provider: snap.slug, type: 'win', delta: Number(amt), txId: ledgerId(P.id, req.txId), roundId: s.id,
      meta: meta(snap, 'outcome_credit', req.round, req.pid, req.txId),
    });
    row.ledgerTxId = ledgerId(P.id, req.txId);
    await run(`UPDATE gc_session_players SET payout = payout + $3 WHERE session_id = $1 AND user_id = $2`, [s.id, p.user_id, amt.toString()]);
  }
  if (req.final) {
    await closeOutcomeRound(run, snap.id, s.id, req.round, 'round.settled', { model: 'outcome', spent: st.spent.toString(), won: (st.credited + amt).toString() });
  }
  const balance = w ? w.balanceText : String((await run(`SELECT coins FROM users WHERE id = $1`, [p.user_id])).rows[0]?.coins ?? '0');
  return { body: { ok: true, txId: req.txId, round: req.round, balance, closed: req.final === true }, wallets: w ? [w] : [] };
}

/** Kazanç yazılmamış turdaki iade edilmemiş harcamaları iade eder (tur kilitli, kullanıcı kilitli). */
async function refundDebits(c, P, snap, s, round, pid, st, userId, debits) {
  const wallets = [];
  let total = 0n;
  for (const d of debits) {
    if (st.refundedIds.has(d.txId)) continue;
    wallets.push(await moveCoin(c, userId, {
      allowInactive: true, provider: snap.slug, type: 'refund', delta: Number(d.amount), txId: refundLedgerId(P.id, d.txId), roundId: s.id,
      meta: meta(snap, 'outcome_refund', round, pid, d.txId),
    }));
    total += d.amount;
  }
  if (total > 0n) await c.query(`UPDATE gc_session_players SET refunded = refunded + $3 WHERE session_id = $1 AND user_id = $2`, [s.id, userId, total.toString()]);
  return { wallets, total };
}

export async function refund(c, P, req, row, { s, snap }) {
  const run = runOf(c);
  await lockRound(c, snap.id, req.round);
  if (await outcomeRoundClosed(run, snap.id, req.round)) throw gw('ROUND_CLOSED', 'Tur kapanmış.', 409);
  const st = await outcomeRound(run, P.id, snap.id, req.round);
  if (st.sessionId && st.sessionId !== s.id) throw gw('ROUND_MISMATCH', 'Bu tur başka bir oturuma bağlı.', 409);
  if (st.credited > 0n) throw gw('ROUND_HAS_WIN', 'Kazancı yazılmış tur iade edilemez.', 409);
  let wallets = [];
  let total = 0n;
  if (st.userId) {
    if (req.pid) {
      const p = await playerOf(run, s.id, req.pid, { left: true });
      if (p.user_id !== st.userId) throw gw('ROUND_MISMATCH', 'Oyuncu bu turun oyuncusu değil.', 409);
    }
    row.userId = st.userId;
    await lockUser(c, st.userId);
    ({ wallets, total } = await refundDebits(c, P, snap, s, req.round, req.pid ?? null, st, st.userId, st.debits));
  }
  row.amount = total.toString();
  // Harcaması hiç gelmemiş tur da kapanır: sıra dışı gelen bir harcama sonradan bu tura yazılamaz.
  await closeOutcomeRound(run, snap.id, s.id, req.round, 'round.cancelled', { model: 'outcome', reason: 'provider_refund', refunded: total.toString() });
  return { body: { ok: true, txId: req.txId, round: req.round, refunded: total.toString(), closed: true }, wallets };
}

export async function settle(c, P, req, row, { s, snap }) {
  const run = runOf(c);
  await lockRound(c, snap.id, req.round);
  const closed = await outcomeRoundClosed(run, snap.id, req.round);
  if (closed) return { body: { ok: true, txId: req.txId, round: req.round, already: closed.type }, wallets: [] };
  const st = await outcomeRound(run, P.id, snap.id, req.round);
  if (st.sessionId && st.sessionId !== s.id) throw gw('ROUND_MISMATCH', 'Bu tur başka bir oturuma bağlı.', 409);
  row.userId = st.userId;
  await closeOutcomeRound(run, snap.id, s.id, req.round, 'round.settled', { model: 'outcome', spent: st.spent.toString(), won: st.credited.toString() });
  return { body: { ok: true, txId: req.txId, round: req.round, closed: true }, wallets: [] };
}

/** Tek harcamanın geri alınması (ref: gc_wallet_tx satırı; başvurulan txId kilitli). */
export async function rollbackDebit(c, P, req, row, ref) {
  const run = runOf(c);
  const snapRow = (await run(`SELECT slug, max_minutes FROM gc_games WHERE id = $1`, [ref.game_id])).rows[0];
  const snap = { id: ref.game_id, slug: snapRow?.slug ?? 'game' };
  await lockRound(c, ref.game_id, ref.round_id);
  if (await outcomeRoundClosed(run, ref.game_id, ref.round_id)) throw gw('ROUND_CLOSED', 'Tur kapanmış; harcama geri alınamaz.', 409);
  const st = await outcomeRound(run, P.id, ref.game_id, ref.round_id);
  if (st.credited > 0n) throw gw('ROUND_HAS_WIN', 'Kazancı yazılmış turun harcaması geri alınamaz.', 409);
  if (st.refundedIds.has(ref.provider_tx_id)) return { body: { ok: true, txId: req.txId, refTxId: ref.provider_tx_id, already: true }, wallets: [] };
  await lockUser(c, ref.user_id);
  const amount = -BigInt(ref.amount);
  const pid = (await run(`SELECT pid FROM gc_session_players WHERE session_id = $1 AND user_id = $2`, [ref.session_id, ref.user_id])).rows[0]?.pid ?? null;
  const { wallets, total } = await refundDebits(c, P, snap, { id: ref.session_id }, ref.round_id, pid, st, ref.user_id, [{ txId: ref.provider_tx_id, amount }]);
  row.amount = total.toString();
  row.ledgerTxId = refundLedgerId(P.id, ref.provider_tx_id);
  return { body: { ok: true, txId: req.txId, refTxId: ref.provider_tx_id, refunded: total.toString(), balance: wallets[0]?.balanceText }, wallets };
}
