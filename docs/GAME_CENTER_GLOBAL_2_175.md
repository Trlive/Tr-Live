# TR Live v2.175.0 — Game Center ortak lobi ve oturum motoru: teslim raporu

Bu sürümde **yeni oyun eklenmedi**. Katalogda yeni kayıt yok. Sahte sağlayıcı da eklenmedi. Var olan oyunlar ortak bir
lobi ve oturum motoruna bağlandı. Değişiklik yalnız yerel test veritabanında ve testlerle doğrulandı. Canlı sunucuya ve canlı
veritabanına bağlanılmadı. Migration 145 canlıda çalıştırılmadı. Gerçek telefonda hiçbir şey denenmedi.

Durum etiketleri (her maddede):

- **TAMAMLANDI VE TEST EDİLDİ**: kod yazıldı, otomatik testi var ve geçti.
- **KODLANDI AMA TEST EDİLMEDİ**: kod yazıldı, otomatik testi yok ya da yalnız derleme/tip denetimi geçti.
- **KAYNAK EKSİKLİĞİ NEDENİYLE BEKLİYOR**: oyunun kaynağı depoda yok.
- **GERÇEK CİHAZDA DOĞRULANMADI**: telefonda denenmedi (bu sürümdeki uygulama değişikliklerinin hepsi).

## 1. Başlangıçtaki gerçek mimari

Oyun kodu dört ayrı yoldan çalışıyordu:

| Yol | Kaynak | Nasıl çalışır |
|---|---|---|
| **Game Center** (`backend/src/modules/game_center/`, migration 138) | Katalog `gc_games`, oturum `gc_sessions`, oyuncu `gc_session_players`, olay `gc_events` | Yayın/sürüm/geri alma, oturum aç–katıl–başlat–sonuç, Coin girişi/iadesi/havuzu mevcut finans yolundan. Uygulamada `mobile/lib/game_center/`. |
| **Oda oyunları Ludo ve TEK** (`games.service.js`, `ludo.rules.js`, `tek.rules.js`) | Oyun motoru sunucuda | Odada masa; hamle sunucuda doğrulanır. Game Center'a `internal_room` sağlayıcısı (`trlive_room`) ve motor bitiş kancasıyla bağlı. |
| **Masasız sağlayıcı oyunları** (`direct.service.js`) | Ayrı oyun sunucusu | King ve Kedi için tasarlanan akış: tur, giriş ve dağıtım sunucuda; sonuç HMAC imzalı. |
| **Eski Etkinlik paketleri** (`activity_games.service.js`, `plugins.service.js`) | Canlı veritabanındaki ZIP paketleri | v2.174.0'dan beri yalnız statik içerik; sunucu kodu ana API'de çalışmaz. |

Eksik olanlar:

- Lobi yalnız "otur / kalk / başlat" düzeyindeydi. Hazır durumu, geri sayım, kalıcı davet ve oyuncu çıkarma yoktu.
- Bakım modu ve oturum durum sürümü yoktu. Bu yüzden eski bir güncelleme yeni durumu ezebiliyordu.
- Gelecekteki sağlayıcılar için sağlık yoklaması ve sözleşme sürümü yoktu.

## 2. Tespit edilen mevcut oyunlar

| Oyun | Nerede | Bu sürümde |
|---|---|---|
| **Ludo** | Oda oyunu, motor sunucuda | Ortak lobiye bağlandı: hazır, geri sayım, davet, çıkarma. Kurallar değişmedi. TAMAMLANDI VE TEST EDİLDİ (sunucu); GERÇEK CİHAZDA DOĞRULANMADI. |
| **TEK** | Oda oyunu, motor sunucuda | Ludo ile aynı. |
| **Refleks** (`backend/game_host/public/games/refleks/v1`) | Oyun sunucusu iskeletindeki örnek/test oyunu | Değişmedi. Katalogda migration ile yayınlanan bir oyun değil. |
| **activity_games / game_plugins** | Canlı veritabanında | Değişmedi (v2.174.0 güvenlik kuralları korunuyor). |

## 3. Bulunamayan oyun kaynakları

- **King ve Kedi: KAYNAK EKSİKLİĞİ NEDENİYLE BEKLİYOR.** Depoda bu oyunların kaynağı yok. Bulunan tek kayıt sağlayıcı kiti (`backend/game_host/provider_kit.js`) ve belgeler (`docs/KING_KEDI_GAME_CENTER.md`, `docs/OYUN_PLATFORMU_2_174.md` §3).
  - Canlı veritabanında eski bir paket olarak bulunuyor olabilirler; canlıya erişilmedi.
  - Kaynak tahmin edilerek yeni bir King/Kedi yazılmadı.
- **Ortak tur mantığı:** istenen kural ("belli aralıkla herkes için tek tur, herkes kendi seçimini yapar, sonuç sunucuda bir kez belirlenir") sunucuda zaten `direct.service.js` içinde var: `providerOp` → `open` / `enter` / `settle`. Aynı olay ikinci kez işlenmez.
  - Oyun ekranı ve kuralları oyun sunucusunda olacağı için, kaynak gelmeden bağlanamaz.
- **Kaynak gelince yapılacaklar (eksik kaynak listesi):**
  - King ve Kedi'nin oyun sunucusu kodu (HTML5 arayüz ve kural motoru).
  - Tur süresi ve seçim kuralları (kaç seçenek, ne zaman kapanır).
  - Sonuç belirleme yöntemi ve rastgelelik kaynağı.
  - Coin modeli (giriş, havuz payı) ve owner'ın uygunluk kaydı.
- Bağlama adımları kod değişikliği gerektirmez; `docs/KING_KEDI_GAME_CENTER.md`'de anlatılıyor.

## 4. Rakip uygulamalarla karşılaştırma

Yalnız herkese açık mağaza metinleri incelendi. Rakiplerin uygulama içi akışı ve iç mekanizması **DOĞRULANAMADI**: uygulamalar kurulup denenmedi, kaynak kodlarına ya da marka tasarımlarına bakılmadı, hiçbir şey kopyalanmadı.

| Uygulama | Mağaza metninde görülen (kaynak) | TR Live'da |
|---|---|---|
| **Xena – Group Voice Party** (App Store id6478953714) | Sesli parti odaları; Ludo dahil yerleşik oyunlar; "doğrudan meydan okuma ya da açık maça katılma" (Android mağaza özeti) | Oda masası + eşleştirme lobisi vardı. Bu sürümde odadan davet ve kabul eklendi. |
| **Yalla Ludo** (App Store id1419536376) | VIP odada oda kurup arkadaş davet etme; davetin mesajlarda/sohbette görünmesi (geliştirici yanıtları); takım modu | Oda üyesine ya da (lobide) onaylı arkadaşa davet; anlık Katıl/Reddet penceresi; davet 5 dk geçerli. Takım modu yok (oyun kuralı; değiştirilmedi). |
| **YoHo** (App Store id1509635224) | Mağaza yorumlarında Ludo, UNO, Domino adları (docs/GAME_CENTER_FAZ1.md) | İç akış DOĞRULANAMADI. |
| **BIGO LIVE** (App Store id1077137248) | Resmî metinde canlı yayın ve oyun *yayını izleme*; Ludo/Domino merkezi yok | İç akış DOĞRULANAMADI. |

"Hazır durumu" özelliğine hiçbir mağaza metninde rastlanmadı. Bu sürümde eklenmesinin nedeni rakipler değil, istenen kapsam
(§4 lobi akışı).

## 5. Tespit edilen eksikler

Hepsi kaynak koddan kanıtlıdır ve bu sürümde kapatıldı:

1. Hazır durumu yoktu: masa sahibi kimin hazır olduğunu göremiyordu.
2. Başlatma anlıktı: geri sayım yoktu, iptal de edilemiyordu.
3. Davet yalnız bir anlık bildirimdi. Kabul ya da ret, süre ve tekrar engeli yoktu; kullanıcı masayı elle bulmak zorundaydı.
4. Masa sahibi bir oyuncuyu masadan çıkaramıyordu.
5. Oturum durumunun sürümü yoktu. Anlık olay ile yoklama yanıtı ters sırayla gelirse eski durum yenisini ezebiliyordu.
6. Bakım modu yoktu. Bir oyunu kısa süre kapatmanın tek yolu yayından kaldırmaktı.
7. Gelecekteki sağlayıcılar için sağlık yoklaması, sözleşme sürümü, harici oyun kimliği ve katalog doğrulaması yoktu.
8. Panelde oturum ayrıntısı (çıkan ve çıkarılan oyuncular, davetler, olay zaman çizelgesi) ve olay süzgeçleri yoktu.
9. Olay türü süzgecinde `_` joker karakter gibi çalışıyordu (`player_` süzgeci `player.` olaylarını da getiriyordu). Düzeltildi ve uçtan uca testle denetleniyor.

## 6. Gerçekleştirilen tasarım geliştirmeleri

TR Live'ın renkleri (altın, koyu mor), kart biçimi ve yazı tipleri korundu. Yeni ekranlar mevcut Game Center bileşenleriyle
(`GcPal`, `GcCover`, altın düğme) çizildi.

| Ekran / akış | Durum |
|---|---|
| Ortak lobi görünümü (`GcLobbyView`): oyun başlığı, giriş/havuz, koltuklar, masa sahibi tacı, hazır halkası ve rozeti, boş koltukta "Davet et", bekleyen davet sayısı | TAMAMLANDI VE TEST EDİLDİ (widget testleri); GERÇEK CİHAZDA DOĞRULANMADI |
| Geri sayım rozeti (`GcCountdown`); "animasyonları azalt" açıksa animasyon yok | TAMAMLANDI VE TEST EDİLDİ; GERÇEK CİHAZDA DOĞRULANMADI |
| Sonuç görünümü (`GcResultView`): sunucunun sıralaması ve ödülleri; istemci sonuç hesaplamaz | TAMAMLANDI VE TEST EDİLDİ; GERÇEK CİHAZDA DOĞRULANMADI |
| Davet kartı (`GcInviteCard`): Game Center ana ekranında ve odada açılır pencere olarak | TAMAMLANDI VE TEST EDİLDİ; GERÇEK CİHAZDA DOĞRULANMADI |
| Davet seçici: oda üyeleri ya da arkadaşlar, oturmuş olanlar hariç, en çok 20 kişi | KODLANDI AMA TEST EDİLMEDİ (ağ çağrısı gerektiriyor); GERÇEK CİHAZDA DOĞRULANMADI |
| Bakım rozeti: kartta "Bakımda", ayrıntıda not ve kapalı oyna düğmesi | TAMAMLANDI VE TEST EDİLDİ; GERÇEK CİHAZDA DOĞRULANMADI |
| Ana ekran, kategoriler, ayrıntı sayfası, geçmiş ve sıralama ekranları | Önceki sürümlerde vardı; bu sürümde yalnız bakım rozeti eklendi |

## 7. Gerçekleştirilen kod ve mimari geliştirmeleri

- **Adaptör katmanı** (`adapters.js`): her oyun türü kendi yeteneklerini bildirir. Tanımlı adaptörler: `internal_room` (Ludo/TEK), `internal_html5` ve `external` (lisanslı sağlayıcı).
  - Yetenekler: masa, eşleştirme, tek kişi, doğrudan, hazır, geri sayım, davet, çıkarma, izleme, sonuç kaynağı.
  - Oyun kuralları adaptörde değil, oyunun kendi motorunda kalır. Oyunlar ortak bir koda zorlanmadı.
  - İstemciye `capabilities` olarak gider; sunucu her işlemi ayrıca denetler.
- **Oturum motoru** (`sessions.service.js`): hazır, geri sayım (süreç zamanlayıcısı + kaçarsa düzenli tarama), çıkarma (iade ile), davet, davet yanıtı, bakım denetimi ve durum sürümü.
  - Kilit sırası mevcut kuralla aynı: önce kullanıcı, sonra oturum.
- **Uygulama denetleyicisi** (`GcLobbyController`):
  - Anlık olay (`gc_session`, `gc_kicked`) ve 4 sn'lik "değişti mi" yoklaması. Değişmeyen oturum yeniden indirilmez (`?rev=` → `{unchanged:true}`).
  - Uygulama arka plandayken yoklama durur, öne gelince yenilenir.
  - Geri sayım sunucu saatine göre hesaplanır, cihaz saati yanlış olsa da doğru sayar.
- **Sağlayıcı sözleşmesi** (`provider_contract.js`, `game_host/provider_kit.js`): sözleşme sürümü, imzalı sağlık yoklaması (5 dakikada bir, yalnız sağlık adresi tanımlı harici sağlayıcılar), yalnız doğrulayan katalog denetimi ve hata kodları tablosu.
  - Bugün tanımlı harici sağlayıcı yok; yoklama boşta çalışır, hiçbir kayıt eklenmedi.
- **Panel:** bakım modu, şu an bekleyen/süren masa sayısı, oturum ayrıntısı, olay süzgeçleri, sağlayıcı sağlığı ve "şimdi yokla", sözleşme bilgisi, katalog doğrulama.

## 8. Gerçekleştirilen mantıksal geliştirmeler

| Kural | Sunucu | Durum |
|---|---|---|
| Masa sahibi her zaman hazır sayılır. "Herkes hazır" istenirse eksik varken başlatma `409 not_ready` döner; masa sahibi "yine de başlat" ile başlatabilir. | `sessions.service.js` | TAMAMLANDI VE TEST EDİLDİ |
| Geri sayım (en çok 10 sn) sırasında katılma, davet, hazır değiştirme ve çıkarma kapalıdır. Çift dokunuş zararsızdır. Masa sahibi durdurabilir. Oyuncu sayısı en azın altına düşerse geri sayım durur. | aynı | TAMAMLANDI VE TEST EDİLDİ |
| Oyuncu çıkarma yalnız masa sahibinde ve oyun başlamadan önce yapılır. Giriş ücreti iade edilir; çıkarılan oyuncu bu masaya yeniden oturamaz ve davet edilemez. | aynı | TAMAMLANDI VE TEST EDİLDİ |
| Oda masasına yalnız oda üyeleri, eşleştirme lobisine yalnız onaylı arkadaşlar davet edilir. Engellenen kullanıcı davet edilemez; aynı kişiye ikinci bekleyen davet açılmaz. Davet 5 dk geçerlidir, oyun başlayınca kapanır. Kabul, normal katılma kurallarıyla (Coin girişi dahil) yapılır. | aynı | TAMAMLANDI VE TEST EDİLDİ |
| Son koltuğa iki eşzamanlı kabul gelirse biri oturur; diğeri 409 alır ve Coin'i düşmez. | aynı | TAMAMLANDI VE TEST EDİLDİ |
| Bakım modunda yeni oturum, eşleşme, katılma ve başlatma kapalıdır (`code: maintenance`). Bekleyen masa hemen kapanmaz: süresi dolunca ya da geri sayımı bitince girişler iade edilerek kapanır. Süren oyun sürer. Yayın sürümü değişmez. | aynı | TAMAMLANDI VE TEST EDİLDİ |
| Her oturum güncellemesi durum sürümünü (`rev`) bir artırır; istemci eski sürümü yenisinin üzerine yazmaz. | migration 145 tetikleyicisi + `gcIsNewer` | TAMAMLANDI VE TEST EDİLDİ |
| Masa sahibi çıkarsa oda masası kapanır ve girişler iade edilir (mevcut kural, uçtan uca testte yeniden denetlendi). | aynı | TAMAMLANDI VE TEST EDİLDİ |

**Finans:** yeni Coin akışı, cüzdan ya da defter yok. Giriş, iade ve dağıtım mevcut `activity_coins` yolundan yapılır. Panelden
Coin hareketi yapılmaz. Coin, Diamond ve Hil Coin bakiye kodu değişmedi.

**Yetki:** OWNER / ADMIN ayrımı korundu. Yayınlama, geri alma, uygunluk kaydı ve oturum iptali yalnız owner'da. Bakım modu, sağlayıcı yoklaması ve katalog doğrulama yöneticide; bunlar Coin hareketi ya da yayın değişikliği yapmaz.

## 9. Değiştirilen ve eklenen dosyalar

Sunucu:

- `backend/src/migrations/145_game_center_lobby.sql` (yeni)
- `backend/src/modules/game_center/adapters.js`
- `backend/src/modules/game_center/catalog.service.js`
- `backend/src/modules/game_center/direct.service.js`
- `backend/src/modules/game_center/game_center.routes.js`
- `backend/src/modules/game_center/provider_contract.js`
- `backend/src/modules/game_center/sessions.service.js`
- `backend/src/server.js`
- `backend/game_host/provider_kit.js`

Uygulama:

- `mobile/lib/game_center/gc_lobby.dart` (yeni)
- `mobile/lib/game_center/gc_models.dart`
- `mobile/lib/game_center/gc_api.dart`
- `mobile/lib/game_center/game_center_screen.dart`
- `mobile/lib/game_center/gc_home.dart`
- `mobile/lib/game_center/gc_detail.dart`
- `mobile/lib/game_center/gc_room.dart`
- `mobile/lib/screens/room/room_events.dart`
- `mobile/lib/screens/room_screen.dart` (yalnız iki import ve bir bayrak)
- `mobile/lib/l10n/en.dart`

Panel:

- `web/panel/src/modules/admin/game_center/game-center.tsx`

Testler:

- `backend/test/game_center_lobby_pg.test.js` (yeni)
- `backend/e2e/api.e2e.js`
- `backend/test/route_map.json`
- `mobile/test/gc_lobby_test.dart` (yeni)

Diğer:

- `.github/workflows/backend.yml`: yeni PostgreSQL testi eklendi. **Bu dosyayı ayrıca yüklemeniz gerekir**, çünkü ZIP iş akışı dosyalarını taşımaz.
- `tools/sql/geri_al_145_game_center_lobby.sql`
- `backend/package.json`, `mobile/pubspec.yaml`, `mobile/lib/version.dart` (sürüm)
- `CHANGES.md`

**LiveKit:** oda ses bağlantısını kuran ve yöneten dosyalara dokunulmadı (`room_livekit.dart` ve ses/mikrofon kodu). Oyun
paneli ve davet penceresi mevcut oda ekranının üstünde açılır. Oda ekranından çıkılmaz, mikrofon yeniden başlatılmaz.

## 10. Hazırlanan migration dosyaları

**`145_game_center_lobby.sql`** yalnız ekleme yapar. Mevcut satırları, mali kayıtları ve Coin hareketlerini değiştirmez.

- Yeni sütunlar: `gc_session_players.ready_at`, `gc_session_players.kicked_at`, `gc_sessions.rev`, `gc_sessions.starts_at`.
  - `rev` için tetikleyici var: yalnız aynı satırı değiştirir, başka tablo kilitlemez.
- Yeni tablo `gc_invites`. Kullanıcı sütunlarında bilerek yabancı anahtar yok; kilitlenmeyi önlemek için, gerekçesi dosyada yazılı.
- `gc_games` tablosuna bakım ve harici kimlik alanları.
- `gc_providers` tablosuna sağlık ve sözleşme alanları.
- PostgreSQL 11 ve sonrasında sabit varsayılanlı sütun eklemek tabloyu yeniden yazmaz.
- Yeni indeksler yalnız Game Center tablolarında. Bu tablolar `rooms` gibi büyük değil; canlıdaki boyutları bilinmiyor.

**Geri alma:** `tools/sql/geri_al_145_game_center_lobby.sql`. Yerelde denendi: uygula → geri al (şema 144, eklenen hiçbir
sütun/tablo kalmadı) → yeniden uygula → bir daha çalıştır (değişiklik yok).

- Geri almada davet kayıtları ve hazır/çıkarma zamanları silinir. Mali kayıtlar silinmez.
- **Geri alma sırası:** 145, 139, 138. 145, 138'in tablolarına bağlıdır (`gc_invites` → `gc_sessions`).
  `geri_al_138_game_center.sql` artık 145 geri alınmamışsa açık bir mesajla durur ve hiçbir şey değiştirmez. CI'daki
  138 provası (`backend/tools/migration_rehearsal_138.mjs`) da bu sırayla çalışır; denetimleri gevşetilmedi.
- Geri almadan önce uygulama 2.174.0 koduna dönmelidir. 2.175.0 kodu bu sütunları kullanır.

**Canlı veritabanında çalıştırılmadı.** Sunucu olağan güncellemede kendisi kurar.

## 11. Çalıştırılan testler ve gerçek sonuçları

Hepsi bu ortamda, yerel PostgreSQL 16.15 ile çalıştırıldı.

| Test | Sonuç |
|---|---|
| `backend/test/game_center_lobby_pg.test.js` (yeni, gerçek PostgreSQL) | 9/9 geçti |
| `game_center_pg`, `game_center_rules`, `game_host`, `game_origin` (değişen modüllerin mevcut testleri) | 47/47 geçti |
| `route_map.test.js` (11 yeni uç gözden geçirilip kayda eklendi) | 4/4 geçti |
| Uçtan uca: "Game Center ortak lobi" (gerçek sunucu süreci, boş veritabanı) | 1/1 geçti (süzgeç düzeltmesinden sonra yeniden) |
| Migration 145 uygula / geri al / yeniden uygula | Geçti |
| `flutter analyze --no-fatal-infos` (bütün uygulama) | Hata ve uyarı yok |
| `mobile/test/gc_lobby_test.dart` (yeni) | 20/20 geçti |
| Bütün Flutter testleri | 192/192 geçti |
| Panel: `tsc --noEmit` ve `eslint` | Hatasız. Panel tarayıcıda açılıp denenmedi. |

Bir test ilk çalıştırmada kaldı. Sağlık adresi düzenli ifadesindeki `{4,300}` tekrar sayısı PostgreSQL'in 255 sınırını aşıyordu.
Migration ve sunucu doğrulaması düzeltildi; test gevşetilmedi.

**İlk CI çalıştırmasında (commit `3db727c`) sunucu birim testi kaldı:**
- Kalan test: `i18n_messages.test.js`, "her fail() mesajının İngilizcesi var". Yeni sunucu mesajlarından 23'ünün İngilizce
  karşılığı yoktu.
- Hata benim eksiğimdi: CI'dan önce bütün birim takımını çalıştırmamıştım.
- Düzeltme: 25 İngilizce karşılık eklendi (`messages.en.json`). Test gevşetilmedi.
- Bu hata yüzünden aynı çalıştırmada uçtan uca iş hiç başlamadı (atlandı).

**İkinci CI'dan önce CI işlerinin hepsi yerelde, CI ile aynı sırayla çalıştırıldı:**

| Adım | Sonuç |
|---|---|
| Sunucu birim takımı (`npm test`) | 732 test: 718 geçti, 0 kaldı, 14 atlandı (önceden de atlanan) |
| Uçtan uca (`npm run test:e2e`, boş veritabanı) | İlk turda 1 test kaldı (aşağıda); düzeltmeden sonra 76 test: 74 geçti, 0 kaldı, 2 atlandı (yalnız `E2E_DB_ROLES=1` ile çalışanlar) |
| `npm run test:pg` | Geçti |
| Gerçek PostgreSQL testleri (5 dosya, `game_center_lobby_pg` dahil) | Geçti |
| Migration provası 134 | Geçti |
| Migration provası 138 | Bu turda geçti; ama lobi testi kaldığı için veritabanında Ludo oturumu yoktu. Gerçek durum ikinci CI'da ortaya çıktı (aşağıda). |

**Yerel provada bulunan iki sorun:**
1. **138 geri alma provası.** `gc_invites` tablosu `gc_sessions`'a bağlı olduğu için `geri_al_138` tek başına
   çalışamıyordu. Düzeltmeler:
   - Prova aracı önce 145'i geri alıyor; sıra 145 → 139 → 138.
   - `geri_al_138`, 145 geri alınmadan çalıştırılırsa açık bir mesajla duruyor ve hiçbir şey silmiyor.
2. **Uçtan uca "Game Center ortak lobi" testi tam takımda kaldı (katalog 404).**
   - Neden: önceki Game Center testi bayrağı doğrudan SQL ile geri açıyordu, ama sunucu bayrakları 10 sn önbellekte tutuyor.
     Hemen ardından gelen lobi testi bayrağı hâlâ kapalı gördü. Tek başına çalıştırıldığında bu yüzden geçiyordu.
   - Düzeltme: bayrağı değiştiren test, geri yükledikten sonra önbellek süresi kadar bekliyor. Hiçbir denetim gevşetilmedi.
   - Uygulama kodunda hata yok; sorun yalnız testlerin sırasıydı.

**İkinci CI çalıştırmasında (commit `4c25007`) sunucu işi son adımda kaldı:**
- Geçenler: birim testleri (Node 20 ve 22), uçtan uca 76 test (74 geçti, 0 kaldı, 2 atlandı), `test:pg`, gerçek
  PostgreSQL testleri, migration provası 134. Mobile işi iki dalda da geçti.
- Kalan: migration provası 138. Hata: "Ludo/TEK için Game Center oturumu kaydı var; geri alma yapılmadı."
- Neden: uçtan uca adımı ve prova aynı test veritabanını kullanıyor. Artık geçen ortak lobi testi, bu veritabanında
  iptal edilmiş bir Ludo oturumu bırakıyor. `geri_al_139` geçmiş dahil herhangi bir Ludo/TEK oturumu varken bilerek
  çalışmıyor (oturum kaydı silinmesin diye). Yani kilit doğru çalıştı; prova bu durumu hesaba katmıyordu.
- Yerel provada görülmemesinin nedeni: ilk yerel turda lobi testi kaldığı için Ludo oturumu oluşmamıştı. Düzeltmeden
  sonraki yerel turda da 138 provasını yeniden çalıştırmamıştım. Bu benim eksiğimdi.
- Düzeltme (`backend/tools/migration_rehearsal_138.mjs`): kilit gevşetilmedi. Prova, Ludo/TEK oturum kaydı bulursa:
  1. Önce `geri_al_139`'un reddettiğini ve hiçbir şeyi değiştirmediğini denetliyor (iki yeni denetim).
  2. Sonra yalnız bu test veritabanında (adı test/e2e/prova içermeyen veritabanında araç zaten çalışmıyor) ve yalnız
     Ludo/TEK oturumlarını siliyor. Ardından gelen geri alma zaten bütün gc_* tablolarını kaldırıyor.
- Yerel doğrulama, CI ile aynı sırayla ve aynı veritabanında: uçtan uca → `test:pg` → gerçek PostgreSQL testleri
  (32/32) → prova 134 (geçti) → prova 138. Eski prova aynı hatayla kaldı; yeni prova bütün denetimlerden geçti
  (Ludo/TEK reddi dahil; kullanıcı ve mali tablolar bayt bayt aynı).

CI sonucu §16'da.

## 12. Performans ölçümleri

**Bu sürümde performans ölçülmedi.** Açılış süresi, bellek, işlemci ve WebView RAM için sayı verilmiyor.

Tasarımda yük azaltmak için alınan önlemler (ölçülmemiş beklentiler, ölçüm değildir):

- Lobi yoklaması 4 sn'de bir yalnız sürüm numarasını sorar. Değişmeyen oturumda yanıt `{unchanged:true, rev}`'dir; tam görünüm indirilmez. Uygulama arka plandayken yoklama yapılmaz.
- Geri sayımda saniye göstergesi için ağ çağrısı yapılmaz; kalan süre sunucu saatine göre cihazda hesaplanır.
- Koltuk listesi en çok 12 koltuk çizer, fazlası "+n" olarak gösterilir.
- Sağlık yoklaması yalnız sağlık adresi tanımlı harici sağlayıcılar için, 5 dakikada bir, 3 sn zaman aşımıyla yapılır.

5, 10 ve 20 oyunculu oturum senaryoları ölçülmedi. Ludo en çok 4, TEK en çok 9 oyuncu alır. Eşzamanlılık yalnız doğruluk için
sınandı (son koltuğa eşzamanlı iki kabul).

## 13. Gerçek cihazda doğrulanmayan özellikler

Bu sürümdeki uygulama değişikliklerinin **hepsi GERÇEK CİHAZDA DOĞRULANMADI**. Telefonda denenmesi gerekenler:

1. Odada Ludo masası kurun, başka bir hesabı Game Center panelinden davet edin. Davet edilen telefonda Katıl/Reddet penceresi açılmalı. Katıl'a basınca oda sesi kesilmemeli, mikrofon yeniden başlamamalı.
2. Misafir "Hazırım" desin. Masa sahibinin ekranında yeşil halka görünmeli.
3. Masa sahibi "Başlat"a bassın. 3 saniyelik geri sayım iki telefonda da aynı anda bitmeli. Bir telefonun saati elle ileri alınsa bile sayım doğru olmalı.
4. Geri sayımda "Geri sayımı durdur" düğmesi çalışmalı.
5. Masa sahibi bir oyuncuyu çıkarsın. Çıkarılan oyuncuya "Masa sahibi seni bu masadan çıkardı." yazısı görünmeli; Coin'li masada giriş iade edilmeli.
6. Lobide beklerken uygulamayı arka plana alıp 1 dakika sonra geri açın. Lobi güncel görünmeli, oda sesi sürmeli.
7. Panelden oyunu bakıma alın. Uygulamada kartta "Bakımda" görünmeli ve yeni masa açılamamalı.
8. Düşük ve orta segment bir Android telefonda lobi açıkken takılma, ısınma ve pil tüketimi gözlenmeli.

## 14. Tamamlanamayan işler ve nedenleri

| İş | Neden |
|---|---|
| King ve Kedi'nin ortak tur ekranı | KAYNAK EKSİKLİĞİ NEDENİYLE BEKLİYOR (§3). Sunucu tarafı tur motoru hazır. |
| Gerçek bir sağlayıcı entegrasyonu | Anlaşma yapılmış sağlayıcı yok. Yalnız sözleşme ve arayüz hazırlandı; sahte sağlayıcı eklenmedi. |
| Takım modu, izleyici sohbeti gibi rakip özellikleri | Oyun kuralı değişikliği gerektirir ya da yeni özelliktir; istenen kapsamın dışında. |
| Performans ölçümleri (§12) | Gerçek telefon ve gerçek trafik gerektiriyor. |
| Panelin tarayıcıda denenmesi | Panel girişi owner/yönetici MFA'sı istiyor. Yalnız tip denetimi ve lint yapıldı. |
| iOS | Bu ortamda iOS derlemesi yok. Dart kodu platformdan bağımsız, ama iOS'ta denenmedi. |

## 15. Sonraki güvenli geliştirme adımları

1. Migration 145'i önce test ortamında kurun. `docs/CANLI_GECIS_PLANI_DB_2_173.md`'deki yedek ve geri alma kurallarını izleyin.
2. §13'teki cihaz listesini iki Android telefonla deneyin.
3. King/Kedi kaynağını canlıdan salt okuma ile dışa aktarın (`docs/OYUN_PLATFORMU_2_174.md` §3'teki sorgular). Ardından oyunu ayrı oyun sunucusuna taşıyın ve `direct.service.js` tur akışına bağlayın.
4. Lisanslı bir sağlayıcıyla anlaşma olursa: panelde sağlayıcıyı tanımlayın, sağlık adresini girin, kataloğu "doğrula" ile denetleyin. Taslak oyunları elle oluşturun, owner yayınlasın.
5. Gerçek kullanımda lobi yoklamasının sunucu yükünü ölçün (istek sayısı ve `unchanged` oranı). Gerekirse yoklama aralığını ayarlayın.

## 16. Dal, commit ve CI

- Dallar: `ccr-80e047e0-denetim` ve `ccr-80e047e0-r0c4op`.
- Sürüm 2.175.0+167.
- Commit'ler:
  - `c8f32d6`: sunucu lobi motoru ve migration 145.
  - `7d3c800`: uygulama lobi arayüzü.
  - `a2102cb`: panel ve olay süzgeci düzeltmesi.
  - `3db727c`: sürüm ve rapor. İlk CI burada çalıştı; sunucu birim testi kaldı (§11).
  - `674531f`: İngilizce mesajlar ve 138 geri alma sırası.
  - `4c25007`: uçtan uca test sırası düzeltmesi, rapor güncellemesi ve `docs/RAKIP_DURUM_ANALIZI_2_175.md`. İkinci CI
    burada çalıştı; sunucu işi migration provası 138'de kaldı (§11).
  - `f46e258`: rakip analizine APK imza bulgusu (yalnız belge, CI çalıştırılmadı).
  - Son commit: 138 provasının önceki testlerden kalan Ludo/TEK oturumunu hesaba katması. Üçüncü ve son CI bunun
    üzerinde çalıştı.
- Son kod commit'i: `7cd23ac`. Üçüncü CI'ın bütün işleri iki dalda da geçti:
  - Backend (birim Node 20 ve 22; uçtan uca, `test:pg`, gerçek PostgreSQL testleri, migration provası 134 ve 138):
    https://github.com/Trlive/Tr-Live/actions/runs/49021765808 (denetim) ·
    https://github.com/Trlive/Tr-Live/actions/runs/49021767652 (r0c4op)
  - Mobile (analyze, sürüm tutarlılığı, bütün Flutter testleri):
    https://github.com/Trlive/Tr-Live/actions/runs/49021765857 (denetim) ·
    https://github.com/Trlive/Tr-Live/actions/runs/49021767714 (r0c4op)
  - CI'daki 138 provası yeni denetimi de çalıştırdı: "Ludo/TEK oturum kaydı varken (1) 139 geri alma reddedildi".
  - Voice Engine bu sürümde değişmedi; son çalıştırması `3db727c` üzerinde geçti.
- Bu rapor güncellemesi yalnız belge olduğu için `[skip ci]` ile gönderildi.
