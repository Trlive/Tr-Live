# Güvenlik

Bu belge uygulamada **şu an çalışan** korumaları ve bilinçli olarak açık kalanları listeler. Son gözden geçirme: v2.178.0
(kod ile karşılaştırıldı; eskimiş satırlar düzeltildi).

## Kimlik ve oturum

| Koruma | Ayrıntı |
|---|---|
| Şifre | bcrypt (maliyet 12), en az 6 karakter, en fazla 72 bayt |
| Giriş kilidi | IP+kullanıcı adı başına 15 dakikada 5 hatalı deneme → 15 dakika kilit; uç ayrıca IP başına 15 dakikada 30 istekle sınırlı. Kullanıcı adına genel kilit yok (başkasının hesabını kilitlemeye izin verirdi); o sayaç (saatte 20) yalnız güvenlik kaydı yazar. Kullanıcı yoksa da bcrypt çalışır (yanıt süresinden kullanıcı adı sızmaz) — `middleware/security/firewall.js` `loginGuard` |
| İki adımlı doğrulama (TOTP) | Hesapta açıksa şifreden SONRA kod sorulur; yanlış kod aynı kilit sayacına yazılır (6 haneli kod kaba kuvvetle denenemez). "Kod gerekli" yanıtı yalnız şifre doğruyken döner |
| Yetkili roller | Owner her zaman, yönetici ve yardımcı admin `STAFF_MFA_REQUIRED=0` değilse 2FA ile açılmış oturum olmadan yetkili uçlara giremez; reddedilen deneme denetim kaydına yazılır (`privilege.js`). Owner'a özel uçlar ayrıca `requireOwner` ister |
| Cihaz oturumu (v2.36) | Girişte 1 saatlik erişim token'ı + yenileme token'ı. Yenileme token'ı veritabanında yalnızca SHA-256 özeti olarak tutulur, her kullanımda değişir |
| Çalıntı token tespiti | Eski bir yenileme token'ı 15 dakikalık ağ toleransından sonra tekrar kullanılırsa oturum kapatılır ve o cihazın soketi kesilir |
| Uzaktan çıkış | Ayarlar > Oturumlarım: cihaz listesi, tek cihazdan çıkış, "diğer tüm cihazlardan çıkış" (eski uygulama sürümlerinin token'ları da geçersiz olur) |
| Toplu geçersizleştirme | Şifre değişimi, ban, hesap silme ve yönetici "oturumları kapat" → `token_version` artar, tüm oturumlar kapanır, soketler kesilir |
| Oturum sınırı | Kullanıcı başına en fazla 10 açık cihaz oturumu; aynı cihazdan yeniden giriş eski oturumun yerini alır |
| Yarış koşulu | Giriş sürerken şifre değişir veya ban gelirse yeni oturum açılmaz (kayıt token sürümü kontrolüyle yazılır); eski tip token yalnızca bir kez yükseltilebilir |
| Eski sürüm uyumu | Cihaz bilgisi göndermeyen eski APK'lar 30 günlük tek token alır; uygulama güncellenince yeniden giriş istemeden cihaz oturumuna geçer. Güncel uygulama her girişte cihaz bilgisi gönderir (`auth_service.dart`). Bu token cihaz oturumuna bağlı olmadığından yetkili rol işlemlerinde 2FA şartını karşılamaz |
| Zorunlu güncelleme (v2.36) | Yönetim paneli > Uygulama ayarları > En düşük sürüm. Altındaki sürümler 426 alır ve "Güncelleme gerekli" ekranı görür. Yönetici kendi sürümünden yüksek değer giremez (kendini kilitlemesin) |

## Ağ ve istek katmanı

* **Güvenlik duvarı:** IP yasağı (kalıcı, veritabanında), IP başına dakikalık sınır (API 3000, görsel/animasyon dosyaları ayrı 6000), kötü davranış puanı eşiği aşılınca otomatik yasak, yönetici panelinden elle IP engeli.
  Hız sınırı aşımları 429 döner ama tek başına yasağa dönüşmez ("çok istek" türü ihlaller IP başına dakikada en fazla bir puan alır): ortak IP'deki (operatör NAT'ı, aynı Wi-Fi) ya da hızlı dokunan meşru kullanıcılar yasaklanmaz. Saldırı imzaları, şifre denemeleri ve hatalı girişler her seferinde puanlanır.
* **WAF kuralları (URL ve User-Agent):** yol gezintisi, null bayt, SQL enjeksiyonu kalıpları, XSS kalıpları, komut enjeksiyonu, tarayıcı/araç imzaları (sqlmap, nikto ...).
* **Gövde denetimi:** JSON en fazla 100 KB, en fazla 8 seviye derinlik / 2000 düğüm, `__proto__`/`constructor`/`prototype` anahtarları reddedilir.
* **Uç bazlı hız sınırları** (giriş, kayıt, sohbet, DM, hediye, yükleme, rapor ...) — tam liste: [generated/api.md](generated/api.md) "⏱" sütunu. Token yenileme IP sınırına sayılmaz (operatör NAT'ı arkasındaki binlerce kullanıcı aynı IP'yi paylaşır).
* **WebSocket:** kullanıcı başına 5, IP başına 300 bağlantı (`FIREWALL_WS_PER_IP`); 10 sn'de 40 mesaj; mesaj en fazla 8 KB; oda aboneliği üyelik doğrulamasıyla.
  Token `Authorization: Bearer` başlığıyla gelir (adres satırında / erişim kayıtlarında görünmez); v2.104 ve öncesi
  uygulamalar için `?token=` hâlâ kabul edilir. Sunucu kapanırken bağlantılar 1012 koduyla kapatılır.
* **Oda yasakları:** odadan atılan kişi 24 saat, banlanan kişi süresiz o odaya giremez; yasak kalıcı odaya (sahip + oda türü) bağlıdır, oda yeniden açılınca da sürer. Oda sahibi / yardımcı sahip "Yönetici kayıtları"ndan kimin kimi attığını görür ve yasağı kaldırır (`room_bans`, `room_mod_logs`).
* **Ses sunucusu anahtarı:** yalnızca oda üyesine, kullanıcı başına dakikada 40; veri kanalı izni kapalı (uygulama kullanmaz).
* **Başlıklar:** helmet (HSTS 1 yıl, nosniff, frame koruması), `X-Powered-By` kapalı, API yanıtları önbelleğe alınmaz.
* **Hatalar:** 5xx ayrıntısı istemciye gitmez; PostgreSQL hata kodları genel Türkçe mesaja çevrilir.

## Veri ve para

* Tüm sorgular parametreli (SQL enjeksiyonu yok).
* Para işlemleri tek veritabanı işleminde, satır kilitli, bakiye eksiye düşemez (kısıt). Ayrıntı: [EKONOMI.md](EKONOMI.md).
* Tekrar koruması (v2.37): para harcayan istekler tek kullanımlık anahtarla gelir; aynı istek iki kez gelse bile bir kez işlenir.
* Kullanıcı bakiyesi başkalarına gösterilmez. Gizli kullanıcı modunda ad/fotoğraf/çevrimiçi durumu gizlenir.
* **Yüklenen dosyalar:** içerik baytlarından tür tespiti (uzantıya güvenilmez); APNG, zip, eski SVGA, harici dosyalı Lottie reddedilir; boyut sınırları. v2.36'dan itibaren görseller veritabanında (`media_files`) — sunucu yeniden dağıtılınca kaybolmaz. Kullanıcı yalnızca kendi yüklediği dosyayı silebilir; yönetici varlıkları kullanıcı işlemiyle asla silinmez.
* Profil fotoğrafı dış adres olarak verilemez (görenlerin IP'si başka sunucuya sızmasın); yalnızca yükleme.
* Hesap silme: kişisel alanlar boşaltılır, gönderiler gizlenir, yüklenen fotoğraflar silinir, tüm oturumlar kapanır.

## İçerik ve moderasyon

| Koruma | Ayrıntı |
|---|---|
| Görünmez karakterler | Yön değiştirme (RTL override), sıfır genişlikli ve kontrol karakterleri temizlenir |
| Küfür filtresi | Yerleşik Türkçe/İngilizce kök listesi + `BANNED_WORDS`; yazım hileleri (s1k, a.m.k, siiiik) yakalanır |
| Spam | Aynı karakter/kelime tekrarı |
| Link / reklam (v2.36) | http(s), www, alan adları (Türkçe cümlelerde yanlış alarm vermeyecek uzantı listesiyle), "nokta com" gizlemeleri, t.me / wa.me / discord.gg, "insta: @..." yönlendirmeleri |
| Telefon numarası (v2.36) | Türkiye cep (operatör önekleriyle) ve + ile başlayan numaralar; herkese açık alanlarda (özel mesaj hariç) |
| Otomatik kısıt (v2.36) | Spam yalnızca reddedilir, ihlal sayılmaz. Varsayılan: 10 dk içinde 3 ihlal (link/telefon/küfür) → 15 dk tüm sohbetlerde kısıt; 24 saat içinde tekrarlarsa süre ikiye katlanır (en fazla 24 sa). Yönetim panelinden ayarlanır |
| Herkese açık metinler | Ad, biyografi, oda adı/duyurusu, aile/ajans adı: küfür, link ve telefon reddedilir |
| Şikâyet / engelleme | Kullanıcı, mesaj ve oda şikâyeti; engellenen kişi mesaj atamaz, çevrimiçi durumunu göremez |
| Yetkili işlem kaydı | Ban, nick/fotoğraf değişikliği, bakiye düzeltme, kısıt, ayar değişikliği ... kim, ne zaman, kime (Panel > İşlem kaydı) |

## Mobil

* Token'lar Android Keystore / iOS Keychain ile şifreli depoda (`services/token_store.dart`, `flutter_secure_storage`). Eski
  sürümden gelen düz kopya ilk okumada taşınıp silinir; iOS'ta silinip yeniden kurulan uygulama eski oturumla açılmaz.
  Çıkışta sunucudaki oturum da kapatılır.
* Cihaz kimliği kuruluma özel rastgele değerdir; telefonun donanım kimliği (IMEI, seri no, MAC, reklam kimliği) okunmaz.
  Girişte ve yayıncı isteklerinde Android'in yalnız bu uygulamaya verdiği kimliğin (ANDROID_ID) özeti de gider: bir telefonda
  tek yayıncı hesabı kuralı için (bkz. `security/YAYINCI_GUVENLIGI.md`).
* Emülatörden açılan oturumlar panelde "EMÜLATÖR" olarak işaretlenir (engellenmez).
* Uygulama hataları yerelde saklanır ve sunucuya gönderilir (kullanıcı verisi içermez: yalnızca hata metni, ekran adı, sürüm, cihaz modeli).

## Para ve ödeme uçları (v2.178 denetimi)

İstemcinin gönderdiği fiyat, Coin, Elmas, kazanç ve hak ediş değerlerine güvenilmez. v2.178'de para hareketi yapan uçlar
tek tek okundu; sonuç:

| Uç | İstemciden gelen | Sunucunun belirlediği |
|---|---|---|
| Hediye gönderme (`gifts.routes.js`) | hediye kimliği, adet, alıcılar | fiyat (veritabanındaki hediye satırı), dağıtım, bakiye kilidi (`FOR UPDATE`), tek kullanımlık istek anahtarı |
| Mağaza (`store.routes.js` `/buy`) | ürün kimliği, alıcı | fiyat (`store_items`), kullanıcı satırı kilitli |
| Web/bayi siparişi (`pay.routes.js`) | paket kodu, ödeme yöntemi | Coin, bonus, TL tutarı, USDT tutarı (paket + kademe + kampanya tablosundan) |
| PayTR bildirimi | — | imza (HMAC-SHA256, sabit zamanlı karşılaştırma), sipariş satırı kilitli, tutar ve para birimi siparişle aynı olmalı, ödenmiş sipariş ikinci kez Coin yazmaz (`fulfillOrder`) |
| USDT izleyici | — | zincirdeki transfer (yalnız bizim adres + resmî sözleşme), işlem kimliği bir kez eşlenir, belirsiz eşleşme yöneticiye bırakılır |
| Elmas → Coin (`me.routes.js`) | Elmas miktarı | oran (5 Elmas = 1 Coin), kullanıcı satırı kilitli, yetersiz bakiye reddi |
| Fasulye çekim/çeviri (`usd.routes.js`) | tutar | bakiye denetimi ve kayıt sunucuda; tek kullanımlık istek anahtarı |
| Oyun girişi ve ödülü | — | giriş tutarı katalogdan, sonuç sunucu motorundan ya da imzalı sağlayıcı bildiriminden (Model A / B), Coin yalnız `activity_coins.applyOn` ile |
| Bayi stok yükleme (bayi API) | adet, müşteri sipariş no | API anahtarı yalnız özet olarak saklanır, IP izin listesi, sipariş no tekil (tekrar = aynı sonuç) |

Yönetim panelindeki elle düzeltmeler (bakiye, maaş) yönetici girişidir; yetki + denetim kaydı + (owner işlemlerinde) 2FA ile korunur.

## Oyun penceresi ve WebView

* Oyunlar ayrı kökenden (oyun alan adı) açılır; uygulama kökeni ile çerez/depolama paylaşmaz. CSP ve izinli köken listesi sunucuda.
* Oyun penceresinin köprüsü yalnız `ready`, `progress`, `haptic`, `close`, `error` kabul eder; hiçbir komut Coin, bakiye,
  oturum bileti ya da kişisel bilgi vermez. Her mesaj, açılışta üretilen ve adresin `#` parçasında (sunucuya gitmez)
  taşınan 24 karakterlik tek seferlik kodu taşımalı: başka çerçevenin ya da önceki açılışın mesajı düşer.
* v2.178: ham mesaj 4 KB'yi geçemez (`GcBridge.parse`); `haptic` 150 ms'de bir, `progress` 50 ms'de bir ve pencere başına
  saniyede en çok 40 mesaj kabul edilir (`GcBridgeGate`). `ready`/`close`/`error` sınırsız (pencere kapanabilmeli).
  Test: `mobile/test/gc_bridge_gate_test.dart`.
* Oyun açılış bileti kısa ömürlü ve tek kullanımlık; ana oturum token'ı oyun sayfasına hiçbir koşulda verilmez.
* Kendi sayfalarımızın kanalı (`TRLive`) köken ayrımlıdır: dış sayfa yalnız `close` çağırabilir (`BridgePolicy`).
* v2.178: pencere kapanınca kanal kaldırılır ve boş sayfa yüklenir (`releaseWebView`); kamera/mikrofon izin istekleri
  oyun ve uygulama pencerelerinde reddedilir — sesli odanın mikrofonu yalnız LiveKit'e aittir.
* **Açık kalan:** Flutter `addJavaScriptChannel` Android'de `addJavascriptInterface` kullanır ve kanal sayfadaki tüm
  çerçevelere görünür. AndroidX `WebMessageListener` köken sınırlı kanal sağlar, ancak `webview_flutter_android 4.14.1`
  bunu sunmuyor; yerel (Kotlin) köprü yazmak gerekir ve gerçek cihazda oyun açılışı sınanmadan devreye alınması tüm oyun
  açılışlarını bozma riski taşır. Risk tek seferlik kod + komut listesiyle sınırlandı; yerel köprü cihaz testi planına alındı.

## Derleme, imza ve CI (v2.178)

* APK her derlemede aynı kalıcı anahtarla imzalanır (`.github/signing/upload.jks.enc`, parola yalnız GitHub Secrets'ta).
  Anahtar yoksa derleme durur; geçici ya da hata ayıklama anahtarıyla sürüm APK'sı üretilmez. Ayrıntı:
  [ANDROID_IMZA_VE_DERLEME.md](ANDROID_IMZA_VE_DERLEME.md).
* Sürüm derlemesi Dart kodunu karartır (`--obfuscate --split-debug-info`); semboller şifreli saklanır. Karartma bir
  güvenlik sınırı değildir (depo herkese açık): para ve sonuç kararları zaten sunucudadır.
* CI bağımlılık taraması: backend `npm audit`, panel `npm audit` (v2.178, `panel.yml`), Flutter paketleri OSV
  (v2.178, `mobile/tools/bagimlilik_denetimi.py`). Üçünde de yüksek/kritik açık derlemeyi durdurur, düşük/orta uyarı yazar;
  tarama yapılamazsa "geçti" sayılmaz.
* Statik analiz: backend sözdizimi + tanımsız ad + dağıtım yolu denetimi (`npm run check`), `flutter analyze` (hata ve
  uyarı durdurur), panel TypeScript + ESLint (hata durdurur).
* v2.178 bağımlılık düzeltmesi: panelde Next.js'in içindeki eski PostCSS (yüksek seviye, GHSA-qx2v-qp2m-jg93) ana sürüm
  yükseltmesi yapılmadan `overrides` ile panelin kendi PostCSS sürümüne bağlandı; geliştirme araçlarındaki cross-spawn ve
  minimatch güncellendi. Panel derlemesi, TypeScript ve ESLint yeniden geçti.

## Bilinçli olarak açık kalanlar

| Konu | Neden / plan |
|---|---|
| SSL pinning | Sunucu sertifikası Caddy'nin otomatik ACME sertifikası (sslip.io adı, ~60 günde yenilenir). Caddy yapılandırmasında sertifika sağlayıcısı sabitlenmemiş: Let's Encrypt'e ulaşamazsa ZeroSSL'e geçer. Bu durumda yaprak, ara ya da kök sertifikaya konan pin yenilemede uygulamayı ağdan keser. Önkoşullar: kendi alan adı, Caddyfile'da tek sağlayıcı (`issuer acme`), en az iki kök/ara anahtar pini (ISRG Root X1 + X2), uzaktan kapatılabilir pin listesi ve yenileme provası. Bunlar olmadan pin eklenmedi |
| Root tespiti / Play Integrity / App Attest | Mağaza geçiş aşamasına bırakıldı (v2.178 görev kapsamı dışında) |
| Çoklu sunucu örneği | Hız sınırları ve giriş kilidi süreç belleğinde; bugünkü dağıtım tek backend süreci. İkinci süreç eklenirse ortak sayaç gerekir (yol haritası). Bugün Redis eklenmedi |
| WebView köken sınırlı kanal | Yukarıda "Oyun penceresi ve WebView" — yerel köprü cihaz testinden sonra |
| Yedek | Şifreli yedek ve geri yükleme provası `deploy/oracle/backup.sh`, `restore.sh` (Oracle sunucusu) |
