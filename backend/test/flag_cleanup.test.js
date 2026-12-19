import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

// Bayrak temizliği (2.164.3): ölü bayrak ve alternatif (test) paket kalmadığını statik olarak kilitler.
const root = new URL('../../', import.meta.url).pathname;
const RETIRED = ['webview_games', 'game_sdk_v2', 'asset_bundles', 'music_media_path'];

function walk(dir, ext, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'build', '.dart_tool', '.git', 'migrations'].includes(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, ext, out);
    else if (ext.some((x) => p.endsWith(x))) out.push(p);
  }
  return out;
}

test('kaldırılan bayraklar uygulama, sunucu ve panel kodunda okunmuyor (migration ve geri alma betikleri hariç)', () => {
  const files = [
    ...walk(join(root, 'mobile/lib'), ['.dart']),
    ...walk(join(root, 'backend/src'), ['.js']),
    ...walk(join(root, 'web/panel/src'), ['.ts', '.tsx']),
  ];
  const hits = [];
  for (const f of files) {
    const s = readFileSync(f, 'utf8');
    for (const k of RETIRED) if (s.includes(`'${k}'`) || s.includes(`"${k}"`)) hits.push(`${f}: ${k}`);
  }
  assert.deepEqual(hits, []);
});

test('migration 140: dört satırı denetimle siler, sdui_home yalnız dokunulmamış varsayılansa açılır', () => {
  const sql = readFileSync(new URL('../src/migrations/140_flag_cleanup.sql', import.meta.url), 'utf8');
  assert.match(sql, /DELETE FROM feature_flags WHERE key IN \('webview_games', 'game_sdk_v2', 'asset_bundles', 'music_media_path'\)/);
  assert.match(sql, /'delete', to_jsonb\(f\), NULL/, 'önceki hâl denetim kaydında');
  assert.match(sql, /f\.key = 'sdui_home' AND f\.enabled = FALSE AND f\.rollout_percent = 0/);
  assert.ok(existsSync(new URL('../../tools/sql/geri_al_140_flag_cleanup.sql', import.meta.url)));
});

// Uygulamanın okuduğu sunucu bayrakları: Flags.on('anahtar') ve Flags.on(sabit) — sabit aynı dosyada
// `static const sabit = 'anahtar'` olarak tanımlanır (ör. Denoiser.musicFlag).
function usedAppFlags() {
  const keys = new Set();
  for (const f of walk(join(root, 'mobile/lib'), ['.dart'])) {
    const s = readFileSync(f, 'utf8');
    for (const m of s.matchAll(/Flags\.on\('([a-z_0-9]+)'\)/g)) keys.add(m[1]);
    for (const m of s.matchAll(/Flags\.on\(([A-Za-z_][A-Za-z_0-9]*)\)/g)) {
      const def = s.match(new RegExp(`const\\s+${m[1]}\\s*=\\s*'([a-z_0-9]+)'`));
      assert.ok(def, `${f}: Flags.on(${m[1]}) sabiti aynı dosyada tanımlı olmalı`);
      keys.add(def[1]);
    }
  }
  return [...keys].sort();
}

test('uygulamada okunan her bayrak canlı: yalnız sdui_home ve game_center; ses bayrakları ve eski derleme bayrağı yok', () => {
  const dart = walk(join(root, 'mobile/lib'), ['.dart']).map((f) => readFileSync(f, 'utf8')).join('\n');
  assert.deepEqual(usedAppFlags(), ['game_center', 'sdui_home']);
  assert.doesNotMatch(dart, /trlive_ai_noise_suppression|trlive_smart_music_preservation|trlive_spatial_audio/, 'ses bayrakları kaldırıldı (2.180.0)');
  assert.doesNotMatch(dart, /TRLIVE_RNNOISE/, 'RNNoise derleme bayrağı kaldırıldı');
});

test('uygulamanın okuduğu her bayrak bir migration ile tanımlanır (panel yeni anahtar ekleyemez)', () => {
  const dir = new URL('../src/migrations/', import.meta.url);
  const sql = readdirSync(dir).filter((f) => f.endsWith('.sql')).map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n');
  for (const k of usedAppFlags()) {
    assert.match(sql, new RegExp(`INSERT INTO feature_flags[^;]*'${k}'`), `${k} migration ile eklenmeli`);
  }
});

test('migration 143: ses motoru bayrakları KAPALI ve %0 başlar, mevcut satıra dokunmaz; geri alma betiği var', () => {
  const sql = readFileSync(new URL('../src/migrations/143_audio_engine_flags.sql', import.meta.url), 'utf8');
  for (const k of ['trlive_smart_music_preservation', 'trlive_spatial_audio']) {
    assert.match(sql, new RegExp(`\\('${k}', '[^']+', false, 0\\)`), `${k} kapalı ve %0`);
  }
  assert.match(sql, /ON CONFLICT \(key\) DO NOTHING/);
  assert.doesNotMatch(sql, /UPDATE|DELETE|DROP/i);
  const back = readFileSync(new URL('../../tools/sql/geri_al_143_audio_engine_flags.sql', import.meta.url), 'utf8');
  assert.match(back, /DELETE FROM feature_flags WHERE key IN \('trlive_smart_music_preservation', 'trlive_spatial_audio'\)/);
  assert.match(back, /DELETE FROM schema_migrations WHERE version = '143'/);
});

test('migration 149: yapay zekâ gürültü engelleme bayrağı KAPALI ve %0 başlar, mevcut satıra dokunmaz; geri alma betiği var', () => {
  const sql = readFileSync(new URL('../src/migrations/149_ai_noise_flag.sql', import.meta.url), 'utf8');
  assert.match(sql, /\('trlive_ai_noise_suppression', '[^']+', false, 0\)/);
  assert.match(sql, /ON CONFLICT \(key\) DO NOTHING/);
  assert.doesNotMatch(sql, /UPDATE|DELETE|DROP/i);
  const back = readFileSync(new URL('../../tools/sql/geri_al_149_ai_noise_flag.sql', import.meta.url), 'utf8');
  assert.match(back, /DELETE FROM feature_flags WHERE key = 'trlive_ai_noise_suppression'/);
  assert.match(back, /DELETE FROM schema_migrations WHERE version = '149'/);
});

test('migration 156: üç ses bayrağı denetim kaydıyla silinir, başka bayrağa dokunulmaz; geri alma betiği var', () => {
  const sql = readFileSync(new URL('../src/migrations/156_audio_flags_cleanup.sql', import.meta.url), 'utf8');
  const keys = "\\('trlive_ai_noise_suppression', 'trlive_smart_music_preservation', 'trlive_spatial_audio'\\)";
  assert.match(sql, new RegExp(`INSERT INTO feature_flag_audit[^;]*'delete'[^;]*WHERE f\\.key IN ${keys}`));
  assert.match(sql, new RegExp(`DELETE FROM feature_flags WHERE key IN ${keys}`));
  assert.doesNotMatch(sql, /UPDATE|DROP|game_center|sdui_home/i);
  const back = readFileSync(new URL('../../tools/sql/geri_al_156_ses_bayraklari.sql', import.meta.url), 'utf8');
  assert.match(back, /ON CONFLICT \(key\) DO NOTHING/);
  assert.match(back, /DELETE FROM schema_migrations WHERE version = '156'/);
});

test('alternatif/test APK altyapısı yok: ayrı paket adı, test iş akışı ve betiği silindi', () => {
  assert.equal(existsSync(join(root, '.github/workflows/rnnoise_test_apk.yml')), false);
  assert.equal(existsSync(join(root, 'mobile/yerel/trlive_voice/tools/test_apk.py')), false);
  const flows = walk(join(root, '.github/workflows'), ['.yml']).map((f) => readFileSync(f, 'utf8')).join('\n');
  assert.doesNotMatch(flows, /rnnoisetest|TRLIVE_RNNOISE/);
});

test('sunucuda "yalnız test" bayrak kısıtı kalmadı', () => {
  const src = readFileSync(new URL('../src/modules/system/feature_flags.service.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /TEST_ONLY/);
});
