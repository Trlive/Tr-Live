// Kur kuralları (saf fonksiyonlar; veritabanı ve ağ yok — birim testleri: test/fx_rules.test.js).
//
// Kur tamsayı olarak tutulur: rate_micro = 1 USD'nin <quote> karşılığı × 1e6 (ör. 51,00 TL → 51_000_000).
// Para tutarları da tamsayıdır: TRY kuruş, USD sent. Hiçbir hesap kayan noktayla yapılmaz.

export const MICRO = 1_000_000n;

/** "42.1993" / "42,1993" → 42199300n (en çok 6 ondalık; fazlası reddedilir, yuvarlama yapılmaz). */
export function decimalToMicro(input) {
  const s = String(input ?? '').trim().replace(',', '.');
  const m = /^(\d{1,7})(?:\.(\d{1,6}))?$/.exec(s);
  if (!m) throw new Error(`Geçersiz kur değeri: ${JSON.stringify(input)}`);
  const v = BigInt(m[1]) * MICRO + BigInt((m[2] ?? '').padEnd(6, '0'));
  if (v <= 0n) throw new Error('Kur sıfırdan büyük olmalı.');
  return v;
}

export const microToDecimal = (micro) => {
  const v = BigInt(micro);
  return `${v / MICRO}.${String(v % MICRO).padStart(6, '0')}`.replace(/\.?0+$/, '');
};

/**
 * TCMB günlük bülteni (https://www.tcmb.gov.tr/kurlar/today.xml). USD satırının döviz SATIŞ kuru (ForexSelling) kullanılır:
 * USD giderlerini (maaş, prim) karşılamak için alınacak doların TL bedeli; gelirin USD karşılığı da aynı kurla bulunur
 * (temkinli taraf). Alış kuru ve bülten bilgisi kanıt olarak source_ref'e yazılır.
 */
export function parseTcmb(xml) {
  const text = String(xml ?? '');
  const tag0 = /<Tarih_Date\b[^>]*>/.exec(text)?.[0] ?? '';
  const d = /\bTarih="(\d{2})\.(\d{2})\.(\d{4})"/.exec(tag0);
  // Bülten numarası özniteliğin yerinden bağımsız ayrı aranır (tek düzenli ifadede isteğe bağlı grup boş eşleşiyordu).
  const head = d && [null, d[1], d[2], d[3], /\bBulten_No="([^"]*)"/.exec(tag0)?.[1]];
  const usd = /<Currency[^>]*\bCurrencyCode="USD"[^>]*>([\s\S]*?)<\/Currency>/.exec(text);
  if (!head || !usd) throw new Error('TCMB bülteni okunamadı (tarih ya da USD satırı yok).');
  const tag = (n) => (new RegExp(`<${n}>\\s*([^<]*?)\\s*</${n}>`).exec(usd[1])?.[1] ?? '');
  const unit = Number.parseInt(tag('Unit') || '1', 10);
  if (unit !== 1) throw new Error(`TCMB USD birimi beklenmedik: ${unit}`);
  const selling = decimalToMicro(tag('ForexSelling'));
  const buying = tag('ForexBuying') ? decimalToMicro(tag('ForexBuying')) : null;
  return {
    quote: 'TRY', rateMicro: selling,
    bulletinDate: `${head[3]}-${head[2]}-${head[1]}`,
    sourceRef: { bulletinDate: `${head[3]}-${head[2]}-${head[1]}`, bulletinNo: head[4] ?? null, field: 'ForexSelling',
      forexSelling: microToDecimal(selling), forexBuying: buying === null ? null : microToDecimal(buying) },
  };
}

/** Azerbaycan Merkez Bankası (https://www.cbar.az/currencies/GG.AA.YYYY.xml): 1 USD = Value AZN. Yalnız altyapı. */
export function parseCba(xml) {
  const text = String(xml ?? '');
  const head = /<ValCurs[^>]*\bDate="(\d{2})\.(\d{2})\.(\d{4})"/.exec(text);
  const usd = /<Valute[^>]*\bCode="USD"[^>]*>([\s\S]*?)<\/Valute>/.exec(text);
  if (!head || !usd) throw new Error('CBA bülteni okunamadı (tarih ya da USD satırı yok).');
  const nominal = Number.parseInt(/<Nominal>\s*(\d+)\s*<\/Nominal>/.exec(usd[1])?.[1] ?? '1', 10);
  if (nominal !== 1) throw new Error(`CBA USD nominali beklenmedik: ${nominal}`);
  const value = decimalToMicro(/<Value>\s*([^<]+?)\s*<\/Value>/.exec(usd[1])?.[1]);
  return { quote: 'AZN', rateMicro: value, bulletinDate: `${head[3]}-${head[2]}-${head[1]}`,
    sourceRef: { bulletinDate: `${head[3]}-${head[2]}-${head[1]}`, field: 'Value', value: microToDecimal(value) } };
}

/** Önceki geçerli kura göre değişim (baz puan, mutlak). Önceki yoksa 0. */
export function changeBps(prevMicro, nextMicro) {
  if (prevMicro === null || prevMicro === undefined) return 0;
  const p = BigInt(prevMicro); const n = BigInt(nextMicro);
  const d = n > p ? n - p : p - n;
  return Number((d * 10_000n) / p);
}

/**
 * Yerel para tutarının (kuruş / qəpik) USD sent karşılığı; yarım sent yukarı yuvarlanır (bankacı yuvarlaması yok,
 * tek yön ve belgelenmiş): usdCents = round(minor × 1e6 / rate_micro). Tutarın birimi ile kurun birimi aynı (1/100).
 */
export function minorToUsdCents(minor, rateMicro) {
  const m = BigInt(minor); const r = BigInt(rateMicro);
  if (r <= 0n) throw new Error('Kur sıfırdan büyük olmalı.');
  return (m * MICRO * 2n + r) / (r * 2n);
}

/** USD sent → yerel kuruş (yarım kuruş yukarı). */
export function usdCentsToMinor(cents, rateMicro) {
  const c = BigInt(cents); const r = BigInt(rateMicro);
  return (c * r * 2n + MICRO) / (MICRO * 2n);
}

/**
 * Kur bayat mı? Yaş, kurun GEÇERLİLİK başlangıcından (TCMB'de bülten günü 15:30 İstanbul) ölçülür; aynı bülteni
 * hafta sonu yeniden çekmek kuru tazelemez.
 */
export const isStale = (validFrom, maxAgeHours, now = Date.now()) =>
  !validFrom || now - new Date(validFrom).getTime() > Math.max(1, Number(maxAgeHours) || 96) * 3600e3;

/** TCMB bülten günü → geçerlilik başlangıcı (15:30 İstanbul = 12:30 UTC; Türkiye yaz saati uygulamıyor). */
export const tcmbValidFrom = (bulletinDate) => new Date(`${bulletinDate}T12:30:00Z`);
/** CBA kuru o günün başından geçerlidir (Bakü UTC+4 → önceki gün 20:00 UTC). */
export const cbaValidFrom = (bulletinDate) => new Date(new Date(`${bulletinDate}T00:00:00Z`).getTime() - 4 * 3600e3);
