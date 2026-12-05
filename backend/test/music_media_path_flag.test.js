import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// music_media_path: oda müziğini medya yolundan çalma denemesi. Cihazda ölçülmediği için YALNIZ izinli test
// kullanıcılarında açılabilir; varsayılan ses yolu (görüşme yolu) herkes için aynı kalır.
process.env.DATABASE_URL ||= 'postgres://x@127.0.0.1:1/x'; // doğrulama veritabanından önce çalışır; bağlantı açılmaz
const { evaluate, upsertFlag, TEST_ONLY_FLAGS, TEST_ONLY_MAX_USERS } = await import('../src/modules/system/feature_flags.service.js');

const T = '11111111-1111-1111-1111-111111111111';
const O = '22222222-2222-2222-2222-222222222222';
const row = (o) => ({ key: 'music_media_path', enabled: false, rollout_percent: 0, allow_user_ids: [], deny_user_ids: [], min_app_version: '', platforms: [], ...o });

test('migration 134: bayrak kapalı, %0, izinli liste boş başlar', () => {
  const sql = readFileSync(new URL('../src/migrations/134_music_media_path_flag.sql', import.meta.url), 'utf8');
  assert.match(sql, /\('music_media_path', '[^']+', false, 0\)/);
  assert.match(sql, /ON CONFLICT \(key\) DO NOTHING/);
});

test('yalnız izinli test kullanıcısında açık; diğer herkes varsayılan yolda', () => {
  assert.equal(evaluate(row({ allow_user_ids: [T] }), { userId: T }), true);
  assert.equal(evaluate(row({ allow_user_ids: [T] }), { userId: O }), false);
  assert.equal(evaluate(row(), { userId: T }), false);
});

test('satır elle açılıp %100 yapılsa bile listede olmayan kimseye açılmaz', () => {
  assert.equal(evaluate(row({ enabled: true, rollout_percent: 100 }), { userId: O }), false);
  assert.equal(evaluate(row({ enabled: true, rollout_percent: 100 }), {}), false);
  assert.equal(evaluate(row({ enabled: true, rollout_percent: 100, allow_user_ids: [T] }), { userId: T }), true);
});

test('panel: oran > 0 ve çok kişilik liste reddedilir (veritabanına gitmeden)', async () => {
  assert.ok(TEST_ONLY_FLAGS.music_media_path);
  assert.equal(TEST_ONLY_MAX_USERS, 5, 'mesajdaki sayı ile sabit aynı');
  await assert.rejects(upsertFlag('music_media_path', { rollout_percent: 10 }, null), (e) => e.status === 400 && /oran 0 kalmalı/.test(e.message));
  const many = Array.from({ length: TEST_ONLY_MAX_USERS + 1 }, (_, i) => `00000000-0000-0000-0000-00000000000${i}`);
  await assert.rejects(upsertFlag('music_media_path', { allow_user_ids: many }, null), (e) => e.status === 400 && /en çok 5 test kullanıcısına/.test(e.message));
});

test('mobil: bayrak kapalıyken müzik varsayılan (oturum) yolunu izler', () => {
  const src = readFileSync(new URL('../../mobile/lib/services/music_level.dart', import.meta.url), 'utf8');
  assert.match(src, /mediaFlag \? MusicOutput\.media : MusicOutput\.followSession/);
});
