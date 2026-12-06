#!/usr/bin/env node
// Backend modülleri arası import grafiği (src/modules/<modül>/... → başka bir modül).
//
// Neden: modüller klasör olarak ayrıldı ama bağımlılık yönü hiçbir yerde denetlenmiyordu. 2.163.7 ölçümü:
// 25 modülden 21'i tek bir döngüsel bağımlılık kümesinde. Bunu tek seferde çözmek yeniden yazım olur (kural:
// taşıma ile davranış değişikliği aynı sürümde olmaz). Bu araç ve testi (test/module_graph.test.js) mevcut
// kenarları dondurur: YENİ bir modüller arası bağımlılık ancak bilerek eklenir, kaldırılan kenar da kayda geçer.
//
// Kullanım:
//   node tools/module_graph.mjs            özet (kenar sayısı, döngüsel küme, en bağımlı modüller)
//   node tools/module_graph.mjs --write    test/module_graph.json anlık görüntüsünü yeniler (bilerek değişince)
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MODS = join(ROOT, 'src', 'modules');
const IMPORT_RE = /(?:from\s+|import\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === 'tests' || name === 'node_modules') continue; // test dosyaları modül sınırı sayılmaz
      walk(p, out);
    } else if (name.endsWith('.js') || name.endsWith('.mjs')) out.push(p);
  }
  return out;
}

export function moduleGraph() {
  const modules = readdirSync(MODS).filter((m) => statSync(join(MODS, m)).isDirectory()).sort();
  const edges = new Map(); // "a -> b" -> import sayısı
  for (const m of modules) {
    for (const file of walk(join(MODS, m))) {
      const src = readFileSync(file, 'utf8');
      for (const [, spec] of src.matchAll(IMPORT_RE)) {
        const target = relative(MODS, normalize(join(dirname(file), spec)));
        if (target.startsWith('..')) continue; // modüller dışı (infrastructure, shared, middleware)
        const tm = target.split(sep)[0];
        if (tm === m) continue;
        const k = `${m} -> ${tm}`;
        edges.set(k, (edges.get(k) || 0) + 1);
      }
    }
  }
  return { modules, edges: [...edges.keys()].sort(), counts: Object.fromEntries([...edges].sort()) };
}

/// Tarjan: birden çok modül içeren güçlü bağlı bileşenler (döngüsel bağımlılık kümeleri).
export function cycles({ modules, edges }) {
  const adj = new Map(modules.map((m) => [m, []]));
  for (const e of edges) { const [a, b] = e.split(' -> '); adj.get(a)?.push(b); }
  let i = 0; const idx = new Map(), low = new Map(), st = [], on = new Set(), out = [];
  const visit = (v) => {
    idx.set(v, i); low.set(v, i); i++; st.push(v); on.add(v);
    for (const w of adj.get(v) || []) {
      if (!idx.has(w)) { visit(w); low.set(v, Math.min(low.get(v), low.get(w))); }
      else if (on.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)));
    }
    if (low.get(v) === idx.get(v)) {
      const c = []; let w;
      do { w = st.pop(); on.delete(w); c.push(w); } while (w !== v);
      if (c.length > 1) out.push(c.sort());
    }
  };
  for (const m of modules) if (!idx.has(m)) visit(m);
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const g = moduleGraph();
  const cyc = cycles(g);
  if (process.argv.includes('--write')) {
    writeFileSync(join(ROOT, 'test', 'module_graph.json'), `${JSON.stringify({ edges: g.edges }, null, 1)}\n`);
    console.log(`yazıldı: ${g.edges.length} kenar`);
  }
  const deg = g.modules.map((m) => [m, g.edges.filter((e) => e.startsWith(`${m} -> `)).length]).sort((a, b) => b[1] - a[1]);
  console.log(`modül: ${g.modules.length} · modüller arası kenar: ${g.edges.length}`);
  for (const c of cyc) console.log(`döngüsel küme (${c.length}): ${c.join(', ')}`);
  console.log(`en çok bağımlı: ${deg.slice(0, 6).map(([m, n]) => `${m} ${n}`).join(' · ')}`);
}
