// Mağaza (Google Play / App Store) önerilen fiyatı: web fiyatı × (1 + fark), 5 TL'ye yuvarlanıp ,99 ile biter (49,99 gibi).
// Yalnız GÖSTERİM: gerçek mağaza fiyatı Play Console / App Store Connect'te girilir; tahsilatı mağaza yapar.

/** priceCents (kuruş) ve fark (bps) → önerilen mağaza fiyatı (kuruş). */
export function storePriceCents(priceCents, markupBps) {
  const raw = (Number(priceCents) * (10000 + Number(markupBps))) / 10000;
  return Math.max(99, Math.round(raw / 500) * 500 - 1);
}

/** Kuruş tutarın sabit kurla $ sent karşılığı (rateMicro: 1 $ = rateMicro / 1e6 TL). */
export const usdCentsOf = (priceCents, rateMicro) => Math.round((Number(priceCents) * 1e6) / Number(rateMicro));
