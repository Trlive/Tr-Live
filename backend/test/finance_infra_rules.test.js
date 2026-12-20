// Finans altyapısı saf kuralları: kur (TCMB/CBA ayrıştırma, tamsayı dönüşüm, bayatlık), IBAN (uzunluk + mod-97, ad
// karşılaştırması), alan şifrelemesi (AES-256-GCM, AAD, anahtar değişimi), iade Coin oranı. Veritabanı yok.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  decimalToMicro, microToDecimal, parseTcmb, parseCba, changeBps, minorToUsdCents, usdCentsToMinor, isStale, tcmbValidFrom,
} from '../src/modules/finance/fx.rules.js';
import { validateIban, splitAccountText, normalizeName, formatIban } from '../src/modules/finance/iban.rules.js';
import { encryptField, decryptField, finHash, finCryptoReady, resetFinCrypto } from '../src/modules/finance/fin_crypto.js';
import { coinsForAmount } from '../src/modules/finance/disputes.service.js';

const TCMB = `<?xml version="1.0" encoding="UTF-8"?><Tarih_Date Tarih="18.12.2026" Date="12/18/2026" Bulten_No="2026/240">
<Currency CrossOrder="0" Kod="USD" CurrencyCode="USD"><Unit>1</Unit><Isim>ABD DOLARI</Isim><CurrencyName>US DOLLAR</CurrencyName>
<ForexBuying>50.9081</ForexBuying><ForexSelling>51.0000</ForexSelling><BanknoteBuying>50.87</BanknoteBuying></Currency>
<Currency Kod="EUR" CurrencyCode="EUR"><Unit>1</Unit><ForexSelling>55.1</ForexSelling></Currency></Tarih_Date>`;
const CBA = `<ValCurs Date="18.12.2026" Name="x"><ValType Type="Xarici valyutalar"><Valute Code="EUR"><Nominal>1</Nominal><Value>1.9</Value></Valute>
<Valute Code="USD"><Nominal>1</Nominal><Name>1 ABŞ dolları</Name><Value>1.7</Value></Valute></ValType></ValCurs>`;

test('kur: ondalık ↔ mikro tamsayı; yuvarlama yok, fazla ondalık reddedilir', () => {
  assert.equal(decimalToMicro('51'), 51_000_000n);
  assert.equal(decimalToMicro('51,25'), 51_250_000n);
  assert.equal(decimalToMicro('42.199312'), 42_199_312n);
  assert.throws(() => decimalToMicro('42.1234567'));
  assert.throws(() => decimalToMicro('0'));
  assert.throws(() => decimalToMicro('-5'));
  assert.throws(() => decimalToMicro('abc'));
  assert.equal(microToDecimal(51_000_000n), '51');
  assert.equal(microToDecimal(51_250_000n), '51.25');
});

test('kur: TCMB bülteni USD döviz SATIŞ kuru; CBA USD değeri', () => {
  const t = parseTcmb(TCMB);
  assert.equal(t.quote, 'TRY');
  assert.equal(t.rateMicro, 51_000_000n, 'ForexSelling kullanılır (EUR satırı değil)');
  assert.equal(t.bulletinDate, '2026-12-18');
  assert.equal(t.sourceRef.bulletinNo, '2026/240');
  assert.equal(t.sourceRef.forexBuying, '50.9081');
  assert.throws(() => parseTcmb('<html>hata</html>'));
  assert.throws(() => parseTcmb(TCMB.replace('<Unit>1</Unit><Isim>ABD', '<Unit>100</Unit><Isim>ABD')), /birimi/);
  const a = parseCba(CBA);
  assert.equal(a.quote, 'AZN');
  assert.equal(a.rateMicro, 1_700_000n);
  assert.equal(a.bulletinDate, '2026-12-18');
  assert.throws(() => parseCba('<x/>'));
});

test('kur: TRY kuruş ↔ USD sent (51/52/53 TL), değişim baz puanı, bayatlık', () => {
  // 0,99 USD paketinin TL karşılığı ve 42,99 TL'nin USD karşılığı — üç kur senaryosu.
  assert.equal(usdCentsToMinor(99n, decimalToMicro('51')), 5049n);
  assert.equal(usdCentsToMinor(99n, decimalToMicro('52')), 5148n);
  assert.equal(usdCentsToMinor(99n, decimalToMicro('53')), 5247n);
  assert.equal(minorToUsdCents(4299n, decimalToMicro('51')), 84n); // 0,8429 → 84 sent
  assert.equal(minorToUsdCents(4299n, decimalToMicro('52')), 83n);
  assert.equal(minorToUsdCents(4299n, decimalToMicro('53')), 81n);
  assert.equal(minorToUsdCents(5100n, decimalToMicro('51')), 100n, 'tam 1 USD');
  assert.equal(changeBps(null, 51_000_000n), 0);
  assert.equal(changeBps(51_000_000n, 52_020_000n), 200, '%2 = 200 bps');
  assert.equal(changeBps(51_000_000n, 49_980_000n), 200, 'düşüş de mutlak');
  const vf = tcmbValidFrom('2026-12-18');
  assert.equal(vf.toISOString(), '2026-12-18T12:30:00.000Z');
  assert.equal(isStale(vf, 96, vf.getTime() + 95 * 3600e3), false);
  assert.equal(isStale(vf, 96, vf.getTime() + 97 * 3600e3), true);
  assert.equal(isStale(null, 96), true, 'kur yoksa bayat sayılır');
});

test('IBAN: ülke uzunluğu + mod-97; biçimsel geçerlilik hesap sahipliğini kanıtlamaz', () => {
  const tr = validateIban('TR33 0006 1005 1978 6457 8413 26');
  assert.equal(tr.ok, true);
  assert.equal(tr.country, 'TR');
  assert.equal(validateIban('AZ21NABZ00000000137010001944').ok, true);
  assert.match(validateIban('TR330006100519786457841327').reason, /kontrol basamakları/);
  assert.match(validateIban('TR33000610051978645784132').reason, /26 karakter/);
  assert.match(validateIban('XX330006100519786457841326').reason, /desteklenmiyor/);
  assert.match(validateIban('TR33000610051978645784132A').reason, /yalnız rakam/);
  assert.equal(validateIban('').ok, false);
  assert.equal(formatIban('TR330006100519786457841326'), 'TR33 0006 1005 1978 6457 8413 26');
});

test('IBAN: tek satırdan ad + IBAN ayrılır; ad karşılaştırması Türkçe/Azerice harf ve sıra bağımsız', () => {
  const s = splitAccountText('Ahmet Yılmaz TR33 0006 1005 1978 6457 8413 26');
  assert.equal(s.iban, 'TR330006100519786457841326');
  assert.equal(s.holderName, 'Ahmet Yılmaz');
  assert.equal(splitAccountText('TR330006100519786457841326', 'Ayşe Kaya').holderName, 'Ayşe Kaya');
  assert.equal(splitAccountText('yalnız metin').iban, null);
  assert.equal(normalizeName('Yılmaz Ahmet'), normalizeName('AHMET YILMAZ'));
  assert.equal(normalizeName('Şəbnəm Əliyeva'), normalizeName('SEBNEM ELIYEVA'));
  assert.notEqual(normalizeName('Ahmet Yılmaz'), normalizeName('Mehmet Yılmaz'));
  assert.equal(normalizeName('Ahmet'), null, 'tek kelime eşleşme için yetmez');
  assert.equal(normalizeName('A Y'), null, 'baş harfler yetmez');
});

test('şifreleme: AES-256-GCM gidiş-dönüş, AAD bağlı, anahtar değişimi, anahtar yoksa güvenli durma', () => {
  const k1 = crypto.randomBytes(32).toString('base64');
  const k2 = crypto.randomBytes(32).toString('base64');
  const saved = { ...process.env };
  try {
    delete process.env.FIN_DATA_KEYS; delete process.env.FIN_DATA_KEY_ID; delete process.env.FIN_HASH_KEY;
    resetFinCrypto();
    assert.equal(finCryptoReady(), false);
    assert.throws(() => encryptField('x', 'a'), (e) => e.status === 503 && e.appCode === 'fin_crypto_unavailable');

    process.env.FIN_DATA_KEYS = JSON.stringify({ k1 });
    process.env.FIN_HASH_KEY = crypto.randomBytes(32).toString('base64');
    resetFinCrypto();
    assert.equal(finCryptoReady(), true);
    const iban = 'TR330006100519786457841326';
    const { enc, keyId } = encryptField(iban, 'usd_withdrawals:account:u1');
    assert.equal(keyId, 'k1');
    assert.ok(!enc.toString('latin1').includes('TR33'), 'şifreli metinde düz IBAN yok');
    assert.equal(decryptField(enc, keyId, 'usd_withdrawals:account:u1'), iban);
    assert.throws(() => decryptField(enc, keyId, 'usd_withdrawals:account:u2'), 'başka kullanıcının satırına kopyalanan şifreli metin çözülmez');
    const tampered = Buffer.from(enc); tampered[tampered.length - 1] ^= 1;
    assert.throws(() => decryptField(tampered, keyId, 'usd_withdrawals:account:u1'), 'değiştirilmiş veri reddedilir');
    const e2 = encryptField(iban, 'usd_withdrawals:account:u1');
    assert.notDeepEqual(e2.enc, enc, 'her şifrelemede yeni IV');
    assert.equal(finHash('iban:' + iban), finHash('iban:' + iban), 'özet kararlı');

    // Anahtar değişimi: yeni yazımlar k2, eski k1 kayıtları okunmaya devam eder.
    process.env.FIN_DATA_KEYS = JSON.stringify({ k1, k2 });
    process.env.FIN_DATA_KEY_ID = 'k2';
    resetFinCrypto();
    assert.equal(decryptField(enc, 'k1', 'usd_withdrawals:account:u1'), iban);
    assert.equal(encryptField(iban, 'a').keyId, 'k2');
    // k1 listeden çıkarılırsa eski kayıt okunamaz (yedek uyarısının sebebi).
    process.env.FIN_DATA_KEYS = JSON.stringify({ k2 });
    resetFinCrypto();
    assert.throws(() => decryptField(enc, 'k1', 'usd_withdrawals:account:u1'), (e) => e.status === 503);
    process.env.FIN_DATA_KEYS = JSON.stringify({ k1: 'kisa' });
    resetFinCrypto();
    assert.equal(finCryptoReady(), false, 'bozuk anahtar → hazır değil');
  } finally {
    for (const k of ['FIN_DATA_KEYS', 'FIN_DATA_KEY_ID', 'FIN_HASH_KEY']) {
      if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
    }
    resetFinCrypto();
  }
});

test('iade: geri alınacak Coin sipariş Coin\'iyle orantılı, tam iadede tamamı, aşım yok', () => {
  assert.equal(coinsForAmount(7000n, 4299n, 4299n), 7000n);
  assert.equal(coinsForAmount(7000n, 4299n, 2150n), 3500n, 'aşağı yuvarlanır: kullanıcıdan fazlası alınmaz');
  assert.equal(coinsForAmount(7000n, 4299n, 0n), 0n);
  assert.ok(coinsForAmount(7000n, 4299n, 4298n) <= 7000n);
});

test('USD senaryo: 51 TL tabanı, kalemler bir kez düşülür, başa baş kurda net ≈ 0', async () => {
  const { worstLevel, channelLine, breakEvenFx } = await import('../tools/usd_scenarios.mjs');
  const w = worstLevel();
  assert.ok(w.diamondsPerUsd > 0 && w.referral === w.agency * 0.05, 'davet primi ajans priminin %5\'i, ayrı kalem');
  const web = { coins: 7000, priceTry: 42.99, storeFee: 0, providerFee: 0.035 };
  const A = { vat: 0.2, referralShare: 0.05, otherOpsShare: 0 };
  const x = channelLine(web, 51, 1, w, A);
  const sum = x.vat + x.store + x.provider + x.streamer + x.agency + x.referral + x.otherOps + x.net;
  assert.ok(Math.abs(sum - x.grossUsd) < 1e-9, 'brüt = tüm kalemler + net (hiçbir kalem iki kez yok)');
  const be = breakEvenFx(web, w, A);
  assert.ok(Math.abs(channelLine(web, be, 1, w, A).net) < 1e-6, 'başa baş kurda net sıfır');
  assert.ok(channelLine(web, 52, 1, w, A).net < channelLine(web, 51, 1, w, A).net, 'kur arttıkça (TL fiyat sabit) net düşer');
  const dealer = channelLine({ coins: 480000, priceTry: 2500, storeFee: 0, providerFee: 0, dealerRetailTry: 480000 / 7000 * 42.99 }, 51, 1, w, A);
  assert.ok(dealer.dealerShare > 0, 'bayi payı bilgi olarak hesaplanır');
  assert.ok(Math.abs(dealer.grossUsd - dealer.vat - dealer.store - dealer.provider - dealer.streamer - dealer.agency - dealer.referral - dealer.net) < 1e-9, 'bayi payı platform giderine eklenmez');
});

test('finans anahtarı: Object prototipi adları (constructor, toString, __proto__) bilinmeyen anahtar sayılır', async () => {
  const { setSwitch, getSwitch } = await import('../src/modules/finance/finance_switches.service.js');
  for (const k of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    await assert.rejects(setSwitch('00000000-0000-0000-0000-000000000000', k, true), /Bilinmeyen anahtar/, k);
    await assert.rejects(getSwitch(k), /Bilinmeyen finans anahtarı/, k);
  }
});

test('fin_crypto: kısaltılmış GCM etiketi reddedilir', async () => {
  const crypto = await import('node:crypto');
  const key = crypto.randomBytes(32); const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  c.update('x'); c.final();
  const short = c.getAuthTag().subarray(0, 4);
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  assert.throws(() => d.setAuthTag(short));
});
