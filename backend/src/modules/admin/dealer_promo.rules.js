// Bayilere etkinlik / promosyon ödülü (yalnızca işletme sahibi). Saf kurallar: girdi doğrulama ve haftalık sınır.
//
// - Bayi, bayi sahibinin uygulamadaki ID'siyle (public ID) ya da bayi kimliğiyle (UUID) seçilir; tek seferde en fazla 50 bayi.
// - Ödül bayinin STOĞUNA girer (maliyetsiz), bayi defterine 'promo' türüyle, mali denetim kaydına 'dealer_promo' ile yazılır.
// - İşletme sahibinin kararıyla haftalık Coin sınırı YOKTUR (kaldırıldı). Tek seferde en fazla 50 bayi (girdi sağlığı).
//   Her ödül yine 'promo' türüyle bayi defterine ve 'dealer_promo' ile (gizli) mali denetim kaydına yazılır.
import { fail } from '../../shared/errors/http.js';

export const MAX_PROMO_TARGETS = 50;
export const PROMO_KINDS = { event: 'Etkinlik ödülü', promotion: 'Promosyon ödülü' };
/** SQL: içinde bulunulan haftanın başlangıcı (Pazartesi 00:00, Europe/Istanbul). */
export const PROMO_WEEK_START_SQL = `(date_trunc('week', now() AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'Europe/Istanbul')`;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PUBLIC_RE = /^[0-9A-Za-z]{3,20}$/;

/** Bayi ID listesini ayrıştırır (virgül, boşluk veya satır ile ayrılmış metin ya da dizi). Tekrarlar atılır. */
export function parsePromoTargets(input) {
  const raw = Array.isArray(input) ? input.map(String) : String(input ?? '').split(/[\s,;]+/);
  const ids = [...new Set(raw.map((s) => s.trim()).filter(Boolean))];
  if (!ids.length) throw fail('En az bir bayi ID girin.');
  if (ids.length > MAX_PROMO_TARGETS) throw fail(`Tek seferde en fazla ${MAX_PROMO_TARGETS} bayiye ödül verilebilir.`);
  const bad = ids.find((s) => !UUID_RE.test(s) && !PUBLIC_RE.test(s));
  if (bad) throw fail(`Bayi ID geçersiz: ${bad}`);
  return ids;
}

