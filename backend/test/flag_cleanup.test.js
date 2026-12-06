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

test('uygulamada okunan her bayrak canlı: sdui_home ve game_center; derleme bayrağı yok', () => {
  const dart = walk(join(root, 'mobile/lib'), ['.dart']).map((f) => readFileSync(f, 'utf8')).join('\n');
  const used = [...new Set([...dart.matchAll(/Flags\.on\('([a-z_0-9]+)'\)/g)].map((m) => m[1]))].sort();
  assert.deepEqual(used, ['game_center', 'sdui_home']);
  assert.doesNotMatch(dart, /TRLIVE_RNNOISE/, 'RNNoise derleme bayrağı kaldırıldı');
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
