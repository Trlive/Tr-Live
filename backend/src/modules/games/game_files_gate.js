// Oyun dosyalarının giriş şartı (v2.195.0).
//
// Panelden yüklenen oyunların sayfası, görselleri, sesleri ve betikleri (/g/<paket>/, /games/<etkinlik>/) adresi bilen
// herkese açıktı; oyun tek komutla olduğu gibi kopyalanabiliyordu. Artık yalnız uygulamadan açılan oyunun dosyaları verilir:
//
//   1. Kullanıcı oyunu açar (launch). Sunucu, izni denetledikten sonra açılış adresine 10 dakikalık imzalı bir geçiş (`gp`)
//      ekler. Adres paylaşılsa da kısa sürede geçersiz olur.
//   2. Sayfa bu geçişle istenir. Geçerliyse YALNIZ O OYUNUN klasöründe geçen bir çerez yazılır (12 saat; betikten okunamaz).
//   3. Sayfanın yüklediği her dosya aynı kökenden bu çerezle gelir; "yenile" de çerezle çalışır (SDK adresten bileti siler).
//
// Geçiş ve çerez kullanıcı kimliği taşımaz, veritabanı okunmaz. Oyunların kendisinde değişiklik gerekmez. Eski uygulama
// sürümleri de çalışır: açılış adresini sunucu üretir. Kapatmak için tek anahtar: Uygulama ayarları → Varlık koruması
// (`protectAssets`). `/games/_sdk.js` (bizim küçük kitaplığımız) kapının dışındadır.
import crypto from 'node:crypto';
import { jwtSecret } from '../../config.js';
import { getConfig } from '../system/app_config.service.js';
import { gameBase } from '../../shared/game_origin.js';
import { translateMessage } from '../../shared/i18n/translate.js';

export const PASS_PARAM = 'gp';
export const COOKIE = 'trl_game';
export const PASS_TTL_S = 10 * 60;
export const COOKIE_TTL_S = 12 * 3600;

const HOSTED = /^\/(g\/[a-z][a-z0-9-]{1,30}|games\/[0-9a-f-]{36})(?:\/|$)/i;

/** Adres yolunun ait olduğu oyun: "g/<paket>" ya da "games/<etkinlik>"; bizim oyun dosyamız değilse null. */
export const scopeOf = (pathname) => HOSTED.exec(String(pathname ?? ''))?.[1].toLowerCase() ?? null;

const key = () => crypto.createHash('sha256').update(`trlive-game-files-v1:${jwtSecret()}`).digest();
const mac = (kind, scope, exp) => crypto.createHmac('sha256', key()).update(`${kind}|${scope}|${exp}`).digest();

/** "<bitiş>.<imza>" — [kind] 'pass' (adres) ya da 'cookie'; biri diğerinin yerine geçmez. */
export function issue(kind, scope, ttlS, now = Date.now()) {
  const exp = Math.floor(now / 1000) + ttlS;
  return `${exp}.${mac(kind, scope, exp).toString('base64url')}`;
}

/** Geçerliyse kalan süre (sn), değilse 0. */
export function secondsLeft(kind, scope, tok, now = Date.now()) {
  const m = /^(\d{1,12})\.([A-Za-z0-9_-]{43})$/.exec(typeof tok === 'string' ? tok : '');
  if (!m) return 0;
  const left = Number(m[1]) - Math.floor(now / 1000);
  if (left <= 0) return 0;
  return crypto.timingSafeEqual(Buffer.from(m[2], 'base64url'), mac(kind, scope, m[1])) ? left : 0;
}

/**
 * Açılış adresi bizim oyun dosyalarımıza gidiyorsa geçişi ekler; başka adrese dokunmaz. Adresin kalanı bire bir korunur
 * (URL nesnesiyle yeniden yazılmaz: boşluk ve özel karakter kodlaması değişirse oyun adı/kimliği yanlış okuyabilirdi).
 */
export function withGamePass(url, apiBase = null, now = Date.now()) {
  let u;
  try { u = new URL(url); } catch { return url; }
  const own = [apiBase, gameBase()].some((b) => { try { return !!b && new URL(b).origin === u.origin; } catch { return false; } });
  const scope = own ? scopeOf(u.pathname) : null;
  if (!scope) return url;
  const i = url.indexOf('#');
  const head = i < 0 ? url : url.slice(0, i);
  return `${head}${head.includes('?') ? '&' : '?'}${PASS_PARAM}=${issue('pass', scope, PASS_TTL_S, now)}${i < 0 ? '' : url.slice(i)}`;
}

function readCookie(header) {
  for (const part of String(header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim();
  }
  return null;
}

const DENIED = 'Bu oyun TR Live uygulamasından açılır. Oyun Merkezi\'nden yeniden deneyin.';
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function deny(req, res, page) {
  res.status(403).set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
  if (!page) return void res.end();
  const lang = [req.query?.lang, String(req.headers['accept-language'] ?? '').slice(0, 2)].find((l) => /^[a-z]{2}$/.test(l ?? '')) ?? 'tr';
  res.set({ 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'", 'X-Frame-Options': 'DENY' });
  res.type('html').send(
    `<!doctype html><html lang="${lang}"${lang === 'ar' ? ' dir="rtl"' : ''}><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>TR Live</title>`
    + '<style>body{margin:0;min-height:100vh;display:grid;place-items:center;box-sizing:border-box;padding:24px;background:#14141c;color:#eee;font:16px/1.5 system-ui,sans-serif;text-align:center}</style>'
    + `<body><p>${esc(translateMessage(DENIED, lang))}</p></body></html>`,
  );
}

/**
 * Oyun dosyası bu isteğe verilebilir mi? Verilemezse yanıtı kendisi yazar (403) ve false döner.
 * [root]: çerezin geçeceği klasör (istekte yazıldığı gibi, sonu "/"). [page]: sayfa isteği mi (reddedilince kısa açıklama görünür).
 */
export async function allowGameFile(req, res, { root, page }) {
  if ((await getConfig())?.protectAssets === false) return true;
  const scope = scopeOf(root);
  const cookieLeft = secondsLeft('cookie', scope, readCookie(req.headers.cookie));
  if (cookieLeft > COOKIE_TTL_S / 2) return true;
  if (secondsLeft('pass', scope, req.query?.[PASS_PARAM])) {
    res.cookie(COOKIE, issue('cookie', scope, COOKIE_TTL_S), {
      httpOnly: true, secure: req.secure || req.headers['x-forwarded-proto'] === 'https', sameSite: 'lax', path: root, maxAge: COOKIE_TTL_S * 1000,
    });
    return true;
  }
  if (cookieLeft > 0) return true;
  deny(req, res, page);
  return false;
}
