// Google servis hesabı yardımcıları (ağsız, ek paketsiz): Google Play satışları ve telefon bildirimleri (FCM) kullanır.
import crypto from 'node:crypto';

export const SCOPE_PLAY = 'https://www.googleapis.com/auth/androidpublisher';
export const SCOPE_FCM = 'https://www.googleapis.com/auth/firebase.messaging';

/** Servis hesabı JWT'si (RS256) — Google OAuth "jwt-bearer" akışı için. */
export function serviceJwt(sa, nowSec = Math.floor(Date.now() / 1000), scope = SCOPE_PLAY) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = b64({ alg: 'RS256', typ: 'JWT' });
  const body = b64({
    iss: sa.client_email, scope,
    aud: sa.token_uri || 'https://oauth2.googleapis.com/token', iat: nowSec, exp: nowSec + 3600,
  });
  const sig = crypto.createSign('RSA-SHA256').update(`${head}.${body}`).sign(sa.private_key).toString('base64url');
  return `${head}.${body}.${sig}`;
}

/** Servis hesabı ortam değeri: JSON metni ya da base64'ü. Eksik/bozuksa null. */
export function parseServiceAccount(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  for (const text of [s, (() => { try { return Buffer.from(s, 'base64').toString('utf8'); } catch { return ''; } })()]) {
    try {
      const j = JSON.parse(text);
      if (j && j.client_email && j.private_key) return j;
    } catch { /* sıradaki biçim */ }
  }
  return null;
}
