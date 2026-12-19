#!/usr/bin/env node
// USD referanslı kanal kârlılığı ve kur stres senaryoları (yalnız ANALİZ — fiyat / oran / bakiye DEĞİŞTİRMEZ, DB'ye bağlanmaz).
//
//   node tools/usd_scenarios.mjs            → Markdown tablo (docs/USD_REFERANSLI_FINANS.md §5'e yapıştırılan çıktı)
//   node tools/usd_scenarios.mjs --json     → aynı hesap JSON
//
// Girdiler ve kaynakları (değiştirmek için yalnız bu dosyadaki ASSUMPTIONS):
//   * Maaş tablosu: src/modules/payroll/paytable.rules.js DEFAULT_PAY_LEVELS (kodun kendisi; canlı panel değeri farklı
//     olabilir → canlıda Finans → Maaş tablosundan doğrulanmalı).
//   * Davet primi: ajans priminin %5'i (agency_metrics.service.js referralBps 500; payouts.service.js:370). Ajans
//     primine DAHİL DEĞİL, ayrı ödeme → bir kez sayılır.
//   * Paket fiyatları: migrations/024 (7.000 = 42,99 TL; 70.500 = 429,99 TL), bayi: migrations/080 (480.000 = 2.500 TL).
//   * KDV %20 (fiyata dahil). PayTR %3,5 ve Play %15 VARSAYIMDIR: sözleşme oranı değil, doğrulanmalı (OPEN_RISKS).
//   * Bayi kanalında platformun aldığı tutar toptan fiyattır; bayinin son kullanıcıdan aldığı fark platform dışıdır
//     ("bayi payı" yalnız bilgi amaçlı gösterilir, platform gideri değildir).
//   * Diğer işletme giderleri (sunucu, personel, LiveKit) bilinmiyor → 0 alınır ve tabloda açıkça yazılır.
//   * En kötü durum: satılan Coin'in tamamı hediyeyle Elmasa döner ve Elmas en cömert (dolar başına en az Elmas isteyen)
//     seviyede maaşa çevrilir. Normal %60, iyimser %35 dönüşüm (önceki belgeyle aynı varsayım).
import { DEFAULT_PAY_LEVELS } from '../src/modules/payroll/paytable.rules.js';

const ASSUMPTIONS = {
  fx: [51, 52, 53, 55, 60],          // 1 USD = x TRY; 51 planlama tabanı (yönetim kararı), diğerleri stres
  vat: 0.20,
  referralShare: 0.05,
  otherOpsShare: 0,                  // bilinmiyor
  conversion: { en_kotu: 1.0, normal: 0.60, iyimser: 0.35 },
  channels: {
    web_paytr: { label: 'Web (PayTR) 7.000 Coin', coins: 7000, priceTry: 42.99, storeFee: 0, providerFee: 0.035, dealerRetailTry: null },
    play: { label: 'Google Play 7.000 Coin', coins: 7000, priceTry: 42.99, storeFee: 0.15, providerFee: 0, dealerRetailTry: null },
    dealer: { label: 'Bayi toptan 480.000 Coin', coins: 480000, priceTry: 2500, storeFee: 0, providerFee: 0, dealerRetailTry: 480000 / 7000 * 42.99 },
  },
  packagesUsd: [0.99, 4.99, 9.99],   // yalnız analiz: TL karşılığı; mevcut TL fiyatlar DEĞİŞMEZ
};

/** Dolar başına en az Elmas isteyen seviye (yayıncı + ajans + davet ayrı kalemler). */
export function worstLevel(levels = DEFAULT_PAY_LEVELS, referralShare = ASSUMPTIONS.referralShare) {
  let best = null;
  for (const l of levels) {
    const streamer = Math.max(Number(l.salary1Cents ?? 0), Number(l.salary2Cents ?? 0)) / 100;
    const agency = Number(l.agencyCents ?? 0) / 100;
    const referral = agency * referralShare;
    const pay = streamer + agency + referral;
    if (pay <= 0) continue;
    const perUsd = Number(l.diamonds) / pay;
    if (!best || perUsd < best.diamondsPerUsd) best = { level: l.level, diamonds: Number(l.diamonds), streamer, agency, referral, diamondsPerUsd: perUsd };
  }
  return best;
}

/** 1.000.000 Coin satışı için kanal kırılımı (USD). Tüm kalemler ayrı; hiçbiri iki kez düşülmez. */
export function channelLine(ch, fx, conv, w = worstLevel(), a = ASSUMPTIONS) {
  const grossTry = ch.priceTry / ch.coins * 1e6;
  const grossUsd = grossTry / fx;
  const vat = grossUsd - grossUsd / (1 + a.vat);
  const store = grossUsd * ch.storeFee;          // önceki belgeyle aynı kural: komisyon brüt üzerinden
  const provider = grossUsd * ch.providerFee;
  const netRevenue = grossUsd - vat - store - provider;
  const diamonds = 1e6 * conv;                   // 1 Coin = 1 Elmas (değişmez kural)
  const k = diamonds / w.diamonds;               // en cömert seviyenin kaç katı
  const streamer = k * w.streamer; const agency = k * w.agency; const referral = k * w.referral;
  const otherOps = grossUsd * a.otherOpsShare;
  const net = netRevenue - streamer - agency - referral - otherOps;
  const dealerShare = ch.dealerRetailTry ? (ch.dealerRetailTry / ch.coins * 1e6 - grossTry) / fx : 0;
  return { grossTry, grossUsd, vat, store, provider, netRevenue, streamer, agency, referral, otherOps, net, margin: netRevenue > 0 ? net / netRevenue : null, dealerShare };
}

/** Başa baş kur: en kötü durumda net = 0 olan TL/USD (üstündeki kurda zarar). */
export function breakEvenFx(ch, w = worstLevel(), a = ASSUMPTIONS) {
  const grossTry = ch.priceTry / ch.coins * 1e6;
  const keep = 1 / (1 + a.vat) - ch.storeFee - ch.providerFee - a.otherOpsShare; // gelirin kalan payı
  const payUsd = (1e6 / w.diamonds) * (w.streamer + w.agency + w.referral);
  return (grossTry * keep) / payUsd;
}

function build(a = ASSUMPTIONS) {
  const w = worstLevel();
  const out = { worst: w, channels: {}, packages: [] };
  for (const [key, ch] of Object.entries(a.channels)) {
    out.channels[key] = { label: ch.label, breakEvenFx: breakEvenFx(ch, w, a), rows: [] };
    for (const fx of a.fx) {
      for (const [scen, conv] of Object.entries(a.conversion)) out.channels[key].rows.push({ fx, scenario: scen, ...channelLine(ch, fx, conv, w, a) });
    }
  }
  for (const usd of a.packagesUsd) out.packages.push({ usd, tryAt: Object.fromEntries(a.fx.map((fx) => [fx, Math.round(usd * fx * 100) / 100])) });
  return out;
}

const f = (n, d = 0) => (n === null ? '—' : n.toLocaleString('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d }));
const pct = (n) => (n === null ? '—' : `%${f(n * 100, 1)}`);

function markdown(r, a = ASSUMPTIONS) {
  const L = [];
  const w = r.worst;
  L.push(`En cömert seviye (en kötü durum): L${w.level} — ${f(w.diamonds)} Elmas → yayıncı ${f(w.streamer, 2)} $ + ajans ${f(w.agency, 2)} $ + davet ${f(w.referral, 2)} $ (${f(w.diamondsPerUsd)} Elmas/$).`);
  L.push('');
  L.push('Tutarlar 1.000.000 Coin satışı başına USD. Diğer işletme gideri bilinmediği için 0 alındı (gerçek marj daha düşüktür).');
  for (const c of Object.values(r.channels)) {
    L.push('', `**${c.label}** — başa baş kur (en kötü durum): **${f(c.breakEvenFx, 1)} TL/$**`, '');
    L.push('| Kur | Senaryo | Brüt $ | KDV | Mağaza | Ödeme kur. | Net gelir | Yayıncı | Ajans | Davet | Net kâr | Marj | Bayi payı (bilgi) |');
    L.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
    for (const x of c.rows) {
      L.push(`| ${x.fx} | ${x.scenario} | ${f(x.grossUsd)} | ${f(x.vat)} | ${f(x.store)} | ${f(x.provider)} | ${f(x.netRevenue)} | ${f(x.streamer)} | ${f(x.agency)} | ${f(x.referral)} | ${f(x.net)} | ${pct(x.margin)} | ${x.dealerShare ? f(x.dealerShare) : '—'} |`);
    }
  }
  L.push('', '**USD paket referansları (yalnız analiz; mevcut TL fiyatlar değişmez):**', '');
  L.push(`| USD | ${a.fx.map((x) => `@${x}`).join(' | ')} |`);
  L.push(`|---|${a.fx.map(() => '---').join('|')}|`);
  for (const p of r.packages) L.push(`| ${f(p.usd, 2)} $ | ${a.fx.map((x) => `${f(p.tryAt[x], 2)} TL`).join(' | ')} |`);
  return L.join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const r = build();
  console.log(process.argv.includes('--json') ? JSON.stringify(r, null, 2) : markdown(r));
}
