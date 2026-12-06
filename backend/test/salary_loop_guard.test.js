import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Kur / maaş tablosu para döngüsü denetimi system modülünden ajans modülüne taşındı (modül döngüsü azaltma).
// Güvence: denetim kayıtlı değilse kur değişikliği KAYDEDİLMEZ (sessizce atlanmaz) ve tek çağıran (ayar kaydı) denetimi yükler.
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('saveConfig: denetim kaydı yoksa kur değişikliği 503 ile reddedilir (kapalı-güvenli)', () => {
  const s = read('../src/modules/system/app_config.service.js');
  assert.match(s, /if \(!salaryLoopGuard\) throw fail\('Kur denetimi yüklenemedi; kur değişikliği kaydedilmedi\.', 503\);/);
  assert.match(s, /await salaryLoopGuard\(query, patch\);/);
  assert.doesNotMatch(s, /import\('\.\.\/agencies\//);
  assert.doesNotMatch(s, /import\('\.\.\/games\//);
});

test('denetim modülü yüklenince kendini kaydeder; ayar ve ajans uçları onu yükler', () => {
  assert.match(read('../src/modules/agencies/salary_loop_guard.service.js'), /^setSalaryLoopGuard\(assertNoSalaryLoop\);$/m);
  assert.match(read('../src/modules/admin/admin_security.routes.js'), /import '\.\.\/agencies\/salary_loop_guard\.service\.js';/);
  assert.match(read('../src/modules/admin/admin_agencies.routes.js'), /from '\.\.\/agencies\/salary_loop_guard\.service\.js'/);
});

test('kayıt mekanizması: setSalaryLoopGuard ile verilen fonksiyon saklanır', async () => {
  process.env.DATABASE_URL ||= 'postgres://x@127.0.0.1:1/x'; // bağlantı açılmaz; yalnız modül yüklenir
  const cfg = await import('../src/modules/system/app_config.service.js');
  assert.equal(typeof cfg.setSalaryLoopGuard, 'function');
  await import('../src/modules/agencies/salary_loop_guard.service.js');
  const { assertNoSalaryLoop } = await import('../src/modules/agencies/salary_loop_guard.service.js');
  assert.equal(typeof assertNoSalaryLoop, 'function');
});
