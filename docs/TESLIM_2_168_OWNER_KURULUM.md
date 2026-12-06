# TR Live 2.168.0: teslim notu, ortam değişkenleri ve OWNER kurulumu

Bu belge ZIP'in içindedir. Sır (şifre, token, anahtar) içermez.

## 1. Bu sürümde ne var, ne yok (dürüst durum)

**Uygulanmış ve test edilmiş**
- Game Center ana ekran / ayrıntı sayfası / oda içi Ludo masası yeniden tasarımı (2.167.0).
- **Masasız Coin'li sağlayıcı oyunları için sunucu altyapısı** (2.168.0): `play_modes: ['direct']`, `POST /api/game-center/open`,
  `POST /api/game-center/providers/:id/ops` (giriş / iade / sonuç). Coin yalnız TR Live finans yolundan (`coin_adapter` →
  `activity_coins.applyOn`) hareket eder; oyun sunucusu bakiyeye dokunmaz. Migration yok.
- Uygulamada masasız oyun: odada alttan pencere, oda dışında tam ekran; King/Kedi kartlarında oyuncu sayısı gösterilmez.

**King ve Kedi'nin gerçek durumu**
- King ve Kedi oyunlarının kaynak kodu bu depoda **yok**; panelde sağlayıcı/oyun olarak kayıtlı değillerse uygulamada görünmezler.
  Ekran görüntülerindeki King/Kedi kartları test verisidir.
- Coin akışı: **sunucu tarafı uygulanmıştır** (yukarıdaki uçlar, testli). Oyun sunucusunun bu uçları çağırması (kit:
  `backend/game_host/provider_kit.js`) King/Kedi tarafında **yapılmamıştır**; yani canlıda King/Kedi için Coin akışı çalışmıyor.
- **"Ortak tur" (herkesin aynı sonucu gördüğü Greedy tarzı çark) uygulanmadı.** Yalnız tartışıldı; karar bekliyor
  (Coin'le oynanırsa bahis niteliği taşır; kurallar gereği finansa bağlanmaz). Bu belgede yapılmış gibi sunulmaz.

**Yapılmamış / canlı erişim gerektirir**
- Fiziksel cihazda hiçbir yeni özellik denenmedi.
- Canlı sunucuya, canlı veritabanına ve Oracle paneline erişim yok; hiçbir şey dağıtılmadı.
- APK: bkz. bölüm 3.

## 2. Gizli bilgiler ZIP'te yok; ortam değişkenleri

Sunucu (Oracle panel → Ayarlar ya da `/opt/trlive/env/extra.env`) ve CI "Secrets" tarafından sağlanır. Başlıcaları:

| Değişken | Ne işe yarar |
|---|---|
| `DATABASE_URL`, `FINANCE_DATABASE_URL`, `MIGRATION_DATABASE_URL` | Veritabanı bağlantıları (canlı bilgiler repoda yok) |
| `JWT_SECRET` | Oturum ve oyun bileti imzası |
| `OWNER_USER_IDS` | İşletme sahibi hesabı (bölüm 4) |
| `STAFF_MFA_REQUIRED` | Yönetici/yardımcı admin için 2FA zorunluluğu (1 = evet) |
| `ADMIN_USERNAMES` | Yönetici kullanıcı adları |
| `GC_<SAĞLAYICI>_KEY` (ör. `GC_KING_KEY`) | Harici oyun sağlayıcısının imza anahtarı (en az 32 karakter; panele yazılmaz) |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `LIVEKIT_API_URL` | Sesli oda |
| `GOOGLE_PLAY_SERVICE_ACCOUNT`, `GOOGLE_PLAY_PACKAGE` | Google Play doğrulaması |
| `TRONGRID_API_KEY` | USDT TRC20 ödeme doğrulaması |
| `PANEL_LINK_ADMIN`, `PANEL_LINK_AGENCY`, `PANEL_LINK_DEALER` | Web panel gizli giriş bağlantıları |
| `GOOGLE_CLIENT_ID/SECRET`, `FACEBOOK_APP_ID/SECRET` | Sosyal giriş |
| CI: `KEYSTORE_PASSWORD` + `.github/signing/upload.jks.enc` | Google Play yükleme anahtarı (şifreli; yalnız CI'da çözülür) |

## 3. Android APK

- Package ID: `com.trlive.tr_live` (CI `flutter create --org com.trlive` + proje adı `tr_live`). Sürüm: `2.168.0+154`.
- Depoda `mobile/android` yoktur; Android projesi `apk_build.yml` iş akışında üretilir. Depoda resmi imza anahtarı yoktur.
  İş akışının APK'sı **debug anahtarıyla** imzalanır (test/yan yükleme); Play yüklemesi için AAB ise yalnız `KEYSTORE_PASSWORD` +
  `.github/signing/upload.jks.enc` tanımlıysa üretilir.
- Bu teslimde APK **üretilmedi** (oturumda Android SDK ve imza anahtarı yok; farklı anahtarla imzalı APK sunulmaz).
- Üretmek için (sizin tarafınızda): GitHub → Actions → **Build Android APK** → Run workflow. Resmi imza için önce
  **İmza anahtarı oluştur** iş akışı ve `KEYSTORE_PASSWORD` gizli değeri gerekir.

## 4. OWNER hesabı

**Mekanizma.** Owner veritabanında bir rol değildir. Yetki, sunucudaki `OWNER_USER_IDS` ayarıyla verilir. Bu yüzden uygulamada
ya da yönetim panelinde kimse kendini veya başkasını owner yapamaz; veritabanında bir satırı değiştirmek de owner yapmaz.

**`OWNER_USER_IDS` ne yapar?** Sunucu, bu listedeki hesabı owner sayar. Owner: yönetici yetkilerinin tümüne ek olarak yalnız ona
açık işlemleri yapar (Coin yükleme/düşme, Fasulye düzeltme, bayi stoğu yükleme, ödeme onayı, Game Center yayını/uygunluk kaydı
vb.). Ayrıca `finance_owners` tablosu bu ayardan her 5 dakikada otomatik eşitlenir (`deploy/oracle/finance_owners.sh`).
Tek owner kuralı için listede **yalnız bir** ID bulunmalıdır; virgülle ikinci ID eklenirse ikinci owner oluşur, eklemeyin.

**ID'nizi nereden bulursunuz?** Uygulamada profilinizde ve Game Center ekranının üstünde adınızın altında **"ID: 1002345"** gibi
bir numara görünür; bu uygulamadaki ID'nizdir. Dikkat: yönetici yapılan hesapların ID'si kullanıcı adına dönüşebilir; bu durumda
o ID owner sayılmaz. Owner olacak hesap, yönetici rolü verilmeden önceki rakamlı ID'sini taşımalıdır.

**Ayarı nereden yaparsınız? (telefon tarayıcısı)**
1. Tarayıcıda `https://<ALAN-ADI>/panel` açın (kurulumdaki sunucu paneli; alan adı `130-61-...sslip.io` biçimindeyse oradan).
2. Kurulumda verilen **PANEL_PASSWORD** ile girin.
3. **Ayarlar** bölümünde **OWNER_USER_IDS** satırını bulun ("İşletme sahibi (owner) hesabının uygulamadaki ID numarası").
4. Mevcut değeri silip yalnız kendi ID numaranızı yazın, **Kaydet**'e basın.
5. Gerekirse **Şimdi güncelle**'ye basın; ayar sunucuya geçer. Mali yetki listesi en geç 5 dakikada eşitlenir.

**Doğrulama (siz yaparsınız)**
1. Owner hesabıyla web yönetim paneline (Ayarlar → Panel giriş bağlantıları'ndaki gizli yönetim bağlantısı) girin.
2. Hesapta **iki adımlı doğrulamayı** açın (Authenticator). Kurtarma kodlarını çevrimdışı saklayın.
3. Çıkış yapıp **e-posta/şifre + doğrulama kodu** ile yeniden girin (Google/Facebook girişinde mali işlemler açılmaz).
4. "Coin yükle" gibi owner'a özel işlemler görünür ve çalışırsa ayar doğrudur. Yönetici olan başka bir hesapla aynı işlem
   `403` ("yalnızca işletme sahibine aittir") vermelidir.
5. (İsteğe bağlı, sunucuya SSH gerektirir; panelde gösterilmez) `/opt/trlive/state/finance_owners.status` dosyası `owner=1` içermelidir.

**İlk owner hesabı henüz yoksa:** uygulamada yeni bir hesap açın (e-posta + güçlü şifre), ID'sini yukarıdaki gibi ayara yazın,
sonra 2FA'yı kurun. Hesap kaybolursa kurtarma kodlarıyla girilir; hesap tamamen kaybolursa `OWNER_USER_IDS` panelden yeni bir
hesabın ID'siyle değiştirilir (bu yalnız sunucu paneli şifresiyle yapılabilir).

Benden şifre, token veya anahtar istenmez; PANEL_PASSWORD ve doğrulama kodları yalnız sizde kalmalıdır.
