import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { LEGACY_TERMS_RE } from '../src/shared/legacy_terms.js';

// Eski bahis modülü temizliğini KALICI kılan koruma testi: kodda ya da ekranda eski bir terim yeniden belirirse CI kırılır.
const ROOT = new URL('../../', import.meta.url).pathname;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));

// Bilerek kalan yerler ve nedenleri. Burada olmayan HİÇBİR dosyada eski terim bulunamaz.
const ALLOWED = {
  'backend/src/shared/legacy_terms.js': 'tanıyıcının kendisi',
  'backend/src/middleware/security/text_safety.js': '.bet alan adı uzantısı: spam bağlantı filtresi',
  'backend/src/modules/contracts/drafts/3_coin_bayilik_sozlesmesi.md': 'bayilik sözleşmesindeki yasak maddesi (hukuki metin)',
  'backend/src/modules/games/sdk/tests/sdk.test.js': "SDK'da Coin yöntemi olmadığını denetleyen regresyon testi",
  'web/site/community.html': 'topluluk kuralları: yasa dışı bahis ve kumar yasağı',
};
const ALLOWED_LINE = {
  'web/panel/src/modules/admin/users/user-history.tsx': (l) => l.includes('activity_bet'), // eski denetim eylemi adının etiketi
  'backend/src/modules/games/activity_coins.service.js': (l) => l.includes('activity_bet'), // eski etkinlik turu satırlarını ekrandan gizleme listesi
  // v2.178: aynı gizleme listesi ortak kural dosyasına taşındı (users -> games bağımlılığı kalktı); satır aynı.
  'backend/src/shared/rules/activity_tx.rules.js': (l) => l.startsWith('export const ACTIVITY_TX_TYPES') && l.includes('activity_bet'),
};

const SCAN = ['backend/src', 'mobile/lib', 'web/panel/src', 'web/site', 'deploy'];
const SKIP_DIRS = new Set(['node_modules', '.next', '.git', 'migrations']); // migration'lar geçmiştir: uygulanmış dosya değiştirilmez
const EXT = /\.(js|mjs|ts|tsx|dart|kt|html|yml|sh|md|json|sql)$/;

function* files(dir) {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) yield* files(rel); else if (EXT.test(e.name)) yield rel;
  }
}

test('kodda, ekranda ve dağıtım dosyalarında eski bahis / King / Wild King terimi YOK (izinli istisnalar dışında)', () => {
  const found = [];
  for (const top of SCAN) {
    if (!exists(top)) continue;
    for (const rel of files(top)) {
      if (ALLOWED[rel]) continue;
      const lines = read(rel).split('\n');
      lines.forEach((l, i) => {
        if (LEGACY_TERMS_RE.test(l) && !(ALLOWED_LINE[rel]?.(l))) found.push(`${rel}:${i + 1}: ${l.trim().slice(0, 100)}`);
      });
    }
  }
  assert.deepEqual(found, [], `Eski terim bulundu (temizleyin ya da gerekçesiyle ALLOWED'a ekleyin):\n${found.join('\n')}`);
});

// 2.195.0: King ve Kedi oyunları tamamen kaldırıldı. Panelden (yeniden) eklenebilsinler diye ad engeli YOKTUR; yalnız kodda ve
// belgede yerleri yoktur. "Güzel ve Kedi" bir hediyenin adıdır; haftalık Kral/Kraliçe ('king'/'queen') oyun değildir.
test('kaldırılan King / Kedi oyunları kodda, panelde ve belgede geçmez; panelden eklenecek ada engel yok', () => {
  const found = [];
  for (const top of [...SCAN, 'backend/game_host', 'docs', 'tools']) {
    if (!exists(top)) continue;
    for (const rel of files(top)) {
      read(rel).split('\n').forEach((l, i) => {
        if (/(^|[^\p{L}])kedi([^\p{L}]|$)|GC_KING|King Card/iu.test(l) && !l.includes("'Güzel ve Kedi'")) found.push(`${rel}:${i + 1}: ${l.trim().slice(0, 100)}`);
      });
    }
  }
  assert.deepEqual(found, []);
  for (const ad of ['King', 'Kedi', 'Wild King']) assert.equal(LEGACY_TERMS_RE.test(ad), false, ad);
});

test('uygulamada bahis/tur/çöküş adlı bir API ucu YOK', () => {
  const bad = [];
  for (const rel of files('backend/src')) {
    if (!rel.endsWith('.js') || rel.includes('/tests/')) continue;
    const s = read(rel);
    for (const m of s.matchAll(/\b\w*[Rr]outer\.(?:get|post|put|patch|delete)\(\s*['"`]([^'"`]*)['"`]/g)) {
      if (/(^|[/_-])(bet|bets|settle|crash|bahis)([/_?:-]|$)/i.test(m[1])) bad.push(`${rel}: ${m[1]}`);
    }
  }
  assert.deepEqual(bad, []);
});

const sqlCode = (sql) => sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');

test('migration 131 mali kayıtlara HİÇ dokunmaz: silme yok, defter/denetim tabloları yok, bağ CASCADE değil RESTRICT', () => {
  const code = sqlCode(read('backend/src/migrations/131_legacy_betting_cleanup.sql'));
  assert.ok(!/\bDELETE\s+FROM\b/i.test(code), 'DELETE var');
  assert.ok(!/\bTRUNCATE\b|\bDROP\s+(TABLE|COLUMN|SCHEMA)\b/i.test(code), 'TRUNCATE/DROP TABLE|COLUMN var');
  for (const t of ['wallet_transactions', 'financial_audit_logs', 'game_wallet_tx', 'usd_transactions', 'coin_mints', 'users']) {
    assert.ok(!new RegExp(`\\b${t}\\b`, 'i').test(code), `mali/kullanıcı tablosuna dokunuyor: ${t}`);
  }
  assert.match(code, /ON DELETE RESTRICT/);
  assert.ok(!/ON DELETE CASCADE/i.test(code));
  const updated = [...code.matchAll(/\bUPDATE\s+(\w+)/gi)].map((m) => m[1]).sort();
  assert.deepEqual(updated, ['activity_items', 'game_plugins']); // yalnızca katalog kayıtları kapatılır
  assert.match(code, /COMMENT ON TABLE activity_rounds/);
});

test('denetim betiği (tools/sql) YALNIZCA OKUR: değiştirici deyim yok', () => {
  const code = sqlCode(read('tools/sql/eski_bahis_denetimi.sql'));
  assert.ok(!/^\s*(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|GRANT|REVOKE|COPY)\b/im.test(code), 'değiştirici deyim var');
});

test('silme yolları mali geçmişi korur: etkinlik/paket silme arşive bağlı, doğrudan DELETE yok', () => {
  const direct = [];
  for (const rel of files('backend/src')) {
    if (!rel.endsWith('.js') || rel.endsWith('activity_archive.service.js')) continue;
    if (/DELETE\s+FROM\s+activity_items/i.test(read(rel))) direct.push(rel);
  }
  assert.deepEqual(direct, [], 'etkinlik doğrudan siliniyor (mali geçmiş korunmuyor)');
  assert.match(read('backend/src/modules/games/activities.routes.js'), /removeOrArchiveActivities\(c, 'id = \$1'/);
  assert.match(read('backend/src/modules/games/plugins.service.js'), /removeOrArchiveActivities\(c, 'link_url LIKE \$1'/);
});

test('yazma ve okuma yolları eski terimi temizler/engeller (kaynak bağlantıları)', () => {
  const wallet = read('backend/src/modules/games/game_wallet.service.js');
  assert.match(wallet, /hasLegacyTerm\(this\.name\) \|\| hasLegacyTerm\(this\.game\)/); // eski adlı etkinlik hareketi hard-block
  assert.match(wallet, /error: 'GAME_RETIRED'/); // eski adlı oyun cüzdandan Coin hareketi yapamaz
  assert.doesNotMatch(wallet, /INSERT INTO wallet_transactions/); // etkinlik turu wallet_transactions'a YAZILMAZ (ayrı activity_ledger)
  // Tek yazma yolu: activity_coins.service.js. Tur ayrıntısı ayrı defterde (activity_ledger), normal defterde değil.
  const act2 = read('backend/src/modules/games/activity_coins.service.js');
  assert.match(act2, /INSERT INTO activity_ledger/);
  assert.doesNotMatch(act2, /INSERT INTO wallet_transactions/);
  const act = read('backend/src/modules/games/activities.routes.js');
  assert.match(act, /safeLabelPart\(reason\)/); // sağlayıcının serbest metni etikete girmez (ham metin activity_orders'ta kalır)
  assert.match(act, /hasLegacyTerm\(item\.title\)/); // eski adlı etkinlik Coin hareketi yapamaz
  assert.match(act, /hasLegacyTerm\(out\.title\)/); // eski adla yeni kayıt oluşturulamaz
  const plug = read('backend/src/modules/games/plugins.service.js');
  assert.match(plug, /isLegacyPlugin\(row, manifest\)/); // eski adlı paket çalıştırılmaz
  assert.match(plug, /isLegacyPlugin\(\{ id, name: manifest\.name \}, manifest\)/); // eski adlı paket kurulamaz
  assert.match(read('backend/src/modules/users/me.routes.js'), /cleanLedgerText\(x\.description, x\.transaction_type\)/);
  assert.match(read('backend/src/modules/admin/admin_panel.routes.js'), /adminLedgerText\(x\.description/);
  assert.match(read('backend/src/modules/admin/admin_security.routes.js'), /adminAuditMeta\(x\.metadata\)/);
});
