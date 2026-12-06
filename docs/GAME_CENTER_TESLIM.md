# Game Center (Coin tabanlı oyun merkezi): Teslim Raporu

Tarih: 2026-12-06 · Dal: `ccr-80e047e0-denetim` · Ana dala birleştirilmedi, üretime dağıtılmadı.

Bu rapor, `GAME_CENTER_FAZ1.md` (araştırma ve mimari) üzerine yapılan **geliştirme, entegrasyon ve test** işinin
teslimidir. Bütün sonuçlar gerçekten çalıştırılan testlerden alınmıştır. **Fiziksel cihazda hiçbir deneme yapılmadı**;
cihaz gerektiren maddeler "yapılmadı" olarak ayrıca listelenmiştir.

---

## 1. Özet

| Alan | Durum |
|---|---|
| Sunucu modülü (katalog, oturum, eşleşme, başlatıcı, sağlayıcı sonucu, panel uçları) | Bitti, testli |
| Coin akışı (mevcut yetkili servis üzerinden düşme / iade / ödül, mutabakat) | Bitti, gerçek PG'de testli |
| Ludo/TEK entegrasyonu (yeniden yazmadan, motor kancalarıyla) | Bitti, gerçek PG'de testli |
| Panel (oyun, kategori, sağlayıcı, oturum, rapor, mutabakat, kayıt; owner yayını) | Bitti, tsc + eslint |
| Uygulama (Game Center ekranları, tek ortak WebView başlatıcı, oda girişi, ana sayfa girişi) | Bitti, CI'da analyze + test |
| Ayrı kökenli oyun sunucusu + ortak oyun SDK'sı + örnek oyun (Refleks) | Bitti, birim + başsız tarayıcı testi |
| Migration 138 + geri alma + prova | Yalnız test veritabanlarında uygulandı |
| Fiziksel cihaz, LiveKit ile birlikte oyun, gerçek sağlayıcı | **Yapılmadı** (bkz. §8) |

**v2.164.1 güncellemesi — varsayılan AÇIK:** migration 139 ile `game_center` bayrağı **açık, %100** gelir ve Ludo ile
TEK katalogda **yayınlanmış, ücretsiz masa** olarak hazırdır; bayrak işlemi ya da test kullanıcısı listesi gerekmez.
Bayrak **acil kapatma düğmesi** olarak durur (kapatılınca uygulamada giriş görünmez, sunucu uçları 404). Bayrağı
owner/admin önceden elle değiştirdiyse migration ona dokunmaz. Örnek oyun Refleks yayınlanmadı (ayrı alan adı gerekir).
Ücretli/havuzlu masa owner uygunluk kaydı olmadan açılmaz; bu kural değişmedi.

(138 tek başına bayrağı kapalı, %0 ekler; 139 onu açar. Geri alma sırası: önce
`tools/sql/geri_al_139_game_center_default_on.sql`, sonra `geri_al_138_game_center.sql`.)

---

## 2. Commit listesi (küçük, bağımsız, geri alınabilir)

| Commit | İçerik |
|---|---|
| `5e971e1` | (Önceki adım, GC1) Güvenilmeyen oyun paketinin sunucu kodu ana API sürecinde çalıştırılmaz |
| `efd6c29` | Migration 138 (gc_* tabloları, kapalı bayrak), geri alma betiği, 138 prova aracı |
| `3c53964` | Ludo/TEK motor kancaları (bitiş, iptal, ayrılma, bağlı oyun); kanca yoksa davranış aynı |
| `0faa29b` | Game Center sunucu modülü + app/server bağlantısı + İngilizce mesajlar + rota/modül anlık görüntüleri |
| `55daffe` | Testler (kurallar, gerçek PG, e2e) ve CI adımları |
| `4321ace` | Panel: Game Center yönetimi |
| `1a607d7` | Uygulama: Game Center ekranları, ortak başlatıcı, modeller, birim testleri, İngilizce metinler |
| `a93c239` | Uygulama: bayrak arkasında girişler (ana sayfa, oda İnteraktif Özellikler, oda bildirimleri) |
| `5fa9450` | Ayrı kökenli oyun sunucusu, ortak SDK, örnek oyun, tarayıcı denetim aracı |

Geri alma: her commit tek başına `git revert` edilebilir. Uygulama/panel commit'leri sunucu commit'lerine bağımlıdır
(uçlar yoksa ekranlar hata gösterir); bu yüzden geri alırken sondan başa doğru gidilmelidir.

---

## 3. Değişen dosyalar

**Sunucu (backend)**
- Yeni: `src/modules/game_center/` → `catalog.service.js`, `sessions.service.js`, `game_center.routes.js`,
  `coin_adapter.js` (Coin servisine tek kapı), `rules.js` (saf kurallar), `tickets.js` (açılış kodu, oyun bileti, imza)
- Yeni: `src/migrations/138_game_center.sql`, `tools/migration_rehearsal_138.mjs`, `../tools/sql/geri_al_138_game_center.sql`
- Yeni: `game_host/server.js`, `game_host/public/sdk/trgc.js`, `game_host/public/games/refleks/v1/*`, `game_host/tools/browser_check.mjs`
- Değişen: `src/app.js` (rota bağlama, /play için CORS), `src/server.js` (zamanlayıcı), `src/modules/games/games.service.js`
  ve `games.routes.js` (motor kancaları), `src/shared/i18n/messages.en.json` (yeni hata mesajlarının İngilizcesi)
- Testler: `test/game_center_rules.test.js`, `test/game_center_pg.test.js`, `test/game_host.test.js`, `e2e/api.e2e.js`
  (Game Center senaryosu eklendi), `test/route_map.json` ve `test/module_graph.json` (bilinçli yeni uçlar/bağımlılıklar)

**Panel**: `src/modules/admin/game_center/game-center.tsx`, `src/app/admin/game-center/page.tsx`, `core/layout/panel-shell.tsx` (menü bağlantısı)

**Uygulama**: `lib/game_center/` → `gc_models.dart`, `gc_api.dart`, `gc_launcher.dart`, `game_center_screen.dart`, `gc_room.dart`;
`lib/screens/home_screen.dart`, `lib/screens/room_screen.dart`, `lib/screens/room/room_admin.dart`, `lib/screens/room/room_events.dart`;
`lib/l10n/en.dart`; `test/game_center_test.dart`

**CI**: `.github/workflows/backend.yml` → gerçek PG adımına `game_center_pg.test.js`, ayrıca `migration_rehearsal_138.mjs` adımı.

---

## 4. Veritabanı: migration 138

- **Canlı veritabanına UYGULANMADI.** Yalnız izole test veritabanlarında (yerel `trlive_gc_test`, `trlive_gc_e2e`,
  CI `trlive_test`) uygulandı.
- Eklenen tablolar: `gc_providers`, `gc_categories`, `gc_games`, `gc_game_versions`, `gc_sessions`, `gc_session_players`,
  `gc_launch_tickets`, `gc_events`, `gc_favorites`. Tohum: yerleşik sağlayıcılar ve kategoriler. Hiçbir oyun yayınlanmaz.
- `feature_flags`'e `game_center` **kapalı, %0, izinli liste boş** eklenir (138); **139** bunu açık/%100 yapar (denetim kaydıyla), `ludo` ve `tek` oyunlarını yayınlar (sürüm 1, `free`, sonuç `engine`) ve elle değiştirilmiş bayrağa dokunmaz.
- **Mevcut tablolara sütun eklenmez, mevcut satır değişmez.** Coin gerçeği bu tablolarda değil, mevcut `activity_ledger`'dadır.
- Geri alma: `tools/sql/geri_al_138_game_center.sql`. Açık oturum (waiting / playing / settling) varken **reddeder**
  (bekleyen iadelerin kaydı kaybolmasın). Önce panelden owner iptali (iade ile) ya da bayrağı kapatıp sürenin dolması beklenir.
- Prova (`tools/migration_rehearsal_138.mjs`, yalnız adı test/e2e/prova olan veritabanında çalışır):
  açık oturumda geri alma reddi → geri al → uygula → geri al → yeniden uygula. Yerelde boş ve veri dolu (89 kullanıcılı
  e2e) veritabanında, CI'da e2e sonrası veritabanında **tüm denetimler GEÇTİ**: users, wallet_transactions, gift_transactions,
  usd_*, dealer_*, payment_orders, user_wip, financial_audit_logs, activity_ledger, game_wallets/ledger, agency_commissions,
  host_statements, room_games, room_game_players **bayt bayt aynı**. Mevcut 134–137 provası da 138 varken GEÇTİ.

Canlıya uygulama için OWNER onayı gerekir (bkz. §9).

---

## 5. Yapılan özellikler

### 5.1 Coin akışı ve finans kuralları
- Game Center **Coin üretmez, bakiye değiştirmez, finans kaydı silmez.** Bütün hareketler mevcut yetkili servis
  `activity_coins.applyOn(activity='game_center')` üzerinden; bu servis kullanıcı satırını kilitler, `activity_ledger` ve
  `financial_audit_logs`'a yazar, `UNIQUE(activity, tx_id)` ile tekrarı engeller.
- İşlem kimlikleri oturuma bağlı: `<oturum>:entry:<kullanıcı>:<deneme>`, `<oturum>:refund:<kullanıcı>:<deneme>`,
  `<oturum>:win:<kullanıcı>`. Aynı istek iki kez gelirse ikinci kez para hareketi olmaz.
- Eşzamanlılık: kilit sırası [eşleştirme kilidi] → kullanıcı → oturum → Coin servisi (aynı kullanıcı). Deadlock testlerde
  yeniden üretilip bu sırayla giderildi.
- Bakiye yetersizse hiçbir şey yazılmaz (402). İptal, zaman aşımı, oda kapanması, başlamadan çıkış → **iade**.
- Ekonomi türleri: `free`, `fee` (katılım ücreti, ödülsüz), `pool` (havuz − platform payı, sıraya göre dağıtım; toplam korunur).
- Statik koruma testi: `activity_coins`'i yalnız `coin_adapter.js` içe aktarır; modülde `UPDATE users`, defter
  ekleme/silme yoktur.
- **Mutabakat**: her oturum için `activity_ledger` toplamı ile oturumun ödenen/iade/ödül toplamı karşılaştırılır (panelde ve uçta).

### 5.2 Uyum (şans / bahis)
- Mekanik: `skill` / `mixed` / `chance`. `chance + pool` **yasak**. `chance + fee` ve her `pool` oyunu **owner uygunluk
  kaydı** (hukuki dayanak + mağaza notu) olmadan yayınlanamaz. Havuzlu oyunda sonuç kaynağı yalnız `engine` ya da
  `provider_signed` olabilir; istemci beyanı kabul edilmez.
- Bu kural yalnız ilgili oyunu durdurur; diğer oyunların yayınını engellemez.

### 5.3 Güvenlik
- **Tek OWNER modeli korundu**: yayın, uygunluk onayı, sürüm geri alma ve oturum iptali yalnız owner (+ MFA). İkinci owner
  ya da ikinci finans yöneticisi oluşturulmadı. Admin taslak ekler, test eder, kapatır.
- **Oyun biletleri kısa ömürlü ve tek kullanımlık**: 60 sn'lik açılış kodu adresin `#` parçasında (sunucuya ve kayıtlara
  gitmez), veritabanında yalnız sha256 özeti, atomik tek kullanım. Değişimle alınan oyun bileti 15 dk, ayrı anahtar,
  `aud=gc:<oyun>`, yalnız o oturum. Uygulamanın oturum bileti oyun sayfasına **hiç** verilmez; uygulama biletiyle /play
  uçları reddedilir (e2e).
- **Kişisel bilgi URL'de yok**: oyun sayfası yalnız oturuma özel takma kimlik (pid), görünen ad ve avatar görür;
  kullanıcı kimliği / ID numarası gönderilmez (e2e + tarayıcı testi).
- **Sonuç istemci beyanıyla kesinleşmez**: havuzlu oyunda istemcinin "bitti" demesi 403; sonuç ya oyun motorundan (Ludo/TEK)
  ya da HMAC-SHA256 imzalı sağlayıcı bildiriminden (±300 sn, olay kimliğiyle tekrar koruması) gelir. Sıralamada oturumda
  olmayan oyuncu varsa 422.
- **WebView yalnız izinli kökenler**: https, şema+ana makine+port birebir; yönlendirmeler engellenir. **Kamera ve mikrofon
  izinleri her zaman reddedilir.** Köprü yalnız `ready/progress/haptic/close/error` kabul eder ve açılışta üretilen nonce'u ister.
- **Güvenilmeyen sunucu kodu ana API'de çalışmaz**: oyun dosyaları ayrı süreçte, ayrı kökenden statik olarak verilir
  (`game_host`); önceki adımda (GC1) eklenti paketlerinin sunucu kodu da ana süreçten çıkarıldı.
- Güvenlik olayları (`code.rejected`, `token.invalid`, imza hatası, bilinmeyen sağlayıcı) `gc_events`'e yazılır ve panelde görünür.

### 5.4 Katalog ve oyun aileleri
- Oyun listesi **uygulamada sabit değil**; sunucu kataloğundan gelir (60 sn önbellek, ETag/304).
- Sağlayıcı türleri: `internal_room` (Ludo, TEK), `internal_html5` (kendi HTML5 oyunlarımız), `external` (imzalı sağlayıcı).
- Kategoriler: oda oyunu, tahta, kart, sosyal, beceri, gündelik, çok oyunculu. Domino, Carrom, Jackaroo ve diğer aileler
  **HTML5 ya da sağlayıcı yuvası** olarak eklenebilir; bu teslimde bu oyunların kendisi yazılmadı/satın alınmadı.
- Oyun sürümleri: yayın anlık görüntü alır (`gc_game_versions`); owner eski sürüme dönebilir. Oyun tek başına kapatılabilir.

### 5.5 Ludo/TEK
- Oyun kuralları ve oyun penceresi **yeniden yazılmadı**. Odada Game Center masası başlayınca mevcut `room_games` oyunu
  bağlanır; oyun bitince sıralama motordan alınır, havuz dağıtılır. İptal → iade. Oyuncu odadan ayrılırsa oyundan çekilir.
  Coin girişli oyun elle iptal edilemez (oyuncular çıkabilir).

### 5.6 Oda ve LiveKit
- Odada "İnteraktif Özellikler → Game Center" (bayrak arkasında). Masayı oda sahibi / yardımcı sahip / moderatör açar
  (sunucu da denetler). Oda üyeleri katılır; masadaki oyuncu oda üyelerini davet edebilir.
- Oda sesi için LiveKit bağlantısına **dokunulmadı**: pencere odanın üstünde açılır; Ludo/TEK mevcut oyun penceresinde açılır.
- Sonuç odada kısa bildirimle gösterilir (`gc_result`), davet bildirimi (`gc_invite`). Yeniden bağlanmada oturum durumu
  4 sn'lik yoklama ve gerçek zamanlı olayla yeniden okunur.

### 5.7 Uygulama
- Game Center ana ekranı (kategoriler, son oynananlar, oyun kartları), oyun ayrıntısı (giriş seçimi, **Coin onayı**, kurallar),
  lobi/bekleme ekranı, geçmiş, sıralama (son 30 gün, yalnız doğrulanmış sonuçlar).
- Tek ortak başlatıcı (`GcLauncherScreen`): oyun başına Flutter kodu yok; yönlendirme kısıtı, izin reddi, nonce'lu köprü,
  arka plana geçince oyuna haber, 25 sn hazır olmazsa yeni açılış koduyla yeniden deneme, çok oyunculu Coin'li oyundan çıkışta onay.

### 5.8 Panel
- Oyunlar (oluştur / düzenle / test / kapat / owner yayını / uygunluk / sürüm geri alma), kategoriler, sağlayıcılar
  (anahtar değeri gösterilmez, yalnız ortam değişkeni adı), oturumlar (owner iptali + iade), raporlar, mutabakat,
  Coin hareketleri, olay ve güvenlik kayıtları.

### 5.9 Oyun sunucusu, SDK ve örnek oyun
- `game_host/server.js`: ayrı süreç, yalnız GET/HEAD, yol aşımı koruması, sıkı CSP (`script-src 'self'`, `connect-src`
  yalnız kendi kökeni + API), `Permissions-Policy` ile kamera/mikrofon/konum kapalı, `frame-ancestors 'none'`,
  `Referrer-Policy: no-referrer`, sürümlü klasörlere uzun önbellek.
- `sdk/trgc.js`: açılış kodunu adresten siler, bileti yalnız bellekte tutar, çerez göndermez, açılış süresi ve FPS olayı
  gönderir, zayıf ağda yalnız ağ/5xx hatalarını yeniden dener.
- Örnek oyun **Refleks** (beceri; ücretsiz/ücretli, havuzsuz).

---

## 6. Test sonuçları (gerçekten çalıştırılan)

| Test | Nerede | Sonuç |
|---|---|---|
| Backend `npm run check` | Yerel | GEÇTİ |
| Backend `npm test` (tüm birim testleri) | Yerel | 698 test: **684 geçti, 0 kaldı**, 14 atlandı (veritabanı gerektirenler) |
| Backend birim (Node 20 ve 22) | CI (`a93c239`) | GEÇTİ |
| `game_center_rules.test.js` | Yerel | 20/20 |
| `game_center_pg.test.js` (gerçek PostgreSQL 16) | Yerel ×3 ve CI | 10/10 (yayın kapısı, 402'de hiçbir şey yazılmaması, eşzamanlı tek kişilik, eşzamanlı eşleşme, tek kullanımlık kod ×3 eşzamanlı, istemcinin havuzu bitirememesi, imzalı sonuç 180/20 dağıtım, tekrar bildirimde çift ödeme yok, ayrıl/yeniden katıl işlem kimlikleri, süre aşımı iadesi, kapalı oyuna katılamama, oda + Ludo, oda iptali iadesi, mutabakat) |
| CI gerçek-PG adımı (135 + 136 + Game Center) | CI | 20/20 |
| e2e (gerçek sunucu + PG; Game Center senaryosu dahil) | Yerel ve CI | **71 geçti, 0 kaldı, 2 atlandı** (`E2E_DB_ROLES` gerektiren) |
| `game_host.test.js` | Yerel ve CI (`5fa9450`, Node 20 + 22) | 9/9 |
| Migration 138 provası | Yerel (boş + veri dolu) ve CI | Tüm denetimler GEÇTİ |
| Migration 134–137 provası (138 varken) | Yerel ve CI | Tüm denetimler GEÇTİ |
| Panel `tsc --noEmit` + eslint | Yerel | Hata/uyarı yok |
| Flutter `analyze` + `test` | **Yalnız CI** (yerelde Flutter yok) | analyze: hata/uyarı yok; test: 135 test geçti, 0 kaldı (14'ü `game_center_test.dart`) |
| Örnek oyunun başsız Chromium denemesi (gerçek API + gerçek PG + oyun sunucusu) | Yerel | 15/15: kod # parçasında, kod adresten silindi, ad geldi, köprü yalnız izinli türler + nonce, kod ikinci kez 401, 5 tur oynandı, oturum sunucuda kapandı, açılış süresi ve puan olayı kaydedildi, ücretsiz oyunda Coin kaydı yok, yalnız kendi kökeni ve /play uçları, konsol/CSP hatası yok, kamera/mikrofon/konum politikası kapalı |

**e2e takılma notu**: yerelde e2e son testten sonra süreç kapanmadan bekliyor. Aynı davranış, değişikliklerim olmadan
(önceki commit'te, ayrı worktree'de) de görüldü; yani **önceden var olan** bir yerel durum. CI'da e2e normal bitiyor.

---

## 7. Mevcut oyunlara etki
- Ludo/TEK kuralları, pencereleri ve mevcut uçları değişmedi; kancalar kurulmazsa davranış birebir aynı.
- Varsayılan açık (139): Ludo/TEK kuralları ve mevcut uçları aynı; oda sahibi masayı Game Center'dan da açabilir. Bayrak kapatılırsa uygulamada yeni giriş görünmez, sunucu uçları 404.
- Coin/Diamond/Fasulye/WIP iş kuralları değişmedi.

---

## 8. Bilinen eksikler (dürüst liste)
1. **Fiziksel cihaz testi yapılmadı.** WebView başlatıcı, izin reddi, yönlendirme kısıtı ve köprü Android/iOS cihazda
   denenmedi. Tarayıcı denemesi masaüstü Chromium'dadır; Android WebView ile aynı değildir.
2. **LiveKit ile birlikte oyun** (oyun açıkken oda sesinin sürmesi, yeniden bağlanma) cihazda denenmedi; kod LiveKit'e
   dokunmuyor ama ses sürekliliği ölçülmedi.
3. Flutter kodu yerelde derlenmedi; doğrulama yalnız CI'daki `flutter analyze` ve `flutter test`. Widget/ekran testi yok,
   yalnız saf mantık testleri var.
4. **Gerçek harici sağlayıcı yok**: imzalı sağlayıcı akışı test sağlayıcısıyla doğrulandı. Domino, Carrom, Jackaroo vb.
   için içerik/sağlayıcı seçilmedi ve satın alınmadı.
5. Oyun sunucusu için **alan adı ve sunucu kurulmadı** (ücretli/domain işlemi yapılmadı). Yerelde ve testte çalışır.
6. Şans/havuz mekaniği için hukuki görüş ve mağaza (Google Play / App Store) değerlendirmesi **yapılmadı**; sistem bu
   oyunları owner uygunluk kaydı olmadan yayınlatmaz.
7. Yük testi (yüksek eşzamanlı oturum) yapılmadı; eşzamanlılık doğruluğu gerçek PG'de küçük ölçekte test edildi.
8. Uygulama metinleri yalnız Türkçe ve İngilizce; diğer diller İngilizceye düşer.
9. Yerel e2e sürecinin sonda kapanmaması (önceden var olan durum, §6).

---

## 9. Sonraki adımlar (OWNER onayı gerektirenler işaretli)
1. **[OWNER]** Canlı veritabanına migration 138 + 139 (zip yüklenince sunucu açılışta kendiliğinden uygular; önce yedek; geri alma betiği hazır, açık oturum yokken çalışır).
2. **[OWNER]** Oyun sunucusu için alt alan adı + sunucu (ör. `games.<alan>`); `GAME_API_ORIGIN` ayarı; panelde oyunun
   `entry_url` ve izinli kökeni bu alan adına göre girilir.
3. **[OWNER]** Üretime dağıtım ve ana dala birleştirme.
4. Fiziksel cihaz test planı: Android (düşük/orta cihaz) ve iOS'ta başlatıcı, izin reddi, zayıf ağ, arka plan/ön plan,
   oda sesi sürekliliği; sonuçlar ayrı raporla.
5. Bayrak varsayılan açık ve oyunlar ücretsiz. Ücretli masa (`fee`) ve havuz için **[OWNER]** uygunluk kaydı + hukuki görüş
   gerekir. Sorun çıkarsa paneldeki `game_center` bayrağını kapatmak yeterlidir.
6. **[OWNER]** İçerik: Domino/Carrom/Jackaroo için kendi HTML5 geliştirme ya da sağlayıcı seçimi (ücretli ise onay).
7. Yük testi ve izleme panosu (açılış süresi, FPS, hata oranı zaten `gc_events`'e yazılıyor).

## 10. Yapılmayanlar (yetki sınırı gereği)
Canlı veritabanına bağlanılmadı, migration canlıya uygulanmadı, üretime dağıtım yapılmadı, ana dala birleştirilmedi,
gerçek Coin hareketi yapılmadı, oyun yayınlanmadı (yalnız test veritabanlarında test oyunları), ücretli sağlayıcı veya
alan adı satın alınmadı, APK derleme iş akışı tetiklenmedi.
