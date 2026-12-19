// Sunucu kayıtlarını (güncelleme / kurulum logları) yönetim panelinde göstermeden önce gizli değerleri maskeler.
// Saf mantık: veritabanı gerektirmez.

const MASK = '***';

// Kayıtlarda IBAN araması. Yalnız IBAN biçimi aranır: kimlik (UUID), sayaç gibi sıradan değerler değişmez.
// İki biçim: bitişik (TR120006…) ya da 4'lü gruplar (TR12 0006 … 12). Bitişik biçim boşluk almaz; böylece IBAN'dan
// sonra gelen kelime ("… 1944 id") IBAN'a katılmaz.
const IBAN_RE = /\b[A-Z]{2}\d{2}(?:[A-Z0-9]{10,30}|(?: [A-Z0-9]{4}){2,7}(?: \d{1,4})?)\b/gi;

// Harf-rakam dizisinde ilk `head` ve son 4 hane görünür, aradakiler '*'; boşluk ve tire korunur (biçim bozulmaz).
function maskRun(run, head) {
  const alnum = (run.match(/[A-Za-z0-9]/g) || []).length;
  let i = 0;
  return run.replace(/[A-Za-z0-9]/g, (ch) => {
    i += 1;
    return i <= head || i > alnum - 4 ? ch : '*';
  });
}

/**
 * Ödeme bilgisini (IBAN, cüzdan adresi, hesap/kart numarası) ekranda ve API çıktısında maskeler.
 *  1) Tam IBAN'lar: ülke kodu + kontrol hanesi (ilk 4) ve son 4 görünür.
 *  2) Kalan metinde rakam içeren ardışık kelimeler tek grup sayılır; 12+ hane ise ilk 4 ve son 4, 5–11 hane ise
 *     yalnız son 4 görünür. 4 ve daha kısa sayılar değişmez.
 * Yalnız harften oluşan kelimeler (alıcı adı soyadı, "Papara", "Banka") olduğu gibi kalır: ödemeyi yapan kişi
 * alıcı adını görmelidir. Tam değeri yalnız kayıt altına alınan ayrı görüntüleme ucu verir.
 */
export function maskAccount(text) {
  if (typeof text !== 'string' || !text) return text;
  const parts = text.replace(IBAN_RE, (m) => maskRun(m, 4)).split(/(\s+)/);
  const out = [];
  let group = [];
  const flush = () => {
    if (!group.length) return;
    const run = group.join('');
    const alnum = (run.match(/[A-Za-z0-9]/g) || []).length;
    out.push(alnum <= 4 ? run : maskRun(run, alnum >= 12 ? 4 : 0));
    group = [];
  };
  for (let k = 0; k < parts.length; k += 1) {
    const p = parts[k];
    const digitWord = /\d/.test(p) && !p.includes('*') && !/\s/.test(p);
    if (digitWord) { group.push(p); continue; }
    // Tek boşluk ve ardından yine rakamlı kelime geliyorsa grup sürer (TR12 0006 2000 …).
    if (group.length && p === ' ' && k + 1 < parts.length && /\d/.test(parts[k + 1]) && !parts[k + 1].includes('*')) { group.push(p); continue; }
    flush();
    out.push(p);
  }
  flush();
  return out.join('');
}

const RULES = [
  // Bağlantı adresindeki kullanıcı:şifre (postgres://kullanici:sifre@sunucu, https://x:token@github.com)
  [/([a-z][a-z0-9+.-]*:\/\/)([^\s:/@]+):([^\s@/]+)@/gi, (_m, scheme, user) => `${scheme}${user}:${MASK}@`],
  // GitHub / GitLab / Slack / Google / AWS anahtar biçimleri
  [/\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{20,}|xox[abpr]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,}|AKIA[0-9A-Z]{16})\b/g, MASK],
  // JWT (üç parça base64url)
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, MASK],
  // Authorization: Bearer xxx
  [/(\bauthorization\s*[:=]\s*(?:bearer|basic|token)\s+)\S+/gi, `$1${MASK}`],
  [/(\bbearer\s+)[A-Za-z0-9._~+/-]{12,}=*/gi, `$1${MASK}`],
  // ANAHTAR=değer / anahtar: değer / "anahtar": "değer" (şifre, secret, token, api key, private key…)
  [/((?:["']?)[A-Za-z0-9_.-]*(?:pass(?:word|wd)?|secret|token|api[_-]?key|private[_-]?key|access[_-]?key|credential|sifre|şifre)[A-Za-z0-9_.-]*["']?\s*[:=]\s*)(["']?)([^\s"',;]+)\2/gi,
    (_m, head, q) => `${head}${q}${MASK}${q}`],
  // IBAN (ülke kodu + 2 kontrol hanesi + 10–30 hane, boşluklu ya da bitişik): ilk 4 ve son 4 hane kalır.
  [IBAN_RE, (m) => maskAccount(m)],
  // PEM özel anahtar blokları
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, `-----BEGIN PRIVATE KEY-----${MASK}-----END PRIVATE KEY-----`],
];

/** Metindeki şifre / anahtar / token değerlerini *** ile değiştirir. null / boş gelirse olduğu gibi döner. */
export function redactSecrets(text) {
  if (typeof text !== 'string' || !text) return text;
  let out = text;
  for (const [re, rep] of RULES) out = out.replace(re, rep);
  return out;
}
