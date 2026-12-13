// Ortak Coin geçidi uçları.
//
//   POST /api/game-center/wallet/:providerId/v2/:op     sağlayıcı sunucusu → TR Live (imzalı; adapters/native.js)
//   /api/admin/game-center/wallet/*                     yönetim (admin + iki adımlı doğrulama); Coin'e dokunan her işlem owner
//
// Geçit sağlayıcı başına owner tarafından açılır (gc_providers.wallet_enabled; varsayılan KAPALI). Kapalıyken yeni harcama
// (debit) ve bakiye sorgusu reddedilir; açık turların kazancı, iadesi, geri alması, kapanışı ve durum sorgusu sürer
// (Coin yarıda kalmasın diye). Sağlayıcının kendisi kapalıysa (enabled = false) hiçbir istek kabul edilmez.
import { Router } from 'express';
import { query } from '../../../infrastructure/database/database.js';
import { requireOwner } from '../../../middleware/authentication/privilege.js';
import { ipLimit } from '../../../middleware/security/firewall.js';
import { fail, uuid, text, oneOf } from '../../../shared/errors/http.js';
import { recordEvent } from '../sessions.service.js';
import { adapterFor, ADAPTER_IDS } from './adapters/index.js';
import { OPS as NATIVE_OPS, PROTOCOL } from './adapters/native.js';
import { gw } from './common.js';
import { makeSemaphore, DEFAULT_MAX_IN_FLIGHT, OUTCOME_LIMIT_KEYS, PROVIDER_LIMIT_KEYS } from './limits.js';
import * as core from './core.js';
import * as recon from './reconcile.js';

export const walletRouter = Router();
const semaphore = makeSemaphore();
const OPEN_WHEN_DISABLED = new Set(['credit', 'rollback', 'refund', 'settle', 'status']);

const security = (providerId, type, payload = {}) =>
  recordEvent(query, { source: 'security', type, payload: { providerId, ...payload } }).catch(() => {});

walletRouter.post('/:providerId/v2/:op', ipLimit('gc_wallet', 6000, 60e3), async (req, res) => {
  const providerId = String(req.params.providerId ?? '');
  const op = String(req.params.op ?? '');
  const send = ({ status, body }) => res.status(status).json(body);
  if (!/^[a-z0-9_-]{2,40}$/.test(providerId)) return send({ status: 404, body: { ok: false, error: 'PROVIDER_NOT_FOUND' } });
  const P = (await query(`SELECT * FROM gc_providers WHERE id = $1 AND enabled AND kind = 'external'`, [providerId])).rows[0];
  const adapter = adapterFor(P?.adapter);
  const secrets = P ? { current: P.secret_env ? process.env[P.secret_env] : null, next: P.secret_env_next ? process.env[P.secret_env_next] : null } : {};
  if (!P || !adapter || (!secrets.current && !secrets.next)) {
    await security(providerId, 'wallet.unknown_provider', { op: op.slice(0, 20) });
    return send({ status: 404, body: { ok: false, error: 'PROVIDER_NOT_FOUND' } });
  }
  const v = adapter.verify({ providerId, op, headers: req.headers, rawBody: req.rawBody, secrets });
  if (!v.ok) {
    await security(providerId, v.reason === 'stale' ? 'wallet.stale' : 'wallet.bad_signature', { op: op.slice(0, 20), reason: v.reason });
    return send(adapter.error(gw(v.reason === 'stale' ? 'STALE_REQUEST' : 'BAD_SIGNATURE', v.reason === 'stale' ? 'Zaman damgası geçersiz (±300 sn).' : 'İmza geçersiz.', 401)));
  }
  let canon;
  try { canon = adapter.parse(op, req.body); } catch (e) { return send(adapter.error(e)); }
  if (!P.wallet_enabled && !OPEN_WHEN_DISABLED.has(op)) {
    return send(adapter.error(gw('WALLET_DISABLED', 'Bu sağlayıcının Coin bağlantısı kapalı.', 403)));
  }
  const release = semaphore.acquire(providerId, P.limits?.maxInFlight ?? DEFAULT_MAX_IN_FLIGHT);
  if (!release) {
    res.set('Retry-After', '1');
    return send(adapter.error(gw('BUSY', 'Sağlayıcının eşzamanlı istek sınırı dolu; aynı txId ile yeniden deneyin.', 503)));
  }
  try {
    if (op === 'balance') return send(adapter.respond(200, await core.balance(P, canon)));
    if (op === 'status') return send(adapter.respond(200, await core.status(P, canon)));
    const r = await core.execute(P, canon, { keySlot: v.slot });
    return send(adapter.respond(r.status, r.body));
  } catch (e) {
    if (!e?.status || e.status >= 500) console.error('[oyun Coin geçidi]', providerId, op, e?.message);
    return send(adapter.error(e));
  } finally {
    release();
  }
});

// ------------------------------------------------------------------ yönetim (adminRouter'a bağlanır)

const days = (req) => Math.min(Math.max(Number(req.query.days) || 7, 1), 90);

/** Yönetim uçlarını verilen yönetim yönlendiricisine ekler (requireAuth + requireSuperAdmin zaten uygulanmış). */
export function mountWalletAdmin(adminRouter) {
  adminRouter.get('/wallet/contract', (req, res) => {
    res.json({
      protocol: PROTOCOL, adapters: ADAPTER_IDS, ops: NATIVE_OPS, path: '/api/game-center/wallet/:providerId/v2/:op',
      headers: ['X-TRLive-Ts', 'X-TRLive-Sign'], signature: 'hex HMAC-SHA256(anahtar, "v2\\n<providerId>\\n<op>\\n<ts>\\n" + ham gövde)',
      outcomeLimits: OUTCOME_LIMIT_KEYS, providerLimits: PROVIDER_LIMIT_KEYS,
    });
  });
  adminRouter.get('/wallet/summary', async (req, res) => {
    res.json({ items: await recon.summary({ days: days(req) }) });
  });
  adminRouter.get('/wallet/tx', async (req, res) => {
    const q = req.query;
    res.json({
      items: await recon.listTx({
        providerId: q.providerId ? text(String(q.providerId), 'Sağlayıcı', { max: 40 }) : null,
        op: q.op ? oneOf(String(q.op), ['debit', 'credit', 'rollback', 'refund', 'settle'], 'İşlem') : null,
        applied: q.applied === 'true' ? true : q.applied === 'false' ? false : null,
        userId: q.userId ? uuid(String(q.userId), 'Kullanıcı') : null,
        sessionId: q.sessionId ? uuid(String(q.sessionId), 'Oturum') : null,
        round: q.round ? text(String(q.round), 'Tur', { max: 64 }) : null,
        txId: q.txId ? text(String(q.txId), 'İşlem kimliği', { max: 100 }) : null,
      }),
    });
  });
  adminRouter.get('/wallet/alerts', async (req, res) => {
    res.json(await recon.alerts({ days: days(req), staleMinutes: Number(req.query.staleMinutes) || 30 }));
  });
  adminRouter.get('/wallet/reconcile', async (req, res) => {
    res.json(await recon.internalReconcile({ days: days(req), providerId: req.query.providerId ? String(req.query.providerId).slice(0, 40) : null }));
  });
  /** Sağlayıcı raporu karşılaştırması (salt okuma; özet olayı yazılır). */
  adminRouter.post('/wallet/reconcile/provider', requireOwner, async (req, res) => {
    const b = req.body ?? {};
    const providerId = text(b.providerId, 'Sağlayıcı', { required: true, max: 40 });
    if (!(await query(`SELECT 1 FROM gc_providers WHERE id = $1 AND kind = 'external'`, [providerId])).rowCount) throw fail('Sağlayıcı bulunamadı.', 404);
    res.json(await recon.providerReconcile({ providerId, from: b.from, to: b.to, items: b.items }, req.user.id));
  });
  /** Denetimli telafi işlemi (owner + iki adımlı doğrulama). */
  adminRouter.post('/wallet/adjust', requireOwner, async (req, res) => {
    const b = req.body ?? {};
    res.json(await recon.adjust({
      providerId: text(b.providerId, 'Sağlayıcı', { required: true, max: 40 }),
      txId: text(b.txId, 'İşlem kimliği', { required: true, max: 100 }),
      action: oneOf(b.action, ['refund', 'cancel'], 'İşlem'),
      reason: b.reason,
    }, req.user.id));
  });
  /** Geçidi sağlayıcı için açar/kapatır (owner). */
  adminRouter.post('/providers/:id/wallet', requireOwner, async (req, res) => {
    const id = text(req.params.id, 'Sağlayıcı', { required: true, max: 40 });
    const on = req.body?.enabled === true;
    const p = (await query(`SELECT kind FROM gc_providers WHERE id = $1`, [id])).rows[0];
    if (!p) throw fail('Sağlayıcı bulunamadı.', 404);
    if (p.kind !== 'external') throw fail('Coin geçidi yalnız harici sağlayıcı için.', 400);
    await query(`UPDATE gc_providers SET wallet_enabled = $2, updated_at = NOW() WHERE id = $1`, [id, on]);
    await recordEvent(query, { userId: req.user.id, source: 'server', type: 'owner.wallet_switch', payload: { providerId: id, enabled: on } });
    res.json({ ok: true, providerId: id, walletEnabled: on });
  });
}
