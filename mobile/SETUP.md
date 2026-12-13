# Mobil kurulum

**Android:** `android/` klasörü depoda kalıcıdır (v2.178). Derleme sırasında üretilmez ya da yamalanmaz; izinler, minSdk 24,
desugaring, eklentilerde compileSdk 36, ön plan servisi, `trlive://login` dönüş bağlantısı, dikey ekran, simge ve kalıcı
imza düzeni doğrudan bu klasördeki dosyalardadır. Ayarların yerinde olduğunu denetlemek için:

```bash
cd mobile
python3 tools/android_ayar_denetimi.py
```

Bir izni ya da Android ayarını değiştirirken `tools/android_ayar_denetimi.py` içindeki beklenen listeyi de güncelleyin;
yoksa derleme iş akışları durur. Flutter sürümü iş akışlarında sabittir (3.50.3); Flutter'ı yükseltirken android/
dosyalarını `flutter create` çıktısıyla elle karşılaştırın.

İmza: release derlemesi `android/key.properties` varsa kalıcı anahtarla imzalanır; yoksa (yerel geliştirme) debug
anahtarıyla imzalanır ve böyle bir APK dağıtılmaz. Ayrıntı: `docs/ANDROID_IMZA_VE_DERLEME.md`.

**iOS:** `ios/` klasörü depoda yok. Üretmek ve izin açıklamalarını eklemek için `./setup_platforms.sh`. Elle:
- `ios/Runner/Info.plist`: `NSMicrophoneUsageDescription`, `NSCameraUsageDescription`, `NSPhotoLibraryUsageDescription`,
  `UIBackgroundModes` → `audio`
- `ios/Podfile` → `platform :ios, '13.0'`

Çalıştırma:
```bash
flutter pub get
flutter run --dart-define=API_URL=http://10.0.2.2:3000   # Android emülatörü → bilgisayarınız
```
Not: http yalnız debug derlemesinde (`flutter run`, `android/app/src/debug/AndroidManifest.xml`) açıktır; release
derlemesinde kapalıdır. Yerel http sunucusuyla release denemek için `TRLIVE_ALLOW_HTTP=true` ortam değişkeniyle derleyin
(yalnız test; dağıtılmaz).
