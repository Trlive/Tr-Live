import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { validateScreen } from '../src/modules/sdui/v2/sdui_v2.schema.js';
import { FIXTURE, render } from '../tools/sdui_slot_fixtures.mjs';
import { draftRevision, revisionOf } from '../src/modules/sdui/v2/sdui_v2.service.js';

// Göçlerle gelen SDUI taslakları sunucu doğrulayıcısından GEÇMELİ: geçmeyen taslak panelde "yayınla" denince
// reddedilir ya da (daha kötüsü) yönetici onu düzeltirken ne olduğunu anlamaz. Ayrıca göçler yalnız TASLAĞA yazar,
// yayına asla (kullanıcı tarafında hiçbir şey değişmesin) ve elle düzenlenmiş taslağı ezmez.
const dir = new URL('../src/migrations/', import.meta.url);
const files = readdirSync(dir).filter((f) => /^1(0[6-9]|[1-9]\d)_sdui.*\.sql$/.test(f));

// Doğrulayıcı eksik isteğe bağlı alanı null ile doldurur (ör. openScreen.arg); karşılaştırmada null alanlar yok sayılır.
const prune = (v) => (Array.isArray(v) ? v.map(prune) : v && typeof v === 'object'
  ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null).map(([k, x]) => [k, prune(x)])) : v);

function draftsOf(sql) {
  const out = [];
  const re = /SET draft = '((?:[^']|'')*)'::jsonb\s+WHERE screen_id = '([a-z_]+)'([^;]*);/g;
  for (const m of sql.matchAll(re)) out.push({ json: JSON.parse(m[1].replace(/''/g, "'")), screen: m[2], where: m[3] });
  return out;
}

test('SDUI taslak göçleri bulunur (106, 107, 108, 137)', () => {
  for (const f of ['106_sdui_help_layout.sql', '107_sdui_inbox_layout.sql', '108_sdui_relations_layout.sql', '137_sdui_slot_drafts.sql']) {
    assert.ok(files.includes(f), `${f} bulunamadı`);
  }
});

test('her taslak doğrulayıcıdan geçer, ekran adı tutarlı, yayına yazılmaz, elle düzenleneni ezmez', () => {
  let n = 0;
  for (const f of files) {
    const sql = readFileSync(new URL(f, dir), 'utf8');
    assert.doesNotMatch(sql, /SET\s+published\s*=/i, `${f} yayına yazmamalı`);
    for (const d of draftsOf(sql)) {
      n += 1;
      assert.equal(d.json.screenId, d.screen, `${f}: screenId uyuşmuyor`);
      assert.match(d.where, /draft_updated_by IS NULL/, `${f}/${d.screen}: elle düzenlenen taslak korunmalı`);
      const v = validateScreen(d.screen, d.json);
      // Doğrulayıcı tanımadığı alanı DÜŞÜRÜR: normalleşmiş hâl girdiyle aynı olmalı (sessiz kayıp yok).
      assert.deepEqual(prune(v.root), d.json.root, `${f}/${d.screen}: doğrulayıcı alan düşürdü`);
    }
  }
  assert.ok(n >= 8, `beklenen en az 8 taslak, bulunan ${n}`);
});

test('137: yuva ekranlarının hepsi taslak alır ve yalnız yayınsız ekranlarda', () => {
  const d = draftsOf(readFileSync(new URL('137_sdui_slot_drafts.sql', dir), 'utf8'));
  assert.deepEqual(d.map((x) => x.screen).sort(), ['agency', 'events', 'family', 'profile_sections', 'settings']);
  for (const x of d) assert.match(x.where, /published IS NULL/);
});

test('mobil: yuva ekranları yerleşik ekranın içinde bağlı (yayın yoksa görünmez, yerel ekran korunur)', () => {
  const read = (p) => readFileSync(new URL(`../../mobile/lib/screens/${p}`, import.meta.url), 'utf8');
  const slots = { 'event_screen.dart': 'events', 'family_screen.dart': 'family', 'settings_screens.dart': 'settings', 'profile_screen.dart': 'profile_sections', 'income_screens.dart': 'agency' };
  for (const [file, id] of Object.entries(slots)) assert.ok(read(file).includes(`SduiScreenView.slot('${id}')`), `${file} → ${id}`);
  // Tam ekranlar yerleşik yedekle bağlı.
  assert.match(read('support_screens.dart'), /SduiScreenView\(screenId: 'help', fallback: _builtIn\)/);
  assert.match(read('notification_screens.dart'), /SduiScreenView\(screenId: 'inbox', fallback: _builtIn\)/);
  assert.match(read('social_screens.dart'), /SduiScreenView\(screenId: 'relations', fallback: _builtInFriends\)/);
});

test('mobil widget testinin fikstürü migration 137 ile aynı (tek kaynak: migration)', () => {
  assert.equal(readFileSync(FIXTURE, 'utf8'), render(), 'node tools/sdui_slot_fixtures.mjs --write ile yenileyin');
});

test('migration taslağı yayınlandıktan sonra panel "yayınlanmamış değişiklik" göstermez (draftRevision)', () => {
  let seen = 0;
  for (const f of files) {
    for (const d of draftsOf(readFileSync(new URL(f, dir), 'utf8'))) {
      const published = revisionOf(validateScreen(d.screen, d.json)); // publish() bunu saklar
      assert.equal(draftRevision(d.screen, d.json), published, `${f} ${d.screen}: ham taslak yayınla aynı revizyonu vermeli`);
      seen += 1;
    }
  }
  assert.ok(seen >= 8, `en az 8 taslak denetlenmeli (${seen})`);
  assert.notEqual(draftRevision('help', { schemaVersion: 2, root: { type: 'bilinmeyen' } }), '', 'geçersiz taslak da bir özet verir');
});
