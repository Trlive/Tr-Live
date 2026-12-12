// Oyun paketi güvenlik kuralı (v2.174.0): HİÇBİR paketin sunucu kodu ana API sürecinde çalıştırılmaz ("güvenilir" işaretli
// olsa da) ve kurulum SQL'i (db.sql) çalıştırılmaz. Paketler yalnız statik içerik olarak sunulur.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { serverCodePolicy, SERVER_CODE_REASON } from '../src/modules/games/plugins.service.js';

test('güvenilmeyen paket: sunucu kodu çalışmaz, nedeni bildirilir', () => {
  const p = serverCodePolicy({ enabled: true, trusted: false }, { server: 'server/index.mjs' });
  assert.equal(p.run, false);
  assert.match(p.reason, /çalıştırılmaz/);
});

test('güvenilir işaretli paketin sunucu kodu da çalışmaz (eskiden çalışırdı)', () => {
  assert.deepEqual(serverCodePolicy({ enabled: true, trusted: true }, { server: 'server/index.mjs' }), { run: false, reason: SERVER_CODE_REASON });
  assert.equal(serverCodePolicy({ enabled: true }, { server: 'server/index.mjs' }).run, false);
});

test('kapalı ya da sunucusuz paket sessizce atlanır (sunucusuz paket statik olarak sunulur)', () => {
  assert.deepEqual(serverCodePolicy({ enabled: false, trusted: true }, { server: 'server/index.mjs' }), { run: false, reason: null });
  assert.deepEqual(serverCodePolicy({ enabled: true, trusted: false }, {}), { run: false, reason: null });
});

test('paket servisi paket kodunu içe aktarmaz, db.sql çalıştırmaz, ham veritabanı vermez', () => {
  const src = fs.readFileSync(new URL('../src/modules/games/plugins.service.js', import.meta.url), 'utf8');
  const code = src.split('\n').filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*')).join('\n');
  assert.ok(!/\bimport\s*\(/.test(code), 'dinamik import yok');
  assert.ok(!code.includes('pathToFileURL'), 'dosyadan modül yükleme yok');
  assert.ok(!/\bnew Function\b|\beval\s*\(|node:vm|require\s*\(/.test(code), 'eval / vm / require yok');
  assert.ok(!/c\.query\(\s*sql\s*\)/.test(code), 'kurulum SQL\'i çalıştırılmaz');
  assert.ok(!/\bCoinWallet\b/.test(code), 'pakete cüzdan verilmez');
  assert.ok(/trusted = FALSE/.test(code), 'her yüklemede güvenilir işareti düşer');
  assert.ok(/enabled\) VALUES\(\$1,\$2,\$3,\$4,\$5,\$6,FALSE\)/.test(code), 'kurulumda oluşan etkinlik kartı kapalı (taslak)');
  assert.ok(code.includes("'Content-Security-Policy': GAME_CSP"), 'manifestteki csp yok sayılır, tek politika uygulanır');
});
