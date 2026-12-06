# RNNoise test APK'sı: kurulum ve deneme (Omix O1 ya da başka bir Android telefon)

Bu APK **yalnız deneme içindir**. Mağazaya gönderilmez ve normal uygulamanın yerine geçmez.

## 1. Bu APK'yı normal uygulamadan ayıran ne?

| | Normal TR Live | RNNoise test APK'sı |
|---|---|---|
| Ana ekrandaki ad | TR Live | **TR Live RNNoise Test** |
| Paket adı | `com.trlive.tr_live` | `com.trlive.tr_live.rnnoisetest` |
| Yapay zekâ gürültü azaltma (RNNoise) | **açık** (2.164.2'den itibaren; Android, Hafif dışı profiller) | **açık** (Dengeli ve Güçlü profilde) |
| Oda müziği konuşma sırasında kısılır mı? | 2.163.7'de evet (-6 dB) | **hayır** (yeni karar: müziği yalnız siz ayarlarsınız) |

- İki uygulama yan yana kurulur. Test APK'sı normal uygulamayı silmez, üzerine yazmaz, verisine dokunmaz.
- Test APK'sı **aynı sunucuya** bağlanır. Aynı hesapla giriş yapılır ve gerçek odalar görünür. Coin harcayan
  işlemleri (hediye vb.) denemeyin; bunlar gerçek bakiyeden düşer.
- Mimari: 64 ve 32 bit ARM (arm64-v8a + armeabi-v7a). En düşük Android sürümü 7.0.

## 2. APK'yı indirme

**Şu anki test APK'sı (5 Aralık 2026 derlemesi):**

| | |
|---|---|
| Doğrudan indirme (ZIP) | https://github.com/Trlive/Tr-Live/actions/runs/47561535660/artifacts/15951130650 |
| Derleme sayfası | https://github.com/Trlive/Tr-Live/actions/runs/47561535660 → sayfanın altındaki **Artifacts** |
| Son indirme günü | **19 Aralık 2026** (sonra silinir; aynı sayfada **Run workflow** ile yeniden üretilir) |
| Dosya | `TR-Live-RNNoise-Test-2.163.7-90d09e9.apk` (107.698.308 bayt) |
| APK SHA-256 | `254ad0ffde22272fb53067da01188a540ff18d1c82099565e63b1af023ee0137` |
| ZIP SHA-256 (GitHub kaydı) | `1e650dcc985fe45175df517012f6aa2e9a686d24fac5fb490f4b638c6bb353f7` |
| Paket / sürüm | `com.trlive.tr_live.rnnoisetest` · **2.163.7 (kod 144)** · en düşük Android 7.0 (API 24), hedef API 36 |
| Commit | `90d09e98b38bb35f6d895c3b1233767d9b4bb558` |

Depo herkese açık olsa da GitHub, artifact indirmek için **GitHub hesabıyla giriş** ister (ücretsiz hesap yeter).

İndirilen ZIP'in içinde şunlar vardır:
- `TR-Live-RNNoise-Test-2.163.7-90d09e9.apk`: kurulacak dosya
- `….apk.sha256`: dosyanın parmak izi
- `BILGI.txt`: sürüm, commit, boyut, SHA-256, sunucu adresi

**Parmak izini kendiniz denetlemek isterseniz** (isteğe bağlı):
- Bilgisayarda: `sha256sum TR-Live-RNNoise-Test-2.163.7-90d09e9.apk` (Windows: `certutil -hashfile <dosya> SHA256`).
  Çıkan değer yukarıdakiyle aynı olmalı.

**Doğrulama kaydı (6 Aralık 2026):** ZIP bu çalışmada GitHub'dan ayrıca indirildi. Şunlar bağımsız olarak hesaplandı:
- ZIP özeti GitHub kaydıyla aynı.
- APK SHA-256 yukarıdaki değerle ve ZIP içindeki `.sha256` dosyasıyla aynı.
- APK'nın kendi manifestinde paket `com.trlive.tr_live.rnnoisetest`, sürüm `2.163.7`, kod `144`.
- `libtrlive_voice.so` arm64-v8a, armeabi-v7a ve x86_64 için var.
- İki RNNoise modeli depodaki `MODEL_SHA256SUMS` ile birebir aynı.

## 3. Telefona kurulum

1. ZIP'i bilgisayarda açın ve `.apk` dosyasını telefona atın (USB, Google Drive, WhatsApp "belge olarak" vb.).
   İsterseniz ZIP'i doğrudan telefona indirip Dosyalar uygulamasıyla da açabilirsiniz.
2. Telefonda dosyaya dokunun. "Bilinmeyen kaynaklardan yüklemeye izin ver" sorulursa, o anki uygulama (Dosyalar,
   Chrome, Drive…) için izin verin.
3. Play Koruma uyarı verebilir ("tanınmayan uygulama"): **Yine de yükle** deyin. APK, GitHub'daki derleme
   makinesinin geçici anahtarıyla imzalıdır.
4. Ana ekranda **TR Live RNNoise Test** simgesi çıkar. Açın, mikrofon ve bildirim izinlerini verin, hesabınızla
   giriş yapın.

**Yeni bir test APK'sı geldiğinde:** imza her derlemede değiştiği için "uygulama yüklenmedi / paket çakışıyor"
derse önce eski **TR Live RNNoise Test** uygulamasını kaldırın. **Normal TR Live'ı kaldırmayın.**

**Bilinen sınırlar:**
- Telefonla SMS doğrulamalı giriş bu paket adında çalışmayabilir. Kullanıcı adı/şifre ya da Google ile girin.
- `trlive://` bağlantılarında Android hangi uygulamayla açılacağını sorabilir. Bu normaldir.

## 4. RNNoise'u açma ve kapatma

Odaya girin, ardından **oda menüsü → Efekt ve ses → Gürültü engelleme**:
- **Dengeli** ya da **Güçlü**: RNNoise açık. WebRTC gürültü bastırması devreden çıkar, yankı giderme kalır.
- **Hafif**: RNNoise kapalı (en az işleme).

Karşılaştırma için aynı testi **Hafif** ve **Dengeli** ile tekrarlayın. Daha iyi bir karşılaştırma için ikinci bir
telefonda **normal TR Live** ile aynı odada dinleyin.

## 5. Test senaryoları

İki telefon kullanın: A konuşur (test APK'sı), B dinler (normal uygulama ya da kulaklık takılı başka bir telefon).
Her senaryonun sonunu not edin: **İYİ / KABUL EDİLİR / KÖTÜ** ve bir cümle.

| # | Senaryo | Nasıl | Neye dikkat |
|---|---|---|---|
| 1 | **İlk kelime kesilmesi** | A sessiz bekler (5 sn), sonra "Merhaba, bir iki üç" der. 5 kez tekrar | B "Merhaba"nın ilk hecesini ("Mer") duyuyor mu? Kesilme sayısı kaç / 5? |
| 2 | **Konuşma başlangıcı (alçak ses)** | A fısıltıya yakın, yavaş: "sessiz bir cümle söylüyorum" | Cümlenin başı ve sonu kayboluyor mu, ses "su altında" gibi mi? |
| 3 | **Gürültü azaltma** | A yanında fan, televizyon, musluk ya da kalabalık sesi varken konuşur | B arka plan sesini ne kadar duyuyor? Konuşma metalik ya da kesik mi? Hafif ile karşılaştırın |
| 4 | **Yankı (hoparlör)** | A hoparlörden odayı dinlerken konuşur; B konuşur | B kendi sesini geri duyuyor mu? Duyuyorsa ne kadar gecikmeyle? |
| 5 | **Ses seviyesi** | A telefondan 20 cm sonra 1 m uzakta aynı cümleyi söyler | B'de ses çok kısık ya da patlıyor mu? İki mesafe arasında fark büyük mü? |
| 6 | **Oda müziği kısılmıyor** | Odada müzik çalarken biri konuşur | **Müzik düzeyi değişmemeli** (eskiden konuşunca kısılıyordu). Müzik yalnız kendi ses ayarınızla değişmeli |
| 7 | **Müzik + konuşma yankısı** | A hoparlörden müzik dinlerken konuşur | B müziğin yankısını A'nın sesiyle birlikte duyuyor mu? Müzik kesik/bozuk mu geliyor? |
| 8 | **Kulaklıklar** | 1, 4 ve 6'yı kablolu kulaklık ve Bluetooth kulaklıkla tekrarlayın | Bluetooth'ta müzik boğuk mu? Mikrofon kulaklıktan mı geliyor? |
| 9 | **Uzun kullanım** | 30 dk odada kalın | Telefon ısınıyor mu, ses bozuluyor mu, uygulama kapanıyor mu? Pil yüzde kaç düştü? |

**Müzik ses yolu denemesi (isteğe bağlı):** panelde **Özellik bayrakları → `music_media_path`** bayrağını
**açın**, oranı **0** bırakın ve yalnız kendi kullanıcı kimliğinizi **izinli kullanıcılar** listesine ekleyin.
Bu ayar başkalarını etkilemez. Sunucu bu bayrağı **yalnız listedeki kullanıcılara** açar: oran 0'dan büyük ya da 5'ten
fazla kullanıcı girilirse panel kaydetmez. Biri satırı elle %100 yapsa bile listede olmayanın ses yolu değişmez. Uygulamayı arka plana alıp öne getirin; en geç 1 dakika içinde geçerli olur. Ardından
6, 7 ve 8'i tekrar edin. Bayrak açıkken müzik stereo medya yolundan çalar. Yankı olup olmadığına (7) ve
Bluetooth'ta müziğin susup susmadığına (8) özellikle bakın. Deneme bitince bayrağı kapatın.

## 6. Sonuçları gönderme

Her senaryo için İYİ / KABUL EDİLİR / KÖTÜ notunu ve telefon modelini (Omix O1, Android sürümü) yazın. Mümkünse
ekran kaydı ya da B telefonundan kısa bir ses kaydı ekleyin. Kayıtlar yalnız bu değerlendirme için kullanılır.

## 7. Dürüst durum

Bu APK **hiçbir fiziksel telefonda denenmedi**. Derleme makinesinde yapılanlar şunlarla sınırlı: paket adının ayrı
olduğu, RNNoise kütüphanesinin ve modelinin iki ARM mimarisi için APK'da bulunduğu (SHA-256 ve JNI sembolleri) ve
emülatörde mikrofon kancasının çalıştığı. Ses kalitesi, ilk kelime kesilmesi, yankı ve ısınma ancak sizin gerçek
telefon testinizle bilinebilir.
