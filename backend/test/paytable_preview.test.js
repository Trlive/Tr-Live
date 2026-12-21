// Maaş tablosu geri dönüş önizlemesi (paytable.rules.js paybackPreview) — saf hesap, veritabanı yok.
// MAAS_COIN_CIZELGESI.md'nin Kasım 2026 sürümündeki (git geçmişinde) iki iddia koddaki gerçek tabloyla yeniden hesaplanır
// (güncel Plan A / Plan B testleri: pay_presets.test.js):
//  - bugünkü (varsayılan, göç 047) tabloda bayi fiyatıyla kullanıcının ödediğinin %67–78'i yayıncı + ajansa döner,
//  - önerilen tabloda bu oran seviye 1–5 ≈ %50, 6–15 ≈ %55, 16–24 ≈ %60 olur.
// Hiçbir oran değiştirilmez: önizleme yalnız hesaplar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PAY_LEVELS, paybackPreview } from '../src/modules/payroll/paytable.rules.js';

const M = 1_000_000;
// Belge §3 önerilen tablo: [elmas (milyon), Yöntem 1 $, Yöntem 2 $, ajans primi $]
const PROPOSED_RAW = [
  [0.2, 6, 10, 2], [0.3, 8, 14, 4], [0.5, 14, 24, 6], [0.8, 23, 38, 10], [1.2, 35, 58, 15], [1.6, 52, 86, 21],
  [2.2, 71, 118, 29], [2.8, 90, 150, 37], [3.6, 115, 192, 48], [5, 160, 266, 67], [6.25, 200, 334, 83], [7.5, 240, 400, 100],
  [10, 320, 534, 133], [12.5, 400, 666, 167], [15, 480, 800, 200], [20, 698, 1164, 291], [25, 872, 1454, 364], [30, 1048, 1746, 436],
  [35, 1222, 2036, 509], [40, 1396, 2327, 582], [45, 1571, 2618, 655], [50, 1745, 2909, 727], [75, 2618, 4364, 1091], [100, 3491, 5818, 1455],
];
const PROPOSED = PROPOSED_RAW.map(([d, s1, s2, ag], i) => ({
  level: i + 1, diamonds: BigInt(Math.round(d * M)), salary1Cents: BigInt(s1 * 100), salary2Cents: BigInt(s2 * 100), agencyCents: BigInt(ag * 100),
}));
// Belgedeki bayi fiyatı: 480.000 Coin = 2.500 TL, 1 $ ≈ 43 TL → 58,14 $.
const DEALER_43 = { coins: 480000n, priceCents: 5814n };

test('bugünkü tablo: bayi fiyatıyla geri dönüş %67–78 (belgedeki iddia kodla doğrulanır)', () => {
  const { summary, rows } = paybackPreview(DEFAULT_PAY_LEVELS, DEALER_43);
  assert.equal(rows.length, 44);
  assert.ok(summary.minBps >= 6700 && summary.minBps < 6800, `en düşük ${summary.minBps}`);
  assert.ok(summary.maxBps >= 7700 && summary.maxBps < 7800, `en yüksek ${summary.maxBps}`);
  // Seviye 1: 200.000 elmas = 24,22 $ ödeme; yayıncı 15 $ (Yöntem 2) + ajans 2 $ = 17 $ → ≈ %70.
  const l1 = rows[0];
  assert.equal(l1.grossCents, 2422n);
  assert.equal(l1.payoutCents, 1700n);
  assert.equal(l1.payoutBps, 7018);
  assert.ok(l1.method1Bps < l1.method2Bps, 'Yöntem 1 sütunu daha düşük öder');
});

test('önerilen tablo: kademeli %50 / %55 / %60', () => {
  const { rows, summary } = paybackPreview(PROPOSED, DEALER_43);
  const band = (from, to, target) => {
    for (const r of rows.filter((x) => x.level >= from && x.level <= to)) {
      assert.ok(Math.abs(r.payoutBps - target) <= 150, `seviye ${r.level}: ${r.payoutBps} (hedef ${target})`);
    }
  };
  band(1, 5, 5000); band(6, 15, 5500); band(16, 24, 6000);
  const cur = paybackPreview(DEFAULT_PAY_LEVELS, DEALER_43).summary;
  assert.ok(summary.maxBps < cur.minBps, 'önerilen tablonun en kötüsü bugünkünün en iyisinden düşük');
});

test('mağaza payı ve bayi bonusu oranı yükseltir (platformun net geliri azalır)', () => {
  const base = paybackPreview(DEFAULT_PAY_LEVELS, DEALER_43).summary;
  const withFee = paybackPreview(DEFAULT_PAY_LEVELS, { ...DEALER_43, storeFeeBps: 1500 }).summary;
  assert.ok(withFee.minBps > base.minBps && withFee.maxBps > base.maxBps);
  // %15 pay: oran ≈ 1 / 0,85 kat.
  assert.ok(Math.abs(withFee.maxBps - base.maxBps / 0.85) < 5, `${withFee.maxBps} ~ ${base.maxBps / 0.85}`);
  // Aynı paraya %6 kademe bonusu: kullanıcı aynı elması daha ucuza alır → oran yükselir.
  const tier = paybackPreview(DEFAULT_PAY_LEVELS, { coins: 508800n, priceCents: 5814n }).summary;
  assert.ok(tier.maxBps > base.maxBps);
});

test('önizleme girdiyi değiştirmez; geçersiz senaryo 400', () => {
  const copy = PROPOSED.map((l) => ({ ...l }));
  paybackPreview(PROPOSED, DEALER_43);
  assert.deepEqual(PROPOSED, copy);
  assert.throws(() => paybackPreview(PROPOSED, { coins: 0n, priceCents: 100n }), (e) => e.status === 400);
  assert.throws(() => paybackPreview(PROPOSED, { coins: 100n, priceCents: 0n }), (e) => e.status === 400);
  // Ödemesi olmayan seviye: oran 0; sıralama seviyeye göre.
  const r = paybackPreview([{ level: 2, diamonds: 2000n, salary1Cents: 0n, salary2Cents: 0n, agencyCents: 0n },
    { level: 1, diamonds: 1000n, salary1Cents: 100n, salary2Cents: 0n, agencyCents: 0n }], { coins: 1000n, priceCents: 100n });
  assert.deepEqual(r.rows.map((x) => x.level), [1, 2]);
  assert.equal(r.rows[1].payoutBps, 0);
  assert.equal(r.rows[0].payoutBps, 10000, '1.000 Coin = 1 $; maaş 1 $ → %100');
});
