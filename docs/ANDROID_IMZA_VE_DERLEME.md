# Android: kalıcı imza, kalıcı `android/` klasörü ve karartma (v2.178.0)

Bu belge mağaza hesaplarından bağımsızdır. Google Play Console ve App Store işlemleri bu belgenin konusu değildir.

## 1. Ne değişti

| Konu | v2.177 ve öncesi | v2.178 |
|---|---|---|
| APK imzası | Her derleme yeni bir **Android Debug** anahtarı alıyordu, çünkü derleme makinesi her seferinde siliniyor. Yeni sürüm eskisinin üzerine kurulamıyordu, önce kaldırma gerekiyordu. | Tek ve **kalıcı** bir anahtar kullanılıyor: `.github/signing/upload.jks.enc` dosyası, şifresi `KEYSTORE_PASSWORD`. Anahtar yoksa derleme **durur**; debug anahtarına ya da geçici bir anahtara düşülmez. |
| `mobile/android/` | Depoda yoktu. Her derlemede `flutter create` ile üretiliyor, sonra betiklerle yamalanıyordu (izinler, minSdk, simgeler, imza). | Depoda **kalıcı**. Derlemede üretilmez, yamalanmaz; yalnızca `mobile/tools/android_ayar_denetimi.py` ile denetlenir. |
| Flutter sürümü | `stable` kanalı; sürüm sabit değildi. | Bütün iş akışlarında **3.50.3** sabitlendi. Gradle 9.5.0 ve AGP 9.3.1 de depodaki dosyalarda sabit. |
| Dart karartması | Yoktu. Yalnızca resmî imzalı indirme APK'sında, isteğe bağlı olarak vardı. | Bütün release derlemelerinde `--obfuscate --split-debug-info` kullanılıyor. Semboller ve karartma haritası APK'nın **dışında** tutuluyor ve **şifreli** saklanıyor. |
| http (açık metin) | Release APK'ya, isteğe bağlı olarak manifest yamalanarak ekleniyordu. | Varsayılan olarak **kapalı**. Yalnızca debug derlemesinde ya da `allow_http` kutusu işaretliyken (`TRLIVE_ALLOW_HTTP=true`) ayrı bir manifest katmanıyla eklenir. |

## 2. Bir kez yapılacaklar (proje sahibi)

Bu iki adım yapılmadan **"Build Android APK" iş akışı bilerek başarısız olur.** Hata ekranında eksik adım yazılı olarak gösterilir.

1. GitHub → depo → **Settings → Secrets and variables → Actions → New repository secret**
   - Ad: `KEYSTORE_PASSWORD`
   - Değer: parola yöneticisiyle üretilmiş, **en az 16 karakter** uzunluğunda rastgele bir şifre. İş akışı 16 karakterden kısa ya da 8'den az farklı karakter içeren şifreyi reddeder.
   - Depo herkese açık. Şifreli anahtar dosyası da herkese açık olacak, bu yüzden güvenlik tamamen bu şifrenin gücüne bağlı.
2. GitHub → **Actions → "İmza anahtarı oluştur" → Run workflow** (main dalı).
   - Anahtar üretilir ve şifrelenmiş olarak `.github/signing/upload.jks.enc` dosyasına yazılır. Sertifika parmak izi `.github/signing/upload.cert.sha256` dosyasına yazılır. İkisi de depoya kaydedilir.
   - Çalıştırma özetinde sertifikanın SHA-256 parmak izi görünür. Bunu not edin.
   - Bu iş akışı ikinci kez çalıştırılırsa **yeni anahtar üretmez**; yalnızca doğrular (bkz. 4. bölüm).

Bundan sonra "Build Android APK" (tek APK iş akışı) hep bu anahtarla imzalar.

### Telefondaki eski sürüm hakkında (yalnızca bir kez)

v2.177 ve öncesindeki APK'lar debug anahtarıyla imzalıydı. Bu yüzden v2.178'in ilk kurulumunda Android **"paket çakışıyor / uygulama yüklenmedi"** hatası verir. Eski uygulamayı **bir kez** kaldırıp yeni APK'yı kurun. Sonraki bütün sürümler aynı anahtarla imzalı olduğu için kaldırmadan, verileri silinmeden üzerine kurulur.

### Hangi dosya hangi telefona

| Dosya | Mimariler | 32 bit telefon |
|---|---|---|
| Releases → **Son APK** → `TR-Live.apk` | yalnız `arm64-v8a` (64 bit ARM) | **Kurulmaz.** Android "uygulama yüklenmedi / uyumlu değil" der. |
| **Google Play** (`TR-Live-play.aab`) | `arm64-v8a`, `armeabi-v7a`, `x86_64`; Play her telefona kendi mimarisini yollar | Kurulur. |

2.198.0 ve öncesindeki `TR-Live.apk` içinde eklentilerin 32 bit ve x86 kütüphaneleri de vardı ama Flutter motoru yoktu: 32 bit telefona
kurulabiliyor, çalışacak kod içermiyordu. `TRLIVE_APK_ABILER=arm64-v8a` (build.gradle.kts) bunları çıkarır; `apk_dogrula.sh` (`TAM_ABI=1`) ve
`paket_raporu.py` paketlerdeki mimarileri her derlemede denetler, tutmazsa derleme durur.

## 3. Yedekleme

Anahtar kaybolursa telefondaki uygulama bir daha güncellenemez; kullanıcıların kaldırıp yeniden kurması gerekir.

- **Şifre:** `KEYSTORE_PASSWORD` değerini bir parola yöneticisinde **ve** kâğıtta saklayın. GitHub gizli değerleri sonradan görüntülenemez.
- **Dosya:** `.github/signing/upload.jks.enc` dosyasının bir kopyasını depo dışında, çevrimdışı bir yerde saklayın (USB bellek ya da başka bir hesap). Dosya şifreli olduğu için bu kopya tek başına anahtarı açığa çıkarmaz.
- Şifresiz anahtar (`.jks`) hiçbir yere yazılmaz ve depoda bulunmaz. `android_ayar_denetimi.py`, depoda `*.jks`, `*.keystore`, `*.p12` ya da `key.properties` izlenirse hata verir.
- Yedeği denetlemek için "İmza anahtarı oluştur" iş akışını istediğiniz zaman yeniden çalıştırın. İş akışı şunları doğrular:
  - şifrenin dosyayı açtığını,
  - sertifika parmak izinin sabitlenen değerle aynı olduğunu.

## 4. Doğrulama zinciri (derlemenin her adımında)

1. `mobile/tools/imza_hazirla.sh`:
   - anahtarı çözer;
   - `keytool` ile açılabildiğini denetler;
   - sertifika parmak izini `upload.cert.sha256` ile karşılaştırır;
   - `android/key.properties` dosyasını yalnızca derleme makinesinde, `600` izniyle yazar;
   - `TRLIVE_IMZA_ZORUNLU=1` ayarlar.

   Şifre günlüğe yazılmaz.
2. `android/app/build.gradle.kts`: `TRLIVE_IMZA_ZORUNLU=1` iken `key.properties` yoksa Gradle **durur**.
3. `mobile/tools/apk_dogrula.sh` derlemeden sonra şunları denetler:
   - v2 imzası var; tek imzalayan var; imzalayan debug değil; sertifika beklenen parmak iziyle aynı. İmzanın geçerliliğini
     `apksigner verify` denetler; imzalayanlar `mobile/tools/apk_imzalayan.py` ile APK imza bloğundan doğrudan okunur
     (apksigner'ın sürüme göre değişen metin çıktısına bağlı kalınmaz). apksigner imzalayan satırı yazarsa iki kaynak
     karşılaştırılır;
   - paket kimliği `com.trlive.tr_live`;
   - sürüm adı ve kodu `pubspec.yaml` ile aynı;
   - APK debuggable değil; istenen ABI'ler mevcut;
   - APK'nın içinde sembol, anahtar ya da `key.properties` yok.
4. `mobile/tools/karartma_denetimi.py`: karartma haritasında uygulamanın kendi sınıflarının (ör. `_RoomScreenState`) yeniden adlandırıldığını denetler.
5. **"Android derleme doğrulaması"** iş akışı (`.github/workflows/android_derleme.yml`) her `android/` ya da araç değişikliğinde çalışır ve hiçbir APK'yı dağıtmaz. İki **atılacak** deneme anahtarıyla şunları sınar:
   - anahtar yokken derlemenin durması;
   - release APK'nın derlenmesi ve doğrulanması;
   - release manifestinde http izninin olmaması ve `allow_http` katmanının yalnızca istenince eklenmesi.

   Ardından emülatörde (Android 14, x86_64) şunları sınar:
   - temiz kurulum;
   - açılış ve 20 saniye boyunca çalışmaya devam etme;
   - **aynı anahtarla üzerine kurulum**: kaldırmadan, `firstInstallTime` değişmeden;
   - **başka anahtarla imzalı aynı paketin `INSTALL_FAILED_UPDATE_INCOMPATIBLE` ile reddi**.

   Emülatör gerçek telefonu temsil etmez.

## 5. Hata ayıklama sembolleri ve karartma haritası

Karartılmış APK'nın çökme kaydındaki yığın satırları ve sınıf adları okunamaz. Çözmek için ilgili sürümün sembolleri gerekir.

- **Build Android APK:** Releases → **Son APK** → `semboller-<sürüm>-<kod>-<commit>.tar.gz.enc`. AAB için Releases → **Google Play paketi** → `semboller-play-...`.

Dosyalar `KEYSTORE_PASSWORD` ile şifrelidir. Depo herkese açık olduğundan Release dosyalarını herkes indirebilir. Çözme:

```bash
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -in semboller-....tar.gz.enc -out semboller.tar.gz   # şifre sorulur
tar -xzf semboller.tar.gz
flutter symbolize -i cokme_kaydi.txt -d semboller/app.android-arm64.symbols
# Hata iletisinde karartılmış sınıf/üye adı varsa: semboller/karartma_haritasi.json → [asıl, karartılmış, ...]
```

**Karartma bir güvenlik sınırı değildir.** Kodu okumayı zorlaştırır, gizlemez. Depo zaten herkese açık olduğu için uygulama kaynağı GitHub'da okunabilir. Oyun sonucu, havuz, Coin, Elmas, hak ediş ve yetki kararları yalnızca sunucuda verilir. Uygulamada ve APK'da sunucu sırrı, sağlayıcı anahtarı ya da finans kuralı bulunmaz.

## 6. Geliştirici notları

- `android/` klasöründe bir ayar değişirse `mobile/tools/android_ayar_denetimi.py` aynı değişikliği bekleyecek biçimde güncellenmeli. Denetimin kendi testleri `mobile/tools/test_android_ayar_denetimi.py` dosyasında.
- `flutter create` **çalıştırmayın**. Eksik platform dosyası gerekiyorsa yalnızca iOS için `mobile/setup_platforms.sh` kullanılır.
- `gradlew` ve `gradle-wrapper.jar` depoda yok. Flutter bunları ilk derlemede, sabit sürümle (`gradle-wrapper.properties` → 9.5.0) kendisi ekler.
- Yerelde release derlemesi için iki seçenek var:
  - kendi `android/key.properties` dosyanızı oluşturun (depoya **eklenmez**, `.gitignore` dosyasında);
  - ya da `TRLIVE_IMZA_ZORUNLU` olmadan derleyin. Bu durumda APK debug anahtarıyla imzalanır ve yalnızca yerel deneme içindir.
- **Play App Signing** (ileride): Google Play'e yüklenen AAB bu anahtarla, yani yükleme anahtarıyla imzalanır. Kullanıcıya dağıtılan sürümü Google kendi uygulama imzalama anahtarıyla yeniden imzalar. Bu yüzden Play'den kurulan sürüm ile "Son APK" sürümü birbirinin üzerine kurulamaz. Bu, mağaza geçişi aşamasının konusudur.
