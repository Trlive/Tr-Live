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

// Servis hesabı JWT'si ve ayar okuyucu telefon bildirimleriyle ortaktır.
export { serviceJwt, parseServiceAccount } from '../../shared/utils/google_service_account.js';
