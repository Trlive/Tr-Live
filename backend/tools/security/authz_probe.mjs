#!/usr/bin/env node
// Yetki taraması (DAST): sunucunun bütün adreslerine (route_inventory) iki kimlikle istek atar.
//
//   1) Tokensız   → kimlik isteyen her adres 401/403/404 dönmeli. Başka bir yanıt (200/400/409/422/500)
//                   isteğin kimlik kontrolünden ÖNCE işleyiciye ulaştığını gösterir.
//   2) Normal kullanıcı (yeni kayıt, hiçbir rolü yok) → /api/admin/* ve yönetim uçları 401/403/404 dönmeli.
//
// Bilerek herkese açık olan adresler PUBLIC listesinde gerekçesiyle durur; listede olmayan her sapma raporlanır.
// YALNIZ atılabilir test veritabanında çalıştırın (kayıt oluşturur). Canlı adrese istek atmaz: uygulamayı
// bu süreçte 127.0.0.1'de açar.
//
// Kullanım: DATABASE_URL=postgresql://…/sec_probe JWT_SECRET=… NODE_ENV=test node tools/security/authz_probe.mjs [--json çıktı.json]
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { inventory } from './route_inventory.mjs';

// Bilerek kimliksiz adresler: yol deseni → gerekçe. Desen tam yol (parametreli) ile eşleşir.
export const PUBLIC = [
  [/^\/api\/auth\//, 'giriş / kayıt / şifre sıfırlama (kendi hız sınırı ve doğrulaması var)'],
  [/^\/api\/verify\//, 'telefon/e-posta doğrulama kodu'],
  [/^\/livekit\/webhook/, 'LiveKit olayı (imza ile doğrulanır)'],
  [/^\/pay\//, 'web ödeme sayfası + sağlayıcı geri çağrısı (imza ile doğrulanır)'],
  [/^\/dealer-api\//, 'bayi API (API anahtarı ile)'],
  [/^\/api\/activity-provider\//, 'oyun sağlayıcısı (HMAC imzası)'],
  [/^\/api\/game-center\/(providers|wallet)\//, 'oyun sağlayıcısı / Coin geçidi (HMAC imzası)'],
  [/^\/api\/activity-play\//, 'oyun sayfası (oyun bileti ile)'],
  [/^\/api\/game-center\/play\//, 'oyun sayfası (oyun bileti ile)'],
  [/^\/(g|games|uploads|room-activities|room-game|dealer-topup)(\/|$)/, 'statik / WebView sayfası'],
  [/^\/api\/(health|ready|version|config|app-config|legal|i18n|status)/, 'sistem bilgisi'],
  [/^\/api\/system\//, 'sistem bilgisi'],
  [/^\/(health|ready|robots\.txt|$)/, 'sağlık / kök'],
  // Bilerek misafire açık içerik (2026-12-19 taramasında tek tek incelendi): yalnız herkese açık alanlar döner.
  [/^\/api\/app\/config$/, 'uygulama yapılandırması (gizli değer içermez)'],
  [/^\/api\/banners$/, 'ana sayfa afişleri'],
  [/^\/api\/posts(\/:id\/comments)?$/, 'herkese açık gönderi akışı (gizli hesaplar süzülür)'],
  [/^\/api\/push\/latest$/, 'son genel duyuru (IP sınırlı)'],
  [/^\/api\/rooms(\/countries)?$/, 'herkese açık oda listesi (şifreli / gizli odalar süzülür)'],
  [/^\/api\/client-errors$/, 'istemci hata bildirimi (IP başına 30/saat, gövde kırpılır)'],
];

const fill = (p) => p.replace(/:([A-Za-z_]\w*)\??/g, (_, n) => (/id$/i.test(n) ? randomUUID() : 'x1'));
const ok401 = (s) => s === 401 || s === 403 || s === 404 || s === 405;
const isPublic = (path) => PUBLIC.find(([re]) => re.test(path))?.[1] ?? null;
const isAdminPath = (path) => /^\/api\/admin(\/|$)/.test(path);

export async function probe({ log = () => {} } = {}) {
  const routes = await inventory();
  const { app } = await import('../../src/app.js');
  const server = await new Promise((res) => { const s = app.listen(0, '127.0.0.1', () => res(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, token) => {
    const m = method === 'ALL' ? 'GET' : method;
    const r = await fetch(base + path, {
      method: m,
      headers: { 'Content-Type': 'application/json', 'X-App-Version': '9.9.9', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: m === 'GET' || m === 'HEAD' ? undefined : '{}',
      redirect: 'manual',
    }).catch((e) => ({ status: 0, text: async () => String(e) }));
    let body = '';
    try { body = (await r.text()).slice(0, 160); } catch { /* yok */ }
    return { status: r.status, body };
  };
  const uname = `probe_${Date.now().toString(36)}`;
  const reg = await fetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: uname, password: 'Sifre1234x', displayName: 'Tarama' }),
  });
  const regBody = await reg.json().catch(() => ({}));
  const token = regBody.token ?? regBody.accessToken;
  if (!token) throw new Error(`normal kullanıcı oluşturulamadı: ${reg.status} ${JSON.stringify(regBody).slice(0, 200)}`);

  const findings = [];
  const stats = { anon: {}, admin: {} };
  const bump = (o, k) => { o[k] = (o[k] || 0) + 1; };
  let n = 0;
  for (const r of routes) {
    const path = fill(r.path);
    const pub = isPublic(r.path);
    const anon = await call(r.method, path);
    bump(stats.anon, anon.status);
    if (!pub && !ok401(anon.status)) findings.push({ kind: 'anon', method: r.method, route: r.path, status: anon.status, body: anon.body });
    if (isAdminPath(r.path)) {
      const u = await call(r.method, path, token);
      bump(stats.admin, u.status);
      if (!ok401(u.status)) findings.push({ kind: 'user->admin', method: r.method, route: r.path, status: u.status, body: u.body });
    }
    if (++n % 100 === 0) log(`${n}/${routes.length}`);
  }
  await new Promise((res) => server.close(res));
  return { total: routes.length, stats, findings };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const out = await probe({ log: (s) => process.stderr.write(s + '\n') });
  const ji = process.argv.indexOf('--json');
  if (ji > 0) writeFileSync(process.argv[ji + 1], JSON.stringify(out, null, 2));
  console.log(`adres: ${out.total}, sapma: ${out.findings.length}, durumlar: ${JSON.stringify(out.stats)}`);
  for (const f of out.findings) console.log(`${f.kind}\t${f.status}\t${f.method} ${f.route}\t${f.body.replace(/\s+/g, ' ')}`);
  process.exit(0);
}
