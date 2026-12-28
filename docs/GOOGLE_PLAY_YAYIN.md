# Google Play'e yayın — hazırlık listesi

Sıra önemli: **1. adım en uzun süren iştir (haftalar), hemen başlayın.** Diğerleri birkaç günde biter.

## 1. Şirket ve geliştirici hesabı

- Şirket kurulunca Google Play Console'da **"Kuruluş" (Organization)** hesabı açılır (tek seferlik 25 $).
- Kuruluş hesabı **D-U-N-S numarası** ister (Dun & Bradstreet; ücretsiz). Alınması günler-haftalar sürebilir:
  şirket kurulur kurulmaz başvurun. Şirket adı ve adresi ticaret siciliyle **birebir** aynı yazılmalı.
- Ayrıca gerekenler: şirket web sitesi (tanıtım sitesi yeter), iletişim e-postası ve telefonu, doğrulanmış kimlik.
- İyi haber: Yeni **kişisel** hesaplardaki "12 testçi × 14 gün kapalı test" zorunluluğu kuruluş hesaplarında **yok**.

## 2. İmza anahtarı (bir kez)

1. GitHub → Settings → Secrets and variables → Actions → **New repository secret**
   Ad: `KEYSTORE_PASSWORD` · Değer: en az 12 karakterli güçlü şifre. **Şifreyi ayrıca güvenli bir yere yazın**
   (GitHub sonradan göstermez; kaybolursa Play'den "yükleme anahtarını sıfırla" istenir).
2. `.github/workflows` klasöründeki `imza_anahtari.yml` ve `apk_build.yml` dosyalarını GitHub'a **elle** yükleyin
   (zip ile güncelleme `.github` klasörünü taşımaz).
3. Actions → **"İmza anahtarı oluştur"** → Run workflow. Şifreli anahtar depoya eklenir.
4. Bundan sonra her derlemede test APK'sına ek olarak **Releases → "Google Play paketi" → `TR-Live-play.aab`**
   üretilir. Play Console'a yüklenecek dosya budur (Coin satışı Google Play ödemesiyle; harici ödeme bağlantısı yok).

## 3. Uygulamayı oluşturma

- Paket adı: **`com.trlive.tr_live`** — Play'de sonradan **değiştirilemez**. Değiştirmek isterseniz ilk yüklemeden
  önce söyleyin.
- **Play Uygulama İmzalama** açık kalsın (varsayılan). Açıldıktan sonra Play Console → Test ve yayınla → Uygulama
  bütünlüğü sayfasındaki **uygulama imzalama sertifikası** SHA-1 ve SHA-256'yı Firebase'e ekleyin (telefonla giriş
  için gerekli).
- İlk sürüm: **İç test** kanalına yükleyin, kendi telefonunuzda Coin satın almayı deneyin. Sonra üretim.

## 3b. Değiştirilmiş kopya koruması (bir kez, 2 dakika)

Biri uygulamayı Play'den alıp içini değiştirirse onu kendi anahtarıyla yeniden imzalamak zorundadır; koruma bunu yakalar
ve kopyanın oturumunu kapatır (hesaba dokunmaz). 2.194.0 ve sonrası için:

1. Play Console → uygulama → **Google Play ile korunanlar** → **Play Integrity API** yanındaki **Başlayın** →
   **Cloud projesini bağla** → bildirimlerde kullanılan **Firebase projesiyle aynı** projeyi seçin.
   Asıl güçlü koruma budur; gerçek Play imzası da ilk Play kullanıcısında kendiliğinden öğrenilir.
2. Bağlamadan önce de bir koruma isterseniz: 2.194.0 Play'de yayınlanınca uygulamayı **Google Play'den** kurup **işletme
   sahibi hesabıyla** bir kez açın (imza telefondan öğrenilir; hazır "imza taklit" araçlarını durdurmaz).
3. Web yönetim paneli → Kullanıcı ve oda → Güvenlik → **Değiştirilmiş uygulama koruması**: "Google denetimi: Çalışıyor" ve
   "Gerçek Play imzası: Biliniyor" yazmalı. Yazana kadar kimse engellenmez.
4. Eski sürümden yapılmış kopyalar bu denetimi bilmez. Yeni sürüm Play'de yayınlandıktan sonra panelde **en düşük sürüm**
   2.194.0 yapılınca onlar da "güncelleme gerekli" ekranında kalır.

- Google'ın günlük sınırı 10.000 denetimdir; uygulama haftada bir sorar. Sınır dolarsa uygulama çalışmaya devam eder.
- Play Console'daki **dahili uygulama paylaşımı** bağlantısı farklı imza kullanır. Onu kullanacaksanız o sürümü önce işletme
  sahibi hesabıyla açın. İç test, kapalı test ve üretim kanallarında gerek yoktur.
- İmza anahtarı (2. adım) yenilenirse yeni parmak izi `backend/src/modules/system/app_check.rules.js` içindeki
  `DIRECT_SIGNERS` listesine eklenir; eklenmezse APK derlemesi durur.

## 4. Uygulama içi Coin satışı

1. Play Console → Para kazanma → **Uygulama içi ürünler** → her paket için **tüketilebilir** ürün:
   kimlik örn. `coins_7000`, `coins_35000`, `coins_70500` (sonradan değişmez) ve fiyat.
2. Web yönetim paneli → Para → Mali Kayıtlar → **Coin paketleri**: her pakete aynı **Play ürün kimliğini** yazın
   (isteğe bağlı "ek Coin"). Kimliği olmayan paket uygulamada görünmez.
3. **Servis hesabı** (sunucunun satın almayı Google'a sorması için):
   - Google Cloud Console → IAM → Hizmet hesapları → yeni hesap → **Anahtarlar → JSON anahtar oluştur** (dosya iner).
   - Play Console → Kullanıcılar ve izinler → hizmet hesabının e-postasını davet edin; izinler: **"Finansal verileri
     görüntüleme"** ve **"Siparişleri ve abonelikleri yönetme"**.
   - Sunucu paneli (`/panel`) → Ayarlar → **Google Play ile Coin satışı**: JSON dosyasını seçin
     → Kaydet ve uygula. (İzinlerin Google tarafında etkinleşmesi birkaç saat sürebilir.)
4. İade: kullanıcı Google'dan iade alırsa sunucu saatte bir iadeleri okur ve o satın almanın Coin'ini bakiyeden geri
   alır (Mali kayıtlarda "Google Play iadesi").
5. Google komisyonu %15 (yıllık ilk 1 milyon $) / %30'dur. Fiyatları buna göre belirleyin.

## 5. Mağaza sayfası ve politika formları

| Alan | Ne yazılır |
|---|---|
| Gizlilik politikası | `https://ALAN-ADI/legal/privacy` |
| Hesap silme bağlantısı | `https://ALAN-ADI/legal/data-deletion` (uygulama içinde de Profil → Ayarlar → Hesap & Güvenlik) |
| Uygulama erişimi | İnceleme ekibi için **telefon doğrulaması istemeyen** bir test hesabı (kullanıcı adı + şifre) verin |
| Hedef kitle | **18+** (canlı yayın, yabancılarla sohbet, sanal hediye) |
| Reklamlar | Uygulamada reklam yok |
| İçerik derecelendirme anketi | Kullanıcılar etkileşir: evet · Kullanıcı içeriği: evet · Dijital satın alma: evet · Rastgele ödüllü satın alma (şanslı hediye): **evet** — olasılıklar hediye ekranında gösteriliyor |
| Veri güvenliği | Toplanan: ad, e-posta, telefon, fotoğraf, ses/görüntü (canlı yayın, kaydedilmez), kullanıcı kimlikleri, satın alma geçmişi, uygulama içi mesajlar, çökme kayıtları, cihaz kimliği (amaç: hesap ve oturum yönetimi; sahtekârlığı önleme ve güvenlik: Play Integrity denetimi ve yayıncı hesabını telefona bağlayan ANDROID_ID özeti de bu amaca girer; reklam için kullanılmaz). Aktarımda şifreli: evet. Silme talebi: evet. Üçüncü tarafa satış: hayır. |

## 6. Uygulamada Play için yapılanlar (v2.157.0)

- **Coin Yükle** (Cüzdan ekranı): yalnızca Google Play ödemesi. Coin'i sunucu Google'a doğrulatıp bir kez yükler;
  başka hesabın satın alma jetonu kullanılamaz; yarım kalan satın alma uygulama açılınca tamamlanır.
- Play sürümünde uygulama içinden PayTR / USDT / havale / web yükleme sayfasına gidilmez. Bayiler stok alımını web
  bayi panelinden yapar; kullanıcıya Coin aktarma uygulamada çalışır (ödeme içermez). Web yükleme sayfası ve bayi
  sistemi uygulamanın dışında aynen çalışır.
- Şanslı hediye: olasılıklar satın almadan önce hediye ekranında görünür (Google'ın rastgele ödül kuralı). Kazanç
  Coin'dir; Coin nakde çevrilemez (yalnızca yayıncı kazancı — Fasulye — ödeme olarak çekilir).

## 7. Yayından önce son kontrol

- [ ] İç testte gerçek kartla bir paket alındı, Coin yüklendi, Mali kayıtlarda "Google Play yükleme" görünüyor.
- [ ] Aynı paket ikinci kez alınabiliyor (tüketme çalışıyor).
- [ ] İnceleme test hesabı telefon doğrulaması olmadan giriş yapabiliyor.
- [ ] Firebase'e Play imzalama SHA'ları eklendi; Play'den kurulan uygulamada telefonla giriş çalışıyor.
