// Ortak Coin geçidi — saf sınır kuralları (veritabanı yok, birim testli).
//
// İki ayrı ekonomi modeli vardır ve karıştırılmaz:
//   pool  (A) — girişler havuzda toplanır; platform payı ve kazanan dağıtımını TR Live hesaplar (direct.service.js).
//               Sağlayıcı yalnız sıralama bildirir; tutar bildiremez. Bu dosyadaki sınırlar pool'a UYGULANMAZ.
//   outcome (B) — sonucu sağlayıcının belirlediği tur (slot, fishing benzeri). Harcama (debit) ve kazanç (credit) TR Live
//               finans çekirdeğinde işlenir; aşağıdaki sınırlar her işlemde sunucuda denetlenir. Sınırlar oyunun YAYINLANMIŞ
//               sürümünden (gc_game_versions.snapshot.outcome_limits) okunur: değişiklik owner yayını ister.
//
// Oyun sınırları (gc_games.outcome_limits, hepsi zorunlu, tam sayı Coin):
//   minSpend / maxSpend           tek harcama işleminin alt / üst sınırı
//   maxWinPerRound            bir turda yazılabilecek toplam kazanç
//   maxMultiplier             bir turdaki toplam kazanç ≤ o turun net harcaması × kat
//   maxSessionDebit           bir oyun ziyaretinde (oturum) toplam net harcama
//   maxDailyDebitPerUser      bir oyuncunun bu oyunda son 24 saatteki toplam net harcaması
// Sağlayıcı sınırları (gc_providers.limits, isteğe bağlı):
//   maxInFlight               aynı anda işlenen istek sayısı (aşılırsa 503, kaydedilmez; sağlayıcı yeniden dener)
//   maxDailyDebitPerUser      bir oyuncunun bu sağlayıcının tüm oyunlarında son 24 saatteki net harcaması
import { MAX_ENTRY } from '../rules.js';

export const OUTCOME_LIMIT_KEYS = Object.freeze(['minSpend', 'maxSpend', 'maxWinPerRound', 'maxMultiplier', 'maxSessionDebit', 'maxDailyDebitPerUser']);
export const PROVIDER_LIMIT_KEYS = Object.freeze(['maxInFlight', 'maxDailyDebitPerUser']);
export const MAX_MULTIPLIER = 10_000;
export const DEFAULT_MAX_IN_FLIGHT = 8;

const intOk = (v, lo, hi) => Number.isSafeInteger(v) && v >= lo && v <= hi;

function pickInts(v, keys, field) {
  if (v === undefined || v === null) return {};
  if (typeof v !== 'object' || Array.isArray(v)) throw Object.assign(new Error(`${field} geçersiz.`), { status: 400 });
  const o = {};
  for (const k of Object.keys(v)) {
    if (!keys.includes(k)) throw Object.assign(new Error(`${field}: bilinmeyen alan ${String(k).slice(0, 40)}.`), { status: 400 });
    const raw = v[k];
    if (raw === '' || raw === null || raw === undefined) continue;
    const n = typeof raw === 'string' && /^\d{1,13}$/.test(raw.trim()) ? Number(raw) : raw;
    if (!Number.isSafeInteger(n) || n < 1) throw Object.assign(new Error(`${field}: ${k} pozitif tam sayı olmalı.`), { status: 400 });
    o[k] = n;
  }
  return o;
}

/** Panelden gelen oyun sınırları → saklanacak nesne (yalnız biçim; tutarlılığı outcomeLimitErrors denetler). */
export const normalizeOutcomeLimits = (v) => pickInts(v, OUTCOME_LIMIT_KEYS, 'Tur sınırları');

/** Panelden gelen sağlayıcı sınırları → saklanacak nesne. */
export function normalizeProviderLimits(v) {
  const o = pickInts(v, PROVIDER_LIMIT_KEYS, 'Sağlayıcı sınırları');
  if (o.maxInFlight !== undefined && o.maxInFlight > 200) throw Object.assign(new Error('Sağlayıcı sınırları: maxInFlight en çok 200.'), { status: 400 });
  return o;
}

/** Yayın denetimi: sağlayıcı sonuçlu oyunun sınırları eksiksiz ve tutarlı mı. Boş dizi = geçerli. */
export function outcomeLimitErrors(l) {
  const e = [];
  const x = l ?? {};
  const missing = OUTCOME_LIMIT_KEYS.filter((k) => x[k] === undefined);
  if (missing.length) return [`Tur sınırları eksik: ${missing.join(', ')}.`];
  for (const k of OUTCOME_LIMIT_KEYS) {
    const hi = k === 'maxMultiplier' ? MAX_MULTIPLIER : MAX_ENTRY;
    if (!intOk(x[k], 1, hi)) e.push(`Tur sınırı ${k} 1–${hi} arasında tam sayı olmalı.`);
  }
  if (e.length) return e;
  if (x.minSpend > x.maxSpend) e.push('En düşük harcama en yüksek harcamadan büyük olamaz.');
  if (x.maxSpend > x.maxSessionDebit) e.push('Tek harcama, oturum harcama sınırını aşamaz.');
  if (x.maxSessionDebit > x.maxDailyDebitPerUser) e.push('Oturum harcama sınırı günlük sınırı aşamaz.');
  if (x.maxWinPerRound < x.maxSpend) e.push('Tur kazanç sınırı en yüksek harcamadan küçük olamaz.');
  return e;
}

/**
 * Harcama denetimi (saf). Tutarlar BigInt. sessionNet / dailyNet / providerDailyNet: bu harcama ÖNCESİ net harcamalar.
 * Dönen null = izinli; aksi hâlde { code, message }.
 */
export function debitCheck({ limits, providerLimits = {}, amount, sessionNet = 0n, dailyNet = 0n, providerDailyNet = 0n }) {
  const a = BigInt(amount);
  const l = limits ?? {};
  if (outcomeLimitErrors(l).length) return { code: 'LIMITS_MISSING', message: 'Oyunun tur sınırları yayınlanmamış.' };
  if (a < BigInt(l.minSpend)) return { code: 'SPEND_TOO_LOW', message: `Harcama en az ${l.minSpend} Coin olmalı.` };
  if (a > BigInt(l.maxSpend)) return { code: 'SPEND_TOO_HIGH', message: `Harcama en çok ${l.maxSpend} Coin olabilir.` };
  if (BigInt(sessionNet) + a > BigInt(l.maxSessionDebit)) return { code: 'SESSION_LIMIT', message: 'Bu oyun ziyaretinin harcama sınırına ulaşıldı.' };
  if (BigInt(dailyNet) + a > BigInt(l.maxDailyDebitPerUser)) return { code: 'DAILY_LIMIT', message: 'Bu oyunun günlük harcama sınırına ulaşıldı.' };
  const pd = providerLimits?.maxDailyDebitPerUser;
  if (pd !== undefined && BigInt(providerDailyNet) + a > BigInt(pd)) return { code: 'PROVIDER_DAILY_LIMIT', message: 'Bu sağlayıcının günlük harcama sınırına ulaşıldı.' };
  return null;
}

/**
 * Kazanç denetimi (saf). spent: turun net harcaması (harcama − iade). credited: turda daha önce yazılan kazanç.
 * Turdaki toplam kazanç ≤ min(spent × maxMultiplier, maxWinPerRound).
 */
export function creditCheck({ limits, spent, credited = 0n, amount }) {
  const a = BigInt(amount);
  const l = limits ?? {};
  if (outcomeLimitErrors(l).length) return { code: 'LIMITS_MISSING', message: 'Oyunun tur sınırları yayınlanmamış.' };
  if (a < 0n) return { code: 'BAD_AMOUNT', message: 'Kazanç eksi olamaz.' };
  const s = BigInt(spent);
  if (s <= 0n) return { code: 'NO_SPEND', message: 'Bu turda bu oyuncunun harcaması yok; kazanç yazılamaz.' };
  const cap = [s * BigInt(l.maxMultiplier), BigInt(l.maxWinPerRound)].reduce((m, v) => (v < m ? v : m));
  if (BigInt(credited) + a > cap) return { code: 'WIN_LIMIT', message: `Turdaki toplam kazanç ${cap} Coin sınırını aşamaz.` };
  return null;
}

/** Sağlayıcı başına aynı anda işlenen istek sayacı (süreç içi). Sınır aşılırsa null döner. */
export function makeSemaphore() {
  const inFlight = new Map();
  return {
    acquire(key, max = DEFAULT_MAX_IN_FLIGHT) {
      const n = inFlight.get(key) ?? 0;
      if (n >= max) return null;
      inFlight.set(key, n + 1);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const m = (inFlight.get(key) ?? 1) - 1;
        if (m <= 0) inFlight.delete(key); else inFlight.set(key, m);
      };
    },
    count: (key) => inFlight.get(key) ?? 0,
  };
}
