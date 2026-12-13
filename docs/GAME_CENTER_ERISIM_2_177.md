# TR Live v2.177.0 — Game Center ortak görünürlük ve paket güvenliği

Bu rapor yerel kaynak koduna ve yerel PostgreSQL testlerine dayanır. Canlı sunucuya ve canlı veritabanına bağlanılmadı,
migration canlıda çalıştırılmadı, dağıtım tetiklenmedi. Hiçbir madde gerçek telefonda denenmedi.

Durum etiketleri:

- **TAMAMLANDI VE TEST EDİLDİ**: kod yazıldı, ilgili otomatik test bu turda çalıştı ve geçti.
- **KODLANDI TEST BEKLİYOR**: kod yazıldı, otomatik testi yok ya da cihaz/canlı ortam gerekiyor.
- **BEKLİYOR**: dış girdi (ZIP, sağlayıcı, karar) gelmeden yapılamaz.
- **DOĞRULANMADI**: iddia edilmiyor; gerçek ortamda ölçülmesi gerekiyor.

---

## 1. Özet

| Konu | Durum |
|---|---|
| Merkezi görünürlük politikası (taslak/yayında/kapalı + herkes/en az seviye/seçili kullanıcılar) | TAMAMLANDI VE TEST EDİLDİ |
| Politikanın sunucuda 9 giriş noktasında uygulanması | TAMAMLANDI VE TEST EDİLDİ |
| Yeni oyun gizli başlar (seçili kullanıcılar, boş liste) | TAMAMLANDI VE TEST EDİLDİ |
| Politika değişikliğini yalnız owner yapar, sürüm kilidi + denetim kaydı | TAMAMLANDI VE TEST EDİLDİ |
| Oyun gizlenince süren tur ve Coin yarım kalmaz | TAMAMLANDI VE TEST EDİLDİ |
| İki ayrı sunucu sürecinde aynı karar | TAMAMLANDI VE TEST EDİLDİ |
| TR Live oyunları ile sağlayıcı oyunlarının ayrı çalışma akışı (birleştirilmedi) | TAMAMLANDI VE TEST EDİLDİ |
| Panel erişim bölümü (mod, seviye, seçili kullanıcılar, geçmiş) | KODLANDI TEST BEKLİYOR (tip ve lint denetimi geçti; panelde elle denenmedi) |
| Mobil: erişimi kalkan oyunun listeden düşmesi | TAMAMLANDI VE TEST EDİLDİ (birim) / gerçek cihazda DOĞRULANMADI |
| `.map` (kaynak haritası) dosyalarının saklanmaması ve sunulmaması | TAMAMLANDI VE TEST EDİLDİ |
| İsteğe bağlı Flutter kod karartması (imzalı APK iş akışında) | KODLANDI TEST BEKLİYOR (iş akışı henüz çalıştırılmadı) |
| King ve Kedi paketleri | BEKLİYOR (ZIP paketleri teslim edilmedi) |
| Kedi Çarkı'nın eski Etkinlik ucundan geçide taşınması | BEKLİYOR (plan hazır, uç kapatılmadı) |
| Paket yayıncı imzası | BEKLİYOR (öneri; kod yazılmadı) |
| Migration 147 canlıda | DOĞRULANMADI (canlıda çalıştırılmadı) |

---

## 2. İki çalışma modeli ayrı kaldı

Ortak olan yalnız şunlar: katalog (`gc_games`), görünürlük politikası, oturum yetkilendirmesi ve Coin'in tek yazma yolu
(`activity_coins.applyOn`). Sonuç üretme mekanizmaları birleştirilmedi.

**A — TR Live oyunları (sunucu otoritesi).** Ludo ve TEK'te masa, sıra ve sonuç sunucudaki oyun motorundadır; sonuç motorun
bitiş kancasından gelir (v2.175, `game_center_pg` testleri, değişmedi). Havuzlu masada giriş, havuz, platform payı ve dağıtımı
TR Live hesaplar; dışarıdan gelen hiçbir istek kazanç tutarı yazamaz. Test: `game_center_access_pg.test.js` "8 + 9 (model A)":
kazanç tutarı gönderen istek 400 ile reddedilir; havuz (200) ve pay (20) sunucu kuralıyla dağıtılır.

**B — Sağlayıcı oyunları (sağlayıcı otoritesi).** Sağlayıcının sonuç mekanizmasına dokunulmadı. Adaptör, HMAC imza, Seamless
geçit, tur sınırları ve mutabakat v2.176'daki gibi. Sağlayıcı sonuçlu ekonomi (`outcome`) owner'ın uygunluk kaydı ve ayrı
onayı olmadan yayınlanamaz; katalogda böyle bir oyun ve gerçek bir sağlayıcı yok. Test: "Model B" testi — oyun gizlendikten
sonra yeni harcama reddedilir (`ACCESS_DENIED`), süren turun kazancı ve kapanışı yine işlenir.

---

## 3. Görünürlük politikası

Mevcut tabloya eklendi; ikinci katalog açılmadı (`backend/src/migrations/147_game_center_access.sql`).

| Alan | Anlamı |
|---|---|
| `status` (mevcut) | Yayın durumu: `draft` / `test` / `published` / `disabled`. İstenen `publication_status` budur; `test`, mevcut test kullanıcılarına önizleme içindir. |
| `visibility_mode` | `all_users` / `min_level` / `selected_users` |
| `min_level` | 0–300 (yalnız `min_level` modunda anlamlı) |
| `access_version` | Politika sürümü; her değişiklikte 1 artar, iki yöneticinin üst üste yazmasını engeller (409) |
| `access_updated_by`, `access_updated_at` | Son değiştiren owner ve tarih |
| `gc_game_access(game_id, user_id, added_by, added_at)` | Seçili kullanıcı listesi (ilişkisel, gerçek kullanıcı kimliği) |

Varsayılanlar:

- **Mevcut oyunlar** (Ludo, TEK) `all_users` olarak kalır; kimse bugün gördüğü oyunu kaybetmez.
- **Yeni oyun** `selected_users` ve boş listeyle başlar: owner açıkça açmadan kimse göremez. Yeni oyun zaten `draft`
  durumunda başlar; yayınlansa bile görünmez.

Karar (`backend/src/modules/game_center/access.js`, `decide`):

1. Hesap etkin değilse → reddedilir.
2. Oyun `test` durumundaysa ve kullanıcı test listesindeyse → önizleme izni.
3. Oyun yayında değilse (`draft`, `disabled`, yayın sürümü yok) → reddedilir.
4. `all_users` → izin. `min_level` → kullanıcının seviyesi ≥ eşik. `selected_users` → listede olmalı.
5. Bilinmeyen bir mod → reddedilir (kapalı tarafta kalır).

Seviye istemciden alınmaz: `users` satırındaki gönderilen Coin ve yönetim farkından Seviye Merkezi'nin hesabıyla bulunur.
Seçili kullanıcı eklerken yalnız kullanıcı kimliği (UUID) kabul edilir; kullanıcı adı gönderilirse 400 döner. Eklenen hesap
var olmalı ve etkin olmalı. Liste en çok 5 000 kişi.

Politikayı yalnız **owner** değiştirir (`PUT /api/admin/game-center/games/:id/access`, `requireOwner`). Admin görebilir,
değiştiremez (403). Her değişiklik `gc_events` tablosuna `owner.access` olayı olarak yazılır: önceki ve yeni mod, eşik,
eklenen/çıkarılan kişi sayısı ve kimlikleri, sürüm, değiştiren.

---

## 4. Sunucuda uygulanan noktalar

Mobil uygulama karar vermez; yalnız sunucunun döndürdüğünü gösterir.

| Giriş noktası | Dosya ve çağrı |
|---|---|
| Oyun listesi | `catalog.service.js` `playableGames` → `decide` |
| Oyun ayrıntısı | `game_center.routes.js` `GET /games/:id` → `playableGame` |
| Favoriye ekleme | `game_center.routes.js` `PUT /favorites/:id` → `playableGame` |
| Oturum oluşturma (oda masası, tek kişilik) | `sessions.service.js` `createSession` → `playableGame` |
| Hızlı eşleşme / lobi | `sessions.service.js` `quickMatch` → `playableGame` |
| Masaya katılma | `sessions.service.js` `joinLocked` → `playableGame` |
| Masayı başlatma | `sessions.service.js` `startSession` → `assertGameAccess` |
| Yeniden bağlanma ve açılış bileti | `sessions.service.js` `launch` → `assertGameAccess` |
| Davet | `sessions.service.js` `invite` → `allowedUserIds` (erişimi olmayana davet gitmez) |
| Sağlayıcı oyununa masasız açılış | `direct.service.js` `openDirect` → `playableGame` |
| Yeni tur girişi (Coin) | `direct.service.js` `providerOpOn('entry')` → bakım denetimi + `assertGameAccess` |
| Geçit harcaması (debit) | `wallet_gateway/outcome.js` → `gameAccess` (`ACCESS_DENIED`; etkin olmayan hesap için eski kod `ACCOUNT_INACTIVE` korundu) |

Önbellek yok: politika her istekte veritabanından okunur. Bu yüzden iki sunucu süreci aynı anda aynı kararı verir ve
erişim kaldırıldığı anda geçerli olur.

**Erişimi kalkan oyuncu:** yeni oturum açamaz, masaya katılamaz, açılış bileti alamaz, yeni tura Coin yatıramaz. Süren
turun kazanç, iade, kapanış ve geri alma işlemleri erişime bağlı **değildir**; masa sonucu ve zamanlayıcı iadeleri de öyle.
Coin yarım kalmaz, mevcut iade ve mutabakat kurallarıyla tamamlanır.

---

## 5. Panel ve mobil

**Panel** (`web/panel/src/modules/admin/game_center/game-center.tsx`, mevcut tasarım korunarak):

- Oyun listesinde tür (TR Live / sağlayıcı), çalışma modeli (sunucu otoritesi / sağlayıcı otoritesi), yayın durumu ve
  görünürlük rozeti.
- Oyun ayrıntısında "Erişim" bölümü: mod seçimi, en az seviye, seçili kullanıcılar, kaldırma, değişiklik geçmişi. Kullanıcı
  sistem kimliği, görünen ID ya da kullanıcı adıyla aranır; bulunan hesap sunucuya her zaman sistem kimliğiyle gönderilir.
  Etkin olmayan hesap eklenemez. Admin bölümü salt okunur görür; acil durumda oyunu "Kapat" ile gizleyebilir.
- Taslak oyun yöneticiye görünür ve test kullanıcılarıyla önizlenebilir; kullanıcıya gösterilmez.
- Sunucu tarafı yetki (owner) panelden bağımsızdır; panel yalnız gösterir.

**Mobil** (`mobile/lib/game_center/`): yeni ekran yok. Kullanıcı açık bir listede erişimi kalkmış oyuna dokunursa sunucu
`game_access` ya da 404 döner; uygulama listeyi yeniler ve oyun listeden düşer (`GcApi.accessLost`, ana ekran, ayrıntı
sayfası ve oda içi masa paneli).

---

## 6. Paket güvenliği ve kod karartma

Karartma güvenlik sınırı **değildir**. Sonuç, havuz ve Coin hesapları yalnız sunucuda çalışır; istemci kodu okunsa da
değiştirilse de Coin'e ya da sonuca erişemez.

| Önlem | Durum ve açıklama |
|---|---|
| Ham ZIP'ler herkese açık dizinde değil | TAMAMLANDI (önceden vardı). Eski Etkinlik paketleri yüklenirken açılır, dosyalar veritabanında tutulur (`activity_game_files`); ham ZIP saklanmaz. Game Center oyunları TR Live'a ZIP olarak yüklenmez; `entry_url` ile oyunun kendi sunucusundan açılır. |
| ZIP güvenliği (zip bomb, symlink, yol kaçışı, yinelenen ad) | TAMAMLANDI (v2.174, değişmedi) |
| SHA-256 bütünlük kaydı | TAMAMLANDI (v2.174). Her yüklemede özet hesaplanır ve denetim kaydına yazılır (`game_plugin_audit`). |
| Yayıncı imzası | BEKLİYOR. Bugün paketin kimin tarafından hazırlandığını kanıtlayan bir imza yok; yüklemeyi yalnız yetkili yönetici yapar ve kayda geçer. Öneri: yayıncı anahtarıyla imzalanmış manifest; anahtar sunucuda, paketin içinde değil. |
| Süreli ve kişiye bağlı açılış | TAMAMLANDI (önceden vardı). Game Center açılış kodu tek kullanımlık ve 60 saniyelik (`tickets.js`, `CODE_TTL_SEC = 60`), oturum ve kullanıcıya bağlı; erişim politikası bilet verilirken yeniden denetlenir. Eski Etkinlik bileti 2 saat geçerli ve kullanıcı+etkinliğe bağlı. |
| Oyun dosyalarının kendisi | Sınır: WebView'in oyunu çalıştırabilmesi için HTML/JS/görsel dosyalarının indirilmesi gerekir. Bunlar sürüm numaralı adreslerden sunulur ve oturum gerektirmez. Oyunu oynayan biri dosyaları her durumda görebilir; bu, karartmayla da engellenemez. |
| Paketten veritabanına erişim | Yok. Paket kodu sunucuda çalışmaz (v2.174); oyun yalnız tanımlı API ve bilet üzerinden konuşur. |
| Sırlar istemcide değil | Sağlayıcı anahtarları yalnız sunucu ortam değişkeninde; veritabanında yalnız değişken adı tutulur (v2.176). Mobil uygulamada ve HTML5 paketlerinde sunucu sırrı yok. |
| Kaynak haritaları (`.map`) | TAMAMLANDI VE TEST EDİLDİ. Yeni: `.map` dosyaları pakette olsa da saklanmaz ve sunulmaz (404). Bir HTML5 paketinin karartılmış kodunu geri açmanın en kolay yolu bu dosyalardı. |
| HTML5 küçültme/karartma | Paket yazarının derleme adımı. Platform yüklenen dosyaları değiştirmez; değiştirseydi SHA-256 kaydı paketle uyuşmazdı. |
| Flutter karartması | KODLANDI TEST BEKLİYOR. `.github/workflows/apk_imzali.yml`'ye isteğe bağlı `karartma` seçeneği eklendi (varsayılan: hayır). "Evet" seçilirse `--obfuscate --split-debug-info` ile derlenir ve hata ayıklama sembolleri ayrı, yalnız depo erişimi olanların indirebildiği bir artifact olarak saklanır; semboller olmadan çökme kayıtları okunamaz. Bu iş akışı henüz çalıştırılmadı. |
| Sunucu kaynak kodu | Mobil uygulamaya hiç girmez (önceden de öyleydi). |

---

## 7. King, Kedi ve Kedi Çarkı

**King ve Kedi — BEKLİYOR.** ZIP paketleri bu çalışmada da teslim edilmedi. Depoda, veritabanı tohumlarında ve migration'larda
bu oyunlara ait kaynak yok (`weekly_events.service.js`'deki `king`, "Haftanın Kralı" etkinliğidir; oyun değildir). Kaynakları
görmeden oyun mantığı tahmin edilmedi, yazılmadı, Flutter'a gömülmedi. Paketler geldiğinde yapılacaklar: içerik ve kural
incelemesi; Game Center'a `draft` + `selected_users` olarak eklenip test kullanıcılarıyla önizleme; Coin varsa v2.176 geçidine
bağlama; owner onayıyla yayın.

**Kedi Çarkı — eski Etkinlik ucunda, değiştirilmedi.**

- Game Center'da yalnız **giriş kapısıdır** (`game_center.routes.js` `/activities`). Oyun, Coin ve sonuç eski Etkinlikler
  sistemindedir. Kimin göreceğine `gc_games` politikası değil, mevcut **etkinlik izni** (`canSeeActivities`) karar verir; bu da
  sunucu tarafındadır. Yani Kedi Çarkı bu sürümdeki merkezi görünürlük politikasının **dışındadır**.
- Coin ucu: `POST /api/activity-provider/:id/balance` (`activities.routes.js`). Sağlayıcı istediği tutarı gönderebilir; tutar
  sınırı yok, anahtar veritabanında açık metin. v2.176'dan beri aynı sipariş numarası farklı tutarla gelirse güvenlik olayı
  yazılıyor; davranış değişmedi.

Geçiş planı (uç test edilmeden kapatılmaz):

1. Kedi Çarkı'nı `gc_games`'e bir sağlayıcı oyunu olarak eklemek (`draft`, `selected_users`) ve geçide (v2.176) bir adaptörle
   bağlamak. Bunun için oyunun gerçek tur kuralları ve en büyük kazanç tutarı gerekiyor (paket ya da sağlayıcı belgesi).
2. Test kullanıcılarıyla iki yolun yan yana çalıştırılması; Coin hareketlerinin mutabakatla karşılaştırılması.
3. Politika `all_users`'a açılınca eski Etkinlik kartının kaldırılması.
4. Eski ucun ancak bundan sonra kapatılması. O zamana kadar tutar sınırı konması ya da ucun dondurulması ürün sahibi kararıdır.

---

## 8. Testler (bu turda çalıştırılan, gerçek sonuçlar)

Yerel PostgreSQL 16 (canlı 18), test veritabanları.

| Test | Sonuç |
|---|---|
| `test/game_center_access.test.js` (karar, girdi doğrulama, `.map` engeli) | 8 geçti, 0 kaldı |
| `test/game_center_access_pg.test.js` (gerçek PostgreSQL) | 8 geçti, 0 kaldı |
| `game_center_pg` + `game_wallet_gateway_pg` + `game_center_access_pg` birlikte | 30 geçti, 0 kaldı |
| `game_center_lobby_pg` | geçti (13 alt test) |
| Eski Etkinlik / paket testleri, veritabanıyla (`activity_archive`, `activity_coins`, `activity_games`, `activities_flag`, `room_activities`, `plugin_audit`, `plugin_step_up`, `plugin_untrusted_server`) | 32 geçti, 0 kaldı, 0 atlandı |
| `i18n_messages.test.js` (13 yeni İngilizce ileti) | 3 geçti |
| Migration provası (`tools/migration_rehearsal_138.mjs`, 147 dahil) | tüm denetimler geçti |
| `npm run check` (sözdizimi, içe aktarma, adresler, SQL yer tutucuları) | temiz |
| Mobil `game_center_test` + `gc_lobby_test` + `gc_screens_test` | geçti (`accessLost` için 2 yeni test dahil) |
| Mobil `flutter analyze lib/game_center` | hata ve uyarı yok (önceki 11 bilgi notu aynı) |
| Panel `tsc --noEmit` ve eslint (game-center.tsx) | temiz |
| Uçtan uca (`npm run test:e2e`) | 74 geçti, 0 kaldı, 2 atlandı (rol testleri) |

İstenen 13 maddenin karşılığı:

| # | Madde | Test | Durum |
|---|---|---|---|
| 1 | Herkes modunda yayınlanmış oyun görünür | access_pg "1–3", e2e | TAMAMLANDI VE TEST EDİLDİ |
| 2 | Eşik altı kullanıcı göremez ve başlatamaz | access_pg "1–3", e2e (seviye 300) | TAMAMLANDI VE TEST EDİLDİ |
| 3 | Eşik ve üstü erişir | access_pg "1–3" | TAMAMLANDI VE TEST EDİLDİ |
| 4 | Listede olmayan erişemez | access_pg "4–5", e2e | TAMAMLANDI VE TEST EDİLDİ |
| 5 | Listeye eklenen erişir | access_pg "4–5", e2e | TAMAMLANDI VE TEST EDİLDİ |
| 6 | Taslak/gizli oyun API'de yok, doğrudan başlatılamaz | access_pg "6", e2e (404) | TAMAMLANDI VE TEST EDİLDİ |
| 7 | Sağlayıcı sonuç mekanizması bozulmaz | access_pg "7+9 Model B", gateway_pg | TAMAMLANDI VE TEST EDİLDİ |
| 8 | TR Live sonucu ve havuzu yalnız sunucuda | access_pg "8+9 Model A" | TAMAMLANDI VE TEST EDİLDİ |
| 9 | Gizlenen oyunda tur yarım kalmaz | access_pg Model A ve Model B | TAMAMLANDI VE TEST EDİLDİ |
| 10 | İki sunucu süreci aynı kararı verir | access_pg "10" (ayrı Node süreci) | TAMAMLANDI VE TEST EDİLDİ |
| 11 | İstemcinin gönderdiği kimlik/seviye erişim vermez | access_pg "11", e2e (sahte sorgu ve başlıklar) | TAMAMLANDI VE TEST EDİLDİ |
| 12 | Eski King, Kedi, Kedi Çarkı davranışı bozulmaz | Etkinlik/paket testleri 32/32 | Kedi Çarkı yolu: TAMAMLANDI VE TEST EDİLDİ. King/Kedi: BEKLİYOR (paket yok) |
| 13 | Coin tek yazma yolunda kalır | access_pg "13" (statik + bakiye = defter toplamı) | TAMAMLANDI VE TEST EDİLDİ |

Var olan üç PostgreSQL testi yeni güvenli varsayılana uyarlandı: test oyunları oluşturulduktan sonra owner politikası
açıkça `all_users` yapılıyor (gerçek kullanımdaki adımın aynısı). Hiçbir test silinmedi, atlanmadı, gevşetilmedi.
Geçit testinde etkin olmayan hesap için beklenen hata kodu (`ACCOUNT_INACTIVE`) değişmedi; kod buna uyacak şekilde düzeltildi.

---

## 9. Uçtan uca test ve CI

**Uçtan uca (yerel, `npm run test:e2e`, ayrı test veritabanı):** 76 test; 74 geçti, 0 kaldı, 2 atlandı (yalnız
`E2E_DB_ROLES=1` ile çalışan iki rol testi; önceden de atlanıyordu). Game Center testi yeni erişim adımlarını içeriyor:
gizli varsayılan, 404 ile doğrudan başlatma reddi, admin'in politika değiştirememesi (403), kullanıcı adıyla ekleme reddi
(400), kimlikle arama, eski sürümle değişiklik reddi (409), seviye kuralı, sahte sorgu ve başlıkların yok sayılması,
denetim geçmişi.

**CI (commit `ae634a9`, iki dalda da):**

| İş akışı | `ccr-80e047e0-denetim` | `ccr-80e047e0-r0c4op` |
|---|---|---|
| Backend: birim (Node 20 ve 22), uçtan uca, gerçek PostgreSQL testleri (53/53, `game_center_access_pg` dahil), migration provaları (`migration_rehearsal`, `migration_rehearsal_138`) | [GEÇTİ](https://github.com/Trlive/Tr-Live/actions/runs/49089088090) | [GEÇTİ](https://github.com/Trlive/Tr-Live/actions/runs/49089090471) |
| Mobile: `flutter analyze` ve bütün Flutter testleri | [GEÇTİ](https://github.com/Trlive/Tr-Live/actions/runs/49089088086) | [GEÇTİ](https://github.com/Trlive/Tr-Live/actions/runs/49089090568) |

CI Flutter sürümü 3.50.3 (Dart 3.14.3); yerel testler 3.50.2 ile çalıştırıldı. Panel derlemesi CI'da yok; `tsc` ve
`eslint` yerelde temiz.

---

## 10. Değişen dosyalar

Backend:

- `backend/src/migrations/147_game_center_access.sql` (yeni)
- `backend/src/modules/game_center/access.js` (yeni)
- `backend/src/modules/game_center/catalog.service.js`
- `backend/src/modules/game_center/sessions.service.js`
- `backend/src/modules/game_center/direct.service.js`
- `backend/src/modules/game_center/wallet_gateway/outcome.js`
- `backend/src/modules/game_center/game_center.routes.js`
- `backend/src/modules/games/activities.routes.js`, `activity_games.service.js` (`.map` engeli)
- `backend/src/shared/i18n/messages.en.json`
- `backend/test/game_center_access.test.js`, `backend/test/game_center_access_pg.test.js` (yeni)
- `backend/test/game_center_pg.test.js`, `game_center_lobby_pg.test.js`, `game_wallet_gateway_pg.test.js` (uyarlama)
- `backend/test/route_map.json`, `backend/e2e/api.e2e.js`
- `backend/tools/migration_rehearsal_138.mjs`
- `backend/package.json` (sürüm)

Panel ve mobil:

- `web/panel/src/modules/admin/game_center/game-center.tsx`
- `mobile/lib/game_center/gc_api.dart`, `gc_launcher.dart`, `game_center_screen.dart`, `gc_room.dart`
- `mobile/test/game_center_test.dart`
- `mobile/pubspec.yaml`, `mobile/lib/version.dart` (sürüm)

Araçlar ve iş akışları:

- `tools/sql/geri_al_147_game_center_access.sql` (yeni), `tools/sql/geri_al_138_game_center.sql`
- `.github/workflows/backend.yml` (yeni PostgreSQL testi CI'a eklendi)
- `.github/workflows/apk_imzali.yml` (isteğe bağlı karartma)
- `CHANGES.md`, bu rapor

---

## 11. Migration 147 ve geri alma

- Yalnız ekler: 5 sütun, 2 kısıt, 1 tablo, 1 indeks. Mevcut oyun, sağlayıcı ve Coin kayıtlarına dokunmaz.
- `gc_games` tablosu küçük (bugün 2 satır); sütunlar sabit varsayılanla eklendiği için tablo yeniden yazılmaz.
- Canlıda çalıştırılmadı. Sunucu olağan güncellemede kendisi kurar.
- Geri alma: `tools/sql/geri_al_147_game_center_access.sql`. Yayında ya da testte görünürlüğü kısıtlı bir oyun varken
  çalışmaz (o oyunları önce Kapalı yapın); böylece geri alma, kısıtlı bir oyunu herkese açmaz. Daha geriye sıra:
  147 → 146 → 145 → 139 → 138. `geri_al_138` artık 147 geri alınmadan çalışmıyor.
- **Uyarı:** Kod v2.176 ya da öncesine döndürülürse eski kod görünürlük alanını tanımaz ve kısıtlı oyunları herkese
  gösterir. Kodu geri almadan önce kısıtlı oyunları Kapalı yapın.

---

## 12. Canlıya geçiş için kalan riskler

1. Canlıya geçiş planındaki (v2.173) koşullar hâlâ tamamlanmadı; ZIP'i `main` dalına yüklemek güncellemeyi kendiliğinden başlatır.
2. Migration 147 canlıda denenmedi (DOĞRULANMADI). Canlı PostgreSQL 18; yerel test 16 ile yapıldı.
3. Politika her istekte veritabanından okunur. Katalog isteği başına kullanıcı satırını okuyan bir sorgu eklendi; seçili
   kullanıcı denetimi katalog sorgusunun içinde. Ek yük ne yerelde ne canlıda ölçüldü (DOĞRULANMADI).
4. Panel erişim bölümü gerçek tarayıcıda elle denenmedi; mobil davranış gerçek cihazda denenmedi.
5. Kedi Çarkı merkezi politikanın dışında ve eski Coin ucunda; tutar sınırı yok (ürün sahibi kararı).
6. `.github/workflows/backend.yml` ve `.github/workflows/apk_imzali.yml` ZIP ile taşınmaz; ayrıca yüklenmeli.
7. Resmî imza anahtarı tanımlı olmadığı için imzalı APK (karartmalı ya da karartmasız) üretilemiyor.

---

## 13. Dal ve commit

- Dallar: `ccr-80e047e0-denetim` ve `ccr-80e047e0-r0c4op` (ikisi aynı commit'te).
- Kod commit'leri: `7fec717` (migration 147, erişim servisi, panel, mobil, testler), `d079f25` (migration provası 147,
  CI satırı, rapor, sürüm 2.177.0), `ae634a9` (rapor ve uçtan uca sonucu; CI bu commit'te çalıştı).
- Bu belgeye CI sonucunu ekleyen son commit yalnız belge değişikliğidir (`[skip ci]`); tam HEAD teslim mesajında.
