// Ortak Coin geçidi (Unified Game Wallet Gateway, Seamless model) — finans çekirdeği.
//
// Yeni cüzdan, yeni Coin ya da paralel bakiye defteri YOKTUR. Coin yalnız activity_coins.applyOn ile hareket eder
// (users.coins + activity_ledger + financial_audit_logs; aynı transaction). Bu çekirdek sağlayıcı protokolünden bağımsızdır:
// adaptör (adapters/*) isteği kanonik biçime çevirir, çekirdek iş kuralını uygular.
//
// Tekrar ve çakışma koruması (her yazma işleminde, tek transaction):
//   1. İşlem kimliği kilidi (sağlayıcı + txId).
//   2. gc_wallet_tx'te aynı kimlik varsa: içerik aynıysa İLK yanıt aynen döner (duplicate: true), Coin yeniden işlenmez;
//      içerik farklıysa 409 TX_CONFLICT + güvenlik olayı (sessizce "tekrar" sayılmaz).
//   3. İş kuralı bir SAVEPOINT içinde çalışır. Kalıcı ret (4xx) olursa yarım kalan her şey savepoint'e geri alınır ve ret
//      kaydedilir: aynı kimlik sonra yeniden gelirse aynı ret döner (sonradan "geçerli" olamaz). Geçici hata (veritabanı,
//      5xx) kaydedilmez; transaction bütünüyle geri alınır, sağlayıcı aynı kimlikle yeniden dener.
//   4. Uygulanan işlem + Coin hareketi + gc_wallet_tx kaydı aynı COMMIT'tedir: yarım işlem kalmaz.
//
// Ekonomi modeline göre yönlendirme (oturumun yayınlanmış sürümünden):
//   pool / fee → direct.service.providerOpOn (havuzu ve dağıtımı TR Live hesaplar; sağlayıcı tutar bildiremez)
//   outcome    → outcome.js (sağlayıcı sonuçlu tur; yayınlanmış sınırlarla)
import crypto from 'node:crypto';
import { query, tx } from '../../../infrastructure/database/database.js';
import { notifyWallets } from '../coin_adapter.js';
import { recordEvent, broadcastSession } from '../sessions.service.js';
import { providerOpOn } from '../direct.service.js';
import { gw, runOf, lockTx, sessionFor, playerOf, outcomeRoundClosed } from './common.js';
import * as outcome from './outcome.js';

export const WRITE_OPS = Object.freeze(['debit', 'credit', 'rollback', 'refund', 'settle']);
const BUSINESS = new Set([400, 402, 403, 404, 409, 422]);

/** Kanonik isteğin özeti (aynı txId'nin aynı içerikle gelip gelmediği bununla anlaşılır). */
export function requestHash(req) {
  const keys = ['op', 'txId', 'sessionId', 'pid', 'round', 'amount', 'refTxId', 'final', 'ranking'];
  const canon = keys.map((k) => [k, req[k] === undefined ? null : req[k]]);
  return crypto.createHash('sha256').update(JSON.stringify(canon)).digest('hex');
}

// ------------------------------------------------------------------ okuma işlemleri (kaydedilmez)

export async function balance(P, req) {
  const { s } = await sessionFor(query, P.id, req.sessionId);
  const p = await playerOf(query, s.id, req.pid, { left: true });
  const u = (await query(`SELECT coins, account_status FROM users WHERE id = $1`, [p.user_id])).rows[0];
  if (!u) throw gw('PLAYER_NOT_FOUND', 'Oyuncu bulunamadı.', 404);
  return { ok: true, balance: String(u.coins), currency: 'COIN', active: u.account_status === 'active', economy: s.economy };
}

export async function status(P, req) {
  const r = (await query(
    `SELECT op, model, http_status, response, round_id, ref_tx_id, amount::text, created_at FROM gc_wallet_tx WHERE provider_id = $1 AND provider_tx_id = $2`,
    [P.id, req.txId],
  )).rows[0];
  if (!r) return { ok: true, txId: req.txId, found: false };
  return {
    ok: true, txId: req.txId, found: true, op: r.op, model: r.model, applied: r.http_status === 200, httpStatus: r.http_status,
    round: r.round_id, refTxId: r.ref_tx_id, amount: r.amount, response: r.response, at: r.created_at,
  };
}

// ------------------------------------------------------------------ havuzlu / ücretli masasız oyun (model A)

async function poolOp(c, P, req, row, { s }) {
  const run = runOf(c);
  const eventId = `gw:${req.txId}`;
  const base = { eventId, sessionId: s.id, round: req.round };
  let args;
  if (req.op === 'debit') args = { ...base, op: 'entry', pid: req.pid, amount: req.amount };
  else if (req.op === 'refund') args = { ...base, op: 'refund', pid: req.pid ?? null };
  else if (req.op === 'settle') {
    if (!req.ranking) throw gw('BAD_REQUEST', 'Havuzlu turun sonucu için sıralama (ranking) gerekir.', 400);
    args = { ...base, op: 'settle', ranking: req.ranking };
  } else if (req.op === 'credit') {
    throw gw('POOL_CREDIT_FORBIDDEN', 'Havuzlu oyunda kazancı TR Live hesaplar; sağlayıcı tutar bildiremez (settle + sıralama gönderin).', 403);
  } else throw gw('BAD_REQUEST', 'İşlem türü geçersiz.', 400);
  if (args.pid) {
    const p = await playerOf(run, s.id, args.pid, { left: req.op !== 'debit' });
    row.userId = p.user_id;
  }
  const { out, wallets } = await providerOpOn(c, P.id, args);
  if (req.op === 'debit') { row.amount = (-BigInt(req.amount)).toString(); row.ledgerTxId = `${s.id}:r:${req.round}:entry`; }
  if (req.op === 'refund' && args.pid && out?.refunded) {
    const back = wallets[0] ? (await run(`SELECT amount FROM activity_ledger WHERE activity = 'game_center' AND tx_id = $1`, [`${s.id}:r:${req.round}:refund`])).rows[0] : null;
    row.amount = back ? String(back.amount) : '0';
    row.ledgerTxId = `${s.id}:r:${req.round}:refund`;
  }
  const bal = wallets.length === 1 && row.userId ? { balance: wallets[0].balanceText } : {};
  return { body: { ...out, ok: true, txId: req.txId, ...bal }, wallets, broadcast: wallets.length ? s.id : null };
}

// ------------------------------------------------------------------ geri alma (tek harcama)

async function rollback(c, P, req, row) {
  const run = runOf(c);
  row.refTxId = req.refTxId;
  if (req.refTxId === req.txId) throw gw('BAD_REQUEST', 'İşlem kendini geri alamaz.', 400);
  await lockTx(c, P.id, req.refTxId);
  const ref = (await run(`SELECT * FROM gc_wallet_tx WHERE provider_id = $1 AND provider_tx_id = $2`, [P.id, req.refTxId])).rows[0];
  if (!ref) {
    // Mezar taşı: geri alma, harcamadan ÖNCE geldi (ağ sırası). Aynı kimlikli harcama sonradan gelirse uygulanmaz.
    row.model = null; row.amount = '0';
    if (req.sessionId) row.sessionId = req.sessionId;
    if (req.round) row.roundId = req.round;
    return { body: { ok: true, txId: req.txId, refTxId: req.refTxId, tombstone: true }, wallets: [] };
  }
  Object.assign(row, { model: ref.model, gameId: ref.game_id, sessionId: ref.session_id, userId: ref.user_id, roundId: ref.round_id });
  if ((req.sessionId && req.sessionId !== ref.session_id) || (req.round && req.round !== ref.round_id)) {
    throw gw('REF_MISMATCH', 'Geri alınacak işlemin oturumu ya da turu uyuşmuyor.', 409);
  }
  if (ref.http_status !== 200) return { body: { ok: true, txId: req.txId, refTxId: req.refTxId, noop: true, reason: 'ref_not_applied' }, wallets: [] };
  if (ref.op !== 'debit') throw gw('NOT_REVERSIBLE', 'Yalnız harcama (debit) geri alınabilir.', 409);
  if (ref.model === 'outcome') return outcome.rollbackDebit(c, P, req, row, ref);
  // Havuzlu tur girişi: o oyuncunun girişi iade edilir (tur kapanmışsa reddedilir).
  const pid = (await run(`SELECT pid FROM gc_session_players WHERE session_id = $1 AND user_id = $2`, [ref.session_id, ref.user_id])).rows[0]?.pid;
  if (!pid) throw gw('PLAYER_NOT_FOUND', 'Oyuncu bulunamadı.', 404);
  const { out, wallets } = await providerOpOn(c, P.id, { op: 'refund', eventId: `gw:${req.txId}`, sessionId: ref.session_id, pid, round: ref.round_id });
  row.amount = (-BigInt(ref.amount)).toString();
  row.ledgerTxId = `${ref.session_id}:r:${ref.round_id}:refund`;
  return { body: { ...out, ok: true, txId: req.txId, refTxId: req.refTxId, balance: wallets[0]?.balanceText }, wallets, broadcast: ref.session_id };
}

// ------------------------------------------------------------------ yazma işlemleri

async function dispatch(c, P, req, row) {
  if (req.op === 'rollback') return rollback(c, P, req, row);
  const ctx = await sessionFor(runOf(c), P.id, req.sessionId);
  const model = ['pool', 'fee', 'outcome'].includes(ctx.s.economy) ? ctx.s.economy : null; // ücretsiz oyunun Coin modeli yok
  Object.assign(row, { gameId: ctx.snap.id, sessionId: ctx.s.id, roundId: req.round ?? null, model });
  if (ctx.s.economy === 'outcome') {
    if (!P.wallet_enabled && req.op === 'debit') throw gw('WALLET_DISABLED', 'Bu sağlayıcının Coin bağlantısı kapalı; yeni harcama alınmıyor.', 403);
    return outcome[req.op](c, P, req, row, ctx);
  }
  if (ctx.s.economy === 'pool' || ctx.s.economy === 'fee') {
    if (!P.wallet_enabled && req.op === 'debit') throw gw('WALLET_DISABLED', 'Bu sağlayıcının Coin bağlantısı kapalı; yeni giriş alınmıyor.', 403);
    return poolOp(c, P, req, row, ctx);
  }
  throw gw('NO_COIN', 'Bu oyunda Coin hareketi yok.', 403);
}

/**
 * Yazma işlemi: tekrar/çakışma koruması + iş kuralı + kayıt (tek transaction). Dönen: { status, body }.
 * keySlot: isteğin hangi anahtarla imzalandığı ('current' | 'next').
 */
export async function execute(P, req, { keySlot = 'current' } = {}) {
  const hash = requestHash(req);
  let wallets = [];
  let broadcast = null;
  let conflict = null;
  const res = await tx(async (c) => {
    await lockTx(c, P.id, req.txId);
    const prev = (await c.query(
      `SELECT op, request_hash, http_status, response, game_id, session_id FROM gc_wallet_tx WHERE provider_id = $1 AND provider_tx_id = $2`, [P.id, req.txId],
    )).rows[0];
    if (prev) {
      if (prev.request_hash !== hash) {
        conflict = { op: req.op, prevOp: prev.op, gameId: prev.game_id, sessionId: prev.session_id };
        return { status: 409, body: { ok: false, error: 'TX_CONFLICT', message: 'Bu işlem kimliği daha önce farklı içerikle kullanıldı.' } };
      }
      return { status: prev.http_status, body: { ...prev.response, duplicate: true } };
    }
    const row = { model: null, gameId: null, sessionId: req.sessionId ?? null, userId: null, roundId: req.round ?? null, refTxId: null, amount: '0', ledgerTxId: null };
    let status = 200;
    let body;
    await c.query('SAVEPOINT gw_op');
    try {
      const out = await dispatch(c, P, req, row);
      body = out.body;
      wallets = out.wallets ?? [];
      broadcast = out.broadcast ?? null;
    } catch (e) {
      if (!BUSINESS.has(e?.status)) throw e;
      await c.query('ROLLBACK TO SAVEPOINT gw_op');
      wallets = [];
      broadcast = null;
      status = e.status;
      body = { ok: false, error: e.appCode ?? 'REJECTED', message: String(e.message ?? '').slice(0, 300) };
      row.amount = '0';
      row.ledgerTxId = null;
      if (e.gcConflict) conflict = { op: req.op, gameId: e.gcConflict.gameId, sessionId: e.gcConflict.sessionId, layer: 'round_event' };
    }
    await c.query('RELEASE SAVEPOINT gw_op');
    await c.query(
      `INSERT INTO gc_wallet_tx(provider_id, provider_tx_id, op, model, game_id, session_id, user_id, round_id, ref_tx_id, amount,
                                request_hash, http_status, response, ledger_tx_id, key_slot)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [P.id, req.txId, req.op, row.model, row.gameId, row.sessionId, row.userId, row.roundId, row.refTxId ?? req.refTxId ?? null, row.amount,
        hash, status, JSON.stringify(body), row.ledgerTxId, keySlot],
    );
    return { status, body };
  });
  if (conflict) {
    await recordEvent(query, {
      gameId: conflict.gameId ?? null, sessionId: conflict.sessionId ?? null, source: 'security', type: 'wallet.tx_conflict',
      payload: { providerId: P.id, txId: req.txId, op: req.op, prevOp: conflict.prevOp ?? null, layer: conflict.layer ?? 'gateway' },
    }).catch(() => {});
  }
  notifyWallets(wallets.filter(Boolean));
  if (broadcast) await broadcastSession(broadcast).catch(() => {});
  return res;
}

/** Açık turu var mı (panel uyarısı için yardımcı; Coin hareketi yapmaz). */
export async function outcomeRoundOpen(gameId, round) {
  return !(await outcomeRoundClosed(query, gameId, round));
}
