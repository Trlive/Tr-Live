# TR Live v2.173.0 — Veritabanı performansı, okuma önbelleği ve yük azaltma

Tarih: 2026-12-12 · Dal: `ccr-80e047e0-denetim` (ve `ccr-80e047e0-r0c4op`) · Önceki sürüm: v2.172.0

**Özet.** Yerel ölçümde PostgreSQL yükünün neredeyse tamamı tek bir sorgudan geliyordu: uygulamanın her ana sayfa kullanıcısı
için 20 saniyede bir çağırdığı oda listesi (`GET /api/rooms`). Sorgunun asıl maliyeti çalışması değil, PostgreSQL'in JIT
derlemesiydi (sorgu başına ~1,9 sn; sorgunun kendisi ~20 ms). Üç değişiklik yapıldı: (1) uygulamanın kendi bağlantılarında JIT
kapalı, (2) açık odalar için kısmi indeks (migration 144), (3) oda listesi için 3 saniyelik, süreç içi, güvenli okuma önbelleği.
Redis kurulmadı: ölçüm buna gerek göstermedi. Finans, bakiye, yetki ve oturum kodu değişmedi; hiçbiri önbelleğe alınmadı.

**Önemli sınır:** Bütün ölçümler bu çalışma ortamındaki yerel PostgreSQL'de ve yapay veriyle yapıldı. Canlı sunucuya, canlı
veritabanına bağlanılmadı; canlı `pg_stat_statements` okunmadı. Sonuçlar canlı sistemdeki kazancın kanıtı değildir (§17).

{{OZET_SAYILAR}}

---

## 1. Mevcut veritabanı mimarisi (kaynak koddan)

| Konu | Durum | Kaynak |
|---|---|---|
| PostgreSQL | `postgres:18` görüntüsü, `shared_buffers=512MB`, `max_connections=100` | `deploy/oracle/compose.yml` |
| Sürücü | `pg` 8.x (kilitte `pg-pool` 3.14.0), Express 5, Node 20 (Docker) | `backend/package.json`, `package-lock.json` |
| Uygulama havuzu | `DATABASE_POOL_MAX` (kurulumda 20; kod varsayılanı 5, üst sınır 50), boşta 5 dk, bağlantı bekleme 15 sn, `statement_timeout` 30 sn, açık işlem 60 sn | `database.js`, `deploy/oracle/install.sh` |
| Finans havuzu | `FINANCE_DATABASE_URL` varsa ayrı, sınırlı yetkili rol; boyut havuzun yarısı (en az 2) | `database.js` |
| Uygulama süreçleri | A (uygulama) tek süreç. B (finans) ayrı sunucu, iç API (mTLS + HMAC + outbox) ile konuşur; aynı uygulamanın iki kopyası değildir | `deploy/oracle/compose.yml`, `infrastructure/internal_auth/` |
| Gerçek zamanlı durum | WebSocket yayın merkezi süreç içi bellek (`realtime.js`: "birden fazla örnekte Redis pub/sub gerekir"); oda üyeliği ve mikrofon PostgreSQL'de (`room_members`) | `infrastructure/websocket/realtime.js` |
| Redis / Memcached | **Yok.** Projede hiçbir yerde kullanılmıyor | `grep -ri redis backend/src` (yalnız yorumlar) |
| Var olan süreç içi önbellekler | Uygulama ayarları 30 sn, sıralamalar 30 sn, owner kimlikleri 60 sn, SDUI, araç/WIP, oturum `last_used_at` yazımı 5 dk'da bir, yazıyor göstergesi, medya görselleri 48 MB | `app_config.service.js`, `leaderboards.routes.js`, `privilege.js`, `sessions.service.js` … |
| Ölçüm altyapısı | Uç başına p50/p95/p99, yavaş SQL kaydı (parametresiz), havuz durumu: `GET /api/admin/metrics` (süper admin) | `infrastructure/observability/metrics.js` |
| Migration | Her dosya tek işlemde (`BEGIN … COMMIT`), danışma kilidiyle; `CREATE INDEX CONCURRENTLY` bu yüzden kullanılamaz | `migration_runner.js` |

**Sık çağrılan uçlar (uygulama zamanlayıcıları):** ana sayfa oda listesi 20 sn'de bir (kullanıcı başına), odadaki herkes için
`heartbeat` 60 sn'de bir (`room_members.last_seen_at` yazar), gelen kutusu 3 dk, oyun merkezi 4 sn (yalnız açıkken). Her
kimlikli istekte oturum doğrulaması tek bir birincil anahtar sorgusudur (`users JOIN user_sessions`, ~0,04 ms).

## 2. Tespit edilen en büyük darboğazlar

Yöntem: yerel PostgreSQL 16.15'te `pg_stat_statements` + `EXPLAIN (ANALYZE, BUFFERS)`; uygulama gerçek koduyla çalıştırıldı ve
uygulamanın gerçek zamanlayıcılarını taklit eden bir iş yükü uygulandı (§3). Canlı veritabanında `EXPLAIN ANALYZE` çalıştırılmadı.

1. **Oda listesinde JIT derlemesi (en büyük).** `GET /api/rooms` sorgusu her açık oda için ~15 alt sorgu içerir (üye sayısı,
   mikrofon, son 30/5 dk hediye toplamı, PK, avatarlar, görünüm öğeleri). Planlayıcı maliyeti, girişli kullanıcıda gizli oda
   koşulu (`$3`) yüzünden 737 bine çıkıyor ve `jit_above_cost` (100 bin) aşılıyordu. Tek çalıştırma: **1956 ms, bunun 1862 ms'si
   JIT** (206 fonksiyon; optimizasyon 1121 ms, kod üretimi 638 ms). Aynı sorgu girişsiz kullanıcıda (maliyet 51 bin, JIT yok)
   31 ms. Yük altında JIT, oda listesinin toplam veritabanı süresinin %95'iydi.
2. **`rooms.is_active` üzerinde indeks yok.** `rooms` her oda açılışında yeni satır alır; kapanan oda silinmez. Yapay veride
   100 200 satırdan 200'ü açık. Oda listesi, oda temizleyici (30 sn) ve "açık odam var mı" sorguları her seferinde tabloyu baştan
   sona tarıyordu (öncesi yükte: `rooms` üzerinde 2206 tam tarama, 143 milyon satır okuma).
3. **Gizli kullanıcı temizleyicisi** (`privacy.service.js`, 5 dk'da bir `UPDATE users …`): 4,9 sn, tamamı JIT.
4. **Aynı sonucun tekrar tekrar hesaplanması.** Oda listesi kullanıcıdan bağımsızdır (gizli odalar hariç); 1500 kişi 20 sn'de bir
   aynı 3 süzgeç birleşimini istiyor, her istek aynı ağır sorguyu yeniden çalıştırıyordu.
5. **Bağlantı havuzu baskısı bu sorgunun sonucu.** Öncesi yükte 20 bağlantının tamamı oda listesinde 1–2 sn bekliyor, havuz
   kuyruğunda binlerce istek birikiyor, istekler 15–30 sn sonra hata veriyordu. Havuz boyutu sorun değildi; sorun sorgu süresiydi.

İncelenip **sorun bulunmayan** başlıklar: N+1 (oda listesi tek sorgu; üye listesi tek sorgu), sayfalama (liste 300 satırda
kesiliyor, 100'ü dönüyor), `SELECT *` (sıcak yollarda maliyet etkisi ölçülemeyecek kadar küçük), yazma maliyeti (en sık yazma
`heartbeat` 0,07 ms; oturum yazımı zaten 5 dk'da bir), autovacuum (yerelde varsayılan; canlıda `pg_stat_user_tables` ile
bakılmalı, §17).

## 3. Optimizasyon öncesi ölçümler

{{ONCESI}}

## 4. Düzeltilen SQL ve backend sorunları

| # | Dosya | Eski davranış | Yeni davranış | Neden |
|---|---|---|---|---|
| 1 | `backend/src/infrastructure/database/database.js` | Uygulama bağlantıları sunucu varsayılanıyla JIT açık çalışıyordu | Her yeni havuz bağlantısında (uygulama ve finans havuzu) ilk komut `SET jit = off`; `pg-pool` `onConnect` ile bağlantı isteğe verilmeden önce beklenir. Sunucu ayarına dokunulmaz. `DB_JIT=on` eski davranış | §2.1 ve §2.3: kısa OLTP sorgularında derleme kazancı yok, bedeli saniyeler |
| 2 | `backend/src/migrations/144_rooms_active_index.sql` (yeni) | `is_active` indeksi yok | `CREATE INDEX IF NOT EXISTS idx_rooms_active_created ON rooms (created_at DESC) WHERE is_active` | §2.2. Yalnız açık odaları tutar (yerelde 16 kB) |
| 3 | `backend/src/modules/rooms/rooms.routes.js` | Her liste isteği ağır sorguyu çalıştırıyordu | Herkese açık liste 3 sn'lik ortak önbellekten (§5); sorgu ve puanlama `loadRoomList()` içine taşındı, SQL metni aynı | §2.4 |
| 4 | `backend/src/modules/rooms/rooms.service.js`, `rooms.shared.js`, `rooms.routes.js` | — | Oda açılışı, kapanışı, ayar ve kapak değişikliği işlem kaydedildikten sonra liste önbelleğini boşaltır | Tutarlılık (§9) |
| 5 | `backend/src/modules/admin/admin_observability.routes.js` | `/api/admin/metrics`: uçlar + havuz | Ek alan `caches`: önbellek başına isabet, ıska, birleşen istek, atılan eski yazım, hata, ortalama okuma süresi | Ölçülebilirlik; eski alanlar aynı |

**Indeks kilit ve süre riski (migration 144).** Çalıştırıcı her dosyayı tek işlemde uyguladığı için indeks `CONCURRENTLY`
olmadan kurulur: kurulum süresince `rooms` tablosuna **yazma bekler** (oda açma/kapama/ayar), okuma sürer. Yerel ölçüm: 100 200
satır / 19 MB tabloda **24 ms**. Canlı tablo boyutu bilinmiyor; kurulum tüm tabloyu bir kez okuduğu için süre tablo boyutuyla
artar (canlı süre ölçülmedi). Çok büyük bir tablo için alternatif: güncellemeden önce yönetici
`CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_rooms_active_created ON rooms (created_at DESC) WHERE is_active;` komutunu işlem
dışında çalıştırır; migration 144 `IF NOT EXISTS` ile hiçbir şey yapmadan geçer. Geri alma:
`tools/sql/geri_al_144_rooms_active_index.sql` (yalnız indeksi siler).

## 5. Önbelleğe alınan veri ve süreleri

| Veri | Süre | Kapsam | Geçersiz kılma |
|---|---|---|---|
| Ana sayfa oda listesi (`GET /api/rooms`), süzgeç başına en iyi 100 oda (ham satır) | **3 sn ± %15** | Yalnız: arama yok, bölge "takip ettiklerim / yakındakiler" değil, görüntüleyici gizli bir odanın sahibi/üyesi değil | Oda açılışı, kapanışı (her yoldan: sahibi, temizleyici, yönetici, yasaklama, hesap silme), oda ayarı (ad, şifre, gizlilik, tema, koltuk…), kapak |

Önbellek mekanizması (`backend/src/infrastructure/cache/read_cache.js`): cache-aside; aynı anahtar için tek okuma (single-flight);
TTL sapması; sürüm (generation) ile eski okumanın geri yazılmasının engellenmesi; hata önbelleğe yazılmaz; en çok 64 anahtar
(anahtar yalnız sınırlı süzgeç değerlerinden oluşur: tür × etiket × bölge × yeni × ülke).

**Kişiye özel bilgi sızmaz:** önbelleğe giden okuma kullanıcı kimliği, arama metni ve kimlik araması olmadan yapılır
(`[type, tag, null, null, region, fresh, null, country]`). Sorgudaki tek kullanıcıya bağlı koşul gizli oda görünürlüğüdür; o
kullanıcılar (tek ucuz sorguyla belirlenir) her zaman önbelleksiz, eskisi gibi kişiye özel sorguyu alır. Oda sahibinin "Gizli
Kullanıcı" gösterimi (`roomUser`) her istekte görüntüleyiciye göre yapılır. Bunlar testle denetlenir (§14).

**Bilerek kabul edilen bayatlık (en çok 3,45 sn):** üye/mikrofon sayısı, son hediye toplamları, oda sahibinin profil/gizlilik
değişikliği, şans çantası sayısı. Uygulama listeyi zaten 20 sn'de bir yeniliyor; liste her zaman en az birkaç saniyelik bir
fotoğraftı. Oda içi her şey (üyeler, mikrofon, sohbet, hediye) önbellekten geçmez.

**Önbelleğe alınmayanlar ve neden:**
- Hediye kataloğu, seviyeler, rozetler: ölçümde maliyetleri ihmal edilebilir (en pahalı 15 sorgunun içinde değiller).
- Herkese açık profil (`GET /api/users/:id`): 0,3 ms; yanıtta görüntüleyiciye bağlı alanlar var ve her görüntüleme ziyaretçi kaydı yazıyor.
- Uygulama ayarları ve sıralamalar: zaten 30 sn'lik süreç içi önbellekte (değişmedi).
- Oturum doğrulaması: güvenlik kararı, önbelleğe alınmaz (§6). Maliyeti 0,04 ms.

## 6. Önbellek dışında bırakılan kritik veriler

Şunların tek doğruluk kaynağı PostgreSQL ve mevcut işlem/kilit/idempotency/defter kurallarıdır; hiçbiri önbelleğe alınmadı,
hiçbirinde write-behind veya gecikmeli yazım yok: Coin ve Diamond bakiyeleri; kullanıcı cüzdanları; satın alma ve ödeme;
Coin hareketleri; hediye finans işlemleri; yayıncı kazançları ve hak edişler; ajans, bayi ve komisyon hesapları; maaş ve ödeme
kayıtları; Fasulye ve Hil Coin dönüşümleri; para yatırma ve çekme; oyun girişi, tahsilat ve ödül dağıtımı; owner, admin ve finans
yetkileri; oturum iptali ve güvenlik kararları. Bir test (`read_cache.test.js`), okuma önbelleğini içe aktaran dosyaların yalnız
oda listesi ve yönetim istatistiği olduğunu denetler; finans veya yetki kodu önbelleği kullanmaya başlarsa test kırılır.

## 7. Redis gerekli görüldü mü?

**Hayır.** Gerekçe ölçümde: önbellek sonrası oda listesinin veritabanına gidişi süreç içi önbellekle zaten {{RL_DB_CALLS}} düştü;
geri kalan en pahalı sorgu 0,04 ms'lik oturum doğrulaması (önbelleğe alınamaz). Uygulama sunucusu (A) tek süreçtir; Redis'in
çözeceği "süreçler arası ortak önbellek" sorunu bugün yok. Redis eklemek yeni bir servis, bellek bütçesi, ağ/ACL yönetimi ve
yeni bir arıza noktası getirirdi; bu çalışmanın kazancını artırmazdı.

## 8. Redis'in kullanılmamasının teknik gerekçesi ve ne zaman gerekir

- Önbelleğe alınan tek veri birkaç saniyelik bayatlığa dayanabilen herkese açık liste; süreç içi kopya yeterli.
- Kalıcılık gerektiren hiçbir veri önbellekte değil; süreç yeniden başlarsa önbellek boş başlar, ilk istek veritabanından okur.
- **Redis şu durumda gerekir:** A uygulaması birden fazla süreçte/sunucuda çalıştırılacaksa. O zaman önce gerçek zamanlı yayın
  merkezi (`realtime.js`), birleşik hediye sayacı (`combo.rules.js`) ve iç API nonce deposu ortak bir katmana taşınmalı; oda
  listesi önbelleği ise olduğu gibi kalabilir (her süreç kendi 3 sn'lik kopyası; tutarsızlık en çok TTL).

## 9. Tek ve çok sunuculu tutarlılık yöntemi

- **Tek süreç (bugün):** geçersiz kılma, veritabanı işlemi kaydedildikten SONRA çağrılır. Sürüm numarası, temizlikten önce
  başlamış bir okumanın eski sonucu önbelleğe geri yazmasını engeller (sonuç yalnız onu bekleyen isteğe döner). Temizlikten sonra
  gelen istek eski uçuşa katılmaz.
- **İki A süreci (ileride):** her süreç kendi kopyasını tutar; başka süreçteki değişiklik en çok TTL + sapma (3,45 sn) sonra
  görünür. Testle gösterildi. Pub/Sub veya outbox ile süreçler arası temizlik eklenmedi: bu veri için gerekmiyor (TTL zaten
  üst sınır) ve kaybolan bir bildirimin telafisi de yine TTL olurdu.
- **A ↔ B (finans):** B'nin yazdığı hiçbir veri önbellekte değil; mevcut outbox akışı değişmedi.

## 10. Önbellek arızası ve güvenli geri dönüş

Önbellek süreç içi bellekte; ağ servisi olmadığı için "önbellek sunucusuna ulaşılamıyor" durumu yok. Okuma (veritabanı) hata
verirse: hata önbelleğe yazılmaz, o anahtarı bekleyen istekler aynı hatayı alır (eski veri sessizce sunulmaz), bir sonraki istek
yeniden dener. Veritabanı yavaşladığında aynı anahtar için tek okuma yapılır; yüzlerce eşzamanlı istek veritabanını boğmaz
(eskiden her istek ayrı bağlantı tutuyordu). Önbellekte bakiye/yetki kararı yok.

## 11. Optimizasyon sonrası ölçümler

{{SONRASI}}

## 12. Veritabanı sorgu yükündeki gerçek değişim

{{DB_YUK}}

## 13. CPU / RAM etkisi

{{CPU_RAM}}

## 14. Test ve CI sonuçları

{{TESTLER}}

## 15. Değişen dosyalar ve migration durumu

{{DOSYALAR}}

## 16. Dal, HEAD ve commit'ler

{{COMMITLER}}

## 17. Henüz gerçek sunucuda doğrulanmamış noktalar

1. **Canlıda JIT gerçekten var mı?** Yalnız JIT destekli PostgreSQL derlemesinde kazanç olur. CI, üretimle aynı `postgres:18`
   görüntüsünde bunu ölçüp günlüğe yazıyor (§14). Canlıda: `BEGIN; SET LOCAL jit = on; SELECT pg_jit_available(); COMMIT;`
2. **Canlı tablo boyutları:** `SELECT count(*), count(*) FILTER (WHERE is_active) FROM rooms;` — migration 144'ün süresi buna bağlı.
3. **Canlı en pahalı sorgular:** `pg_stat_statements` canlıda etkin mi bilinmiyor; bu çalışmada canlıya bağlanılmadı, istatistik
   sıfırlanmadı. Etkinse güncellemeden önce ve bir gün sonra `total_exec_time` sırasıyla ilk 20 sorgu karşılaştırılmalı.
4. **Gerçek kullanıcı dağılımı:** yerel iş yükü uygulamanın zamanlayıcılarından türetildi (20 sn liste, 60 sn heartbeat …); gerçek
   oranlar farklı olabilir. Kazanç yüzdesi canlı için iddia edilmez.
5. **Aiven / ayrı veritabanı:** `database.js` yorumları veritabanının ayrı bir sunucuda (Aiven) olabileceğini söylüyor. Arada bir
   bağlantı havuzlayıcısı `SET` komutunu reddederse hata yok sayılır ve bağlantı eski davranışla (JIT açık) çalışır; bu durumda
   `/api/admin/metrics` içindeki oda listesi süresi düşmez. Doğrulama: canlıda `SHOW jit;` uygulama rolüyle.
6. **Autovacuum:** `rooms` ve `room_members` sık güncellenen tablolar; canlıda `pg_stat_user_tables` (`n_dead_tup`,
   `last_autovacuum`) incelenmeli. Yerelde sorun görülmedi.
7. **Oracle sunucu kaynakları** (CPU, RAM, disk G/Ç) canlıda ölçülmedi; §13 yalnız yerel.
