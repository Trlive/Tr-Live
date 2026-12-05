// Sunucular arası istek imzası (iki sunuculu mimari, docs/IKI_SUNUCU_NIHAI_MIMARI.md §2.2) — YAPI TAŞI.
//
// DURUM: iç API'de (internal_app.js) kullanılır. İç API yalnız FINANCE_MODE=a|b iken açılır; varsayılan 'local'
// (bugünkü tek sunucu) iken hiçbir uç bunu çağırmaz. mTLS'in yerine GEÇMEZ (ikisi birlikte: biri sızarsa diğeri yetmez).
//
// Sözleşme:
//   X-Ts    : Unix saniye
//   X-Nonce : 128 bit rastgele (32 onaltılık karakter)
//   X-Sig   : hex(HMAC-SHA256(anahtar, YÖNTEM \n yol \n ts \n nonce \n hex(sha256(gövde))))
//   Alıcı ±120 sn dışını ve 10 dk içinde görülmüş nonce'u reddeder. Anahtar değişiminde eski+yeni birlikte denenir.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const MAX_SKEW_S = 120;
export const NONCE_TTL_MS = 10 * 60 * 1000;

const sha256hex = (b) => createHash('sha256').update(b ?? '').digest('hex');

export function canonical({ method, path, ts, nonce, body }) {
  return `${String(method).toUpperCase()}\n${path}\n${ts}\n${nonce}\n${sha256hex(body)}`;
}

export function sign(key, { method, path, body = '', ts = Math.floor(Date.now() / 1000), nonce = randomBytes(16).toString('hex') }) {
  if (!key || String(key).length < 32) throw new Error('internal_auth: anahtar en az 32 karakter olmalı');
  const sig = createHmac('sha256', key).update(canonical({ method, path, ts, nonce, body })).digest('hex');
  return { 'X-Ts': String(ts), 'X-Nonce': nonce, 'X-Sig': sig };
}

/** Bellek içi nonce deposu (tek süreç). Çok süreçli kurulumda aynı arayüzle PostgreSQL/Redis'e taşınır. */
export function memoryNonceStore({ ttlMs = NONCE_TTL_MS, now = Date.now } = {}) {
  const seen = new Map();
  return {
    /** Nonce ilk kez görülüyorsa true (ve kaydeder); tekrar ise false. */
    claim(nonce) {
      const t = now();
      for (const [n, exp] of seen) if (exp <= t) seen.delete(n); else break; // ekleme sırası = bitiş sırası
      if (seen.has(nonce)) return false;
      seen.set(nonce, t + ttlMs);
      return true;
    },
    size: () => seen.size,
  };
}

/**
 * İmzayı doğrular. Dönüş: { ok: true } ya da { ok: false, reason }.
 * Sıra önemli: zaman ve biçim → imza → nonce. Nonce yalnız geçerli imzada tüketilir (sahte istekle depo doldurulamaz).
 */
export function verify(keys, req, { store, nowS } = {}) {
  const r = verifySignature(keys, req, { nowS });
  if (!r.ok) return r;
  if (!store) return { ok: false, reason: 'no_nonce_store' }; // tekrar koruması olmadan kabul edilmez
  if (!store.claim(r.nonce)) return { ok: false, reason: 'replay' };
  return { ok: true };
}

/**
 * Zaman, biçim ve imzayı doğrular; nonce'u TÜKETMEZ. Dönüş { ok: true, nonce } ya da { ok: false, reason }.
 * Nonce deposu zaman uyumsuz olduğunda (PostgreSQL, bkz. pg_nonce_store.js) çağıran, ok ise nonce'u kendisi tüketir.
 */
export function verifySignature(keys, { method, path, body = '', headers }, { nowS = () => Math.floor(Date.now() / 1000) } = {}) {
  const h = (n) => headers?.[n] ?? headers?.[n.toLowerCase()];
  const ts = Number(h('X-Ts'));
  const nonce = String(h('X-Nonce') ?? '');
  const sig = String(h('X-Sig') ?? '');
  if (!Number.isInteger(ts) || !/^[0-9a-f]{32}$/.test(nonce) || !/^[0-9a-f]{64}$/.test(sig)) return { ok: false, reason: 'format' };
  if (Math.abs(nowS() - ts) > MAX_SKEW_S) return { ok: false, reason: 'skew' };
  const given = Buffer.from(sig, 'hex');
  const msg = canonical({ method, path, ts, nonce, body });
  const match = (Array.isArray(keys) ? keys : [keys]).filter(Boolean).some((k) => {
    const want = createHmac('sha256', k).update(msg).digest();
    return want.length === given.length && timingSafeEqual(want, given);
  });
  if (!match) return { ok: false, reason: 'signature' };
  return { ok: true, nonce };
}
