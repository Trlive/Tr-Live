// DAST yetki sondası (tools/security/authz_probe.mjs) — gerçek PostgreSQL + bütün adresler. Yalnız izole test veritabanında
// (DATABASE_URL). Yeni bir adres kimlik kontrolünden önce işleyiciye ulaşırsa ya da normal kullanıcı bir yönetim adresine
// girebilirse bu test kırılır.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const skip = !process.env.DATABASE_URL && 'DATABASE_URL yok';
process.env.JWT_SECRET ||= 'authz-probe-pg-test-secret-0123456789abcdef';
process.env.FIREWALL_ENABLED = 'false';
process.env.NODE_ENV ||= 'test';

test('bütün adresler: tokensız 401/403/404, normal kullanıcı yönetim adreslerinde 401/403/404', { skip, timeout: 300000 }, async () => {
  const { probe } = await import('../tools/security/authz_probe.mjs');
  const out = await probe();
  assert.ok(out.total > 500, `adres envanteri boş görünüyor: ${out.total}`);
  assert.ok(Object.values(out.stats.admin).reduce((a, b) => a + b, 0) > 200, 'yönetim adresleri taranmadı');
  assert.deepEqual(out.findings.map((f) => `${f.kind} ${f.status} ${f.method} ${f.route}`), []);
  const { closeDb } = await import('../src/infrastructure/database/database.js');
  await closeDb();
});
