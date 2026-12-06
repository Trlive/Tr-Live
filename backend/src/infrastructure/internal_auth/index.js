// İç API açılışı. FINANCE_MODE=local (varsayılan) iken HİÇBİR ŞEY yapmaz ve null döner: port açılmaz, işçi çalışmaz.
// remote modda: mTLS sunucusu (yalnız özel IP), PostgreSQL nonce deposu, outbox işçisi ve bakım zamanlayıcısı.
//
// Not: para hareketi yapan iç uçlar (POST /internal/coins/credit vb., bkz. §4.4) BURAYA EKLENMEDİ. Finans akışlarının
// B'ye taşınması iş kuralı ve veri değişikliğidir; ayrı onay ister. Bu dosya yalnız taşıma altyapısını sağlar.
import { internalConfig, readTls } from './config.js';
import { pgNonceStore } from './pg_nonce_store.js';
import { createInternalApp, createInternalServer } from './internal_app.js';
import { internalRequest } from './client.js';
import { startOutboxWorker, cleanupInternal } from './outbox.js';

export async function startInternal({ query, routes = [], env = process.env, log = console } = {}) {
  const cfg = internalConfig(env);
  if (!cfg.enabled) return null;
  const tls = readTls(cfg.tls);
  const app = createInternalApp({ inKeys: cfg.inKeys, store: pgNonceStore(query), peerCn: cfg.peerCn, routes, log });
  const server = createInternalServer(app, tls);
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(cfg.port, cfg.host, resolve); });
  log.log?.(`İç API (mTLS) ${cfg.host}:${cfg.port} — karşı taraf ${cfg.peerCn}`);
  const send = (row) => internalRequest({
    baseUrl: cfg.peerUrl, path: row.path, body: row.body, idemKey: row.idem_key, outKey: cfg.outKey, tls, peerCn: cfg.peerCn,
  });
  const stopWorker = startOutboxWorker({ query, send, target: cfg.target, log });
  const cleaner = setInterval(() => cleanupInternal(query).catch((e) => log.error?.('[iç API] bakım:', e.message)), 10 * 60 * 1000);
  cleaner.unref?.();
  return {
    config: cfg,
    async stop() { stopWorker(); clearInterval(cleaner); await new Promise((r) => server.close(() => r())); },
  };
}
