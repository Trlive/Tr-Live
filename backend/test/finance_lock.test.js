// Beta finans kilidi kuralları (veritabanı gerektirmez).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIN_OPS, lockStateOf, lockReason, statementOp } from '../src/modules/finance/finance_lock.service.js';

const open = Object.fromEntries(Object.values(FIN_OPS).map((d) => [d.key, true]));

test('acil kilit bütün alt ayarları ezer', () => {
  const s = lockStateOf({ ...open, financial_lock: true, beta_test_mode: false });
  assert.ok(Object.values(s.ops).every((v) => v === false));
  assert.match(lockReason(s, 'purchase'), /acil kilit/);
});

test('beta modu bütün gerçek para işlemlerini kapatır', () => {
  const s = lockStateOf({ ...open, financial_lock: false, beta_test_mode: true });
  assert.ok(Object.values(s.ops).every((v) => v === false));
  assert.match(lockReason(s, 'withdraw'), /Beta/);
});

test('kilit ve beta kapalıyken yalnız kapatılan işlem durur', () => {
  const s = lockStateOf({ ...open, financial_lock: false, beta_test_mode: false, fin_withdraw: false });
  assert.equal(s.ops.withdraw, false);
  assert.equal(s.ops.purchase, true);
  assert.match(lockReason(s, 'withdraw'), /şu anda kapalı/);
});

test('eksik anahtar açık sayılır, kilit anahtarı yoksa kilitli değildir', () => {
  const s = lockStateOf({});
  assert.equal(s.locked, false);
  assert.ok(Object.values(s.ops).every((v) => v === true));
});

test('7 işlem tanımlı ve hakediş türü doğru kapıya gider', () => {
  assert.deepEqual(Object.keys(FIN_OPS).sort(), ['agency_payout', 'bean_convert', 'coin_sale', 'dealer_payout', 'payroll', 'purchase', 'withdraw']);
  assert.equal(statementOp('host'), 'payroll');
  assert.equal(statementOp('agency'), 'agency_payout');
});
