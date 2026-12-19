// IBAN biçim kontrolü ve alıcı adı karşılaştırması (saf fonksiyonlar; test/iban_rules.test.js).
//
// ÖNEMLİ AYRIM: Bu dosya yalnız BİÇİMSEL doğrulama yapar (ülke uzunluğu + ISO 13616 mod-97). Hesabın gerçekten var olduğu
// ve sahibinin kim olduğu bankadan/ödeme kuruluşundan teyit edilmeden BİLİNEMEZ; ad eşleşmesi kullanıcının beyanıdır.
// Banka teyidi dış hizmettir (OPEN_RISKS R-04).

// ISO 13616 kayıt defterinden uzunluklar (yalnız desteklenen ülkeler; bilinmeyen ülke reddedilir).
export const IBAN_LENGTHS = Object.freeze({
  TR: 26, AZ: 28, GE: 22, DE: 22, NL: 18, BE: 16, FR: 27, GB: 22, AT: 20, CH: 21, IT: 27, ES: 24, PL: 28, BG: 22,
  RO: 24, GR: 27, SE: 24, DK: 18, NO: 15, FI: 18, IE: 22, PT: 25, CY: 28, LU: 20, AE: 23, SA: 24, QA: 29, KZ: 20, UA: 29,
});

export const compactIban = (s) => String(s ?? '').replace(/[\s-]/g, '').toUpperCase();

/** { ok, iban, country, reason } */
export function validateIban(input) {
  const iban = compactIban(input);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(iban)) return { ok: false, reason: 'IBAN biçimi geçersiz.' };
  const country = iban.slice(0, 2);
  const len = IBAN_LENGTHS[country];
  if (!len) return { ok: false, reason: `${country} ülke kodlu IBAN desteklenmiyor.` };
  if (iban.length !== len) return { ok: false, reason: `${country} IBAN'ı ${len} karakter olmalı (girilen ${iban.length}).` };
  if (country === 'TR' && !/^TR\d{24}$/.test(iban)) return { ok: false, reason: 'TR IBAN yalnız rakam içerir.' };
  const re = iban.slice(4) + iban.slice(0, 4);
  let mod = 0;
  for (const ch of re) {
    const v = ch >= 'A' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of v) mod = (mod * 10 + (d.charCodeAt(0) - 48)) % 97;
  }
  if (mod !== 1) return { ok: false, reason: 'IBAN kontrol basamakları tutmuyor (yanlış yazılmış olabilir).' };
  return { ok: true, iban, country };
}

/** "TR12 0006 ..." biçiminde dörtlü gruplar. */
export const formatIban = (iban) => compactIban(iban).replace(/(.{4})/g, '$1 ').trim();

const IBAN_IN_TEXT = /\b([A-Z]{2}\d{2}(?:[ -]?[A-Z0-9]{1,4}){3,8})\b/i;

/**
 * Uygulamadan gelen tek satır ("Ad Soyad TR12 0006 ...") → { iban, holderName }. IBAN bulunamazsa iban null.
 * Ayrı holderName verilmişse o kullanılır.
 */
export function splitAccountText(account, holderName = null) {
  const text = String(account ?? '');
  const m = IBAN_IN_TEXT.exec(text);
  const iban = m ? compactIban(m[1]) : null;
  const rest = m ? (text.slice(0, m.index) + ' ' + text.slice(m.index + m[0].length)) : text;
  const name = (holderName ?? rest).replace(/[^\p{L}\s'.-]/gu, ' ').replace(/\s+/g, ' ').trim();
  return { iban, holderName: name || null };
}

const FOLD = { 'İ': 'I', 'I': 'I', 'ı': 'I', 'i': 'I', 'Ş': 'S', 'ş': 'S', 'Ğ': 'G', 'ğ': 'G', 'Ü': 'U', 'ü': 'U', 'Ö': 'O', 'ö': 'O', 'Ç': 'C', 'ç': 'C', 'Ə': 'E', 'ə': 'E' };

/**
 * Ad karşılaştırma biçimi: Türkçe/Azerice harfler katlanır, aksanlar atılır, büyük harf, kelimeler sıralanır
 * ("Yılmaz Ahmet" = "AHMET YILMAZ"). Tek harfli kısaltmalar eşleşmeyi sağlamaz (en az 2 kelime, her biri ≥ 2 harf).
 */
export function normalizeName(name) {
  const folded = String(name ?? '').replace(/[İIıiŞşĞğÜüÖöÇçƏə]/g, (c) => FOLD[c] ?? c)
    .normalize('NFKD').replace(/\p{M}/gu, '').toUpperCase();
  const words = folded.replace(/[^A-Z\s]/g, ' ').split(/\s+/).filter((w) => w.length >= 2).sort();
  return words.length >= 2 ? words.join(' ') : null;
}
