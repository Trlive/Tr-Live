import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Cihaz testi APK iş akışı (v2.172.0): resmî anahtarla imzalı TEK normal uygulama APK'sı, YALNIZ Actions çıktısı.
// Release oluşturamaz/güncelleyemez, debug imzasına düşmez, ayrı paket kimliği kullanmaz. Bu kurallar statik kilitlenir.
//
// v2.178: imza kalıcı anahtara taşındı. Anahtar hazırlığı ve imza doğrulaması iş akışının içinden ortak araçlara alındı
// (mobile/tools/imza_hazirla.sh, mobile/tools/apk_dogrula.sh) ve android/ klasörü depoda kalıcı; aşağıdaki kurallar artık
// bu araçlar ve Gradle ayarı üzerinden kilitlenir (kural aynı: anahtar yoksa APK yok, debug imzası reddedilir).
const wf = readFileSync(new URL('../../.github/workflows/apk_imzali.yml', import.meta.url), 'utf8');
const live = readFileSync(new URL('../../.github/workflows/apk_build.yml', import.meta.url), 'utf8');
const dogrula = readFileSync(new URL('../../mobile/tools/apk_dogrula.sh', import.meta.url), 'utf8');
const hazirla = readFileSync(new URL('../../mobile/tools/imza_hazirla.sh', import.meta.url), 'utf8');
const gradle = readFileSync(new URL('../../mobile/android/app/build.gradle.kts', import.meta.url), 'utf8');

test('apk_imzali: yalnız okuma izni; Release oluşturma/güncelleme yok', () => {
  assert.match(wf, /^permissions:\n {2}contents: read\n/m);
  assert.doesNotMatch(wf, /contents:\s*write/);
  assert.doesNotMatch(wf, /gh release|action-gh-release|upload-release-asset|\/releases/);
  assert.match(wf, /actions\/upload-artifact@v4/);
  assert.match(wf, /retention-days: 7/);
});

test('apk_imzali: resmî anahtar yoksa APK derlenmez (debug imzasına düşülmez)', () => {
  assert.match(wf, /needs: anahtar\n\s+if: needs\.anahtar\.outputs\.var == 'true'/);
  // Anahtar hazırlığı Gradle'a "anahtar zorunlu" der; Gradle anahtarsız release derlemesini durdurur.
  assert.ok(wf.includes('"Kalıcı imza anahtarını hazırla"'), 'apk_imzali kalıcı anahtar adımını çalıştırmalı');
  assert.match(hazirla, /echo "TRLIVE_IMZA_ZORUNLU=1"/);
  assert.match(gradle, /if \(imzaZorunlu && !imzaAyarDosyasi\.exists\(\)\) \{\n\s+throw GradleException/);
  assert.match(gradle, /signingConfigs\.getByName\("release"\)/);
  // Derlenen APK: debug sertifikası reddedilir, imzalayan sertifika sabitlenen parmak iziyle aynı olmalı.
  assert.match(wf, /bash tools\/apk_dogrula\.sh "\$OUT" "\$IMZA_SERTIFIKA_SHA256"/);
  assert.match(dogrula, /grep -q 'CN=Android Debug' "\$RAPOR"; then hata/);
  assert.match(dogrula, /\[ "\$APK_CERT" = "\$BEKLENEN" \] \|\| hata/);
  // şifre yalnız env ile verilir; komut satırına ya da günlüğe yazılmaz
  for (const src of [wf, hazirla]) {
    assert.doesNotMatch(src, /echo[^\n]*KEYSTORE_PASSWORD\}?"/);
    assert.doesNotMatch(src, /set -x/);
    assert.match(src, /-pass env:KEYSTORE_PASSWORD/);
  }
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
    'Android klasörünü doğrula (depoda kalıcı)',
    'Android ayarlarını doğrula (minSdk 24, izinler, imza düzeni)',
    'Sunucu adresini doğrula',
    'Sürüm tutarlılığı (pubspec ↔ lib/version.dart)',
    'Bağımlılıkları indir',
    'Kod analizi (hata varsa uzun derlemeyi beklemeden durur)',
    'Derleme makinesini hazırla (disk, takas alanı, Gradle belleği)',
    'Kalıcı imza anahtarını hazırla',
  ];
  for (const n of names) {
    assert.ok(wf.includes(`"${n}"`), `apk_imzali listesinde: ${n}`);
    assert.ok(live.includes(`- name: ${n}\n`), `apk_build.yml adımı: ${n}`);
  }
  assert.match(wf, /flutter build apk --release --no-shrink --target-platform android-arm64/);
  assert.match(live, /flutter build apk --release --no-shrink --target-platform android-arm64/);
});
