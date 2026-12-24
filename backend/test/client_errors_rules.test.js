// Hata kayıtları: olağan olaylar elenir, gerçek çökmeler ASLA elenmez.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EXIT_SOURCE, isRoutine } from '../src/modules/system/client_errors.rules.js';

const exit = (m) => isRoutine(EXIT_SOURCE, m);

test('arka planda olağan kapanış hata sayılmaz (panelde görülen kayıtlar)', () => {
  assert.equal(exit('Diğer · 24.12 14:22\nSwipeUpClean · ön planda=false · pss=325MB · rss=412MB · durum=0'), true);
  assert.equal(exit('Diğer · 24.12 16:58\n[TOO MANY EMPTY PROCS] too many empty · ön planda=false · pss=210MB · rss=300MB · durum=0'), true);
  assert.equal(exit('Bellek yetersizliği (sistem kapattı) · 24.12 03:10\n · ön planda=false · pss=180MB'), true);
  assert.equal(exit('Sistem sinyaliyle kapandı · 24.12 03:10\n · ön planda=false · durum=9'), true);
  assert.equal(exit('Diğer\nSwipeUpClean · ön planda=true'), true, 'odadayken kullanıcı kaydırıp kapattı; tarih yoksa da tanınır');
});

test('gerçek sorunlar kalır: çökme, donma, öndeyken kapanma', () => {
  for (const reason of ['Java hatası', 'Java çökmesi', 'Yerel (native) çökme', 'Uygulama yanıt vermiyor (ANR)', 'Başlatma hatası', 'Aşırı kaynak kullanımı', 'Kod 14', 'Bilinmiyor']) {
    assert.equal(exit(`${reason} · 24.12 14:22\ncrash · ön planda=false · pss=325MB`), false, reason);
  }
  assert.equal(exit('Bellek yetersizliği (sistem kapattı) · 24.12 21:00\n · ön planda=true · pss=900MB'), false, 'odadayken atıldı');
  assert.equal(exit('Diğer · 24.12 21:00\nkill · ön planda=true'), false);
  assert.equal(exit('Diğer · 24.12 21:00\nkill'), false, 'eski uygulama ön plan bilgisini göndermez: elenmez');
});

test('silinmiş fotoğraf ve odaya giriş yarışı elenir; benzerleri elenmez', () => {
  const u = 'https://ornek.test/media/80c86436-908b-4cbd-a286-5db0f724740d.jpg';
  assert.equal(isRoutine('Flutter', `HTTP request failed, statusCode: 404, ${u}`), true);
  assert.equal(isRoutine('Flutter', `HTTP request failed, statusCode: 410, ${u}`), true);
  assert.equal(isRoutine('Flutter', `HTTP request failed, statusCode: 500, ${u}`), false);
  assert.equal(isRoutine('Flutter', 'Oda hatası: HTTP request failed, statusCode: 404'), false);
  assert.equal(isRoutine('Bağlantı · olay boşluğu', 'abonelik öncesi 109→112'), true);
  assert.equal(isRoutine('Bağlantı · olay boşluğu', 'beklenen 110, gelen 112'), false);
  assert.equal(isRoutine('Bağlantı · medya kalitesi', 'süre 320s'), false);
  assert.equal(isRoutine('test', 'Diğer · ön planda=false'), false, 'yalnız kapanış kaydında geçerli');
});
