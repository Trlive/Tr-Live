# TR Live — 13 başlıkta gerçekçi durum analizi (YoHo, MICO, Xena ve benzerleriyle)

Tarih: 2026-12-12 · Kod tabanı: v2.175.0 (`ccr-80e047e0-denetim`) · Hazırlayan: kod denetimi + önceki teslim raporları

---

## 0. Bu analiz neye dayanıyor, neye dayanamaz

**TR Live tarafı kanıtlıdır.** Her satır depodaki koda, `docs/` altındaki teslim raporlarına ya da bu ortamda yapılan
ölçümlere dayanır. Dosya yolları verildi.

**Rakip tarafı büyük ölçüde doğrulanamaz.** Bu kısıt kasıtlıdır:
- YoHo, MICO ve Xena'nın kaynak kodu, sunucu mimarisi ve iç ölçümleri kapalıdır.
- Rakip APK'ları tersine mühendislikle açılmadı. İzinsiz yapılamaz ve yapılmamalıdır. (Yalnız TR Live'ın kendi
  yayınlanmış APK'larının imza sertifikaları okundu; bkz. §2.)
- Kullanılan kaynaklar yalnız kamuya açık olanlardır: mağaza sayfaları, şirket duyuruları ve bu uygulamaların
  kullandığı bilinen açık kaynak/SDK belgeleri.
- Aracı sitelerden derlenen maaş ve Coin rakamları `docs/MAAS_COIN_CIZELGESI.md` içinde zaten "tahmin" olarak işaretli.
- Kaynağı olmayan her rakip iddiası **DOĞRULANAMADI** diye yazıldı.

"YoHo şu kodu kullanıyor, bu yüzden TR Live geride" türünden bir cümle bu belgede yok. Bunu dürüstçe kurmanın yolu yok.

**Ölçek farkı her başlığın bağlamını değiştirir:**
- YoHo'nun sahibi Yalla Group, 2025'in son çeyreğinde 10,4 milyon ödeme yapan kullanıcı bildirdi (şirketin kendi sonuç
  duyurusu).
- TR Live'ın hiçbir bileşeni gerçek kullanıcı yükü altında ölçülmedi.
- Yani karşılaştırma "milyonlarca kullanıcıda kanıtlanmış sistem" ile "kodda doğru kurulmuş ama sahada denenmemiş
  sistem" arasındadır.

**Seviye ölçeği** (her başlıkta bir tane):
- **Kodda rakip düzeyinde:** gereken parçalar var ve test edildi; saha ölçümü yok.
- **Kısmen:** temel var, önemli parça eksik.
- **Geride:** rakiplerin bilinen yaklaşımının açıkça gerisinde.
- **Ölçülemiyor:** karar verecek veri yok; tahmin yürütülmedi.

---

## Özet tablo

| # | Başlık | TR Live'da bugün | Gerçekçi seviye | En büyük açık |
|---|---|---|---|---|
| 1 | Hibrit modül | Bayrak, modül kapısı, SDUI (8 ekran/alan + ana sayfa), web modüller | Kısmen | Sunucu modülleri hâlâ birbirine bağlı (7'li döngü) |
| 2 | Kabuk uygulama | Tek Flutter uygulaması, zorunlu güncelleme, hata izolasyonu | Geride | Her APK farklı debug anahtarıyla imzalı (doğrulandı); iOS yalnız imzasız test derlemesi; Android klasörü derlemede betikle üretiliyor |
| 3 | Kasma / donma | Efekt yük koruması, cihaz sınıfı, simulcast | Ölçülemiyor | Telefonda kare süresi hiç ölçülmedi; oda ekranı tek büyük durum sınıfı |
| 4 | Bellek | Cihaz sınıfına göre önbellek ve çözücü sınırları | Ölçülemiyor | Uzun süreli bellek ölçümü yok |
| 5 | Güvenlik | Sunucu ve finans tarafı güçlü, katmanlı | Sunucu: rakip düzeyinde · İstemci: geride | Cihaz doğrulaması, SSL pinning, kod karartma yok |
| 6 | WebView | Ayrı köken, CSP, izin listesi, sınırlı köprü | Kodda rakip düzeyinde | Telefonda bellek ve açılış süresi ölçülmedi |
| 7 | Oyun Merkezi | Ortak katalog, lobi, davet, geri sayım, sağlayıcı sözleşmesi | Kısmen | Yalnız 2 oyun (Ludo, TEK); King/Kedi kaynağı yok |
| 8 | Alfa kanal (animasyon) | VAP (şeffaf MP4), SVGA, Lottie, WebP | Kısmen | VAP füzyon (avatar/ad gömme) yok; SVGA oynatıcı eksik özellikli |
| 9 | Ses ve görüntü kalitesi | LiveKit, Opus 32/64 kbps, simulcast, 1080p katman, güzellik filtresi | Ölçülemiyor | Gerçek ağda ve telefonda kalite ölçümü yok |
| 10 | Gürültü engelleme | RNNoise 0.2 (yerel C), tek motor ilkesi, yedek WebRTC NS | Kısmen | Kalabalıkta arka konuşmayı bastırmıyor (modelin sınırı) |
| 11 | Ajans / yayıncı | Başvuru, kademe, ajans merkezi, metrikler | Kodda rakip düzeyinde | Sahada denenmedi; oranlar örnek |
| 12 | Maaş sistemi | Ağırlıklı hak ediş, avans, dönem kapatma, döngü koruması | Kodda rakip düzeyinde · Ekonomi: riskli | Varsayılan tablo çok cömert (%67–78 geri dönüş) |
| 13 | Coin satıcı (bayi) | Ana/alt bayi, otomatik ödeme, API, teşvik, Play uyumu | Kodda rakip düzeyinde | Ödeme sağlayıcıları canlıda denenmedi; hukuki yapı |

---

## 1. Hibrit modül

**TR Live'da ne var (kanıt):**
- **Özellik bayrakları:** yüzdelik yayın, izin/ret listesi, en düşük sürüm, platform kuralı, denetim kaydı ve önbellek.
  `backend/src/modules/system/feature_flags.service.js`, `mobile/lib/hybrid/feature_flags/`. Bilinmeyen bayrak mobilde
  kapalı sayılır; uygulama öne gelince bayraklar en geç 1 dakikada tazelenir.
- **Modül kapısı:** panelden `module_<ad>` bayrağı kapatılınca modül 503 döner. Kapsamda 9 yan modül var (aile, CP, koruyucu,
  giriş ödülü, sıralama, mikrofon görünümü, oda teması, etkinlikler, aktiviteler). Giriş, oda, hediye, cüzdan, ödeme ve
  bayi bilerek kapsam dışı (`docs/NOKTA_ATISI_TESLIM_RAPORU.md` §2).
- **Sunucu çizimli ekran (SDUI v2):** şema doğrulama, sürüm uyumu, önbellek ve zorunlu yerel yedek ekran. Bugün SDUI'de
  olan ekranlar/alanlar: yardım, gelen kutusu, ilişkiler, ayarlar, ajans, etkinlikler, aile, profil bölümleri ve ana
  sayfa. Ekranların işlem akışları (ödeme, üyelik) bilerek yerel kodda bırakıldı (`docs/SDUI_SCREEN_MAP.md`).
- **Web modüller:** Bayi Merkezi sunucudaki sayfadır ve uygulamada WebView ile açılır. Etkinlik sayfaları ve HTML5
  oyunlar (ayrı kökende) de web modüldür.
- **Hata izolasyonu:** `runZonedGuarded`, `FlutterError.onError` ve `ErrorWidget.builder` var; hatalar sunucuya bildiriliyor.

**Eksikler (kanıt):**
- Sunucu modülleri sıkı bağlı. En büyük döngü 21 → 10 → 7 modüle indirildi: auth, events, families, games, moderation, rooms,
  users. Ayrıca `agencies ↔ wallet` ve `dealers ↔ payments` ikilileri var (`docs/MODUL_BAGIMLILIK_HARITASI.md`).
- Mobil kodda katmanlama yarım. `room_screen` ve parçaları yaklaşık 5.500 satır.

**Rakip tarafı:**
- Etkinlik, sıralama ve kampanya sayfalarını web sayfası (H5) olarak veren yerel uygulama, sektörde yaygın bir yaklaşım.
- YoHo, MICO ve Xena'nın bunu nasıl, ne ölçüde yaptığı **DOĞRULANAMADI**.

**Gerçekçi değerlendirme: Kısmen.**
- Uygulama güncellemesi gerekmeden etkinlik, kampanya, Bayi Merkezi ve SDUI ekranları değiştirilebiliyor. Yanlış giden bir
  yan modül panelden kapatılabiliyor. Bu, hibrit yaklaşımın asıl faydasıdır ve TR Live'da çalışıyor.
- Eksik olan, modüllerin bağımsız sürümlenmesi ve sunucuda bağımsız dağıtılmasıdır. Tek kişilik/küçük ekip için bu acil
  değildir; ölçek büyüyünce gerekir.

**Ne yapılmalı:** Yeni oda içi özellikleri önce bayrak + web modül olarak yayınlamak. 7'li döngüyü yalnız yeni bir iş
gerektirdiğinde, olay katmanıyla kademeli açmak. Toptan yeniden yazım önerilmez.

---

## 2. Kabuk uygulama

**TR Live'da ne var (kanıt):**
- Tek Flutter uygulaması (yaklaşık 64.000 satır Dart).
- Sunucudan zorunlu güncelleme var: en düşük sürümün altındakiler 426 alır.
- Uygulama, Google Play sürümü ile yan yüklenen sürümü ayırt ediyor (`X-App-Channel`). Ödeme ve bayi ekranları buna göre
  açılıp kapanıyor (`docs/BAYI_PLAY_UYUM.md`).
- Dağıtım yolu: ZIP ile güncelleme → `apk_build.yml` → "son-apk".

**Eksikler (kanıt):**
- **Her APK başka bir anahtarla imzalanıyor (doğrulandı, 2026-12-12).** Yayındaki iki APK'nın imza sertifikaları
  karşılaştırıldı:

  | Release | Sertifika sahibi | Sertifika başlangıcı | Sertifika SHA-256 (ilk 16) |
  |---|---|---|---|
  | `son-apk` (7 Aralık) | `CN=Android Debug` | 2026-12-07 05:54 UTC | `fb5c6d73ae210f2f` |
  | `apk-v2.40.0-129` (11 Ekim) | `CN=Android Debug` | 2026-10-11 11:25 UTC | `3c6a28b2edd84b76` |

  - İkisi de debug sertifikası, ve sertifika derleme anında yeniden üretiliyor (başlangıç tarihi derleme saatiyle aynı).
    `apk_build.yml` debug anahtarını hiçbir yerde saklamıyor; GitHub her çalıştırmada temiz makine veriyor.
  - **Sonuç:** Android, imzası farklı bir APK'yı eskisinin üstüne kurmaz. Kullanıcı her sürümde eski uygulamayı silip yeniden
    kurmak zorunda kalabilir; telefonda saklanan oturum ve ayarlar da gider. Debug imzalı APK Google Play'e de yüklenemez.
  - Resmî yükleme anahtarı (`.github/signing/upload.jks.enc` + `KEYSTORE_PASSWORD`) henüz oluşturulmamış, bu yüzden
    `apk_imzali.yml` APK üretemedi. Anahtarı üretecek iş akışı hazır: `imza_anahtari.yml` ("İmza anahtarı oluştur").
- **iOS yalnız test düzeyinde.**
  - `ios_build.yml` elle başlatılınca GitHub'ın Mac makinesinde **imzasız** bir IPA üretiyor; son derleme 28 Kasım.
    Kurulum Sideloadly gibi bir araçla, kişisel Apple kimliğiyle yapılıyor ve 7 gün geçerli.
  - Apple Developer hesabı ve App Store yayını yok.
  - Ses motoru (RNNoise) ve 3D ses yalnız Android'de (`docs/SES_MOTORU_DENETIM_2_171_1.md` bölüm I).
- **Android klasörü depoda yok.** Derleme sırasında üretiliyor ve ayarlar (minSdk 24, izinler) betikle yamalanıyor
  (`setup_platforms.sh`, `apk_build.yml` "Android ayarlarını düzelt" adımı). Flutter sürümü değişince bu yamalar sessizce
  tutmayabilir. Mağaza yayını için kırılgan bir yapı.
- Derlemede `--obfuscate` (kod karartma) kullanılmıyor.

**Rakip tarafı:**
- Xena hem App Store'da (geliştirici: Derinfy Pte. Ltd.) hem Google Play'de (`com.xparty.androidapp`) yayında.
- Google Play geliştiricisinin adı yalnız aracı sitelerden görüldü, doğrudan mağazadan doğrulanmadı.
- Rakiplerin hangi çatıyla yazıldığı (yerel, Flutter vb.) **DOĞRULANAMADI**.

**Gerçekçi değerlendirme: Geride.** Bu başlıkta açık kod kalitesinde değil, dağıtım altyapısındadır. Xena iki mağazada da
yayında. TR Live bugün Android'de yan yüklemeyle ve her sürümde değişen debug imzasıyla dağıtılıyor; iOS'ta yalnız imzasız
test derlemesi var.

**Ne yapılmalı (sırayla):**
1. **Hemen:** "İmza anahtarı oluştur" iş akışıyla resmî yükleme anahtarını üretmek ve şifresini GitHub'a
   `KEYSTORE_PASSWORD` olarak tanımlamak. Anahtarın yedeği güvenli bir yerde saklanmalı: kaybolursa aynı uygulama bir daha
   güncellenemez. Bu yapılınca dağıtılan APK'yı da resmî anahtarla imzalamak gerekir. O ilk geçişte kullanıcıların bir
   kez silip yeniden kurması kaçınılmaz; sonraki bütün güncellemeler üstüne kurulur.
2. Android klasörünü bir kez üretip depoya almak; yamaları kalıcı hale getirmek.
3. Play Store yayını (`docs/GOOGLE_PLAY_YAYIN.md`).
4. iOS: Apple Developer hesabı, imzalı derleme ve App Store yayını. Ses motorunun iOS'a taşınması ayrı bir iş.

---

## 3. Kasma / donma

**TR Live'da ne var (kanıt):**
- **Efekt yük koruması** (`mobile/lib/services/fx_load.dart`):
  - Telefonun toplam belleğine göre üç sınıf: ≤3 GB, ≤6 GB, üstü.
  - Aynı anda oynayan şeffaf MP4 sayısı 2/3/4 ile sınırlı; hediye sesleri de sınırlı.
  - Sistem "bellek azaldı" derse süslemeler bir süre durur.
- **Güç tasarrufu kipi:** güzellik filtresinin en ağır kısmı (pürüzsüzleştirme) kapanır.
- **Görüntü:** simulcast + dynacast. Zayıf izleyiciye düşük katman gider.
- **Sunucu:** v2.173'te yerel ölçümle iki darboğaz düzeltildi (oda listesi p95 33,5 ms, orta yük, yapay veri;
  `docs/VERITABANI_PERFORMANS_2_173.md`).

**Riskler (kanıt):**
- Oda ekranı tek büyük durum sınıfı (yaklaşık 5.500 satır, ana dosyada 16 `setState`). Hediye yağmurunda gereksiz yeniden
  çizim riski var. Uygulama genelinde `RepaintBoundary` 35 yerde kullanılıyor, ama gerçek etkisi ölçülmedi.
- **Telefonda hiç kare süresi ölçülmedi.** 20 kişilik odada, hediye yağmurunda, orta sınıf telefonda ne kadar kare düştüğü
  bilinmiyor.

**Rakip tarafı:** Kare hızı, takılma oranı ve ANR oranları yayımlanmıyor. **DOĞRULANAMADI.**

**Gerçekçi değerlendirme: Ölçülemiyor.** Koruma mekanizmaları doğru yerde. "Kasmıyor" ya da "rakipler kadar akıcı" demek
için veri yok.

**Ne yapılmalı:**
- Omix O1'de profil derlemesiyle 20 kişilik odada hediye yağmuru testi. Hedef: takılan kare oranı ve en kötü kare süresi.
- Google Play Console'a geçildiğinde Android Vitals (ANR ve çökme oranı) gerçek sahadan ölçüm verir.
- Oda ekranında en sık değişen parçaların (koltuklar, sohbet, efekt katmanı) ayrı dinleyicilere bölünmesi, ancak ölçüm
  sorun gösterirse.

---

## 4. Bellek

**TR Live'da ne var (kanıt):**
- Görsel önbelleği cihaz sınıfına göre 48 / 100 / 160 MB (`fx_load.dart`).
- Şeffaf MP4 için donanım çözücü sayısı sınırlı. Aşılırsa bazı telefonlar çöker; bu yüzden fazlası oynatılmaz.
- SVGA için dış paket yok; uygulamanın kendi hafif oynatıcısı var (`svga_lite.dart`).
- Oyunlar tek WebView'de açılır, çıkışta kapanır (`docs/OYUN_PLATFORMU_2_174.md`).
- Ses motoru (C) sabit boyutlu arabellek kullanır; 3D ses en çok 24 kaynakla sınırlı.

**Eksik:** Uzun süreli (30–60 dk) bellek ölçümü, sızıntı testi ve WebView'in oda açıkken bellek maliyeti telefonda
ölçülmedi.

**Rakip tarafı:** **DOĞRULANAMADI.**

**Gerçekçi değerlendirme: Ölçülemiyor.** Önlemler var. Davranış telefonda doğrulanmadı.

**Ne yapılmalı:** Omix O1'de 30 dakikalık oda + oyun + hediye oturumu ve Android'in kendi bellek göstergesiyle (Ayarlar →
Geliştirici seçenekleri → Bellek) başlangıç ve son değerlerinin karşılaştırılması.

---

## 5. Güvenlik

**Güçlü yanlar (kanıt; `docs/GUVENLIK.md`, `docs/TR_LIVE_FINANS_SERVISI_MIMARI_TASARIM.md`, v2.168–v2.174 raporları):**
- **Kimlik:**
  - bcrypt; dönen yenileme anahtarı ve çalıntı anahtar tespiti.
  - `token_version` ile toplu oturum kapatma; cihaz oturumları.
  - Owner işlemlerinde zorunlu iki adımlı doğrulama (TOTP).
- **Ağ:**
  - Uygulama içi güvenlik duvarı (IP yasağı, kötü davranış puanı) ve uç bazlı hız sınırları.
  - Gövde boyutu/derinliği sınırı; prototip kirletme koruması.
- **Para:**
  - Tek veritabanı işlemi, satır kilidi, eksi bakiyeye karşı kısıt ve tek kullanımlık istek anahtarı.
  - Mali defterler yalnız eklenebilir; bu, PostgreSQL rol ayrımıyla zorlanıyor (`trlive_app` / `trlive_finance`).
  - `finance_guard` ve denetim kaydı.
- **Yedek:** şifreli yedek ve geri yükleme provası.
- **Oyun platformu:**
  - Paketlerden gelen sunucu kodu hiç çalışmaz.
  - Ayrı köken, CSP, ZIP saldırılarına (zip bomb, symlink, yol gezintisi) karşı koruma.
  - Sağlayıcı sonuçları imzalı.
- **Mobil:** oturum anahtarları şifreli saklama alanında (`flutter_secure_storage`, `mobile/lib/services/token_store.dart`).

**Eksikler (kanıt):**
- SSL pinning yok (`docs/GUVENLIK.md` "bilinçli açık kalanlar").
- Cihaz bütünlüğü doğrulaması (Play Integrity / App Attest) yok. Root ve emülatör engellenmiyor, yalnız işaretleniyor.
- Kod karartma (`--obfuscate`) kullanılmıyor.
- Bağımsız sızma testi yapılmadı.
- Hız sınırları bellek içi; birden fazla sunucu örneğinde ortak sayaç (Redis) gerekir. Bugün tek süreç olduğu için sorun yok.
- `docs/GUVENLIK.md` kısmen eski: iki adımlı doğrulama ve şifreli saklama artık var, belge "yok" diyor.

**Rakip tarafı:** Güvenlik mimarileri yayımlanmıyor. **DOĞRULANAMADI.**

**Gerçekçi değerlendirme:**
- **Sunucu ve finans: kodda rakip düzeyinde.** Veritabanı rolüyle zorlanan yalnız eklenebilir defter, küçük bir ekibin
  ürününde sık görülmeyen bir önlemdir.
- **İstemci sertleştirmesi: geride.** Coin/hediye ekonomisi olan uygulamalarda sahte istemci ve otomasyon başlıca saldırı
  yoludur; cihaz doğrulaması bunun ana savunmasıdır.

**Ne yapılmalı:**
1. Play yayınıyla birlikte Play Integrity: kayıt, giriş ve ödeme isteklerinde zorunlu.
2. `--obfuscate --split-debug-info`.
3. Kendi alan adına geçince SSL pinning.
4. Lansmandan önce bağımsız bir sızma testi.

---

## 6. WebView

**TR Live'da ne var (kanıt; `docs/OYUN_PLATFORMU_2_174.md`):**
- **Ayrı oyun kökeni:** oyunlar ana API ile aynı kökende çalışmaz.
- **Gezinme izin listesi:** yalnız `https`, onaylı kökenler. Harici bağlantılar dış tarayıcıda açılır; indirme kapalı.
- **İzinler:** dosya erişimi kapalı; kamera, mikrofon ve konum oyuna verilmez.
- **CSP:** sunucudan gelir.
- **Köprü:** sürümlü ve izin listeli. Mesaj boyutu, istek kimliği, tekrar ve hız sınırı var. Ana oturum anahtarı oyuna
  verilmez; kısa ömürlü, tek kullanımlık oyun bileti kullanılır.
- **Ses:** oyun WebView'i oda sesine ve mikrofona dokunmaz (LiveKit korunur).

**Eksik:** WebView'in telefonda açılış süresi, bellek maliyeti ve oda açıkken kararlılığı ölçülmedi. Köprü, köken
sınırlaması yapan `WebMessageListener` yerine eklentinin kanalını kullanıyor; köken denetimi uygulama tarafında yapılıyor.

**Rakip tarafı:** HTML5 mini oyunların sosyal uygulamalarda WebView ile sunulması yaygın bir yaklaşım. Rakiplerin kendi
WebView güvenlik ayarları **DOĞRULANAMADI**.

**Gerçekçi değerlendirme: Kodda rakip düzeyinde.** Güvenlik tasarımı Google'ın WebView önerileriyle uyumlu. Performans
telefonda doğrulanmadı.

---

## 7. Oyun Merkezi

**TR Live'da ne var (kanıt; `docs/GAME_CENTER_GLOBAL_2_175.md`):**
- **Ortak katalog ve oturum:** ortak katalog, bağdaştırıcılar (oda masası, bağımsız HTML5, harici sağlayıcı) ve ortak
  oturum motoru.
- **Lobi akışı:** hazır durumu, geri sayım, oda içinden davet (kabul/ret, 5 dk geçerli), masa sahibinin oyuncu çıkarması.
- **Yönetim:** bakım modu.
- **Güncelleme:** yalnız değişince gönderilen oturum durumu (sürüm numarası).
- **Panel:**
  - Canlı masa sayıları ve oturum ayrıntısı (oyuncular, davetler, olay zaman çizelgesi).
  - Olay süzgeçleri, sürüm/geri alma ve sağlayıcı sağlığı.
- **Gelecekteki lisanslı sağlayıcılar için sözleşme:** sürüm, hata kodları, sağlık yoklaması ve katalog doğrulaması. Sahte
  sağlayıcı kaydı yok.
- **Kural:** Coin hareketleri mevcut oyun ekonomisi servisinden geçer; sonuçlar sunucuda belirlenir.

**Eksikler:**
- **Oyun sayısı:** yayında yalnız Ludo ve TEK var.
- **King ve Kedi bekliyor:** kaynakları depoda yok, KAYNAK EKSİKLİĞİ NEDENİYLE BEKLİYOR. Ortak tur motoru hazır.
- **Doğrulama:** gerçek cihazda hiçbiri denenmedi.
- **Sıralama ekranı:** ortak altyapı var, ama oyun başına ayrı bir ekran yok.

**Rakip tarafı:**
- Rakiplerde oyun merkezleri genellikle onlarca hafif HTML5 oyun içerir. Bunların bir kısmı lisanslı oyun sağlayıcılarından
  gelir ve oda içinde açılır.
- Hangi sağlayıcıyla, hangi koşulla çalıştıkları **DOĞRULANAMADI**.
- Ayrıntılı karşılaştırma: `docs/GAME_CENTER_FAZ1.md`.

**Gerçekçi değerlendirme: Kısmen.**
- Altyapı (lobi, davet, sunucu otoritesi, yönetim) oyun ekleyecek olgunlukta. Bu iş kodda tamamlandı ve test edildi.
- Kullanıcının gördüğü fark ise oyun **sayısı** ve **çeşitliliği**dir. Bu bir kod sorunu değil, içerik ve lisans kararıdır.

**Ne yapılmalı:**
1. King/Kedi'nin özgün paketlerini panelden dışa aktarıp depoya almak.
2. Lisanslı bir sağlayıcıyla anlaşma yapılırsa hazır sözleşmeye bağlamak.
3. Kumar/şans içerikli oyunlarda mağaza kurallarını ayrıca değerlendirmek.

---

## 8. Alfa kanal (şeffaf animasyon)

**TR Live'da ne var (kanıt):**
- **Desteklenen biçimler:**
  - Şeffaf MP4 (VAP): Tencent VAP 2.0.28'in yerel kopyası (`mobile/yerel/flutter_vap_kit`, kendi sesi kapatıldı).
  - SVGA 2.x (kendi oynatıcısı), Lottie, WebP, GIF ve PNG.
  - Hepsi `mobile/lib/widgets/anim_asset.dart` üzerinden açılır.
- **Hata yedeği:** animasyon açılamazsa hediyenin durağan simgesi gösterilir. Kullanıcı Coin harcayıp boş ekran görmez.
- **Sunucu tarafı** (`backend/src/modules/media/media_optimize.service.js`):
  - Alfa-güvenli küçültme ve alfa taşıyan biçimlerde kalite düşürmeme.
  - VAP için `vapc` bilgisinin korunması.

**Eksikler (kanıt):**
- **VAP füzyon yok.** Tencent VAP, animasyonun içine gönderenin fotoğrafını ve adını gömmeyi destekler. TR Live'ın
  eklentisi bu kaynak isteme arayüzünü açmıyor. Üst düzey hediyelerde "kişiye özel" görünüm bu yüzden yok.
- **SVGA oynatıcı eksik:** vektör şekiller, kırpma yolu, matte maskeleri ve gömülü ses desteklenmiyor (`svga_lite.dart`
  başlığı). Başka araçlarla hazırlanmış bazı SVGA dosyaları eksik görünebilir.
- **PAG desteği yok.** Tencent'in canlı yayın hediye belgesinde VAP, SVGA, Lottie ve WebP'nin yanında PAG da listeleniyor.

**Rakip tarafı:**
- **Doğrulanabilen:** VAP ve SVGA, Tencent'in canlı yayın hediye bileşeninin desteklediği biçimler arasında (Tencent
  Cloud belgesi). Biçimlerin sektördeki konumu bu kadarıyla doğrulandı.
- YoHo, MICO ve Xena'nın tam olarak hangi biçimleri kullandığı **DOĞRULANAMADI**.

**Gerçekçi değerlendirme: Kısmen.** Biçim kapsamı ve cihaz koruması iyi. Füzyon ve tam SVGA eksikliği görünür bir kalite
farkıdır.

**Ne yapılmalı:**
1. Eklentiye VAP füzyon kaynak arayüzünü (avatar ve ad) eklemek. İki platformda da Tencent kütüphanesinde var.
2. SVGA'da en çok kullanılan eksik özellik olan matte/maske desteği, ya da olgun bir SVGA kütüphanesine geçiş.

---

## 9. Ses ve görüntü kalitesi

**TR Live'da ne var (kanıt; `docs/MEDYA_RTC_RAPORU.md`, `room_livekit.dart`):**
- **Altyapı:** LiveKit (kendi sunucusu).
- **Ses:** Opus 64 kbps (tasarrufta 32 kbps), DTX açık. Üç ses profili: Hafif / Dengeli / Güçlü.
- **Görüntü:**
  - Kamera 540p; canlı yayında güçlü telefonda 720p; isteğe bağlı 1080p (3 Mbps, 30 fps, varsayılan kapalı); tasarrufta
    360p.
  - Simulcast + dynacast. Güzellik filtresi (yerel, telefonda işlenir).
- **Gözlem:** `getStats` modülü (paket kaybı, titreşim, bit hızı).
- **Müzik:** oda müziği ayrı yoldan (`just_audio`) çalar. Konuşma onu otomatik kısmaz (kullanıcının kararı).

**Eksik:** Gerçek mobil ağda (4G, zayıf Wi-Fi) ses gecikmesi, kesinti, görüntü kalitesi, 1080p'de kare düşmesi ve
ısınma ölçülmedi.

**Rakip tarafı:**
- Rakiplerin hangi RTC sağlayıcısını kullandığı ve kalite ölçümleri **DOĞRULANAMADI**.
- Sektördeki büyük RTC sağlayıcıları (Agora, ZEGO, Tencent TRTC) kendi kalite ve gecikme değerlerini yayımlıyor. Ancak bunlar
  satıcı beyanıdır, bağımsız ölçüm değildir.

**Gerçekçi değerlendirme: Ölçülemiyor.**
- LiveKit (WebRTC) teknik olarak bu sınıf uygulamalar için yeterli bir temel.
- Kalite farkını çoğunlukla altyapı belirler: sunucunun kullanıcıya uzaklığı, TURN ve bant genişliği. Bunlar canlıda
  ölçülmeli.

**Ne yapılmalı:** Panelde zaten toplanan `getStats` verisinden ilk 1–2 haftalık saha raporu (paket kaybı, RTT dağılımı)
ve Omix O1'de 4G'de 20 kişilik oda denemesi.

---

## 10. Gürültü engelleme

**TR Live'da ne var (kanıt; `docs/SES_MOTORU_TESLIM_2_172.md`, `docs/SES_MOTORU_DENETIM_2_171_1.md`):**
- **Motor:** RNNoise 0.2, yerel C. 48 kHz tam bant; WebRTC'nin yakalama kancasına bağlı, AEC3'ten sonra çalışır.
- **Tek motor ilkesi:** AÇIK iken WebRTC NS ve yerleşik NS kapanır. Yapay zekâ çalışamazsa WebRTC NS yedek olarak devreye
  girer ve kullanıcıya gerçek durum gösterilir.
- **Geçişler:** kuru ve işlenmiş ses zaman hizalı; AÇIK/KAPALI geçişinde atlama ve tık yok (C testleriyle).
- **Ölçümler** (masaüstü, aynı kayıt):
  - Fan/klimada anlaşılırlık (eSTOI) 0,611 → 0,715; aralardaki gürültü −49 dB.
  - Gecikme 20 ms; masaüstünde 10 ms ses başına 0,23–0,33 ms işlem.

**Eksikler (kanıt):**
- **Kalabalıkta arka konuşma bastırılmıyor.** Bu modelin sınırı: arkadaki insan sesi de "konuşma" sayılıyor.
- Gürültülü 3 senaryoda konuşma düzeyi −2,2 … −4,4 dB düşüyor.
- Telefonda (ARM64) süre, pil ve ısı ölçülmedi.
- iOS'ta ses motoru yok.

**Rakip tarafı:**
- **Doğrulanabilen:** Agora ve ZEGO, kendi RTC SDK'larında yapay zekâ gürültü engelleme sunuyor. Agora'nın belgesi
  "dengeli", "agresif" ve "düşük gecikmeli agresif" kipleri ile Flutter dahil platform desteğini listeliyor. ZEGO'nun
  düşük gecikme kipi yaklaşık 10 ms (belgeye göre).
- Krisp'in hedef konuşmacıyı ayıran modeli (BVC), LiveKit'te yalnız LiveKit Cloud'da hazır.
- Bunların hepsi **satıcı beyanı**; bağımsız ölçüm yok.
- YoHo, MICO ve Xena'nın hangi motoru kullandığı **DOĞRULANAMADI**.

**Gerçekçi değerlendirme: Kısmen.**
- Sabit gürültüde (fan, klima, trafik, klavye) RNNoise iyi çalışıyor ve anlaşılırlığı artırıyor.
- Kullanıcının asıl şikâyeti olan **kalabalıkta arka konuşma, açık kaynak modellerle çözülemiyor**. DeepFilterNet3 aynı
  ölçümde daha kötü çıktı.
- Bu sorunu çözen ürünler ticari ve ya RTC sağlayıcısını değiştirmeyi ya da kurumsal lisansı gerektiriyor.

**Ne yapılmalı:**
1. Önce Omix O1'de cihaz testi (`docs/SES_MOTORU_TESLIM_2_172.md` §11). Telefonda sorun yoksa mevcut motor kalır.
2. Kalabalık sorunu ticari önceliğe dönüşürse Krisp'ten (kendi sunucunda çalışan SDK) fiyat teklifi istemek, sonra aynı
   ölçüm düzeneğiyle karşılaştırmak.

---

## 11. Ajans / yayıncı

**TR Live'da ne var (kanıt; `backend/src/modules/agencies/`, `docs/EKONOMI.md`, `docs/YETKI_MATRISI.md`):**
- **Ajans yaşam döngüsü:**
  - Ajans başvurusu (`agency_applications`); kod ile yayıncı bağlama ve ajans merkezi (uygulamada SDUI + web).
  - Ajans metrikleri: ekip elması, aktif yayıncı, saat.
  - Ajans ödülleri.
- **Sayılan kazanç:**
  - Yalnız onaylı yayıncıya ve aktif ajansa gelen hediyeler sayılır.
  - Kendine hediye en çok %20 sayılır. Para döngüsüne karşı kur koruması var (`salary_loop_guard.service.js`).
- **Sözleşme:** uygulama içi sözleşme onayı (ajans, bayi, yayıncı).
- **Yetki:** owner/admin/yardımcı admin ayrımı ve panelde ayrı ajans yönetimi.

**Eksikler:**
- Sahada denenmedi.
- Panelde ajanslar arası yayıncı transferi ve anlaşmazlık akışı gibi operasyonel süreçler sınırlı.
- Oranlar örnek değerler.

**Rakip tarafı:**
- Ajans–yayıncı modeli rakiplerin hepsinde var.
- Ajans payları ve şartları yalnız aracı sitelerden biliniyor: MICO ajans payı için %50–85 iddiası, Xena için ≈ %15. Hepsi
  tahmin (`docs/MAAS_COIN_CIZELGESI.md` §1). **DOĞRULANAMADI.**

**Gerçekçi değerlendirme: Kodda rakip düzeyinde.** Model ve kötüye kullanım korumaları (kendine hediye, döngü) var.
Gerçek fark ajans ağıdır, yani kaç ajansın ve yayıncının sisteme geldiği. Bu bir iş geliştirme konusu, kod değil.

---

## 12. Maaş sistemi

**TR Live'da ne var (kanıt; `backend/src/modules/payroll/`, migration 047, 110, 111, 113, 116):**
- **Dönem:** haftalık ya da aylık, Türkiye saati.
- **Hak ediş:**
  - Elmas kotasına göre kademe (24 seviye); gün ve yayın saati şartı.
  - Ağırlıklı hesap: koşullar eksikse maaşın bir kısmı hak edilir (sahibin tasarımı).
- **Ödeme:**
  - Ay içi avans: kota dolunca maaşın bir kısmı hemen Fasulye olarak yatar; ay sonunda kalanı ödenir.
  - Ay başında Fasulye (dolar cüzdanı) hesabına otomatik aktarım. Talep oluşturmaya gerek yok.
- **Kayıt:** dönem kapatma değişmez kayıt üretir (`host_statements`, `agency_statements`).
- **Döviz:** Fasulye → Coin kuru, para döngüsü denetiminden geçmeden değiştirilemez.

**Ekonomi riski (kanıt; `docs/MAAS_COIN_CIZELGESI.md` §2):**
- Migration 047'deki varsayılan tablo, bayi fiyatıyla hesaplandığında kullanıcının ödediği paranın **%67–78'ini**
  yayıncı ve ajansa geri veriyor. Google Play satışında mağaza payı düşünce bu oran %80'in üstüne çıkıyor.
- Sektörün yaygın olarak dile getirilen aralığı %40–60. Bu bir tahmin, resmî kaynak yok.
- Önerilen düzeltilmiş tablo belgede hazır. Panelde uygulanıp uygulanmadığı canlıda **doğrulanmadı**.

**Rakip tarafı:**
- MICO: sabit maaş yerine komisyon, ayda 35+ saat şartı, sonraki ayın ortasında ödeme.
- Xena: haftalık/aylık ödeme.
- Bunlar aracı sitelere dayanan tahminlerdir. **DOĞRULANAMADI.**

**Gerçekçi değerlendirme: Kodda rakip düzeyinde, ekonomi ayarı riskli.** Hesaplama, değişmez dönem kaydı, avans ve döngü
koruması olgun. Risk kodda değil, varsayılan rakamlarda: lansmanda bilinçli tutulabilir, kalıcı olursa platform zarar eder.

**Ne yapılmalı:** Lansmandan önce `docs/MAAS_COIN_CIZELGESI.md` §3–5'teki tabloyu panelde uygulamak ya da bilinçli bir
"lansman dönemi" süresi belirlemek.

---

## 13. Coin satıcı (bayi) sistemi

**TR Live'da ne var (kanıt; `backend/src/modules/dealers/`, `docs/BAYI_PLAY_UYUM.md`, migration 060, 080, 109, 123, 127):**
- **Hiyerarşi:** ana bayi → alt bayi; iki kat, muhasebe izlenebilirliği için daha fazlası yok.
- **Satış ve stok:**
  - Bayi kullanıcıya ID ile Coin satar; her satış denetim kaydına yazılır.
  - Stok alımı otomatik: PayTR (kart), USDT TRC20 ve havale. Doğrulanmış ödeme gelince stok kendiliğinden yüklenir.
- **Bayi API'si:** anahtar yalnız SHA-256 özeti olarak saklanır; IP izin listesi var.
- **Teşvik ve rapor:** paket bonusu, aylık hacim kademesi, kampanya; gelir-gider ve kâr raporu.
- **Play uyumu:**
  - Play sürümünde stok alımı gizli; sunucu da reddeder (403).
  - Ülkeye göre açma kuralı tek yerde (`billing_choice.rules.js`). Bayi Merkezi sunucudaki sayfadır.

**Eksikler:**
- PayTR, USDT izleyici ve havale akışları canlı ödemeyle denenmedi.
- Bayi sözleşmesinin hukuki yapısı (vergi, fatura) uygulama dışında çözülmeli (`docs/BAYI_PLAY_UYUM.md` §5).

**Rakip tarafı:**
- Coin satıcı (reseller) ağları bu sektörde yaygın. Aracı satış siteleri YoHo ve MICO için Coin satıyor.
- YoHo, MICO ve Xena'nın resmî bayi programı koşulları kamuya açık değil. **DOĞRULANAMADI.**

**Gerçekçi değerlendirme: Kodda rakip düzeyinde.**
- Otomatik stok, API, iki katlı hiyerarşi ve Play uyumu küçük bir ürün için kapsamlı.
- Asıl risk Google Play politikasıdır: uygulamanın içinden dış ödemeye yönlendirme hesap kapatma sebebidir. Kod buna göre
  kuruldu, ama yayın sonrası mağaza incelemesinde doğrulanmalı.

---

## Genel tablo: nerede güçlü, nerede zayıf

**Güçlü (kodda olgun, test edilmiş):**
- Finans güvenliği.
- Maaş/ajans/bayi iş kuralları.
- Oyun platformu güvenliği ve lobi altyapısı.
- Hibrit yayın araçları (bayrak, SDUI, web modül).

Bu alanlar, küçük ekip ürünlerinin çoğunda zayıf kalan alanlardır.

**Zayıf (rakiplerden açıkça geride):**
- Dağıtım: her APK farklı debug anahtarıyla imzalı (doğrulandı), iOS yalnız imzasız test derlemesi, mağaza yayını yok.
- İstemci sertleştirmesi: cihaz doğrulaması yok, kod karartma yok, SSL pinning yok.
- İçerik çeşitliliği: oyun sayısı, VAP füzyon.

**Bilinmiyor (ölçülmeden karar verilemez):**
- Kasma/donma, bellek, ses/görüntü kalitesi.
- Gürültü engellemenin telefondaki davranışı.

Hepsinin ortak eksiği **gerçek cihaz ve gerçek ağ ölçümü**dür.

## Öncelik sırası (en çok fark yaratacak 6 iş)

1. **Resmî imza anahtarı + Android klasörünü depoya almak + Play yayını.** Diğer her şey buna bağlı.
2. **Omix O1'de tek seferlik saha ölçümü.** 20 kişilik oda, hediye yağmuru, 30 dk; kare süresi, bellek, ısı ve gürültü
   engelleme. Raporlardaki cihaz test listeleri hazır.
3. **Maaş tablosunun lansman kararı.** %67–78 geri dönüş ya bilinçli ve süreli olmalı ya da düzeltilmeli.
4. **Play Integrity + kod karartma.**
5. **VAP füzyon** (hediyelerde kişiye özel görünüm).
6. **King/Kedi paketlerinin depoya alınması** ve lisanslı oyun sağlayıcısı kararı.

## Bu analizde yapılmayanlar

- Rakip uygulamalar indirilmedi, açılmadı, tersine mühendislik yapılmadı.
- Canlı sunucuya ve veritabanına bağlanılmadı. Panel değerleri (maaş tablosu, kurlar) canlıda görülmedi.
- Hiçbir özellik gerçek telefonda denenmedi.

## Kaynaklar (rakip tarafı)

- Yalla Group 2025 4. çeyrek sonuç duyurusu (ödeme yapan kullanıcı sayısı):
  https://www.barchart.com/story/news/650416/yalla-group-limited-announces-unaudited-fourth-quarter-and-full-year-2025-financial-results
- Xena App Store sayfası: https://apps.apple.com/app/id6478953714
- Xena Google Play paket bilgisi (aracı site): https://appgoblin.info/apps/com.xparty.androidapp/keywords
- Tencent Cloud canlı yayın hediye biçimleri (VAP, SVGA, PAG, Lottie, WebP): https://www.tencentcloud.com/document/product/1143/70595
- Agora AI Noise Suppression belgesi: https://docs.agora.io/en/video-calling/advanced-features/ai-noise-suppression
- Maaş/Coin rakamları (aracı siteler, doğrulanmamış): `docs/MAAS_COIN_CIZELGESI.md` "Kaynaklar".
- Oyun merkezi rakip incelemesi: `docs/GAME_CENTER_FAZ1.md`.
