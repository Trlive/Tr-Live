# Canlıya geçiş: salt okunur kontrol ve güvenli güncelleme planı — v2.173.0 (migration 143–144)

Revizyon 2 · 2026-12-12 · Önceki sürüm: `bfef12c` içindeki revizyon 1.
Ayrıntılı performans ölçümleri: `docs/VERITABANI_PERFORMANS_2_173.md`.

> **Bu belge canlıya geçiş onayı DEĞİLDİR.** Bölüm 11'deki karar listesinde "doğrulandı" olmayan bir koşul varsa
> güncellemeye devam edilmemelidir. Bugün bu koşulların çoğu canlıda doğrulanmamıştır; bugünkü karar: **DEVAM ETMEYİN.**

> **Uyarı: ZIP'i `main` dalına yüklemek güncellemeyi kendiliğinden başlatır.** `zip_ile_guncelle.yml` `main`'e yüklenen
> `*.zip` dosyasıyla tetiklenir (`.github/workflows/zip_ile_guncelle.yml:8-12`) ve projeyi ZIP'in içeriğiyle eşitler (aynı
> dosya, satır 3-5). Sunucu `main`'i 5 dakikada bir denetler (`deploy/oracle/install.sh:510-516`) ve yeni commit görünce
> kurar (`deploy/oracle/update.sh:34-48`, `:82-87`). Yani ZIP'i yüklemek, en geç ~5 dakika + derleme süresi içinde canlı
> güncelleme demektir. Karar listesi tamamlanmadan ZIP'i `main`'e yüklemeyin.

Bu revizyon hazırlanırken canlı sunucuya bağlanılmadı. Deploy, ZIP yükleme, migration, kod değişikliği ya da veritabanı
değişikliği yapılmadı. Canlıda yapılacak her şey yalnız **talimat** olarak yazılmıştır. Hiçbir parola, anahtar ya da
bağlantı sırrı bu belgede yoktur; komutlar sırları ekrana yazdırmayacak biçimde hazırlanmıştır.

---

## 0. Özet

| Konu | Durum |
|---|---|
| Veritabanında ne değişebilir | **143:** `feature_flags` tablosunda iki anahtar yoksa **kapalı** olarak eklenir; **varsa hiçbir şey değişmez** (§3). **144:** `rooms` tablosuna yalnız açık odaları tutan kısmi indeks; aynı adda bir ilişki varsa **hiçbir şey yapılmaz**, tanımı yanlış olsa bile (§4). Veri satırı değişmez, finans tablolarına dokunulmaz |
| Uygulamada ne değişir | Uygulamanın her veritabanı bağlantısı açılırken `SET jit = off` çalışır (`backend/src/infrastructure/database/database.js:29-33`). PostgreSQL sunucu ayarı değişmez |
| PostgreSQL yeniden başlar mı | Beklenen: hayır. `compose.yml` içindeki `postgres` tanımı (`deploy/oracle/compose.yml:4-20`) en son `422f9c6` (v2.117.0) commit'inde değişti (`git log -L4,20`). Canlı sürüm bundan eskiyse yeniden değerlendirin |
| Kesinti | Uygulama yeniden başlar; migration'lar sunucu istek kabul etmeden önce çalışır. 144'ün süresi canlıda bilinmiyor (§8). Bileşenler: §10 |
| En büyük riskler | (1) Uygulamanın gerçek veritabanının bilinmemesi (§5). (2) 144 sağlık kontrolü süresini aşarsa geri dönüşte **sahipsiz PostgreSQL oturumu** kalıp eski sürümün de açılmasını bekletebilir (§9.3). (3) Canlı sürüm v2.163.1'den eskiyse **otomatik geri dönüş yoktur** (§9.4) |
| Bugünkü karar | **DEVAM ETMEYİN.** Karar listesindeki 8 koşuldan yalnız biri (zaman aşımı ve geri dönüş davranışı, §9) kaynak koddan çıkarıldı; o da canlı sürümün v2.163.1 veya üstü olmasına bağlı. Diğerleri canlı kontrol gerektiriyor (§11) |

---

## 1. Bu revizyonda düzeltilenler

Revizyon 1'deki hatalı ya da eksik ifadeler ve yerine konanlar:

| # | Revizyon 1'de | Doğrusu (bu revizyon) | Bölüm |
|---|---|---|---|
| 1 | "143 `feature_flags` tablosuna iki kapalı satır ekler" | Yalnız anahtar **yoksa** ekler. Varsa mevcut değerler (açık/kapalı, yüzde, izinli/engelli listeleri, açıklama) **korunur**. Salt okunur bayrak kontrolü eklendi | §3 |
| 2 | 144 için "indeks var ve `indisvalid = true`" yeterli sayılıyordu | `indisready = true`, `indisvalid = true` ve `pg_get_indexdef()` çıktısının beklenen tanımla **birebir aynı** olması şart | §4 |
| 3 | `IF NOT EXISTS` davranışı eksik anlatılmıştı | Aynı adda farklı tanımlı ya da geçersiz bir ilişki varsa migration onu **düzeltmez**, 144'ü "uygulandı" diye kaydeder. Karar tablosu ve geri dönüş yöntemi eklendi | §4.4–4.5 |
| 4 | "İki paneldeki kullanıcı sayısı ve veritabanı boyutu aynıysa uygulama yerel PostgreSQL'i kullanıyor" | Bu **kanıt değildir**. Yerine: uygulamanın kendi bağlantısından küme kimliği (`system_identifier`) ile yerel PostgreSQL'in küme kimliğinin karşılaştırılması | §5 |
| 5 | Terminal kontrolleri sessizce süper kullanıcı (`trlive`) ile yapılıyordu; `pg_stat_activity` yetkisi hiç anlatılmamıştı | Yetkisiz hesap diğer oturumların durumunu ve sorgusunu göremez; bu durumda ilgili kontroller **"doğrulanamadı"** sayılır. En az yetkili hesap ve isteğe bağlı yetki ayrıntısı eklendi (`trlive_ro` NOINHERIT olduğu için sade `GRANT` işe yaramaz) | §6 |
| 6 | `SELECT count(*) … WHERE is_active` koşulsuz kontrol olarak yazılmıştı | İndeks yokken tüm tabloyu tarar. Önce panel ve katalog tahmini; SQL sayımı yalnız koşullu, isteğe bağlı ek kontrol | §7 |
| 7 | "25 MB/sn varsayımıyla > 1 GB ise otomatik güncellemeye bırakmayın" tablosu | Kaldırıldı. Süre yalnız tablo boyutundan hesaplanamaz; etkenler listelendi, eşik verilmedi | §8 |
| 8 | "90 sn içinde sağlık kontrolü" | Kaynak koda göre pencere sabit 90 sn değil: kontrol `install.sh` bittikten sonra başlar, 18 deneme × (en çok 5 sn `curl` + 5 sn bekleme) | §9.2 |
| 9 | "Geri dönüşte takılan kapsayıcı değiştirilir, bağlantısı kapanır ve yarım indeks işlemi geri alınır" | **Eksik ve yanıltıcıydı.** Kapsayıcı öldürülünce PostgreSQL oturumu kendiliğinden bitmez; kilitleri tutmaya devam eder ve eski sürümün migration'ını bekletebilir (yerelde gözlendi) | §9.3 |
| 10 | Otomatik geri dönüşün hangi sürümden beri var olduğu yazılmamıştı | Sağlık kontrolü ve geri dönüş `bf1ca78` (v2.163.1) ile geldi. Canlı daha eskiyse yoktur | §9.4 |
| 11 | "`postgres` tanımı v2.163.0'dan beri değişmedi" | v2.163.0 yalnız `panel` hizmetine bir bağlama ekledi; `postgres` tanımı v2.117.0'dan beri aynı | §0 |
| 12 | 143 geri alma betiği koşulsuz önerilmişti | Anahtarlar 143'ten önce varsa betik onları ve **denetim kayıtlarını** siler; bu durumda çalıştırılmamalı | §15.6 |
| 13 | "Yedek var" koşulu yalnız panel satırına bakıyordu | Yedek betiği yalnız yerel PostgreSQL kapsayıcısını yedekler. Uygulama başka bir veritabanını kullanıyorsa o yedek canlı verinin yedeği değildir | §11 (koşul 1) |

---

## 2. Kanıt etiketleri ve kaynaklar

Her teknik iddianın yanında kaynağı yazılıdır:

- **[Kaynak]** Depodaki dosya ve satır (`dosya:satır`). Satır numaraları `bfef12c` commit'ine göredir.
- **[Yerel]** Bu revizyonda yerel PostgreSQL 16.15 üzerinde denendi (§19). **Canlı değil**, canlı PostgreSQL 18'dir.
- **[Belge]** PostgreSQL, Docker ya da işletim sistemi belgelerindeki genel davranış. Canlıda gözlenmedi.
- **[Doğrulanmadı]** Varsayım. Karar için kullanılmamalı; canlıda doğrulanmalı.

---

## 3. Migration 143 — gerçek davranış

### 3.1 Ne yapar

```sql
-- backend/src/migrations/143_audio_engine_flags.sql:9-12
INSERT INTO feature_flags(key, description, enabled, rollout_percent) VALUES
  ('trlive_smart_music_preservation', '…', false, 0),
  ('trlive_spatial_audio', '…', false, 0)
ON CONFLICT (key) DO NOTHING;
```

- `key` birincil anahtardır (`backend/src/migrations/096_feature_flags.sql:12`). [Kaynak]
- `ON CONFLICT (key) DO NOTHING`: aynı anahtarlı satır varsa o satır için **hiçbir şey yapılmaz**; hiçbir sütun güncellenmez.
  [Belge] Dosyanın kendi açıklaması da bunu söyler: "Satır varsa (panelden önceden açılmışsa) dokunulmaz"
  (`143_audio_engine_flags.sql:8`). [Kaynak]
- `schema_migrations` tablosunda `143` kaydı zaten varsa dosya hiç çalıştırılmaz
  (`backend/src/infrastructure/database/migration_runner.js:34-35`). [Kaynak] 143 ilk kez v2.171.0'da (`8144505`) yayımlandı.
  Canlı sürüm 2.171.0 veya üstüyse ve o güncelleme başarılı olduysa 143 büyük olasılıkla zaten uygulanmıştır. [Doğrulanmadı]

| Canlıdaki durum | 143'ün sonucu |
|---|---|
| İki anahtar da yok | İki satır eklenir: `enabled = false`, `rollout_percent = 0`; izinli/engelli listeleri boş, sürüm ve platform koşulu yok (varsayılanlar `096_feature_flags.sql:18-23`) |
| Anahtarlardan biri ya da ikisi var (hangi değerle olursa olsun) | Var olan satır **olduğu gibi kalır**. Açıksa açık, %100 ise %100 kalır. Yalnız eksik olan anahtar kapalı eklenir |
| `schema_migrations`'ta 143 kayıtlı | Hiçbir şey çalışmaz |

**143'ün yapmadıkları:** kullanıcı ayarlarını, başka bayrakları, `app_config`'i değiştirmez; hiçbir özelliği açmaz ya da
kapatmaz. Mevcut bir bayrak açıksa 143 onu **kapatmaz**.

**Anahtarlar 143'ten önce nasıl var olabilir:** yönetim panelinden bayrak kaydedildiğinde anahtar yoksa oluşturulur
(`backend/src/modules/admin/admin_flags.routes.js:18` → `backend/src/modules/system/feature_flags.service.js:79-115`).
[Kaynak] Yani biri bu anahtarları önceden elle oluşturmuş ve açmış olabilir.

### 3.2 Salt okunur kontrol (güncellemeden önce ve sonra)

**Terminal gerektirmez:** Yönetim paneli → **Özellik Bayrakları** (`/admin/flags`; menü `web/panel/src/core/layout/panel-shell.tsx:130`).
Sayfa tablodaki bütün bayrakları listeler (`admin_flags.routes.js:14-16` → `feature_flags.service.js:14-19`). [Kaynak]

- `trlive_smart_music_preservation` ve `trlive_spatial_audio` satırlarını arayın.
- Varsa: açık mı, yüzde kaç? Ekran görüntüsü alın. Güncellemeden sonra **aynı** olmalı.
- Yoksa: güncellemeden sonra ikisi de **kapalı ve %0** görünmeli.
- Bir bayrak açık görünüyorsa 143 onu kapatmaz. Kapatmak isterseniz bu ayrı bir karardır (panelden, güncellemeden bağımsız).

**Terminal (teknik kişi), §12 T4:** bayrak değerleri ve `schema_migrations` kaydı.

---

## 4. Migration 144 — indeks doğrulaması

### 4.1 Ne yapar

```sql
-- backend/src/migrations/144_rooms_active_index.sql:8
CREATE INDEX IF NOT EXISTS idx_rooms_active_created ON rooms (created_at DESC) WHERE is_active;
```

- Tek işlem içinde çalışır: `BEGIN` → dosya → `INSERT INTO schema_migrations` → `COMMIT`
  (`migration_runner.js:38-41`). Hata olursa `ROLLBACK` ve uygulama açılmaz (`:43-45`, `:57`). [Kaynak]
- Bağlantıda sorgu süre sınırı da açık işlem süre sınırı da yoktur (`migration_runner.js:15-17`); `lock_timeout`
  ayarlanmaz. [Kaynak]
- `CREATE INDEX` (CONCURRENTLY olmadan) `rooms` üzerinde **SHARE** kilidi alır: `SELECT` çalışır; `INSERT`, `UPDATE`,
  `DELETE` ve autovacuum bekler. [Belge]
- Rol ayrımı açıksa migration `trlive_migrator` ile bağlanır ve `SET ROLE trlive_owner` yapar
  (`migration_runner.js:21-25`; `deploy/oracle/install.sh:171-172`). İndeks oluşturmak tablo sahipliği ister. [Belge]

### 4.2 `IF NOT EXISTS` neyi düzeltmez

PostgreSQL belgesine göre `IF NOT EXISTS`, aynı adda bir ilişki **varsa** hata vermeden yalnız bir bildirim yazar ve
**var olanın istenen indekse benzediğini garanti etmez**. [Belge] Bu migration açısından sonuçları:

- Aynı şemada aynı adlı bir indeks (farklı sütun, koşulsuz, `UNIQUE`, başka tabloda) ya da aynı adlı başka bir ilişki
  (tablo, görünüm, dizi) varsa `CREATE` atlanır.
- Geçersiz (`indisvalid = false`) ya da hazır olmayan (`indisready = false`) aynı adlı indeks de "var" sayılır ve atlanır.
- Her iki durumda migration yine de `144`'ü `schema_migrations`'a yazar (`migration_runner.js:40`). Sonraki açılışlarda bir
  daha denenmez (`:34-35`). Yanlış ya da geçersiz indeks **sessizce kalır**.
- Ad zaten varken bile tabloya kilit alınması ve sahiplik denetimi beklenir; PostgreSQL bu denetimleri adın varlığına
  bakmadan önce yapar. [Belge — PostgreSQL kaynak kodundaki sıra; yerelde denenmedi] Bu yüzden kilit ve sahiplik koşulları
  her durumda geçerli sayılmalıdır.

### 4.3 Beklenen tanım ve kontrol

Kabul koşulu (hepsi birlikte):

| Alan | Beklenen |
|---|---|
| `relkind` | `i` (indeks) |
| Şema / tablo | `public` / `rooms` |
| `indisvalid` | `true` |
| `indisready` | `true` |
| `indislive` | `true` |
| `pg_get_indexdef()` | **Birebir:** `CREATE INDEX idx_rooms_active_created ON public.rooms USING btree (created_at DESC) WHERE is_active` |

- Bu metin yerel PostgreSQL 16.15'te migration 144 uygulandıktan sonra birebir bu çıktı (§19). [Yerel]
- CI testi tanımı yalnız düzenli ifadeyle denetler (`backend/test/db_jit_pg.test.js:32-35`); birebir eşitlik PostgreSQL 18'de
  denenmedi. [Doğrulanmadı] Canlıda `tanim_ayni = false` çıkarsa önce `tanim` sütununu okuyun. Fark yalnız yazımdaysa (ör.
  şema adı), bileşenleri tek tek karşılaştırın: tablo `public.rooms`, yöntem `btree`, tek sütun `created_at DESC`, koşul
  `WHERE is_active`, `UNIQUE` değil. Bileşenlerden biri farklıysa tanım farklıdır.

SQL: §12 T6.

### 4.4 Karar tablosu

| Durum (T4 + T6) | Migration ne yapar | Karar |
|---|---|---|
| A. Bu adda ilişki yok, 144 kayıtlı değil | İndeksi kurar | Beklenen durum. **Devam koşulu sağlanır** |
| B. Kabul koşulunun hepsi sağlanıyor (144 kayıtlı ya da değil) | Kurmaz; kayıtlı değilse kaydeder | Kabul. Kilit ve sahiplik koşulları yine geçerli (§4.2) |
| C. İndeks var ama `indisvalid = false` ya da `indisready = false` | Atlar, 144'ü kaydeder | **DUR.** Planlayıcı kullanmaz; hazırsa her yazmada bakım maliyeti yine de ödenir. §4.5 |
| D. İndeks var, geçerli ama tanım farklı (sütun, koşul, `UNIQUE`, başka tablo) | Atlar, 144'ü kaydeder | **DUR.** Beklenen plan oluşmaz. Biri bilerek kurmuş olabilir: silmeden önce kimin, neden kurduğunu ve kullanımını (`idx_scan`) öğrenin. §4.5 |
| E. Aynı şemada aynı adlı tablo, görünüm ya da dizi | Atlar, 144'ü kaydeder | **DUR.** Ayrı değerlendirme |
| F. Aynı ad yalnız **başka bir şemada** | `public` içinde kurar | Çakışma yok; devam edilebilir |
| G. 144 kayıtlı, ama indeks yok ya da C/D durumunda | Hiç çalışmaz | **DUR.** Ayrı karar gerekir |

### 4.5 Geçersiz ya da yanlış tanımlı indeks için güvenli yöntem (yalnız talimat; ayrı onay gerekir)

Bu çalışmada hiçbir indeks silinmedi ya da oluşturulmadı. Aşağıdakiler canlıda, sahibin ayrı onayıyla, teknik bir kişi
tarafından uygulanacak talimatlardır.

1. **Önce kayıt alın:** `SELECT pg_get_indexdef('public.idx_rooms_active_created'::regclass);` çıktısını ve T6 satırını
   saklayın. Bu çıktı, indeksi aynı biçimde yeniden kurmak için kullanılabilen bir `CREATE INDEX` komutudur.
2. **Kullanımını öğrenin:** T6'daki `idx_scan` değeri ve kimin kurduğu. Kullanılıyorsa silmek bir sorguyu yavaşlatabilir.
3. **Düzeltme (yazmaları bekletmeden):** güncellemeden **önce**, düşük trafikte, şema sahibi rolle (`SET ROLE trlive_owner`
   ya da rol ayrımı yoksa `trlive`), işlem dışında:
   `DROP INDEX CONCURRENTLY idx_rooms_active_created;`
   - `CONCURRENTLY` işlem bloğu içinde çalışmaz; `psql -1` / `--single-transaction` kullanılmaz. [Belge]
   - Yarıda kesilirse geçersiz bir indeks kalabilir; T6 ile yeniden bakılır. [Belge]
4. Ardından T6 yeniden çalıştırılır: satır dönmemeli (durum A). Güncelleme bundan sonra planlanır.
5. **Geri dönüş:** silinen indeks gerekirse 1. adımda saklanan tanım `CREATE INDEX CONCURRENTLY` olarak (adı aynı ya da
   yeni bir adla) yeniden kurulur. Ad aynı olursa 144 ile yeniden çakışacağı unutulmamalı.
6. **G durumu** (144 kayıtlı ama indeks yok ya da hatalı): indeks 3. adımdaki koşullarla `CREATE INDEX CONCURRENTLY
   idx_rooms_active_created ON public.rooms (created_at DESC) WHERE is_active;` olarak kurulabilir. Kayıt silinmez.

---

## 5. Gerçek veritabanı hedefinin doğrulanması

### 5.1 Panel karşılaştırması neden kanıt değildir

- Sunucu paneli kendi bağlantısıyla her zaman yerel `postgres` kapsayıcısına bakar
  (`deploy/oracle/compose.yml:49`; `deploy/oracle/panel/server.mjs:15`, `:413-414`). [Kaynak]
- Yönetim panelinin Genel Bakış ekranı uygulamanın kendi bağlantısını kullanır
  (`backend/src/modules/admin/admin_security.routes.js:202-208`). [Kaynak]
- Sayıların **farklı** olması farklı veritabanlarını gösterir. **Aynı** olması aynı veritabanını kanıtlamaz: veriler
  bir yerden ötekine aktarılmış olabilir (sunucu panelinde "Eski veritabanını aktar" var: `server.mjs:454-457`), ya da
  sayılar o an rastlantıyla eşit olabilir.

### 5.2 Uygulamanın bağlantı ayarları nereden gelir

- `install.sh` her kurulumda `/opt/trlive/env/stack.env` dosyasını yeniden yazar (`deploy/oracle/install.sh:159-190`):
  - `DATABASE_URL`: `:163` ve `:170` → `:186`. Rol ayrımı yoksa `trlive@postgres:5432`, varsa `trlive_app@postgres:5432`.
  - `MIGRATION_DATABASE_URL` ve `MIGRATION_SET_ROLE`: `:171-172`.
  - `FINANCE_DATABASE_URL`: `:177`.
  - `DATABASE_SSL='false'`: `:188`. `DATABASE_POOL_MAX='20'`: `:190`. [Kaynak]
- Uygulama kapsayıcısı önce `stack.env`, sonra `extra.env` dosyasını okur (`compose.yml:28-30`). Docker'da sonraki dosya
  öncekini ezer; yani `extra.env` içindeki bir `DATABASE_URL` uygulamanın hedefini değiştirir. [Belge]
- Migration, `MIGRATION_DATABASE_URL` tanımlıysa **onunla** bağlanır (`migration_runner.js:21`). Yani migration'ın
  hedefi uygulamanın hedefinden farklı olabilir. İkisi ayrı ayrı doğrulanmalı. [Kaynak]

### 5.3 Doğrulama yöntemi (terminal; teknik kişi)

Komutlar §12 T2'de. Sırası ve anlamı:

1. **Dosyalar, sırlar gizlenerek (T2-a):** `stack.env` ve `extra.env` içinde bağlantı satırlarının hangi dosyada tanımlı
   olduğu ve hedef (`host`, `port`, veritabanı, kullanıcı). Parola `***` ile gizlenir.
2. **Çalışan kapsayıcının ortamı, sırlar gizlenerek (T2-b):** kapsayıcının **oluşturulduğu andaki** ayarlar. Dosyalar sonradan
   değiştiyse 1. adımla farklı olabilir; bir sonraki kurulum dosyadaki değeri kullanır.
3. **Belirleyici kontrol: küme kimliği (T2-c):** uygulamanın **kendi veritabanı modülüyle** açılan bir bağlantıdan
   `pg_control_system().system_identifier` okunur ve yerel `postgres` kapsayıcısında okunan değerle karşılaştırılır. Aynı
   kontrol migration bağlantısı için de yapılır (`HEDEF=migration`).
   - Küme kimliği bir PostgreSQL kümesi oluşturulurken (`initdb`) üretilir; iki ayrı küme aynı değeri taşımaz. Yalnız
     fiziksel kopyalar (yedek sunucu / replika) aynı değeri taşır; bu yüzden `pg_is_in_recovery()` de okunur ve `false`
     olmalıdır. [Belge]
   - `istemci_adresi`, uygulama kapsayıcısının iç IP adresiyle aynı olmalı. Farklıysa arada bir bağlantı havuzlayıcısı ya da
     başka bir ağ geçidi vardır.
   - Aynı çıktıdaki `jit` değeri: güncellemeden **önce** eski kodda `on` beklenir; **sonra** `off` olmalıdır. Bu, uygulama
     bağlantısında JIT'in gerçekten kapandığının doğrudan kanıtıdır (revizyon 1'deki dolaylı yöntemin yerine).
   - Yetki gerekmez: `pg_control_system()` yetkisiz bir rolle de okunabildi. [Yerel]

| T2-c sonucu | Anlamı | Karar |
|---|---|---|
| Uygulama ve migration bağlantılarının küme kimliği yerel kapsayıcınınkiyle aynı, `yedek_kopya_mi = false`, `istemci_adresi` = uygulama kapsayıcısının IP'si | Uygulama doğrudan yerel PostgreSQL'e bağlı | Koşul 2 sağlanır |
| Küme kimliği farklı | Uygulama başka bir PostgreSQL'i kullanıyor | **DUR.** Bu planın sürüm, JIT, yedek ve kilit varsayımları geçersiz (§5.4) |
| Küme kimliği aynı ama `istemci_adresi` farklı | Arada havuzlayıcı ya da ağ geçidi var | **DUR.** §5.4 |
| Uygulama ve migration hedefleri farklı | Migration başka veritabanına uygulanır | **DUR** |
| Komut çalışmadı (ör. modül yolu bulunamadı) | Doğrulanamadı | **DUR** |

T2-c betiği uygulamanın `src/infrastructure/database/database.js` modülünü kullanır. Bu yol v2.145.0'dan beri vardır
(`5d69bc5`); canlı daha eskiyse betik çalışmaz ve kontrol "doğrulanamadı" olur. [Kaynak]

### 5.4 Dış veritabanı ya da havuzlayıcı varsa

- **Yedek:** yedek betiği yalnız yerel kapsayıcıyı yedekler (`docker exec trlive-postgres-1 pg_dump`,
  `deploy/oracle/backup.sh:34`). Uygulama başka bir veritabanını kullanıyorsa paneldeki "Son yedek" canlı verinin yedeği
  **değildir**. [Kaynak]
- **JIT:** sürüm, JIT'in derlemede olup olmadığı ve ayarlar sağlayıcıya göre değişir; T3 o veritabanında yeniden yapılmalı.
- **İşlem kipli havuzlayıcı (ör. PgBouncer transaction pooling):** [Belge]
  - Oturum düzeyindeki `SET jit = off` (`database.js:32-33`) yalnız bir sunucu bağlantısına uygulanır. Sonraki işlemler başka
    bağlantılarda bu ayar olmadan çalışabilir.
  - Migration'ın oturum düzeyindeki kilidi (`pg_advisory_lock`, `migration_runner.js:29`) ve `SET ROLE` (`:25`), sonraki
    komutlarla aynı sunucu bağlantısında kalmayabilir; migration'ın eşzamanlılık koruması geçersiz olur.
  - Bu durumda plan yeniden yapılmalıdır.
- **Kilit:** dış veritabanına başka uygulamalar da bağlıysa `rooms`'a yazan başka istemciler olabilir; 144 onları bekletir
  ya da onları bekler.

### 5.5 Sırların korunması

- `cat`, `env`, `printenv` ile ayar dosyaları ya da kapsayıcı ortamı ekrana yazdırılmaz.
- `docker inspect` yalnız `-f` biçimiyle ve yalnız IP adresi için kullanılır; biçimsiz `docker inspect` ortam değişkenlerini
  (parolalar dahil) yazdırır.
- T2 komutlarının çıktısı paylaşılmadan önce okunur. Gizlenmemiş bir parola görünürse çıktı paylaşılmaz.
- Bu belgede, raporlarda ve mesajlarda parola, anahtar ya da tam bağlantı adresi yer almaz.

---

## 6. Yetkiler: `pg_stat_activity` ve salt okunur hesap

### 6.1 Yetkisiz hesap ne görmez

Süper kullanıcı olmayan ve `pg_read_all_stats` yetkisinin ayrıcalıklarını taşımayan bir hesap, `pg_stat_activity`
içinde **başka hesapların** oturumlarını görür ama şu sütunlar boş (`NULL`) gelir: `state`, `client_addr`,
`backend_type`, `xact_start`, `wait_event_type`. `query` sütunu `<insufficient privilege>` olur. [Yerel, PG 16.15]

Sonuç: `WHERE state = 'active'`, `WHERE xact_start IS NOT NULL` ya da `WHERE backend_type = 'client backend'` gibi süzgeçler
bu satırları **sessizce eler**. "0 satır" çıktısı "sorun yok" demek değildir; yerel denemede açık işlemi olan bir oturum
bu sorgularda hiç görünmedi (§19). Bu yüzden her terminal oturumu §12 T1 yetki ön kontrolüyle başlar:

- `super_kullanici = false` **ve** `tum_istatistikler = false` ise `pg_stat_activity`'ye dayanan bütün kontroller (T7'nin
  ilk iki sorgusu, koşul 6) **"DOĞRULANAMADI"** olarak işaretlenir, sonuç "temiz" sayılmaz.
- `pg_locks` yetki gerektirmeden bütün kilitleri gösterir (kimin tuttuğunu söylemez). [Yerel]
- `shared_preload_libraries` gibi bazı ayarlar `pg_read_all_settings` olmadan `pg_settings`'te görünmez. [Yerel]

### 6.2 Hangi hesapla bağlanılır

| Hesap | Durum | Kullanım |
|---|---|---|
| `trlive_ro` | Yalnız rol ayrımı uygulanmışsa vardır (`deploy/oracle/db_roles.sql:20`). Süper değil, `NOINHERIT` (`:28`); bütün tablolarda yalnız `SELECT` (`:86-87`, `:93-94`). Depoda bu role `pg_read_all_stats` / `pg_monitor` verilmiyor | **Tercih edilen.** T1, T3–T6, T8, T9 ve T7'nin `pg_locks` sorguları bununla yapılır. T7'nin `pg_stat_activity` sorguları bu hesapla "doğrulanamadı" çıkar |
| `trlive` | Resmî `postgres` görüntüsü `POSTGRES_USER` hesabını süper kullanıcı olarak oluşturur (`compose.yml:8`). [Belge] Yedek de bu hesapla alınır (`backup.sh:34`) | Bu plan bu hesaba **yeni bir yetki vermez**; hesap zaten vardır. Süper kullanıcı oturumunda `default_transaction_read_only` yalnız kaza önler, kişi kapatabilir. Bu hesabın kontrol için kullanılıp kullanılmayacağı sahibin kararıdır. Kullanılırsa §12 T0'daki salt okunur oturum ayarları zorunludur |
| Yeni süper kullanıcı | — | **Verilmez.** Bu kontroller için süper kullanıcı oluşturulmaz ya da bir hesaba süper kullanıcı yetkisi eklenmez |

### 6.3 İsteğe bağlı: `trlive_ro`'ya yalnız istatistik görme yetkisi (ayrı onay; canlı veritabanı değişikliğidir)

Bu çalışmada uygulanmadı. Sahip onaylarsa teknik kişi şunu çalıştırabilir:

```sql
GRANT pg_read_all_stats TO trlive_ro WITH INHERIT TRUE;   -- geri almak için: REVOKE pg_read_all_stats FROM trlive_ro;
```

- `trlive_ro` `NOINHERIT` olduğu için sade `GRANT pg_read_all_stats TO trlive_ro;` **etkisiz kalır** (yetkiyi kullanmak için
  `SET ROLE` gerekir). `WITH INHERIT TRUE` seçeneği PostgreSQL 16 ve üstünde vardır. Yerel denemede sade `GRANT` sonrası
  gizli oturum sayısı 6 kaldı; `WITH INHERIT TRUE` sonrası 0 oldu. [Yerel]
- `pg_monitor` daha geniştir (`pg_read_all_settings` ve `pg_stat_scan_tables` da içerir); bu plan için gerekmez. [Belge]
- Bu yetki veri okuma ya da yazma yetkisi vermez; yalnız istatistik ve oturum bilgisi gösterir. [Belge]

### 6.4 Kapsayıcı içinden bağlanma

`docker compose … exec postgres psql -U trlive_ro …` kapsayıcı içindeki yerel bağlantıyı kullanır. Resmî görüntüde yerel
bağlantılar parolasız kabul edilir. [Belge] Yedek betiğinin parolasız `docker exec … pg_dump -U trlive` kullanması
(`backup.sh:34`) bununla uyumludur. [Kaynak] Bağlantı reddedilirse kontroller "doğrulanamadı" olur; parola komut satırına
yazılmaz.

---

## 7. Okuma yükü

**Salt okunur sorgu, sıfır maliyetli sorgu değildir.** Her sorgu işlemci ve disk kullanır, bir bağlantı kaplar
(`max_connections = 100`, `compose.yml:11`) ve okuduğu tablolarda hafif bir kilit (`ACCESS SHARE`) tutar. Açık bırakılan bir
okuma işlemi, autovacuum'un ölü satırları temizlemesini geciktirir. [Belge] Bu yüzden oturumlar kısa tutulur ve `BEGIN`
açık bırakılmaz.

### 7.1 Açık oda sayısı: önce panel

- Yönetim paneli → Ana Sayfa → Genel Bakış → **"Açık oda"** kartı (`web/panel/src/modules/admin/dashboard/dashboard.tsx:88`).
- Bu kartın kendisi her açılışta `SELECT COUNT(*)::int FROM rooms WHERE is_active` çalıştırır
  (`backend/src/modules/admin/admin.shared.js:347`, `admin_security.routes.js:208`). [Kaynak] İndeks yokken bu sorgu da
  tabloyu baştan sona tarar. Bugün panel her açıldığında zaten olan bir yüktür; yine de sayfayı tekrar tekrar yenilemeyin,
  bir kez okuyun.

### 7.2 Tabloyu taramadan tahmin (terminal, ucuz)

§12 T5: `relpages`, `reltuples`, `pg_relation_size`, `n_live_tup`, `n_dead_tup` ve `pg_stats` içindeki `is_active` dağılımı.
Bunlar katalog ve istatistik görünümlerinden okunur, tabloyu taramaz. [Belge] Değerler son `ANALYZE`'a göredir;
`reltuples = -1` tablonun hiç analiz edilmediğini gösterir. [Belge]

### 7.3 Kesin sayım ve tarama süresi (isteğe bağlı ek kontrol)

§12 T8: `EXPLAIN (ANALYZE, BUFFERS) SELECT count(*) FROM rooms WHERE is_active;`

- Sorguyu **gerçekten çalıştırır** ve bütün tabloyu okur. Çıktıdaki `Seq Scan` satırının `actual rows` değeri açık oda
  sayısıdır, `Rows Removed by Filter` kapalı oda sayısıdır; `Buffers` ve `Execution Time` tablonun okunma maliyetini
  gösterir. [Belge]
- **Yalnız şu koşulların hepsi sağlanıyorsa** çalıştırılır: 7.1 ve 7.2 karar için yetmiyor; trafik düşük; saat 04:00–05:30
  dışında (yedek ve TURN denetimi); oturumda `statement_timeout = 30s` ve `jit = off`; **bir kez**.
- Tabloyu belleğe çeker. Hemen ardından yapılan indeks kurulumu, bu ölçümün gösterdiğinden hızlı olabilir; ölçüm tam bir
  süre tahmini değildir (§8).
- Revizyon 1'deki "`EXPLAIN ANALYZE` kullanmayın" kuralı geçerlidir; tek istisna bu koşullu kontroldür.

---

## 8. İndeks kurulum süresi: etkenler

Kurulum süresi canlıda **bilinmiyor** ve yalnız tablo boyutundan hesaplanamaz. Revizyon 1'deki "25 MB/sn" varsayımı ve
"1 GB" eşiği kaldırıldı. Süreyi belirleyen etkenler: [Belge]

1. **Kilidi alma süresi.** `rooms`'a yazmış ve bitmemiş bir işlem varsa kurulum başlamadan onu bekler. Migration'da kilit
   bekleme sınırı yok (§4.1). Bekleme sırasında arkadan gelen `rooms` yazmaları da sıraya girer. Uygulamanın kendi
   sorguları 30 sn'de iptal olur (`database.js:76`).
2. **Tablonun okunması.** Ana tablonun bütün sayfaları okunur (`pg_relation_size`, `relpages`). TOAST verisi okunmaz.
3. **Önbellek durumu.** Sayfaların ne kadarının PostgreSQL belleğinde (`shared_buffers = 512MB`, `compose.yml:11`) ya da
   işletim sistemi önbelleğinde olduğu.
4. **Disk okuma hızı ve G/Ç gecikmesi.** Oracle disk performansı ölçülmedi.
5. **İşlemci.** Her satır için `is_active` koşulu denetlenir; yalnız açık odalar sıralanır.
6. **Bellek ve geçici disk.** Sıralama `maintenance_work_mem`'i aşarsa geçici dosyaya yazar. Açık oda sayısı küçükse bu
   beklenmez.
7. **WAL ve checkpoint.** İndeks yazımı WAL üretir; yalnız açık odaları tuttuğu için küçük olması beklenir.
8. **O anki yük.** Gece yedeği (04:30, `install.sh:560`), autovacuum ve diğer sorgular diski paylaşır.

Yerel ölçüm: 100 200 satırlık 19 MB tabloda 24 ms (`144_rooms_active_index.sql:6`). Bu, sıcak önbellekte ve yerel
SSD'deydi; canlıya taşınamaz. §7.3'teki isteğe bağlı ölçüm yalnız 2. ve 4. etkenler için kaba bir göstergedir.
[Doğrulanmadı]

---

## 9. Zaman aşımı ve otomatik geri dönüş (kaynak koddan)

### 9.1 Kurulum sırası

| Adım | Kaynak |
|---|---|
| Zamanlayıcı her 5 dakikada `update.sh`'yi çalıştırır | `install.sh:501-516` |
| Aynı anda tek kurulum (`flock`) | `update.sh:12-17` |
| `main` indirilir; yeni commit varsa çalışan commit `trlive-last-good` olarak işaretlenir ve yeni koda geçilir | `update.sh:34-48` |
| Daha önce sağlıksız işaretlenmiş commit atlanır | `update.sh:39-43` |
| `install.sh --apply` çalışır | `update.sh:80`, `:87` |
| `docker compose up -d --build`: önce imajlar derlenir, sonra değişen kapsayıcılar yeniden oluşturulur. Derleme hatasında eski kapsayıcılar değişmez | `install.sh:423`; `update.sh:86` (açıklama). Sıra [Belge, Docker] |
| Yeni uygulama kapsayıcısı: önce migration, sonra sunucu | `backend/Dockerfile:19` |
| `install.sh` devam eder: Caddy yeniden okuma, mali sahip eşitleme, koşullu LiveKit yeniden başlatma, koşullu TURN beklemesi (en çok 18 × 5 sn), koşullu 10 sn bekleme, imaj temizliği | `install.sh:424-485` (`:427`, `:431`, `:433-437`, `:440-471`, `:473-474`, `:485`) |
| `install.sh` bittikten **sonra** sağlık kontrolü başlar | `update.sh:87` (`apply_once && wait_health`) |

### 9.2 Sağlık kontrolü penceresi

```bash
# deploy/oracle/update.sh:71-79
for i in $(seq 1 18); do
  curl -fsS -m 5 http://127.0.0.1:3000/health && return 0
  sleep "${TRLIVE_HEALTH_SLEEP:-5}"
done
return 1
```

- `/health` veritabanına `SELECT 1` gönderir; veritabanı yanıt vermezse 503 döner (`backend/src/app.js:109-118`). Sunucu
  ancak migration bittikten sonra dinlemeye başlar (`Dockerfile:19`, `backend/src/server.js:127`). [Kaynak]
- 18 deneme; her denemede `curl` en çok 5 sn, ardından 5 sn bekleme. İlk deneme hemen yapılır. Toplam pencere: en az
  ~90 sn (`curl` anında başarısız olursa), en çok ~180 sn (her `curl` 5 sn beklerse). Kapsayıcı içinde dinleyen yokken
  `curl`'ün anında başarısız olması beklenir. [Doğrulanmadı]
- `TRLIVE_HEALTH_SLEEP` zamanlayıcı servisinde tanımlı değil (`install.sh:501-509`, yalnız `HOME`); varsayılan 5 sn
  geçerlidir. [Kaynak]
- Kayıttaki "90 sn" ifadeleri (`update.sh:69`, `:93`) yaklaşıktır.
- **Migration'ın kullanabileceği süre** = yeni kapsayıcının açılmasından `install.sh`'nin bitmesine kadar geçen süre +
  sağlık penceresi. Sabit bir sayı değildir.

### 9.3 Sağlık kontrolü başarısız olursa

**Kod tarafı** [Kaynak]:

1. Kurulum kaydının son satırları güncelleme kaydına eklenir (`update.sh:93-95`).
2. Sürüm yeni geldiyse ve önceki çalışan commit biliniyorsa (`:97`): yeni commit "sağlıksız" işaretlenir (`:100`), kod
   önceki commit'e döndürülür (`:102`) ve kurulum yeniden yapılır (`:103`).
3. Eski sürüm de sağlık kontrolünü geçemezse kayda "KRİTİK" yazılır (`:107`); başka otomatik işlem yapılmaz.
4. Sonraki 5 dakikalık turlarda: `main`'deki commit sağlıksız işaretli olduğu için atlanır (`:39-43`). Uygulanan commit
   kaydı da değişmediği için yeniden deneme yapılmaz (`:60-67`).
5. `update.sh` veritabanı değişikliklerini **geri almaz**; yalnız kodu geri alır. 143 ve tamamlanmışsa 144 kalır.

**Kapsayıcı tarafı** [Belge, Docker/Linux; `Dockerfile:16-19` açıklamasıyla uyumlu; canlıda gözlenmedi]:

- Geri dönüş kurulumu, migration'ı süren yeni kapsayıcıyı durdurur. Migration sırasında 1 numaralı süreç kabuktur (`sh`);
  durdurma sinyalini (SIGTERM) işlemez. Docker varsayılan 10 sn bekler, sonra süreci zorla öldürür (SIGKILL).
  `compose.yml`'de `stop_grace_period` yok.

**PostgreSQL tarafı: sahipsiz oturum** [Belge; yerelde gözlendi, §19]:

- İstemci öldürülünce PostgreSQL oturumu bunu hemen fark etmez: `client_connection_check_interval` varsayılanı 0'dır, oturum
  bağlantının kapandığını ancak sıradaki okuma ya da yazmada görür. [Belge] Yerelde değer `0` çıktı. [Yerel]
- Oturum o sırada indeksi kuruyor ya da kilit bekliyorsa **devam eder**: `rooms` üzerindeki SHARE kilidini (yazmaları
  bekletir) ve migration'ın oturum kilidini (`pg_advisory_lock(727001)`, `migration_runner.js:13`, `:29`) tutmaya devam eder.
- Geri dönülen eski sürümün migration çalıştırıcısı da önce aynı kilidi ister (`migration_runner.js:29`) ve süre sınırı
  olmadan bekler. Eski sürümün sunucusu bu yüzden açılmaz; ikinci sağlık kontrolü de başarısız olur ve "KRİTİK" yazılır
  (`update.sh:107`).
- Sahipsiz oturumun işi bitince oturum kapanır, işlemi geri alınır (yarım indeks kalmaz, 144 kaydedilmez) ve kilitler
  bırakılır. Bekleyen eski sürüm kendiliğinden açılır. Yerel denemede kilit bekleyen oturum, istemcisi öldürüldükten sonra
  da kilidi tuttu; ikinci bir oturumun aynı kilit isteği 5 sn'lik sınırla iptal oldu; engelleyen işlem bitince kilit
  kendiliğinden bırakıldı. [Yerel]
- **Sonuç:** bu durumda kesinti, sahipsiz oturumun kalan süresi kadar uzar ve bu süre bilinemez.
- **Acil müdahale (yalnız sahibin onayıyla, teknik kişi; bu çalışmada yapılmadı):** T7'nin son sorgusu kilidi tutan oturumu
  gösterir. O oturum `SELECT pg_terminate_backend(<pid>);` ile sonlandırılırsa işlemi geri alınır ve kilitler bırakılır.
  [Belge] Bu canlı veritabanına müdahaledir; yalnız oturumun gerçekten sahipsiz migration oturumu olduğu doğrulandıktan
  sonra yapılır.

**Hızlı hata** (örneğin sahiplik hatası): migration çalıştırıcısı hata ile çıkar (`migration_runner.js:57`), kapsayıcı
`restart: unless-stopped` ile yeniden başlar (`compose.yml:24`) ve her seferinde 144'ü yeniden dener. Sağlık kontrolü
başarısız olur, eski sürüme dönülür. Bu durumda sahipsiz oturum oluşmaz. [Kaynak + Belge]

### 9.4 Bu davranış hangi sürümde geçerli

- Sağlık kontrolü ve otomatik geri dönüş `bf1ca78` (v2.163.1, 2026-11-29) ile eklendi; `update.sh` o tarihten beri
  değişmedi (`git log -- deploy/oracle/update.sh`). [Kaynak]
- Güncellemeyi yürüten `update.sh`, güncelleme başladığında diskte olan, yani **canlıdaki** sürümün dosyasıdır. Kurulum
  sırasında dosya yenisiyle değişse de bash'in açık dosyadan okumayı sürdürmesi beklenir. [Doğrulanmadı] Canlı v2.163.1 ve
  üstündeyse iki dosya aynı olduğundan fark etmez.
- **Canlı sürüm v2.163.1'den eskiyse sağlık kontrolü ve otomatik geri dönüş yoktur. Bu durumda DUR; plan yeniden
  yapılır.**

---

## 10. Kesinti bileşenleri (sahibe açıklanacak)

| Aşama | API (uygulama) | Süre | Kaynak |
|---|---|---|---|
| İmaj derleme | Çalışır (eski sürüm) | Bilinmiyor (dakikalar) | [Belge, Docker]; `update.sh:86` |
| Eski uygulamanın durması | Kesilir. Canlı bağlantılar "yeniden başlıyor" koduyla kapatılır, uygulamalar yeniden bağlanır | En çok ~10 sn | `server.js:130`, `:164`, `:170`, `:174`, `:177` |
| Migration 143 | Kapalı | Milisaniyeler (iki satır) | [Doğrulanmadı] |
| Migration 144 | Kapalı | **Bilinmiyor** (§8) | — |
| Sunucunun açılması | Kapalı → açık | Saniyeler | `server.js:127` |
| LiveKit (ses/görüntü sunucusu) | Ayarı değişmediyse yeniden başlatılmaz | — | `install.sh:433-437`. Açık ses bağlantılarının sürmesi beklenir; odaya katılma gibi işlemler API'ye bağlıdır. [Doğrulanmadı] |
| **Başarısızlıkta ek** | Kapalı | Geri dönüş derlemesi + 10 sn + eski sürümün açılması + (varsa) sahipsiz oturumun kalan süresi | §9.3 |

- API kapalıyken Caddy'nin hata (502) döndürmesi beklenir. [Doğrulanmadı]
- Saat: açık oda sayısının en düşük olduğu saat; **04:00–05:30 dışında** (yedek 04:30, `install.sh:560`; TURN sertifika
  denetimi 04:00–04:59, `update.sh:118-122`).
- Sahip, başarısızlık yolundaki **üst sınırı bilinmeyen** kesinti olasılığını kabul etmeden devam edilmez.

---

## 11. Devam / dur karar listesi

**Kural:** aşağıdakilerden biri "doğrulandı" değilse **DEVAM ETMEYİN.** Bu belge hiçbir koşulu canlıda doğrulamadı.

| # | Koşul | Nasıl doğrulanır | Terminal | Bugünkü durum |
|---|---|---|---|---|
| 1 | Son başarılı yedek mevcut | Sunucu paneli → "Yedek şifreleme" → **Son yedek: TAMAM (şifreli) …**, güncelleme günü tarihli (`panel/server.mjs:332`; durum metni `backup.sh:81`, `:83`). Yoksa "Şimdi yedek al" (`server.mjs:333`) ve TAMAM beklenir. **Ek şart:** yedek uygulamanın gerçek veritabanının yedeği olmalı (koşul 2; `backup.sh:34` yalnız yerel kapsayıcıyı yedekler). Yedeğin geri yüklenebildiği yalnız geri yükleme provasıyla bilinir (`server.mjs:370-398`) | Hayır (+ koşul 2) | Doğrulanmadı |
| 2 | Gerçek veritabanı hedefi biliniyor | §5.3: uygulama **ve** migration bağlantısının küme kimliği = yerel kapsayıcı; `yedek_kopya_mi = false`; `istemci_adresi` = uygulama kapsayıcısı | Evet | Doğrulanmadı |
| 3 | Migration 143'ün mevcut bayraklarla etkileşimi anlaşıldı | §3.2: Özellik Bayrakları ekranında iki anahtarın varlığı ve değerleri kaydedildi; varsa korunacağı, yoksa kapalı ekleneceği kabul edildi | Hayır | Doğrulanmadı |
| 4 | `rooms` tablosunun sahipliği doğru | T5 üçüncü sorgu: rol ayrımı varsa (`MIGRATION_SET_ROLE='trlive_owner'`, T2-a) `trlive_owner` satırlarında `sahiplik_yetkisi = true` (`rooms`, `feature_flags`, `schema_migrations`). Rol ayrımı yoksa migration `trlive` ile çalışır; `trlive` satırı `true` olmalı | Evet | Doğrulanmadı |
| 5 | Aynı adlı indeksin tanımı ve geçerliliği kontrol edildi | T6 + T4 ile §4.4: durum A, B ya da F | Evet | Doğrulanmadı |
| 6 | Başka bir uygulama sunucusunun `rooms`'a yazmadığı doğrulandı | (a) Sahip: ikinci bir uygulama sunucusu kuruldu mu? Depoda iki sunuculu mimari yalnız rapor durumunda (`docs/IKI_SUNUCU_NIHAI_MIMARI.md:3`). (b) T7 ilk sorgu, **yetkili hesapla** (§6): bağlantıların hepsi uygulama ve panel kapsayıcılarının IP'lerinden ya da kapsayıcı içi yerel bağlantıdan gelmeli. Yetki yoksa bu madde **doğrulanamadı**. Anlık görüntü yalnız o anı gösterir; (a) ile birlikte değerlendirilir | Evet | Doğrulanmadı |
| 7 | Güncelleme zaman aşımı ve otomatik geri dönüş davranışı kaynak koddan doğrulandı | Kaynak koddan çıkarıldı (§9). **Ancak** yalnız canlı sürüm ≥ 2.163.1 ise geçerli: Yönetim paneli → Genel Bakış → "Sunucu sürümü" (`dashboard.tsx:109`; değer `admin_security.routes.js:217`) | Hayır | Kaynakta: tamam. Canlı sürüm: doğrulanmadı |
| 8 | Kabul edilebilir kesinti sahibe açıklandı | §10 sahibe okundu; başarı ve başarısızlık yollarındaki kesinti ve üst sınırı bilinmeyen durum kabul edildi | Hayır | Yapılmadı |

**Ek durma koşulları** (yüklemeden hemen önce):

- Yüklenecek commit'in CI'ı yeşil değil.
- T7: `rooms` üzerinde uygulama dışından tutulan bir yazma kilidi (`RowExclusiveLock`) var, ya da 60 sn'den eski bir açık
  işlem var (ikincisi yetki gerektirir; yetki yoksa doğrulanamadı).
- T7 son sorgu: migration kilidi (`727001`) tutuluyor.
- Saat 04:00–05:30 arası.

**Terminal kullanabilen teknik bir kişi yoksa** 2, 4, 5 ve 6. koşullar doğrulanamaz; bu durumda sonuç **DEVAM ETMEYİN**
olur.

---

## 12. Canlı kontroller: talimatlar

### 12.1 Panelden (terminal gerektirmez)

| No | Nereden | Ne kaydedilir |
|---|---|---|
| P1 | Yönetim paneli → Ana Sayfa → Genel Bakış → Sunucu sürümü | Sürüm (koşul 7: ≥ 2.163.1; 143 için: ≥ 2.171.0 mı) |
| P2 | Genel Bakış → Açık oda (bir kez; §7.1) | Açık oda, sesli/görüntülü |
| P3 | Genel Bakış → İşlemci, Bellek, Veritabanı (gecikme, boyut) | Değerler |
| P4 | Ana Sayfa → Ölçümler | `GET /api/rooms` p50/p95/p99; yavaş sorgular (≥ 500 ms, `backend/src/infrastructure/observability/metrics.js:65`); sorgu sayısı ve ortalama; havuz "bekliyor"; 5xx oranı. **Bellekte tutulur, yeniden başlatmada sıfırlanır:** güncellemeden hemen önce ekran görüntüsü alın |
| P5 | Özellik Bayrakları | §3.2 |
| P6 | Sunucu paneli → Yedek şifreleme → Son yedek | Koşul 1 |
| P7 | Sunucu paneli → güncelleme kaydı (`server.mjs:436`) | Son satırlar |
| — | **Kullanmayın:** Sunucu paneli → "Ses/görüntü yük testi" (`server.mjs:462`) | Canlıya yük bindirir |

### 12.2 Terminalden (teknik kişi; SSH)

Hazırlık: kontrol dosyaları için bir klasör. Bu dosyalar yalnız okur.

```bash
mkdir -p /root/trlive_kontrol && cd /root/trlive_kontrol
C="docker compose -p trlive -f /opt/trlive/src/deploy/oracle/compose.yml --env-file /opt/trlive/env/compose.env"
RO='-c default_transaction_read_only=on -c statement_timeout=5s -c lock_timeout=1s -c jit=off -c idle_in_transaction_session_timeout=30s'
```

#### T0 — Salt okunur bağlantı

```bash
# Bir SQL dosyasını çalıştırmak için (DOSYA yerine t1.sql vb.):
$C exec -T -e PGOPTIONS="$RO" postgres psql -U trlive_ro -d trlive -X -v ON_ERROR_STOP=1 -f - < DOSYA
# trlive_ro yoksa (rol ayrımı uygulanmamış): -U trlive. Bu hesap süper kullanıcıdır (§6.2); kullanım kararı sahibindir.
```

- `default_transaction_read_only=on`: yazma komutu kazayla çalışmaz. `statement_timeout=5s`, `lock_timeout=1s`: kontrol
  sorgusu takılmaz ve kimseyi bekletmez. `jit=off`: kontrol sorguları JIT derlemesi yapmaz.
- Oturumda `BEGIN` açık bırakılmaz.

#### T1 — Yetki ön kontrolü (her oturumun ilk adımı)

```sql
SELECT current_user AS hesap,
       (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS super_kullanici,
       pg_has_role(current_user, 'pg_read_all_stats', 'USAGE')    AS tum_istatistikler,
       pg_has_role(current_user, 'pg_read_all_settings', 'USAGE') AS tum_ayarlar,
       (SELECT count(*) FROM pg_stat_activity WHERE query = '<insufficient privilege>') AS gizli_oturum;
```

`super_kullanici` ve `tum_istatistikler` ikisi de `false` ise: T7'nin `pg_stat_activity` sorguları ve koşul 6 →
**doğrulanamadı** (§6.1).

#### T2 — Veritabanı hedefi (§5.3)

**T2-a. Dosyalar, parola gizli:**

```bash
grep -HE '^(DATABASE_URL|MIGRATION_DATABASE_URL|FINANCE_DATABASE_URL|DATABASE_SSL|DATABASE_POOL_MAX|DB_JIT|MIGRATION_SET_ROLE)=' \
  /opt/trlive/env/stack.env /opt/trlive/env/extra.env | sed -E 's#(://[^:/@]*):.*@#\1:***@#'
```

Örnek çıktı biçimi: `/opt/trlive/env/stack.env:DATABASE_URL='postgresql://trlive_app:***@postgres:5432/trlive'`.
`extra.env` satırı varsa `stack.env`'dekini ezer.

**T2-b. Çalışan kapsayıcının ayarları, parola yazdırılmadan.** Önce dosyayı oluşturun:

```bash
cat > url_maske.mjs <<'EOF'
// Çalışan kapsayıcının bağlantı ayarları; parola ve sırlar YAZDIRILMAZ.
for (const k of ['DATABASE_URL', 'MIGRATION_DATABASE_URL', 'FINANCE_DATABASE_URL']) {
  const v = process.env[k];
  if (!v) { console.log(`${k}: tanımsız`); continue; }
  try {
    const u = new URL(v);
    console.log(`${k}: host=${u.hostname} port=${u.port || '5432'} veritabani=${u.pathname.slice(1)} kullanici=${decodeURIComponent(u.username)} parola=${u.password ? '(var, gösterilmiyor)' : '(yok)'} parametreler=${[...u.searchParams.keys()].join(',') || '(yok)'}`);
  } catch { console.log(`${k}: çözümlenemedi (değer gösterilmiyor)`); }
}
for (const k of ['DATABASE_SSL', 'DATABASE_POOL_MAX', 'DB_JIT', 'MIGRATION_SET_ROLE', 'DB_STATEMENT_TIMEOUT_MS']) console.log(`${k}=${process.env[k] ?? '(tanımsız)'}`);
EOF
$C exec -T backend node --input-type=module < url_maske.mjs
```

**T2-c. Küme kimliği (belirleyici):**

```bash
cat > kimlik.mjs <<'EOF'
// Hedef kimliği (parola/adres YAZDIRMAZ). HEDEF=migration ise migration bağlantısı denetlenir.
if (process.env.HEDEF === 'migration' && process.env.MIGRATION_DATABASE_URL) process.env.DATABASE_URL = process.env.MIGRATION_DATABASE_URL;
const { db, closeDb } = await import(process.cwd() + '/src/infrastructure/database/database.js');
const r = (await db().query(`SELECT (SELECT system_identifier::text FROM pg_control_system()) AS kume_kimligi,
  pg_is_in_recovery() AS yedek_kopya_mi, inet_server_addr()::text AS sunucu_adresi, inet_server_port() AS sunucu_portu,
  inet_client_addr()::text AS istemci_adresi, current_database() AS veritabani, current_user AS kullanici,
  current_setting('jit') AS jit, pg_postmaster_start_time()::text AS baslama, split_part(version(), ' on ', 1) AS surum`)).rows[0];
console.log(JSON.stringify(r));
await closeDb();
EOF
$C exec -T backend node --input-type=module < kimlik.mjs                     # uygulama bağlantısı
$C exec -T -e HEDEF=migration backend node --input-type=module < kimlik.mjs  # migration bağlantısı
$C exec -T postgres psql -U trlive_ro -d trlive -XAt -c "SELECT system_identifier FROM pg_control_system()"   # yerel küme
docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' $($C ps -q backend)              # uygulama IP
```

- Betik uygulamanın kendi modülüyle tek bir bağlantı açar, bir `SELECT` çalıştırır ve kapatır; yazma yapmaz.
- Değerlendirme: §5.3 tablosu.

#### T3 — Sürüm, JIT, ayarlar

```sql
SELECT split_part(version(), ' on ', 1) AS surum, pg_is_in_recovery() AS yedek_kopya_mi;
SELECT name, setting, unit, source FROM pg_settings
 WHERE name IN ('jit','jit_above_cost','jit_inline_above_cost','jit_optimize_above_cost','jit_provider',
                'max_connections','shared_buffers','work_mem','maintenance_work_mem','statement_timeout',
                'lock_timeout','idle_in_transaction_session_timeout','client_connection_check_interval',
                'shared_preload_libraries','autovacuum','track_io_timing')
 ORDER BY name;
BEGIN READ ONLY; SET LOCAL jit = on; SELECT pg_jit_available() AS jit_derlemede_var; ROLLBACK;
SELECT r.rolname, d.datname, s.setconfig FROM pg_db_role_setting s
  LEFT JOIN pg_roles r ON r.oid = s.setrole LEFT JOIN pg_database d ON d.oid = s.setdatabase;
SELECT extname, extversion FROM pg_extension WHERE extname = 'pg_stat_statements';
```

- Beklenen: PostgreSQL 18.x; `jit_derlemede_var = true`; `jit_above_cost = 100000`; `client_connection_check_interval = 0`;
  `pg_stat_statements` yok (`compose.yml:11` önyükleme kütüphanesi tanımlamıyor). CI'daki `postgres:18` görüntüsü (18.7) böyleydi.
  [Doğrulanmadı, canlı]
- Bu oturumda `jit` değeri `off` görünür; çünkü T0 öyle açtı. Uygulamanın JIT ayarı yalnız T2-c'den okunur. `SHOW jit`
  uygulama bağlantılarını göstermez.
- `shared_preload_libraries` satırı `tum_ayarlar = false` ise görünmez (§6.1).
- `pg_db_role_setting` satırında `jit` ayarı olan bir rol ya da veritabanı varsa not edin.

#### T4 — Bayraklar ve migration kayıtları

```sql
SELECT key, enabled, rollout_percent, cardinality(allow_user_ids) AS izinli_sayisi,
       cardinality(deny_user_ids) AS engelli_sayisi, min_app_version, platforms, updated_at
  FROM feature_flags
 WHERE key IN ('trlive_smart_music_preservation', 'trlive_spatial_audio') ORDER BY key;
SELECT version, applied_at FROM schema_migrations WHERE version IN ('142','143','144') ORDER BY version;
```

Bu sorgu yalnız iki bayrak satırını ve üç migration kaydını okur; kullanıcı ve finans tablolarına bakmaz.

#### T5 — `rooms`: boyut, tahmin, sahiplik (tablo taranmaz)

```sql
SELECT c.relpages AS sayfa, c.reltuples::bigint AS tahmini_satir,
       pg_size_pretty(pg_relation_size(c.oid))       AS ana_tablo,
       pg_size_pretty(pg_total_relation_size(c.oid)) AS toplam,
       s.n_live_tup, s.n_dead_tup, s.last_autovacuum, s.last_autoanalyze
  FROM pg_class c LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
 WHERE c.oid = 'public.rooms'::regclass;
SELECT most_common_vals::text AS degerler, most_common_freqs::text AS oranlar
  FROM pg_stats WHERE schemaname = 'public' AND tablename = 'rooms' AND attname = 'is_active';
SELECT c.relname AS tablo, pg_get_userbyid(c.relowner) AS sahip,
       r.rolname AS migration_rolu, pg_has_role(r.oid, c.relowner, 'USAGE') AS sahiplik_yetkisi
  FROM pg_class c CROSS JOIN pg_roles r
 WHERE c.oid IN ('public.rooms'::regclass, 'public.feature_flags'::regclass, 'public.schema_migrations'::regclass)
   AND r.rolname IN ('trlive_owner', 'trlive')
 ORDER BY 1, 3;
```

- İkinci sorgu: `is_active` değerleri ve oranları (ör. `{f,t}` / `{0.98,0.02}`); `tahmini_satir × t oranı` açık oda tahminidir.
- Üçüncü sorgu: koşul 4.

#### T6 — İndeks (§4.3)

```sql
SELECT c.relname AS ad, c.relkind AS tur, n.nspname AS sema, t.relname AS tablo,
       i.indisvalid AS gecerli, i.indisready AS hazir, i.indislive AS canli, i.indisunique AS benzersiz,
       pg_get_indexdef(c.oid) = 'CREATE INDEX idx_rooms_active_created ON public.rooms USING btree (created_at DESC) WHERE is_active'
         AS tanim_ayni,
       pg_get_indexdef(c.oid) AS tanim,
       pg_size_pretty(pg_relation_size(c.oid)) AS boyut
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  LEFT JOIN pg_index i ON i.indexrelid = c.oid
  LEFT JOIN pg_class t ON t.oid = i.indrelid
 WHERE c.relname = 'idx_rooms_active_created';
SELECT indexrelname AS indeks, idx_scan FROM pg_stat_user_indexes WHERE indexrelname = 'idx_rooms_active_created';
```

Satır dönmezse durum A. Dönerse §4.4. Sorgu adı **bütün şemalarda** arar (durum F'yi görmek için).

#### T7 — Bağlantılar, açık işlemler, kilitler

```sql
-- (yetki gerekir) bağlantılar: kim, nereden
SELECT usename, application_name, client_addr, backend_type, state, count(*) AS adet
  FROM pg_stat_activity WHERE datname = current_database()
 GROUP BY 1, 2, 3, 4, 5 ORDER BY adet DESC;
-- (yetki gerekir) açık işlemler
SELECT pid, usename, client_addr, state, now() - xact_start AS islem_yasi, wait_event_type, left(query, 60) AS sorgu
  FROM pg_stat_activity
 WHERE datname = current_database() AND xact_start IS NOT NULL AND pid <> pg_backend_pid()
 ORDER BY xact_start LIMIT 10;
-- (yetki gerekmez) rooms üzerindeki kilitler
SELECT l.pid, l.mode, l.granted FROM pg_locks l
 WHERE l.relation = 'public.rooms'::regclass AND l.pid <> pg_backend_pid() ORDER BY l.pid;
-- (yetki gerekmez) migration kilidi tutuluyor mu
SELECT l.pid, l.granted FROM pg_locks l WHERE l.locktype = 'advisory' AND l.objid = 727001;
```

- İlk iki sorgu T1'de yetki yoksa **doğrulanamadı**; "0 satır" temiz demek değildir.
- Beklenen bağlantılar: uygulama kapsayıcısının IP'si (`trlive_app` / `trlive_finance` ya da rol ayrımı yoksa `trlive`),
  panel kapsayıcısının IP'si (`trlive`) ve kapsayıcı içi yerel bağlantılar (`client_addr` boş). Başka bir adres varsa
  ikinci bir sunucu ya da havuzlayıcı vardır → koşul 6 sağlanmaz.
- Panel IP'si: `docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' $($C ps -q panel)`.

#### T8 — İsteğe bağlı kesin sayım (§7.3'ün koşullarıyla, bir kez)

```bash
$C exec -T -e PGOPTIONS='-c default_transaction_read_only=on -c statement_timeout=30s -c lock_timeout=1s -c jit=off' \
  postgres psql -U trlive_ro -d trlive -X -c "EXPLAIN (ANALYZE, BUFFERS) SELECT count(*) FROM rooms WHERE is_active;"
```

#### T9 — İstatistik anlık görüntüsü (sıfırlamadan; 15 dk arayla iki kez, güncellemeden önce ve sonra)

```sql
SELECT now(), seq_scan, seq_tup_read, idx_scan, n_live_tup, n_dead_tup, n_tup_ins, n_tup_upd, n_tup_del,
       last_autovacuum, last_autoanalyze
  FROM pg_stat_user_tables WHERE relname = 'rooms';
SELECT now(), indexrelname, idx_scan, idx_tup_read FROM pg_stat_user_indexes WHERE relname = 'rooms' ORDER BY 2;
SELECT now(), numbackends, xact_commit, xact_rollback, blks_read, blks_hit, tup_returned, tup_fetched,
       temp_files, temp_bytes, deadlocks
  FROM pg_stat_database WHERE datname = current_database();
EXPLAIN SELECT id FROM rooms WHERE is_active ORDER BY created_at DESC LIMIT 50;   -- sorguyu çalıştırmaz
```

- İstatistikler birikimlidir; iki görüntünün farkı alınır. `pg_stat_reset*` kullanılmaz.
- Tablo küçükse planlayıcı indeks varken de `Seq Scan` seçebilir; bu hata değildir. Yerel test veritabanında indeks varken
  plan `Seq Scan` idi. [Yerel]

Sunucu kaynakları (salt okunur): `docker stats --no-stream`, `free -m`, `df -h /`.

---

## 13. Güncelleme öncesi ve sonrası metrikler

| # | Metrik | Kaynak | Önce | Sonra (15–30 dk, benzer trafik) | Beklenen | Alarm |
|---|---|---|---|---|---|---|
| 1 | `GET /api/rooms` p50 / p95 / p99 | P4 | ✍ | ✍ | Düşmeli | p95 yükselirse |
| 2 | Yavaş sorgular: oda listesi, `UPDATE users u SET …` (`backend/src/modules/users/privacy.service.js:18`) | P4 | ✍ | ✍ | Listeden düşmeli | Yeni yavaş sorgu |
| 3 | Sorgu sayısı / ortalama süre | P4 | ✍ | ✍ | Ortalama düşmeli | Yükselirse |
| 4 | Havuzda bekleyen | P4 | ✍ | ✍ | 0 | Sürekli > 0 |
| 5 | 5xx oranı (15 dk) | P4 | ✍ | ✍ | Değişmemeli | Artarsa |
| 6 | Veritabanı gecikmesi | P3 | ✍ | ✍ | Aynı ya da düşük | Belirgin artış |
| 7 | İşlemci, süreç belleği, boş bellek | P3 | ✍ | ✍ | Aynı ya da düşük | Belirgin artış |
| 8 | Açık oda, çevrimiçi kullanıcı | P2 | ✍ | ✍ | Bağlam | — |
| 9 | `rooms` `seq_scan` farkı (15 dk) | T9 | ✍ | ✍ | Belirgin düşmeli | Düşmezse |
| 10 | `idx_rooms_active_created` `idx_scan` farkı | T9 | — | ✍ | > 0 | 0 kalırsa (küçük tabloda olağan olabilir) |
| 11 | `blks_read`, `blks_hit` farkı | T9 | ✍ | ✍ | `blks_read` düşmeli | — |
| 12 | `n_dead_tup`, `last_autovacuum` | T9 | ✍ | ✍ | Değişmemeli | Hızla artarsa |
| 13 | Güncelleme kaydı | P7 | — | ✍ | "tamam · sürüm …" | "HATA", "Otomatik geri dönüş", "KRİTİK" |
| 14 | İki bayrağın değerleri | P5 / T4 | ✍ | ✍ | Önceden varsa **aynı**; yoksa kapalı, %0 | Değer değiştiyse |
| 15 | 144 indeksi | T6 | Yok (A) | ✍ | `gecerli`, `hazir`, `tanim_ayni` = `true` | Biri `false` |
| 16 | Uygulama bağlantısında `jit` | T2-c | ✍ (eski kodda `on` beklenir) | ✍ | `off` | `on` kalırsa (§5.4) |
| 17 | Küme kimliği | T2-c | ✍ | ✍ | Aynı | Farklıysa |

Kazanç yüzdesi yalnız bu tablodaki canlı değerlerden hesaplanır; yerel ölçümlerin yüzdeleri canlı için iddia edilmez.

---

## 14. Güncelleme adımları (karar listesi tamamlandıktan sonra)

| Zaman | Adım | Kim |
|---|---|---|
| G-1 gün | P1–P7; teknik kişi T1–T6, T9 (iki kez). Bölüm 11 tablosu doldurulur | Sahip / teknik kişi |
| G-1 gün | Saat seçimi (§10) ve kesinti açıklaması (koşul 8) | Sahip |
| G, yüklemeden 10 dk önce | P4 ekran görüntüleri; T7; P6 son yedek | Sahip / teknik kişi |
| **Karar** | Bölüm 11'in hepsi "doğrulandı" mı? Değilse **yüklemeyin** | Sahip |
| G | ZIP'i olağan yoldan `main`'e yükleyin. **Bu adım güncellemeyi başlatır.** Aynı sırada panelden ayrıca "Kaydet ve uygula" / "Şimdi güncelle" kullanmayın | Sahip |
| G + 0–5 dk | Sunucu yeni commit'i görür ve derlemeye başlar | Otomatik |
| G + derleme sonu | Eski uygulama durur → 143, 144 → yeni uygulama → sağlık kontrolü | Otomatik |
| G + ~10 dk | P7: "tamam · sürüm …" ya da "HATA" / "Otomatik geri dönüş" / "KRİTİK" | Sahip |
| G + 15–30 dk | §16 doğrulamaları; bölüm 13 "Sonra" | Sahip / teknik kişi |
| G + 24 saat | Ölçümler, alarmlar, 5xx | Sahip |

v2.173.0 ve v2.174.0 ayrı günlerde yüklenmelidir; bir sorun çıkarsa kaynağı ayrılabilir. v2.174.0 bu planın kapsamında
değildir.

---

## 15. Geri alma

### 15.1 Otomatik
§9.3. Yalnız canlı sürüm ≥ 2.163.1 ise vardır. Veritabanı değişikliklerini geri almaz.

### 15.2 Önceki sürüme dönmek (terminalsiz)
Önceki sürümün ZIP'ini olağan yoldan yeniden yükleyin. Bu da otomatik güncelleme başlatır. İndeks ve bayrak satırları kalır;
eski kod onlarla sorunsuz çalışır. [Doğrulanmadı]

### 15.3 Yalnız JIT ayarını eski davranışa döndürmek (terminal)
`/opt/trlive/env/extra.env` dosyasına `DB_JIT='on'` satırı eklenir (`database.js:29`), ardından Sunucu paneli → ayarlar →
Kaydet. Panelin ayar ekranında bu alan yok; satırı eklemek terminal gerektirir. Uygulama yeniden başlar.

### 15.4 Yalnız indeksi kaldırmak (terminal; ayrı onay; yalnız zararı ölçülürse)
`tools/sql/geri_al_144_rooms_active_index.sql` iki satırdır: `DROP INDEX CONCURRENTLY IF EXISTS …` (`:3`) ve 144
kaydının silinmesi (`:4`). Kayıt silinirse, kod 144'ü içerdiği sürece **sonraki açılışta indeks yeniden kurulur** (ve kurulum
kilidi yeniden alınır).

- Kod yerinde kalacaksa yalnız ilk satır çalıştırılır.
- Kod 144 öncesine dönecekse betik bütünüyle çalıştırılabilir.
- `psql -1` / `--single-transaction` kullanılmaz; şema sahibi rolle çalıştırılır.

### 15.5 Yanlış ya da geçersiz indeks
§4.5.

### 15.6 Migration 143
- Bayraklar kapalı eklenir ve davranış değiştirmez; geri almaya gerek yoktur.
- `tools/sql/geri_al_143_audio_engine_flags.sql` iki anahtarın satırlarını **ve denetim kayıtlarını** siler (`:4-6`).
  Anahtarlar 143'ten **önce** vardıysa (§3.2) bu betik sahibin ayarlarını ve geçmişini siler: **çalıştırılmamalı.**

### 15.7 Sahipsiz migration oturumu
§9.3 "Acil müdahale". Yalnız sahibin onayıyla.

### 15.8 Yedekten geri yükleme: yapılmaz
Bu güncelleme veri değiştirmiyor. Yedekten dönmek, yedekten sonra yazılan bütün verileri (kayıtlar, hediyeler, ödemeler)
kaybettirir.

---

## 16. Güncelleme sonrası doğrulama (sırayla)

1. P7: "tamam · sürüm <sha>"; Sunucu paneli "Uygulama sunucusu: ✅ çalışıyor" (`server.mjs:433`).
2. P1: Sunucu sürümü yeni sürüm. P4: havuzda bekleyen yok.
3. Kendi hesaplarınızla: oda listesi açılıyor; odaya girip çıkılıyor; mikrofon açılıp kapanıyor; kendi odanızı açıp
   kapatabiliyorsunuz. Mali işlem gerekmez.
4. P5: iki bayrak §13 satır 14'e uygun.
5. Teknik kişi:
   - T4: 143 ve 144 kayıtlı.
   - T6: `gecerli`, `hazir`, `canli`, `tanim_ayni` = `true`; `benzersiz = false`.
   - T2-c: uygulama bağlantısında `jit = off`, küme kimliği değişmemiş.
   - T7: `rooms` üzerinde bekleyen (`granted = false`) kilit yok; `727001` kilidi tutulmuyor.
6. 15–30 dk sonra: T9 farkları ve bölüm 13 "Sonra" sütunu.
7. 24 saat sonra: Ölçümler ve alarmlar.

| Belirti | İşlem |
|---|---|
| Kayıtta "Otomatik geri dönüş" | Kendiliğinden geri dönüldü. Nedeni bulunmadan aynı sürüm yeniden yüklenmez |
| Kayıtta "KRİTİK" | Teknik kişi T7 son iki sorgu; §9.3 |
| 5xx ya da `GET /api/rooms` p95 belirgin yükseldi (30 dk) | 15.2 |
| Yalnız JIT ile ilgili sorun | 15.3 |
| Oda açma/kapatmada ölçülebilir yavaşlama | 15.4 |
| T6'da `tanim_ayni = false` ya da `gecerli = false` | §4.4–4.5 |

---

## 17. Yapılmayacaklar

- İstatistik sıfırlama (`pg_stat_reset()`, `pg_stat_reset_shared()`, `pg_stat_statements_reset()`).
- Elle `ANALYZE`, `VACUUM`, `REINDEX`.
- PostgreSQL ayarı değişikliği (`ALTER SYSTEM`, `postgresql.conf`, `ALTER ROLE … SET`); PostgreSQL'i yeniden başlatma;
  `pg_stat_statements` kurma.
- Kullanıcı ve finans tablolarına sorgu. Bu plandaki sorgular sistem görünümlerine, `rooms` yapısına, iki bayrak satırına
  ve `schema_migrations`'a bakar.
- Canlıda yük testi; "Ses/görüntü yük testi" bölümü dahil.
- `EXPLAIN ANALYZE` (tek istisna §7.3 / T8).
- Oturum sonlandırma (`pg_terminate_backend`, `pg_cancel_backend`) — yalnız §9.3 acil durumunda ve onayla.
- Süper kullanıcı oluşturma ya da bir hesaba süper kullanıcı yetkisi verme.
- `cat`/`env`/`printenv`/biçimsiz `docker inspect` ile ayar ya da ortam yazdırma.
- Bu planın kapsamında indeks silme ya da oluşturma.

---

## 18. Doğrulanamayan noktalar

Bu belgede kaynak koddan ya da yerelde gösterilemeyen, canlıda doğrulanması gereken her şey:

1. **Canlıdaki her değer:** sürüm, veritabanı hedefi, PostgreSQL alt sürümü, JIT, tablo boyutu, açık oda sayısı, bayrak
   değerleri, aynı adlı indeks, sahiplik, bağlantı listesi, yedek durumu, trafik.
2. **İkinci bir uygulama sunucusunun varlığı.** Depoda iki sunuculu mimari yalnız rapor; canlıda kurulup kurulmadığı
   bilinmiyor.
3. **İndeks kurulum süresi.** Disk, işlemci ve önbellek ölçülmedi.
4. **Docker davranışları** (belgelere göre): derlemenin eski kapsayıcı çalışırken yapılması, `env_file` öncelik sırası,
   1 numaralı süreç olarak `sh`'nin SIGTERM'i işlememesi ve 10 sn sonra SIGKILL. Canlıda gözlenmedi.
5. **PostgreSQL 18 davranışları:** yetkisiz `pg_stat_activity` görünümü, `WITH INHERIT TRUE` etkisi, sahipsiz oturumun
   kilit tutması, `pg_get_indexdef` birebir çıktısı, `pg_control_system()`'in yetkisiz okunabilmesi yalnız PostgreSQL 16.15'te
   denendi.
6. **`IF NOT EXISTS`'te kilit ve sahiplik denetiminin ad denetiminden önce yapılması:** PostgreSQL kaynak koduna dayanır;
   yerelde denenmedi.
7. **Sağlık kontrolünde `curl`'ün anında başarısız olması** ve Caddy'nin 502 döndürmesi.
8. **bash'in kurulum sırasında eski `update.sh`'yi okumayı sürdürmesi.**
9. **Kapsayıcı içinde `trlive_ro`'nun parolasız bağlanabilmesi.**
10. **LiveKit açık ses bağlantılarının API kesintisinde sürmesi.**

---

## 19. Bu revizyonda yerelde yapılan denemeler (canlı değil)

Ortam: yerel PostgreSQL 16.15, `trlive_test` (migration 144'e kadar uygulanmış), `localhost:5432`. Hiçbir indeks
oluşturulmadı ya da silinmedi. Deneme rolleri ve geçici `plan_deneme` veritabanı iş bitince silindi.

| # | Deneme | Sonuç |
|---|---|---|
| 1 | Yetkisiz rolle `pg_stat_activity` (arka planda `pg_sleep` çalışırken) | Diğer oturumun `state`, `client_addr`, `backend_type`, `wait_event_type` boş; `query = <insufficient privilege>`. `backend_type`, `state` ve `xact_start` süzgeçli sorgular 0 satır döndü |
| 2 | `NOINHERIT` rol + `GRANT pg_read_all_stats` | Sade `GRANT`: `kullanabilir = f`, 6 gizli oturum. `WITH INHERIT TRUE`: `t`, 0 gizli oturum, aktif oturum görünür |
| 3 | Sahipsiz oturum: A oturumu tabloya yazıp işlemi açık tuttu; B oturumu `pg_advisory_lock(727001)` alıp `LOCK TABLE … IN SHARE MODE` ile beklerken istemcisi SIGKILL ile öldürüldü | B'nin sunucu oturumu `active / Lock` olarak sürdü; `727001` kilidi `granted` kaldı. C oturumunun aynı kilit isteği 5 sn sınırla iptal oldu. A bitince B kapandı ve kilit bırakıldı |
| 4 | T6 (migration 144 uygulanmış veritabanında) | `tur = i`, `public.rooms`, `gecerli/hazir/canli = t`, `benzersiz = f`, `tanim_ayni = t`; tanım beklenen metinle birebir aynı |
| 5 | T1, T3, T4, T5, T7, T9 (süper kullanıcı ve yetkisiz rolle) | Hepsi hatasız. `client_connection_check_interval = 0`. T5 sahiplik sorgusu yerelde `trlive_owner`/`trlive` rolleri olmadığı için 0 satır; aynı sorgu `postgres` rolüyle denendi: `sahiplik_yetkisi = t` |
| 6 | T8 | Sözdizimi ve çıktı biçimi doğrulandı (`Seq Scan … actual rows`, `Buffers`, `Execution Time`) |
| 7 | `kimlik.mjs` (uygulama ve `HEDEF=migration`), `url_maske.mjs` (stdin ile) | Küme kimliği `psql`'deki değerle aynı; `jit = off` (yeni kod); parola yazdırılmadı |
| 8 | T2-a gizleme ifadesi | `trlive_app:***@`; parolada `@` olsa bile (`ab@c`) parola gizlendi |
| 9 | Yetkisiz rolle `pg_control_system()`, `data_directory`, `pg_locks` | Küme kimliği okunabildi; `data_directory` reddedildi; `pg_locks` başka oturumun kilidini gösterdi |
