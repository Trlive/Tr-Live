// Eski bahis modülünün terimleri (bağımlılık yok, test edilebilir).
//
// Ürün kararı: bu terimler kullanıcıya ve yöneticiye gösterilmez, yeni kayıtlara yazılmaz. Ama GEÇMİŞ MALİ KAYITLAR silinmez ve değiştirilmez:
// eski satırlarda hâlâ durabilirler (cüzdan hareketi açıklaması, denetim kaydının metadata'sı). Bu yüzden temizlik GÖSTERİM katmanındadır
// (API yanıtı) ve özgün değer yönetici yanıtında ayrıca verilir; veritabanındaki satır olduğu gibi kalır.
//
// Sahte eşleşmeleri önlemek için sözcük sınırı Unicode harf/rakama göre aranır ("alphabet", "bahsedilen", "bahsi geçen" eşleşmez).
const TERMS = [
  String.raw`bahis\p{L}*`, // bahis, bahisli, bahissiz, bahisçi
  String.raw`bahsi(?![\p{L}])(?!\s+ge[cç])`, // "bahsi" — ama "bahsi geçen" (sözü edilen) değil
  String.raw`bahse(?![\p{L}])`,
  String.raw`bets?`, String.raw`betting`, String.raw`wager(?:s|ed|ing)?`, String.raw`stake[sd]?`,
  // Not: "Wild King" adı ürün kararıyla (2.169.1) yeniden serbesttir; yalnız bahis terimleri ("King Bahsi" gibi) engelli kalır.
  String.raw`king[\s_-]*(?:bah\p{L}*|bets?)`,
];
export const LEGACY_TERMS_RE = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${TERMS.join('|')})(?![\p{L}\p{N}])`, 'iu');

/** Metin eski bir terim içeriyor mu? */
export const hasLegacyTerm = (s) => typeof s === 'string' && LEGACY_TERMS_RE.test(s);

/** Eski bir açıklama yerine gösterilecek tarafsız etiket (işlem türüne göre). */
export function neutralLabel(type) {
  if (type === 'activity_spend') return 'Etkinlik kaybı';
  if (type === 'activity_win') return 'Etkinlik kazancı';
  return 'Etkinlik';
}

/** Cüzdan hareketi açıklaması: eski terim varsa tarafsız etiket, yoksa aynen. (Yalnızca gösterim; satır değişmez.) */
export const cleanLedgerText = (text, type) => (hasLegacyTerm(text) ? neutralLabel(type) : text);

/** Yeni kayıtların açıklamasına girecek sağlayıcı/paket metni: eski terim içeriyorsa boş döner (kullanılmaz). */
export const safeLabelPart = (s) => (typeof s === 'string' && s.trim() && !hasLegacyTerm(s) ? s.trim() : '');

const MASK = '(eski kayıt)';

/** Nesne/dizi içindeki eski terimli metinleri maskeler. { value, changed } döner; girdiyi DEĞİŞTİRMEZ. */
export function cleanLegacyDeep(input) {
  let changed = false;
  const walk = (v) => {
    if (typeof v === 'string') { if (hasLegacyTerm(v)) { changed = true; return MASK; } return v; }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  const value = walk(input);
  return { value, changed };
}

/**
 * YÖNETİCİ yanıtı için defter açıklaması: eski terim varsa tarafsız etiket gösterilir, özgün metin `descriptionRaw`'da (denetim) verilir.
 * Veritabanındaki satır DEĞİŞMEZ; yönetici ekranı yalnızca `description`'ı çizer.
 */
export function adminLedgerText(text, type) {
  const c = cleanLedgerText(text, type);
  return c === text ? { description: text ?? null } : { description: c, descriptionRaw: text, legacy: true };
}

/** YÖNETİCİ yanıtı için denetim kaydı metadata'sı: eski terimli değerler maskelenir, özgün nesne `metadataRaw`'da verilir. */
export function adminAuditMeta(metadata) {
  const { value, changed } = cleanLegacyDeep(metadata);
  return changed ? { metadata: value, metadataRaw: metadata, legacy: true } : { metadata };
}

