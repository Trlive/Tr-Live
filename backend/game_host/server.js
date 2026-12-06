#!/usr/bin/env node
// Game Center oyun sunucusu: HTML5 oyunlarının statik dosyalarını AYRI BİR KÖKENDEN (ayrı alan adı / port) sunar.
//
// Neden ayrı süreç ve ayrı köken:
//  * Oyun sayfası ana API'nin çerezlerine, yerel depolamasına, oturum biletine erişemez (tarayıcı köken sınırı).
//  * Oyun dosyaları ana API sürecinde ÇALIŞTIRILMAZ; bu sunucu yalnız dosya verir, sunucu tarafı oyun kodu çalıştırmaz.
//  * Her oyun sürümü kendi klasöründedir (/games/<oyun>/<sürüm>/): yeni sürüm eskisini ezmez, owner panelden geri dönebilir.
//
// Güvenlik başlıkları: sıkı CSP (yalnız kendi kökeni + yapılandırılmış API kökeni), kamera/mikrofon/konum KAPALI
// (Permissions-Policy), çerçeveye gömülme yok, yönlendiren bilgisi gönderilmez, MIME koklama kapalı.
//
// Yapılandırma (ortam değişkeni):
//   GAME_HOST_PORT   dinlenecek port (varsayılan 3300)
//   GAME_API_ORIGIN  oyunların konuşacağı API kökeni, ör. https://api.ornek.com (zorunlu; https ya da http://localhost)
//
// Çalıştırma: GAME_API_ORIGIN=https://api.ornek.com node game_host/server.js
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
  '.woff2': 'font/woff2', '.wasm': 'application/wasm',
};

/** API kökeni: yalnız https (yerel geliştirmede http://localhost / 127.0.0.1). Yol, sorgu, parça kabul edilmez. */
export function apiOrigin(raw) {
  try {
    const u = new URL(String(raw ?? ''));
    const local = u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
    if (u.protocol !== 'https:' && !local) return null;
    if ((u.pathname !== '/' && u.pathname !== '') || u.search || u.hash || u.username || u.password) return null;
    return u.origin;
  } catch {
    return null;
  }
}

export function securityHeaders(api) {
  return {
    'Content-Security-Policy': [
      "default-src 'self'",
      `connect-src 'self' ${api}`,
      "img-src 'self' data: https:",
      "media-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self'",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-src 'none'",
      "frame-ancestors 'none'",
    ].join('; '),
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), bluetooth=(), display-capture=()',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
  };
}

/** İstek yolunu public/ altındaki bir dosyaya çevirir; dışarı çıkan, gizli ya da garip yol null döner. */
export function resolvePath(urlPath) {
  let p;
  try {
    p = decodeURIComponent(String(urlPath).split('?')[0].split('#')[0]);
  } catch {
    return null;
  }
  if (p.includes('\0') || p.includes('\\')) return null;
  if (p.endsWith('/')) p += 'index.html';
  const segs = p.split('/').filter(Boolean);
  if (segs.some((s) => s === '..' || s === '.' || s.startsWith('.'))) return null;
  const full = path.join(ROOT, ...segs);
  if (!full.startsWith(ROOT + path.sep)) return null;
  return full;
}

export function createGameHost({ api = apiOrigin(process.env.GAME_API_ORIGIN) } = {}) {
  if (!api) throw new Error('GAME_API_ORIGIN geçerli bir https kökeni olmalı (ör. https://api.ornek.com).');
  const headers = securityHeaders(api);
  const config = `window.TRGC_CONFIG=Object.freeze(${JSON.stringify({ api })});\n`;

  return http.createServer(async (req, res) => {
    const send = (code, body, extra = {}) => {
      res.writeHead(code, { ...headers, ...extra });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'Method Not Allowed', { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
    const url = req.url || '/';
    if (url === '/healthz') return send(200, 'ok', { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    if (url.split('?')[0] === '/sdk/config.js') {
      return send(200, config, { 'Content-Type': TYPES['.js'], 'Cache-Control': 'no-cache' });
    }
    const file = resolvePath(url);
    const type = file && TYPES[path.extname(file).toLowerCase()];
    if (!file || !type) return send(404, 'Not Found', { 'Content-Type': 'text/plain; charset=utf-8' });
    try {
      const st = await stat(file);
      if (!st.isFile()) return send(404, 'Not Found', { 'Content-Type': 'text/plain; charset=utf-8' });
      const body = await readFile(file);
      // Sürümlü oyun dosyaları değişmez (yeni sürüm yeni klasör): uzun önbellek. HTML ve SDK her açılışta denetlenir.
      const versioned = /^\/games\/[a-z0-9-]+\/v\d+\//.test(url) && !file.endsWith('.html');
      return send(200, body, { 'Content-Type': type, 'Cache-Control': versioned ? 'public, max-age=31536000, immutable' : 'no-cache' });
    } catch {
      return send(404, 'Not Found', { 'Content-Type': 'text/plain; charset=utf-8' });
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const port = Number(process.env.GAME_HOST_PORT || 3300);
  const server = createGameHost();
  server.listen(port, () => console.log(JSON.stringify({ level: 'info', event: 'game_host_listening', port })));
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
