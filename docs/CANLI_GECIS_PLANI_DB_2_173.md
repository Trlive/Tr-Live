# Canlıya geçiş: salt okunur kontrol ve güvenli güncelleme planı (veritabanı iyileştirmesi, migration 143–144)

Tarih: 2026-12-12 · Kapsam: v2.173.0 veritabanı iyileştirmesinin (JIT kapatma + migration 144 indeksi) canlıya taşınması.
Ayrıntılı ölçümler: `docs/VERITABANI_PERFORMANS_2_173.md`.

Bu plan hazırlanırken **canlı sunucuya bağlanılmadı**. Migration, deploy ya da veritabanı değişikliği yapılmadı; kod
değiştirilmedi. Aşağıdaki her bilgi depodaki koddan (`deploy/oracle/*`, `backend/src/*`) okundu. Canlıda gerçekte ne olduğu
ancak bölüm 3'teki kontrollerle öğrenilir. Kaynak koddan çıkarılan ama canlıda doğrulanmamış her şey "beklenen" diye
yazılmıştır.

---

## 0. Özet

| Konu | Durum |
|---|---|
| Veritabanında ne değişir | 1) Migration 143: `feature_flags` tablosuna iki **kapalı** satır (`ON CONFLICT DO NOTHING`). 2) Migration 144: `rooms` tablosuna yalnız açık odaları tutan kısmi indeks. Veri değişmez, finans tablolarına dokunulmaz |
| Uygulamada ne değişir | Uygulamanın her veritabanı bağlantısı açılırken `SET jit = off` çalışır. Sunucu ayarı (`postgresql.conf`) değişmez |
| PostgreSQL yeniden başlar mı | Beklenen: **hayır**. `compose.yml` içindeki `postgres` tanımı v2.163.0'dan beri değişmedi. Canlı sürüm 2.163.0'dan eskiyse PostgreSQL kapsayıcısı da yeniden oluşturulur (bkz. 3.A-1) |
| Kesinti | Her güncellemedeki olağan kesinti: uygulama yeniden başlar. Migration'lar açılışta, sunucu istek kabul etmeden önce çalışır; 144'ün kurulum süresi bu kesintiye eklenir |
| En büyük risk | `rooms` tablosu çok büyükse (yaklaşık 1 GB üstü) indeks kurulumu 90 sn'lik sağlık kontrolü süresini aşabilir. Bu durumda güncelleme **otomatik olarak geri döner** (bölüm 7.1). Veri kaybı olmaz |
| Öneri | Önce yalnız v2.173.0'ı yükleyin, doğrulayın; v2.174.0'ı (oyun platformu) ayrı bir günde yükleyin. Böylece bir sorun çıkarsa hangi değişiklikten geldiği bilinir |

**Güncelleme nasıl tetiklenir:** sunucu her 5 dakikada GitHub `main` dalını kontrol eder (`trlive-update.timer`). ZIP
`main`'e yüklendikten sonra en geç ~5 dakikada derleme başlar. Yani güncellemenin saati, ZIP'i yüklediğiniz saattir.

---

## 1. Bu güncellemenin veritabanına yaptıkları (kaynak koddan)

```sql
-- 143 (yalnız iki kapalı bayrak satırı)
INSERT INTO feature_flags(key, description, enabled, rollout_percent) VALUES (...), (...) ON CONFLICT (key) DO NOTHING;
-- 144
CREATE INDEX IF NOT EXISTS idx_rooms_active_created ON rooms (created_at DESC) WHERE is_active;
```

Nasıl çalışır (`backend/Dockerfile`, `migration_runner.js`):

- Uygulama kapsayıcısı açılırken önce `migration_runner.js`, sonra sunucu çalışır. Migration bitmeden sunucu istek almaz.
- Her migration dosyası tek işlemde (`BEGIN … COMMIT`) uygulanır. Hata olursa o dosya geri alınır, uygulama açılmaz.
- Migration bağlantısında **süre sınırı yok** (`statement_timeout = 0`) ve **kilit bekleme sınırı yok** (`lock_timeout`
  ayarlanmıyor).
- Rol ayrımı açıksa migration `trlive_migrator` hesabıyla bağlanır ve `trlive_owner` rolüne geçer. İndeks oluşturmak tablo
  sahipliği ister; bu yüzden `rooms` tablosunun sahibi `trlive_owner` olmalıdır (kontrol: 3.B-2).
- Uygulama bağlantıları: `DATABASE_POOL_MAX=20` (stack.env). Rol ayrımı açıksa ayrı bir finans havuzu da var (en çok 10).
  PostgreSQL `max_connections=100`.

---

## 2. Migration 144: kilit ve süre değerlendirmesi

### 2.1 Hangi kilit, neyi bekletir

`CREATE INDEX` (CONCURRENTLY olmadan) `rooms` tablosunda **SHARE** kilidi alır ve kurulum bitene kadar tutar.

| İşlem | Kurulum sırasında |
|---|---|
| `SELECT`, `SELECT … FOR UPDATE / FOR SHARE` | Çalışır |
| `INSERT`, `UPDATE`, `DELETE` (oda açma, kapatma, oda ayarı) | **Bekler** |
| Autovacuum | Bekler. Autovacuum kendiliğinden geri çekilir; yalnız sarmalama (wraparound) önleyici vacuum çekilmez |
| Başka bir indeks kurulumu, `ALTER TABLE` | Bekler |

İki ayrı bekleme var:

1. **Kilidi almak için bekleme.** `rooms` tablosuna yazmış ve henüz bitmemiş bir işlem varsa `CREATE INDEX` onun bitmesini
   bekler. Migration'da kilit bekleme sınırı olmadığı için bu bekleme süresizdir. Beklerken, arkasından gelen yazmalar da
   onun arkasında sıraya girer.
2. **Kurulum süresi.** Kilit alındıktan sonra tablonun tamamı okunur. Sıralanıp indekse yazılan yalnız açık odalardır.

### 2.2 Tek sunucuda gerçekte ne olur

Kurulum (`install.sh` → `docker compose up -d --build`) şu sırayla ilerler:

1. Yeni imaj derlenir. Bu sırada eski uygulama çalışmaya devam eder.
2. Eski uygulama kapsayıcısı durdurulur; bağlantıları ve kilitleri kapanır.
3. Yeni kapsayıcı açılır, migration'lar çalışır, ardından sunucu başlar.

Bu yüzden tek sunuculu kurulumda 144 çalışırken `rooms` tablosuna yazan uygulama yoktur. Kullanıcı açısından etki, olağan
güncelleme kesintisinin indeks kurulum süresi kadar uzamasıdır. Bu sırada API yanıt vermez (Caddy 502 döner). LiveKit ayrı
kapsayıcıdadır ve yeniden başlatılmaz; açık sesli bağlantıların sürmesi beklenir, ama bu canlıda gözlenmedi.

Kilidi almak için beklemeye yol açabilecek tek durumlar şunlardır:

| Durum | Olasılık | Kontrol |
|---|---|---|
| Biri terminalden `psql` açıp `rooms`'a yazan bir işlemi açık bırakmışsa | Düşük | 3.B-4 |
| İkinci bir uygulama sunucusu (B) aynı veritabanına bağlıysa | Depoda hazırlık var, canlıda açık olup olmadığı bilinmiyor | 3.B-1 (bağlantı listesi) |
| Sunucu paneli kapsayıcısı (`panel`) | Kodunda `rooms`'a yazma yok | — |
| Gece yedeği (04:30, `pg_dump`) | Yalnız ACCESS SHARE alır; çakışmaz, ama disk okumasını paylaşır | Güncellemeyi 04:00–05:30 dışında yapın |

Uygulamanın kendi bağlantıları kilidi en çok 60 sn tutabilir: açık işlem süre sınırı 60 sn, sorgu süre sınırı 30 sn.

### 2.3 Süre tahmini

- **Yerel ölçüm:** 100 200 satır, 19 MB tablo: **24 ms** (sıcak önbellek, yerel SSD).
- **Canlı:** süre, `rooms` tablosunun disk boyutuna ve diskin okuma hızına bağlı. İkisi de ölçülmedi.
- **Kaba hesap:** `süre ≈ tablo boyutu ÷ disk okuma hızı`. Tablo PostgreSQL belleğindeyse (`shared_buffers = 512MB`) çok daha
  kısa sürer.

Disk okuma hızı ölçülmediği için aşağıdaki tabloda bilerek yavaş bir disk varsayılıyor (25 MB/sn). Bu değer bir ölçüm
değildir.

| `rooms` ana tablo boyutu (3.B-2) | 25 MB/sn varsayımıyla kurulum | Karar |
|---|---|---|
| < 200 MB | < 8 sn | Olağan güncelleme yeterli |
| 200 MB – 1 GB | 8 – 40 sn | Olağan güncelleme yapılabilir. Yoğun olmayan saatte yapın; kesinti uzar |
| > 1 GB | > 40 sn | 90 sn sağlık kontrolü süresine yaklaşır. **Otomatik güncellemeye bırakmayın**: bölüm 2.4 |

Yer gereksinimi küçük: indeks yalnız açık odaları tutar. Birkaç yüz açık oda için kilobaytlar düzeyindedir.

### 2.4 Tablo çok büyükse (yalnız gerekirse; ayrı onay gerekir)

Bu çalışmada uygulanmadı; yalnız seçenek olarak yazılmıştır. Teknik bir kişi güncellemeden önce indeksi kilitsiz
oluşturabilir:

```sql
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_rooms_active_created ON rooms (created_at DESC) WHERE is_active;
```

- Yazmaları bekletmez, ama daha uzun sürer ve işlem içinde çalışmaz.
- Şema sahibi rolle çalıştırılmalıdır (`SET ROLE trlive_owner`).
- Sonraki güncellemede migration 144 aynı ad zaten olduğu için hiçbir şey yapmadan geçer.
- **Dikkat:** `CONCURRENTLY` yarıda kesilirse geçersiz (`indisvalid = false`) bir indeks kalır. `IF NOT EXISTS` bu indeksi de
  "var" sayar. Bu yüzden 3.B-2'deki geçerlilik kontrolü mutlaka yapılmalı; geçersizse önce
  `DROP INDEX CONCURRENTLY idx_rooms_active_created;` ile silinmelidir.

---

## 3. Canlı ortam kontrolleri

### 3.A Terminal gerektirmeyen kontroller (panellerden)

1. **Canlı sürüm:** Yönetim paneli → Ana Sayfa → Genel Bakış → "Sunucu durumu" → Sunucu sürümü. 2.163.0 ve üstü bekleniyor. Daha eskiyse PostgreSQL
   kapsayıcısı da yeniden oluşturulur; o durumda kesinti daha uzun olur ve bu plan yeniden değerlendirilmelidir.
2. **Uygulama gerçekten yerel PostgreSQL'i mi kullanıyor:** Yönetim paneli → Genel Bakış'taki "Toplam kullanıcı" ve "Veritabanı" boyutunu, Sunucu paneli'nin
   ana sayfasındaki "Kullanıcı sayısı" ve "Veritabanı boyutu" ile karşılaştırın. Sunucu paneli her
   zaman yerel `postgres` kapsayıcısına bakar.
   - **Aynı** ise uygulama yerel PostgreSQL 18'i kullanıyor. Arada bağlantı havuzlayıcısı yok; bağlantı doğrudan
     `postgres:5432`'ye gidiyor.
   - **Farklı** ise `extra.env` içinde başka bir `DATABASE_URL` tanımlı demektir (ör. dış sağlayıcı). Bu plandaki sürüm, JIT
     ve havuzlayıcı varsayımları geçersizdir; 3.B-1 o veritabanında yapılmalıdır.
3. **Açık oda sayısı:** Yönetim paneli → Genel Bakış → "Açık oda" kartı (sesli / görüntülü ayrımıyla).
4. **Mevcut sorgu performansı:** Yönetim paneli → Ana Sayfa → Ölçümler.
   - `GET /api/rooms` için çağrı sayısı ve p50, p95, p99.
   - "Yavaş sorgular" listesi (500 ms üstü).
   - Sorgu sayısı ve ortalama süre.
   - Bağlantı havuzu: toplam, boşta, **bekleyen**.
   - Son 15 dakikadaki 5xx hata oranı.
   - **Not:** Bu ölçümler bellekte tutulur ve uygulama yeniden başlayınca sıfırlanır. "Önce" değerlerini güncellemeden hemen
     önce kaydedin (ekran görüntüsü yeterli).
5. **JIT'in canlıda bedel ödetip ödetmediğine dair işaret:** Yavaş sorgular listesinde `UPDATE users u SET …` ile başlayan
   satır (5 dakikada bir çalışan gizli kullanıcı temizleyicisi) ya da oda listesi sorgusu saniyeler düzeyinde görünüyorsa, yerel
   ölçümdeki JIT gecikmesi canlıda da oluşuyor demektir. Bu satırların görünmemesi JIT'in olmadığını kanıtlamaz; o
   sorguların 500 ms altında kaldığını gösterir.
6. **Sunucu kaynakları:** Yönetim paneli → Genel Bakış → "Sunucu durumu": İşlemci, Bellek (süreç / sunucunun boş belleği),
   Veritabanı (gecikme ms ve boyut).
7. **Son yedek:** Sunucu paneli → "Yedek şifreleme" bölümündeki "Son yedek" satırı. Güncelleme günü alınmış başarılı bir
   yedek olmalı; yoksa "Şimdi yedek al".
   Bu güncelleme veri değiştirmez; yedek yalnız genel güvenlik içindir.
8. **Kullanmayın:** Sunucu panelindeki **"Ses/görüntü yük testi"** bölümü canlı sisteme yük bindirir; bu plan kapsamında kullanılmamalı.

### 3.B Salt okunur SQL kontrolleri (terminal gerektirir)

Bu adımlar sunucuya SSH ile bağlanabilen teknik bir kişi içindir. Sizin terminal kullanmadığınızı biliyorum. Bu kişi yoksa
3.A ve bölüm 6'daki otomatik güvenlik yeterli olur; o durumda 3.B'nin doğrulayacağı noktalar (tablo boyutu, sahiplik,
geçersiz indeks) doğrulanmamış kalır.

#### 3.B-0 Salt okunur bağlanma

```bash
cd /opt/trlive/src/deploy/oracle
docker compose -p trlive -f compose.yml --env-file /opt/trlive/env/compose.env \
  exec -T -e PGOPTIONS='-c default_transaction_read_only=on -c statement_timeout=5s -c lock_timeout=1s' \
  postgres psql -U trlive -d trlive -X
```

- `default_transaction_read_only=on`: yanlışlıkla yazma komutu çalışmaz.
- `statement_timeout=5s` ve `lock_timeout=1s`: kontrol sorguları takılamaz, kilit bekleyip başkasını bekletemez.
- Oturumda `BEGIN` açık bırakılmamalı (psql varsayılanı her komutu ayrı işlemde çalıştırır).
- Aşağıdaki sorgular yalnız sistem görünümlerine ve `rooms` tablosuna bakar. Finans ve kullanıcı tablolarına dokunmaz.

#### 3.B-1 Sürüm, JIT, ayarlar, havuzlayıcı

```sql
SELECT version();
SELECT name, setting, unit, source FROM pg_settings
 WHERE name IN ('jit','jit_above_cost','jit_inline_above_cost','jit_optimize_above_cost','jit_provider',
                'max_connections','shared_buffers','work_mem','maintenance_work_mem','statement_timeout',
                'lock_timeout','idle_in_transaction_session_timeout','shared_preload_libraries','autovacuum','track_io_timing');
-- JIT bu derlemede var mı? (Oturumda jit kapalıysa pg_jit_available() hep false döner; yalnız bu işlem için açılır.)
BEGIN READ ONLY; SET LOCAL jit = on; SELECT pg_jit_available(); ROLLBACK;
-- Rol veya veritabanı düzeyinde JIT ayarı var mı?
SELECT r.rolname, d.datname, s.setconfig FROM pg_db_role_setting s
  LEFT JOIN pg_roles r ON r.oid = s.setrole LEFT JOIN pg_database d ON d.oid = s.setdatabase;
-- pg_stat_statements kurulu mu? (compose.yml'de shared_preload_libraries yok; kurulu olmaması beklenir)
SELECT extname, extversion FROM pg_extension WHERE extname = 'pg_stat_statements';
-- Bağlantılar: kim, nereden (havuzlayıcı ya da ikinci sunucu var mı)
SELECT usename, application_name, client_addr, state, count(*)
  FROM pg_stat_activity WHERE datname = current_database() GROUP BY 1,2,3,4 ORDER BY 5 DESC;
```

Beklenen sonuçlar:

- PostgreSQL 18.x.
- `jit = on` (sunucu varsayılanı), `jit_above_cost = 100000`, `pg_jit_available() = true`. CI'daki `postgres:18` görüntüsünde
  (18.7) böyleydi. Canlıdaki görüntü kurulum günü indirildiği için alt sürüm farklı olabilir.
- `pg_stat_statements` yok. Kurmak PostgreSQL'in yeniden başlatılmasını gerektirir; bu planda **kurulmaz**.
- Bağlantılar yalnız uygulama kapsayıcısının iç adresinden (`trlive_app` / `trlive_finance` ya da rol ayrımı yoksa
  `trlive`) ve panelden gelmeli. Başka bir adres varsa ikinci bir sunucu veya havuzlayıcı vardır; 2.2'deki kilit
  değerlendirmesi değişir.

**Önemli düzeltme:** v2.173.0 raporunda (§17) güncellemeden sonra JIT'i doğrulamak için `SHOW jit;` önerilmişti. Bu yanlış bir
doğrulama: `SHOW jit;` yalnız komutu çalıştıran oturumun ayarını gösterir. Uygulama bağlantılarının ayarını göremez; terminalden
açılan oturum her zaman sunucu varsayılanını (`on`) gösterir. PostgreSQL başka bir oturumun ayarını okuyacak bir görünüm
sunmuyor. Uygulama bağlantılarında JIT'in kapalı olduğu şu üç yoldan dolaylı olarak doğrulanır:

1. **Kod ve CI:** `db_jit_pg.test.js`, canlıyla aynı `postgres:18` görüntüsünde havuzun hem sorgu hem işlem bağlantılarında
   `jit = off` olduğunu doğruluyor ve sunucu ayarının değişmediğini denetliyor.
2. **Canlı, destekleyici işaret:** güncellemeden hemen sonra boşta bekleyen uygulama bağlantılarının "son sorgusu"
   `SET jit = off` görünebilir:
   `SELECT usename, state, query FROM pg_stat_activity WHERE query = 'SET jit = off';`
   Bağlantı sonradan başka sorgu çalıştırınca bu metin değişir. Bu yüzden görünmemesi tek başına hata değildir.
3. **Canlı, sonuçtan:** 3.A-5'teki yavaş `UPDATE users u SET …` satırı güncellemeden sonra listeden düşmeli. Bu sorgu indeks
   144'ten etkilenmez; düşmesi JIT kapatmanın etkisini ayrı olarak gösterir.

#### 3.B-2 `rooms` tablosu: boyut, açık oda, indeksler, sahiplik, migration kaydı

```sql
SELECT pg_size_pretty(pg_relation_size('public.rooms'))       AS ana_tablo,
       pg_size_pretty(pg_table_size('public.rooms'))          AS tablo_toast_dahil,
       pg_size_pretty(pg_indexes_size('public.rooms'))        AS indeksler,
       pg_size_pretty(pg_total_relation_size('public.rooms')) AS toplam,
       c.reltuples::bigint                                     AS tahmini_satir
  FROM pg_class c WHERE c.oid = 'public.rooms'::regclass;
SELECT count(*) AS acik_oda FROM rooms WHERE is_active;   -- panelin "açık oda" sayısıyla aynı sorgu
SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'rooms';
SELECT i.indexrelid::regclass AS indeks, i.indisvalid AS gecerli, i.indisready AS hazir,
       pg_size_pretty(pg_relation_size(i.indexrelid)) AS boyut, pg_get_indexdef(i.indexrelid) AS tanim
  FROM pg_index i WHERE i.indrelid = 'public.rooms'::regclass ORDER BY 1;
SELECT version, applied_at FROM schema_migrations WHERE version IN ('142','143','144') ORDER BY version;
```

Karar noktaları:

| Kontrol | Beklenen | Değilse |
|---|---|---|
| `ana_tablo` | < 1 GB | 2.3 tablosu ve 2.4 |
| `tableowner` | Rol ayrımı açıksa `trlive_owner`, kapalıysa `trlive` | Sahip uyuşmazsa 144 "must be owner of table rooms" hatası verir; uygulama açılmaz ve otomatik geri dönüş olur. Güncellemeden önce sahipliğin düzeltilmesi gerekir (ayrı onay) |
| `idx_rooms_active_created` | Yok | Varsa `gecerli = true` olmalı. `false` ise 2.4'teki uyarı |
| `schema_migrations` | 142 var, 143 ve 144 yok | 144 zaten kayıtlıysa migration çalışmaz; indeksin varlığı ve geçerliliği kontrol edilmeli |

#### 3.B-3 Mevcut sorgu performansı (istatistikleri sıfırlamadan)

PostgreSQL istatistikleri birikimlidir. Sıfırlamak yerine aynı sorguyu iki kez çalıştırıp farkı alın: güncellemeden önce
T0 ve T0 + 15 dk; güncellemeden sonra T1 ve T1 + 15 dk. Karşılaştırmayı benzer saatte ve benzer açık oda sayısında yapın.

```sql
SELECT now(), seq_scan, seq_tup_read, idx_scan, n_live_tup, n_dead_tup, n_tup_ins, n_tup_upd, n_tup_del,
       last_autovacuum, last_autoanalyze
  FROM pg_stat_user_tables WHERE relname = 'rooms';
SELECT now(), indexrelname, idx_scan, idx_tup_read FROM pg_stat_user_indexes WHERE relname = 'rooms' ORDER BY 2;
SELECT now(), numbackends, xact_commit, xact_rollback, blks_read, blks_hit, tup_returned, tup_fetched,
       temp_files, temp_bytes, deadlocks
  FROM pg_stat_database WHERE datname = current_database();
-- Plan (sorguyu ÇALIŞTIRMAZ; yalnız tahmini plan ve maliyet)
EXPLAIN SELECT id FROM rooms WHERE is_active ORDER BY created_at DESC LIMIT 50;
EXPLAIN SELECT r.id FROM rooms r WHERE r.is_active AND r.created_at < now() - interval '2 minutes'
          AND NOT EXISTS (SELECT 1 FROM room_members m WHERE m.room_id = r.id AND m.role IN ('owner','cohost'));
```

- `EXPLAIN ANALYZE` kullanmayın. Sorguyu gerçekten çalıştırır; JIT açıkken oda listesi gibi sorgularda saniyeler süren işlemci
  yükü bindirir.
- Önce: planlarda `Seq Scan on rooms` beklenir. Sonra, tablo büyükse ve açık oda az ise `Index Scan using
  idx_rooms_active_created` (ya da `Bitmap Index Scan`) beklenir. Tablo küçükse (birkaç sayfa) planlayıcı indeks varken de
  `Seq Scan` seçebilir; bu hata değildir. Yerel test veritabanında (30 satır) indeks varken plan `Seq Scan` idi.
- Bu bölümdeki bütün SQL'ler yerel PostgreSQL 16.15 test veritabanında, aynı salt okunur oturum ayarlarıyla bir kez
  çalıştırıldı ve hatasız sonuç verdi (sözdizimi denetimi; canlı değil).
- Maliyet (`cost=…`) 100 000'i aşan bir planda, JIT açık bir oturumda derleme devreye girer.

#### 3.B-4 Güncelleme anı ön kontrolü (yüklemeden hemen önce)

```sql
-- Açık uzun işlemler (60 sn'den eski olan bulunmamalı)
SELECT pid, usename, application_name, state, now() - xact_start AS islem_yasi, wait_event_type, left(query, 60)
  FROM pg_stat_activity
 WHERE datname = current_database() AND xact_start IS NOT NULL AND pid <> pg_backend_pid()
 ORDER BY xact_start LIMIT 10;
-- rooms üzerinde tutulan kilitler
SELECT l.pid, l.mode, l.granted, a.usename, a.state, now() - a.xact_start AS islem_yasi
  FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
 WHERE l.relation = 'public.rooms'::regclass AND l.pid <> pg_backend_pid();
```

60 sn'den eski bir işlem varsa veya uygulama dışından `RowExclusiveLock` tutan bir oturum varsa güncellemeyi erteleyin. Bu
plan kapsamında hiçbir oturum sonlandırılmaz (`pg_terminate_backend` kullanılmaz).

Sunucu kaynakları (salt okunur komutlar): `docker stats --no-stream`, `free -m`, `df -h /`.

---

## 4. Güncelleme öncesi ve sonrası karşılaştırılacak metrikler

| # | Metrik | Kaynak | Önce | Sonra (≥ 15–30 dk, benzer trafik) | Beklenen yön | Alarm eşiği |
|---|---|---|---|---|---|---|
| 1 | `GET /api/rooms` p50 / p95 / p99 | Ölçümler | ✍ | ✍ | Düşmeli | p95 öncekinden yüksekse |
| 2 | Yavaş sorgular (≥ 500 ms): oda listesi, `UPDATE users u SET …` | Ölçümler | ✍ | ✍ | Listeden düşmeli | Yeni bir yavaş sorgu çıkarsa |
| 3 | Sorgu sayısı / ortalama süre | Ölçümler | ✍ | ✍ | Ortalama düşmeli | Ortalama yükselirse |
| 4 | Havuz: bekleyen istek | Ölçümler ("Havuz: … bekliyor") | ✍ | ✍ | 0 | Sürekli > 0 |
| 5 | 5xx hata oranı (15 dk) | Ölçümler | ✍ | ✍ | Değişmemeli | Artarsa |
| 6 | Veritabanı gecikmesi (`SELECT 1`) | Genel Bakış → Veritabanı | ✍ | ✍ | Aynı ya da düşük | Belirgin artış |
| 7 | İşlemci %, süreç belleği, sunucunun boş belleği | Genel Bakış | ✍ | ✍ | Aynı ya da düşük | Belirgin artış |
| 8 | Açık oda, çevrimiçi kullanıcı | Genel Bakış | ✍ | ✍ | Trafikle değişir (karşılaştırma bağlamı) | — |
| 9 | `rooms` için 15 dk'lık `seq_scan` farkı | 3.B-3 | ✍ | ✍ | Belirgin düşmeli | Düşmezse plan indeksi kullanmıyor |
| 10 | `idx_rooms_active_created` için 15 dk'lık `idx_scan` farkı | 3.B-3 | — | ✍ | > 0 | 0 kalırsa (tablo küçükse planlayıcı tam taramayı seçebilir; o zaman 9. satır da düşmez ve indeksin etkisi yoktur) |
| 11 | `blks_read`, `blks_hit` farkı (15 dk) | 3.B-3 | ✍ | ✍ | `blks_read` düşmeli | — |
| 12 | `n_dead_tup`, `last_autovacuum` (`rooms`) | 3.B-3 | ✍ | ✍ | Değişmemeli | Ölü satır hızla artarsa |
| 13 | Güncelleme kaydı ve kesinti süresi | Sunucu paneli → güncelleme kaydı | — | ✍ | "tamam · sürüm …" | "HATA" ya da "Otomatik geri dönüş" |

Kural: kazanç yüzdesi yalnız bu tablodaki gerçek canlı değerlerden hesaplanır. Yerel ölçümlerdeki yüzdeler canlı için
iddia edilmez. Trafik farklı saatlerde çok değiştiği için karşılaştırma aynı gün tipinde ve aynı saatte yapılmalıdır.

---

## 5. Yapılmayacaklar

- İstatistik sıfırlama yok: `pg_stat_reset()`, `pg_stat_reset_shared()`, `pg_stat_statements_reset()` kullanılmaz.
- Elle `ANALYZE`, `VACUUM`, `REINDEX` yok. Autovacuum kendi işini yapar.
- PostgreSQL ayarı değiştirilmez (`ALTER SYSTEM`, `postgresql.conf`, `ALTER ROLE … SET`). PostgreSQL yeniden başlatılmaz.
  `pg_stat_statements` kurulmaz.
- Finans ve kullanıcı tablolarına sorgu yazılmaz. Bu plandaki sorgular yalnız sistem görünümlerine ve `rooms` /
  `room_members` yapısına bakar.
- Canlıda yük testi yapılmaz; sunucu panelindeki "Ses/görüntü yük testi" bölümü de buna dahil.
- `EXPLAIN ANALYZE` kullanılmaz; yalnız `EXPLAIN`.
- Oturum sonlandırılmaz (`pg_terminate_backend`, `pg_cancel_backend`).
- Bu güncelleme için yedekten geri yükleme yapılmaz (bölüm 7.5).

---

## 6. Güncelleme adımları

| Zaman | Adım | Kim |
|---|---|---|
| G-1 gün, hedef saatte | 3.A-1 … 3.A-7; mümkünse 3.B-1, 3.B-2, 3.B-3 (T0 ve T0 + 15 dk). Metrik tablosunun "Önce" sütunu | Siz / teknik kişi |
| G-1 gün | Saat seçimi: Genel Bakış'taki açık oda sayısının en düşük olduğu saat. 04:00–05:30 dışında (04:30 gece yedeği; 04:00–04:59 TURN sertifikası denetimi) | Siz |
| G günü, yüklemeden 10 dk önce | 3.A-4 ekran görüntüleri ("önce" değerleri; yeniden başlatmada sıfırlanır). 3.B-4 ön kontrolü | Siz / teknik kişi |
| **Devam / dur kararı** | Devam koşulları: CI yeşil · son yedek var · `rooms` < 1 GB (biliniyorsa) · sahiplik doğru · geçersiz indeks yok · 60 sn'den eski işlem yok. Biri sağlanmıyorsa erteleyin | Siz |
| G | ZIP'i olağan yoldan `main`'e yükleyin (`zip_ile_guncelle.yml`) | Siz |
| G + 0–5 dk | Sunucu yeni sürümü fark eder ve derlemeye başlar (eski sürüm çalışmaya devam eder) | Otomatik |
| G + derleme sonu | Eski uygulama durur → migration 143, 144 → yeni uygulama açılır → 90 sn içinde sağlık kontrolü | Otomatik |
| G + ~10 dk | Sunucu paneli → güncelleme kaydı: `tamam · sürüm <kısa sha>` ya da `HATA … Otomatik geri dönüş` | Siz |
| G + 15–30 dk | Bölüm 8 doğrulamaları, metrik tablosunun "Sonra" sütunu | Siz / teknik kişi |
| G + 24 saat | Alarmlar, 5xx oranı, yavaş sorgular yeniden kontrol | Siz |

---

## 7. Geri alma

### 7.1 Otomatik (kendiliğinden)

`update.sh`: yeni sürüm kurulamazsa ya da 90 sn içinde `/health` yanıt vermezse önceki çalışan sürümün **kodu** geri kurulur.
Yeni commit "sağlıksız" işaretlenir ve 5 dakikada bir yeniden denenmez; düzeltilmiş yeni bir yükleme beklenir.

- Veritabanı değişiklikleri **geri alınmaz**. Bu güncelleme için bu güvenlidir: eski kod, fazladan bir indeks ve iki kapalı
  bayrak satırıyla sorunsuz çalışır.
- 144 kilit beklerken takılırsa sağlık kontrolü başarısız olur. Geri dönüş sırasında takılan kapsayıcı değiştirilir, bağlantısı
  kapanır ve yarım kalan indeks işlemi geri alınır (işlem tamamlanmadığı için yarım indeks kalmaz).

### 7.2 Uygulamayı önceki sürüme döndürme (elle, terminalsiz)

Önceki sürümün ZIP'ini olağan yoldan yeniden yükleyin. İndeks yerinde kalır; eski kodla zararsızdır.

### 7.3 Yalnız JIT ayarını eski davranışa döndürme (terminal gerekir)

`/opt/trlive/env/extra.env` dosyasına `DB_JIT='on'` satırı eklenir. Ardından Sunucu paneli → ayarlar → **Kaydet** ile uygulanır.
Panel bu satırı korur, ama ayar ekranında bu alan yoktur; satırı eklemek için terminal gerekir. Yeni sürüm gerekmez.
Uygulama yeniden başlar (kısa kesinti).

Önceki raporda bu ayar "yeni sürüm gerekmeden" geri dönüş olarak anlatılmıştı. Bu doğru, ama terminal gerektiği belirtilmemişti.

### 7.4 Yalnız indeksi kaldırma (terminal gerekir; yalnız indeksin zararı ölçülürse)

`tools/sql/geri_al_144_rooms_active_index.sql` iki şey yapar: indeksi `CONCURRENTLY` siler ve `schema_migrations`'tan 144
kaydını siler. Kayıt silinirse, kod 144'ü içerdiği sürece **bir sonraki açılışta indeks yeniden kurulur**. Bu yüzden:

- **Kod da 144'ten önceki bir sürüme döndürülecekse:** betiği olduğu gibi çalıştırın. Daha sonra yükseltmede 144 yeniden
  uygulanır; amaçlanan davranış budur.
- **Kod yerinde kalacaksa:** yalnız ilk satırı çalıştırın:
  `DROP INDEX CONCURRENTLY IF EXISTS idx_rooms_active_created;`. Kayıt kalır, indeks yeniden kurulmaz.
- Betiği `psql --single-transaction` / `-1` ile çalıştırmayın: `DROP INDEX CONCURRENTLY` işlem içinde çalışmaz.
- Şema sahibi rolle çalıştırın (`SET ROLE trlive_owner`).

Ne zaman gerekir: pratikte beklenmiyor. Kısmi indeks yalnız açık odaları tutar; oda açma ve kapatmadaki ek yazma maliyeti
çok küçüktür. Yalnız bölüm 4'te yazma tarafında (oda açma/kapatma uçları) ölçülebilir bir kötüleşme görülürse düşünülmeli.

### 7.5 Yedekten geri yükleme: bu güncelleme için **yapılmaz**

Bu güncelleme veri değiştirmiyor. Yedekten dönmek, yedekten sonra yazılan bütün verileri (kayıtlar, hediyeler, ödemeler)
kaybettirir. Yalnız ilgisiz bir veri bozulmasında, ayrı karar ve ayrı prosedürle düşünülür.

### 7.6 Migration 143

Bayraklar kapalı başlar ve davranış değiştirmez; geri almaya gerek yok. Satırları silmek istenirse:
`tools/sql/geri_al_143_audio_engine_flags.sql`.

---

## 8. Güncelleme sonrası doğrulama (sırayla)

1. **Sunucu paneli → güncelleme kaydı:** `tamam · sürüm <sha>`. "Uygulama sunucusu: ✅ çalışıyor".
2. **Yönetim paneli → Genel Bakış:** "Sunucu sürümü" yeni sürüm. **Ölçümler:** havuzda bekleyen yok.
3. **Uygulamada kısa deneme (kendi hesaplarınızla):** ana sayfada oda listesi açılıyor; bir odaya girip çıkılıyor; mikrofon
   açılıp kapanıyor; kendi odanızı açıp kapatabiliyorsunuz. Bu doğrulama için hediye ya da ödeme gibi mali işlem gerekmez.
4. **SQL (teknik kişi, 3.B-0 ile):**
   - `schema_migrations`'ta 143 ve 144 var.
   - `idx_rooms_active_created` var ve `gecerli = true` (3.B-2).
   - `EXPLAIN SELECT id FROM rooms WHERE is_active ORDER BY created_at DESC LIMIT 50;` planı indeksi kullanıyor (tablo
     küçükse `Seq Scan` da olağandır; o durumda 5. adımdaki `idx_scan` farkına bakın).
   - `pg_stat_activity`'de beklenmeyen bekleme yok (`wait_event_type = 'Lock'` olan oturum yok).
5. **15–30 dk sonra:** metrik tablosunun "Sonra" sütunu doldurulur.
   - `seq_scan` farkı düşmüş, `idx_scan` farkı > 0 olmalı (3.B-3).
   - Yavaş sorgular listesinde oda listesi ve `UPDATE users u SET …` olmamalı.
6. **24 saat sonra:** Ölçümler ve alarm listesi. 5xx oranı ve yavaş sorgular önceki günle karşılaştırılır.

**Geri alma tetikleyicileri:**

| Belirti | İşlem |
|---|---|
| Güncelleme kaydında "Otomatik geri dönüş" | Kendiliğinden geri dönüldü. Kayıttaki hata satırına bakın; nedeni bulunmadan aynı sürüm yeniden yüklenmesin |
| 5xx oranı arttı ya da `GET /api/rooms` p95 belirgin yükseldi (30 dk boyunca) | 7.2 (önceki ZIP) |
| Yalnız JIT ile ilişkili bir sorun (ör. bir raporlama sorgusu belirgin yavaşladı) | 7.3 |
| Oda açma/kapatma uçlarında ölçülebilir yavaşlama | 7.4 (kod yerinde kalıyorsa yalnız ilk satır) |

---

## 9. Bu planın sınırları

- Canlıya bağlanılmadı. Gerçek tablo boyutu, disk hızı, PostgreSQL alt sürümü, bağlantı listesi ve trafik bilinmiyor.
  Bölüm 2.3'teki süreler varsayıma dayalıdır.
- Uygulama bağlantılarındaki JIT ayarı PostgreSQL tarafından doğrudan okunamaz; doğrulama dolaylıdır (3.B-1).
- "Önce" ölçümleri uygulama yeniden başlayınca sıfırlanır. Güncellemeden hemen önce kaydedilmezse karşılaştırma yapılamaz.
- İkinci bir uygulama sunucusu (B) canlıda çalışıyorsa 2.2'deki "yazan uygulama yok" varsayımı geçersizdir. B'nin bağlantıları
  açıkken kurulum, B'nin `rooms` yazmalarını bekletir.
- v2.174.0 (oyun platformu) ayrı bir değişikliktir ve bu planın kapsamında değildir. Migration içermez. `install.sh` yeni bir
  Caddy adresi (`oyun.<sunucu>`) ekler; o adres için sertifika alınamazsa oyunlar açılmaz. Geri dönüş
  `GAME_DOMAIN='off'` satırıdır; bu da terminal gerektirir (7.3'teki gibi `extra.env`). Bu nedenle ayrı günde yüklenmesi
  öneriliyor.
