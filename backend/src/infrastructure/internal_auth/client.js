// İç API istemcisi: mTLS (kendi istemci sertifikası + özel CA) + HMAC imzası + zaman aşımı.
// Sunucu sertifikasının CN'i beklenen karşı sunucu değilse bağlantı kurulmaz (özel IP'ye bağlanıldığı için alan adı
// yerine CN denetlenir). Ağ hatası ve zaman aşımı { retryable: true } ile fırlatılır; outbox yeniden dener.
import https from 'node:https';
import { sign } from './hmac.js';

export function internalRequest({ baseUrl, method = 'POST', path, body, idemKey, outKey, tls, peerCn, timeoutMs = 10000 }) {
  const u = new URL(baseUrl);
  const payload = body === undefined ? '' : JSON.stringify(body);
  const headers = {
    ...sign(outKey, { method, path, body: payload }),
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(payload),
  };
  if (idemKey) headers['idempotency-key'] = idemKey;
  return new Promise((resolve, reject) => {
    const fail = (e) => reject(Object.assign(e instanceof Error ? e : new Error(String(e)), { retryable: true }));
    const req = https.request({
      host: u.hostname,
      port: u.port || 443,
      path,
      method,
      headers,
      cert: tls.cert,
      key: tls.key,
      ca: tls.ca,
      minVersion: 'TLSv1.3',
      agent: false,
      timeout: timeoutMs,
      checkServerIdentity: (_host, cert) => (cert?.subject?.CN === peerCn ? undefined : new Error(`internal_client: beklenmeyen sunucu CN ${cert?.subject?.CN ?? '-'}`)),
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let parsed = null;
        try { parsed = text ? JSON.parse(text) : null; } catch { parsed = { raw: text.slice(0, 200) }; }
        resolve({ status: res.statusCode, body: parsed, replay: res.headers['idempotent-replay'] === 'true' });
      });
      res.on('error', fail);
    });
    req.on('timeout', () => req.destroy(new Error('internal_client: zaman aşımı')));
    req.on('error', fail);
    req.end(payload);
  });
}
