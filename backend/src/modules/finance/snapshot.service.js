// Sipariş anı finans anlık görüntüsü (migration 152). Ödeme siparişi ve Play satın alması bu fonksiyonla yazılır.
//
// Kurallar:
//   * Pazar ilk aşamada her zaman 'TR' (tek merkezli ekonomi, G1). Kullanıcının beyan ettiği ülke ayrıca saklanır.
//   * USD referans yalnız GEÇERLİ ve BAYAT OLMAYAN kurla hesaplanır; yoksa NULL yazılır (eski kur sessizce kullanılmaz).
//   * fx_required_for_orders açıksa kur yokken sipariş açılmaz (503 fx_unavailable).
import { query } from '../../infrastructure/database/database.js';
import { getSwitches } from './finance_switches.service.js';
import { currentRate, requireRate } from './fx.service.js';
import { minorToUsdCents } from './fx.rules.js';

export const MARKET_CODE = 'TR';

const country = (v) => (typeof v === 'string' && /^[A-Z]{2}$/.test(v.trim().toUpperCase()) ? v.trim().toUpperCase() : null);

/**
 * priceMinor: TRY kuruş (null → USD referans hesaplanmaz). Dönen nesne doğrudan INSERT değerlerine yazılır.
 * enforce: false → kur zorunluluğu uygulanmaz. Parası ÖDENMİŞ bir satın alma (Google Play) kur yok diye reddedilemez;
 * anlık görüntü boş kalır ve raporda kursuz sayılır.
 */
export async function orderSnapshot({ userId, priceMinor, run = query, now = Date.now(), enforce = true }) {
  const sw = await getSwitches(run);
  const fx = enforce && sw.fx_required_for_orders ? await requireRate('TRY', { run, now }) : await currentRate('TRY', { run, now });
  const usable = fx && priceMinor !== null && priceMinor !== undefined;
  const u = userId ? (await run(`SELECT country_code FROM users WHERE id = $1`, [userId])).rows[0] : null;
  return {
    market_code: MARKET_CODE,
    user_declared_country: country(u?.country_code),
    usd_ref_cents: usable ? minorToUsdCents(priceMinor, fx.rate_micro).toString() : null,
    fx_rate_id: usable ? String(fx.id) : null,
    fx_rate_micro: usable ? String(fx.rate_micro) : null,
    fx_quote: usable ? 'TRY' : null,
  };
}

export const normalizeCountry = country;
