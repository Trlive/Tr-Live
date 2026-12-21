// Paket 1 — trlive_app yetkileri koda göre: db_roles.sql'deki finansal tablo kısıtları, uygulama kodundaki her UPDATE / DELETE
// ifadesini karşılamalı. Kod yeni bir sütunu güncellemeye başlarsa (ya da defter tablosuna UPDATE/DELETE eklenirse) bu test
// düşer; canlıda "permission denied" yerine geliştirmede yakalanır.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** `dir` altındaki tüm .js dosyaları, kökten göreli 'src/a/b.js' biçiminde ('src/**\/*.js' karşılığı).
 *  fs.globSync yalnızca Node 22+'da var; engines ">=20" olduğundan Node 20 uyumlu yürüyücü kullanılır. */
function jsFiles(root, dir) {
  const out = [];
  for (const e of readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...jsFiles(root, rel));
    else if (e.isFile() && e.name.endsWith('.js')) out.push(rel);
  }
  return out;
}

const SQL = readFileSync(path.resolve(here, '../../deploy/oracle/db_roles.sql'), 'utf8');
const SRC = jsFiles(path.resolve(here, '..'), 'src')
  .filter((f) => !f.includes('/migrations/'))
  .map((f) => [f, readFileSync(path.resolve(here, '..', f), 'utf8')]);

/** db_roles.sql: "-- @append-only: a, b" ve "-- @update t: c1, c2" satırları (SQL bu listelerden üretilmiştir). */
function policy() {
  const append = (SQL.match(/^-- @append-only: (.+)$/m)?.[1] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const cols = {};
  for (const m of SQL.matchAll(/^-- @update ([a-z_]+): (.+)$/gm)) cols[m[1]] = m[2].split(',').map((s) => s.trim());
  const nodelete = (SQL.match(/^-- @no-delete: (.+)$/m)?.[1] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return { append, cols, nodelete };
}

/** Koddaki "UPDATE <tablo> [takma ad] SET ..." ifadelerinin atanan sütunları. */
function updatesOf(table) {
  const out = [];
  const re = new RegExp(`UPDATE\\s+${table}\\b(?:\\s+(?!SET\\b)[a-z]+)?\\s+SET\\s+([\\s\\S]*?)(?:\\bWHERE\\b|\\bFROM\\b|\\bRETURNING\\b|\`)`, 'g');
  for (const [f, s] of SRC) {
    for (const m of s.matchAll(re)) {
      let depth = 0; let cur = ''; const parts = [];
      for (const ch of m[1]) {
        if (ch === '(') depth += 1;
        if (ch === ')') depth -= 1;
        if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch;
      }
      parts.push(cur);
      for (const p of parts) {
        const col = p.trim().match(/^([a-z_]+)\s*=/)?.[1] ?? (p.includes('${') ? '<dinamik>' : null);
        if (col) out.push({ f, col });
      }
    }
  }
  return out;
}

test('defter tabloları yalnızca eklenebilir: kodda UPDATE / DELETE yok', () => {
  const { append } = policy();
  assert.ok(append.includes('wallet_transactions') && append.includes('financial_audit_logs'), 'politika satırı okunamadı');
  const bad = [];
  for (const t of append) {
    for (const [f, s] of SRC) {
      if (new RegExp(`\\bUPDATE\\s+${t}\\b|\\bDELETE\\s+FROM\\s+${t}\\b|\\bTRUNCATE\\b[^;\`]*\\b${t}\\b`).test(s)) bad.push(`${f}: ${t}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('sütun düzeyinde UPDATE: kodun güncellediği her sütun db_roles.sql izninde', () => {
  const { cols } = policy();
  assert.ok(Object.keys(cols).length >= 8, 'politika satırları okunamadı');
  const bad = [];
  for (const [t, allowed] of Object.entries(cols)) {
    const found = updatesOf(t);
    for (const { f, col } of found) if (!allowed.includes(col)) bad.push(`${f}: ${t}.${col}`);
  }
  assert.deepEqual(bad, []);
});

test('silme izni kaldırılan tablolarda kod DELETE yapmıyor', () => {
  const { nodelete, append } = policy();
  const bad = [];
  for (const t of [...nodelete, ...append]) {
    for (const [f, s] of SRC) if (new RegExp(`\\bDELETE\\s+FROM\\s+${t}\\b`).test(s)) bad.push(`${f}: ${t}`);
  }
  assert.deepEqual(bad, []);
});

test('dinamik tablo adlı UPDATE ifadeleri bilinen listede (yeni eklenirse gözden geçirilmeli)', () => {
  const hits = [];
  for (const [f, s] of SRC) for (const m of s.matchAll(/UPDATE \$\{([^}]+)\} SET ([a-z_]+)/g)) hits.push(`${f}: ${m[1]} → ${m[2]}`);
  // Hepsi: katalog gizleme (is_active), ödeme durumu (status) ve medya yolu. Durum tablolarında status/paid_* izinli.
  for (const h of hits) assert.match(h, /→ (is_active|status|\$)/, h);
});

test('politika satırları ile SQL aynı (liste değişip SQL unutulmasın)', () => {
  const { append, cols, nodelete } = policy();
  assert.ok(SQL.includes(`string_to_array('${append.join(',')}', ',')`), 'yalnızca eklenebilir liste SQL ile aynı olmalı');
  assert.ok(SQL.includes(`string_to_array('${nodelete.join(',')}', ',')`), 'silme yok listesi SQL ile aynı olmalı');
  for (const [t, c] of Object.entries(cols)) assert.ok(SQL.includes(`('${t}', '${c.join(', ')}')`), `${t} sütunları SQL ile aynı olmalı`);
});

test('yalnızca eklenebilir tablolarda satır kilidi (FOR UPDATE / SHARE) yok — UPDATE yetkisi gerektirirdi', () => {
  const { append } = policy();
  const bad = [];
  for (const [f, s] of SRC) {
    for (const m of s.matchAll(/`[^`]*`/g)) {
      if (!/FOR\s+(UPDATE|SHARE|NO KEY UPDATE|KEY SHARE)\b/.test(m[0])) continue;
      for (const t of append) if (new RegExp(`\\b${t}\\b`).test(m[0])) bad.push(`${f}: ${t}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('finance_owners: uygulama kodu yazmıyor ve db_roles.sql uygulamaya yalnızca okuma veriyor', () => {
  assert.match(SQL, /^-- @read-only: finance_owners$/m);
  assert.match(SQL, /REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON finance_owners FROM trlive_app/);
  const bad = SRC.filter(([, s]) => /\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE)\s+finance_owners\b/.test(s)).map(([f]) => f);
  assert.deepEqual(bad, [], 'owner listesini yalnızca sunucu (kurulum / panel) yazar');
});

test('finance_guard ekonomi anahtar listesi (en son tanımlayan migration) OWNER_CONFIG_KEYS ile aynı', async () => {
  // Liste 128'de başladı; sonraki migration'lar işlevi yeniden tanımlayabilir (164: mağaza fiyat farkı). Geçerli olan en sonuncusu.
  const dir = path.resolve(here, '../src/migrations');
  const last = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
    .filter((f) => /owner_keys text\[\] := ARRAY\[/.test(readFileSync(path.join(dir, f), 'utf8'))).pop();
  const mig = readFileSync(path.join(dir, last), 'utf8');
  const arr = mig.match(/owner_keys text\[\] := ARRAY\[([\s\S]*?)\];/)[1].match(/'([A-Za-z]+)'/g).map((x) => x.slice(1, -1)).sort();
  const { OWNER_CONFIG_KEYS } = await import('../src/modules/admin/admin_security.routes.js');
  assert.deepEqual(arr, [...OWNER_CONFIG_KEYS].sort());
});
