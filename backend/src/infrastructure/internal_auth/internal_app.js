// İç API uygulaması ve mTLS sunucusu (docs/IKI_SUNUCU_NIHAI_MIMARI.md §2.1–2.3, §8 P9–P12).
//
// Her istek SIRAYLA üç kapıdan geçer; biri tutmazsa iş yapılmaz:
//  1. mTLS: sunucu yalnız özel CA'nın imzaladığı istemci sertifikasıyla el sıkışır (requestCert + rejectUnauthorized).
//     Sertifikasız ya da başka CA'lı istemci TLS aşamasında düşer (P9). Ek olarak sertifikanın CN'i beklenen karşı
//     sunucu olmalıdır (aynı CA'nın başka bir sertifikası → 403).
//  2. HMAC: X-Ts / X-Nonce / X-Sig ham gövde üzerinden doğrulanır (P10); nonce PostgreSQL'de bir kez tüketilir (P11).
//  3. Idempotency: para hareketi yapan uçlar Idempotency-Key ister ve işi withIdempotency içinde yapar (P12).
import https from 'node:https';
import express from 'express';
import { verifySignature } from './hmac.js';
import { IDEM_KEY_RE, withIdempotency } from './idempotency.js';

export const MAX_BODY = '256kb';

export function createInternalApp({ inKeys, store, peerCn, routes = [], nowS, log = console }) {
  if (!store?.claim) throw new Error('internal_app: nonce deposu zorunlu');
  if (!peerCn) throw new Error('internal_app: peerCn zorunlu');
  const app = express();
  app.disable('x-powered-by');
  app.set('etag', false);
  // Gövde HAM okunur: imza tam olarak gelen baytlar üzerinden doğrulanır, JSON ayrıştırma ondan SONRA yapılır.
  app.use(express.raw({ type: () => true, limit: MAX_BODY }));
  app.use(async (req, res, next) => {
    const deny = (status, reason) => {
      log.warn?.(`[iç API] reddedildi ${status} ${reason} ${req.method} ${req.path} ${req.socket.remoteAddress ?? ''}`);
      res.status(status).json({ error: status === 403 ? 'forbidden' : 'unauthorized' });
    };
    try {
      const sock = req.socket;
      if (!sock.authorized) return deny(401, 'mtls'); // rejectUnauthorized ile buraya gelmez; ikinci savunma
      const cn = sock.getPeerCertificate?.()?.subject?.CN;
      if (cn !== peerCn) return deny(403, `peer_cn:${cn ?? '-'}`);
      const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const r = verifySignature(inKeys, { method: req.method, path: req.originalUrl, body: raw, headers: req.headers }, nowS ? { nowS } : {});
      if (!r.ok) return deny(401, r.reason);
      if (!(await store.claim(r.nonce))) return deny(401, 'replay');
      if (raw.length) {
        try { req.body = JSON.parse(raw.toString('utf8')); } catch { return res.status(400).json({ error: 'invalid_json' }); }
      } else req.body = {};
      req.peer = cn;
      return next();
    } catch (e) {
      log.error?.('[iç API] doğrulama hatası:', e.message);
      return res.status(503).json({ error: 'unavailable' });
    }
  });
  app.get('/internal/health', (req, res) => res.json({ ok: true, peer: req.peer }));
  for (const r of routes) {
    if (!/^\/internal\//.test(r.path)) throw new Error(`internal_app: yol /internal/ ile başlamalı: ${r.path}`);
    app[r.method.toLowerCase()](r.path, r.handler);
  }
  app.use((req, res) => res.status(404).json({ error: 'not_found' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'too_large' });
    log.error?.('[iç API] hata:', err?.message);
    return res.status(err?.status && err.status < 500 ? err.status : 500).json({ error: err?.status === 400 ? err.message : 'internal_error' });
  });
  return app;
}

/**
 * Para hareketi yapan iç uç: Idempotency-Key zorunlu; iş ve anahtar kaydı tek veritabanı işleminde yapılır.
 * run(client, req) → { status, body }. İş kuralı reddi DÖNDÜRÜLÜR (kaydedilir), beklenmeyen hata FIRLATILIR (geri alınır).
 */
export function idempotentRoute({ method = 'POST', path, tx, run }) {
  return {
    method,
    path,
    handler: async (req, res, next) => {
      const key = req.get('idempotency-key');
      if (!IDEM_KEY_RE.test(String(key ?? ''))) return res.status(400).json({ error: 'idempotency_key_required' });
      try {
        const out = await tx((c) => withIdempotency(c, { key, route: `${method} ${path}` }, (cc) => run(cc, req)));
        if (out.replay) res.set('Idempotent-Replay', 'true');
        return res.status(out.status).json(out.body);
      } catch (e) { return next(e); }
    },
  };
}

/** mTLS sunucusu: istemci sertifikası zorunlu, yalnız TLS 1.3. */
export function createInternalServer(app, { cert, key, ca }) {
  const server = https.createServer({ cert, key, ca, requestCert: true, rejectUnauthorized: true, minVersion: 'TLSv1.3' }, app);
  server.headersTimeout = 15000;
  server.requestTimeout = 30000;
  server.keepAliveTimeout = 5000;
  return server;
}
