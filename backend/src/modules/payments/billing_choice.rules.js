// Uygulama içinde hangi ödeme yollarının gösterileceği (saf kurallar).
//
// Google Play sürümü (X-App-Channel: play): Coin her ülkede Google Play ödemesiyle satılır. Play dışı yollar (kart / USDT /
// havale, bayi stok alımı) yalnızca Google'ın resmi ödeme seçimi programının açık olduğu ve uygulamanın kayıtlı olduğu
// ülkelerde gösterilir: yönetim bunu panelde açar (altBillingEnabled) ve ülkeleri listeler (altBillingCountries).
// Ülke, kullanıcının Google Play hesabının ülkesidir (uygulama Play'den alıp X-Play-Country ile bildirir); bilinmiyorsa
// Play dışı yol gösterilmez.
//
// Yan yüklenen sürüm (direct) ve web panelleri bu kuraldan etkilenmez.

const CC_RE = /^[A-Z]{2}$/;

/** İstekten kanal ve Play ülkesi. */
export function clientChannel(req) {
  const ch = String(req.get?.('x-app-channel') ?? '').trim().toLowerCase();
  const cc = String(req.get?.('x-play-country') ?? '').trim().toUpperCase();
  return { channel: ch === 'play' ? 'play' : (ch === 'direct' ? 'direct' : ''), country: CC_RE.test(cc) ? cc : '' };
}

/** Panelde girilen ülke listesi → küme. */
export function countrySet(list) {
  return new Set(String(list ?? '').split(',').map((x) => x.trim().toUpperCase()).filter((x) => CC_RE.test(x)));
}

/** Play dışı ödeme yolları bu istemciye gösterilebilir mi. */
export function externalPaymentAllowed({ channel, country }, cfg) {
  if (channel !== 'play') return true; // yan yüklenen APK ve web
  if (cfg?.altBillingEnabled !== true || !country) return false;
  return countrySet(cfg.altBillingCountries).has(country);
}
