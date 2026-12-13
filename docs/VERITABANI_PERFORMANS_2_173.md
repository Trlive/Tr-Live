# TR Live v2.173.0 — Veritabanı performansı ve yük azaltma

Tarih: 2026-12-12 · Dal: `ccr-80e047e0-denetim` (ve `ccr-80e047e0-r0c4op`) · Önceki sürüm: v2.172.0

## Özet

Yerel ölçümde PostgreSQL yükünün neredeyse tamamı tek bir sorgudan geliyordu: uygulamanın her ana sayfa kullanıcısı için 20
saniyede bir çağırdığı oda listesi (`GET /api/rooms`). Sorgunun asıl maliyeti çalışması değil, PostgreSQL'in **JIT derlemesi**
ve **açık odalar için indeks olmaması**ydı. İki değişiklik yapıldı:

1. Uygulamanın kendi veritabanı bağlantılarında JIT kapalı (`database.js`; sunucu ayarına dokunulmadı).
2. Açık odalar için kısmi indeks (migration 144).

Yerel yük testinde (1500 ana sayfa kullanıcısı, yapay veri) önce sistem çöküyordu: isteklerin %96'sı hata verdi, oda listesi
p50 27,5 sn. Sonra **hiç hata yok**, oda listesi p95 54,5 ms, bağlantı havuzunda bekleyen istek ortalama 0,4.

**Önbellek ve Redis:** oda listesi için 3 sn'lik bir yanıt önbelleği yazıldı, ölçüldü (veritabanı süresini ayrıca ~%90
azaltıyordu) ama **teslim edilmedi**. Mevcut bir uçtan uca test, gizlenen kullanıcının oda kartından **hemen** kalkmasını
istiyor; önbellek bunu 3 sn geciktirdi (§5). Redis kurulmadı (§7–8). Finans, bakiye, yetki ve oturum koduna dokunulmadı.

**Sınır:** bütün ölçümler bu çalışma ortamındaki yerel PostgreSQL'de ve yapay veriyle yapıldı. Canlı sunucuya ve canlı
veritabanına bağlanılmadı; canlı istatistik okunmadı, sıfırlanmadı. Sayılar canlı kazancın kanıtı değildir (§17).

---

## 1. Mevcut veritabanı mimarisi (kaynak koddan)

| Konu | Durum | Kaynak |
|---|---|---|
| PostgreSQL | `postgres:18` görüntüsü, `shared_buffers=512MB`, `max_connections=100` | `deploy/oracle/compose.yml` |
| Sürücü | `pg` 8.x (kilitte `pg-pool` 3.14.0), Express 5, Node 20 (Docker) | `backend/package.json`, `package-lock.json` |
| Uygulama havuzu | `DATABASE_POOL_MAX` (kurulumda 20; kod varsayılanı 5, üst sınır 50), boşta 5 dk, bağlantı bekleme 15 sn, `statement_timeout` 30 sn, açık işlem 60 sn | `database.js`, `deploy/oracle/install.sh` |
| Finans havuzu | `FINANCE_DATABASE_URL` varsa ayrı, sınırlı yetkili rol; boyutu uygulama havuzunun yarısı (en az 2) | `database.js` |
| Uygulama süreçleri | A (uygulama) tek süreç. B (finans) ayrı sunucu; A ile iç API (mTLS + HMAC + outbox) üzerinden konuşur. A'nın iki kopyası çalışmıyor | `deploy/oracle/compose.yml`, `infrastructure/internal_auth/` |
| Gerçek zamanlı durum | WebSocket yayın merkezi süreç içi bellekte ("birden fazla örnekte Redis pub/sub gerekir"); oda üyeliği ve mikrofon PostgreSQL'de (`room_members`) | `infrastructure/websocket/realtime.js` |
| Redis / Memcached | **Yok.** Kodda yalnız "çoklu örnekte gerekir" yorumları var | `grep -ri redis backend/src` |
| Var olan süreç içi önbellekler | Uygulama ayarları 30 sn, sıralamalar 30 sn, owner kimlikleri 60 sn, SDUI, araç/WIP; oturum `last_used_at` en çok 5 dk'da bir yazılıyor; medya görselleri 48 MB | `app_config.service.js`, `leaderboards.routes.js`, `privilege.js`, `sessions.service.js` |
| Ölçüm altyapısı | Uç başına p50/p95/p99, yavaş SQL kaydı (parametre değerleri yazılmaz), havuz durumu: `GET /api/admin/metrics` | `infrastructure/observability/metrics.js` |
| Migration | Her dosya tek işlemde (`BEGIN … COMMIT`) ve danışma kilidiyle uygulanır; bu yüzden `CREATE INDEX CONCURRENTLY` migration içinde kullanılamaz | `migration_runner.js` |

**Sık çağrılan uçlar (uygulamanın zamanlayıcıları):**
- Ana sayfa oda listesi: kullanıcı başına 20 sn'de bir.
- Odadaki herkes için `heartbeat`: 60 sn'de bir (`room_members.last_seen_at` yazar).
- Gelen kutusu: 3 dk'da bir. Oyun merkezi: 4 sn'de bir (yalnız açıkken).
- Her kimlikli istekte oturum doğrulaması: tek bir birincil anahtar sorgusu (`users JOIN user_sessions`, ~0,04 ms).

## 2. Tespit edilen en büyük darboğazlar

Yöntem:
- Yerel PostgreSQL 16.15, `pg_stat_statements` ve `EXPLAIN (ANALYZE, BUFFERS)` ile.
- Uygulama kendi koduyla çalıştırıldı; iş yükü uygulamanın gerçek zamanlayıcılarını taklit etti (§3).
- Canlı veritabanında `EXPLAIN ANALYZE` çalıştırılmadı.

1. **Oda listesinde JIT derlemesi.** `GET /api/rooms` her açık oda için ~15 alt sorgu çalıştırır: üye sayısı, mikrofon, son
   30/5 dk hediye toplamı, PK, avatarlar, görünüm öğeleri. Planlayıcı maliyet tahmini `jit_above_cost` (100 bin) eşiğini aşınca
   PostgreSQL sorguyu LLVM ile derliyor. 500 bin eşiği de aşılınca derlemeye optimizasyon ve satır içi açma ekleniyor.
   - Girişli kullanıcı, 200 açık oda, tek çalıştırma: **1956 ms**. Bunun **1862 ms'si JIT** (optimizasyon 1121 ms, kod üretimi
     638 ms, satır içi açma 90 ms). Planlayıcı maliyeti 737 bin.
   - Aynı sorgu, istatistikler tazelendikten sonra: maliyet 386 bin, süre 172–257 ms, bunun 122–144 ms'si JIT.
   - Sorgunun kendisi (JIT'siz) 35,7 ms. Ölçüm ayrıntısı §4'teki tabloda.
   - Yük altında oda listesinin ortalama süresi **1,5–2,3 sn**'ye çıktı. JIT işlemciye bağlı olduğu için eşzamanlı istekler
     birbirini yavaşlattı.
2. **`rooms.is_active` üzerinde indeks yok.** `rooms` her oda açılışında yeni satır alır; kapanan oda silinmez, `is_active =
   FALSE` olur. Yapay veride 100 200 satırın 200'ü açık. Şu sorgular her çağrıda tabloyu baştan sona tarıyordu:
   - oda listesi,
   - oda temizleyici (30 sn'de bir),
   - "açık odam var mı" sorguları.

   Önceki yükte `rooms` üzerinde 2206 tam tarama yapıldı ve 143 milyon satır okundu.
3. **Gizli kullanıcı temizleyicisi** (`privacy.service.js`, 5 dk'da bir çalışan `UPDATE users …`): 4,9 sn sürüyordu, tamamı JIT.
4. **Bağlantı havuzu baskısı.** Bu, 1. ve 2. maddenin sonucu. Önceki yükte 20 bağlantının hepsi oda listesinde saniyelerce
   meşguldü. Havuz kuyruğunda binlerce istek birikti ve istekler 15 sn (bağlantı bekleme sınırı) ile 30 sn arasında hata verdi.
   Havuz boyutu sorun değildi; sorun sorgu süresiydi. Bu yüzden PgBouncer gibi yeni bir araç değerlendirilmedi.

İncelenip **sorun bulunmayan** başlıklar:
- **N+1:** oda listesi tek sorgu, üye listesi tek sorgu.
- **Sayfalama:** liste 300 satırda kesiliyor, 100'ü dönüyor.
- **`SELECT *`:** sıcak yollarda etkisi ölçülemeyecek kadar küçük.
- **Yazma maliyeti:** en sık yazma `heartbeat`, 0,07 ms.
- **Kimlik doğrulama:** 0,04 ms, güvenlik kararı olduğu için önbelleğe alınamaz.
- **Autovacuum:** yerelde varsayılan ayarda sorun görülmedi; canlıda ayrıca bakılmalı (§17).

## 3. Optimizasyon öncesi ölçümler

**Ortam ve iş yükü:**
- 4 çekirdekli, 16 GB çalışma ortamı. PostgreSQL 16.15, uygulama (Node 22) ve yük üreteci aynı makinede.
- `shared_buffers` 256 MB, havuz 20 bağlantı.

**Veri (yapay):**
- 30 000 kullanıcı.
- 100 200 oda (200 açık) ve 2800 oda üyesi.
- 304 000 hediye kaydı (4000'i son 30 dk'da).
- 30 000 takip, 8000 oturum.

**Yük:**
- 2800 oda üyesi 60 sn'de bir `heartbeat` gönderir.
- 500 ("orta") veya 1500 ("yüksek") ana sayfa kullanıcısı 20 sn'de bir oda listesi ister. Süzgeç karışımı: %20 görüntülü,
  ~%24 sesli + TR, ~%56 sesli.
- 100 kişi oda gezer: katıl → üyeler, mesajlar, şans çantası, roket, PK, hediye kataloğu → 5–15 sn sonra çık.
- Saniyede: 5 profil, 3 `me`, 3 ayar, 3 rozet, 2 uyarı, 3 sohbet, 1 hediye gönderimi.

**İş yükü hatası:** sohbet isteği yanlış alan adıyla (`body` yerine `text`) gönderildi ve her turda 400 aldı. Bu hata bütün
turlarda aynıydı. Aşağıdaki "hata" sütunu sohbeti saymaz.

| Tur (öncesi: JIT açık, indeks yok) | Süre | İstek/sn | Hata (sohbet hariç) | Oda listesi p50 / p95 | Veritabanı süresi (toplam) | Oda listesinin payı | Havuz kuyruğu ort. / en çok | Olay döngüsü p99 / en çok | Süreç belleği |
|---|---|---|---|---|---|---|---|---|---|
| Orta (500) | 152 sn | 83,1 | 11 014 / 12 248 | 21,7 sn / 29,4 sn | 2532,6 sn | %99,1 (1079 çağrı, ort. 2325 ms) | 2679 / 5103 | 159 ms / 2523 ms | 419 MB |
| Yüksek (1500) | 182 sn | 117,4 | 20 270 / 21 003 | 27,5 sn / 30,0 sn | 2814,0 sn | %99,8 (1923 çağrı, ort. 1460 ms) | 3338 / 7975 | 344 ms / 1994 ms | 546 MB |

Hataların hepsi 503 (havuzdan 15 sn'de bağlantı alınamadı) veya 30 sn istemci zaman aşımı. Bu tabloda istek sayısı düşük
görünüyor, çünkü istekler bitmeden bekliyordu; az olması "az yük" anlamına gelmiyor. "Havuz kuyruğu" saniyede bir okunan,
bağlantı bekleyen istek sayısıdır (`pool.waitingCount`), süre değildir.

## 4. Düzeltilen SQL ve backend sorunları

| # | Dosya | Eski davranış | Yeni davranış | Neden |
|---|---|---|---|---|
| 1 | `backend/src/infrastructure/database/database.js` | Uygulama ve finans havuzu bağlantıları sunucu varsayılanıyla, JIT açık çalışıyordu | Her yeni havuz bağlantısının ilk komutu `SET jit = off`. Komut `pg-pool`'un `onConnect` kancasıyla, bağlantı isteğe verilmeden ÖNCE tamamlanır (üst üste sorgu yok). Hata verirse yok sayılır, bağlantı eski davranışla çalışır. Sunucu ayarı (`postgresql.conf`, `ALTER SYSTEM`) değişmez. `DB_JIT=on` eski davranışa döner | §2.1 ve §2.3: kısa sorgularda derleme kazanç getirmiyor, bedeli 0,1–1,9 sn |
| 2 | `backend/src/migrations/144_rooms_active_index.sql` (yeni) | `is_active` üzerinde indeks yok | `CREATE INDEX IF NOT EXISTS idx_rooms_active_created ON rooms (created_at DESC) WHERE is_active` | §2.2. Yalnız açık odaları tutar (yerelde 16 kB) |
| 3 | `tools/sql/geri_al_144_rooms_active_index.sql` (yeni) | — | `DROP INDEX CONCURRENTLY` + `schema_migrations` satırını siler; veriye dokunmaz | Geri alma |

**İki düzeltmenin ayrı etkisi** (tek sorgu, girişli kullanıcı, 200 açık oda, üçer çalıştırma, `EXPLAIN ANALYZE`; indeks bir
işlem içinde silinip işlem geri alındı):

| | JIT açık | JIT kapalı |
|---|---|---|
| İndeks yok | 172–257 ms (maliyet 386 bin; JIT 122–144 ms). Maliyet 737 bin iken 1956 ms | 35,7 ms |
| İndeks var | 15,8–17,0 ms (maliyet 51 bin, eşiğin altında, JIT devreye girmez) | 15,8–16,0 ms |

Bugünkü oda sayısında indeks tek başına yetiyor, çünkü maliyet eşiğin altına iniyor. JIT kapatma şu durumlara karşı güvence:
açık oda sayısı arttıkça maliyet yeniden 100 bini aşabilir (yerel planda ~330+ açık oda), başka sorgular da eşiği aşabilir
(gizli kullanıcı temizleyicisi gibi).

**Bu sürümde SQL metni değişmedi.** Oda listesi sorgusu, puanlaması ve yanıt biçimi aynı; API sözleşmesi aynı.

**İndeks kurulumunun kilit ve süre riski (migration 144):**
- Çalıştırıcı her dosyayı tek işlemde uyguladığı için indeks `CONCURRENTLY` olmadan kurulur. Kurulum süresince `rooms`
  tablosuna **yazma bekler** (oda açma, kapama, ayar); okuma sürer.
- Yerel ölçüm: 100 200 satır / 19 MB tabloda **24 ms**.
- Canlı tablo boyutu bilinmiyor. Kurulum tabloyu bir kez baştan sona okuduğu için süre tablo boyutuyla artar; canlı süre ölçülmedi.

Çok büyük bir tablo için seçenek: güncellemeden önce yönetici, işlem dışında
`CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_rooms_active_created ON rooms (created_at DESC) WHERE is_active;` çalıştırır.
Migration 144 de `IF NOT EXISTS` sayesinde bir şey yapmadan geçer.

## 5. Önbelleğe alınan veri ve süreleri

**Bu sürümde yeni önbellek yok.** Var olan önbellekler (uygulama ayarları 30 sn, sıralamalar 30 sn vb.) değişmedi.

**Denenen ve teslim edilmeyen önbellek: oda listesi yanıtı (3 sn).**

Tasarım:
- Süreç içi, cache-aside.
- Aynı anahtar için tek veritabanı okuması (single-flight).
- TTL'e ±%15 sapma.
- Sürüm numarası: temizlikten önce başlamış bir okuma, eski sonucu önbelleğe geri yazamaz.
- Oda açma, kapama, ayar ve kapak değişikliği işlem kaydedildikten sonra önbelleği boşaltır.
- Gizli odası olan görüntüleyici, arama ve "takip ettiklerim / yakındakiler" süzgeci önbelleği kullanmaz.

Bu tasarım ve 15 birim testi `3962b99` commit'inde duruyor; bu sürümde kaldırıldı. Testlerin hepsi geçmişti: isabet/ıska, TTL, sapma, stampede, eski yazımın engellenmesi, hata, boyut
tavanı, iki süreç tutarlılığı, kullanıcılar arası sızıntı ve finans kodunun önbelleği kullanmaması.

Ölçülen ek kazanç (§11 ile aynı koşullar):

| Tur | Önbelleksiz veritabanı süresi | Önbellekli | Oda listesi p95 önbelleksiz → önbellekli |
|---|---|---|---|
| Orta (500) | 53,6 sn (ilk turda 49,0 sn) | 9,0 sn | 34,4 → 11,5 ms |
| Yüksek (1500) | 141,4 sn | 10,4 sn | 54,5 → 12,8 ms |

**Neden teslim edilmedi:** uçtan uca test `oda listesi: kart avatarları (gizli/hayalet hariç) ve "Yeni yayıncı" süzgeci`
iki şeyi bekliyor:
- Gizlenen kullanıcının avatarı oda kartından **hemen** kalkmalı.
- Hesabı eskiyen yayıncı "Yeni yayıncı" süzgecinden hemen düşmeli.

Önbellek bu değişiklikleri 3 sn geç gösterdi ve test kırıldı (yerel çalıştırma: 74 testin 1'i). Bunun bir gizlilik garantisi
olduğunu değerlendirdim. Test gevşetilmedi, önbellek kaldırıldı.

Önbelleği gizliliği bozmadan tutmanın tek yolu, kullanıcıya bağlı alanları (sahip kimliği, avatarlar, hayalet hariç sayılar,
kullanıcı süzgeçleri) her istekte taze okumak. Plan ölçümüne göre bu alanlar sorgunun en pahalı kısmı (avatarlar tek başına
~%43). Önbelleğe gerçekten uygun kalan kısım (hediye toplamları, ~%19) ek altyapıyı haklı çıkarmıyor. Ayrıca JIT ve indeks
düzeltmesinden sonra sistem ölçülen yükte zaten sağlıklı (§11); önbelleğin **gerekli** olduğu kanıtlanmadı.

Ne zaman yeniden düşünülmeli: canlıda oda listesi veritabanı süresinin büyük kısmını yine tutuyorsa (bkz. §17.3). O zaman
yalnız kullanıcıdan bağımsız oda istatistikleri (hediye toplamları, PK, şans çantası) kısa süre önbelleğe alınabilir; kullanıcı
alanları taze kalır.

**Önbelleğe alınmayan ve ölçümde ucuz çıkan diğer veriler:**
- Hediye kataloğu, seviyeler, rozetler: en pahalı 15 sorgu arasında değiller.
- Herkese açık profil: 0,3 ms. Yanıtta görüntüleyiciye bağlı alanlar var ve her görüntüleme ziyaretçi kaydı yazıyor.

## 6. Önbellek dışında bırakılan kritik veriler

Şunların tek doğruluk kaynağı PostgreSQL ve mevcut işlem, kilit, idempotency ve defter kurallarıdır. Hiçbirine dokunulmadı;
hiçbiri önbelleğe alınmadı; write-behind veya gecikmeli yazım eklenmedi:
- Coin ve Diamond bakiyeleri, kullanıcı cüzdanları.
- Satın alma ve ödeme; para yatırma ve çekme.
- Coin hareketleri; hediye finans işlemleri.
- Yayıncı kazançları ve hak edişler; ajans, bayi ve komisyon hesapları; maaş ve ödeme kayıtları.
- Fasulye ve Hil Coin dönüşümleri.
- Oyun girişi, tahsilat ve ödül dağıtımı.
- Owner, admin ve finans yetkileri; oturum iptali ve güvenlik kararları.

JIT kapatma finans havuzunu da kapsıyor. Bu yalnız sorgunun nasıl çalıştırılacağını değiştirir; sorgunun sonucunu, işlem
davranışını ve kilitleri değiştirmez.

## 7. Redis gerekli görüldü mü?

**Hayır.** Darboğaz ölçümle bulundu ve önbelleksiz çözüldü: JIT ve indeks düzeltmesinden sonra yüksek yükte hata yok,
havuzda bekleme yok denecek kadar az (§11). Uygulama sunucusu (A) tek süreç; Redis'in çözeceği "süreçler arası ortak durum"
ihtiyacı bugün yok. Oracle sunucusunun RAM ve CPU payı ölçülmeden yeni bir servis kurulmadı.

## 8. Redis'in kullanılmamasının teknik gerekçesi ve ne zaman gerekir

- Önbelleğe alınacak, gizliliği bozmayan ve ölçümle gerekli görünen bir veri kalmadı (§5).
- Redis eklemek yeni bir servis, bellek bütçesi (PostgreSQL'in payından), ağ/ACL yönetimi ve yeni bir arıza noktası demek.
  Bu çalışmanın sonucunu değiştirmezdi.
- **Redis şu durumda gerekir:** A uygulaması birden fazla süreçte veya sunucuda çalıştırılacaksa. O zaman ortak bir katmana
  taşınması gerekenler zaten belli:
  - gerçek zamanlı yayın merkezi (`realtime.js`, pub/sub),
  - birleşik hediye sayacı (`combo.rules.js`),
  - iç API nonce deposu (`hmac.js`; PostgreSQL deposu da var).

  Bu bir önbellek kararı değil, çoklu süreç kararıdır.

## 9. Tek ve çok sunuculu tutarlılık yöntemi

- Yeni önbellek olmadığı için yeni bir tutarlılık riski de yok. Bütün okumalar eskisi gibi doğrudan PostgreSQL'den.
- `SET jit = off` her bağlantıya ayrı ayrı uygulanır. A ve B sunucuları aynı kodla aynı davranışı alır; sunucular arası
  koordinasyon gerekmez.
- A ↔ B finans akışı (outbox, idempotency) değişmedi.
- Denenen önbelleğin tasarımı (sürüm numarası, temizliğin işlemden sonra yapılması, çok süreçte bayatlığın en çok TTL kadar
  sürmesi) §5'te. İki süreç senaryosu birim testiyle gösterilmişti; kod teslim edilmedi.

## 10. Önbellek arızası ve güvenli geri dönüş

Önbellek olmadığı için önbellek arızası da yok. Yeni kodun kendi arıza davranışı:
- `SET jit = off` reddedilirse (örneğin araya giren bir bağlantı havuzlayıcısı bu ayarı kabul etmezse) hata yok sayılır.
  Bağlantı normal çalışır, yalnız JIT sunucu ayarında kalır; uygulama durmaz.
- `DB_JIT=on` ortam değişkeni yeni sürüm gerekmeden eski davranışa döndürür.
- İndeks sorun çıkarırsa `tools/sql/geri_al_144_rooms_active_index.sql` ile silinir; sorgular eski planlarına döner.

## 11. Optimizasyon sonrası ölçümler

Her turdan önce veritabanı aynı başlangıç durumuna getirildi (200 açık oda, 2800 üye, son 30 dk hediyeleri tazelendi; betik:
`restore.sql`). Sonra aynı iş yükü 150 sn çalıştırıldı. Kod: JIT kapalı + migration 144 indeksi; oda listesi SQL'i
değişmemiş haliyle.

| Tur (sonrası) | İstek/sn | Hata (sohbet hariç) | Oda listesi p50 / p95 / p99 | Odaya katılma p99 | Heartbeat p99 | Hediye gönderme p95 | Havuz kuyruğu ort. / en çok | Olay döngüsü p99 / en çok |
|---|---|---|---|---|---|---|---|---|
| Orta (500) | 142,5 | 0 | 21,8 / 34,4 / 50,1 ms | 44,1 ms | 27,0 ms | 47,4 ms | 0,03 / 19 | 12,9 / 37 ms |
| Yüksek (1500) | 192,2 | 0 | 22,4 / 54,5 / 124,9 ms | 437,1 ms | 164,8 ms | 114,5 ms | 0,4 / 57 | 19,5 / 54 ms |

Öncesiyle karşılaştırma (yüksek yük): oda listesi p50 27,5 sn → 22,4 ms. İsteklerin %96'sı hata veriyordu → 0 hata. Havuz
kuyruğu ortalaması 3338 → 0,4. Olay döngüsü p99 344 → 19,5 ms.

Yüksek yükte odaya katılma ve heartbeat p99 hâlâ yüksek (437 ms, 165 ms). Nedeni: oda listesi saniyede ~75 kez çalışıyor ve
4 çekirdeği (PostgreSQL, Node ve yük üreteci birlikte) paylaşıyor. Denenen önbellekle bu değerler 40 ms ve 32 ms'ye iniyordu
(§5). Canlı sunucuda yük üreteci aynı makinede olmayacağı için bu sayılar canlıyı temsil etmez.

Turdan tura oynama: aynı orta yük turu iki kez çalıştırıldı; veritabanı süresi 49,0 sn ve 53,6 sn çıktı (~%10).

## 12. Veritabanı sorgu yükündeki gerçek değişim

| Tur | Biten sorgu | Veritabanı süresi | Saniyede veritabanı süresi | Okunan paylaşılan blok | `rooms` tam tarama / okunan satır |
|---|---|---|---|---|---|
| Yüksek, öncesi (182 sn) | 22 118 | 2814,0 sn | 15,5 sn/sn | 47,7 milyon | 2206 / 143,3 milyon |
| Yüksek, sonrası (152 sn) | 173 478 | 141,4 sn | 0,93 sn/sn | 91,3 milyon | 4 / 0,4 milyon |

Nasıl okunmalı:
- **Önce:** veritabanı doymuştu. 20 bağlantı sürekli meşguldü; JIT derlemesi işlemciyi paylaşırken saniyede 15,5 saniyelik
  sorgu süresi birikiyordu. Buna karşın isteklerin yalnız ~%3,5'i tamamlanabildi. Sorgu sayısı az, çünkü istekler bitemiyordu.
- **Sonra:** isteklerin hepsi bitiyor ve sorgu sayısı 7,8 kat fazla. Veritabanı süresi ise saniyede 0,93 sn'ye indi.
  Bunun %94'ü hâlâ oda listesi (11 269 çağrı, ortalama 11,8 ms).
- Blok okuması arttı, çünkü artık bütün oda listesi istekleri gerçekten çalışıyor. Önce çoğu bağlantı beklerken düşüyordu.

Bu sayıları "canlıda veritabanı yükü %X azaldı" diye okumayın. Canlı yük dağılımı bilinmiyor (§17).

## 13. CPU / RAM etkisi (yalnız yerel)

| Tur | Node işlemci süresi (kullanıcı + sistem) | Node bellek (RSS) |
|---|---|---|
| Orta, öncesi | 20,2 sn (istekler beklediği için düşük) | 419 MB |
| Orta, sonrası | 52,5 sn (17 kat daha çok istek tamamlandı: 21 209'a karşı 1234) | 147 MB |
| Yüksek, öncesi | 29,5 sn | 546 MB |
| Yüksek, sonrası | 77,4 sn (39 kat daha çok istek tamamlandı: 28 766'ya karşı 733) | 228 MB |

- Bellek düştü, çünkü artık bekleyen binlerce isteğin durumu bellekte tutulmuyor.
- PostgreSQL işlemcisi ayrıca ölçülmedi. Veritabanı süresindeki düşüş (§12) dolaylı göstergedir: JIT derlemesi saf işlemci işidir.
- Yeni kod kalıcı bellek tutmuyor. Bağlantı başına bir `SET` komutu çalışıyor; bağlantılar 5 dk boşta kalınca kapandığı için
  bu komut seyrek çalışır.

## 14. Test ve CI sonuçları

Yerel (bu makinede, son kod üzerinde birer kez):

| Kontrol | Sonuç |
|---|---|
| Sunucu birim testleri (`npm test`) | 716 test: 702 geçti, **0 kaldı**, 14 atlandı (gerçek veritabanı isteyen testler; önceden de atlanıyordu) |
| Uçtan uca testler (yeni, boş veritabanı, migration'lar sıfırdan) | 74 test: 72 geçti, **0 kaldı**, 2 atlandı (ayrı veritabanı rolü isteyen testler; önceden de atlanıyordu) |
| `db_jit_pg.test.js` (gerçek PostgreSQL 16.15) | 2/2 geçti; `pg_jit_available=true`, `jit_above_cost=100000` |
| Migration 144 geri alma + yeniden uygulama | Geri alma betiği indeksi ve `schema_migrations` satırını sildi; migration yeniden çalıştı, indeks aynı tanımla kuruldu |
| `npm run check` (şema, panel, WebView denetimleri) | geçti |

Önbellek denemesinde (`3962b99`) uçtan uca test "gizli kullanıcının avatarı kartta yok" **kaldı** (§5). Test gevşetilmedi;
önbellek kaldırıldı (`a62a8aa`) ve test yukarıdaki son koşuda geçti.

CI (son kod commit'i, tek çalıştırma):

Commit `8c224d3`, iki dalda aynı sonuç; hepsi **geçti**:

| İş akışı | İş | Sonuç | Bağlantı (`ccr-80e047e0-denetim` / `ccr-80e047e0-r0c4op`) |
|---|---|---|---|
| Backend | birim (Node 20 ve 22) | 716 test: 693 geçti, **0 kaldı**, 23 atlandı (CI'da bulunmayan ayar/araç isteyenler) | https://github.com/Trlive/Tr-Live/actions/runs/48969754638 / https://github.com/Trlive/Tr-Live/actions/runs/48969753082 |
| Backend | uçtan uca + gerçek PostgreSQL 18 testleri | uçtan uca 74: 72 geçti, 0 kaldı, 2 atlandı; gerçek PG adımı 23/23 (yeni `db_jit_pg` dahil) | aynı çalıştırmalar |
| Mobile | analyze + sürüm tutarlılığı + Flutter testleri | geçti (sürüm 2.173.0 = 2.173.0; 167 Flutter testi geçti) | https://github.com/Trlive/Tr-Live/actions/runs/48969754691 / https://github.com/Trlive/Tr-Live/actions/runs/48969753100 |

CI'daki gerçek PostgreSQL bilgisi (üretimle aynı `postgres:18` görüntüsü):
`PostgreSQL 18.7 (Debian 18.7-1.pgdg13+5) | pg_jit_available=true | jit_above_cost=100000`.
Yani bu görüntüde JIT **var ve varsayılan açık**; yerelde ölçülen JIT gecikmesi üretim görüntüsünde de oluşabilir. Canlı
sunucunun aynı görüntüyü kullandığı yalnız `compose.yml`'den biliniyor, canlıda doğrulanmadı (§17).

## 15. Değişen dosyalar ve migration durumu

| Dosya | Değişiklik |
|---|---|
| `backend/src/infrastructure/database/database.js` | JIT kapalı (`onConnect`), `DB_JIT=on` ile geri dönüş |
| `backend/src/migrations/144_rooms_active_index.sql` | Yeni: açık odalar kısmi indeksi |
| `tools/sql/geri_al_144_rooms_active_index.sql` | Yeni: geri alma |
| `backend/test/db_jit_pg.test.js` | Yeni: gerçek PostgreSQL'de `jit = off` (sorgu ve işlem bağlantısı), sunucu ayarının değişmediği, indeksin varlığı ve tanımı; CI günlüğüne PostgreSQL sürümü ve JIT desteği yazılır |
| `.github/workflows/backend.yml` | Yukarıdaki test gerçek PostgreSQL adımına eklendi |
| `backend/e2e/api.e2e.js` | Oda listesi tazelik denetimleri eklendi (yeni oda hemen görünür, şifre hemen kilit gösterir, kapanan oda hemen düşer, gizli oda yalnız sahibine ve üyesine görünür, girişsiz listede yok); mevcut testler değişmedi |
| `backend/package.json`, `mobile/pubspec.yaml`, `mobile/lib/version.dart` | Sürüm 2.173.0+165 |
| `CHANGES.md`, `docs/VERITABANI_PERFORMANS_2_173.md` | Değişiklik kaydı, bu rapor |

**Migration 144 canlı veritabanında ÇALIŞTIRILMADI.** Sunucu olağan güncellemede migration'ları kendisi uyguladığında kurulur
(§4'teki kilit notuna bakın). Migration 143 de (ses motoru bayrakları) canlıda çalıştırılmadı; durumu değişmedi.

## 16. Dal, HEAD ve commit'ler

- Dallar: `ccr-80e047e0-denetim` ve `ccr-80e047e0-r0c4op` (ikisi aynı yerde).
- Başlangıç: `c64ab9ebbd42a5f03d16abbce5f22b8754c2a67f` (v2.172.0 teslimi).
- Son kod commit'i (CI bunun üzerinde koştu): `8c224d3efa846445088c6982fbf00cb97db07067`.

| Commit | İçerik |
|---|---|
| `3962b99` | JIT kapalı, migration 144, oda listesi için 3 sn önbellek (deneme), testler, sürüm 2.173.0+165 |
| `a62a8aa` | Önbellek kaldırıldı: gizlenen kullanıcı kartta 3 sn görünmeye devam ediyordu (§5); tazelik testleri kaldı |
| `8c224d3` | Rapor: yerel test sonuçları |
| (bu commit) | Rapor: CI sonuçları `[skip ci]` |

Ara commit'lerde CI bilerek atlandı (`[skip ci]`); CI yalnız son kod üzerinde bir kez koştu.

## 17. Henüz gerçek sunucuda doğrulanmamış noktalar

1. **Canlıda JIT var mı?** Kazanç yalnız JIT destekli PostgreSQL derlemesinde olur. CI'da üretimle aynı `postgres:18` görüntüsünde
   (18.7) JIT var çıktı (§14); canlının bu görüntüyü kullandığı doğrulanmadı. Canlıda uygulama rolüyle:
   `BEGIN; SET LOCAL jit = on; SELECT pg_jit_available(); COMMIT;`.
   **Düzeltme (2026-12-12):** burada önerilen "güncellemeden sonra `SHOW jit;`" yanlış bir doğrulama. `SHOW` yalnız komutu
   çalıştıran oturumun ayarını gösterir, uygulamanın bağlantılarını göremez. Doğru yöntem:
   `docs/CANLI_GECIS_PLANI_DB_2_173.md` §5.3 ve §12 T2-c (uygulamanın kendi bağlantısından `jit` okunur). Ayrıca `DB_JIT=on`
   geri dönüşü sunucu panelinin ayar ekranında yok; terminal gerektirir (aynı belge §15.3).
2. **Canlı tablo boyutu:** önce panel ve tabloyu taramayan katalog tahmini (`docs/CANLI_GECIS_PLANI_DB_2_173.md` §7, §12 T5).
   **Düzeltme (2026-12-12, revizyon 2):** burada önerilen `SELECT count(*) … FROM rooms` indeks yokken bütün tabloyu tarar;
   yalnız koşullu, isteğe bağlı ek kontrol olarak kullanılmalı (aynı belge §7.3). Kurulum süresi yalnız tablo boyutundan
   hesaplanamaz (aynı belge §8).
3. **Canlı en pahalı sorgular:** `pg_stat_statements` canlıda etkin mi bilinmiyor; bu çalışmada canlıya bağlanılmadı.
   - Etkinse: güncellemeden önce ve bir gün sonra `total_exec_time` sırasıyla ilk 20 sorgu karşılaştırılmalı. İstatistik
     sıfırlanmadan, iki anlık görüntünün farkıyla.
   - Etkin değilse: `/api/admin/metrics` içindeki `GET /api/rooms` p95 ve yavaş SQL listesi aynı amaçla kullanılabilir.
4. **Gerçek kullanıcı dağılımı:** yerel iş yükü uygulamanın zamanlayıcılarından türetildi (20 sn liste, 60 sn heartbeat …).
   Gerçek oranlar farklı olabilir. Canlı için kazanç yüzdesi iddia edilmiyor.
5. **Ayrı veritabanı sağlayıcısı / havuzlayıcı:** `database.js` yorumları veritabanının ayrı bir sunucuda (Aiven) olabileceğini
   söylüyor. Arada `SET` komutunu reddeden bir bağlantı havuzlayıcısı varsa hata yok sayılır ve JIT sunucu ayarında kalır. O
   durumda bu sürümün JIT kazancı oluşmaz; indeks kazancı oluşur. Doğrulama: `docs/CANLI_GECIS_PLANI_DB_2_173.md` §5 (küme
   kimliği karşılaştırması; iki paneldeki sayıların eşitliği kanıt değildir) ve §12 T7 (bağlantı listesi, yetki gerektirir).
6. **Autovacuum:** `rooms` ve `room_members` sık güncellenen tablolar. Canlıda `pg_stat_user_tables` içinde `n_dead_tup` ve
   `last_autovacuum` incelenmeli. Yerelde sorun görülmedi.
7. **Oracle sunucu kaynakları:** CPU, RAM ve disk G/Ç canlıda ölçülmedi; §13 yalnız yerel ve yük üreteci aynı makinedeydi.
8. **Yerel PostgreSQL sürümü 16.15, canlı 18.** JIT eşikleri ve planlayıcı davranışı aynı ailede ama birebir aynı değil. CI
   adımı `postgres:18` üzerinde çalışıyor.
