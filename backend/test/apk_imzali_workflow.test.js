import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Cihaz testi APK iş akışı (v2.172.0): resmî anahtarla imzalı TEK normal uygulama APK'sı, YALNIZ Actions çıktısı.
// Release oluşturamaz/güncelleyemez, debug imzasına düşmez, ayrı paket kimliği kullanmaz. Bu kurallar statik kilitlenir.
const wf = readFileSync(new URL('../../.github/workflows/apk_imzali.yml', import.meta.url), 'utf8');
const live = readFileSync(new URL('../../.github/workflows/apk_build.yml', import.meta.url), 'utf8');

test('apk_imzali: yalnız okuma izni; Release oluşturma/güncelleme yok', () => {
  assert.match(wf, /^permissions:\n {2}contents: read\n/m);
  assert.doesNotMatch(wf, /contents:\s*write/);
  assert.doesNotMatch(wf, /gh release|action-gh-release|upload-release-asset|\/releases/);
  assert.match(wf, /actions\/upload-artifact@v4/);
  assert.match(wf, /retention-days: 7/);
});

test('apk_imzali: resmî anahtar yoksa APK derlenmez (debug imzasına düşülmez)', () => {
  assert.match(wf, /needs: anahtar\n\s+if: needs\.anahtar\.outputs\.var == 'true'/);
  assert.match(wf, /CN=Android Debug/);
  assert.match(wf, /APK_CERT" != "\$KS_CERT"/);
  assert.match(wf, /signingConfigs\.getByName\("release"\)/);
  // şifre yalnız env ile verilir; komut satırına ya da günlüğe yazılmaz
  assert.doesNotMatch(wf, /echo[^\n]*KEYSTORE_PASSWORD\}?"/);
  assert.doesNotMatch(wf, /set -x/);
  assert.match(wf, /-pass env:KEYSTORE_PASSWORD/);
});

test('apk_imzali: tek uygulama kimliği com.trlive.tr_live; ayrı/test paket adı yok', () => {
  assert.match(wf, /PAKET: com\.trlive\.tr_live/);
  assert.doesNotMatch(wf, /applicationIdSuffix|applicationId|rnnoisetest|TRLIVE_RNNOISE|--flavor/);
  // com.trlive.tr_live dışında (ör. com.trlive.tr_live.test) bir paket adı geçmez
  assert.doesNotMatch(wf, /com\.trlive\.tr_live\.\w/);
});

test('apk_imzali: derleme hazırlığı apk_build.yml adımlarından okunur ve o adımlar mevcut', () => {
  const names = [
    'Flutter projesini bul (pubspec.yaml nerede olursa olsun)',
    'android klasörü yoksa sıfırdan üret',
    'Android ayarlarını düzelt (minSdk 24, izinler)',
    'Sunucu adresini doğrula',
    'Sürüm tutarlılığı (pubspec ↔ lib/version.dart)',
    'Bağımlılıkları indir',
    'Kod analizi (hata varsa uzun derlemeyi beklemeden durur)',
    'Derleme makinesini hazırla (disk, takas alanı, Gradle belleği)',
  ];
  for (const n of names) {
    assert.ok(wf.includes(`"${n}"`), `apk_imzali listesinde: ${n}`);
    assert.ok(live.includes(`- name: ${n}\n`), `apk_build.yml adımı: ${n}`);
  }
  assert.match(wf, /flutter build apk --release --no-shrink --target-platform android-arm64/);
  assert.match(live, /flutter build apk --release --no-shrink --target-platform android-arm64/);
});
