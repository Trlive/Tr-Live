// Oyun içeriği için ayrı köken (v2.174.0).
//
// ## Neden
//
// Panelden yüklenen oyun dosyaları (/g/<paket>/ ve /games/<etkinlik>/) API ve yönetim paneliyle AYNI adresten
// sunuluyordu. Aynı köken, tarayıcının gözünde aynı site demek:
//   * Yönetim paneli oturum biletini sessionStorage'da tutuyor; panelden açılan bir oyun sekmesi (window.opener)
//     ya da aynı sekmede açılan oyun sayfası bu depoya erişebilir.
//   * Uygulamanın kendi WebView'i (AppWebViewModal) kendi kökenimizdeki her sayfaya oturum biletini veriyor.
//   * Oyun kodunun yaptığı her fetch, API'ye "kendi sitesinden" gelmiş sayılır.
// Kullanıcı içeriğini ayrı kökenden sunmak bu sorunların hepsini birden kapatır; tarayıcının köken sınırı,
// oyun kodu ne yaparsa yapsın, panelin ve uygulamanın verisine erişimi keser.
//
// ## Nasıl
//
// Kurulum betiği (deploy/oracle/install.sh) `oyun.<sunucu>` adresini Caddy'ye ekler ve GAME_BASE_URL'yi yazar.
// Bu adres yalnızca oyun dosyalarını ve oyunun kendi salt okunur API'sini (/api/activity-play) taşır; başka her
// yol 404'tür. GAME_BASE_URL tanımlı değilse (geliştirme, testler, eski kurulum) davranış değişmez.

import { fail } from './errors/http.js';

/** Oyun kökeninde sunulan yollar. Bunların dışındaki her şey oyun kökeninde 404'tür. */
const GAME_PATHS = /^\/(g|games)\/|^\/api\/activity-play\//;
/** Yalnızca oyun dosyaları (ana adreste istenirse oyun kökenine yönlendirilir). */
const CONTENT_PATHS = /^\/(g|games)\//;

/**
 * GAME_BASE_URL'yi doğrular: yalnızca `https://ana-makine` (yol, sorgu, kullanıcı bilgisi yok).
 * Geçersizse null döner: yanlış yazılmış bir değer, oyunları bilinmeyen bir adrese göndermemeli.
 */
export function parseGameBase(raw) {
  const s = String(raw ?? '').trim().replace(/\/+$/, '');
  if (!s) return null;
  let u;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash || (u.pathname && u.pathname !== '/')) return null;
  return `https://${u.host.toLowerCase()}`;
}

let cached; // undefined = okunmadı
/** Yapılandırılmış oyun kökeni (`https://oyun.alanadi`) ya da null. */
export function gameBase() {
  if (cached === undefined) {
    cached = parseGameBase(process.env.GAME_BASE_URL);
    if (process.env.GAME_BASE_URL && !cached) console.warn('[uyarı] GAME_BASE_URL geçersiz (yalnızca https://alanadi biçimi); oyunlar ana adresten sunulmaya devam ediyor.');
  }
  return cached;
}
/** Testler içindir. */
export function resetGameBaseForTest() { cached = undefined; }

const hostOf = (base) => (base ? new URL(base).host : null);

/** Etkinlik bağlantısı bizim oyun dosyalarımızı mı gösteriyor ({base}/g/... ya da {base}/games/...). */
export const isHostedGameLink = (link) => /^\{base\}\/(g|games)\//.test(String(link ?? ''));

/**
 * Bağlantıdaki {base} için kullanılacak adres. Bizim oyun dosyalarımız oyun kökeninden, diğer her şey (oda
 * etkinlikleri sayfası, avatar) API adresinden açılır.
 */
export function linkBase(link, apiBase) {
  const g = gameBase();
  return g && isHostedGameLink(link) ? g : apiBase;
}

/**
 * Ana makineye göre ayırma (Caddy'nin yaptığının uygulama içindeki ikinci katmanı):
 *   * Oyun kökenine gelen istek: yalnızca oyun yolları; diğer her şey 404 (panel, API, yükleme).
 *   * Ana adrese gelen oyun dosyası isteği: oyun kökenine yönlendirilir (eski, mutlak adresli bağlantılar da ayrılsın).
 */
export function gameHostGuard() {
  return (req, res, next) => {
    const base = gameBase();
    if (!base) return next();
    const host = String(req.get('host') || '').toLowerCase();
    const path = req.path;
    if (host === hostOf(base)) {
      if (GAME_PATHS.test(path)) return next();
      return next(fail('Bulunamadı.', 404));
    }
    if (CONTENT_PATHS.test(path)) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next(fail('Bulunamadı.', 404));
      res.set('Cache-Control', 'no-store');
      return res.redirect(302, base + req.originalUrl);
    }
    return next();
  };
}
