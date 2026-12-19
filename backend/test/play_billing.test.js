import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { accountTag, judgePurchase, serviceJwt, parseServiceAccount, PRODUCT_RE, TOKEN_RE } from '../src/modules/payments/play_billing.rules.js';

test('hesap etiketi: kullanıcıya özgü, 64 karakter, ham kimliği içermez', () => {
  const a = accountTag('11111111-1111-1111-1111-111111111111');
  assert.equal(a.length, 64);
  assert.notEqual(a, accountTag('22222222-2222-2222-2222-222222222222'));
  assert.ok(!a.includes('1111-'));
});

test('satın alma değerlendirmesi: durum, hesap, adet', () => {
  const u = 'u1';
  assert.deepEqual(judgePurchase({ purchaseState: 0, orderId: 'GPA.1', obfuscatedExternalAccountId: accountTag(u) }, u),
    { ok: true, quantity: 1, orderId: 'GPA.1', alreadyConsumed: false, regionCode: null });
  assert.equal(judgePurchase({ purchaseState: 0, regionCode: 'AZ' }, u).regionCode, 'AZ', 'Play satın alma ülkesi (G1 sinyali)');
  assert.equal(judgePurchase({ purchaseState: 0, regionCode: 'az1' }, u).regionCode, null, 'biçimsiz ülke kodu alınmaz');
  assert.equal(judgePurchase({ purchaseState: 2 }, u).code, 'pending');
  assert.equal(judgePurchase({ purchaseState: 1 }, u).code, 'cancelled');
  assert.equal(judgePurchase({ purchaseState: 0, obfuscatedExternalAccountId: accountTag('baska') }, u).code, 'wrong_account');
  assert.equal(judgePurchase({ purchaseState: 0, quantity: 3, consumptionState: 1 }, u).quantity, 3);
  assert.equal(judgePurchase({ purchaseState: 0, quantity: 3, consumptionState: 1 }, u).alreadyConsumed, true);
  assert.equal(judgePurchase(null, u).ok, false);
});

test('servis hesabı: JSON ya da base64 okunur; JWT imzası doğrulanır', () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const sa = { client_email: 'x@y.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
  assert.equal(parseServiceAccount(JSON.stringify(sa)).client_email, sa.client_email);
  assert.equal(parseServiceAccount(Buffer.from(JSON.stringify(sa)).toString('base64')).client_email, sa.client_email);
  assert.equal(parseServiceAccount('bozuk'), null);
  assert.equal(parseServiceAccount(''), null);
  const jwt = serviceJwt(sa, 1000);
  const [h, b, sig] = jwt.split('.');
  assert.ok(crypto.createVerify('RSA-SHA256').update(`${h}.${b}`).verify(publicKey, Buffer.from(sig, 'base64url')));
  const body = JSON.parse(Buffer.from(b, 'base64url').toString());
  assert.equal(body.iss, sa.client_email);
  assert.equal(body.exp, 4600);
  assert.match(body.scope, /androidpublisher/);
});

test('ürün kimliği ve jeton biçimi', () => {
  assert.ok(PRODUCT_RE.test('coins_7000'));
  assert.ok(!PRODUCT_RE.test('Coins 7000'));
  assert.ok(TOKEN_RE.test('abcDEF123.-_:'.repeat(3)));
  assert.ok(!TOKEN_RE.test('kisa'));
});
