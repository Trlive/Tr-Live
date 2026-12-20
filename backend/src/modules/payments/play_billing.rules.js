// Google Play satın alma doğrulamasının saf kuralları (ağsız; birim testli).
import crypto from 'node:crypto';

/** Uygulamanın satın almaya eklediği hesap kimliği (obfuscatedAccountId): kullanıcı kimliğinin SHA-256'sı (64 karakter).
 *  Google bunu satın almayla birlikte saklar; sunucu, jetonu gönderen hesabın satın alan hesap olduğunu bununla doğrular
 *  (başkasının satın alma jetonuyla Coin alınamaz). Ham kimlik Google'a gitmez. */
export const accountTag = (userId) => crypto.createHash('sha256').update(`trlive:${userId}`).digest('hex');

export const PRODUCT_RE = /^[a-z0-9][a-z0-9._]{0,138}$/;
export const TOKEN_RE = /^[A-Za-z0-9._\-:]{20,4096}$/;

/**
 * Google'ın purchases.products.get yanıtını değerlendirir.
 * Dönüş: { ok: true, quantity, orderId } ya da { ok: false, code, message }.
 * purchaseState: 0 satın alındı · 1 iptal · 2 beklemede (ör. nakit ödeme). Yalnızca 0 Coin yükler.
 */
export function judgePurchase(p, userId) {
  if (!p || typeof p !== 'object') return { ok: false, code: 'invalid', message: 'Google yanıtı okunamadı.' };
  if (p.purchaseState === 2) return { ok: false, code: 'pending', message: 'Ödeme henüz tamamlanmadı; tamamlanınca Coin otomatik yüklenir.' };
  if (p.purchaseState !== 0) return { ok: false, code: 'cancelled', message: 'Satın alma iptal edilmiş.' };
  if (p.obfuscatedExternalAccountId && p.obfuscatedExternalAccountId !== accountTag(userId)) {
    return { ok: false, code: 'wrong_account', message: 'Bu satın alma başka bir hesaba ait.' };
  }
  const quantity = Math.max(1, Math.min(Number.parseInt(String(p.quantity ?? 1), 10) || 1, 100));
  // regionCode: Google'ın bildirdiği satın alma ülkesi (ISO 3166-1 alfa-2). Pazar belirlemede sinyaldir (G1).
  const regionCode = typeof p.regionCode === 'string' && /^[A-Z]{2}$/.test(p.regionCode) ? p.regionCode : null;
  return { ok: true, quantity, orderId: p.orderId ? String(p.orderId) : null, alreadyConsumed: p.consumptionState === 1, regionCode };
}

/** Servis hesabı JWT'si (RS256) — Google OAuth "jwt-bearer" akışı için. Ek paket gerekmez. */
export function serviceJwt(sa, nowSec = Math.floor(Date.now() / 1000)) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = b64({ alg: 'RS256', typ: 'JWT' });
  const body = b64({
    iss: sa.client_email, scope: 'https://www.googleapis.com/auth/androidpublisher',
    aud: sa.token_uri || 'https://oauth2.googleapis.com/token', iat: nowSec, exp: nowSec + 3600,
  });
  const sig = crypto.createSign('RSA-SHA256').update(`${head}.${body}`).sign(sa.private_key).toString('base64url');
  return `${head}.${body}.${sig}`;
}

/** GOOGLE_PLAY_SERVICE_ACCOUNT: JSON metni ya da base64'ü. Eksik/bozuksa null. */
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
