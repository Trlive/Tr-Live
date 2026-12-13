// Ortak Coin geçidi — ortak yardımcılar (oturum/oyuncu çözümü, kilitler, tur kaydı, hata biçimi).
import { fail } from '../../../shared/errors/http.js';
import { applyOn } from '../../games/activity_coins.service.js';
import { GC_ACTIVITY } from '../coin_adapter.js';
import { isDirect, sessionSnapshot, recordEvent } from '../sessions.service.js';

export const runOf = (c) => (t, p) => c.query(t, p);

/** Geçit hatası: HTTP durumu + sağlayıcıya dönen kod. 4xx kalıcı rettir (aynı txId aynı yanıtı alır). */
export const gw = (code, message, status) => Object.assign(fail(message, status), { appCode: code });

/** İşlem kimliği kilidi (aynı txId'nin eşzamanlı iki isteği sıraya girer). Kilit sırası: kendi txId → başvurulan txId → tur → kullanıcı. */
export const lockTx = (c, providerId, txId) => c.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`gw|${providerId}|${txId}`]);
/** Tur kilidi (direct.service.js ile aynı anahtar: bir turda aynı anda tek işlem). */
export const lockRound = (c, gameId, round) => c.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`gc_round|${gameId}:${round}`]);
/** Kullanıcı satırı (Coin yazımından önce; aynı oyuncunun eşzamanlı harcamaları burada sıraya girer). */
export const lockUser = (c, userId) => c.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [userId]);

/** Oturum bu sağlayıcının masasız oyununa mı ait; oturum + yayınlanmış anlık görüntü. */
export async function sessionFor(run, providerId, sessionId) {
  const s = (await run(`SELECT * FROM gc_sessions WHERE id = $1`, [sessionId])).rows[0];
  if (!s) throw gw('SESSION_NOT_FOUND', 'Oturum bulunamadı.', 404);
  const snap = await sessionSnapshot(s, run);
  if (!snap || snap.provider_id !== providerId) throw gw('FORBIDDEN', 'Oturum bu sağlayıcıya ait değil.', 403);
  if (!isDirect(s)) throw gw('FORBIDDEN', 'Bu oturum masasız oyun oturumu değil.', 403);
  return { s, snap };
}

/** Oturumdaki oyuncu (takma kimlikle). left: oturumdan çıkmış oyuncu da kabul edilsin mi (açık turun kazancı/iadesi). */
export async function playerOf(run, sessionId, pid, { left = false } = {}) {
  const p = (await run(
    `SELECT user_id, pid FROM gc_session_players WHERE session_id = $1 AND pid = $2 ${left ? '' : 'AND left_at IS NULL'}`, [sessionId, String(pid)],
  )).rows[0];
  if (!p) throw gw('PLAYER_NOT_FOUND', 'Oyuncu bu oturumda değil.', 404);
  return p;
}

const ERR = {
  INSUFFICIENT_FUNDS: ['Coin bakiyen yetersiz.', 402],
  NO_USER: ['Hesap etkin değil.', 403],
  TXID_CONFLICT: ['İşlem kimliği çakıştı.', 409],
  BAD_AMOUNT: ['Tutar geçersiz.', 400],
  BAD_TYPE: ['İşlem türü geçersiz.', 400],
};

/** Tek Coin yazma yolu: activity_coins.applyOn (users.coins + activity_ledger + financial_audit_logs). */
export async function moveCoin(c, userId, opts) {
  const out = await applyOn(c, userId, { activity: GC_ACTIVITY, ...opts });
  if (!out.ok) {
    const [msg, status] = ERR[out.error] ?? ['Coin işlemi yapılamadı.', 500];
    throw gw(out.error === 'NO_USER' ? 'ACCOUNT_INACTIVE' : out.error, msg, status);
  }
  return out;
}

/** Sağlayıcı sonuçlu turun defter kimlikleri (activity_ledger.tx_id). İade kimliği harcamaya bağlıdır: iki kez iade edilemez. */
export const ledgerId = (providerId, txId) => `gw:${providerId}:${txId}`;
export const refundLedgerId = (providerId, debitTxId) => `gw:${providerId}:${debitTxId}:refund`;
export const cancelLedgerId = (providerId, creditTxId) => `gw:${providerId}:${creditTxId}:cancel`;

/** Sağlayıcı sonuçlu tur kapanış anahtarı (havuzlu masasız turun "round:" anahtarından ayrı). */
export const outcomeCloseKey = (round) => `oround:${round}`;

export async function outcomeRoundClosed(run, gameId, round) {
  return (await run(`SELECT type, payload FROM gc_events WHERE game_id = $1 AND source = 'provider' AND event_key = $2`, [gameId, outcomeCloseKey(round)])).rows[0] ?? null;
}

export async function closeOutcomeRound(run, gameId, sessionId, round, type, payload) {
  const ok = await recordEvent(run, { gameId, sessionId, source: 'provider', type, key: outcomeCloseKey(round), payload });
  if (!ok) throw gw('ROUND_CLOSED', 'Tur kapanmış.', 409);
}

/**
 * Sağlayıcı sonuçlu turun durumu (gc_wallet_tx uygulanan işlemleri + defterdeki iadeler).
 * Dönen: { sessionId, userId, debits:[{txId, amount}], spent, credited, refundedIds:Set }
 */
export async function outcomeRound(run, providerId, gameId, round) {
  const rows = (await run(
    `SELECT op, provider_tx_id, amount, session_id, user_id FROM gc_wallet_tx
      WHERE provider_id = $1 AND game_id = $2 AND round_id = $3 AND model = 'outcome' AND http_status = 200 ORDER BY id`, [providerId, gameId, round],
  )).rows;
  const debits = rows.filter((r) => r.op === 'debit').map((r) => ({ txId: r.provider_tx_id, amount: -BigInt(r.amount) }));
  const refundIds = debits.map((d) => refundLedgerId(providerId, d.txId));
  const refunded = refundIds.length ? (await run(
    `SELECT tx_id FROM activity_ledger WHERE activity = 'game_center' AND tx_id = ANY($1::text[])`, [refundIds],
  )).rows.map((r) => r.tx_id) : [];
  const refundedIds = new Set(debits.filter((d) => refunded.includes(refundLedgerId(providerId, d.txId))).map((d) => d.txId));
  const gross = debits.reduce((a, d) => a + d.amount, 0n);
  const back = debits.filter((d) => refundedIds.has(d.txId)).reduce((a, d) => a + d.amount, 0n);
  const credited = rows.filter((r) => r.op === 'credit').reduce((a, r) => a + BigInt(r.amount), 0n);
  const first = rows.find((r) => r.op === 'debit');
  return { sessionId: first?.session_id ?? null, userId: first?.user_id ?? null, debits, spent: gross - back, credited, refundedIds };
}
