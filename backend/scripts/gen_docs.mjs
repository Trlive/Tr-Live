// Koddan doküman üretir: veritabanı şeması, API uçları, gerçek zamanlı (WebSocket) olaylar.
// Çalıştır: cd backend && node scripts/gen_docs.mjs   →  docs/generated/*.md
// Dokümanlar elle yazılmaz; kod değişince bu komut yeniden çalıştırılır, böylece her zaman kodla aynıdır.
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const backend = join(here, '..');
const src = join(backend, 'src');
const out = join(backend, '..', 'docs', 'generated');
mkdirSync(out, { recursive: true });
const read = (p) => readFileSync(p, 'utf8');
const stamp = `> Otomatik üretildi: \`node backend/scripts/gen_docs.mjs\`. Elle düzenlemeyin.\n`;

// ---------------------------------------------------------------- Veritabanı
function splitTopLevel(body) {
  const parts = [];
  let depth = 0, cur = '', q = false;
  for (const ch of body) {
    if (ch === "'") q = !q;
    if (!q && ch === '(') depth++;
    if (!q && ch === ')') depth--;
    if (!q && ch === ',' && depth === 0) { parts.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}
function matchParen(s, open) {
  let depth = 0, q = false;
  for (let i = open; i < s.length; i++) {
    const ch = s[i];
    if (ch === "'") q = !q;
    if (q) continue;
    if (ch === '(') depth++;
    else if (ch === ')') { depth--; if (depth === 0) return i; }
  }
  return -1;
}
const stripComments = (sql) => sql.replace(/--[^\n]*/g, '');
const migDir = join(src, 'migrations');
const migFiles = readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort();
const tables = new Map(); // ad -> { columns: Map(col -> {type, file}), constraints: [], indexes: [], created }
const getT = (n) => {
  if (!tables.has(n)) tables.set(n, { columns: new Map(), constraints: [], indexes: [], created: null });
  return tables.get(n);
};
for (const f of migFiles) {
  const sql = stripComments(read(join(migDir, f)));
  // Sonradan kaldırılan tablo belgede kalmasın (ör. coin_issuances).
  for (const m of sql.matchAll(/DROP TABLE(?:\s+IF EXISTS)?\s+([^;]+);/gi)) {
    for (const n of m[1].split(',')) tables.delete(n.trim().split(/\s+/)[0].toLowerCase());
  }
  for (const m of sql.matchAll(/CREATE TABLE IF NOT EXISTS\s+([a-z_]+)\s*\(/gi)) {
    const t = getT(m[1].toLowerCase());
    t.created ??= f;
    const open = m.index + m[0].length - 1;
    const close = matchParen(sql, open);
    for (const part of splitTopLevel(sql.slice(open + 1, close))) {
      const p = part.replace(/\s+/g, ' ').trim();
      if (/^(PRIMARY KEY|UNIQUE|CHECK|FOREIGN KEY|CONSTRAINT)\b/i.test(p)) { t.constraints.push(p); continue; }
      const [col, ...rest] = p.split(' ');
      if (!t.columns.has(col)) t.columns.set(col, { type: rest.join(' '), file: f });
    }
  }
  for (const m of sql.matchAll(/ALTER TABLE\s+(?:IF EXISTS\s+)?([a-z_]+)\s+([^;]+);/gi)) {
    const t = getT(m[1].toLowerCase());
    for (const piece of splitTopLevel(m[2])) {
      const a = /^ADD COLUMN(?: IF NOT EXISTS)?\s+([a-z_]+)\s+(.+)$/is.exec(piece.replace(/\s+/g, ' ').trim());
      if (a && !t.columns.has(a[1])) t.columns.set(a[1], { type: a[2], file: f });
    }
  }
  for (const m of sql.matchAll(/CREATE (UNIQUE )?INDEX(?: IF NOT EXISTS)?\s+([a-z_0-9]+)\s+ON\s+([a-z_]+)\s*([^;]+);/gi)) {
    getT(m[3].toLowerCase()).indexes.push(`${m[1] ? 'UNIQUE ' : ''}${m[2]} ${m[4].replace(/\s+/g, ' ').trim()}`);
  }
}
const real = [...tables.entries()].filter(([, t]) => t.created).sort(([a], [b]) => a.localeCompare(b));
let db = `# Veritabanı şeması\n\n${stamp}\n**${real.length} tablo** (ve migration kaydını tutan \`schema_migrations\`), ${migFiles.length} migration dosyası.\n\n`;
db += real.map(([n]) => `[${n}](#${n})`).join(' · ') + '\n\n';
for (const [n, t] of real) {
  db += `## ${n}\n\nOluşturan: \`${t.created}\`\n\n| Sütun | Tür / kural | Ekleyen |\n|---|---|---|\n`;
  for (const [c, v] of t.columns) db += `| ${c} | \`${v.type.replace(/\|/g, '\\|')}\` | ${v.file.split('_')[0]} |\n`;
  if (t.constraints.length) db += `\nKısıtlar: ${t.constraints.map((x) => `\`${x}\``).join(', ')}\n`;
  if (t.indexes.length) db += `\nİndeksler:\n${t.indexes.map((x) => `- \`${x}\``).join('\n')}\n`;
  db += '\n';
}
writeFileSync(join(out, 'database.md'), db);

// ---------------------------------------------------------------- API
// Modüler düzen: app.js router'ları bir ön eke bağlar (app.use('/api/x', xRouter)); bazı dosyalar (ör. admin)
// kendi içinde alt router'ları aynı ön eke ekler (router.use(subRouter)). Bu çözümleyici ön ekleri bu iki
// kaynaktan ZİNCİRLEYEREK her ucun TAM adresini çıkarır. Böylece dosya taşınsa da adresler doğru üretilir.
const SKIP_DIRS = new Set(['migrations', 'tests', 'node_modules', 'samples']);
const jsFiles = [];
const walkJs = (d) => {
  for (const n of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, n.name);
    if (n.isDirectory()) { if (!SKIP_DIRS.has(n.name)) walkJs(p); }
    else if (n.name.endsWith('.js') && !n.name.endsWith('.test.js')) jsFiles.push(p);
  }
};
walkJs(src);
const relOf = (p) => p.slice(src.length + 1);

// Her dosya için: import haritası (yerel ad → {file, orig}), router değişkenleri, uçlar (holder'a göre), alt-use'lar.
const importsOf = new Map();       // relFile → Map(localName → {file, orig})
const routesByHolder = new Map();  // `${relFile}::${holder}` → [{method, path, auth, limits, note}]
const subUses = new Map();         // `${relFile}::${parentHolder}` → [{local, path}]
const fileOfHolders = new Map();   // relFile → Set(holder)
const gateOf = new Map();          // `${relFile}::${holder}` → kapı düzeyi (alt yönlendirici ebeveynininkini devralır)
const GATES = ['açık', '🔒', '🛠', '👑', '🔑'];
const gateLevel = (text) => (/\brequireOwner\b/.test(text) ? 4 : /\brequireSuperAdmin\b/.test(text) ? 3 : /\brequireStaff\b/.test(text) ? 2 : /\brequireAuth\b/.test(text) ? 1 : 0);

for (const p of jsFiles) {
  const rel = relOf(p);
  const code = read(p);
  const imap = new Map();
  for (const m of code.matchAll(/import\s*\{([^}]*)\}\s*from\s*'(\.[^']+?)\.js'/g)) {
    const specAbs = join(dirname(p), `${m[2]}.js`);
    const specRel = relOf(specAbs);
    for (const piece of m[1].split(',')) {
      const t = piece.trim();
      const mm = /^(\w+)(?:\s+as\s+(\w+))?$/.exec(t);
      if (mm) imap.set(mm[2] || mm[1], { file: specRel, orig: mm[1] });
    }
  }
  importsOf.set(rel, imap);
  // Yönlendiricinin tamamına konan kapı: holder.use(requireAuth[, requireStaff | requireSuperAdmin | requireOwner]).
  for (const m of code.matchAll(/\b(\w+)\.use\(([^\n]*)/g)) {
    const level = gateLevel(m[2].split('=>')[0]);
    if (/router$/i.test(m[1]) && level > 0) gateOf.set(`${rel}::${m[1]}`, Math.max(level, gateOf.get(`${rel}::${m[1]}`) ?? 0));
  }
  const holders = new Set();
  for (const m of code.matchAll(/\b(\w+)\.(get|post|put|patch|delete|all)\(\s*'([^']*)'([^\n]*)/g)) {
    const [, holder, method, path, tail] = m;
    if (!/router$/i.test(holder)) continue;
    const level = gateLevel(tail); const optional = /optionalAuth/.test(tail);
    const limits = [...tail.matchAll(/(?:userLimit|ipLimit)\('([a-z_0-9]+)'/g)].map((x) => x[1]);
    // Uçtan hemen önceki yorum satırı açıklama olarak alınır.
    const before = code.slice(0, m.index).split('\n');
    let note = '';
    for (let i = before.length - 2; i >= 0 && i >= before.length - 4; i--) {
      const l = before[i].trim();
      if (l.startsWith('//')) { note = l.replace(/^\/\/\s*/, ''); break; }
      if (l && !l.startsWith('*') && !l.startsWith('/**')) break;
    }
    const key = `${rel}::${holder}`;
    if (!routesByHolder.has(key)) routesByHolder.set(key, []);
    routesByHolder.get(key).push({ method: method.toUpperCase(), path, level, optional, limits, note });
    holders.add(holder);
  }
  // Alt router bağlamaları: parentRouter.use([ '/x', ] subRouter)
  for (const m of code.matchAll(/\b(\w+)\.use\(\s*(?:'([^']*)'\s*,\s*)?([A-Za-z_$][\w$]*)\s*\)/g)) {
    const [, parent, subPath, sub] = m;
    if (!/router$/i.test(parent) || !/router$/i.test(sub)) continue;
    const key = `${rel}::${parent}`;
    if (!subUses.has(key)) subUses.set(key, []);
    subUses.get(key).push({ local: sub, path: subPath || '' });
  }
  fileOfHolders.set(rel, holders);
}

// app.js bağlamaları: app.use('/prefix', router1[, router2...]) → (hedef dosya::export) → ön ek.
const appCode = read(join(src, 'app.js'));
const appImports = importsOf.get('app.js') || new Map();
const prefixOf = new Map(); // `${relFile}::${exportVar}` → ön ek
for (const m of appCode.matchAll(/app\.use\(\s*'([^']+)'\s*,([^;]+)\)/g)) {
  const prefix = m[1];
  for (const am of m[2].matchAll(/\b([A-Za-z_$][\w$]*)\b/g)) {
    if (!/router$/i.test(am[1])) continue;
    const imp = appImports.get(am[1]);
    if (!imp) continue;
    const key = `${imp.file}::${imp.orig}`;
    if (!prefixOf.has(key)) prefixOf.set(key, prefix);
  }
}
// Zincirleme: bir dosyada parentRouter.use(subRouter) ise, alt router ebeveynin ön ekini (varsa + alt yol) devralır.
let changed = true;
while (changed) {
  changed = false;
  for (const [key, subs] of subUses) {
    const parentPrefix = prefixOf.get(key);
    if (parentPrefix == null) continue;
    const pfile = key.slice(0, key.indexOf('::'));
    for (const s of subs) {
      const imp = (importsOf.get(pfile) || new Map()).get(s.local);
      if (!imp) continue;
      const childKey = `${imp.file}::${imp.orig}`;
      const childPrefix = (parentPrefix + s.path).replace(/\/+$/, '') || parentPrefix;
      if (!prefixOf.has(childKey)) { prefixOf.set(childKey, childPrefix); changed = true; }
      if ((gateOf.get(key) ?? 0) > (gateOf.get(childKey) ?? 0)) { gateOf.set(childKey, gateOf.get(key)); changed = true; }
    }
  }
}

// Üret: dosyaya göre grupla; her ucun tam adresi ön ek + yol.
let total = 0;
let unresolved = 0;
const sections = [];
const byFile = new Map(); // relFile → rows[]
for (const [key, routes] of [...routesByHolder.entries()].sort(([a], [b]) => a.localeCompare(b))) {
  const sep = key.indexOf('::');
  const rel = key.slice(0, sep);
  const holder = key.slice(sep + 2);
  const prefix = prefixOf.get(key);
  if (prefix == null) unresolved += routes.length;
  if (!byFile.has(rel)) byFile.set(rel, []);
  for (const r of routes) {
    const full = prefix == null ? `(?) ${r.path}` : `${prefix}${r.path === '/' ? '' : r.path}`.replace(/\/\//g, '/');
    const level = Math.max(r.level, gateOf.get(key) ?? 0);
    const auth = level === 0 && r.optional ? '(isteğe bağlı)' : GATES[level];
    byFile.get(rel).push(`| ${r.method} | \`${full}\` | ${auth} | ${r.limits.join(', ')} | ${r.note.replace(/\|/g, '/')} | \`${holder}\` |`);
    total += 1;
  }
}
let api = `# API uçları\n\n${stamp}\nKimlik: **🔒** giriş gerekli · **🛠** yönetici + yardımcı admin (destek) · **👑** yalnızca yönetici · **🔑** yalnızca işletme sahibi (2FA) · açık: kapı uçun içinde denetlenir ya da herkese açıktır · **⏱** hız sınırı adı. (?) = ön eki çözülemeyen (dinamik bağlanan) router.\n\n`;
api += `**Toplam ${total} uç** (${byFile.size} dosya).\n\n`;
for (const [rel, rows] of [...byFile.entries()].sort(([a], [b]) => a.localeCompare(b))) {
  sections.push(`## ${rel}\n\n| Yöntem | Yol | Kimlik | ⏱ | Not | Router |\n|---|---|---|---|---|---|\n${rows.join('\n')}\n`);
}
api += sections.join('\n');
writeFileSync(join(out, 'api.md'), api);

// ---------------------------------------------------------------- Gerçek zamanlı olaylar
const files = [];
const walk = (d) => { for (const n of readdirSync(d, { withFileTypes: true })) { const p = join(d, n.name); if (n.isDirectory()) { if (n.name !== 'migrations') walk(p); } else if (n.name.endsWith('.js')) files.push(p); } };
walk(src);
const events = new Map(); // tür -> {how:Set, where:Set}
for (const p of files) {
  const code = read(p);
  const rel = p.slice(src.length + 1);
  for (const m of code.matchAll(/hub\.(broadcastRoom|broadcastGlobal|sendToUser)\(([^;]*?)type:\s*'([a-z_]+)'/gs)) {
    const e = events.get(m[3]) ?? { how: new Set(), where: new Set() };
    e.how.add({ broadcastRoom: 'odaya', broadcastGlobal: 'herkese', sendToUser: 'kişiye' }[m[1]]);
    e.where.add(rel);
    events.set(m[3], e);
  }
  for (const m of code.matchAll(/safeSend\(ws,\s*\{\s*type:\s*'([a-z_]+)'/g)) {
    const e = events.get(m[1]) ?? { how: new Set(), where: new Set() };
    e.how.add('bağlantıya'); e.where.add(rel); events.set(m[1], e);
  }
  // Çevrimiçi durumu: realtime.js içinde izleyen bağlantılara giden olay nesneleri.
  if (rel.endsWith('realtime.js')) {
    for (const m of code.matchAll(/const payload = \{ type: '([a-z_]+)'/g)) {
      const e = events.get(m[1]) ?? { how: new Set(), where: new Set() };
      e.how.add('izleyenlere'); e.where.add(rel); events.set(m[1], e);
    }
  }
}
// realtime.js modüler düzende src/infrastructure/websocket/ altında; yolu dinamik bul (taşınırsa kırılmasın).
const realtimePath = files.find((p) => p.endsWith('realtime.js'));
const realtime = realtimePath ? read(realtimePath) : '';
const inbound = [...new Set([...realtime.matchAll(/data\.type === '([a-z_]+)'/g)].map((m) => m[1]))];
let ev = `# Gerçek zamanlı olaylar (WebSocket \`/ws\`)\n\n${stamp}\nBağlantı: \`wss://SUNUCU/ws?token=JWT\`. Mesajlar JSON, her mesajda \`type\` alanı var.\n\n`;
ev += `## İstemciden sunucuya\n\n${inbound.map((t) => `- \`${t}\``).join('\n')}\n\n`;
ev += `## Sunucudan istemciye (${events.size} tür)\n\n| Tür | Kime | Gönderen dosya |\n|---|---|---|\n`;
for (const [t, e] of [...events.entries()].sort(([a], [b]) => a.localeCompare(b))) ev += `| \`${t}\` | ${[...e.how].join(', ')} | ${[...e.where].join(', ')} |\n`;
writeFileSync(join(out, 'realtime.md'), ev);

console.log(`database.md: ${real.length} tablo · api.md: ${total} uç · realtime.md: ${events.size} olay`);
