// Önerilen maaş tarifeleri (v2.187.0) — tek kaynak.
//
// YALNIZCA ÖNERİ ÜRETİR, hiçbir tabloyu yazmaz. Panel "Hazır tarife" ile maaş düzenleyicisini doldurur; owner geri dönüş
// önizlemesine bakıp mevcut owner + 2FA kaydıyla (PUT /api/admin/pay-levels) kaydeder. Hesap aracı
// (tools/economy_plan.mjs) ve docs/MAAS_COIN_CIZELGESI.md'deki tablolar da buradan üretilir.
//
// Hesap:
//  * 1 elmasın şirkete NET değeri: PLAN_DIAMONDS_PER_USD elmas = 1 $ (KDV, ödeme kuruluşu / mağaza payı, bayi indirimi
//    düşülmüş; Web %40 · Bayi %40 · Play %20 kanal karışımı, önerilen fiyatlarla — tools/economy_plan.mjs).
//  * Seviye maaşı = kota × yayıncı payı ÷ PLAN_DIAMONDS_PER_USD, tam dolara aşağı yuvarlanır.
//  * Yayıncı payı kotayla artar (yüksek kota → yüksek pay): FROM_DIAMONDS'ta en düşük, TO_DIAMONDS ve üstünde en yüksek,
//    arası logaritmik ölçekte doğrusal.
//  * Görüntülü yayın aynı kotada sesliden videoMulBps kat (1,5) kazandırır ama videoCapBps tavanını aşmaz.
//  * Ajans primi kotanın agencyBps'i. Maaş 1 sütunu (yalnız ay sonu kuralı KAPALIYKEN kullanılır) Maaş 2'nin %60'ı.
//  * Kota, gün / saat şartları, WIP, rozet, özel ID ödülleri DEĞİŞMEZ: öneri kayıtlı tablonun üzerine yalnız tutarları yazar.

export const PLAN_DIAMONDS_PER_USD = 10_500n;
export const FROM_DIAMONDS = 200_000n;
export const TO_DIAMONDS = 100_000_000n;
const SALARY1_BPS = 6000n;

export const PAY_PLANS = Object.freeze({
  A: Object.freeze({
    key: 'A', label: 'Plan A — sürdürülebilir',
    voiceFromBps: 4000, voiceToBps: 5500, videoMulBps: 15000, videoCapBps: 6500, agencyBps: 1000,
  }),
  B: Object.freeze({
    key: 'B', label: 'Plan B — seçilen (21.12.2026)',
    voiceFromBps: 4500, voiceToBps: 6000, videoMulBps: 15000, videoCapBps: 7000, agencyBps: 1000,
  }),
});

/** Kotaya göre sesli yayıncı payı (baz puan). */
export function voiceShareBps(plan, diamonds) {
  const d = BigInt(diamonds);
  if (d <= FROM_DIAMONDS) return plan.voiceFromBps;
  if (d >= TO_DIAMONDS) return plan.voiceToBps;
  const t = Math.log(Number(d) / Number(FROM_DIAMONDS)) / Math.log(Number(TO_DIAMONDS) / Number(FROM_DIAMONDS));
  return Math.round(plan.voiceFromBps + (plan.voiceToBps - plan.voiceFromBps) * t);
}

/** Görüntülü yayıncı payı: sesli × videoMulBps, tavanı videoCapBps. */
export function videoShareBps(plan, diamonds) {
  return Math.min(plan.videoCapBps, Math.round((voiceShareBps(plan, diamonds) * plan.videoMulBps) / 10000));
}

const dollarsOf = (diamonds, bps, perUsd) => (BigInt(diamonds) * BigInt(bps)) / (10000n * perUsd);

/**
 * Kayıtlı tablonun (baseLevels) kotalarına ve şartlarına öneri tutarlarını yazar. kind: 'audio' | 'video'.
 * Dönüş validatePayLevels'ın kabul ettiği biçimdedir (tutarlar sent, BigInt).
 */
export function presetLevels(baseLevels, plan, kind = 'audio', perUsd = PLAN_DIAMONDS_PER_USD) {
  if (!plan) throw new Error('Bilinmeyen tarife.');
  return [...baseLevels].sort((a, b) => a.level - b.level).map((l) => {
    const share = kind === 'video' ? videoShareBps(plan, l.diamonds) : voiceShareBps(plan, l.diamonds);
    const s2 = dollarsOf(l.diamonds, share, perUsd);
    return {
      ...l,
      salary2Cents: s2 * 100n,
      salary1Cents: ((s2 * SALARY1_BPS) / 10000n) * 100n,
      agencyCents: dollarsOf(l.diamonds, plan.agencyBps, perUsd) * 100n,
    };
  });
}

/** Seviyenin net elmas değerine göre yayıncı + ajans ödeme oranı (baz puan). Kıyas tabloları için. */
export function payoutBps(level, perUsd = PLAN_DIAMONDS_PER_USD) {
  const value = (BigInt(level.diamonds) * 100n) / perUsd; // sent
  if (value <= 0n) return null;
  return Number(((BigInt(level.salary2Cents) + BigInt(level.agencyCents)) * 10000n) / value);
}
