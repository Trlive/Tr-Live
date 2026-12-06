# TR Live Game Center — Faz 1 raporu

**Tarih:** 6 Aralık 2026 · **Dal:** `ccr-80e047e0-denetim` · **Kapsam:** yalnızca analiz, araştırma ve mimari.
Bu fazda **kod, migration, panel ya da uygulama değişikliği yapılmadı.** Faz 2 için onay bekleniyor.

Etiketler:

- **KOD**: depodaki kod okunarak doğrulandı (dosya yolu verilir).
- **RESMÎ**: platformun kendi belgesi.
- **MAĞAZA**: uygulama mağazası metni.
- **GÖZLEM**: sizin gönderdiğiniz video ve ekran görüntüleri.
- **ÇIKARIM**: benim teknik yorumum; doğrulanmış değil.
- **DOĞRULANAMADI**: kaynak bulunamadı.

---

## 0. Önce okunması gereken üç bulgu

1. **Referans görsellerdeki oyunların çoğu kumar mekaniği.** Bu yüzden Game Center'a alınamazlar.
   - Video: "Choose investment amount", 1K/10K/100K/250K/500K jetonları, "My Bet / Reward", 9 sn geri sayım, sonuç geçmişi. Bunlar Coin yatırılıp şansa bağlı sonuçla Coin kazanılan çark oyunları. *(GÖZLEM)*
   - Ekran 1: Greedy Cat, Lucky Olympus, Slot Frenzy, Crash Rocket, Lion or Tiger, Pachinko; "fishing'de 1.000.000 coins kazandı" akışı; 2.000.000 Coin yükleme şartlı "Sınırlı Süreli Sandık". *(GÖZLEM)*
   - Bu üç kuralla çelişiyor:
     - Sizin Aşama 8 kuralınız: bahis/kumar niteliğindeki oyunlar finansal sistemlere bağlanmayacak.
     - Google Play: "simulated gambling" (sanal slot, sosyal casino) yasak. *(RESMÎ)*
     - Önceki temizlik: 131 ile eski bahis kayıtları arşivlendi (`ESKI_BAHIS_NIHAI_DENETIM_2_163_4.md`).
   - Türkiye'de 7258 sayılı Kanun yasa dışı bahis ve şans oyunu oynatmayı suç sayıyor. Coin'in gerçek parayla alınması ve Fasulye→nakit yolu riski büyütüyor. Sanal Coin'li oyunlara nasıl uygulandığı hukukçu görüşü gerektirir. *(ÇIKARIM)*
   - **Öneri:** Bu oyunlar Game Center kapsamının dışında kalsın. Kapsamdaki oyunlar: ekran 2 ve 3'teki Ludo, Domino, Carrom, Jackaroo, kart ve sosyal oyunlar.

2. **Mevcut oyun paketi sistemi, yüklenen sunucu kodunu ana API sürecinin içinde çalıştırıyor.** *(KOD: `backend/src/modules/games/plugins.service.js:116`, `await import(...)`)*
   - "Güvenilmez" paketlere yalnız dar veritabanı yardımcısı (`scopedDb`) veriliyor. Ama Node modülü olarak çalıştıkları için `fs`, `net`, `process.env` ve `database.js`'i doğrudan içe aktarabilirler. Yani `scopedDb` bir yalıtım değil. *(ÇIKARIM: Node'un modül sisteminden.)*
   - Bu, "oyun kodu bağımsız sunucuda çalışsın" şartınızla çelişiyor. Game Center bu yolu **kullanmamalı**.

3. **Etkinlik açılışında kişisel bilgi ve oyun bileti adres satırıyla dış sayfaya gidiyor.** *(KOD: `activities.routes.js` `/:id/launch`, `fillLink`)*
   - Yer tutucular: `{uid} {name} {avatar} {token}`.
   - Adres satırındaki bilgi; sağlayıcı sunucu günlüklerine, tarayıcı geçmişine ve `Referer` başlığına düşebilir. *(ÇIKARIM)*
   - Bilet 2 saat geçerli ve tek kullanımlık değil.
   - Game Center'da kişisel bilgi adres satırında taşınmamalı. Bilet kısa ömürlü ve tek kullanımlık olmalı.

---

## 1. Rakip ve teknoloji karşılaştırması

**Genel not:** Rakiplerin iç mimarisi kamuya açık değil. Aşağıdaki "nasıl çalışıyor" sütunları ya resmî belgeye ya da sizin videonuza dayanıyor. İkisi de yoksa **DOĞRULANAMADI** yazıyor.

### 1.1 Özet tablo

| Platform | Oyunlar nasıl sunuluyor | Teknoloji | Gömülü mü, uzaktan mı | Kimlik aktarımı | Skor ve sonuç doğrulama | Panel ve güncelleme | Lisans ve maliyet |
|---|---|---|---|---|---|---|---|
| **YoHo** | Sesli oda uygulaması; mağaza yorumları ve sürüm notlarında Ludo, UNO, Domino ve balık oyunu adı geçiyor *(MAĞAZA, üçüncü taraf mağaza özetleri)* | DOĞRULANAMADI | DOĞRULANAMADI | DOĞRULANAMADI | DOĞRULANAMADI | DOĞRULANAMADI | Yok (kendi ürünü) |
| **BIGO Live** | Mağaza metni canlı yayın ve oyun *yayını izleme* (PUBG, LoL…) anlatıyor; Ludo/Domino merkezi resmî metinde yok *(MAĞAZA)* | DOĞRULANAMADI | DOĞRULANAMADI | DOĞRULANAMADI | DOĞRULANAMADI | DOĞRULANAMADI | — |
| **MICO** | MICO'nun kendi sayfası bulunamadı. Aynı geliştiricinin (MICO WORLD) "TopTop: Games&Chat" uygulaması "oyun + sesli oda" olarak tanıtılıyor *(MAĞAZA)* | DOĞRULANAMADI | DOĞRULANAMADI | DOĞRULANAMADI | DOĞRULANAMADI | DOĞRULANAMADI | — |
| **TikTok Mini Games** | TikTok içinde, geliştiricilerin yüklediği mini oyunlar *(RESMÎ)* | Yeni projeler için "Mini Games SDK" (yerel çalışma ortamı, JS) ve Unity SDK. **HTML5 SDK eski: yeni proje kabul etmiyor; 28 Ağustos 2026'dan sonra HTML5 mini oyun kabul ve desteği bitiyor** *(RESMÎ)* | Paket TikTok'a yükleniyor, TikTok'un kendi çalışma ortamında açılıyor *(RESMÎ, özet)* | SDK üzerinden TikTok hesabı *(RESMÎ, ayrıntı okunmadı)* | Ayrıntı okunmadı | TikTok geliştirici portalı | TR Live için sağlayıcı değil, kapalı bir platform. **Ders:** HTML5'i WebView'de açmak yerine kendi çalışma ortamına geçmişler. Bunun bizim için anlamı aşağıda (1.3). |
| **Y8** | Web oyun kataloğu; geliştiriciler HTML5/WebGL oyun yüklüyor *(RESMÎ)* | HTML5 / WebGL | Oyun Y8 sunucusunda | OAuth2 hesap API'si, oturum tabanlı Game API, analiz API'si *(RESMÎ)* | Game API ile skor ve başarım *(RESMÎ, ayrıntı okunmadı)* | Y8 portalı | Gelir paylaşımı için Y8 ile sözleşme şart *(RESMÎ)*; uygulama içine gömme şartları DOĞRULANAMADI |
| **Playol** | **Bulunamadı.** Bu adla bir HTML5 sağlayıcısına ait kaynak çıkmadı. Doğru adres veya şirket adını iletirseniz yeniden bakarım. | — | — | — | — | — | — |
| *Benzer HTML5 dağıtıcıları:* GameDistribution, GamePix, Playgama | Hazır HTML5 kataloğu; iframe/gömme kodu *(GameDistribution GitHub)* | HTML5 | Oyun dağıtıcının sunucusunda | Genelde yok (anonim oyun) | İstemcide; güvenilir değil *(ÇIKARIM)* | Dağıtıcı portalı | Çoğunlukla **reklam geliri paylaşımı**; ön lisans ücreti yok iddiası bir rakip blogundan *(doğrulanmamış)*. GamePix'i Xsolla satın aldı *(basın)*. Oyunların içinde reklam SDK'sı olabilir; mağaza veri güvenliği beyanını etkiler *(ÇIKARIM)* |
| **SUD (sud.tech)** | Sesli oda uygulamalarına hazır mini oyun platformu (MGP SDK) *(BytePlus RTC belgesi SUD'ü adıyla gösteriyor)* | Kendi SDK'sı (yerel + oyun çalışma ortamı) | Oyunlar SDK ile uzaktan yükleniyor *(BytePlus örneği: appId, appKey, roomId, gameId)* | Uygulama sunucusunun ürettiği "login code" *(BytePlus örneği)* | Oyun SUD sunucusunda *(ÇIKARIM)* | SUD konsolu *(ÇIKARIM)* | **Fiyat herkese açık değil.** Ücretli SDK, onaysız entegre edilmez |
| **Unity (WebGL / Web)** | Unity 6 ile mobil tarayıcı desteği resmî: iOS Safari 15+, Android Chrome 58+ *(RESMÎ)* | WebGL / WebAssembly | Uzaktan yüklenebilir | Oyun kendi yazar | Oyun kendi yazar | — | Unity'nin kendi lisansı; fiyatlar DOĞRULANAMADI. **Kısıt:** resmî yol haritası desteği "üst seviye cihazlarla" sınırlıyor, düşük RAM'li cihazlar ve büyük projeler kapsam dışı olabilir *(RESMÎ)* |

### 1.2 Sizin videonuzdaki uygulama *(GÖZLEM; uygulamanın adı doğrulanmadı)*

| Soru | Gözlem |
|---|---|
| Nasıl sunuluyor | "Oyunlar" sekmesinde **"Üçüncü Taraf"** listesi: Cat Plus Pro, Elephant Pro, Greedy Cat, Beach Party Pro, Gesture War Pro, Lucky Wheel; her birinde oyuncu sayısı ve "Şimdi Oyna" düğmesi |
| Açılış | Tam ekran pencere, üst çubukta başlık ve kapatma (×), yüzen bir kabarcık, "Loading 0→67→100%" açılış ekranı, sonra oyun |
| Teknoloji | Yükleme yüzdesi ve sayfa görünümü HTML5 + WebView'i düşündürüyor *(ÇIKARIM)* |
| Oyun türü | Coin yatırılan, şansa dayalı çark → **kapsam dışı** (bölüm 0) |
| Alınacak UX dersleri | Tek tip açılış ekranı, yükleme yüzdesi, kapatma düğmesi, küçültülebilir kabarcık. Bunlar Game Launcher'a alınır, **oyun mekaniği alınmaz.** |

### 1.3 Karşılaştırmadan çıkan teknik sonuçlar *(ÇIKARIM)*

- Doğrulanabilen tüm örneklerde oyunlar **uzaktan** yükleniyor (Y8, TikTok, SUD). Bu, "oyunu uygulamaya gömme" şartınızla uyumlu.
- Kimlik her yerde **platformun ürettiği kısa ömürlü bir kodla** aktarılıyor (SUD "login code", TikTok SDK, Y8 OAuth). Uygulamanın kendi oturum bileti oyuna verilmiyor.
- TikTok'un HTML5'ten kendi çalışma ortamına geçmesi, WebView'in performans ve kontrol sınırlarını gösteriyor. TR Live ölçeğinde kendi çalışma ortamı yazmak gereksiz ve pahalı. **WebView + sıkı politika** ile başlayıp ölçüm sonuçlarına göre karar vermek doğru.

---

## 2. TR Live oyun sisteminin gerçek durumu *(hepsi KOD)*

### 2.1 Bugün olanlar

| Aşama 2 sorusu | Durum | Dosya |
|---|---|---|
| Game Center / oyun kataloğu var mı | **Ayrı bir Game Center ekranı yok.** Ana sekmeler: Sesli, Akış, Görüntülü, Mesajlar, Profil. Oyunlara yalnız oda menüsünden girilir: Ludo, TEK (açıksa) ve "Etkinlikler" (yetkili kullanıcıya). Basit bir katalog var: `activity_items` (başlık, alt başlık, ikon, bağlantı, açılış biçimi, sıra, açık/kapalı). Kategori, ülke, sürüm, öne çıkarma ve görsel kapak alanı yok. | `mobile/lib/screens/home_screen.dart:256`, `screens/room/room_admin.dart:360-363`, `migrations/080_activities_links_dealer_center.sql` |
| WebView ve JS köprüsü | Var, üç pencere ve **tek politika**: `WebViewPolicy` (adres kararı) ve `BridgePolicy` (komut izni + son 100 çağrının kaydı). Kendi sayfalarımıza açık komutlar: `getToken, refreshBalance, close, open, openActivity, openExternal`. Dış sayfaya yalnız `close`. | `mobile/lib/hybrid/webview/navigation_policy.dart`, `hybrid/js_bridge/bridge_policy.dart`, `widgets/app_webview_modal.dart`, `widgets/external_webview.dart`, `widgets/room_tek_dock.dart` |
| WebView oyun oturumu | Etkinlik açılışında 2 saatlik, etkinliğe özel oyun bileti (`issueGameToken`). Oturum tablosu, kapanış ve tek kullanım **yok**. | `backend/src/modules/games/activities.routes.js` |
| Oyun API uçları | `/api/activities` (liste, erişim, açılış, cüzdan geçmişi); `/api/activity-provider/:id/user` ve `/balance` (HMAC imzalı sunucudan sunucuya); `/api/games` (oda içi Ludo/TEK); `/g/<id>/` ve `/api/g/<id>/` (oyun paketleri); `/games/<etkinlik>/v<N>/` (zip ile yüklenen HTML oyunlar) | `activities.routes.js`, `games.routes.js`, `plugins.service.js`, `activity_games.service.js` |
| Kimlik aktarımı | **Kendi sayfalarımız:** oturum bileti adrese yazılmıyor; ilk istekte başlıkla gidiyor, sayfa isterse `getToken` ile yalnız aynı köken alıyor. **Dış etkinlik:** adres satırına `{uid} {publicId} {name} {avatar} {roomId} {token}` yazılıyor (bölüm 0, madde 3). | `app_webview_modal.dart`, `activities.routes.js` `fillLink` |
| Sonuç ve skor kaydı | Skor tablosu yok. Ludo/TEK sonuçları sunucudaki oyun motorunda (sunucu yetkili). Coin hareketleri `activity_ledger`'da (tek Coin, ayrı defter). | `games.service.js`, `ludo.rules.js`, `tek.rules.js`, `activity_coins.service.js` |
| Sesli odada oyun | Var. Ludo ve TEK oda içinde sağda bir kabarcık; dokununca odanın üst kısmında kendi sunucumuzdaki H5 sayfası açılıyor. Sohbet ve alt çubuk açık kalıyor, ses bağlantısı kesilmiyor. Odada aynı anda tek oyun. Ludo 2–4, TEK 2–9 oyuncu. | `room_tek_dock.dart`, `games.service.js:15,81` |
| LiveKit ile oyun sesi | **Özel bir yönetim yok.** WebView sesi işletim sistemine bırakılmış. Müzik ve RNNoise ayrı (müzik otomatik kısılmıyor, RNNoise yalnız mikrofonda; bkz. `KARAR_SON_NETLESTIRME.md` §5). | — |
| Panel ekranları | `Etkinlikler` (bağlantı ekleme, açılış biçimi, erişim listesi, HTML zip yükleme), `Oyun Paketleri` (zip yükleme, denetim kaydı, adım adım doğrulama). `pay-tables.tsx` **oyunla ilgili değil**, yayıncı maaş tablosu. | `web/panel/src/modules/admin/games/activities.tsx`, `game_packages/plugins.tsx` |
| Görsel, ikon, kategori, sıra | `activity_items.icon` (emoji ya da adres) ve `sort_order`. Ludo/TEK logoları **uygulamaya gömülü** (`assets/images/game_*.webp`). | `room_tek_dock.dart:17-31` |
| Eski bahis / ödül kodu | Eski birinci taraf bahis (King, Wild King, Crash, istemcinin bildirdiği turlar) kapatıldı. **Ancak iki yol hâlâ Kategori C (Coin yatır → şans → Coin) çalıştırabilir:** sağlayıcı `/balance` API'si ve paketlerdeki `ctx.wallet`. `activity_items`'ta `coin_play, min_bet, max_bet, max_multiplier` sütunları duruyor. | `ESKI_BAHIS_NIHAI_DENETIM_2_163_4.md` §1/7, `migrations/082_*` |
| Dış adres izin listesi | `webviewAllowlist` varsayılanı **boş**, yani her `https` adresi açılabilir. Canlıdaki değer bilinmiyor. | `backend/src/modules/system/app_config.service.js:57`, `navigation_policy.dart` |
| Cihaz izinleri (kamera, mikrofon, konum) | WebView izin isteği kodda ele alınmıyor; eklentinin varsayılan davranışına bırakılmış. Açıkça reddedilmesi Faz 2'de eklenmeli. | `widgets/*webview*.dart` (`onPermissionRequest` yok) |
| Mevcut testler | `activities_flag`, `activity_archive`, `activity_coins`, `activity_games`, `legacy_cleanup_guard`, `legacy_terms`, `plugin_audit`, `plugin_step_up`, `room_activities` (backend) | `backend/test/` |

### 2.2 Ekran görüntüleriyle eşleşme

| Referans | Mevcut kodda karşılığı |
|---|---|
| Ekran 2: Ludo, Karambol, ONO, Yalancılar Kafesi + Ludo odaları | Yalnız **Ludo** var (sunucu motorlu, 2–4 kişi). Diğerleri yok. |
| Ekran 3: Zula Ludo "ödül havuzunu kazan", Jackaroo, Carrom, Domino, 2–4 kişi | Ludo var. **"Ödül havuzu"** (Coin'le giriş, kazanan havuzu alır) beceri oyunu olsa da Coin'e bağlı bir bahis sayılabilir. Bu nedenle kapsam dışı, hukuki onay gerekir (bölüm 6). |
| Ekran 1 ve video | Kumar mekaniği; kapsam dışı (bölüm 0). |

### 2.3 Tekrar yazılmayacak, yeniden kullanılacak parçalar

- `WebViewPolicy` / `BridgePolicy`: Game Center için genişletilecek, kopyalanmayacak.
- Ludo/TEK sunucu motorları: ilk "iç oyunlar" olarak Launcher'a bağlanacak.
- `userLimit` / `ipLimit` hız sınırları, `financial_audit_logs` benzeri denetim kaydı yaklaşımı, `withIdempotency` (iç API).
- SDUI'nin `bucketOf` kademeli yayın mantığı: oyun yayın oranı için.
- `hasLegacyTerm` eski ad engeli.

---

## 3. Önerilen nihai mimari

```
 TR Live Flutter uygulaması (oyun kodu YOK)
 ┌─────────────────────────────────────────────────────────────────┐
 │ Game Center ekranı (TR Live tasarımı)  ←  katalog JSON (önbellek) │
 │        │                                                         │
 │        ▼                                                         │
 │ GameLauncher (tek bileşen) ── açılış ekranı, yüzde, hata/yeniden  │
 │        │                       dene, kapat, arka plan, ses düğmesi │
 │        ▼                                                         │
 │ SecureGameWebView ── WebViewPolicy (oyunun kendi köken listesi)  │
 │                   └─ BridgePolicy (oyuna özel komut listesi)     │
 └────────┬────────────────────────────────────────────────────────┘
          │ HTTPS (oturum bileti yalnız API'ye)
          ▼
 Node.js Game API (mevcut backend içinde yeni modül: game_center)
   katalog · oturum · tek kullanımlık açılış bileti · olay · favori · istatistik
          │
          ├── InternalHtml5Adapter ── ayrı oyun alan adı (ör. play.<alan>) — statik oyun dosyaları
          │                           + çok oyunculu motorlar (Ludo/TEK mevcut motorları)
          ├── ExternalProviderAdapter ── lisanslı sağlayıcı (imzalı açılış + imzalı webhook)
          └── UnityAdapter (Faz 4+) ── Unity Web derlemesi, aynı Launcher, yalnız güçlü cihaz
          │
          ▼
 PostgreSQL: game_* tabloları (bölüm 4.3) — Coin/Diamond/Fasulye tablolarına YAZMA YOLU YOK
```

### 3.1 Temel kararlar ve gerekçeleri

| Karar | Gerekçe |
|---|---|
| **Oyunlar ayrı bir alan adından açılır** (ör. `play.<alan>`), API kökeninden değil | Bugün kendi sayfalarımız API ile aynı kökende ve `getToken` ile **genel oturum biletini** alabiliyor. Oyun bu bileti almamalı (Aşama 3-E). Ayrı köken; çerez, `localStorage` ve bileti tarayıcı düzeyinde ayırır. |
| **Tek kullanımlık, kısa ömürlü açılış bileti** | Uygulama `POST /api/game-center/sessions` ile oturum açar → sunucu 60 sn geçerli, tek kullanımlık bir **açılış kodu** üretir → oyun sayfası kodu sunucusundan değiştirir → oturuma bağlı kısa ömürlü oyun bileti alır (ör. 15 dk, yenilenebilir, `aud=game:<id>`). Kod adres satırında değil, **parça (`#c=…`) içinde** taşınır: parça sunucuya ve `Referer`'a gitmez. |
| **Kişisel bilgi adres satırında yok** | Oyun ad ve avatar isterse `GET /me` ile yalnız oturum süresince alır. Sağlayıcıya `uid` yerine **oyuna özel takma kimlik** (`HMAC(gameId, userId)`) gider. |
| **Oyuna özel izin listesi** | Bugünkü genel `webviewAllowlist` tüm uygulamaya ortak. Katalogdaki her oyun kendi `allowed_origins` listesini taşır; WebView o oyun açıkken yalnız bunlara gider. Liste boşsa oyun **açılmaz** (bugünkü "boş = sınırsız" davranışının tersi). |
| **Köprüde oyuna özel komutlar** | Varsayılan: `ready, progress, close, minimize, haptic, error`. Bakiye, ekran açma, harici bağlantı ve bilet komutları oyunlara **hiç** verilmez. Her mesaj köken, şema, tür, boyut (≤ 16 KB) ve hız (ör. 20/sn) kontrolünden geçer; reddedilenler sunucuya örneklenerek bildirilir. |
| **Skor ve sonuç istemciden kabul edilmez** | Çok oyunculu oyunda sonuç oyun sunucusunda (Ludo/TEK gibi). Tek oyunculu oyunda skor yalnız "gösterim" amaçlıdır; skor tablosu açılırsa sağlayıcı imzası ve olasılık sınırı denetimi gerekir. **Skor hiçbir koşulda Coin üretmez.** |
| **Oyun paketi süreç içinde çalışmaz** | Yeni Game Center `plugins.service.js` yolunu kullanmaz. İç oyunun sunucusu gerekiyorsa ayrı süreç veya kapsayıcıda çalışır, API ile iç ağ üzerinden konuşur. |
| **Katalog önbelleği ve sürümleme** | Katalog bir `revision` numarası ve `ETag` taşır. Uygulama son geçerli kataloğu diskte tutar, sunucuya ulaşamazsa onu gösterir. Oyun kaydı değişince yeni `game_versions` satırı yazılır; geri dönüş tek tıktır. Katalog TTL'i SDUI gibi 30 sn. |
| **Kill switch** | Panelden kapatılan oyun: katalogda gizlenir, yeni oturum açılmaz, açık oturumlar bir sonraki bilet yenilemede (≤ 15 dk) ya da gerçek zamanlı kanaldan gelen `game_disabled` olayıyla kapanır. |
| **Her şey bayrak arkasında** | `gameCenterEnabled` (varsayılan **kapalı**) ve SDUI tarzı yüzdelik yayın. Mevcut Etkinlikler ve oda içi Ludo/TEK değişmeden çalışmayı sürdürür. |

### 3.2 Android WebView ve iOS WKWebView sınırları

| Konu | Android (WebView) | iOS (WKWebView) |
|---|---|---|
| JS köprüsü | `addJavascriptInterface` her çerçeveye (iframe dahil) açılır; Google, güvenilmez içerikte nesne eklenmemesini ve gerekiyorsa yüklemeden önce kaldırılmasını öneriyor *(RESMÎ)* | `WKScriptMessageHandler`: mesaj `frameInfo` ile gelir, ana çerçeve ve köken denetlenebilir |
| Bizdeki uygulama | `webview_flutter` `JavaScriptChannel` → tüm çerçevelere açık. **Kararı yalnız ana çerçevenin kökenine göre vermek yetmez**, çünkü iframe de mesaj gönderebilir. Öneri: oyun sayfalarında üçüncü taraf iframe yasak (CSP `frame-src 'none'`); mesajda oturuma özel rastgele bir `nonce` şartı. | Aynı `nonce` şartı; ek olarak ana çerçeve denetimi |
| Düz HTTP | `usesCleartextTraffic=false` / Network Security Config *(RESMÎ)* | ATS varsayılan olarak açık |
| İzinler (kamera, mikrofon, konum, dosya) | `onPermissionRequest` → **her zaman reddet** (oyun ihtiyacı onaylanırsa oyuna özel aç). Dosya seçici kapalı. | `WKUIDelegate` medya izni → reddet |
| Yeni pencere / harici şema | Engelle; `tel:` / `intent:` asla oyundan devredilmez | Aynı |
| Dinamik kod politikası | Play: WebView içindeki JavaScript, indirilen çalıştırılabilir kod yasağından muaf, ama yüklenen kod **diğer Play politikalarını ihlal edemez** *(RESMÎ)*. Uzaktan eklenen kumar oyunu da Play ihlali olur. | Apple 4.7 (Kasım 2025 güncellemesi) HTML5/JS mini oyunları açıkça kapsıyor; sunulan oyunlar mağaza kurallarına tabi, ve Apple bir manifest istiyor olabilir *(RESMÎ haber + ikincil kaynak; ayrıntılar doğrulanmadı)* |

**Not:** Depoda `ios/` ve `android/` klasörleri yok (`setup_platforms.sh` ile üretiliyor). iOS derlemesi bu oturumda **incelenmedi.**

---

## 4. Gerekli değişiklikler (Faz 2 önerisi — hiçbiri yapılmadı)

### 4.1 Flutter

| Dosya | Değişiklik |
|---|---|
| `lib/game_center/game_center_screen.dart` (yeni) | Başlık, kategori sekmeleri, öne çıkanlar, banner alanı, 3 sütunlu kartlar, Yeni / Popüler / Önerilen etiketleri, arama, favoriler, son oynananlar. Mevcut `Pal` renkleri ve `app_theme.dart` kullanılır, referans görsel birebir kopyalanmaz. |
| `lib/game_center/game_launcher.dart` (yeni) | **Tek** açılış bileşeni: açılış ekranı, yüzde, zaman aşımı, yeniden dene, tam ekran / alt pencere, ses düğmesi, arka plana geçişte `pause` olayı, kapatırken oturum kapatma isteği ve WebView'in yok edilmesi. |
| `lib/game_center/secure_game_webview.dart` (yeni) | `WebViewPolicy` / `BridgePolicy` üzerine oyuna özel köken listesi, komut listesi, `nonce`, izin reddi. |
| `lib/game_center/catalog_cache.dart` (yeni) | Son geçerli katalog diskte; `ETag`/`revision`. |
| `lib/hybrid/webview/navigation_policy.dart` | `canLoadGame(url, allowedOrigins)` eklenir; mevcut yöntemler **değişmez.** |
| `lib/hybrid/js_bridge/bridge_policy.dart` | Üçüncü köken sınıfı `game` ve izin kümesi; mevcut `_own` / `_external` **değişmez.** |
| Giriş noktası | **Onayınız gerekiyor** (bölüm 7, karar K3). Yeni ekranın **ilk kez** eklenmesi bir uygulama sürümü ister. Sonrasında oyun ekleme, güncelleme ve kaldırma sürüm istemez. |

### 4.2 Node.js (yeni modül `backend/src/modules/game_center/`)

| Uç | Yetki ve koruma |
|---|---|
| `GET /api/game-center/catalog` | Oturum; ülke, dil, uygulama sürümü ve yüzdelik yayına göre süzülür; `ETag` |
| `GET /api/game-center/games/:id` | Oturum |
| `POST /api/game-center/sessions` | Oturum + hız sınırı + idempotency anahtarı; oyun açık mı, sürüm uygun mu, kullanıcı aktif mi kontrolü → 60 sn'lik tek kullanımlık açılış kodu |
| `POST /api/game-center/sessions/exchange` | Oyun sunucusu veya sayfası açılış kodunu verir → kısa ömürlü oyun bileti; kod **ikinci kez kullanılamaz** (veritabanında `used_at`) |
| `POST /api/game-center/sessions/:id/heartbeat` / `end` | Yalnız oturumun sahibi; bitmiş oturuma yazılamaz |
| `POST /api/game-center/sessions/:id/events` | Toplu, boyut ve hız sınırlı; `(session_id, seq)` tekil, tekrar gelen olay çift kayıt oluşturmaz |
| `POST /api/game-center/providers/:id/webhook` | HMAC imza + zaman penceresi + `event_id` tekilliği (mevcut sağlayıcı API desenine benzer, ama **Coin kapsamı yok**) |
| `GET/PUT /api/game-center/favorites` · `GET /history` | Yalnız kendi kaydı |
| `GET/POST/PUT /api/admin/game-center/*` | Mevcut panel rol sistemi + denetim kaydı; yayınlama adım adım doğrulama (`plugin_step_up` deseni) |

**Değişmez kural:** `game_center` modülü `activity_coins`, `game_wallet`, `users.coins`, `wallet_transactions`, Diamond, Fasulye ve WIP tablolarına **erişmez.** Bunu `legacy_cleanup_guard.test.js` gibi bir statik test zorlar (içe aktarma ve SQL taraması).

### 4.3 PostgreSQL (migration **138 önerisi**; yalnız izole test veritabanında denenecek, canlıya uygulanmayacak)

Gereksiz tablo üretmemek için sizin listenizden birleştirmeler yapıldı:

| Tablo | Amaç | Birleştirilen |
|---|---|---|
| `game_providers` | Sağlayıcı türü (`internal_html5`, `external`, `unity`), ad, sözleşme notu, **anahtar referansı** (anahtarın kendisi değil) | — |
| `games` | Kimlik, slug, çok dilli ad ve açıklama (`jsonb`), kategori, tür, motor, ikon ve kapak, açılış adresi, `allowed_origins text[]`, CSP, yön, oyuncu min/max, minimum uygulama sürümü, cihaz koşulu, ülke ve dil listesi, yaş sınırı, durum (`draft/test/published/disabled`), yayın yüzdesi, sıra, öne çıkarma, etiketler | `game_categories` → `games.category` + panelde sabit liste (kategori başına ek alan gerekmedikçe ayrı tablo yok) |
| `game_versions` | Her yayının değişmez anlık görüntüsü, yayınlayan, güvenlik incelemesi sonucu (`jsonb` kontrol listesi) | güvenlik incelemesi kaydı |
| `game_sessions` | Kullanıcı, oyun, sürüm, oda, açılış kodu özeti (`hash`), `used_at`, `expires_at`, `ended_at`, bitiş nedeni, uygulama sürümü | — |
| `game_events` | `(session_id, seq)` tekil; tür, yük (boyut sınırlı), zaman. Saklama süresi sınırlı (ör. 30 gün) | `game_provider_webhooks` → `source='webhook'` + `event_id` tekilliği |
| `game_results` | Yalnız sunucunun doğruladığı sonuç (çok oyunculu motor ya da imzalı sağlayıcı) | — |
| `game_favorites` | `(user_id, game_id)` | — |
| `game_daily_stats` | Günlük toplam: açılış, eşsiz oyuncu, ortalama yükleme süresi, hata, terk oranı | `game_analytics` (ham olaydan toplanır) |

Mevcut `activity_*` ve `game_plugins*` tablolarına **dokunulmaz.** Sağlayıcı anahtarı bugün `activity_items.app_secret` içinde düz metin; Game Center'da anahtar ortam değişkeni ya da şifreli sır deposunda tutulur, panel yalnız "ayarlandı / değiştir" gösterir.

### 4.4 Panel (`web/panel/src/modules/admin/game_center/`)

- Oyun listesi ve kaydı: sağlayıcı, motor, görsel yükleme, açılış adresi, izinli kökenler, aktif/pasif, sıra, kategori, öne çıkan, ülke ve dil, minimum sürüm, durum.
- Ortam ayrımı: **test** durumundaki oyunu yalnız test listesindeki kullanıcılar görür (mevcut `activity_access` deseni). **Yayında** olan herkese yüzdelik açılır.
- Zorunlu güvenlik inceleme listesi (bölüm 6.3); liste tamamlanmadan "Yayınla" düğmesi açılmaz.
- Sürüm geçmişi ve tek tıkla geri dönüş; acil kapatma düğmesi.
- İzleme: açılış sayısı, aktif oyuncu, ortalama yükleme süresi, terk oranı, sağlayıcı hata oranı, reddedilen köprü mesajları.
- Yetki: mevcut Owner / Admin / Yardımcı Admin matrisi. Yayınlama yetkisinin kimde olacağı **onayınıza bağlı** (K7).

---

## 5. Sağlayıcı seçenekleri ve lisans maliyetleri

| Seçenek | Ne verir | Maliyet *(doğrulanmış fiyat bulunamadı)* | Risk | Öneri |
|---|---|---|---|---|
| **A. Kendi oyunlarımız** (Ludo, TEK; ileride Domino, Carrom, kelime/çizim) | Tam kontrol; motor sunucuda; sesli odaya uyum | Lisans yok; geliştirme emeği + barındırma (mevcut Oracle) | Geliştirme süresi | **Faz 3'te ilk seçenek.** Ludo ve TEK zaten var. |
| **B. Açık lisanslı HTML5 oyunlar** (MIT / Apache vb.) | Hızlı tek oyunculu katalog | Lisans ücreti yok | Lisans uyumu (GPL/AGPL dikkat), kod denetimi, kalite | Her oyun ayrı lisans + güvenlik incelemesiyle |
| **C. HTML5 dağıtıcıları** (GameDistribution, GamePix, Playgama) | Yüzlerce hazır oyun | Çoğunlukla reklam geliri paylaşımı; uygulama içi gömme şartları sözleşmeye bağlı | Oyun içi reklam SDK'ları → kişisel veri ve mağaza beyanı; içerik kontrolü zayıf | Sözleşme görülmeden **önerilmez** |
| **D. Sesli oda mini oyun SDK'ları** (SUD vb.) | Sesli odaya hazır çok oyunculu oyunlar | Fiyat herkese açık değil, ücretli | Kapalı SDK uygulamaya girer (yerel kod olabilir), sağlayıcı kataloğunda kumar oyunları da bulunabilir | Ücretli: **onayınız olmadan entegre edilmez**; ancak teklif istenebilir |
| **E. Y8** | Web kataloğu ve hesap/skor API'si | Sözleşmeye bağlı gelir paylaşımı | Uygulama içi kullanım şartları belirsiz | Bilgi amaçlı |
| **F. Unity Web** | 3B / ağır oyunlar | Unity lisansı (fiyat doğrulanmadı) | Düşük donanımlı cihazlar desteklenmeyebilir *(RESMÎ)* | Faz 4+, yalnız ihtiyaç doğarsa |

---

## 6. Güvenlik ve mağaza uyumluluğu riskleri

### 6.1 Oyun türü sınıflandırması (Aşama 8)

| Sınıf | Örnek | Game Center'da |
|---|---|---|
| **S1 — Ücretsiz sosyal / beceri** | Ludo, Domino, Carrom, Jackaroo, kart oyunları, kelime, çizim, puzzle, arcade, **Coin'siz** balık ve refleks oyunu | **Uygun** |
| **S2 — Rastgele kozmetik ödül** (sandık, çark; Coin'le satın alınan) | "Sınırlı süreli sandık" | Finans alanına girer. Play kuralı: olasılıklar satın almadan önce gösterilmeli *(RESMÎ)*. **Game Center'a alınmaz.** |
| **S3 — Coin girişli beceri yarışması** | "Ödül havuzunu kazan" Ludo | Coin'e bağlı bahis sayılabilir. **Hukuki inceleme + açık işletme onayı olmadan yapılmaz.** |
| **S4 — Şans oyunu** (Coin yatır → rastgele sonuç → Coin) | Greedy Cat, slot, Crash, Lion or Tiger, Coin'li Fishing, şans çarkı | **Yasak.** Play "simulated gambling" ve sizin Aşama 8 kuralınız. |

### 6.2 Risk tablosu

| # | Risk | Ağırlık | Önlem |
|---|---|---|---|
| R1 | Sağlayıcı kataloğundan S4 oyun sızması (uzaktan eklendiği için mağaza incelemesinde görünmez) | Yüksek | Yayından önce zorunlu sınıflandırma ve inceleme; sağlayıcı sözleşmesine "S4 yok" maddesi; Coin kapsamı hiç yok |
| R2 | Oyunun genel oturum biletini alması | Yüksek | Ayrı köken + oyun biletine özel `aud` + `getToken` oyunlara kapalı |
| R3 | Kişisel bilginin adres satırıyla sağlayıcıya gitmesi (bugünkü Etkinlikler) | Orta | Game Center'da takma kimlik ve parça içinde kod; mevcut Etkinlikler **ayrı karar** (K6) |
| R4 | Süreç içinde çalışan oyun paketi kodu (bugünkü sistem) | Yüksek | Game Center kullanmaz; mevcut sistem için ayrı karar (K5) |
| R5 | Boş izin listesi (her https açılır) | Orta | Oyuna özel liste; boş liste = açılmaz |
| R6 | iframe üzerinden köprüye mesaj | Orta | CSP `frame-src 'none'`, `nonce` şartı |
| R7 | Oyun sesinin müzik çaları durdurması veya LiveKit ses yolunu bozması | Orta (doğrulanmadı) | Bölüm 8.3; cihaz testi şart |
| R8 | Apple 4.7 manifest ve mini oyun kuralları | Orta (iOS yayımlanıyorsa) | iOS durumu ve 4.7 tam metni Faz 2'de incelenecek |
| R9 | Yaş sınırı ve ülke kısıtı | Orta | Katalogda yaş ve ülke alanı; S3/S4 zaten yok |
| R10 | Sağlayıcı reklam SDK'sı ile veri toplanması | Orta | Reklamlı oyun yok ya da Play veri güvenliği beyanı güncellenmeden yayın yok |

### 6.3 Oyun yayın öncesi güvenlik inceleme listesi

1. Lisans belgesi ve kaynak (kimden, hangi lisans).
2. Sınıf (S1–S4), Coin, satın alma ve reklam var mı?
3. Yüklenen bütün kökenlerin listesi (geliştirici aracıyla ağ kaydı) → `allowed_origins`.
4. CSP; harici betik, iframe ve `eval` var mı?
5. Köprüde istediği komutlar.
6. Kişisel veri: ne alıyor, nereye gönderiyor?
7. Boyut ve ilk yükleme süresi (bölüm 8).
8. Yaş ve ülke uygunluğu.
9. Test kullanıcılarıyla en az bir gün "test" durumunda çalışmış olması.

---

## 7. Fazlara ayrılmış plan

| Faz | İçerik | Bitti sayılma koşulu |
|---|---|---|
| **Faz 1** (bu rapor) | Analiz, araştırma, mimari, maliyet | Rapor ✔ — **onayınızı bekliyor** |
| **Faz 2** | `game_center` backend modülü + migration 138 (yalnız test veritabanı) + panel modülü + Flutter Game Center ekranı, GameLauncher, SecureGameWebView. **Hepsi `gameCenterEnabled=false` arkasında.** Örnek olarak tek bir "test oyunu" (kendi yazdığımız, Coin'siz basit HTML5 sayfası). | Bölüm 9'daki 1–9 ve 13–14 numaralı testler CI'da yeşil; mimari şart testi yeşil |
| **Faz 3** | İlk gerçek oyunlar: Ludo ve TEK'in Launcher yolu (oda dışı) + 2–3 açık lisanslı tek oyunculu oyun (incelemeden geçmiş). Performans ölçümü. | 15 maddenin 1–9 ve 13–15'i; düşük donanımlı cihaz testi **sizin cihazınızda** |
| **Faz 4** | Sesli odada overlay, davet, oda sahibinin başlatması, yeniden bağlanma, oda kapanınca oturumun kapanması, genişletilmiş katalog | 10–12 numaralı testler cihazda |

Her faz ayrı commit'lerle ilerler ve geri alınabilir: bayrak kapalıyken davranış bugünküyle birebir aynıdır.

### 7.1 Faz 2'ye başlamadan önce onayınızı bekleyen kararlar

| # | Karar | Önerim |
|---|---|---|
| K1 | Şans oyunları (S4) ve Coin'li sandık (S2) Game Center dışında kalsın mı? | **Evet** |
| K2 | "Ödül havuzlu" Coin girişli oyunlar (S3) şimdilik kapsam dışı kalsın mı? | **Evet**, hukuki görüşe kadar |
| K3 | Game Center giriş noktası nerede olsun? (a) Sesli sekmesinin üstüne "Oyunlar" kısayolu, (b) 6. alt sekme, (c) yalnız oda menüsü | (a): mevcut 5 sekmelik düzen bozulmaz |
| K4 | Ayrı oyun alan adı (ör. `play.<alanadı>`): DNS ve TLS sertifikası gerekir; bu bir canlı altyapı işlemi | Faz 2 kodu hazırlanır, alan adı Faz 3'te onayınızla |
| K5 | Mevcut oyun paketi sistemi (sunucu kodu süreç içinde): olduğu gibi kalsın mı, güvenilmez paketlerin sunucu kodu kapatılsın mı? | Ayrı bir iş olarak "güvenilmez paket sunucu kodu çalışmaz" önerilir; **şimdi dokunulmadı** |
| K6 | Mevcut Etkinlikler'deki adres satırı yer tutucuları (`{name}`, `{avatar}`, `{uid}`, `{token}`) | Dokunulmadı; sağlayıcıları bozmamak için ayrı karar |
| K7 | Panelde oyunu yayınlama yetkisi: Admin mi, yalnız Owner mı? | Admin hazırlar, **Owner yayınlar** (finans modeliyle tutarlı) |
| K8 | Skor tablosu ve rozet (Coin'siz, finansal değeri olmayan) Faz 3'te olsun mu? | Evet; WIP, VIP ve Coin ile bağlantısız |
| K9 | Ücretli sağlayıcılardan (SUD vb.) yalnız **teklif** istenmesi | Sizin kararınız; entegrasyon yok |

---

## 8. İlk entegre edilecek oyunlar için teknik gereksinimler

### 8.1 Her oyun için zorunlu

| Konu | Gereksinim |
|---|---|
| Barındırma | Uygulama paketinde **değil.** Ayrı oyun alan adında ya da sağlayıcı sunucusunda, yalnız `https` |
| Açılış | Parçadaki (`#c=`) kodu sunucusu üzerinden değiştirir; kimlik için `GET /me` kullanır; adres satırında kişisel bilgi yoktur |
| Köprü | `TRGame.ready()`, `progress(0–100)`, `close()`, `error(code)`; `pause` / `resume` / `mute` olaylarını dinler |
| CSP | `default-src 'self'`; `frame-src 'none'`; `connect-src` yalnız kendi API'si ve WS adresi |
| Boyut ve süre *(hedef, ölçülmedi)* | İlk yükleme ≤ 3 MB sıkıştırılmış; orta seviye cihazda 4G'de etkileşime hazır olma ≤ 5 sn; büyük varlıklar aşamalı yüklenir |
| Bellek *(hedef)* | Düşük donanımlı cihazda (2–3 GB RAM) 30 dk oynamada çökme yok, bellek sürekli artmıyor |
| Ses | Varsayılan **sessiz başlar** (odada); ses düğmesi Launcher'da; mikrofon istemez |
| Çevrimdışı ve kopma | Bağlantı kopunca oyun durumunu korur, yeniden bağlanınca devam eder ya da temiz biter |
| Coin | **Yok.** Coin, bakiye ve satın alma çağrısı yok |

### 8.2 Oyun türüne göre (Aşama 4)

| Tür | Oyuncu | Eşleştirme | Senkron modeli | Sunucu | Motor |
|---|---|---|---|---|---|
| Tek oyunculu casual / arcade / refleks / Coin'siz balık | 1 | — | Yok | Statik barındırma | HTML5 (Canvas / WebGL) |
| Ludo, Domino (sıra tabanlı) | 2–4 | Oda içi davet ya da hızlı eşleştirme | Sunucu yetkili, olay tabanlı (WS) | Mevcut oyun motoru deseni (`games.service.js`) | HTML5 istemci + Node motoru |
| Kart oyunları (TEK vb.) | 2–9 (TEK) | Oda içi | Sunucu yetkili, gizli el sunucuda | Aynı | Aynı |
| Masa oyunları (Carrom) | 2–4 | Oda içi | Sunucu yetkili fizik ya da sıra sonucu doğrulama | Fizik sunucuda değilse hile riski | HTML5; fizik ağırsa Unity değerlendirilir |
| Canlı oda sosyal oyunları (çizim, kelime, yalancı) | 3–12 | Odadaki herkes | Sunucu yetkili turlar | Node + WS | HTML5 |
| Gerçek zamanlı çok oyunculu | 2+ | Hızlı eşleştirme | Düşük gecikmeli durum eşitleme | Ayrı oyun sunucusu süreci | Gerekirse Unity / native (Faz 4+) |

### 8.3 Sesli oda entegrasyonu (Faz 4 için hazırlık)

| Seçenek | Artı | Eksi |
|---|---|---|
| **Overlay** (oda ekranının üst %55–78'i, bugünkü `RoomTekDock` gibi) | Oda, sohbet ve koltuklar görünür; LiveKit ve müzik aynı ekranda; mevcut kanıtlanmış desen | Küçük alan; ağır oyunlar için yetersiz |
| **Ayrı ekran** (tam ekran rota) | Büyük oyunlar | Oda arka planda: LiveKit bağlantısı sürer, ama kullanıcı odayı görmez |

**Öneri:** Odada varsayılan **overlay** (mevcut desenin genelleştirilmesi). Tam ekran yalnız oda dışı Game Center'dan açılan oyunlarda.

**Ses kuralları:** Müzik çalara dokunulmaz; konuşmada müzik otomatik kısılmaz (mevcut politika); RNNoise yalnız mikrofonda kalır.

**Açık risk (ÇIKARIM, cihazda doğrulanmadı):** Android WebView'de HTML5 ses çalmaya başlayınca ses odağı isteyebilir. Bu durumda odanın müzik çaları odak kaybına tepki verip durabilir; LiveKit iletişim modundayken oyun sesi kulaklığa yönlenebilir ya da kısılabilir. Bluetooth (SCO / A2DP), hoparlör ve kablolu kulaklık senaryoları **fiziksel cihazda** test edilmeli. Bu yüzden oyunlar odada sessiz başlar.

---

## 9. Test ve kabul kriterleri (Aşama 10 → nasıl test edilecek)

| # | Kriter | Test türü | Nerede |
|---|---|---|---|
| 1 | Katalog doğru geliyor | Backend e2e (ülke, sürüm, yüzde süzgeci) | CI |
| 2 | Kartlar ve görseller yükleniyor | Flutter widget testi (sahte katalog) | CI |
| 3 | Açılış bileti doğru oluşuyor | Backend birim + e2e | CI |
| 4 | Süresi dolmuş ya da **ikinci kez** kullanılan bilet reddediliyor | Backend e2e | CI |
| 5 | Yetkisiz alan adı engelleniyor | Dart birim (`canLoadGame`) | CI |
| 6 | Kötü niyetli JS mesajı reddediliyor (yanlış köken, `nonce` yok, büyük, hızlı, bilinmeyen tür) | Dart birim (`BridgePolicy`) | CI |
| 7 | Oyun kapanınca oturum kapanıyor | Backend e2e + Flutter widget | CI |
| 8 | Ağ kesilince kontrollü toparlanıyor | Widget (sahte ağ) + **cihaz** | CI + cihaz |
| 9 | Arka plana geçince durum korunuyor | Widget (yaşam döngüsü) + **cihaz** | CI + cihaz |
| 10 | Çok oyunculu sıra senkron | Backend motor testleri (mevcut Ludo/TEK desenine benzer) | CI |
| 11 | LiveKit bağlantısı korunuyor | **Cihaz** (oyun açıkken konuşma) | Cihaz |
| 12 | Oyun sesi mikrofonu ve müziği bozmuyor | **Cihaz** (Bluetooth, hoparlör, kulaklık) | Cihaz |
| 13 | Panelden kapatılan oyun istemcide uygulanıyor | Backend e2e (katalog + yeni oturum reddi + açık oturumun kapanması) | CI |
| 14 | Oyun güncellenince eski sürüm kullanıcıları bozulmuyor | e2e (`min_app_version`, `game_versions` geri dönüş) | CI |
| 15 | Düşük donanımlı cihazda çökme ve bellek sorunu yok | **Cihaz** (30 dk, bellek ölçümü) | Cihaz |
| **16** | **Mimari şart:** oyun kodu uygulamada değil; oyun ekleme, güncelleme ve kaldırma uygulama derlemesi gerektirmiyor | CI statik testi: `mobile/assets` ve `lib` içinde oyun paketi ve oyuna özel ekran yok + e2e: panelden eklenen oyun yeni derleme olmadan katalogda | CI |

Cihaz gerektiren testler (8, 9, 11, 12, 15) bu ortamda yapılamaz. Bunlar sizin cihazınızda yapılmadan **tamamlandı olarak raporlanmayacak.**

---

## 10. Bu fazda yapılanlar ve yapılmayanlar

- **Yapıldı:**
  - Kod incelemesi: backend `games` modülü, mobil WebView ve köprü, oda içi oyun, panel ekranları, ilgili migration'lar.
  - Web araştırması (aşağıdaki kaynaklar).
  - Bu rapor.
- **Yapılmadı:**
  - Kod, migration, panel ya da uygulama değişikliği.
  - Lisans satın alma, ücretli SDK entegrasyonu.
  - Canlı veritabanına bağlanma, dağıtım.
- **Doğrulanamadı:**
  - Rakiplerin iç mimarisi.
  - YoHo'da Greedy Cat bulunup bulunmadığı.
  - BIGO ve MICO'nun oyun merkezi.
  - Playol.
  - Sağlayıcı fiyatları.
  - Apple 4.7'nin tam metni.
  - Canlıdaki `webviewAllowlist` değeri.

## Kaynaklar

- YoHo App Store: https://apps.apple.com/app/id1509635224 · Google Play geliştirici: https://play.google.com/store/apps/developer?id=YoHopz · AppBrain: https://www.appbrain.com/dev/YoHo+Studio/
- BIGO LIVE App Store: https://apps.apple.com/US/app/id1077137248
- TopTop (MICO WORLD): https://apps.apple.com/nl/app/id1475867504?l=nl
- TikTok Mini Games SDK: https://developers.tiktok.com/doc/mini-games-sdk-overview · HTML'den geçiş: https://developers.tiktok.com/docs/en/migrate-from-html-to-native-runtime · Teknik genel bakış: https://developers.tiktok.com/docs/en/mini-games-technical-overview
- Y8: https://www.y8.com/upload · https://docs.y8.com/docs/api · https://it.y8.com/revshare
- SUD (BytePlus RTC belgesi üzerinden): https://docs.byteplus.com/en/byteplus-rtc/docs/154572
- GameDistribution gömme: https://github.com/GameDistribution/gd-embed-game · GamePix / Xsolla: https://gamesbeat.com/?p=337967 · Playgama SSS (rakip kaynağı): https://playgama.com/blog/business-faqs/alternatives-to-gamedistribution-for-html5-distribution/
- Unity Web tarayıcı uyumluluğu: https://docs.unity3d.com/Manual/webgl-browsercompatibility.html · Yol haritası: https://activation.unity3d.com/roadmap/415-web-mobile-browser-support
- Google Play kumar politikası: https://support.google.com/googleplay/android-developer/answer/9877032 · Device and Network Abuse: https://support.google.com/googleplay/android-developer/answer/9888379 · Loot box olasılıkları: https://www.pocketgamer.biz/google-play-developers-must-now-disclose-loot-box-odds
- Android WebView köprü riski: https://developer.android.com/privacy-and-security/risks/insecure-webview-native-bridges · https://support.google.com/faqs/answer/9095419
- Apple 4.7 güncellemesi: https://developer.apple.com/news/?id=ey6d8onl · Mini Apps Partner Program: https://www.developer.apple.com/programs/mini-apps-partner/
- 7258 sayılı Kanun (ikincil kaynak, birincil metin mevzuat.gov.tr'de doğrulanmalı): https://www.hukukihaber.net/yasa-disi-bahis-oynatma-bahis-oynanmasina-aracilik-etme-ve-bahis-oynama-kabahati-7258
