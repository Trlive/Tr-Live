# Dijital varlık koruma — APK denetimi, mimari, saldırı testleri (v2.182.0, 2.194.0'da güncellendi)

Tarih: 2026-12-19 · Dal: `tr-live-security-hardening` · Dayanak APK: yayındaki `son-apk` 2.181.0+176
(SHA-256 `b3337aea3f313904a33144f85667734f1d3acaf408ae563d06fd01b888eea074`).

> **Güncelleme (2026-12-27, v2.194.0 — dal `ccr-80e047e0-r0c4op`):** İki değişiklik + bir sahip adımı.
> 1. **Koruma artık varsayılan AÇIK.** Önceden korumalı medya yalnız "en düşük sürüm ≥ 2.182.0" yapılınca oturum
>    istiyordu. Artık yeni `protectAssets` ayarı (varsayılan AÇIK) bunu kutudan çıktığı gibi zorunlu kılar; en düşük
>    sürümle bağı kalmadı. Panelden "Varlık koruması" ile kapatılabilir (çok eski, token göndermeyen bir sürüm sorun
>    çıkarırsa). Kod: `media_access.service.js` `enforced()`, `app_config.service.js` `CONFIG_DEFAULTS.protectAssets`.
> 2. **Katalog tarama tespiti.** Saatlik 1500 indirme sınırına ek olarak, saatte **1200'den çok FARKLI** korumalı
>    dosya isteyen hesap reddedilir (429) ve uyarı açılır. Normal kullanıcı birkaç odada aynı birkaç yüz dosyayı
>    görür; bütün kataloğu tek tek çeken tarayıcı bu eşiği aşar. Kod: `media_access.service.js` `DISTINCT_LIMIT`,
>    `countHit(uid, id, now)`.
> 3. **Depoyu gizli (private) yap — en büyük sızıntıyı bu kapatır (sahip adımı).** Depo şu an herkese açık: kaynak kod,
>    tasarımlar, APK'nın görsel şifre anahtarı ve silinmiş yüklemelerin PR sayfalarındaki kopyaları herkesçe
>    görülebilir. Gizli yapınca hepsi aynı anda kapanır. Ayrıntı: Bölüm 7.

**Temel kural:** Ekranda gösterilen bir görsel hiçbir zaman tamamen kopyalanamaz hâle getirilemez. Ekran kaydı her
zaman mümkündür. Hedef, **yetkisiz erişimi ve toplu çıkarmayı** mümkün olduğunca zorlaştırmak ve kim ne kadar indirdi
izlemektir. Bu belge "kopyalanamaz" demez.

Durum etiketleri: **DOĞRULANDI** (test ya da ölçümle) · **CI'DA DOĞRULANACAK** (kod hazır, APK derlemesinde
denetlenir) · **CİHAZDA DOĞRULANMADI** · **AÇIK RİSK**.

## 1. APK içerik denetimi ve varlık envanteri

2.181.0 APK'sı açıldı (`unzip`), 80,4 MB:

| Yer | İçerik | Boyut | Değer | Durum (2.181.0) |
|---|---|---|---|---|
| `lib/arm64-v8a/libapp.so` | Dart kodu (karartılmış) | 12,4 MB | Kod | Sınıf adları okunmuyor (`RoomScreen`, `GiftSheet`… 0 eşleşme). Gizli anahtar yok (özel anahtar / AWS / ödeme anahtarı deseni 0). |
| `assets/flutter_assets/assets/images` | 65 arayüz görseli: rozet (17), seviye (19), roket (5), oyun kapağı, mikrofon emojisi, hediye kurdelesi | 4,6 MB | Orta (kendi tasarımlarımız) | **Düz dosya**: zip ile açılıp doğrudan görüntülenebiliyordu |
| `assets/flutter_assets/assets/figma` | 97 etkinlik/aile/sıralama arayüz görseli | 2,7 MB | Orta | **Düz dosya** |
| `assets/flutter_assets/assets/animations` | — | 0 | — | Boş: animasyon APK'da yok |
| `assets/trlive_voice` | RNNoise ses modelleri | 8 MB | Düşük (BSD-3, açık kaynak) | Değişiklik gerekmez |

**Hediye, çerçeve, giriş efekti, koltuk ve rozet animasyonları APK'da yok** (DOĞRULANDI: `.svga`, `.vap`,
`animations/*.mp4|json|webp` aratıldı, 0 dosya). Bunlar sunucudan (`/media/<uuid>`) iner. Asıl değerli varlıklar
sunucudadır; zayıf nokta da oradaydı:

- **AV-01 (DOĞRULANDI):** `/api/assets/manifest` girişsiz çalışıyordu. Bütün hediye, simge ve giriş efektlerinin
  adresini herkese listeliyordu.
- **AV-02 (DOĞRULANDI):** `/media/<uuid>` herkese açıktı ve `public, immutable` önbelleklenebiliyordu. R2 açıkken
  kalıcı, herkese açık bir CDN adresine yönleniyordu.
- **Sonuç:** AV-01 + AV-02 birlikte, hesap bile açmadan bütün kataloğun tek komutla indirilmesine izin veriyordu.

## 2. Koruma mimarisi (tek bütünleşik yapı)

```
 Uygulama (2.182.0+)          Sunucu /media/<uuid>                         Depo
 ─────────────────            ─────────────────────────                    ─────
 Authorization: Bearer  ──►  korumalı mı? (yönetici varlığı)               R2 (varsa)
 (yalnız kendi sunucumuza)   ├─ kullanıcı içeriği → herkese açık (eskisi gibi)
                             ├─ oturum yok → 401 (protectAssets AÇIK; varsayılan)
 Panel: trl_media çerezi ──► ├─ hesap başı saatlik sınır (1500 indirme / 1200 farklı dosya) → 429
 (HttpOnly, SameSite=Strict, ├─ sayaç → media_access_stats (hesap × saat)
  yalnız /media yolu, 12 sa) └─ R2: 10 dk imzalı adres (302, no-store)
                                 veritabanı: private önbellek, Vary
```

| Katman | Ne yapar | Dosya |
|---|---|---|
| Sunucu erişim denetimi | Yönetici varlıkları (hediye, çerçeve, efekt, simge) yalnız geçerli oturumla verilir. Kullanıcı içeriği (profil fotoğrafı, tema) açık kalır. **2.194.0: `protectAssets` ayarı ile varsayılan AÇIK** (en düşük sürümden bağımsız). | `backend/src/modules/media/media_access.service.js`, `backend/src/app.js` |
| Önbellek doğrulaması da izin ister | Kimliksiz `If-None-Match` ile 304 alınamaz. Bilinen korumalı dosyada izin önce denetlenir. | `app.js` |
| Ortak önbellekte saklanmaz | Korumalı yanıt `private` + `Vary: Authorization, Cookie`. CDN/vekil saklamaz. | `app.js` |
| Süreli imzalı adres | R2 açıkken korumalı dosya kalıcı CDN yerine 10 dakikalık SigV4 imzalı adrese gider. Paylaşılan adres 10 dakikada ölür. Açık dosya eskisi gibi CDN'e gider. | `infrastructure/storage/s3_sign.js` (`presignGet`), `storage.js` |
| Varlık listesi girişli | `/api/assets/manifest` artık `requireAuth`, `private` önbellek. | `modules/assets/assets.routes.js` |
| Kötüye kullanım takibi | Hesap başı saatlik sayaç: **1500 indirme** veya **1200 farklı dosya** (katalog tarama) aşılınca 429, tek seferlik `media_abuse` günlüğü, tabloya yazım. Yönetimde en çok indirenler listesi: `GET /api/admin/media-access` (süper yönetici). | `media_access.service.js`, migration 158, `admin_catalog.routes.js` |
| Panel | `<img>` başlık taşıyamaz: girişte ve token yenilemede `/api/media/session` HttpOnly çerez verir, çıkışta silinir. | `web/panel/src/core/api/api.ts` |
| Uygulama | Bütün ağ görselleri (önbellek, VAP, SVGA, Lottie, çerçeve, SDUI, roket) kendi sunucumuza giderken token ekler. 401'de oturumu tazeleyip bir kez yeniden dener. Token başka bir alana (R2/CDN) gitmez: Dart HttpClient alanlar arası yönlendirmede Authorization başlığını düşürür. | `mobile/lib/services/api.dart` (`mediaHeaders`), `media_cache.dart`, `net_image.dart`, `anim_asset.dart`, `svga_lite.dart`, `cosmetics.dart` |
| Oda etkinlikleri sayfası (WebView) | `/media/` simgesi oturum biletiyle yeniden indirilir (WebView `<img>` başlık taşımaz). | `modules/rooms/activities_page.routes.js` |
| **APK görselleri şifreli** | 162 arayüz görseli derleme sırasında ChaCha20 (RFC 8439) ile şifrelenir (Flutter asset transformer). Uygulama kökündeki `SecureAssetBundle` bellekte çözer. Çözülmüş bayt diske yazılmaz. Depodaki kaynak dosyalar düz kalır. | `mobile/tools/asset_cipher/`, `mobile/lib/services/secure_assets.dart`, `pubspec.yaml` |
| Kurcalama: GitHub'dan indirilen APK | Resmî sertifika SHA-256'sı derlemede uygulamaya gömülür. Farklı imzayla açılan APK "Bu uygulama resmî değil" ekranında kalır. | `mobile/lib/services/app_integrity.dart`, `MainActivity.kt` (`signingCertSha256`) |
| **Kurcalama: Google Play sürümü (2.194.0)** | İki katman. **Telefon:** gerçek Play imzasını sunucu bildirir (`/api/app/config` → `appCheck`); imza yabancıysa kilit ekranı açılır. **Sunucu:** Google'ın imzaladığı Play Integrity belgesi `/api/me/app-check` ile gelir, sunucu Google'a çözdürür ve kararı kendisi verir. Kopyada yalnız o cihazın oturumu kapanır, `app_modified` güvenlik olayı yazılır; hesap ve bakiye durur. Gerçek Play imzası elle yazılmaz: Google'ın "tanınıyor" cevabından ya da işletme sahibinin Play'den kurduğu uygulamadan öğrenilir. Öğrenilene kadar, Google'a ulaşılamazsa ya da bilgi eksikse **kimse engellenmez**. | `backend/src/modules/system/app_check.rules.js`, `app_check.service.js`, migration 169, `AppCheck.kt`, `app_integrity.dart`, panel → Güvenlik |
| CI denetimi | APK'daki her arayüz görseli `TRLA` başlığıyla başlamalı. APK'da animasyon dosyası olmamalı. Sertifika parmak izi `libapp.so` içinde bulunmalı. Biri tutmazsa APK yayımlanmaz. | `mobile/tools/apk_dogrula.sh`, `apk_build.yml`, `android_derleme.yml` |
| Kod karartma | `--obfuscate --split-debug-info`. Semboller APK dışında, şifreli. | mevcut (değişmedi) |

### Geçiş: eski uygulamalar bozulmaz

**2.194.0'dan önce:** zorunluluk yalnız panelde **en düşük sürüm ≥ 2.182.0** (`MEDIA_AUTH_SINCE`) yapılınca açılırdı.

**2.194.0'dan sonra:** koruma `protectAssets` ile **varsayılan AÇIK**; en düşük sürümden bağımsızdır (`enforced()` =
`protectAssets !== false` **veya** en düşük sürüm ≥ 2.182.0). Yayındaki 2.193.0 APK zaten token gönderdiği için
hediye/çerçeve/efekt bozulmadan çalışır. Token göndermeyen çok eski kurulum (2.182.0 öncesi) korumalı görselleri boş
görür. Panelde **en düşük sürüm** ayarlanmadıysa (varsayılan: ayarlı değil) bu kurulumlar "güncelleme gerekli" ekranına
düşmez; en düşük sürümü yükseltmek bunu çözer. Bir sorun çıkarsa panelden **Varlık koruması** kapatılıp eski davranışa
anında dönülür (kod/APK değişmeden). Panelin çerez yolu (`/api/media/session`)
`X-Client: web-panel` ile sürüm kapısından muaftır; muaf olmasaydı paneldeki bütün görseller kırılırdı (bu hata daha
önce yakalanıp düzeltilmişti).

## 3. Saldırı testleri

| # | Senaryo | Nasıl | Sonuç |
|---|---|---|---|
| 1 | APK'yı açıp assets klasörünü incelemek | 2.181.0 APK açıldı | Önce: 162/162 görsel düz (DOĞRULANDI). Sonra: derleme dönüştürücüsü her dosyayı `TRLA…` ile şifreliyor, test derlemesinde doğrulandı (`build/unit_test_assets`). Gerçek APK'da: **DOĞRULANDI (CI)**. `android_derleme` (commit b3fcb22) release APK'sında "arayüz görselleri: 162 dosyanın tamamı şifreli"; `apk_dogrula.sh` şifresiz bir dosyada bile APK'yı reddeder. |
| 2 | APK'dan hediye/efekt animasyonu çıkarmak | `.svga/.vap/animations` araması | APK'da yok (DOĞRULANDI). CI bundan sonra da engeller. |
| 3 | Dosya yöneticisiyle önbelleğe bakmak | Kod incelemesi | Önbellekler uygulamaya özel klasörde (`Directory.systemTemp` → Android app cache). Root'suz dosya yöneticisi göremez. Root'lu cihazda dosyalar düz: **AÇIK RİSK** (aşağıda). |
| 4 | Ağ trafiğinden dosya almak (girişsiz) | `media_access_pg.test.js` M1, M5, M7 (gerçek HTTP) | Girişsiz: dosya 401, 304 yolu 401, varlık listesi 401 (DOĞRULANDI). |
| 5 | Süresi dolmuş bağlantı / token | M3, M4, M9 | Süresi dolmuş JWT 401. Başka anahtarla imzalı JWT 401. `alg:none` 401. 13 saatlik çerez 401. Süresi uzatılmış çerez 401. R2 adresi 10 dakikalık imzalı (`X-Amz-Expires=600`). İmza AWS resmî örneğiyle birebir aynı (`s3_presign.test.js`). (DOĞRULANDI) |
| 6 | Başka hesap adına erişim | M4 | Çerezdeki hesap kimliği değiştirilince imza tutmuyor → 401 (DOĞRULANDI). Not: varlıklar kişiye özel değil, oturumu olan herkes görebilir. Hesap başına sınır ve sayaç bu yüzden var. |
| 7 | Toplu indirme (giriş yapmış hesapla) | M6 | Saatte 1500 sonrası 429. Sayaç tabloya yazılıyor, aynı sayılar iki kez eklenmiyor, yönetim listesinde görünüyor. Kullanıcı içeriği sınırdan etkilenmiyor. (DOĞRULANDI) |
| 7b | Bütün kataloğu tek tek çekmek (giriş yapmış hesapla) | M11 | 1200 farklı dosyadan sonrası 429, yönetim uyarısı. Aynı dosyaları tekrar isteyen hesap etkilenmiyor. (DOĞRULANDI) |
| 7c | Hiç ayar yapılmamış sunucudan girişsiz almak | M10 | Koruma kendiliğinden açık: 401 (DOĞRULANDI). |
| 8 | Değiştirilmiş (yeniden imzalı) APK | `app_integrity_test.dart` + CI gömme denetimi | Eşleştirme mantığı birim testli. Sertifika parmak izi CI'daki release APK'sının `libapp.so` dosyasında bulundu (DOĞRULANDI). Gerçek telefonda yeniden imzalı APK: **CİHAZDA DOĞRULANMADI**. |
| 8b | Play sürümünden yapılmış kopya, Google belgesi var | `app_check_pg.test.js` (gerçek HTTP + PostgreSQL, sahte Google) | Google "tanınmıyor" ve imza yabancı → 403, oturum kapandı, olay yazıldı; aynı kişinin başka telefonundaki gerçek uygulama ve hesabı etkilenmedi. Kopya telefondan gerçek imzayı bildirse de Google belgesi geçerli sayıldı. (DOĞRULANDI, sahte Google ile) |
| 8c | Kopya, Google belgesi yok (Google hizmeti olmayan telefon) | aynı dosya + `app_integrity_test.dart` | Telefonun bildirdiği imza yabancıysa yakalanıyor (DOĞRULANDI). |
| 8d | Gerçek kullanıcının yanlışlıkla kilitlenmesi | `app_check.test.js`, `app_check_pg.test.js`, `app_integrity_test.dart` | Google'a ulaşılamaması, izin hatası, eski/başka kişiye ait belge, imzanın bilinmemesi, bozuk istek, uygulamayı Play'in kurması: hiçbirinde kilit yok (DOĞRULANDI). |
| 8e | Sahte "gerçek imza" öğretmek | `app_check_pg.test.js` | Sıradan kullanıcı ve kopya öğretemiyor; yalnız Google'ın cevabı ya da işletme sahibinin Play'den kurduğu uygulama öğretebiliyor (DOĞRULANDI). |
| 9 | Testler gerçekten hata yakalıyor mu? | Koruma geçici bozuldu | Girişsiz 401 kapatılınca 9 testten 5'i düştü. 304 denetimi kaldırılınca M5 düştü. Kod geri alındı. |

Diğer test sonuçları (2.194.0, 27.12.2026, yerel):
- Sunucu birim testleri: 898 test, 879 geçti, 0 hata, 19 atlandı (atlananlar veritabanı isteyenler; aşağıda koştu).
- Uçtan uca testler: 76/76. PostgreSQL testleri (media_access, authz_probe, idor, totp, app_check dâhil): 292/292.
- Mobil: 454 geçti, 0 hata. Bu koşuda atlanan ekran görüntüsü testleri (20) ve Google Play satın alma testi (10) ayrıca
  koştu, hepsi geçti. `flutter analyze` hatasız.
- Panel: `tsc` temiz.
- Android yerel kodu (`AppCheck.kt`, `MainActivity.kt`) Google kütüphanesinin taklidiyle tür denetiminden geçti. Gerçek derleme
  ve emülatöre kurulum GitHub'da (`android_derleme.yml`) yapılır.
- 2.181.0 CI (b3fcb22 + 5c727eb): backend birim (Node 20/22), PG testleri, e2e, mobil analiz/test, panel, native, eklenti,
  emülatör ve Android derle-ve-kur (aynı anahtarla üzerine kurulum dahil) yeşil.

## 4. Performans ve maliyet

- **Görsel çözme (ölçüldü, AOT derlenmiş Dart):**
  - 1,44 MB (en büyük görsel, `gift_ribbon_gold`): 12,9 ms. Bu yüzden 512 KB üzeri arka iş parçacığında çözülür,
    kaydırma takılmaz.
  - 25 KB (tipik rozet): 0,22 ms.
  - Hız ≈ 106–111 MB/s. Görsel yalnız ilk yüklemede çözülür; sonra Flutter'ın görüntü önbelleğinden gelir.
  - Telefonda ölçülmedi (bu sunucu x86).
- **APK boyutu:** dosya başına 17 bayt artar (162 × 17 ≈ 2,7 KB). Şifreli veri sıkıştırılamaz, ama webp zaten
  sıkıştırılmış olduğundan fark ihmal edilir. Gerçek fark CI derlemesinde görülecek.
- **Sunucu maliyeti: ek sunucu yok, ek servis yok.**
  - İmzalı adres yalnız işlemci: HMAC, milisaniyenin altında.
  - Sayaç bellekte; dakikada bir, yalnız değişen hesap × saat satırları için tek toplu upsert.
  - Korumalı dosyalar artık ortak önbellekte saklanmaz (`private`). Uygulama kendi disk önbelleğini kullandığı için
    tekrar indirme olmaz. Panelde tarayıcı önbelleği yine çalışır.
  - R2 açıkken korumalı dosyalar CDN önbelleği yerine doğrudan R2'den (imzalı) gelir: R2 okuma (Class B) işlemleri
    artabilir. R2 çıkış trafiği ücretsizdir. **R2 şu an kapalıysa etkisi yok.**

## 5. Değerlendirilen ama uygulanmayanlar (gerekçeli)

| Konu | Karar | Neden |
|---|---|---|
| Sertifika sabitleme (pinning) | Uygulanmadı | Sunucu sertifikasını Caddy otomatik yeniliyor ve sağlayıcıyı (Let's Encrypt ↔ ZeroSSL) kendisi değiştirebiliyor. Sabitleme yanlış giderse bütün kullanıcıların uygulaması bağlanamaz hâle gelir ve güncelleme de inemez. TLS zaten zorunlu (`usesCleartextTraffic` kapalı). Sertifikayı kendimiz yönetmeye geçersek yeniden değerlendirilir. |
| Önbellekteki dosyaların şifrelenmesi | Uygulanmadı | VAP oynatıcısı oynatma sırasında düz dosya ister. Tehdit yalnız root'lu cihaz; orada bellekten de alınabilir. |
| Kişiye özel filigran | Uygulanmadı | Her kullanıcı için animasyonu yeniden kodlamak ciddi işlemci maliyeti demek ("gereksiz sunucu maliyeti oluşturma"). Bunun yerine her indirme hesaba bağlı: sızıntıda kim, ne kadar indirdi listeden görülür. |
| Google belgesini herkes için zorunlu tutmak | Uygulanmadı | Google hizmeti olmayan telefonlar (ör. yeni Huawei) ve günlük 10.000 denetim sınırı gerçek kullanıcıyı dışarıda bırakırdı. Belge varsa karar ona göre verilir, yoksa telefonun imzasına bakılır. |
| FLAG_SECURE oda/yayında (ekran görüntüsü engeli) | Uygulanmadı (2.194.0'da sahip kararıyla teyit edildi) | Kullanıcıların **şikâyet için kanıt** olarak ekran görüntüsü alması gerekiyor; odayı kilitlemek bunu ve oda paylaşımını bozar. Ayrıca ekranı gören birinin kayıt almasını tümden engellemek mümkün değil. Ekran kaydı yalnız düşük kaliteli, yeniden sıkıştırılmış bir kopya verir; **temiz kaynak dosya** sunucu + depo katmanıyla korunur. (Profil ekranlarında FLAG_SECURE açık kalır — orada paylaşım beklentisi yok.) |
| Android Keystore cihaz anahtarı | Uygulanmadı | Yalnız bir cihaz anahtarı varlıkları korumaz: varlık yine ekranda çözülmüş hâlde olur. Oturum token'ı zaten güvenli depoda (`flutter_secure_storage`). |
| R8 küçültme | Değişmedi | Eklenti/JNI kırılma riski. Varlık korumasına katkısı düşük. |

## 6. Açık riskler (dürüstçe)

0. **Depo herkese açık (EN BÜYÜK, sahip adımı).** Depo gizli yapılana kadar kaynak kod, tasarım dosyaları, APK'nın
   görsel şifre anahtarı (aşağıdaki #1'i anlamsız kılar) ve silinmiş yüklemelerin PR sayfalarındaki kopyaları
   herkesçe görülebilir. Bölüm 7'deki tek anahtarla kapanır. Bu yapılmadan diğer katmanların bir kısmı kâğıt üzerinde
   kalır.
1. **APK görsel anahtarı uygulamanın içinde.** Tersine mühendislik yapan kararlı biri anahtarı bulup arayüz
   görsellerini çözebilir. Bu katman yalnız zip ile açan ve dosya yöneticisiyle bakan kişiyi durdurur. (Depo gizli
   olunca anahtarın kaynaktan doğrudan okunması da biter; #0'a bağlı.)
1b. **Değiştirilmiş uygulama denetiminin sınırları (2.194.0):**
   - Kodu kırıp denetimi tamamen söken usta biri uygulamanın bu katmanını aşabilir. Böyle bir kopya sunucuya hiç denetim
     göndermez; panelde "Denetime cevap vermeyen" sayısı yükselir. Hediye ve çerçeve dosyaları yine oturum ister.
   - 2.193.0 ve öncesinden yapılmış kopyalar denetimi bilmez; panelde en düşük sürüm 2.194.0 yapılınca kapanırlar.
   - Play Console'da proje bağlanmadan yalnız telefonun bildirdiği imza kullanılır. Hazır "imza taklit" araçları bunu
     kandırabilir; Google'ın belgesini kandıramaz. Bu yüzden bağlama adımı yapılmalıdır (`docs/GOOGLE_PLAY_YAYIN.md`, 3b).
   - Gerçek Google ve gerçek telefonla denenmedi: **CİHAZDA DOĞRULANMADI**.
2. **Giriş yapmış kullanıcı görebildiğini kaydedebilir.** Saatte 1500 indirme / 1200 farklı dosya sınırı, ağ dinleme
   ya da ekran kaydı. Sınır, tarama tespiti, sayaç ve hesap bağlantısı bunu toplu çıkarmada zorlaştırır ve izlenebilir
   yapar, engellemez.
3. **İptal edilen oturumun JWT'si en çok 1 saat daha medya alabilir.** Medya isteği her seferinde veritabanına
   sorulmuyor (performans). Eski tip 30 günlük tokenlar için bu süre daha uzun.
4. **`/uploads/` altındaki eski dosyalar açık.** Eski yüklemeler `media_files`'a taşınmamışsa korunmuyor. Canlıda
   salt okunur sayım önerilir:
   `SELECT COUNT(*) FROM gifts WHERE icon_url LIKE '/uploads/%' OR animation_url LIKE '/uploads/%';`
5. **Root'lu cihazda uygulama önbelleği düz dosya.**
6. **Gerçek telefonda doğrulanmadı:**
   - şifreli görsellerin ekranda doğru çıkması
   - zorunluluk açıkken hediye/çerçeve/efekt yüklenmesi
   - yeniden imzalı APK'nın kilitlenmesi

## 7. Canlıya alma (sahip için)

0. **Depoyu gizli (private) yap — en etkili ve en hızlı adım.** GitHub → depo → **Settings** → en altta **Danger
   Zone** → **Change repository visibility** → **Make private**. Tek anahtar. Bunu yapınca: kaynak kod, tasarımlar,
   APK görsel anahtarı ve silinmiş yüklemelerin PR sayfalarındaki kopyaları herkese kapanır. Sunucu güncellemesi
   bozulmaz: güncelleme betiği (`deploy/oracle/update.sh`) zaten salt-okunur bir erişim anahtarıyla (panelden
   **Sistem İzleme → GitHub erişim anahtarı**) çeker. Gizliye geçmeden önce o alana salt-okunur fine-grained bir PAT
   yazıldığından emin olun (sohbete değil — panele). Not: gizli depoda CI dakikaları ücretlidir; aylık ~2000 dk.
1. Medya koruması **2.194.0'da zaten varsayılan AÇIK** (`protectAssets`). Ayrı bir şey yapmaya gerek yok. Yayındaki
   2.193.0/2.194.0 APK token gönderdiği için hediye/çerçeve/efekt sorunsuz gelir.
2. İsteğe bağlı: yönetimde `GET /api/admin/media-access` ile en çok indirenlere / tarama uyarılarına bak.

Geri dönüş: panelden **Varlık koruması**'nı kapatmak (ya da `protectAssets=false`) korumayı kapatır; uygulama
değişmeden çalışır. Migration 158 yalnız tablo ekler; geri almak için `DROP TABLE media_access_stats;` yeterli.
