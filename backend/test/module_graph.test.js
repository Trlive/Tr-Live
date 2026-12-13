import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { moduleGraph, cycles } from '../tools/module_graph.mjs';

// Modül sınırı güvenlik ağı (bkz. tools/module_graph.mjs).
//
// 2.163.7'de 25 modülden 21'i tek döngüsel kümeydi. Davranış değiştirmeyen taşımalarla 10'a indirildi (system,
// notifications, sdui, music, media, assets, admin, gifts, relations kümeden çıktı; dealers <-> payments ayrı ikili).
// K3: saf kural dosyaları taşındı (maaş tablosu → payroll, yetki/ban kuralları ve cihaz doğrulayıcısı → shared/rules);
// 10'lu küme 7'li (auth, events, families, games, moderation, rooms, users) ve agencies <-> wallet ikilisine bölündü,
// contracts kümeden çıktı. v2.178 (EK4): maaş hesap dosyaları payroll'a, toptan paket kataloğu payments'a, 2FA servisi
// users'a, etkinlik işlem türleri shared/rules'a taşındı → agencies <-> wallet ve dealers <-> payments ikilileri bitti,
// auth kümeden çıktı; tek küme kaldı (6: events, families, games, moderation, rooms, users).
// Ayrıntı: docs/MODUL_BAGIMLILIK_HARITASI.md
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
  assert.ok(biggest <= 6, `döngüsel küme ${biggest} modüle çıktı (önce 21, sonra 10, 7; v2.178'den beri en çok 6)`);
  assert.ok(cycles(g).length <= 1, `birden çok döngüsel küme var: ${JSON.stringify(cycles(g))}`);
});

test('temel modüller döngüden çıktı ve geri girmiyor (system yalnız altyapıya bağlı)', () => {
  const g = moduleGraph();
  const inCycle = new Set(cycles(g).flat());
  for (const m of ['system', 'notifications', 'sdui', 'media', 'assets', 'music', 'admin', 'contracts', 'payroll',
    'auth', 'agencies', 'wallet', 'dealers', 'payments']) {
    assert.ok(!inCycle.has(m), `${m} yeniden döngüsel kümeye girdi`);
  }
  const fromSystem = g.edges.filter((e) => e.startsWith('system -> '));
  assert.deepEqual(fromSystem, [], `system başka modüle bağımlı olmamalı: ${fromSystem.join(', ')}`);
  // Maaş katmanı (tablo kuralları, dönem, ajans/yayıncı metrikleri, seviye ödülleri, avans defteri) en alttadır: hiçbir
  // modüle bağlanmaz (yalnız altyapı); ajans, cüzdan, hediye, kullanıcı ve admin onu kullanır.
  const fromPayroll = g.edges.filter((e) => e.startsWith('payroll -> '));
  assert.deepEqual(fromPayroll, [], `payroll başka modüle bağımlı olmamalı: ${fromPayroll.join(', ')}`);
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
