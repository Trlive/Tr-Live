#!/usr/bin/env node
// TR Live ekonomi hesap aracı (v2.188.0) — YALNIZ HESAPLAR, hiçbir veriye / ayara dokunmaz.
//
//   node tools/economy_plan.mjs            → docs/MAAS_COIN_CIZELGESI.md'deki tabloları Markdown olarak yazdırır
//   node tools/economy_plan.mjs --json     → aynı sonuçlar JSON
//
// Varsayımlar tek yerde (ASSUME) tutulur; belge bu çıktıdan üretilir. Vergi / komisyon oranları kamuya açık kaynaklardan
// alınmıştır ve mali müşavirle DOĞRULANMALIDIR (belgede kaynaklarıyla).
import { DEFAULT_PAY_LEVELS } from '../src/modules/payroll/paytable.rules.js';
import { PAY_PLANS, PLAN_DIAMONDS_PER_USD, presetLevels, payoutBps } from '../src/modules/payroll/pay_presets.js';

export const ASSUME = Object.freeze({
  fx: 52, // fiyat kuru: 1 $ = 52 TL, 6 ay sabit (owner kararı 21.12.2026; canlıda fx_rates 'fixed' satırı)
  vat: 0.20, // KDV (Coin satışı dijital hizmet)
  paytrFee: 0.025, // sanal POS komisyonu (%2,19–%2,99 aralığının ortası)
  dealerPayFee: 0.01, // bayi tahsilatı (havale / USDT / POS karışımı)
  webCoinsPerTl: 7000 / 42.99, // mevcut en küçük paket: 7.000 Coin = 42,99 TL
  dealerDiscountNow: 1 - (7000 / 42.99) / 192, // mevcut bayi paketleri: 1 TL = 192 Coin  (≈ %15,2 indirim)
  dealerDiscountPlan: 0.08, // bayi indirimi: web fiyatının %8 altı (owner kararı 21.12.2026)
  dealerTierAvg: 0.02, // bayilerin ortalama aylık hacim bonusu
  playMarkupPlan: 0.15, // Google Play / App Store fiyatı web'den %15 yüksek (panelden ayarlanır: storePlayMarkupBps / storeAppleMarkupBps)
});

const SCENARIOS = Object.freeze({
  iyimser: { label: 'İyimser', mix: { web: 0.50, havale: 0.05, dealer: 0.35, play: 0.10 }, playFee: 0.15, free: 0.10, paidShare: 0.70, chargeback: 0.005, fxMove: 52, videoShare: 0.25 },
  normal: { label: 'Normal', mix: { web: 0.35, havale: 0.05, dealer: 0.40, play: 0.20 }, playFee: 0.15, free: 0.15, paidShare: 0.75, chargeback: 0.01, fxMove: 52, videoShare: 0.25 },
  kotu: { label: 'Kötü', mix: { web: 0.20, havale: 0.00, dealer: 0.40, play: 0.40 }, playFee: 0.30, free: 0.25, paidShare: 0.85, chargeback: 0.02, fxMove: 55, videoShare: 0.35 },
});

/** 1 TL brüt satıştan kalan net (KDV, komisyon / mağaza payı düşülmüş) ve 1 TL'ye düşen Coin, kanal başına. */
export function channels({ plan = true, playFee = 0.15 } = {}) {
  const a = ASSUME;
  const web = a.webCoinsPerTl;
  const dealerCoins = (web / (1 - (plan ? a.dealerDiscountPlan : a.dealerDiscountNow))) * (1 + a.dealerTierAvg);
  const playCoins = plan ? web / (1 + a.playMarkupPlan) : web;
  const exVat = 1 / (1 + a.vat);
  return {
    web: { label: 'Web (PayTR)', coinsPerTl: web, net: exVat - a.paytrFee },
    havale: { label: 'Havale / EFT', coinsPerTl: web, net: exVat },
    dealer: { label: plan ? `Bayi (%${a.dealerDiscountPlan * 100} indirim)` : 'Bayi (mevcut, ≈%15 indirim)', coinsPerTl: dealerCoins, net: exVat - a.dealerPayFee },
    play: { label: `Google Play (%${playFee * 100} pay)`, coinsPerTl: playCoins, net: exVat * (1 - playFee) },
  };
}

/** Kanalın elmas başına net $ değeri → 1 $ için gereken elmas. */
export const diamondsPerUsd = (ch, fx = ASSUME.fx) => (ch.coinsPerTl * fx) / ch.net;

/** Tablonun elmas ağırlıklı ortalama yayıncı + ajans ödeme oranı (1 $ = PLAN_DIAMONDS_PER_USD elmas üzerinden). */
function avgPayout(levels, weights) {
  let w = 0; let s = 0;
  levels.forEach((l, i) => {
    const k = weights(l, i);
    w += k; s += k * (payoutBps(l) ?? 0);
  });
  return s / w / 10000;
}
// Elmasın seviyelere dağılımı (varsayım): elmasın %30'u L1–L9, %40'ı L10–L23, %30'u L24+ yayıncılarda.
const weightOf = (l) => (l.level <= 9 ? 0.30 / 9 : l.level <= 23 ? 0.40 / 14 : 0.30 / 21);

/** Senaryo: 100.000 TL brüt satış başına net gelir, maaş + prim gideri ve şirkete kalan. */
export function scenario(sc, tables) {
  const ch = channels({ plan: true, playFee: sc.playFee });
  let coins = 0; let netTl = 0;
  for (const [k, share] of Object.entries(sc.mix)) {
    const gross = 100_000 * share;
    coins += gross * ch[k].coinsPerTl;
    netTl += gross * ch[k].net;
  }
  netTl -= 100_000 * (sc.mix.web + sc.mix.play) * sc.chargeback;
  const netUsd = netTl / sc.fxMove;
  const diamonds = coins / (1 - sc.free); // ücretsiz Coin'ler (ödül, etkinlik, ay sonu 5:1 dönüşüm) de hediyeye döner
  const out = { label: sc.label, netTl: Math.round(netTl), netUsd: Math.round(netUsd), coins: Math.round(coins), diamonds: Math.round(diamonds), rows: [] };
  for (const [name, t] of Object.entries(tables)) {
    const p = avgPayout(t.audio, weightOf) * (1 - sc.videoShare) + avgPayout(t.video, weightOf) * sc.videoShare;
    const cost = (diamonds * sc.paidShare * p) / Number(PLAN_DIAMONDS_PER_USD);
    out.rows.push({ name, payoutPct: +(p * 100).toFixed(1), costUsd: Math.round(cost), keepUsd: Math.round(netUsd - cost), keepPct: +(((netUsd - cost) / netUsd) * 100).toFixed(1) });
  }
  return out;
}

/** Kullanıcının önerisi BRÜT üzerinden okunursa: 100 TL satıştan kalan (yayıncı h, ajans %10, bayi %10). */
export function grossSplit(hostPct) {
  const a = ASSUME; const exVat = 100 / (1 + a.vat); const vat = 100 - exVat;
  const rows = [
    { channel: 'Web (PayTR)', vat, fee: 100 * a.paytrFee, dealer: 0 },
    { channel: 'Bayi', vat: 90 - 90 / (1 + a.vat), fee: 90 * a.dealerPayFee, dealer: 10 },
    { channel: 'Google Play %15', vat, fee: exVat * 0.15, dealer: 0 },
    { channel: 'Google Play %30', vat, fee: exVat * 0.30, dealer: 0 },
  ];
  return rows.map((r) => ({ ...r, host: hostPct, agency: 10, keep: +(100 - r.vat - r.fee - r.dealer - hostPct - 10).toFixed(1) }));
}

// Karşılaştırma için (hazır tarife DEĞİL): kullanıcının önerisi düz %55 / %60, görüntülü ×1,5 tavansız.
const FLAT = Object.freeze({
  'Düz %55': { voiceFromBps: 5500, voiceToBps: 5500, videoMulBps: 15000, videoCapBps: 10000, agencyBps: 1000 },
  'Düz %60': { voiceFromBps: 6000, voiceToBps: 6000, videoMulBps: 15000, videoCapBps: 10000, agencyBps: 1000 },
});

export function tables({ flat = false } = {}) {
  const L = DEFAULT_PAY_LEVELS;
  const out = { Mevcut: { audio: L, video: L } };
  for (const p of Object.values(PAY_PLANS)) out[`Plan ${p.key}`] = { audio: presetLevels(L, p, 'audio'), video: presetLevels(L, p, 'video') };
  if (flat) for (const [k, p] of Object.entries(FLAT)) out[k] = { audio: presetLevels(L, p, 'audio'), video: presetLevels(L, p, 'video') };
  return out;
}

// Önerilen Coin paketleri: mevcut üç paket aynı kalır; büyük paketlerde küçük bonus. Play / App Store fiyatı web +%15 (x9,99'a yuvarlı).
export const WEB_PACKAGES = Object.freeze([
  [7000, 42.99], [35000, 214.99], [70500, 429.99], [142000, 849.99], [360000, 2149.99], [725000, 4299.99], [1460000, 8499.99],
]);
const nice = (tl) => Math.max(0.99, Math.round(tl / 5) * 5 - 0.01);
export const playPrice = (tl) => nice(tl * (1 + ASSUME.playMarkupPlan));
// Bayi paketleri: web fiyatının %8 altı (50 TL'ye yuvarlı), kademe bonusu ayrıca.
export const DEALER_COINS = Object.freeze([480000, 960000, 2880000, 4800000, 9600000, 19200000]);
export const dealerPrice = (coins) => Math.round((coins / ASSUME.webCoinsPerTl) * (1 - ASSUME.dealerDiscountPlan) / 50) * 50;

// ------------------------------------------------------------------ çıktı
const usd = (c) => `$${(Number(c) / 100).toLocaleString('tr-TR')}`;
const num = (n) => Number(n).toLocaleString('tr-TR');
const dec = (n, d = 1) => Number(n).toLocaleString('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d });
const short = (d) => {
  const n = Number(d);
  const t = (v) => String(+v.toFixed(2)).replace('.', ',');
  if (n >= 1e9) return `${t(n / 1e9)}B`;
  if (n >= 1e6) return `${t(n / 1e6)}M`;
  return `${t(n / 1e3)}K`;
};

function markdown() {
  const T = tables();
  const lines = [];
  const p = (s = '') => lines.push(s);
  p('### Kanal başına net değer (1 $ = 52 TL)');
  p('| Kanal | 1 TL\'ye Coin | 1 TL\'den kalan net | 1 $ net için elmas |');
  p('|---|---:|---:|---:|');
  const row = (label, c) => p(`| ${label} | ${dec(c.coinsPerTl)} | ${dec(c.net * 100)} kuruş | ${num(Math.round(diamondsPerUsd(c)))} |`);
  for (const [k, c] of Object.entries(channels({ plan: false }))) row(k === 'play' ? `${c.label}, Play fiyatı = web` : c.label, c);
  const cp = channels({ plan: true });
  row(`**Önerilen:** ${cp.dealer.label}`, cp.dealer);
  row('**Önerilen:** Google Play %15, fiyat web +%15', cp.play);
  p();
  for (const h of [55, 60]) {
    p(`### Brüt üzerinden %${h} yayıncı + %10 ajans + %10 bayi: 100 TL satıştan şirkete kalan`);
    p('| Kanal | KDV | Komisyon / mağaza | Bayi | Yayıncı | Ajans | **Kalan** |');
    p('|---|---:|---:|---:|---:|---:|---:|');
    for (const r of grossSplit(h)) p(`| ${r.channel} | ${dec(r.vat)} | ${dec(r.fee)} | ${r.dealer} | ${r.host} | ${r.agency} | **${dec(r.keep)} TL** |`);
    p();
  }
  p('### Seviye başına ödeme oranı (yayıncı + ajans, net elmas değerine göre; 1 $ = 10.500 elmas)');
  p('| Seviye | Kota | Mevcut | Plan A sesli | Plan A görüntülü | Plan B sesli | Plan B görüntülü |');
  p('|---|---:|---:|---:|---:|---:|---:|');
  const pick = [0, 4, 9, 15, 19, 23, 29, 35, 43];
  const pct = (l) => `%${dec((payoutBps(l) ?? 0) / 100)}`;
  for (const i of pick) {
    const l = T.Mevcut.audio[i];
    p(`| ${l.level} | ${short(l.diamonds)} | ${pct(l)} | ${pct(T['Plan A'].audio[i])} | ${pct(T['Plan A'].video[i])} | ${pct(T['Plan B'].audio[i])} | ${pct(T['Plan B'].video[i])} |`);
  }
  p();
  for (const name of ['Plan A', 'Plan B', 'Mevcut']) {
    p(`### Örnek maaş listesi — ${name}`);
    p('| Seviye | Elmas kotası | Sesli maaş | Görüntülü maaş | Ajans primi |');
    p('|---|---:|---:|---:|---:|');
    T[name].audio.forEach((l, i) => p(`| ${l.level} | ${short(l.diamonds)} | ${usd(l.salary2Cents)} | ${usd(T[name].video[i].salary2Cents)} | ${usd(l.agencyCents)} |`));
    p();
  }
  p('### Önerilen Coin paketleri');
  p('| Coin | Web / havale (KDV dahil) | Google Play | 1 TL\'ye Coin (web) | Web bonusu |');
  p('|---:|---:|---:|---:|---:|');
  for (const [c, tl] of WEB_PACKAGES) {
    const per = c / tl;
    p(`| ${num(c)} | ${dec(tl, 2)} TL | ${dec(playPrice(tl), 2)} TL | ${dec(per)} | %${dec(Math.max(0, ((per / ASSUME.webCoinsPerTl) - 1) * 100))} |`);
  }
  p();
  p('### Bayi paketleri (web fiyatının %8 altı)');
  p('| Coin | Mevcut fiyat | Önerilen fiyat | 1 TL\'ye Coin |');
  p('|---:|---:|---:|---:|');
  for (const c of DEALER_COINS) p(`| ${short(c)} | ${num(c / 192)} TL | ${num(dealerPrice(c))} TL | ${dec(c / dealerPrice(c))} |`);
  p();
  p('### Senaryolar: 100.000 TL brüt satış başına (önerilen paket fiyatlarıyla)');
  p('| Senaryo | Net gelir | Plan | Ortalama ödeme oranı | Maaş + prim | **Şirkete kalan (vergi ve gider öncesi)** |');
  p('|---|---:|---|---:|---:|---:|');
  const TF = tables({ flat: true });
  for (const sc of Object.values(SCENARIOS)) {
    const r = scenario(sc, TF);
    const money = (v) => (v < 0 ? `-$${num(-v)}` : `$${num(v)}`);
    for (const x of r.rows) p(`| ${r.label} | $${num(r.netUsd)} | ${x.name} | %${dec(x.payoutPct)} | $${num(x.costUsd)} | **${money(x.keepUsd)} (%${dec(x.keepPct)})** |`);
  }
  p();
  const pc = (v) => String(+(v * 100).toFixed(2)).replace('.', ',');
  p('Senaryo varsayımları: ' + Object.values(SCENARIOS).map((s) => `${s.label}: Web %${pc(s.mix.web)} · Havale %${pc(s.mix.havale)} · Bayi %${pc(s.mix.dealer)} · Play %${pc(s.mix.play)} (pay %${pc(s.playFee)}), ücretsiz Coin %${pc(s.free)}, maaşa giren elmas %${pc(s.paidShare)}, ters ibraz %${pc(s.chargeback)}, kur ${s.fxMove}, görüntülü elmas %${pc(s.videoShare)}`).join('; ') + '.');
  return lines.join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv.includes('--json')) {
    const T = tables();
    console.log(JSON.stringify({ assume: ASSUME, scenarios: Object.values(SCENARIOS).map((s) => scenario(s, T)), gross55: grossSplit(55), gross60: grossSplit(60) }, null, 2));
  } else {
    console.log(markdown());
  }
}
