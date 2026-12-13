// Game Center merkezi erişim kararı (v2.177) — saf birim testleri (veritabanı gerekmez).
// decide(): yayın durumu + görünürlük biçimi + seviye + seçili kullanıcı → izin; bilinmeyen biçim kapalı.
// normalizePolicyInput(): panel girdisi doğrulaması (kullanıcı adı değil kimlik; seviye aralığı; çakışan ekle/çıkar).
// Paket kaynak haritası (.map) sunulmaz.
import test from 'node:test';
import assert from 'node:assert/strict';
import { decide, normalizePolicyInput, VISIBILITY_MODES } from '../src/modules/game_center/access.js';
import { gameMime, isSourceMap } from '../src/modules/games/activity_games.service.js';

const U = '11111111-1111-4111-8111-111111111111';
const V = '22222222-2222-4222-8222-222222222222';
const viewer = (over = {}) => ({ id: U, level: 10, active: true, ...over });
const game = (over = {}) => ({ status: 'published', published_version: 3, test_user_ids: [], visibility_mode: 'all_users', min_level: 0, ...over });

test('yayınlanmış + herkese açık: etkin her kullanıcı görür; etkin olmayan görmez', () => {
  assert.deepEqual(decide(game(), viewer()), { ok: true });
  assert.equal(decide(game(), viewer({ active: false })).reason, 'inactive');
  assert.equal(decide(game(), null).reason, 'inactive');
});

test('taslak / kapalı / sürümsüz oyun kimseye görünmez (görünürlük herkese açık olsa bile)', () => {
  for (const g of [game({ status: 'draft' }), game({ status: 'disabled' }), game({ status: 'published', published_version: null })]) {
    assert.deepEqual(decide(g, viewer()), { ok: false, reason: 'unpublished' });
  }
});

test('test durumu: test listesindeki kişi taslağı görür; diğerleri yalnız yayınlanmış sürümü politika ile', () => {
  const g = game({ status: 'test', test_user_ids: [U], visibility_mode: 'selected_users' });
  assert.deepEqual(decide(g, viewer()), { ok: true, tester: true });
  assert.equal(decide(g, viewer({ id: V })).reason, 'not_selected');
  assert.equal(decide({ ...g, published_version: null }, viewer({ id: V })).reason, 'unpublished', 'hiç yayınlanmamış test oyunu yalnız testçiye');
});

test('en düşük seviye: eşik altı görmez; eşik ve üstü görür', () => {
  const g = game({ visibility_mode: 'min_level', min_level: 20 });
  assert.equal(decide(g, viewer({ level: 19 })).reason, 'level');
  assert.equal(decide(g, viewer({ level: 20 })).ok, true);
  assert.equal(decide(g, viewer({ level: 300 })).ok, true);
});

test('seçili kullanıcı: listede olmayan görmez; listedeki görür', () => {
  const g = game({ visibility_mode: 'selected_users' });
  assert.equal(decide(g, viewer(), false).reason, 'not_selected');
  assert.equal(decide(g, viewer(), true).ok, true);
});

test('bilinmeyen görünürlük biçimi kapalıdır (fail closed)', () => {
  assert.deepEqual(decide(game({ visibility_mode: 'everyone' }), viewer()), { ok: false, reason: 'policy' });
  assert.deepEqual(decide(game({ visibility_mode: undefined }), viewer()), { ok: false, reason: 'policy' });
  assert.deepEqual([...VISIBILITY_MODES], ['all_users', 'min_level', 'selected_users']);
});

test('politika girdisi: biçim, seviye aralığı, yalnız UUID, çakışma, sürüm', () => {
  assert.throws(() => normalizePolicyInput({ visibilityMode: 'everyone' }), /Görünürlük biçimi geçersiz/);
  assert.throws(() => normalizePolicyInput({ visibilityMode: 'min_level' }), /en az 1/);
  assert.throws(() => normalizePolicyInput({ visibilityMode: 'min_level', minLevel: 301 }), /0–300/);
  assert.throws(() => normalizePolicyInput({ visibilityMode: 'min_level', minLevel: 2.5 }), /0–300/);
  assert.throws(() => normalizePolicyInput({ visibilityMode: 'selected_users', addUserIds: ['kullanici_adi'] }), /UUID/);
  assert.throws(() => normalizePolicyInput({ visibilityMode: 'selected_users', addUserIds: [U], removeUserIds: [U.toUpperCase()] }), /hem eklenip hem çıkarılamaz/);
  assert.throws(() => normalizePolicyInput({ visibilityMode: 'selected_users', addUserIds: new Array(501).fill(U) }), /en çok 500/);
  assert.throws(() => normalizePolicyInput({ visibilityMode: 'all_users', expectedVersion: 0 }), /sürümü geçersiz/);
  assert.deepEqual(normalizePolicyInput({ visibilityMode: 'min_level', minLevel: '15', expectedVersion: 4 }), { mode: 'min_level', minLevel: 15, add: [], remove: [], expected: 4 });
  assert.deepEqual(normalizePolicyInput({ visibilityMode: 'all_users', minLevel: 50 }).minLevel, 0, 'seviye yalnız seviye kuralında saklanır');
  assert.deepEqual(normalizePolicyInput({ visibilityMode: 'selected_users', addUserIds: [U, U.toUpperCase(), V] }).add, [U, V], 'yinelenenler tekilleşir, küçük harf');
});

test('oyun paketlerinin kaynak haritası (.map) sunulmaz', () => {
  assert.equal(isSourceMap('js/app.js.map'), true);
  assert.equal(isSourceMap('ASSETS/STYLE.CSS.MAP'), true);
  assert.equal(isSourceMap('js/app.js'), false);
  assert.equal(gameMime('js/app.js.map'), null);
  assert.ok(gameMime('js/app.js'));
});
