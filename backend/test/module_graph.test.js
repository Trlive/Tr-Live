import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { moduleGraph, cycles } from '../tools/module_graph.mjs';

// Modül sınırı güvenlik ağı (bkz. tools/module_graph.mjs).
//
// 2.163.7'de 25 modülden 21'i tek döngüsel kümeydi. Davranış değiştirmeyen taşımalarla 10'a indirildi (system,
// notifications, sdui, music, media, assets, admin, gifts, relations kümeden çıktı; dealers <-> payments ayrı ikili).
// Bu test kalan durumu "doğru" ilan etmez; yalnızca
// KÖTÜLEŞMESİNİ engeller: yeni bir modüller arası import ancak bilerek (anlık görüntü yenilenerek)
// eklenir. Bir kenar kaldırıldığında test de kırmızı yanar ki iyileşme kayda geçsin.
// Bilerek değiştiyse: `node tools/module_graph.mjs --write`

const snap = JSON.parse(readFileSync(new URL('./module_graph.json', import.meta.url), 'utf8'));

test('modüller arası yeni bağımlılık eklenmedi / kaldırılan kayda geçti', () => {
  const now = moduleGraph().edges;
  const added = now.filter((e) => !snap.edges.includes(e));
  const removed = snap.edges.filter((e) => !now.includes(e));
  assert.deepEqual(added, [], `YENİ MODÜL BAĞIMLILIĞI (bilerekse: node tools/module_graph.mjs --write):\n${added.join('\n')}`);
  assert.deepEqual(removed, [], `KALDIRILAN BAĞIMLILIK (iyileşme; anlık görüntüyü yenileyin):\n${removed.join('\n')}`);
});

test('döngüsel küme büyümedi', () => {
  const g = moduleGraph();
  const biggest = Math.max(0, ...cycles(g).map((c) => c.length));
  assert.ok(biggest <= 10, `döngüsel küme ${biggest} modüle çıktı (önce 21, şimdi en çok 10)`);
});

test('temel modüller döngüden çıktı ve geri girmiyor (system yalnız altyapıya bağlı)', () => {
  const g = moduleGraph();
  const inCycle = new Set(cycles(g).flat());
  for (const m of ['system', 'notifications', 'sdui', 'media', 'assets', 'music', 'admin']) {
    assert.ok(!inCycle.has(m), `${m} yeniden döngüsel kümeye girdi`);
  }
  const fromSystem = g.edges.filter((e) => e.startsWith('system -> '));
  assert.deepEqual(fromSystem, [], `system başka modüle bağımlı olmamalı: ${fromSystem.join(', ')}`);
});

test('araç gerçekten kenar buluyor (bozulursa test sessizce geçmesin)', () => {
  const g = moduleGraph();
  assert.ok(g.modules.length >= 20, `beklenen 20+ modül, bulunan ${g.modules.length}`);
  assert.ok(snap.edges.length > 50, `beklenen 50+ kenar, anlık görüntüde ${snap.edges.length}`);
  assert.ok(g.edges.includes('admin -> wallet'), 'bilinen admin -> wallet kenarı bulunamadı');
});

test('döngü bulucu: küçük örnek', () => {
  const c = cycles({ modules: ['a', 'b', 'c', 'd'], edges: ['a -> b', 'b -> c', 'c -> a', 'c -> d'] });
  assert.deepEqual(c, [['a', 'b', 'c']]);
});
