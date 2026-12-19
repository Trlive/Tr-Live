// Çalışan Express uygulamasından TÜM HTTP adreslerini (tam yol + yöntem) çıkarır.
//
// route_map.mjs kaynağı metin olarak tarar ve router bağlama zincirini çözemez (iç içe router.use). Bu araç
// `router` paketinin prototipini app.js yüklenmeden ÖNCE sarar; böylece her router'ın kendi adresleri ve
// hangi yola bağlandığı gerçek çalışma zamanında kaydedilir. Yetki taraması (authz_probe) bu listeyi kullanır.
//
// Kullanım: const { inventory } = await import('./route_inventory.mjs'); const routes = await inventory();
// (Uygulamayı içe aktardığı için DATABASE_URL vb. ortam değişkenleri önceden ayarlanmış olmalı.)
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Router = require('router');

const META = Symbol('trRoutes');
const metaOf = (r) => (r[META] ??= { routes: [], mounts: [] });

const origRoute = Router.prototype.route;
Router.prototype.route = function route(path) {
  const r = origRoute.call(this, path);
  const m = metaOf(this);
  // Yöntemler route nesnesine sonradan eklenir; okunurken r.methods'tan alınır.
  m.routes.push({ path, route: r });
  return r;
};

const origUse = Router.prototype.use;
Router.prototype.use = function use(...args) {
  let path = '/';
  let fns = args;
  if (typeof args[0] === 'string' || args[0] instanceof RegExp || Array.isArray(args[0])) {
    path = args[0];
    fns = args.slice(1);
  }
  for (const fn of fns.flat(Infinity)) {
    // Alt router (express.Router()) veya app (express()) — ikisinin de kayıtlı adresleri olabilir.
    const sub = fn && (fn[META] ? fn : fn.router?.[META] ? fn.router : null);
    if (sub || (fn && typeof fn.handle === 'function' && typeof fn.route === 'function')) {
      metaOf(this).mounts.push({ path, router: sub ?? fn });
    }
  }
  return origUse.apply(this, args);
};

const join = (a, b) => {
  const s = `${a === '/' ? '' : a}${b === '/' ? '' : b}`;
  return s === '' ? '/' : s.replace(/\/{2,}/g, '/');
};

function collect(router, prefix, out, seen) {
  if (!router || seen.has(router)) return;
  seen.add(router);
  const m = router[META];
  if (!m) return;
  for (const { path, route } of m.routes) {
    if (typeof path !== 'string') continue;
    const methods = Object.keys(route.methods || {}).filter((k) => k !== '_all').map((k) => k.toUpperCase());
    if (route.methods?._all) methods.push('ALL');
    for (const method of methods) out.push({ method, path: join(prefix, path) });
  }
  for (const { path, router: sub } of m.mounts) {
    if (typeof path !== 'string') continue;
    collect(sub, join(prefix, path), out, new Set(seen));
  }
}

export async function inventory() {
  const { app } = await import('../../src/app.js');
  const out = [];
  collect(app.router, '/', out, new Set());
  const key = (r) => `${r.method} ${r.path}`;
  const uniq = new Map();
  for (const r of out) uniq.set(key(r), r);
  return [...uniq.values()].sort((a, b) => key(a).localeCompare(key(b)));
}
