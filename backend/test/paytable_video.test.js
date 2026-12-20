import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateVideoPay, evaluatePay, DEFAULT_PAY_LEVELS } from '../src/modules/payroll/paytable.rules.js';
import { evaluateHost, videoRules } from '../src/modules/payroll/agency_metrics.service.js';
import { validateAgencyConfig } from '../src/modules/agencies/agency.constants.js';

const L = DEFAULT_PAY_LEVELS;
const l1 = L[0]; const l2 = L[1];
const H = 3600;
const full = { seconds: l2.hours * H, validDays: l2.days, gameSeconds: 0 };

test('görüntülü maaş: yalnızca Yöntem 1; bakiye yöntemi uygulanmaz', () => {
  const e = evaluateVideoPay({ levels: L, metrics: { ...full, diamonds: l2.diamonds, balance: 999999999999n } });
  assert.equal(e.level.level, 2);
  assert.equal(e.salaryCents, l2.salary1Cents);
  assert.equal(e.method, 1);
  assert.equal(e.level2, null);
  assert.equal(e.consume, 0n);
  assert.equal(e.shortfall, false);
});

test('görüntülü maaş: şart tutmayan seviye — kural kapalıyken ödenmez, açıkken kesintili ödenir', () => {
  const m = { seconds: (l2.hours - 5) * H, validDays: l2.days, gameSeconds: 0, diamonds: l2.diamonds };
  const strict = evaluateVideoPay({ levels: L, metrics: m });
  assert.equal(strict.salaryCents, 0n);
  assert.equal(strict.blocked.level, 2);
  assert.ok(strict.blockedBy.includes('hours'));
  const half = evaluateVideoPay({ levels: L, metrics: m, video: { shortfallCutBps: 5000 } });
  assert.equal(half.salaryCents, l2.salary1Cents / 2n);
  assert.equal(half.shortfall, true);
  assert.equal(half.level.level, 2);
  assert.equal(evaluateVideoPay({ levels: L, metrics: m, video: { shortfallCutBps: 10000 } }).salaryCents, 0n, '%100 kesinti = ödeme yok');
  assert.equal(evaluateVideoPay({ levels: L, metrics: m, video: { shortfallCutBps: 99999 } }).salaryCents, 0n, 'oran 10000 ile sınırlanır');
  // Şartı tutan daha düşük seviyenin maaşı daha yüksekse o ödenir (kesinti kuralı maaşı düşürmez).
  const lowCut = evaluateVideoPay({ levels: L, metrics: { seconds: l1.hours * H, validDays: l1.days, gameSeconds: 0, diamonds: L[2].diamonds }, video: { shortfallCutBps: 9000 } });
  const met = evaluatePay({ levels: L, metrics: { seconds: l1.hours * H, validDays: l1.days, gameSeconds: 0, diamonds: L[2].diamonds, balance: 0n }, settings: { allowBalanceMethod: false }, pref: 1 });
  assert.ok(lowCut.salaryCents >= met.salaryCents);
  // Etkinlik cezası kesintili ödemeye de uygulanır.
  const ev = evaluateVideoPay({ levels: L, metrics: m, settings: { requireOfficialEvents: true, penaltyBps: 5000 }, video: { shortfallCutBps: 5000 }, eventsOk: false });
  assert.equal(ev.salaryCents, l2.salary1Cents / 4n);
});

test('yayıncı maaşı: sesli + görüntülü ayrı hesaplanıp toplanır; kapalıyken tek havuz', () => {
  const m = {
    seconds: 2 * l2.hours * H, validDays: l2.days, gameSeconds: 0, diamonds: l1.diamonds + l2.diamonds,
    audio: { seconds: l2.hours * H, validDays: l2.days, diamonds: l1.diamonds },
    video: { seconds: l2.hours * H, validDays: l2.days, diamonds: l2.diamonds },
  };
  const cfg = { levels: L, videoLevels: L, settings: { splitByRoomType: true, allowBalanceMethod: true } };
  const e = evaluateHost(cfg, m, { pref: 1 });
  assert.equal(e.split, true);
  assert.equal(e.audioCents, l1.salary1Cents);
  assert.equal(e.videoCents, l2.salary1Cents);
  assert.equal(e.salaryCents, l1.salary1Cents + l2.salary1Cents);
  assert.equal(e.level.level, 1, 'üst düzey seviye sesli taraftır');
  assert.equal(e.video.level.level, 2);
  // Görüntülü tablo farklıysa görüntülü taraf o tablodan hesaplanır.
  const vL = L.map((l) => ({ ...l, salary1Cents: l.salary1Cents * 3n }));
  assert.equal(evaluateHost({ ...cfg, videoLevels: vL }, m, { pref: 1 }).videoCents, l2.salary1Cents * 3n);
  // Bakiye yöntemi yalnızca sesli tarafta: bakiye çok yüksekse sesli Yöntem 2, görüntülü yine Yöntem 1.
  const big = evaluateHost(cfg, m, { pref: 0, balance: L[5].diamonds });
  assert.equal(big.method, 2);
  assert.equal(big.video.method, 1);
  assert.equal(big.consume, L[5].diamonds);
  assert.equal(big.salaryCents, big.audioCents + big.videoCents);
  // Ayrı hesap kapalı: toplam elmas sesli tablodan, görüntülü yok.
  const off = evaluateHost({ ...cfg, settings: { ...cfg.settings, splitByRoomType: false } }, m, { pref: 1 });
  assert.equal(off.split, false);
  assert.equal(off.video, null);
  assert.equal(off.videoCents, 0n);
  const whole = evaluatePay({ levels: L, metrics: { seconds: m.seconds, validDays: m.validDays, gameSeconds: 0, diamonds: m.diamonds, balance: 0n }, settings: cfg.settings, pref: 1 });
  assert.equal(off.salaryCents, whole.salaryCents);
});

test('görüntülü ayarları: varsayılanlar ve doğrulama', () => {
  assert.deepEqual(videoRules({}), { dailyCapMinutes: 0, minSessionMinutes: 0, shortfallCutBps: 0 });
  assert.deepEqual(videoRules({ videoDailyCapMinutes: 120, videoMinSessionMinutes: 30, videoShortfallCutBps: 5000 }), { dailyCapMinutes: 120, minSessionMinutes: 30, shortfallCutBps: 5000 });
  const ok = validateAgencyConfig({ settings: { splitByRoomType: false, videoDailyCapMinutes: 120, videoMinSessionMinutes: 30, videoShortfallCutBps: 5000 } });
  assert.deepEqual(ok.settings, { splitByRoomType: false, videoDailyCapMinutes: 120, videoMinSessionMinutes: 30, videoShortfallCutBps: 5000 });
  for (const bad of [{ splitByRoomType: 'evet' }, { videoDailyCapMinutes: 1441 }, { videoDailyCapMinutes: -1 }, { videoMinSessionMinutes: 1.5 }, { videoShortfallCutBps: 10001 }]) {
    assert.throws(() => validateAgencyConfig({ settings: bad }), undefined, JSON.stringify(bad));
  }
});

// v2.187.0: ay sonu elmas kuralı (varsayılan AÇIK) görüntülü maaşı sıfırlıyordu (Yöntem 1 kapalı, bakiye 0 veriliyordu).
test('görüntülü maaş — ay sonu kuralı: kota bakiyeden düşülerek yüksek sütun ödenir', () => {
  const lv = L[9];
  // Tablonun gün/saat şartları seviyeye göre azalıp artabilir: alt seviyelere de yetecek süre verilir.
  const met = { seconds: 80 * H, validDays: 22, gameSeconds: 0, diamonds: lv.diamonds };
  const conv = { monthEndDiamondConvert: true };
  const e = evaluateVideoPay({ levels: L, metrics: met, settings: conv, balance: lv.diamonds });
  assert.equal(e.level.level, lv.level);
  assert.equal(e.salaryCents, lv.salary2Cents, 'sesli taraftaki gibi Yöntem 2');
  assert.equal(e.method, 2);
  assert.equal(e.consume, lv.diamonds, 'kota kadar elmas düşülür');
  assert.equal(e.shortfall, false);
  assert.equal(e.blocked, null, 'şartları tam olan yayıncı "şart eksik" görünmez');
  // Önizleme (bakiye verilmedi): bakiye sınırı yok.
  assert.equal(evaluateVideoPay({ levels: L, metrics: met, settings: conv }).salaryCents, lv.salary2Cents);
  // Kesinti oranı şartları tamam olan yayıncıyı kesmez.
  assert.equal(evaluateVideoPay({ levels: L, metrics: met, settings: conv, video: { shortfallCutBps: 4000 }, balance: lv.diamonds }).salaryCents, lv.salary2Cents);
  // Bakiye bozdurulduysa yalnızca kalanın karşıladığı seviye; bakiye yoksa maaş yok.
  const less = evaluateVideoPay({ levels: L, metrics: met, settings: conv, balance: L[8].diamonds });
  assert.equal(less.level.level, L[8].level);
  assert.equal(less.consume, L[8].diamonds);
  const none = evaluateVideoPay({ levels: L, metrics: met, settings: conv, balance: 0n });
  assert.equal(none.salaryCents, 0n);
  assert.equal(none.consume, 0n);
  // Bakiye dönem elmasından fazla olsa da dönem elmasını aşan seviye ödenmez.
  assert.equal(evaluateVideoPay({ levels: L, metrics: met, settings: conv, balance: L[20].diamonds }).level.level, lv.level);
});

test('görüntülü maaş — ay sonu kuralı: şart eksikse kesinti oranı yüksek sütuna uygulanır', () => {
  const lv = L[1];
  const m = { seconds: (lv.hours - 5) * H, validDays: lv.days, gameSeconds: 0, diamonds: lv.diamonds };
  const conv = { monthEndDiamondConvert: true };
  const strict = evaluateVideoPay({ levels: L, metrics: m, settings: conv, balance: lv.diamonds });
  assert.equal(strict.salaryCents, 0n);
  assert.equal(strict.consume, 0n, 'ödenmeyen maaş için elmas düşülmez');
  assert.equal(strict.blocked.level, lv.level);
  assert.ok(strict.blockedBy.includes('hours'));
  const half = evaluateVideoPay({ levels: L, metrics: m, settings: conv, video: { shortfallCutBps: 5000 }, balance: lv.diamonds });
  assert.equal(half.salaryCents, lv.salary2Cents / 2n);
  assert.equal(half.shortfall, true);
  assert.equal(half.consume, lv.diamonds);
});

test('yayıncı maaşı — ay sonu kuralı: önce sesli kota, kalan bakiyeden görüntülü; aynı elmas iki kez sayılmaz', () => {
  const a = L[4]; const v = L[9];
  const m = {
    seconds: 160 * H, validDays: 22, gameSeconds: 0, diamonds: a.diamonds + v.diamonds,
    audio: { seconds: 80 * H, validDays: 22, diamonds: a.diamonds },
    video: { seconds: 80 * H, validDays: 22, diamonds: v.diamonds },
  };
  const cfg = { levels: L, videoLevels: L, settings: { splitByRoomType: true, monthEndDiamondConvert: true } };
  const e = evaluateHost(cfg, m, { balance: a.diamonds + v.diamonds });
  assert.equal(e.audioCents, a.salary2Cents);
  assert.equal(e.videoCents, v.salary2Cents);
  assert.equal(e.salaryCents, a.salary2Cents + v.salary2Cents);
  assert.equal(e.consume, a.diamonds, 'consume yalnız sesli kota (avans hesabı buna dayanır)');
  assert.equal(e.videoConsume, v.diamonds);
  // Bakiye ikisine yetmiyorsa: sesli önce, görüntülü kalanla; toplam düşüm bakiyeyi aşmaz.
  const short = evaluateHost(cfg, m, { balance: a.diamonds + L[7].diamonds });
  assert.equal(short.consume, a.diamonds);
  assert.equal(short.video.level.level, L[7].level);
  assert.ok(short.consume + short.videoConsume <= a.diamonds + L[7].diamonds);
  // Bakiye yok: hiçbir taraf ödenmez.
  const zero = evaluateHost(cfg, m, { balance: 0n });
  assert.equal(zero.salaryCents, 0n);
  assert.equal(zero.videoConsume, 0n);
  // Görüntülü tablo farklıysa (ör. 1,5 kat) görüntülü taraf o tablodan.
  const vL = L.map((l) => ({ ...l, salary2Cents: (l.salary2Cents * 3n) / 2n }));
  assert.equal(evaluateHost({ ...cfg, videoLevels: vL }, m, { balance: a.diamonds + v.diamonds }).videoCents, (v.salary2Cents * 3n) / 2n);
});
