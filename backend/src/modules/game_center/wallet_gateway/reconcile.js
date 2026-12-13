// Ortak Coin geçidi — mutabakat, uyarılar ve denetimli telafi işlemi.
//
// İç mutabakat: gc_wallet_tx (sağlayıcı işlemi) ↔ activity_ledger (para kaynağı). Her uygulanmış ve defter kimliği olan işlem
// için defter satırı bulunmalı ve tutar eşit olmalı; sağlayıcı sonuçlu turun defter satırı da bir geçit işlemine (ya da owner
// telafisine) bağlı olmalı. Sağlayıcı raporu karşılaştırması: sağlayıcının işlem listesi ↔ uygulanmış geçit işlemleri.
// Bu dosya Coin YAZMAZ; tek istisna owner'ın denetimli telafi işlemidir (adjust), o da yalnız applyOn ile ve yalnız kayıtlı bir
// geçit işlemine bağlı, tutarı o işlemle sınırlı, tek seferlik (defter kimliği işleme bağlı) yapılır.
import { query, tx } from '../../../infrastructure/database/database.js';
import { notifyWallets } from '../coin_adapter.js';
import { recordEvent } from '../sessions.service.js';
import { gw, runOf, lockTx, lockRound, lockUser, moveCoin, refundLedgerId, cancelLedgerId, outcomeRound, outcomeCloseKey } from './common.js';

const WINDOW = (days) => Math.min(Math.max(Number(days) || 7, 1), 90);

/** İç mutabakat (salt okuma). */
export async function internalReconcile({ days = 7, providerId = null } = {}) {
  const d = WINDOW(days);
  const rows = (await query(
    `SELECT w.provider_id, w.provider_tx_id, w.op, w.model, w.amount::text AS amount, w.ledger_tx_id, l.amount::text AS ledger_amount, l.user_id AS ledger_user, w.user_id
       FROM gc_wallet_tx w
       LEFT JOIN activity_ledger l ON l.activity = 'game_center' AND l.tx_id = w.ledger_tx_id
      WHERE w.http_status = 200 AND w.ledger_tx_id IS NOT NULL AND w.created_at > NOW() - make_interval(days => $1)
        AND ($2::text IS NULL OR w.provider_id = $2)
      ORDER BY w.id`, [d, providerId],
  )).rows;
  const mismatches = [];
  for (const r of rows) {
    if (r.ledger_amount === null) mismatches.push({ providerId: r.provider_id, txId: r.provider_tx_id, op: r.op, kind: 'missing_ledger' });
    else if (BigInt(r.ledger_amount) !== BigInt(r.amount)) {
      mismatches.push({ providerId: r.provider_id, txId: r.provider_tx_id, op: r.op, kind: 'amount', gateway: r.amount, ledger: r.ledger_amount });
    } else if (r.user_id && r.ledger_user !== r.user_id) mismatches.push({ providerId: r.provider_id, txId: r.provider_tx_id, op: r.op, kind: 'user' });
  }
  // Sağlayıcı sonuçlu her defter satırı uygulanmış bir geçit işlemine bağlı olmalı ve tutarı onunla eşleşmeli:
  //   harcama/kazanç → aynı defter kimlikli işlem; iade → iade edilen harcama (tutar = −harcama); kazanç geri alma → kazanç.
  const orphans = (await query(
    `SELECT l.tx_id, l.amount::text, l.metadata->>'kind' AS kind, l.created_at FROM activity_ledger l
      WHERE l.activity = 'game_center' AND l.metadata->>'kind' IN ('outcome_debit', 'outcome_credit', 'outcome_refund', 'outcome_adjust_cancel')
        AND l.created_at > NOW() - make_interval(days => $1)
        AND NOT (
          (l.metadata->>'kind' IN ('outcome_debit', 'outcome_credit') AND EXISTS (
             SELECT 1 FROM gc_wallet_tx w WHERE w.ledger_tx_id = l.tx_id AND w.http_status = 200 AND w.amount = l.amount))
          OR (l.metadata->>'kind' = 'outcome_refund' AND l.tx_id LIKE '%:refund' AND EXISTS (
             SELECT 1 FROM gc_wallet_tx w WHERE w.ledger_tx_id = left(l.tx_id, -7) AND w.op = 'debit' AND w.http_status = 200 AND w.amount = -l.amount))
          OR (l.metadata->>'kind' = 'outcome_adjust_cancel' AND l.tx_id LIKE '%:cancel' AND EXISTS (
             SELECT 1 FROM gc_wallet_tx w WHERE w.ledger_tx_id = left(l.tx_id, -7) AND w.op = 'credit' AND w.http_status = 200 AND w.amount = -l.amount)))
      ORDER BY l.id LIMIT 200`, [d],
  )).rows;
  const totals = (await query(
    `SELECT provider_id, model, op, COUNT(*)::int AS n, COALESCE(SUM(amount), 0)::text AS sum
       FROM gc_wallet_tx WHERE http_status = 200 AND created_at > NOW() - make_interval(days => $1) AND ($2::text IS NULL OR provider_id = $2)
      GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`, [d, providerId],
  )).rows;
  return { ok: mismatches.length === 0 && orphans.length === 0, days: d, checked: rows.length, mismatches: mismatches.slice(0, 200), orphans, totals };
}

/**
 * Sağlayıcı raporu karşılaştırması (salt okuma + özet olayı). items: [{ txId, op, amount }] (sağlayıcının uygulandı dediği
 * işlemler; tutar pozitif). from/to: ISO zaman. Dönen: TR Live'da eksik, sağlayıcıda eksik, tutar/işlem farkı.
 */
export async function providerReconcile({ providerId, from, to, items }, adminId) {
  if (!Array.isArray(items) || items.length > 5000) throw gw('BAD_REQUEST', 'Rapor en çok 5000 işlem içerebilir.', 400);
  const f = new Date(from);
  const t = new Date(to);
  if (Number.isNaN(f.getTime()) || Number.isNaN(t.getTime()) || f >= t || t - f > 31 * 864e5) throw gw('BAD_REQUEST', 'Tarih aralığı geçersiz (en çok 31 gün).', 400);
  const theirs = new Map();
  for (const x of items) {
    const id = String(x?.txId ?? '');
    if (!/^[A-Za-z0-9_.:-]{1,100}$/.test(id)) throw gw('BAD_REQUEST', 'Raporda geçersiz işlem kimliği var.', 400);
    const amt = String(x?.amount ?? '0');
    if (!/^\d{1,13}$/.test(amt)) throw gw('BAD_REQUEST', 'Raporda geçersiz tutar var.', 400);
    theirs.set(id, { op: String(x?.op ?? ''), amount: BigInt(amt) });
  }
  const ours = new Map((await query(
    `SELECT provider_tx_id, op, http_status, amount::text FROM gc_wallet_tx
      WHERE provider_id = $1 AND created_at >= $2 AND created_at < $3`, [providerId, f.toISOString(), t.toISOString()],
  )).rows.map((r) => [r.provider_tx_id, r]));
  const missingAtTrlive = [];
  const rejectedAtTrlive = [];
  const mismatched = [];
  for (const [id, x] of theirs) {
    const o = ours.get(id);
    if (!o) { missingAtTrlive.push(id); continue; }
    if (o.http_status !== 200) { rejectedAtTrlive.push({ txId: id, httpStatus: o.http_status }); continue; }
    const a = BigInt(o.amount);
    const abs = a < 0n ? -a : a;
    if ((x.op && x.op !== o.op) || abs !== x.amount) mismatched.push({ txId: id, provider: { op: x.op, amount: x.amount.toString() }, trlive: { op: o.op, amount: abs.toString() } });
  }
  const missingAtProvider = [...ours.values()].filter((o) => o.http_status === 200 && Number(o.amount) !== 0 && !theirs.has(o.provider_tx_id)).map((o) => o.provider_tx_id);
  const out = {
    ok: !missingAtTrlive.length && !rejectedAtTrlive.length && !mismatched.length && !missingAtProvider.length,
    providerId, from: f.toISOString(), to: t.toISOString(), providerCount: theirs.size, trliveCount: ours.size,
    missingAtTrlive: missingAtTrlive.slice(0, 500), rejectedAtTrlive: rejectedAtTrlive.slice(0, 500),
    missingAtProvider: missingAtProvider.slice(0, 500), mismatched: mismatched.slice(0, 500),
  };
  await recordEvent(query, {
    source: 'server', type: 'wallet.reconcile', userId: adminId,
    payload: { providerId, from: out.from, to: out.to, ok: out.ok, providerCount: out.providerCount, trliveCount: out.trliveCount,
      missingAtTrlive: missingAtTrlive.length, rejectedAtTrlive: rejectedAtTrlive.length, missingAtProvider: missingAtProvider.length, mismatched: mismatched.length },
  }).catch(() => {});
  return out;
}

/** Panel uyarıları (salt okuma): çakışan tekrarlar, zamanlayıcı hataları, açık kalmış sağlayıcı turları, sınır retleri. */
export async function alerts({ days = 7, staleMinutes = 30 } = {}) {
  const d = WINDOW(days);
  const events = (await query(
    `SELECT e.id::text, e.type, e.source, e.game_id, e.session_id, e.payload, e.created_at FROM gc_events e
      WHERE e.created_at > NOW() - make_interval(days => $1)
        AND ((e.source = 'security' AND e.type IN ('wallet.tx_conflict', 'provider.tx_conflict', 'activity.tx_conflict', 'wallet.bad_signature', 'wallet.stale'))
          OR (e.source = 'server' AND e.type IN ('sweep.error', 'owner.wallet_adjust', 'wallet.reconcile')))
      ORDER BY e.id DESC LIMIT 200`, [d],
  )).rows;
  const staleRounds = (await query(
    `SELECT x.* FROM (
       SELECT w.provider_id, w.game_id, w.round_id, MIN(w.created_at) AS first_at, MAX(w.session_id::text) AS session_id,
              (-SUM(w.amount) FILTER (WHERE w.op IN ('debit', 'rollback', 'refund')))::text AS spent,
              COALESCE(SUM(w.amount) FILTER (WHERE w.op = 'credit'), 0)::text AS credited
         FROM gc_wallet_tx w
        WHERE w.model = 'outcome' AND w.http_status = 200 AND w.round_id IS NOT NULL AND w.created_at > NOW() - make_interval(days => $1)
        GROUP BY 1, 2, 3) x
      WHERE x.first_at < NOW() - make_interval(mins => $2)
        AND NOT EXISTS (SELECT 1 FROM gc_events e WHERE e.game_id = x.game_id AND e.source = 'provider' AND e.event_key = 'oround:' || x.round_id)
      ORDER BY x.first_at LIMIT 200`, [d, Math.min(Math.max(Number(staleMinutes) || 30, 5), 1440)],
  )).rows;
  const rejections = (await query(
    `SELECT provider_id, response->>'error' AS code, COUNT(*)::int AS n FROM gc_wallet_tx
      WHERE http_status <> 200 AND created_at > NOW() - make_interval(days => $1) GROUP BY 1, 2 ORDER BY n DESC LIMIT 50`, [d],
  )).rows;
  return { days: d, events, staleRounds, rejections };
}

/** Sağlayıcı bazında işlem özeti (panel). */
export async function summary({ days = 7 } = {}) {
  const d = WINDOW(days);
  return (await query(
    `SELECT provider_id, model, op, (http_status = 200) AS applied, COUNT(*)::int AS n, COALESCE(SUM(amount), 0)::text AS sum, MAX(created_at) AS last_at
       FROM gc_wallet_tx WHERE created_at > NOW() - make_interval(days => $1) GROUP BY 1, 2, 3, 4 ORDER BY 1, 2, 3, 4`, [d],
  )).rows;
}

/** İşlem listesi (panel; süzgeçli). */
export async function listTx({ providerId = null, op = null, applied = null, userId = null, sessionId = null, round = null, txId = null, limit = 200 } = {}) {
  return (await query(
    `SELECT w.id::text, w.provider_id, w.provider_tx_id, w.op, w.model, w.game_id, g.title, w.session_id, w.user_id, u.display_name, u.public_id,
            w.round_id, w.ref_tx_id, w.amount::text, w.http_status, w.response->>'error' AS error, w.ledger_tx_id, w.key_slot, w.created_at
       FROM gc_wallet_tx w LEFT JOIN gc_games g ON g.id = w.game_id LEFT JOIN users u ON u.id = w.user_id
      WHERE ($1::text IS NULL OR w.provider_id = $1) AND ($2::text IS NULL OR w.op = $2)
        AND ($3::boolean IS NULL OR (w.http_status = 200) = $3) AND ($4::uuid IS NULL OR w.user_id = $4)
        AND ($5::uuid IS NULL OR w.session_id = $5) AND ($6::text IS NULL OR w.round_id = $6) AND ($7::text IS NULL OR w.provider_tx_id = $7)
      ORDER BY w.id DESC LIMIT $8`, [providerId, op, applied, userId, sessionId, round, txId, Math.min(Math.max(Number(limit) || 200, 1), 500)],
  )).rows;
}

/**
 * Owner'ın denetimli telafi işlemi. Yalnız kayıtlı ve uygulanmış bir sağlayıcı sonuçlu geçit işlemine bağlıdır:
 *   refund — uygulanmış bir harcamanın (debit) iadesi (sağlayıcı geri alamadıysa). Defter kimliği geri almayla AYNIDIR:
 *            aynı harcama iki kez iade edilemez (sağlayıcı sonradan geri alsa da Coin ikinci kez yazılmaz).
 *   cancel — uygulanmış bir kazancın (credit) geri alınması (sağlayıcı raporuyla hatalı olduğu doğrulanan kazanç).
 * Tutar o işlemin tutarını aşamaz; tur kapatılır (sonradan o tura kazanç/harcama yazılmaz); gerekçe zorunludur; owner + iki
 * adımlı doğrulama ister (route); olay kaydı ve mali denetim kaydı yazılır. Havuzlu tur bu yolla düzeltilmez.
 */
export async function adjust({ providerId, txId, action, reason }, ownerId) {
  const why = String(reason ?? '').trim();
  if (why.length < 5 || why.length > 300) throw gw('BAD_REQUEST', 'Gerekçe 5–300 karakter olmalı.', 400);
  if (!['refund', 'cancel'].includes(action)) throw gw('BAD_REQUEST', 'İşlem refund ya da cancel olmalı.', 400);
  let wallets = [];
  const out = await tx(async (c) => {
    const run = runOf(c);
    await lockTx(c, providerId, txId);
    const ref = (await run(`SELECT * FROM gc_wallet_tx WHERE provider_id = $1 AND provider_tx_id = $2`, [providerId, txId])).rows[0];
    if (!ref) throw gw('NOT_FOUND', 'İşlem bulunamadı.', 404);
    if (ref.model !== 'outcome') throw gw('NOT_ALLOWED', 'Yalnız sağlayıcı sonuçlu tur işlemi bu yolla düzeltilir.', 409);
    if (ref.http_status !== 200) throw gw('NOT_APPLIED', 'Bu işlem uygulanmamış; düzeltilecek Coin hareketi yok.', 409);
    if (action === 'refund' && ref.op !== 'debit') throw gw('NOT_ALLOWED', 'İade yalnız harcamaya (debit) yapılır.', 409);
    if (action === 'cancel' && ref.op !== 'credit') throw gw('NOT_ALLOWED', 'Geri alma yalnız kazanca (credit) yapılır.', 409);
    const amount = action === 'refund' ? -BigInt(ref.amount) : BigInt(ref.amount);
    if (amount <= 0n) throw gw('NOT_ALLOWED', 'Bu işlemde Coin hareketi yok.', 409);
    await lockRound(c, ref.game_id, ref.round_id);
    if (action === 'refund') {
      const st = await outcomeRound(run, providerId, ref.game_id, ref.round_id);
      if (st.refundedIds.has(ref.provider_tx_id)) throw gw('ALREADY', 'Bu harcama zaten iade edilmiş.', 409);
    }
    await lockUser(c, ref.user_id);
    const slug = (await run(`SELECT slug FROM gc_games WHERE id = $1`, [ref.game_id])).rows[0]?.slug ?? 'game';
    const ledgerTxId = action === 'refund' ? refundLedgerId(providerId, ref.provider_tx_id) : cancelLedgerId(providerId, ref.provider_tx_id);
    const w = await moveCoin(c, ref.user_id, {
      allowInactive: action === 'refund', provider: slug, type: action === 'refund' ? 'refund' : 'cancel',
      delta: action === 'refund' ? Number(amount) : -Number(amount), txId: ledgerTxId, roundId: ref.session_id,
      meta: { game: slug, kind: action === 'refund' ? 'outcome_refund' : 'outcome_adjust_cancel', round: `${ref.game_id}:${ref.round_id}`, providerTx: ref.provider_tx_id, adjustedBy: ownerId, reason: why.slice(0, 120) },
    });
    if (w.dup) throw gw('ALREADY', 'Bu düzeltme daha önce yapılmış.', 409);
    wallets = [w];
    const col = action === 'refund' ? 'refunded = refunded +' : 'payout = payout -';
    await run(`UPDATE gc_session_players SET ${col} $3 WHERE session_id = $1 AND user_id = $2`, [ref.session_id, ref.user_id, amount.toString()]);
    // Tur kapanır (açıksa): düzeltilen tura sağlayıcı sonradan harcama/kazanç yazamaz.
    await recordEvent(run, { gameId: ref.game_id, sessionId: ref.session_id, source: 'provider', type: 'round.adjusted', key: outcomeCloseKey(ref.round_id), payload: { by: 'owner', txId } });
    await recordEvent(run, {
      gameId: ref.game_id, sessionId: ref.session_id, userId: ownerId, source: 'server', type: 'owner.wallet_adjust',
      payload: { providerId, txId, action, amount: amount.toString(), ledgerTxId, reason: why },
    });
    return { ok: true, providerId, txId, action, amount: amount.toString(), balance: w.balanceText };
  });
  notifyWallets(wallets);
  return out;
}
