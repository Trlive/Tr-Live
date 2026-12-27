// Google servis hesabı yardımcıları (ek paketsiz): Google Play satışları, telefon bildirimleri (FCM) ve uygulama özgünlük denetimi.
import crypto from 'node:crypto';

export const SCOPE_PLAY = 'https://www.googleapis.com/auth/androidpublisher';
export const SCOPE_FCM = 'https://www.googleapis.com/auth/firebase.messaging';
export const SCOPE_INTEGRITY = 'https://www.googleapis.com/auth/playintegrity';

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

const tokens = new Map(); // hesap + kapsam → { token, until }
const tokenKey = (sa, scope) => `${sa.client_email}|${scope}`;
/** Servis hesabıyla Google erişim anahtarı; süresi dolana kadar saklanır. */
export async function googleToken(sa, scope) {
  const old = tokens.get(tokenKey(sa, scope));
  if (old && Date.now() < old.until) return old.token;
  const r = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: serviceJwt(sa, undefined, scope) }),
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`Google girişi başarısız (${r.status} ${j.error ?? ''})`.trim());
  tokens.set(tokenKey(sa, scope), { token: j.access_token, until: Date.now() + (Number(j.expires_in ?? 3600) - 120) * 1000 });
  return j.access_token;
}
/** Google anahtarı reddettiyse (401) bir sonraki istek yenisini alır. */
export const dropGoogleToken = (sa, scope) => tokens.delete(tokenKey(sa, scope));
