# TR Live v2.178.0 — Tespit edilen eksiklerin tamamlanması

Dayanak: `docs/RAKIP_DURUM_ANALIZI_2_175.md` (12.12.2026, 13 başlık). Bu belge yalnızca şunları anlatır: yapılan kod
değişiklikleri, değişen dosyalar, testlerin gerçek sonuçları, kalan dış bağımlılıklar ve cihazda doğrulanmayan konular.
Mağaza hesapları, Play Integrity ve App Attest kapsam dışıdır.

Canlı sunucuya ve canlı veritabanına bağlanılmadı; migration çalıştırılmadı, deploy yapılmadı. Ticari oranlar (maaş, Coin,
Elmas, komisyon) değiştirilmedi. Yeni cüzdan, yeni oyun ya da sahte sağlayıcı eklenmedi. Hiçbir test gevşetilmedi.

Durum etiketleri:

- **TAMAMLANDI VE TEST EDİLDİ:** kod yazıldı ve otomatik testi bu çalışmada gerçekten çalıştı.
- **KODLANDI, CİHAZ BEKLİYOR:** kod ve masaüstü/birim testleri hazır; telefonda denenmedi.
- **BEKLİYOR:** dış bir şey gerekiyor (anahtar, paket, sağlayıcı).
- **YAPILMADI:** gerekçesiyle bırakıldı.

## 1. Kabuk uygulaması ve Android derleme (rapor başlığı 2)

| İş | Durum |
|---|---|
| `mobile/android/` depoda kalıcı. Derlemede `flutter create` ile üretilip yamalanmıyor. `setup_platforms.sh` ve `apk_build.yml` içindeki Android yamaları kaldırıldı; yerine `tools/android_ayar_denetimi.py` var (15 izin, minSdk 24, compileSdk 36, desugaring, imza düzeni, simge, giriş bağlantısı). | TAMAMLANDI VE TEST EDİLDİ |
| Tek ve kalıcı imza anahtarı: `.github/signing/upload.jks.enc` + `KEYSTORE_PASSWORD` gizli değeri. Anahtar yoksa derleme durur; debug anahtarına ya da geçici bir anahtara düşmez. Depoda `*.jks`, `*.keystore`, `*.p12`, `key.properties` izlenirse denetim hata verir. | KODLANDI; anahtar üretimi BEKLİYOR (proje sahibi) |
| `imza_anahtari.yml`: anahtarı bir kez üretir, şifreler, sertifika parmak izini kaydeder. İkinci çalıştırmada yeni anahtar üretmez, yalnız doğrular. | KODLANDI; çalıştırılması BEKLİYOR |
| Flutter 3.50.3 bütün iş akışlarında sabit; Gradle 9.5.0 ve AGP 9.3.1 depodaki dosyalarda sabit. | TAMAMLANDI |
| Release derlemelerinde `--obfuscate --split-debug-info`. Semboller ve karartma haritası APK'nın dışında, şifreli saklanıyor (`karartma_denetimi.py`). | TAMAMLANDI VE TEST EDİLDİ (araç testi); derleme CI'da |
| `android_derleme.yml`: atılacak deneme anahtarlarıyla derleme, ardından emülatörde temiz kurulum, aynı anahtarla üzerine kurulum (veri silinmeden) ve başka anahtarla imzalı paketin reddi. | CI'da çalışır (bkz. bölüm 13) |
| http (açık metin) varsayılan olarak kapalı; yalnız debug derlemesinde ya da `allow_http` katmanında açılıyor. | TAMAMLANDI |

iOS: `ios/` klasörü hâlâ depoda yok; `ios_build.yml` ve `setup_platforms.sh` iOS için `flutter create` kullanmaya devam
ediyor. iOS bu aşamada engelli olduğu için kalıcı hâle getirilmedi.

Ayrıntı ve bir kez yapılacak adımlar: `docs/ANDROID_IMZA_VE_DERLEME.md`.

## 2. Mobil performans ve bellek (rapor başlığı 3–4)

| İş | Durum |
|---|---|
| Oda ekranı: yeni sohbet mesajı, giriş satırı, silme, sistem satırı ve okunmamış sayacı artık yalnız sohbet katmanını (`_chatTick`) yeniden çiziyor. Önceden her biri bütün oda ekranını (koltuklar, üst bilgi, alt bar) yeniden kuruyordu. | KODLANDI, CİHAZ BEKLİYOR |
| `releaseWebView`: kapanan oyun/sayfa WebView'ında köprü kanalları kaldırılıyor ve boş belge yükleniyor. Böylece oyunun sesi ve zamanlayıcıları oda sesinin üstünde sürmüyor. | TAMAMLANDI VE TEST EDİLDİ (5 test) |
| Bütün WebView'larda kamera / mikrofon / konum izin isteği açıkça reddediliyor; odanın mikrofonu yalnız LiveKit'e ait. | TAMAMLANDI |

Sayısal performans iddiası yok: kare hızı, RAM ve CPU ölçümü telefon gerektirir. `room_screen.dart` bölünmedi; yalnız
gereksiz yeniden çizimi üreten yollar ayrıldı.

## 3. Güvenlik ve istemci sertleştirmesi (rapor başlığı 5)

| İş | Durum |
|---|---|
| Panel bağımlılık açıkları 4 → 0 (cross-spawn, minimatch; Next.js içindeki eski PostCSS `overrides` ile bağlandı, ana sürüm yükseltmesi yok). Panelde önceden var olan ESLint hatası düzeltildi. | TAMAMLANDI VE TEST EDİLDİ |
| Yeni `panel.yml`: `npm audit` (yüksek/kritik durdurur), TypeScript, ESLint, üretim derlemesi. | CI'da çalışır |
| `mobile.yml`: Flutter paketleri için OSV taraması (`bagimlilik_denetimi.py`) + aracın birim testleri. | Araç testleri geçti; OSV sorgusu yalnız CI'da çalışır (bu ortamın ağı OSV'ye kapalı) |
| Oyun köprüsü: mesaj boyutu sınırı 4 KB (`GcBridge.parse`), haptic/progress için saniyede 40 hız sınırı (`GcBridgeGate`), açılış zaman aşımı sabiti. | TAMAMLANDI VE TEST EDİLDİ (11 test) |
| PayTR bildirimi: imzanın kapsamadığı `payment_amount`, imzalı `total_amount`'u aşamaz (bölüm 12). | TAMAMLANDI VE TEST EDİLDİ |
| `docs/GUVENLIK.md` koda göre güncellendi: giriş kilidi, TOTP, yetkili roller, Keystore, ödeme uçları, WebView, imza/CI, SSL pinning gerekçesi. | TAMAMLANDI |

Bilerek yapılmayanlar:

- **SSL pinning:** sertifika Caddy'nin otomatik ACME sertifikası (yaklaşık 60 günde yenileniyor ve sağlayıcısı sabit
  değil). Pin konursa yenilemede uygulama ağdan kopar. Önkoşulları `GUVENLIK.md`'de yazılı.
- **Redis:** dağıtım tek backend süreci; süreç içi hız sınırları yeterli.
- **Play Integrity / App Attest:** görev kapsamı dışında.

## 4. Hibrit modül ve backend bağımlılıkları (rapor başlığı 1)

- agencies ↔ wallet ve dealers ↔ payments döngüleri çözüldü.
  - Maaş kuralları, ağırlıklar, avans defteri ve ajans metrik/ödül servisleri `payroll` modülüne taşındı.
  - 2FA/TOTP servisleri `users` modülüne taşındı.
  - Bayi yükleme paketleri `payments/dealer_packages.js`'e alındı.
  - `ACTIVITY_TX_TYPES` `shared/rules`'a alındı.
- Kod davranışı değişmedi; yalnız dosya yerleri değişti. Bağımlılık kenarı 101 → 96, en büyük döngü kümesi 6.
- `module_graph` testi sıkılaştırıldı: tek döngü kümesi, en çok 6 modül. Harita: `docs/MODUL_BAGIMLILIK_HARITASI.md`.

Durum: **TAMAMLANDI VE TEST EDİLDİ.** Mikroservise geçilmedi; bayrak ve SDUI altyapısı aynı.

## 5. WebView ve HTML5 oyun güvenliği (rapor başlığı 6)

- Ayrı oyun kökeni, CSP, izin listesi ve kısa ömürlü oyun bileti değişmedi.
- Kapanışta kaynak boşaltma, izin reddi, mesaj boyutu ve hız sınırı eklendi (bölüm 2–3).
- **YAPILMADI — AndroidX `WebMessageListener`:** `webview_flutter_android 4.14.1` bunu sunmuyor. Yerel (Kotlin) köprü
  gerekiyor ve gerçek cihazda oyun açılışı sınanmadan devreye alınırsa bütün oyun açılışlarını bozabilir. Mevcut kanal:
  kendi sayfalarımızda köken ayrımlı; dış sayfa yalnız `close` çağırabiliyor.

## 6. Oyun merkezi ve sonuç otoritesi (rapor başlığı 7)

- v2.177.0'da tamamlandı (`docs/GAME_CENTER_ERISIM_2_177.md`):
  - iki model ayrı;
  - `all_users` / `min_level` / `selected_users` görünürlüğü bütün giriş noktalarında sunucuda uygulanıyor;
  - yeni oyun taslak ve gizli başlıyor;
  - Coin yalnız `activity_coins.applyOn` ile yazılıyor.
- Bu turda değişmedi; regresyon testleri yeniden geçti (bölüm 13).
- **BEKLİYOR:** King ve Kedi ZIP paketleri çalışma alanında yok. Gerçek bir sağlayıcı yok; `native` adaptörü TR Live'ın
  kendi adaptörüdür, üçüncü taraf sağlayıcı değildir. Kedi Çarkı eski Etkinlik ucunda, değişmedi.

## 7. Hediye animasyonu (rapor başlığı 8)

| İş | Durum |
|---|---|
| **VAP füzyon:** gönderen / alıcı avatarı ve adı animasyondaki etiketli alanlara yerleşiyor. `VapFusionReader` MP4 `vapc` kutusundan alan listesini okuyor; Tencent VAP 2.0.28 `IFetchResource` Kotlin köprüsüyle bağlandı. Avatar en çok 1,5 sn bekleniyor. Avatar gelmezse ya da açılamazsa alan boş çiziliyor ve animasyon oynuyor. Gizli kullanıcıda sunucunun maskelediği ad ve avatar kullanılıyor. | KODLANDI, CİHAZ BEKLİYOR (Dart tarafı 14 test) |
| Kişiselleştirme alanı olmayan VAP dosyaları eskisi gibi oynuyor. | TAMAMLANDI VE TEST EDİLDİ |
| **SVGA:** vektör şekil (yol / dikdörtgen / elips / KEEP), dolgu ve çizgi stilleri, kare kırpma yolu, çok parçalı matte. | TAMAMLANDI VE TEST EDİLDİ (12 test, gerçek zlib + protobuf dosyalarıyla) |
| **SVGA ayrıştırıcı hatası:** uzunluk önekli alan atlanırken eski konum kullanılıyordu (`p += varint()`). Dosya başındaki sürüm dizgesi gibi alanlar ayrıştırmayı kaydırıp "svga başlığı geçersiz" hatasına yol açıyordu. Düzeltildi. | TAMAMLANDI VE TEST EDİLDİ |
| Animasyon yüklenemezse durağan hediye simgesi gösterimi değişmedi. | Korundu |

- PAG eklenmedi; gerçek içerik ihtiyacı gösterilmedi.
- iOS'ta füzyon yok; animasyon düz oynar.
- SVGA 1.x (JSON) biçimi desteklenmiyor.

## 8. LiveKit, ses ve görüntü ölçümü (rapor başlığı 9)

| İş | Durum |
|---|---|
| **Hata düzeltmesi:** ses yüklemede RTT / kayıp / jitter artık `remote-inbound-rtp`'den okunuyor. SDK 2.14.0 bunları `outbound-rtp`'de aradığı için sesli odalarda bu üç değer hep boştu. | TAMAMLANDI VE TEST EDİLDİ |
| İndirme yönünde gizleme (kesilme) yüzdesi ve jitter; bağlantı kalitesi olayı; yeniden bağlanma / yumuşak sürdürme sayacı. | TAMAMLANDI VE TEST EDİLDİ |
| Sorunlu oturumun sayısal özeti oda kapanınca mevcut hata kaydına yazılıyor (yalnız sayılar; ses içeriği ve kişisel veri yok). | TAMAMLANDI VE TEST EDİLDİ |

- Simulcast + dynacast ve 360p / 540p / 720p / 1080p profil kararları değişmedi.
- Oda müziğinin konuşmada kısılmaması kararı korundu.
- SDK'nın 2 sn'lik `getStats` aralığı değişmedi; ek yükü ölçülmedi.
- Yeniden bağlanma ve TURN geçişleri gerçek ağda denenmedi.

## 9. RNNoise gürültü engelleme (rapor başlığı 10)

**Ne değişti:** `tv_engine.c`'ye RNNoise'dan sonra konuşma düzeyi telafisi eklendi.

- Kazanç 0 ile 3 dB arasında sınırlı ve yavaş değişiyor.
- Yalnız konuşma çerçevelerinde öğreniyor (VAD); sessizlikte ve gürültüde gürültüyü yükseltmiyor.
- Tepe koruması 30000; kırpma yok.
- Bastırılamayan gürültüde (çıkıştaki konuşma/artık oranı 25 dB'nin altındayken) telafi orantılı olarak azalıyor.
- Durum `VoiceEngineStats.makeupDb` alanında (JNI stats 23 alan).

İşlem sırası, tek gürültü motoru kuralı (RNNoise açıkken WebRTC NS kapalı) ve geçişlerdeki gecikme FIFO + yumuşak geçiş
v2.172'deki gibi; değişmedi.

**Ölçüm (masaüstü, aynı kayıtlar, yalnız `tv_engine` kancası; WebRTC APM ve telefonun kendi işlemesi dahil değil):**
`mobile/yerel/trlive_voice/tools/audio_eval/sonuclar/olcum_v2.171.1.json` ile `olcum_v2.178.0.json`, AI modu.

| Kayıt | Konuşma kazancı v2.171.1 → v2.178 (dB) | Konuşma bölgesi düzey değişimi (dB) | eSTOI | SI-SDR (dB) | Duraklamada gürültü azaltma (dB) |
|---|---|---|---|---|---|
| Sessiz oda 30 dB | −0,40 → −0,27 | −0,2 → 0,0 | 0,973 → 0,973 | 12,48 → 12,47 | −18,6 → −18,5 |
| Fan/klima 5 dB | −2,16 → −0,57 | −3,6 → −2,0 | 0,714 → 0,714 | 6,33 → 6,25 | −49,3 → −47,6 |
| Vızıltı/fan/ıslık 10 dB | −2,39 → −0,80 | −2,5 → −0,9 | 0,700 → 0,700 | 7,08 → 7,06 | −48,4 → −46,9 |
| Pembe gürültü 0 dB | −2,51 → +0,25 | −6,4 → −3,6 | 0,494 → 0,494 | 5,23 → 5,19 | −50,5 → −48,3 |
| Kalabalık 10 dB | −1,76 → −0,75 | −1,9 → −0,9 | 0,605 → 0,605 | 6,15 → 6,06 | −5,0 → −3,7 |
| Klavye 10 dB | −0,68 → +0,29 | −1,2 → −0,2 | 0,857 → 0,857 | 10,68 → 10,16 | −17,1 → −15,5 |
| Kapı çarpması 5 dB | −0,59 → +0,66 | −2,2 → −0,9 | 0,937 → 0,937 | 7,51 → 7,34 | −18,5 → −18,0 |
| Arka plan müziği 10 dB | −0,86 → +0,02 | −1,1 → −0,2 | 0,838 → 0,838 | 7,24 → 7,20 | −6,0 → −4,7 |

Sonuç:

- **Ses seviyesi:** yayıncı sesinin kaybı gürültülü kayıtlarda en kötü −2,5 dB'den en kötü −0,8 dB'ye indi.
- **Anlaşılırlık (eSTOI):** değişmedi.
- **Bedel:** duraklamalarda gürültü azaltma 0,5–2 dB azaldı (bilinçli seçim). SI-SDR en çok 0,5 dB düştü.
- **En gürültülü kayıt:** pembe gürültü 0 dB'de konuşma bölgesi hâlâ −3,6 dB. Telafi bastırılamayan gürültüde bilerek
  geri çekiliyor; aksi hâlde gürültüyü de yükseltirdi.
- **Kalabalık:** arkadaki insan konuşmasında azaltma 3,7 dB'de kaldı. Bu RNNoise modelinin sınırı: model konuşmayı konuşmadan
  ayırmıyor. Ayar değiştirerek çözülemez. Hedef konuşmacı ayıran bir model gerekiyor; lisansı, maliyeti ve telefondaki işlem
  süresi ölçülmeden eklenmedi (v2.172 motor karşılaştırması: `motor_karsilastirma_v2.172.0.json`).
- **İşlem süresi (masaüstü x86):** çerçeve başına ortalama 0,22–0,29 ms, p95 0,29–0,37 ms. Telefon (ARM64) süresi
  ölçülmedi.

## 10. Ajans ve yayıncı (rapor başlığı 11)

| İş | Durum |
|---|---|
| **Uyuşmazlık kaydı (migration 148):** yayıncı ya da ajans sahibi platforma bildirir. Taraf ve ilişki sunucuda belirlenir; istemcinin gönderdiği alanlar yok sayılır. Bildiren başına açık kayıt sınırı var ve aynı konuda tek açık kayıt tutulur. Yönetici kaydı incelemeye alır, çözüldü ya da yersiz diye kapatır; geçmiş ve denetim kaydı tutulur. Para ve üyelik değişmez. Panelde yönetici ve ajans ekranları var. | TAMAMLANDI VE TEST EDİLDİ |
| **Transfer:** mevcut başvuru → kaynak ajans → platform → yönetici onayı akışı ve yetkiler test edildi. Yükseltmede eşzamanlı çakışma 500 yerine 409 dönüyor. Süresi dolan transfer bir kez uygulanıyor. | TAMAMLANDI VE TEST EDİLDİ |

Yeni onay politikası ya da oran uydurulmadı. Kendine hediye ve para döngüsü korumaları değişmedi.

## 11. Maaş ve Coin ekonomisi (rapor başlığı 12)

- **Yeni önizleme (yalnız okur, hiçbir oranı değiştirmez):**
  - Uç: `POST /api/admin/pay-levels/preview` (yalnız süper yönetici).
  - Panelde **Maaş tablosu → Geri dönüş önizlemesi.**
  - Bugünkü tabloyu ve düzenlenen tabloyu aynı satış kanallarıyla karşılaştırır: en ucuz / en cömert bayi paketi, en cömert
    web paketi, Play paketleri (%15 mağaza payıyla), en çok 6 özel senaryo.
  - %60'ı aşan satırlar sarı gösterilir.
- **Doğrulama:** belgedeki "%67–78" iddiası kodla doğrulandı.

| Senaryo | Bugünkü tablo | Belgedeki önerilen tablo |
|---|---|---|
| Bayi 480K Coin / 2500 TL, 1 $ = 43 TL | %67,5–77,6 (ortanca 70,2) | %49,5–60,1 (ortanca 55,1) |
| Aynısı, 1 $ = 42 TL | %66,0–75,8 | %48,4–58,7 |
| + %6 bayi kademe bonusu, 42 TL | %69,9–80,3 | %51,3–62,2 |
| Play 99,99 $ / 780K, %15 mağaza payı | %75,0–86,3 | %55,1–66,8 |

**Karar sizde:** önerilen tablo varsayılan yapılmadı. Uygulamak için panelde tabloyu düzenleyip kaydetmeniz gerekir.

## 12. Coin bayi sistemi ve ödemeler (rapor başlığı 13)

| İş | Durum |
|---|---|
| **Hata düzeltmesi:** tutar / para birimi uyuşmazlığı kaydı önceden reddedilen işlemle birlikte geri alınıyordu. Bu yüzden panelin "Eşleşmeyen ödemeler" listesine hiç düşmüyordu. Kanıt artık işlemin dışında kalıcı yazılıyor; listede "Para birimi uyuşmuyor" türü de var. | TAMAMLANDI VE TEST EDİLDİ |
| PayTR'de imzasız `payment_amount` ile tutar şişirme engellendi. | TAMAMLANDI VE TEST EDİLDİ |
| Aynı geçerli PayTR bildirimi 6 kez eşzamanlı → Coin bir kez. Yanlış imza 400; başarısız bildirim siparişi kapatıyor; iptal edilmiş siparişe başarılı bildirim Coin yazmıyor. Bayi stok siparişi eşzamanlı iki teyitte bir kez yükleniyor. USDT izleyici (sahte zincir verisiyle) tek yükleme yapıyor. | TAMAMLANDI VE TEST EDİLDİ |
| Bayi API anahtarları denetlendi: özet karşılaştırması, `timingSafeEqual`, IP izin listesi, günlük sınır; mevcut testler var. | Değişiklik gerekmedi |

- **Gerçek sağlayıcıya gidilmedi:** testler sahte imza anahtarı ve sahte zincir verisiyle yerel PostgreSQL'de çalıştı.
- **Karar sizde — ödenmiş sipariş iadesi:** PayTR / havale / USDT'de ödenmiş siparişin geri alınması için otomatik akış yok.
  Politika belirlenmeden kod yazılmadı.

## 13. Testler (bu çalışmada gerçekten çalıştırılanlar)

Yerel ortam: Node 22, PostgreSQL 16, Flutter 3.50.3, Linux x86-64.

| Test | Sonuç |
|---|---|
| Backend birim testleri (`node --test`, veritabanısız) | 757 test: 741 geçti, 0 kaldı, 16 atlandı (veritabanı isteyenler) |
| `npm run check` | geçti |
| Backend uçtan uca (`npm run test:e2e`, temiz veritabanı) | 76 test: 74 geçti, 0 kaldı, 2 atlandı (yalnız `E2E_DB_ROLES=1` ile çalışan rol testleri; CI'da ayrı adımda) |
| Eski PG denetimi (`npm run test:pg`) | 22/22 denetim geçti |
| PostgreSQL testleri (CI listesi; yeni `agency_transfer_dispute_pg` 8 ve `dealer_payments_pg` 6 dahil) | 67 test: 67 geçti, 0 kaldı |
| `paytable_preview.test.js` | 4/4 |
| Maaş + ödeme testleri (instant_salary, paytable, salary_loop, payments) | 64 geçti, 0 kaldı |
| route_map + module_graph | 9/9 |
| i18n + update_gate | 8/8 |
| Migration 148 provası (dolu veritabanında: uygula → geri al → yeniden uygula) | Geçti. Para / kimlik / ajans sağlaması üç noktada aynı; ikinci çalıştırma etkisiz. Uyuşmazlık kayıtları geri almada siliniyor (beklenen) |
| Flutter `analyze --no-fatal-infos` | 0 hata, 0 uyarı (ilk çalıştırmada yeni testte bulunan 2 uyarı düzeltildi) |
| Flutter hedefli testler (webview_release, gc_bridge_gate, gift_fusion, svga_lite, media_stats) | 60/60 |
| `trlive_voice` Flutter testleri (ai_noise_controller) | 21/21 |
| Ses motoru C testleri (`ctest`: motor, sahne, uzamsal; her biri ayrıca kirli bellekle) | 6/6 |
| Android / karartma / bağımlılık araç testleri (Python) | 44/44 (yeni `test_apk_imzalayan` 11 dahil); `android_ayar_denetimi.py` depodaki klasörde temiz |
| `apk_imzalayan.py` gerçek imzalı APK ile (apksig 2.3.0 ile imzalanmış, deneme anahtarları) | Tek ve iki imzalayanlı APK'da okunan özetler `keytool` ve apksig doğrulayıcısıyla aynı |
| `apk_dogrula.sh` 10 durum (gerçek imzalı APK + sahte apksigner/aapt2 çıktıları) | İmzalayan satırı olmayan, `Signer #1` ve `Signer (minSdkVersion=…)` çıktılarında geçerli APK geçti; başka anahtar, iki imzalayan, imzasız APK, farklı özet, "Number of signers: 2", debug DN ve "Verifies" yokluğu açık hata mesajıyla reddedildi |
| Panel `tsc --noEmit` ve ESLint (değişen dosyalar) | temiz |

CI sonuçları (Backend, Mobile, Panel, Voice Engine, Android derleme doğrulaması): bölüm 16.

**İlk CI çalışmasında bulunup düzeltilen hatalar.** Üçü de bu çalışmada yazdığım koddaydı; denetimler gevşetilmedi:

| Hata | Neden | Düzeltme |
|---|---|---|
| Android derleme: "Anahtar yokken derleme durmalı" adımı, beklenen hatada kendisi duruyordu (`f5f4f5b`) | GitHub Actions `bash -e` ile çalışır; beklenen başarısız komut adımı denetim satırlarına gelmeden bitiriyordu | Çıkış kodu `RC=0; … \|\| RC=$?` ile yakalanıyor (`c477332`) |
| Android derleme: "APK doğrulaması" imzalı APK'da "tek imzalayan bekleniyordu, bulunan: 0" (`c477332`). Derleme, semboller ve karartma denetimi geçmişti | CI'daki `apksigner` 37.0.0 imzalayan satırını yeni biçimde (`V2 Signer: certificate …`) yazıyor; denetim eski biçimleri arıyordu. İlk düzeltme (`8481007`, iki satır biçimi) de CI'da mesajsız durdu: denetim `apksigner`'ın metin biçimine bağlıydı | İmzalayanlar artık `apk_imzalayan.py` ile APK imza bloğundan doğrudan okunuyor (biçim: Android imza şeması v2/v3 belgesi); imzanın geçerliliğini yine `apksigner verify` denetliyor. Tek imzalayan, debug olmayan sertifika ve beklenen parmak izi şartları aynı; `apksigner` imzalayan satırı yazarsa iki kaynak karşılaştırılıyor. Doğrulama satırları her durumda günlüğe yazılıyor. Bu denetim `apk_build.yml` ve `apk_imzali.yml`'de de kullanıldığı için ana dalda APK üretimini de etkilerdi |
| Android derleme: "http izni katmanı yalnız istenince eklenir" (`ea07f95`). APK doğrulaması bu çalışmada geçti | Adım, `processReleaseMainManifest` çıktısı yerine tam derlemeden kalan eski manifesti (`merged_manifests/…/processReleaseManifest`) okuyordu | Yalnız görevin o an ürettiği `merged_manifest/release` dosyası okunuyor (zaman işaretiyle); bulunamazsa mevcut manifestler günlüğe yazılıyor. Uygulamanın kendisini etkilemez |
| Voice Engine: JNI testi "stats uzunluğu 22 (23)" (`f5f4f5b`) | Konuşma düzeyi telafisi `stats`'a 23. alan olarak eklendi, JNI testi güncellenmemişti | Test 23 alanı bekliyor ve yeni alanın 0–3 dB aralığını da denetliyor. Yerelde `native/tests/jni/run.sh`: tümü geçti (`8481007`) |

Emülatör testi (kurulum, üzerine kurulum, imza uyuşmazlığı) yalnız CI'daki `android_derleme.yml`'de çalışır; bu ortamda
emülatör yok.

## 14. Kalan dış bağımlılıklar

1. **İmza anahtarı (proje sahibi, bir kez):** `KEYSTORE_PASSWORD` gizli değerini ekleyin, sonra
   **Actions → "İmza anahtarı oluştur"** iş akışını çalıştırın. Bu yapılmadan "Build Android APK" bilerek başarısız olur.
2. **Telefondaki eski uygulama:** v2.177 ve öncesi debug anahtarlıydı. v2.178'in ilk kurulumunda eski uygulamayı bir kez
   kaldırın; sonraki sürümler üzerine kurulur.
3. **King ve Kedi ZIP paketleri.**
4. **Gerçek oyun sağlayıcısı:** anlaşma, resmî API belgesi ve test ortamı.
5. **PayTR / USDT gerçek test ortamı:** bu çalışmada kullanılmadı.
6. **Ticari kararlar:** önerilen maaş tablosu; ödenmiş sipariş iadesi politikası; eski Etkinlik ucunun sınırı.

## 15. Cihazda doğrulanmayanlar

- Oda ekranında yeniden çizim azaltmasının kare hızına etkisi; uzun süreli bellek kullanımı.
- WebView kapanışında oyun sesinin gerçekten kesilmesi; oyun açıkken LiveKit mikrofonu.
- VAP füzyonun Android'de görüntüsü (iOS'ta füzyon yok); SVGA şekil / matte çizimi.
- RNNoise konuşma düzeyi telafisinin telefonda duyulan etkisi; ARM64 işlem süresi; WebRTC APM ve üretici işlemesiyle
  birlikte davranış.
- LiveKit ölçümlerinin gerçek ağda doğruluğu; yeniden bağlanma ve TURN geçişleri; `getStats` maliyeti.
- Kalıcı anahtarla üzerine kurulum: CI emülatöründe sınanıyor, telefonda değil. Emülatör telefon yerine geçmez.

## 16. Yükleme sırası, CI ve teslim

**Ayrıca yüklenmesi gereken iş akışları.** ZIP ile güncelleme iş akışı dosyalarını taşımaz:

- `android_derleme.yml` (yeni), `imza_anahtari.yml` (yeni), `panel.yml` (yeni);
- `apk_build.yml`, `apk_imzali.yml`, `ios_build.yml`, `mobile.yml`, `voice_engine.yml`, `backend.yml`.

**Önerilen sıra:**

1. İş akışı dosyalarını `main`'e yükleyin.
2. `KEYSTORE_PASSWORD` gizli değerini ekleyin.
3. "İmza anahtarı oluştur" iş akışını çalıştırın.
4. ZIP'i yükleyin.

`apk_build.yml` anahtar olmadan `main`'de başarısız olur.

**Uyarı:** ZIP'in `main` dalına yüklenmesi canlı güncellemeyi kendiliğinden başlatır. Canlıya geçiş planındaki koşullar
(yedek, hedef veritabanı, migration 143–148'in sırası) tamamlanmadan yüklemeyin.

**Migration 148** yalnız ekleme yapar: `agency_disputes`, `agency_dispute_events`. Canlıda çalıştırılmadı.

- Geri alma: `tools/sql/geri_al_148_agency_disputes.sql`. Önce
  `pg_dump --data-only -t agency_disputes -t agency_dispute_events` ile yedek alın; geri alma kayıtları siler.
- Sıra: 148 → 147 → 146 → 145 → 139 → 138.

### CI

**Ana dal.** Çekme isteği #3 (https://github.com/Trlive/Tr-Live/pull/3) 13.12.2026'da birleştirildi; ana dal `fa4bf7a`.

| İş akışı (`fa4bf7a`, main) | Sonuç |
|---|---|
| Backend | [geçti](https://github.com/Trlive/Tr-Live/actions/runs/49124629065) |
| Mobile | [geçti](https://github.com/Trlive/Tr-Live/actions/runs/49124629052) |
| Panel | [geçti](https://github.com/Trlive/Tr-Live/actions/runs/49124629061) |
| Voice Engine (RNNoise) | [geçti](https://github.com/Trlive/Tr-Live/actions/runs/49124629049) |
| Build Android APK | [bilerek durdu](https://github.com/Trlive/Tr-Live/actions/runs/49124629053): "Kalıcı imza anahtarı yok". Bölüm 14, madde 1 yapılınca çalışır |

**Denetim dalı (`ea07f95`).** Backend, Mobile, Panel ve resmî imza kontrolü geçti. Voice Engine `8481007`'de iki dalda geçti
([denetim](https://github.com/Trlive/Tr-Live/actions/runs/49122803653), [r0c4op](https://github.com/Trlive/Tr-Live/actions/runs/49122805522)).
Android derleme doğrulamasında APK derlendi, karartıldı ve doğrulandı
([günlük](https://github.com/Trlive/Tr-Live/actions/runs/49124143699)); bir sonraki CI adımı (http izni) yukarıdaki nedenle
durdu. Bu adımın düzeltmesi sonraki commit'te.
