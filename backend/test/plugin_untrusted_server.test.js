// Game Center güvenlik kuralı: güvenilmeyen oyun paketinin sunucu kodu ana API sürecinde çalıştırılmaz.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { serverCodePolicy } from '../src/modules/games/plugins.service.js';

test('güvenilmeyen paket: sunucu kodu çalışmaz, nedeni bildirilir', () => {
  const p = serverCodePolicy({ enabled: true, trusted: false }, { server: 'server/index.mjs' });
  assert.equal(p.run, false);
  assert.match(p.reason, /çalıştırılmaz/);
});

test('trusted alanı yoksa (eski satır) da güvenilmez sayılır', () => {
  assert.equal(serverCodePolicy({ enabled: true }, { server: 'server/index.mjs' }).run, false);
  assert.equal(serverCodePolicy({ enabled: true, trusted: 'true' }, { server: 'server/index.mjs' }).run, false);
});

test('güvenilir paket çalışır; kapalı ya da sunucusuz paket sessizce atlanır', () => {
  assert.deepEqual(serverCodePolicy({ enabled: true, trusted: true }, { server: 'server/index.mjs' }), { run: true, reason: null });
  assert.deepEqual(serverCodePolicy({ enabled: false, trusted: true }, { server: 'server/index.mjs' }), { run: false, reason: null });
  assert.deepEqual(serverCodePolicy({ enabled: true, trusted: false }, {}), { run: false, reason: null });
});

test('içe aktarma (import) yalnız politika kontrolünden sonra yapılır', () => {
  const src = fs.readFileSync(new URL('../src/modules/games/plugins.service.js', import.meta.url), 'utf8');
  const policyAt = src.indexOf('const policy = serverCodePolicy(row, manifest);');
  const importAt = src.indexOf('await import(pathToFileURL');
  assert.ok(policyAt > 0 && importAt > policyAt, 'serverCodePolicy, sunucu kodunun içe aktarılmasından önce gelmeli');
});
