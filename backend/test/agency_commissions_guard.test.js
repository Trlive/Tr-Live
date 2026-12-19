// G8 kanıtı ve regresyon kilidi: agency_commissions eski (v2.3'te kullanımdan kalkan) hediye-başı ajans komisyonu
// tablosudur. Ajans priminin TEK yetkili kaynağı agency_statements → usd_transactions('agency_bonus') yoludur.
// Bu test (1) uygulama kodunda tabloya yazan / okuyan hiçbir satır olmadığını ve (2) tabloyu anan dosyaların yalnız
// bilinen salt okunur / şema dosyaları olduğunu doğrular. Yeni bir referans eklenirse test düşer: önce G8 kararı
// (docs/FINANCIAL_DECISIONS.md §6) gözden geçirilmeden ikinci bir komisyon defteri doğmasın.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SCAN = ['backend/src', 'backend/tools', 'backend/e2e', 'web/panel/src', 'mobile/lib', 'deploy', 'tools'];
const EXT = /\.(js|mjs|cjs|ts|tsx|dart|sql|sh)$/;

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (EXT.test(e.name)) out.push(p);
  }
  return out;
}

// Tabloyu anmasına izin verilen dosyalar ve nedenleri (hepsi şema, yetki ya da salt okunur sayım).
const ALLOWED = new Map([
  ['backend/src/migrations/004_profile_wip_agency.sql', 'tablo tanımı (tarihî)'],
  ['deploy/oracle/db_roles.sql', 'yalnız eklenebilir defter yetkisi (UPDATE/DELETE yok)'],
  ['deploy/oracle/db_roles.sh', 'yetki doğrulaması'],
  ['deploy/oracle/panel/server.mjs', 'salt okunur mutabakat sayımı'],
  ['backend/tools/migration_rehearsal.mjs', 'migration provası sayımı'],
  ['backend/tools/migration_rehearsal_138.mjs', 'migration provası sayımı'],
  ['backend/e2e/api.e2e.js', 'rol ayrımı testi (değiştirilemezlik)'],
  ['tools/sql/salt_okunur_agency_commissions.sql', 'G8 canlı salt okunur sayım'],
]);

const files = SCAN.flatMap((d) => walk(path.join(root, d)));
const hits = files.filter((f) => fs.readFileSync(f, 'utf8').includes('agency_commissions')).map((f) => path.relative(root, f).split(path.sep).join('/'));

test('agency_commissions: uygulama kodu tabloya yazmıyor ve okumuyor', () => {
  const appCode = hits.filter((f) => (f.startsWith('backend/src/') && !f.startsWith('backend/src/migrations/')) || f.startsWith('web/panel/src/') || f.startsWith('mobile/lib/'));
  assert.deepEqual(appCode, [], `uygulama kodunda agency_commissions referansı: ${appCode.join(', ')}`);
  const writes = /\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE)\s+(?:public\.)?agency_commissions\b/i;
  const writers = hits.filter((f) => writes.test(fs.readFileSync(path.join(root, f), 'utf8')));
  assert.deepEqual(writers, [], `agency_commissions'a yazan dosya: ${writers.join(', ')}`);
});

test('agency_commissions: yalnız bilinen şema / yetki / salt okunur dosyalar anıyor', () => {
  const unknown = hits.filter((f) => !ALLOWED.has(f));
  assert.deepEqual(unknown, [], `yeni agency_commissions referansı (G8 kararını gözden geçirin): ${unknown.join(', ')}`);
  assert.ok(hits.includes('backend/src/migrations/004_profile_wip_agency.sql'), 'tablo tanımı bulunamadı (tarama yolu bozuk)');
});

test('ajans priminin tek yetkili ödeme yolu agency_statements → agency_bonus', () => {
  const svc = fs.readFileSync(path.join(root, 'backend/src/modules/wallet/usd_wallet.service.js'), 'utf8');
  assert.match(svc, /table:\s*'agency_statements',\s*type:\s*'agency_bonus'/, 'agency_statements → agency_bonus ödeme kümesi bulunamadı');
  // Aynı ajans özeti iki kez ödenemez: usd_transactions(type, ref_id) tekil kilidi agency_bonus'u kapsar.
  const migDir = path.join(root, 'backend/src/migrations');
  const latest = fs.readdirSync(migDir).filter((f) => /^\d+_.*\.sql$/.test(f)).sort()
    .map((f) => fs.readFileSync(path.join(migDir, f), 'utf8'))
    .filter((t) => /CREATE UNIQUE INDEX[^;]*uq_usd_tx_once/i.test(t)).pop();
  assert.ok(latest, 'uq_usd_tx_once tanımı bulunamadı');
  const def = latest.slice(latest.search(/CREATE UNIQUE INDEX[^;]*uq_usd_tx_once/i)).split(';')[0];
  assert.match(def, /'agency_bonus'/, 'agency_bonus tek seferlik ödeme kilidinde değil');
});
