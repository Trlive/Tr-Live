// Ekranda yazan maaş = gerçekten ödenen maaş. Buradaki işlevler hesaba girmez; yalnız doğru tutarı ve nedenini gösterir.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PAY_LEVELS as L, evaluatePay, evaluateSimplePay, methodChoice, paidCents, paidColumn } from '../src/modules/payroll/paytable.rules.js';
import { hostStatementJson } from '../src/modules/wallet/payouts.service.js';

const H = 3600; const one = L[0];
const OK = { seconds: 80 * H, validDays: 22, gameSeconds: 0, diamonds: one.diamonds, balance: one.diamonds };

test('gösterilen sütun: ay sonu elmas kuralı iki tarafta, ay içi maaş kuralı yalnız sesli tarafta tam maaş (Maaş 2) öder', () => {
  const both = (s) => [paidColumn(s), paidColumn(s, 'video')];
  assert.deepEqual(both({}), [1, 1]);
  assert.deepEqual(both({ instantSalaryEnabled: true }), [2, 1]);
  assert.deepEqual(both({ monthEndDiamondConvert: true }), [2, 2]);
  assert.deepEqual(both({ monthEndDiamondConvert: true, instantSalaryEnabled: true }), [2, 2]);
  assert.equal(paidCents(one, { monthEndDiamondConvert: true }), one.salary2Cents); assert.equal(paidCents(one, {}), one.salary1Cents);
});

test('gösterilen tutar, şartları tam olan yayıncıya hesaplanan maaşla aynıdır', () => {
  for (const s of [{ monthEndDiamondConvert: true, instantSalaryEnabled: true }, { instantSalaryEnabled: true }]) {
    const settings = { ...s, allowBalanceMethod: true, instantSalaryBps: 5000, penaltyBps: 5000 };
    assert.equal(evaluateSimplePay({ levels: L, metrics: OK, settings }).salaryCents, paidCents(one, settings));
  }
  const settings = { monthEndDiamondConvert: true, allowBalanceMethod: true, penaltyBps: 5000 };
  assert.equal(evaluatePay({ levels: L, metrics: OK, settings }).salaryCents, paidCents(one, settings, 'video'));
});

test('yöntem seçimi yalnız sonucu değiştirdiği zaman sorulur', () => {
  assert.equal(methodChoice({}), true); assert.equal(methodChoice({ allowBalanceMethod: false }), false);
  assert.equal(methodChoice({ allowBalanceMethod: true, monthEndDiamondConvert: true }), false);
});

test('elması seviyeye yeten ama bir kısmını bozduran yayıncıya neden yazılır', () => {
  const settings = { monthEndDiamondConvert: true, instantSalaryEnabled: true, allowBalanceMethod: true, instantSalaryBps: 5000, penaltyBps: 5000 };
  const spent = { ...OK, balance: one.diamonds - 1n }; const few = { ...OK, diamonds: one.diamonds - 1n, balance: 0n };
  for (const ev of [evaluateSimplePay, evaluatePay]) {
    assert.equal(ev({ levels: L, metrics: OK, settings }).balanceShort, false);
    const x = ev({ levels: L, metrics: spent, settings }); assert.deepEqual([x.balanceShort, x.salaryCents], [true, 0n], 'maaş hesabı değişmez, yalnız neden yazılır');
    assert.equal(ev({ levels: L, metrics: few, settings }).balanceShort, false, 'kotası dolmayana bu neden yazılmaz');
    assert.equal(ev({ levels: L, metrics: spent, settings: { ...settings, monthEndDiamondConvert: false } }).balanceShort, false);
  }
});

test('kapanan dönemin özeti: görüntülü yayın maaşı ve Coin\'e çevrilen elmas da görünür; eski kayıtta boş kalır', () => {
  const row = { id: 'x', period_key: '2026-12', diamonds: 10n, base_salary_cents: 0, salary_cents: 7600 };
  const old = hostStatementJson(row); assert.equal(old.video, null); assert.deepEqual([old.convertedDiamonds, old.convertedCoins], ['0', '0']);
  const v = hostStatementJson({ ...row, video_level: 6, video_diamonds: '1649787', video_cents: '7600', converted_diamonds: '49787', converted_coins: '9957' });
  assert.deepEqual(v.video, { level: 6, diamonds: '1649787', cents: '7600' }); assert.deepEqual([v.convertedDiamonds, v.convertedCoins], ['49787', '9957']);
});
