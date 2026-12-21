// Önerilen maaş tarifeleri (payroll/pay_presets.js) — saf hesap, veritabanı yok.
// Doğrulanan: kotayla artan pay, görüntülü = sesli × 1,5 (tavanlı), kotalar / şartlar / ödüller aynen kalır,
// tablo panelin kayıt doğrulamasından geçer, Coin ↔ dolar döngüsü açılmaz. Hiçbir tablo yazılmaz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PAY_LEVELS, cheapestDiamondsPerUsd, payLevelJson, salaryLoopError, validatePayLevels,
} from '../src/modules/payroll/paytable.rules.js';
import {
  FROM_DIAMONDS, PAY_PLANS, PLAN_DIAMONDS_PER_USD, TO_DIAMONDS, payoutBps, presetLevels, videoShareBps, voiceShareBps,
} from '../src/modules/payroll/pay_presets.js';

const PLANS = Object.values(PAY_PLANS);
const KEEP = ['level', 'days', 'hours', 'gameHours', 'diamonds', 'vipLevel', 'vipDays', 'badge', 'specialIdDays', 'specialIdCount'];

test('pay kotayla artar, uçlarda plan değerleri', () => {
  for (const p of PLANS) {
    assert.equal(voiceShareBps(p, FROM_DIAMONDS), p.voiceFromBps);
    assert.equal(voiceShareBps(p, 1n), p.voiceFromBps, 'en düşük kotanın altı da en düşük pay');
    assert.equal(voiceShareBps(p, TO_DIAMONDS), p.voiceToBps);
    assert.equal(voiceShareBps(p, TO_DIAMONDS * 30n), p.voiceToBps, 'üst sınırın üstü tavanda kalır');
    let prev = 0;
    for (const l of DEFAULT_PAY_LEVELS) {
      const s = voiceShareBps(p, l.diamonds);
      assert.ok(s >= prev && s >= p.voiceFromBps && s <= p.voiceToBps, `${p.key} L${l.level}: ${s}`);
      prev = s;
    }
  }
});

test('görüntülü pay = sesli × 1,5, tavanı aşmaz', () => {
  for (const p of PLANS) {
    assert.equal(videoShareBps(p, FROM_DIAMONDS), Math.round(p.voiceFromBps * 1.5), 'düşük kotada tam 1,5 kat');
    assert.equal(videoShareBps(p, TO_DIAMONDS), p.videoCapBps, 'yüksek kotada tavan');
    for (const l of DEFAULT_PAY_LEVELS) {
      const v = videoShareBps(p, l.diamonds); const a = voiceShareBps(p, l.diamonds);
      assert.ok(v > a && v <= p.videoCapBps && v <= Math.round(a * 1.5), `${p.key} L${l.level}: ${a} → ${v}`);
    }
  }
});

test('hazır tablo kotaları, şartları ve ödülleri değiştirmez; tutarlar tam dolar', () => {
  for (const p of PLANS) {
    for (const kind of ['audio', 'video']) {
      const out = presetLevels(DEFAULT_PAY_LEVELS, p, kind);
      assert.equal(out.length, DEFAULT_PAY_LEVELS.length);
      let prev = -1n;
      out.forEach((l, i) => {
        const base = DEFAULT_PAY_LEVELS[i];
        for (const k of KEEP) assert.deepEqual(l[k], base[k], `${p.key}/${kind} L${l.level} ${k}`);
        for (const k of ['salary1Cents', 'salary2Cents', 'agencyCents']) {
          assert.equal(typeof l[k], 'bigint');
          assert.equal(l[k] % 100n, 0n, `${k} tam dolar`);
        }
        assert.ok(l.salary1Cents <= l.salary2Cents, 'Maaş 1 ≤ Maaş 2');
        assert.ok(l.salary2Cents >= prev, `L${l.level} maaşı bir öncekinden düşük değil`);
        prev = l.salary2Cents;
      });
    }
  }
});

test('görüntülü maaş her seviyede sesliden yüksek; seviye 1 ≈ 1,5 kat', () => {
  for (const p of PLANS) {
    const a = presetLevels(DEFAULT_PAY_LEVELS, p, 'audio'); const v = presetLevels(DEFAULT_PAY_LEVELS, p, 'video');
    a.forEach((l, i) => assert.ok(v[i].salary2Cents > l.salary2Cents, `${p.key} L${l.level}`));
    const r = Number(v[0].salary2Cents) / Number(a[0].salary2Cents);
    assert.ok(r >= 1.4 && r <= 1.65, `${p.key} L1 oran ${r}`);
    assert.deepEqual(a.map((l) => l.agencyCents), v.map((l) => l.agencyCents), 'ajans primi iki tabloda aynı');
  }
});

test('panel kaydı: JSON → validatePayLevels aynı tabloyu verir', () => {
  for (const p of PLANS) {
    for (const kind of ['audio', 'video']) {
      const out = presetLevels(DEFAULT_PAY_LEVELS, p, kind);
      const back = validatePayLevels(JSON.parse(JSON.stringify(out.map(payLevelJson))));
      assert.deepEqual(back, out.map((l) => ({ ...l })));
    }
  }
});

test('ödeme oranı net değerin %40–80 bandında (bugünkü tablo ≈ %86–99)', () => {
  const band = { A: { audio: [3900, 6500], video: [5900, 7500] }, B: { audio: [4400, 7000], video: [6400, 8000] } };
  for (const p of PLANS) {
    for (const kind of ['audio', 'video']) {
      const [lo, hi] = band[p.key][kind];
      for (const l of presetLevels(DEFAULT_PAY_LEVELS, p, kind)) {
        const bps = payoutBps(l);
        assert.ok(bps >= lo && bps <= hi, `${p.key}/${kind} L${l.level}: ${bps}`);
      }
    }
  }
  const now = DEFAULT_PAY_LEVELS.map((l) => payoutBps(l));
  assert.ok(Math.min(...now) >= 8500 && Math.max(...now) <= 9900, `bugünkü ${Math.min(...now)}–${Math.max(...now)}`);
});

test('Coin ↔ dolar döngüsü açılmaz (bugünkü 4.000, önerilen 8.000 kendine / 9.000 bayiye kur)', () => {
  const RATES = [4000, 8000, 9000];
  for (const p of PLANS) {
    const per = cheapestDiamondsPerUsd(presetLevels(DEFAULT_PAY_LEVELS, p, 'audio'), presetLevels(DEFAULT_PAY_LEVELS, p, 'video'));
    assert.ok(per > PLAN_DIAMONDS_PER_USD, `${p.key}: 1$ = ${per} elmas, net değerin üstünde`);
    for (const rate of RATES) assert.equal(salaryLoopError({ coinsPerUsd: rate, diamondsPerUsd: per }), null, `${p.key} kur ${rate}`);
  }
  // Kurlar tablo değişmeden önce girilse de döngü açılmaz: bugünkü tablonun sınırı da önerilen kurların üstünde.
  const nowPer = cheapestDiamondsPerUsd(DEFAULT_PAY_LEVELS);
  for (const rate of RATES) assert.equal(salaryLoopError({ coinsPerUsd: rate, diamondsPerUsd: nowPer }), null, `bugünkü tablo (1$ = ${nowPer} elmas) kur ${rate}`);
});

test('bilinmeyen tarife reddedilir', () => {
  assert.throws(() => presetLevels(DEFAULT_PAY_LEVELS, undefined), /Bilinmeyen tarife/);
});
