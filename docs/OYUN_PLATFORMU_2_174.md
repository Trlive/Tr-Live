# TR Live v2.174.0 — HTML5 oyun platformu ve güvenli WebView: denetim ve teslim raporu

Tarih: 2026-12-12 · Dal: `ccr-80e047e0-denetim` (aynı commit `ccr-80e047e0-r0c4op` dalında da)

Bu çalışma sıfırdan yazım değildir. Mevcut üç oyun yolu, Ludo/TEK ve Game Center korunmuştur. Kaynak kod incelendi,
**kanıtlanan** güvenlik eksikleri düzeltildi. Canlı sunucuya, canlı veritabanına, canlı oyun paketlerine, kullanıcılara ve
bakiyelere dokunulmadı. Hiçbir migration canlıda çalıştırılmadı; bu sürümde yeni migration da yok.
**Gerçek cihazda hiçbir madde doğrulanmadı** (bkz. bölüm 14).

---

## 1. Mevcut oyun mimarisinin tespiti

Uygulamada dört ayrı oyun yolu var:

| Yol | İçerik nerede | Nasıl sunulur | Uygulamada nasıl açılır | Oturum bilgisi |
|---|---|---|---|---|
| **A. Etkinlik ZIP oyunu** (`activity_games`) | Veritabanı: `activity_game_files` (bytea), sürüm numaralı | Ana API: `/games/<etkinlik>/v<N>/` | `ExternalWebView` (alt pencere ya da tam ekran) | Yalnız o etkinliğe özel 2 saatlik HMAC oyun bileti (adreste) |
| **B. Eski "Etkinlik" paketi** (`game_plugins`) | Veritabanı: `game_plugin_files` | Ana API: `/g/<paket>/` | `ExternalWebView` | Aynı oyun bileti |
| **C. Game Center** (dış sağlayıcı / iç HTML5) | Sağlayıcının kendi sunucusu (`entry_url`, `allowed_origins`) | Sağlayıcı | `GcLauncherScreen` | 60 sn tek kullanımlık kod → 15 dk oyun bileti; takma kimlik (pid) |
| **D. Ludo / TEK** (birinci taraf) | Depo: `backend/src/pages/ludo.html`, `tek.html` | Ana API: `/room-game/...` | `RoomTekDock` / `AppWebViewModal` | **Tam oturum bileti** (`getToken`) — bkz. bölüm 6 |

Diğer bileşenler:
- Flutter WebView: `webview_flutter` 4.14.1 (`_android` 4.14.1, `_wkwebview` 3.27.2). Yükseltilmedi.
- Pencere ve köprü kararları tek yerde: `mobile/lib/hybrid/webview/navigation_policy.dart` (`WebViewPolicy`) ve
  `mobile/lib/hybrid/js_bridge/bridge_policy.dart` (`BridgePolicy`).
- Oyun sayfası → sunucu: `/api/activity-play/:id/me` yalnız okuma yapar (oyuncu adı, avatar, bakiye); Coin hareketi yok.
- Sağlayıcı → sunucu: `/api/activity-provider/...` HMAC imzalı, ±5 dk, `orderId` ile tekrar koruması.
  Game Center için `/api/game-center/providers/...` HMAC imzalı, `eventId` ile tekrar koruması.
- Panel: Etkinlikler (A), Oyun paketleri (B), Game Center (C).

## 2. Eski Etkinlik ZIP sisteminin güvenlik durumu

### Bulunan ve düzeltilen açıklar (kaynak koddan kanıtlı)

| # | Açık | Önce | Şimdi |
|---|---|---|---|
| G1 | Paketin `db.sql` dosyası | Her yüklemede **uygulamanın veritabanı rolüyle** çalıştırılıyordu (keyfi SQL) | Hiç çalıştırılmaz; denetim kaydına `hasDbSql`, `dbSqlRun:false` yazılır |
| G2 | Paketin sunucu kodu (`server`) | "Tam erişim" verilen paketin kodu **ana API sürecine** `import` ediliyor, ham `query`/`tx` ve Coin cüzdanı veriliyordu; güven işareti içerik değişse de kalıyordu | Sunucu kodu hiçbir koşulda çalıştırılmaz. Sunucu kodlu paketin sayfası sunulmaz (oyuncu kartı görmez); panel nedenini gösterir. Her yüklemede `trusted = FALSE`. "Tam erişim ver" 409 ile reddedilir (kaldırmak serbest). Paket API'si (`/api/g/*`) her zaman 404 |
| G3 | ZIP bombası | Bildirilen boyuta güveniliyordu; 1 KB görünen kayıt GB'larca açılabiliyordu | Açma, bildirilen boyutla sınırlı (`maxOutputLength`); kayıt başına ve toplam sınır; boyut tutarsızlığı reddedilir |
| G3b | Symlink, şifreli kayıt, ZIP64, yinelenen ad | Denetlenmiyordu | Reddedilir |
| G5 | Paket kurulumunda otomatik yayın | Paket, açık (yayında) bir etkinlik kartı oluşturuyordu | Kart **kapalı (taslak)** başlar; yönetici açar |
| G6 | Paketin kendi CSP'si | Manifestteki `csp` aynen uygulanıyordu (`script-src *` dahil) | Yok sayılır; tek oyun CSP'si (`frame-src 'none'`, `object-src 'none'`, `connect-src 'self'`, `form-action 'none'`, `frame-ancestors 'none'`) |
| G4 | Aynı köken | Oyun dosyaları API ve yönetim paneliyle aynı adresteydi | Ayrı oyun kökeni (bölüm 8) |
| G7 | Etkinlik ZIP oyununda kayıt yok | Kim, hangi dosyayı yükledi bilinmiyordu | Yükleme ve silme **SHA-256** ve yükleyenle `game_plugin_audit` tablosuna yazılır (`plugin_id = 'activity:<id>'`, aynı işlem içinde). Yeni tablo ya da migration yok |

Önceden de vardı ve korundu: yol temizleme (`../`, mutlak yol, `\`, NUL, gizli dosya), dosya türü izin listesi,
dosya sayısı ve boyut sınırları, 2FA ile paket yükleme (`X-Totp-Code`), sürüm numaralı ve değişmez oyun adresleri.

### Ana API sürecinde kod çalıştırma

`plugins.service.js` içinde artık dinamik `import`, `pathToFileURL`, `eval`, `vm`, `require` ve ham SQL yok; birim testi
(`plugin_untrusted_server.test.js`) kaynak kodu tarayarak bunu zorunlu kılıyor. Oyun ZIP'leri yalnız statik web içeriğidir.

### Canlıyı etkileyen sonuç (önemli)

Canlı veritabanında **sunucu kodu olan** eski paket varsa, bu sürümle o paketin sayfası açılmaz ve kartı oyuncuya
görünmez. Paket **silinmez**; dosyaları denetim için durur. Canlıda hangi paketlerin etkileneceğini görmek için
(salt okuma) şu sorgu yeterli:

```sql
SELECT id, name, version, enabled, trusted, manifest->>'server' AS sunucu_kodu
  FROM game_plugins ORDER BY id;
```

`sunucu_kodu` dolu olan paketin oyunu ayrı oyun sunucusuna taşınıp Game Center sağlayıcısı olarak bağlanmalıdır
(`docs/KING_KEDI_GAME_CENTER.md`). Bu sorgu canlıda çalıştırılmadı.

## 3. King ve Kedi paketlerinin gerçek konumu

- **Kaynak kodları bu depoda yok.** Depodaki oyun sunucusu iskeletinde (`backend/game_host/`) yalnız sağlayıcı kiti
  (`provider_kit.js`) ve örnek bir oyun (`public/games/refleks/v1`) var.
- Belgelere göre (`docs/KING_KEDI_GAME_CENTER.md`, CHANGES v2.165–2.169) King ve Kedi iki biçimde bulunmuş olabilir:
  1. Eski "Etkinlik" paketi olarak canlı veritabanında (`game_plugins` / `game_plugin_files`; CHANGES'te geçen
     `Cannot GET /g/kedi/` hatası `kedi` adlı bir paketin varlığını gösteriyor).
  2. Ayrı oyun sunucusunda, Game Center sağlayıcısı olarak (`entry_url`, HMAC imzalı sonuç).
- **Canlı veritabanına erişilmedi.** Paketlerin içeriği görülmeden yeniden yazılmadı ve yeni King/Kedi üretilmedi.
- Paketlerin yerini belirlemek için (salt okuma):

```sql
SELECT id, title, link_url, enabled FROM activity_items
 WHERE title ILIKE '%king%' OR title ILIKE '%kedi%' OR link_url LIKE '%/g/%' OR link_url LIKE '%/games/%';
SELECT id, title, provider_id, entry_url, status FROM gc_games WHERE title ILIKE '%king%' OR title ILIKE '%kedi%';
SELECT id, name, version, files, bytes, sha256, manifest->>'server' AS sunucu_kodu FROM game_plugins;
```

- **Dışa aktarma gereksinimi:** paket King/Kedi'nin oyun mantığını sunucu kodunda taşıyorsa (oyun sonucunu veya Coin'i
  sunucu belirliyorsa), bu kod artık ana API'de çalışmayacağı için oyun ayrı oyun sunucusuna taşınmalıdır. Bunun için
  paketin `server/` dosyalarının canlıdan dışa aktarılması gerekir; bu iş canlı erişim isteyen ayrı bir adımdır.

## 4. Game Center ve Etkinlik sistemlerinin ortak mimari durumu

Hedef mimari **Game Center**'dır. Tam yaşam döngüsü yalnız orada var:

| Adım | Game Center | Etkinlik ZIP (A) | Eski paket (B) |
|---|---|---|---|
| Taslak | ✅ | ❌ (yükleme anında yayında) | ✅ kart kapalı başlar (yeni) |
| Paket doğrulama | Kural denetimi (`rules.publishErrors`) | ✅ ZIP denetimi | ✅ ZIP denetimi |
| Önizleme | ✅ | ❌ | ❌ |
| Yetki / onay | ✅ yayın **yalnız owner** | Yönetici (`admin`) | Yönetici + 2FA |
| Sürüm | ✅ | ✅ sürüm numarası (eskiler silinir) | Tek sürüm |
| Geri alma | ✅ owner | ❌ | ❌ |
| Denetim kaydı | ✅ | ✅ SHA-256 (yeni) | ✅ SHA-256 |

- Mevcut **tek OWNER** yetkisi korundu. Yönetim ya da bayi rollerine yeni yetki verilmedi.
- Etkinlik ve paket sistemlerine yayın onayı ve geri alma **eklenmedi**: panel akışı değişirdi ve bu sürümün kapsamı
  güvenlik düzeltmeleridir. **Öneri:** yeni oyunlar Game Center'dan yayınlansın; A ve B yalnız mevcut içerik için sürsün.
- Eski Etkinlik paketleri silinmedi ya da toplu kapatılmadı. Yalnız sunucu kodu çalışmayan paketler oyuncuya görünmüyor
  (bölüm 2).
- Ludo ve TEK sistemlerine dokunulmadı.

## 5. WebView güvenlik ayarları

| Pencere | Kullanım | Yüklenebilen adres | Oturum bileti | İzinler (kamera/mikrofon/konum) |
|---|---|---|---|---|
| `AppWebViewModal` | Oda etkinlikleri, bayi sayfası | Yalnız kendi sayfalarımız; `/g/` ve `/games/` **hariç (yeni)** | Var (`getToken`) | Varsayılan |
| `RoomTekDock` | Ludo / TEK | Aynı kural | Var | Varsayılan |
| `ExternalWebView` | Etkinlik oyunları (A, B) | https; kendi kökenimiz, oyun kökeni, oyunun kendi kökenleri; izin listesi doluysa listedekiler | **Yok** | **Hepsi reddedilir (yeni)** |
| `GcLauncherScreen` | Game Center | Oyunun `allowedOrigins` listesi | Yok (tek kullanımlık kod) | Hepsi reddedilir |

Bu sürümde değişenler:

- **Oyun dosyaları kendi sayfamız sayılmaz.** `/g/` ve `/games/` kendi sunucumuzdan gelse de bizim yazmadığımız koddur.
  Oturum bileti verilen pencerede açılamaz. Köprüde yalnız `close` komutunu kullanabilir.
- **Oyun penceresi başka siteye geçemez.** Oyun açıldıktan sonra üst sayfa yalnız şu adreslere gidebilir: oyunun kendi
  kökenleri (açılış adresi ve ilk yüklemedeki yönlendirmeler), kendi kökenimiz ve oyun kökenimiz. Başka bir https adresi,
  izin listesi boş olsa bile **telefonun tarayıcısında** açılır. Panelden yüklenen oyunlara yönlendirme payı da verilmez.
- `http` hiçbir pencerede yüklenmez (önceden de böyleydi).
- `tel:`, `intent:` gibi diğer şemalar telefona devredilir (önceden de böyleydi).

**İndirme ve dosya erişimi:** `webview_flutter_android` indirmeleri ayrı bir dosya yazımı olarak değil, gezinme isteği
olarak ele alıyor (`DownloadListener` → `_handleNavigation`). Bu yüzden ortak depolamaya dosya yazılmaz; kural kaynak
kodda doğrulandı, cihazda doğrulanmadı. Eklenti dosya erişimini yalnız `loadFile` için açıyor; uygulama `loadFile`
kullanmıyor. Android 11 ve üstünde `allowFileAccess` varsayılan olarak kapalı. Daha eski sürümlerde açık olabilir; https
sayfası `file://` okuyamaz. Bunu açıkça kapatmak için `webview_flutter_android` doğrudan bağımlılık olarak eklenmeliydi.
Bağımlılık eklenmedi; kalan risk düşük.

**`addJavascriptInterface`:** Flutter `addJavaScriptChannel` bu arayüzü kullanıyor ve kanal sayfadaki tüm çerçevelere
açık. Risk şöyle sınırlandı: oyun penceresinin kanalı yalnız `close` yapabiliyor, Game Center kanalı oturuma özel bir
nonce istiyor ve her pencerede ileti boyutu sınırlı. AndroidX `WebMessageListener` köken sınırlaması sağlar ama
`webview_flutter` bunu sunmuyor; kullanmak yerel (native) kod ister. Eklenmedi.

## 6. JS Bridge yetkileri ve güvenlik testleri

| Köken | İzinli komutlar |
|---|---|
| Kendi sayfalarımız (oyun dosyaları hariç) | `getToken`, `refreshBalance`, `close`, `open`, `openActivity`, `openExternal` |
| Oyun dosyaları (`/g/`, `/games/`), oyun kökeni, dış sayfalar | `close` |
| Game Center (`TRGameCenter`) | `ready`, `progress`, `haptic`, `close`, `error`; açılışta üretilen nonce zorunlu; en çok 4096 bayt |

- `TrLiveBridge` iletisi: komut adı en çok 40 karakter, ileti en çok 64 KB; izin kararı ve reddedilen çağrıların kaydı
  `BridgePolicy`'de tek yerde. İstek kimliği, tekrar ve hız sınırı oyun sayfaları için **eklenmedi**: oyun sayfasının
  çağırabildiği tek komut `close`; durumsuz ve tekrarı zararsız. Oturum ve oyun kimliği eşleşmesi, süre ve tekrar
  koruması para ya da sonuç taşıyan **sunucu** çağrılarında (oyun bileti, imzalı sağlayıcı istekleri, `orderId` /
  `eventId`) uygulanıyor.
- Hiçbir komut para hareketi yapmaz; `refreshBalance` yalnız sunucudan bakiyeyi yeniden okur.
- Coin işlemlerini yalnız sunucu yapar: sağlayıcı ↔ API imzalı, tekrar korumalı.
- Oyun JavaScript'ine tam oturum bileti verilmez; etkinliğe özel kısa ömürlü bilet verilir.
- **Bilinen sınır:** Ludo ve TEK sayfaları (birinci taraf, depodaki kod) tam oturum biletini alıyor. Bu sayfalar
  panelden yüklenmez ve değiştirilmedi. İleride oyuna özel bilete geçmeleri önerilir.
- Testler: `mobile/test/webview_game_origin_test.dart` (5 test) — oyun dosyası ve oyun kökeni bilet alamaz; köprüde yalnız
  `close`; yapılandırmadan oyun kökeni yalnız https olarak okunur; oyun penceresi başka siteye geçemez.

## 7. Oyun dosyalarının cihaz depolama davranışı

- Uygulama oyun ZIP'i indirmez, açmaz, ortak depolamaya (Downloads/Documents/Pictures) yazmaz. Oyunlar uzaktan HTTPS ile
  yüklenir.
- WebView kendi HTTP önbelleğini uygulamanın **iç** veri klasöründe tutar; dosya yöneticisinde görünmez. Bu kaynak koda ve
  Android'in belgelenmiş davranışına dayanıyor; **cihazda ölçülmedi**. Kaynakların yalnız RAM'de kaldığı iddia edilmez.
- Sunucunun önbellek politikası:

| İçerik | Cache-Control |
|---|---|
| Sürüm numaralı ZIP oyun dosyaları (`/games/<id>/v<N>/…`, HTML dışı) | `public, max-age=31536000, immutable` |
| Oyun HTML'i | `no-store` |
| Eski paket dosyaları (`/g/…`) | `no-cache` |
| API (`/api/*`) | `no-store` |
| Ana adresten oyun kökenine yönlendirme | `no-store` |

- Oyundan çıkışta WebView önbelleğinin topluca silinmesi **eklenmedi**: her açılışta oyun yeniden indirilirdi ve kişiye
  özel veri zaten önbelleğe girmiyor (API `no-store`).
- Uygulamanın depolama göstergesini gizleyen ya da yanıltan bir işlem yok.
- iOS `WKWebsiteDataStore.nonPersistent()`: `webview_flutter_wkwebview` 3.27.2 bu ayarı sunmuyor (oluşturma
  parametreleri yalnız medya, satır içi oynatma, uygulamaya bağlı alan ve pencere açma). iOS'ta kullanmak yerel kod ister.
  iOS derlemesi bu çalışmada yapılmadı.
- İçerik koruma: istemciye gönderilen ve tarayıcıda çalışan kod güçlü bir saldırgandan tamamen gizlenemez. Gömülü ortak
  şifreleme anahtarı ya da uzun ömürlü sır oluşturulmadı. Bütünlük ve köken: sürüm numaralı adresler, SHA-256 kayıtları,
  kısa ömürlü bilet, ayrı köken.

## 8. CDN ve statik içerik mimarisi

- **Ayrı oyun kökeni (yeni):** Kurulum betiği `oyun.<sunucu-sslip>` adresini Caddy'ye ekler. LiveKit'in `lk.<sslip>`
  adresiyle aynı yöntemdir; sertifikayı Caddy alır.
  - Bu adres yalnız `/g/*`, `/games/*` ve `/api/activity-play/*` yollarını uygulamaya geçirir; diğer her yol **404**.
  - Uygulama aynı ayrımı ikinci kez yapar (`backend/src/shared/game_origin.js`): oyun adresinde panel, API ve yüklemeler
    yok; ana adrese gelen oyun dosyası isteği oyun adresine yönlenir (eski, mutlak adresli bağlantılar da).
  - Açılış adresindeki `{base}` yalnız bizim oyun dosyalarımız için oyun kökeniyle doldurulur. Avatar ve oda sayfaları
    API adresinde kalır.
  - `/api/app/config` artık `gameOrigin` alanını da döndürür. Uygulama bu adresi oyun penceresinde açar ama asla kendi
    kökeni saymaz.
  - Sunucudaki `/opt/trlive/env/extra.env` dosyasına `GAME_DOMAIN=oyun.alanadi.com` yazılırsa o adres kullanılır (DNS
    kaydı gerekir). `GAME_DOMAIN=off` yazılırsa ayrı köken kapanır ve davranış eskisine döner. Sunucu panelinin ayar
    ekranında bu alan **yok**: satırı eklemek terminal gerektirir. Sonra panelde "Kaydet" ayarı uygular (panel bu satırı korur).
  - Yeni sunucu, ücretli CDN ya da yeni servis yok.
- Oyun dosyaları hâlâ PostgreSQL'de (bytea) duruyor. Nesne depolamaya taşıma, canlı veri taşıması gerektirdiği için
  yapılmadı. Sürüm numaralı dosyalar tarayıcıda bir yıl önbellekte kaldığı için tekrar indirme ve veritabanı yükü düşük.

## 9. Oyunların sesli oda ile çalışma durumu

- Oyun penceresi odanın üstünde alt pencere olarak açılır. Oda ekranı ve LiveKit bağlantısı arkada sürer; kod yolu
  değişmedi, ikinci RTC bağlantısı yok.
- Oyun penceresi kamera, mikrofon ve konum izinlerini **reddeder (yeni)**. Oyun odanın mikrofonunu isteyemez.
- Ses odağı, yankı giderme ve mikrofon davranışına dokunulmadı.
- 20 kişilik odada oyun açıkken bellek, işlemci ve ses kesintisi **ölçülmedi** (bölüm 14).

## 10. Oyun backend ve finans güvenliği

- İstemci JavaScript'i sonuç, ödül, bakiye ya da yetki belirleyemez. `/api/activity-play` yalnız okuma yapar.
- Coin hareketi yalnız sunucuda ve mevcut finans yolundan yapılır: sağlayıcı imzalı istekleri → `activity_coins` /
  Game Center `coin_adapter` → tek `users.coins`. İdempotency (`orderId` / `eventId`), ±300 sn zaman penceresi, HMAC.
- Bu sürümde: eski paketlere verilen `CoinWallet` ve ham SQL erişimi kaldırıldı (bölüm 2). Yeni Coin ya da cüzdan akışı,
  yeni finans kuralı yok. Coin, Diamond, Hil Coin, Fasulye, kazanç, ajans ve bayi kodlarına dokunulmadı.
- King ve Kedi ortak turu: tur otoritesi oyun sunucusu, Coin otoritesi TR Live API'dir. Sıralama imzalı gelir; ödül
  tutarı gönderilmez; tur bir kez kapanır. Kurallar `docs/KING_KEDI_GAME_CENTER.md` içinde ve sunucuda zorunlu. Şansa
  dayalı Coin havuzu kodda kapalı.

## 11. Performans testleri

Bu çalışmada **performans ölçümü yapılmadı**: ilk açılış, ilk ekran, RAM, CPU/GPU, kare hızı ve zayıf ağ ölçülmedi.
Masaüstünde ya da emülatörde yapılacak bir ölçüm telefon sonucu yerine geçmez. Bu ölçümler cihaz testi listesinde.

Kod incelemesinden çıkan, ölçülmemiş beklentiler:
- Ayrı köken ilk açılışta bir DNS ve TLS bağlantısı ekler (aynı sunucu, aynı IP).
- Sürüm numaralı dosyalar bir yıl önbellekte kalır; ikinci açılışta yalnız HTML indirilir.
- Ana adresteki eski mutlak bağlantılar bir yönlendirme (302) daha yapar.

## 12. Mağaza uyumluluğu: tespit edilen eksikler

Güncel kaynaklar bu çalışmada yeniden kontrol edildi (aşağıdaki bağlantılar).

- **Google Play (Device and Network Abuse):** WebView içindeki JavaScript, indirilen çalıştırılabilir kod yasağından
  muaftır. Ancak JavaScript arayüzü eklenmiş bir WebView güvenilmeyen ya da doğrulanmamış adresleri yüklerse ihlal sayılır.
  Bu sürümde oyun penceresi başka siteye geçemiyor, oyun dosyaları bilet alamıyor ve köprü `close` ile sınırlı. Uygulama
  APK, DEX, JAR ya da SO indirmiyor.
- **Apple 4.7:**
  - Mini oyunlar HTML5 olmalı.
  - Yerel API'ler izinsiz açılmamalı (4.7.2): oyunlara izin verilmiyor.
  - Veri ve izinler her seferinde açık onay olmadan paylaşılmamalı (4.7.3).
  - Sunulan yazılımın dizini ve evrensel bağlantıları verilmeli (4.7.4).
  - Yaş sınırını aşan içerik için bildirme ve yaş kısıtlama düzeni bulunmalı.
- **Eksikler:**
  1. Etkinlik ve paket oyunlarında (A, B) oyun başına yaş sınıfı, içerik bildirme ve engelleme yok. Game Center'da uygunluk
     kaydı var.
  2. iOS için 4.7.4 dizini ve evrensel bağlantılar yok.
  3. iOS derlemesi bu çalışmada yapılmadı.
  4. Coin girişli oyunlar için hukuki ve mağaza uygunluğu ayrıca değerlendirilmelidir. Şansa dayalı Coin havuzu kodda
     zaten kapalı.

Kaynaklar: [Apple App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/) ·
[Apple 4.7 güncellemesi](https://developer.apple.com/news/?id=ey6d8onl) ·
[Mini Apps Partner Program](https://developer.apple.com/programs/mini-apps-partner/) ·
[Play: Device and Network Abuse](https://support.google.com/googleplay/android-developer/answer/16559646?hl=en) ·
[Play: JavaScript arayüzü düzeltmesi](https://support.google.com/googleplay/android-developer/answer/10768383?hl=en)

## 13. Değiştirilen dosyalar ve migration bilgisi

Migration: **yok** (yeni tablo ya da sütun yok; ZIP oyun kaydı mevcut `game_plugin_audit` tablosunu kullanıyor).
Migration 143 ve 144 bu çalışmada canlıya uygulanmadı.

| Dosya | Değişiklik |
|---|---|
| `backend/src/modules/assets/asset_packs.service.js` | ZIP okuyucu: bomba, symlink, şifreli kayıt, ZIP64, yinelenen ad, sınırlar |
| `backend/src/modules/games/plugins.service.js` | Yalnız statik içerik; sunucu kodu ve `db.sql` çalışmaz; güven sıfırlanır; kart taslak; tek CSP |
| `backend/src/modules/games/activity_games.service.js` | Ortak `GAME_CSP`; ZIP sınırları; yükleme/silme denetim kaydı + SHA-256 |
| `backend/src/modules/games/activities.routes.js` | Ortak CSP; `{base}` oyun kökeni; denetimde yükleyen |
| `backend/src/modules/game_center/game_center.routes.js` | `{base}` oyun kökeni |
| `backend/src/modules/system/system.routes.js` | `/api/app/config` → `gameOrigin` |
| `backend/src/shared/game_origin.js` (yeni) | Oyun kökeni doğrulama, bağlantı tabanı, makineye göre ayırma |
| `backend/src/app.js` | `gameHostGuard()` |
| `backend/src/shared/i18n/messages.en.json` | 2 yeni mesajın İngilizcesi |
| `deploy/oracle/install.sh` | `oyun.<sslip>` Caddy bloğu, `GAME_DOMAIN`, `GAME_BASE_URL` |
| `web/panel/src/modules/admin/game_packages/plugins.tsx` | "Tam erişim ver" kaldırıldı; yalnız statik paket açıklaması |
| `mobile/lib/hybrid/webview/navigation_policy.dart` | Oyun kökeni, oyun dosyası ayrımı, oyun penceresi gezinme kuralı |
| `mobile/lib/hybrid/js_bridge/bridge_policy.dart` | Oyun dosyaları yalnız `close` |
| `mobile/lib/widgets/external_webview.dart` | İzinler reddedilir; üst sayfa oyunun kökenlerinde kalır |
| Testler | `backend/test/zip_safety.test.js`, `game_origin.test.js`, `deploy_game_host.test.js` (yeni), `plugin_untrusted_server.test.js` (sıkılaştırıldı), `backend/e2e/api.e2e.js` (yeni senaryo), `mobile/test/webview_game_origin_test.dart` (yeni) |
| Sürüm | 2.174.0+166 (`mobile/pubspec.yaml`, `mobile/lib/version.dart`, `backend/package.json`), `CHANGES.md` |

## 14. Gerçek cihazda doğrulanması gereken maddeler

Hiçbiri cihazda doğrulanmadı.

1. Sunucu güncellendikten sonra `https://oyun.<sunucu>/g/<paket>/` açılıyor mu (sertifika alındı mı)? Ana adresteki
   `/g/...` oyun adresine yönleniyor mu?
2. Etkinlikler → King, Kedi ve diğer kartlar: açılıyor mu, oyuncu adı ve bakiye görünüyor mu?
3. Eski sunucu kodlu paket varsa: kartı görünmüyor mu, panelde nedeni yazıyor mu?
4. Oyun içinden başka bir siteye bağlantı: telefonun tarayıcısında mı açılıyor?
5. Oyun mikrofon ya da kamera isterse: izin ekranı çıkmadan reddediliyor mu?
6. Odadayken oyun açma ve kapatma: oda sesi kesiliyor mu, mikrofon aç/kapa çalışıyor mu?
7. Android geri tuşu, uygulamayı arka plana alma, bağlantı kopması: oyun penceresi ve oda düzgün davranıyor mu?
8. 20 kişilik odada oyun açıkken 15–30 dk: ısınma, pil, ses kesintisi, uygulama kapanması.
9. Dosya yöneticisinde oyun dosyası görünüyor mu (görünmemeli)?
10. Ludo ve TEK: değişmeden çalışıyor mu?

## 15. Dal ve HEAD

Commit'ler ve son HEAD için teslim mesajına bakın. Aynı commit iki dalda da: `ccr-80e047e0-denetim`, `ccr-80e047e0-r0c4op`.

| Commit | İçerik |
|---|---|
| `02348d9` | Oyun paketleri: yalnız statik içerik, ZIP okuyucu sınırları, taslak kart |
| `42cdab3` | Ayrı oyun kökeni, oyun penceresi kuralları, ZIP oyun denetim kaydı |
| (son) | Rapor, sürüm 2.174.0, CHANGES |

## 16. Test ve CI sonuçları

Yerel (bu ortamda, PostgreSQL 16):

| Takım | Sonuç |
|---|---|
| Sunucu birim testleri (`npm test`) | İlk çalıştırma 732 test: 714 geçti, 4 kaldı, 14 atlandı (önceden de atlanan). Kalan 4 test: 2 mesajın İngilizcesi eksikti ve `system → games` modül bağımlılığı vardı. Testler gevşetilmedi, kod düzeltildi; 4 testin dosyaları yeniden çalıştırıldı: 17/17 geçti |
| Sunucu denetimi (`npm run check`) | Geçti |
| Uçtan uca (`npm run test:e2e`) | 75 test: 73 geçti, 0 kaldı, 2 atlandı (yalnız `E2E_DB_ROLES=1` ile çalışanlar) |
| Uçtan uca hedefli (denetim kaydı eklendikten sonra) | `sağlık ve kayıt/giriş` + `oyun paketi (v2.174.0)`: 2/2 geçti |
| Flutter hedefli | `webview_game_origin_test.dart`: 5/5 geçti. `flutter analyze` (değişen dosyalar): yeni uyarı yok (öncekiyle aynı 4 bilgi notu) |
| Panel | `tsc --noEmit` geçti; değişen dosyada eslint temiz |

CI ilk çalıştırma (`ece80a7`): Backend iki dalda da **kaldı**. Testler çalışmadan önceki statik denetim
(`npm run check`) uçtan uca testteki `api('GET', '/api/g/…')` çağrısını "sunucuda olmayan adres" diye işaretledi. Test o
adresin bilerek kapalı olduğunu (404) doğruluyordu. Düzeltme: çağrı, bir üst satırdaki gibi doğrudan `fetch` ile yapılıyor;
404 beklentisi aynen duruyor, test gevşetilmedi. Hatanın nedeni: `npm run check`'i bu satırı eklemeden önce çalıştırmıştım.
Düzeltmeden sonra yerelde `npm run check` temiz, hedefli uçtan uca 2/2 geçti.

CI son sonuç (`852cb5d`, iki dalda da aynı):

| İş akışı | Sonuç | Ayrıntı |
|---|---|---|
| Backend | ✅ geçti | Birim (Node 20 ve 22): 732 test, 709 geçti, 0 kaldı, 23 atlandı (CI'da veritabanı gerektirenler; aşağıdaki adımda çalışıyor). Uçtan uca: 75 test, 73 geçti, 0 kaldı, 2 atlandı. Gerçek PostgreSQL 18.7 adımı: 23/23 geçti. Migration provaları geçti. [denetim](https://github.com/Trlive/Tr-Live/actions/runs/48990613071) · [r0c4op](https://github.com/Trlive/Tr-Live/actions/runs/48990615272) |
| Mobile | ✅ geçti | analyze ve Flutter testleri. [denetim](https://github.com/Trlive/Tr-Live/actions/runs/48990613074) · [r0c4op](https://github.com/Trlive/Tr-Live/actions/runs/48990615286) |
| Voice Engine | ✅ geçti (`ece80a7`; bu iş akışının izlediği dosyalar sonra değişmedi) | [denetim](https://github.com/Trlive/Tr-Live/actions/runs/48990385355) · [r0c4op](https://github.com/Trlive/Tr-Live/actions/runs/48990388232) |
| APK (resmî imzalı, yalnız indirme) | Anahtar kontrolü geçti; derleme **atlandı** (resmî anahtar yok) | [denetim](https://github.com/Trlive/Tr-Live/actions/runs/48990385358) |

APK: Resmî imza anahtarı yok. Depoda `.github/signing/upload.jks.enc` dosyası bulunmuyor ve `KEYSTORE_PASSWORD` gizli
değeri boş; "APK (resmî imzalı, yalnız indirme)" iş akışı bu yüzden derlemeyi atlıyor. Hata ayıklama (debug) imzalı APK
nihai sürüm olarak sunulmadı.
