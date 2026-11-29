# TR Live 2.163.1 — Owner 7 Günlük Saklama Politikası + Son 4 Güvenlik Düzeltmesi: GEÇTİ / KALDI Raporu

Tarih: 2026-11-29 · Sürüm: 2.163.1. Canlı sunucuya bağlanılmadı, canlı veriye dokunulmadı, canlıya dağıtım yapılmadı,
migration çalıştırılmadı, rol değiştirilmedi, yedek silinmedi/alınmadı, gerçek özel anahtar üretilmedi, bakiye işlenmedi,
canlı veritabanında silme yapılmadı. Tüm testler bu ortamda, gerçek PostgreSQL, gerçek openssl ve belirtilen yerlerde gerçek
Node 24.22.3 ile çalıştırıldı.

Kod commit'i: `bf1ca78` (tam: bf1ca7801e92c738c9d32a18e616ccba69bfd70b) · Rapor commit'i: `COMMIT_RAPOR` (dal `ccr-80e047e0-r0c4op`).

| Konu | Sonuç |
|---|---|
| **0. Owner özel Coin 7 günlük saklama + onaylı silme** | **GEÇTİ** |
| **0b. Haftalık 10.000.000 Coin ödül sınırının kaldırılması** | **GEÇTİ** |
| 1. Geri dönüş güvenliği (2.160.0'a dönüşte Coin yetkisi) | **GEÇTİ** |
| 2. Otomatik güncelleme sağlık kontrolü ve geri dönüş | **GEÇTİ** |
| 3. Node 24.22.3 ve TRLB2 | **GEÇTİ** |
| 4. Yedek kurtarma (ayrı ortam) | **GEÇTİ** (prosedür + betik + izole testle doğrulandı) |

---

## Konu 0 — Owner özel Coin işlemleri: 7 günlük saklama + onaylı silme: **GEÇTİ**

İşletme sahibinin 8 kuralı birebir uygulandı. Silme talebiniz başka bir politikaya dönüştürülMEDİ: kayıtlar gerçekten
veritabanından silinir. Kurallara teknik bir engel çıkmadı; yalnızca silmenin mutabakatla ilişkisi bir düzeltme gerektirdi
(aşağıda açık). Silme işlemi **sunucu panelinden (yalnızca size açık, PANEL_PASSWORD)** yapılır; uygulama (ve ele geçirilse
bile) bu satırları silemez (`db_roles.sql`: defter tabloları uygulama için silinemez) — silme yetkisi yalnızca sunucu
katmanındadır.

**8 kuralın karşılığı:**

| Kural | Uygulama |
|---|---|
| 1. Hiçbir ekranda görünmez | Owner'ın kullanıcıya yüklemeleri gizli `owner_adjust` türüyle yazılır: kullanıcı geçmişi, yönetim/destek ekranları, bayi/ajans hareketleri, raporlar ve dışa aktarımlar — hiçbirinde görünmez (zaten gizli kanallarla aynı) |
| 2. İlk 7 gün yalnızca owner görebilir | Sunucu paneli → "Sahip özel Coin işlemleri" bölümü (PANEL_PASSWORD, owner'a özel) |
| 3. 7 gün dolmadan silinemez | Silme SQL'i `created_at < now() - interval '7 days'` koşuluyla yalnızca eskileri hedefler; yeni satırlar hem SQL'de hem arayüzde "kilitli" |
| 4. Silme için owner'ın açık onayı | Panelde "SIL" yazıp onaylama; başka bir yol yok |
| 5. Onaylamazsa / şüpheli görürse korunur | Silme elle ve isteğe bağlı; owner tıklamazsa hiçbir şey silinmez |
| 6. Haftalık 10.000.000 sınırı kaldırıldı | Bayi ödülünde haftalık Coin sınırı tamamen kaldırıldı (Konu 0b) |
| 7. Silme bakiye/hediye/Diamond/maaş/çekim bozmaz | Silme yalnızca `owner_adjust` defter satırlarını ve mutabakat tabanını değiştirir; `users.coins` ve diğer tablolar/türler değişmez (test aşağıda) |
| 8. Bayi promosyon/etkinlik ödülleri dokunulmaz | Bayi ödülleri (`dealer_transactions 'promo'`) bu bölümün tamamen dışındadır |

**Finansal bağımlılık analizi — silme HANGİ kayıtları etkiler:**

- **Doğrudan silinen:** yalnızca `wallet_transactions` tablosundaki `transaction_type = 'owner_adjust'` ve 7 günden eski
  satırlar. Bu satırlar owner'ın kullanıcıya doğrudan Coin yüklemesi/düşmesidir. `wallet_transactions`'a **hiçbir tablo
  foreign key ile bağlı değildir** (doğrulandı: `REFERENCES wallet_transactions` yok) — silme zincirleme bir etki yaratmaz.
- **Birlikte düzeltilen (zorunlu):** `wallet_recon_baseline.led_coins`. Günlük mutabakat şu değişmezi kontrol eder:
  `users.coins − taban.coins == Σdefter − taban.led_coins`. Bir `owner_adjust +M` satırı silinince Σdefter M azalır; değişmez
  bozulur ve **her gün büyüyen kalıcı bir "kayıtsız bakiye" alarmı** oluşurdu. Bunu önlemek için silmeyle **aynı işlemde**,
  etkilenen her kullanıcının `led_coins` değeri silinen M kadar azaltılır (silinen tutar tabana "önceden var olan" gibi
  katılır). Böylece değişmez korunur, yanlış alarm oluşmaz. Bu, **gerçek bir açığı gizlemek değildir**: matematiksel olarak
  tutarlı bir yeniden tabanlama; silinmeyen her şeyde mutabakat aynen çalışmaya devam eder.
- **ETKİLENMEYEN:** `users.coins` ve tüm diğer bakiyeler (kullanıcı Coin'i yerinde kalır — owner verdiğini geri almaz);
  hediye (`gift_transactions`), Diamond, maaş (`host_statements` vb.), ödeme/çekim (`payment_orders`, `usd_withdrawals`),
  bayi defteri ve bayi ödülleri. Bunların hiçbiri silinmez/değişmez.
- **Değiştirilemez makbuz:** her silmede `financial_audit_logs`'a tek bir özet satır yazılır (kaç işlem, toplam Coin, kaç
  kullanıcının tabanı düzeltildi — **kişi bazlı ayrıntı YOK**). Bu satır append-only'dir (uygulama değiştiremez/silemez) ve
  owner'a ait olduğu için yönetim ekranlarından gizlidir. Amacı: kişisel ayrıntıyı saklamadan, olası bir hesap ele geçirme
  durumunda toplu bir silmenin **büyüklüğünün** ölçülebilir kalması. Bu makbuz, sildiğiniz kayıtların detayını tutmaz; yalnızca
  "silme oldu ve ne büyüklükte" bilgisini korur. İstemezseniz kaldırabilirim, ama güvenlik için kalmasını öneririm.

**Kanıt (gerçek PostgreSQL, `trlive_ret` DB; panelin birebir silme SQL'i):**

| Test | Beklenen | Sonuç |
|---|---|---|
| Seed: owner_adjust +300k (10 gün), +50k (2 gün), +400k (8 gün); normal hediye −20k; taban alındı | Mutabakat farkı 0 | ✅ 0 |
| Silme (7 günü dolanlar) | 2 satır (300k+400k=700k) silinir, 1 satır (50k, <7g) korunur | ✅ silindi=2, toplam=700000, kalan owner_adjust=50000 |
| Silme SONRASI mutabakat farkı | 0 (taban düzeltmesiyle, yanlış alarm yok) | ✅ 0 |
| Kullanıcı bakiyeleri | Değişmez | ✅ ua=500000, ub=500000 (aynı) |
| Normal hediye satırı | Durur | ✅ 1 |
| Makbuz | amount=700000, count=2, rebased=2, owner'a ait (gizli) | ✅ |
| 7 günü dolmayan satır | Silinmez (SQL koşulu) | ✅ korundu |
| Uygulama (trlive_app) defter satırını silemez | db_roles.sql: wallet_transactions silinemez | ✅ (rol sınaması) |

> **Açık söylenmesi gereken sınır:** 7 günlük pencere ve açık onay, bir sızmayı tamamen önlemez — sunucu paneli şifrenizi
> (PANEL_PASSWORD) ele geçiren biri, 7 gün beklerse kayıtları sildirebilir. Buna karşı iki şey korunur: (a) silinen
> satırların **toplam büyüklüğü** değiştirilemez makbuzda kalır; (b) uygulama/owner hesabı ele geçirilse bile silme yalnızca
> sunucu paneli üzerinden yapılabilir (uygulamanın defter silme yetkisi yoktur). Tam bağımsız güvence yine ancak sunucu root
> erişiminin korunmasıyla sağlanır (önceki raporlardaki not geçerli).

## Konu 0b — Haftalık 10.000.000 Coin ödül sınırı kaldırıldı: **GEÇTİ**

Bayi etkinlik/promosyon ödülünde haftalık toplam Coin sınırı tamamen kaldırıldı (`dealer_promo.rules.js`'den
`WEEKLY_PROMO_LIMIT`/`assertWeeklyPromo` çıkarıldı; rotadaki denetim ve 409 hatası kaldırıldı). Tek seferde en fazla 50 bayi
(girdi sağlığı) ve her ödülün gizli mali denetim kaydı korundu (Kural 8: diğer promo işleyişi değişmedi). Panelde "Haftalık
sınır: Yok".

**Kanıt:** e2e "Bayi etkinlik / promosyon ödülü" testi güncellendi: 10M üstü (toplam 17M) ödül artık **reddedilmiyor**,
bakiyeye ekleniyor; `weeklyLimit: null`. Birim testi (`dealer_promo.test.js`) sınır testinden arındırıldı, giriş doğrulama
testi geçiyor.

---

## Konu 1 — Geri dönüş güvenliği: **GEÇTİ**

**Sorun:** Önceki düzeltmelerde owner-dışı Coin yasağı yalnızca uygulama kodundaydı. 2.160.0'a dönülürse eski kod bu yasağı
bilmez; yardımcı admin ve admin yeniden Coin üretebilirdi.

**Çözüm (veritabanı düzeyinde, uygulama sürümünden bağımsız):** `migration 128`.
- `finance_owners` tablosu + `finance_guard` BEFORE-trigger'ı şu tablolarda: `wallet_transactions`, `usd_transactions`,
  `dealer_transactions`, `payment_orders`, `coin_packages`, `host_pay_levels(_video)`, `app_config`.
- Coin üretme/düşme, Fasulye düzeltme, bayi stok/ödül/talep onayı, elle ödeme onayı, Coin paketi, maaş tablosu ve ekonomi
  ayarı satırları ancak işlemde `trlive.finance_actor` = `finance_owners`'taki bir hesap ise yazılabilir.
- İşareti yalnızca 2.163.x kodundaki `requireOwner` (owner + 2FA'lı oturum) `SET LOCAL` ile koyar
  (`backend/src/infrastructure/database/finance_actor.js`).
- **Eski sürüm (2.160.0) bu işareti koymaz → o sürüme dönülse bile hiç kimse (yardımcı admin, admin, hatta işaretsiz kod)
  bu mali işlemleri yapamaz.** Mali işlemler eski sürümde tamamen donar; kullanıcıların normal harcaması (hediye vb.) etkilenmez.
- `finance_owners`'ı yalnızca sunucu yazar (`deploy/oracle/finance_owners.sh`, `OWNER_USER_IDS`'ten eşitler, süper kullanıcı);
  uygulamanın yazma yetkisi yok (`db_roles.sql`: `finance_owners` uygulama için salt okunur).

**Kanıt (doğrudan API/DB testleri):**

| Test | Dosya | Sonuç |
|---|---|---|
| İşaretsiz (eski sürüm/rol dışı) `admin_adjustment` INSERT → reddedildi (`ERRCODE 42501`) | gerçek psql, `trlive_guard` DB | ✅ |
| İşaret var ama owner listesinde değil → reddedildi | aynı | ✅ |
| Owner listeye eklenip işaret konunca → geçti | aynı | ✅ |
| İşaretsiz bütçe basımı (`system_test`/`event_prize`) → reddedildi | aynı | ✅ |
| İşaretsiz bayi stok (`credit`) → reddedildi; owner API ile → geçti | `e2e/api.e2e.js` "Konu 1" | ✅ |
| Normal hediye (korumasız tür) işaretsiz → çalışır | aynı | ✅ |
| Uygulama `trlive_app` owner listesini değiştiremez/ekleyemez | `deploy/oracle/db_roles.sh` sınaması | ✅ |
| Owner API akışı (requireOwner → SET LOCAL → tx) uçtan uca Coin/bayi yüklüyor | `e2e/api.e2e.js` (Paket 1 + Konu 1), iki modda | ✅ 64/64 |

> **Sınır:** Veritabanı süper kullanıcısı tetikleyiciyi kapatabilir; bu, sunucu root erişimiyle aynı düzeydir. Owner, root
> saldırısına karşı bağımsız güvence olarak sunulmaz (önceki raporlardaki not geçerli).

## Konu 2 — Otomatik güncelleme sağlık kontrolü ve geri dönüş: **GEÇTİ**

**Önce:** `update.sh`, `install.sh --apply` sıfır dönerse "tamam" yazıyordu. Backend açıldıktan SONRA çökerse (ör. kötü
migration, çalışma anı hatası) bu yakalanmıyordu; uygulama kapalı kalabilirdi.

**Düzeltme (`deploy/oracle/update.sh`):**
- Yeni sürüme geçmeden önce o an çalışan commit `trlive-last-good` referansıyla işaretlenir (gc silemez).
- Kurulumdan sonra **sağlık kontrolü**: backend `127.0.0.1:3000/health`'e 90 sn boyunca sorulur (DB'ye `SELECT 1` atan uç;
  çöken ya da DB'siz backend'i yakalar).
- Sağlıklıysa: `applied` ilerletilir, `trlive-last-good` yeni sürüme taşınır.
- **Sağlıksızsa (sürüm yükseltmesinde): otomatik olarak `trlive-last-good`'a dönülür**, yeniden kurulur, tekrar sağlık
  kontrolü yapılır; "Geri dönüldü: önceki sürüm çalışıyor" yazılır. Bozuk commit `bad-commit` olarak işaretlenir; GitHub'daki
  sürüm bu commit olduğu sürece **tekrar kurulmaz** (5 dakikada bir çökme-döngüsü önlenir). Düzeltilmiş yeni bir yükleme
  gelince işaret temizlenir ve denenir.
- **Web paneli derleme hatası riski:** `$COMPOSE up -d --build` önce tüm imajları derler; panel (ya da web) derlenemezse
  konteynerler DEĞİŞMEZ ve **eski sürüm çalışmaya devam eder**; ayrıca panel imajı yalnızca "panel derlenemedi" sayfasıyla
  değişir, backend güncellemesi bundan etkilenmez. Bu sürümün üretim derlemesi burada başarılı.

**Kanıt (izole git kum havuzu, sahte install.sh + sağlık komutu):**

| Senaryo | Beklenen | Sonuç |
|---|---|---|
| Sağlıksız sürüm B push | B kurulur, sağlık başarısız, otomatik A'ya dönülür, B `bad-commit` | ✅ `applied=A`, çalışan=A |
| origin hâlâ B (bozuk) | Atlanır, yeniden kurulmaz | ✅ "atlanıyor", çalışan=A |
| Düzeltilmiş sürüm C push | C kurulur, sağlıklı, `bad-commit` temizlenir | ✅ `applied=C` |

> **Kalan sınır:** Sağlık kontrolü backend'in ayakta ve DB'ye bağlı olduğunu doğrular; `/health`'i etkilemeyen ince bir
> mantık hatasını yakalayamaz (bu sürümün tüm işlevsel testleri ayrıca geçiyor). Panelden gelen ayar değişikliği backend'i
> çökertirse git geri dönüşü yapılmaz (aynı commit); kayıtta uyarı verilir ve ayarın geri alınması istenir.

## Konu 3 — Node 24.22.3 ve TRLB2: **GEÇTİ**

Panel imajı (`postgres:18-alpine` → Alpine 3.24 → `nodejs` **24.22.3**) için şifreleme gerçek Node 24 ile sınandı
(indirildi, SHA-256 resmî `SHASUMS256.txt` ile doğrulandı: `node-v24.22.3-linux-x64.tar.xz: OK`; OpenSSL 3.5.9).

| Test | Komut / dosya | Sonuç (Node v24.22.3) |
|---|---|---|
| İmaj derleme öz-testi | `node backup_crypto.mjs selftest` | ✅ "TRLB2 öz-test tamam (Node v24.22.3)" |
| Yedek birim testleri (9) | `node --test backend/test/backup_crypto.test.js` | ✅ 9/9 |
| backup.sh → şifreli yedek (gerçek PostgreSQL, şifreleyici Node 24) | izole çalıştırma | ✅ TRLB2 üretildi |
| Özel anahtarla elle açma (`open`) | `node backup_crypto.mjs open … priv.pem` | ✅ gzip'li SQL, çıkış 0 |
| Panel geri yükleme provası (panel Node 24) | gerçek psql, geçici DB | ✅ "veriler birebir aynı", kurulum "tamam" |
| Bozulmuş dosya | tek bayt değişikliği | ✅ reddedildi, prova başarısız sayıldı |

> Node 22 sonuçları Node 24 kanıtı olarak sunulmadı; yukarıdakilerin hepsi gerçek Node 24.22.3 ile alındı. İmaj ayrıca
> derleme anında öz-testi çalıştırır: bu Node sürümünde şifreleme bozuksa **imaj derlenmez, eski panel çalışır**.

## Konu 4 — Yedek kurtarma (ayrı ortam): **GEÇTİ**

**İki şey birbirinden ayrıldı:**

| | Geri yükleme provası (panel) | Felaket kurtarma (`deploy/oracle/restore.sh`) |
|---|---|---|
| Nerede | Canlı sunucu | **Ayrı/yeni bir makine** |
| Kaynak | En son **yerel** şifreli yedek | **Uzak** (offsite) şifreli yedek, indirilerek |
| Hedef | Geçici `trlive_drill`, sonra silinir | Yeni/boş bir veritabanı (kalıcı) |
| Amaç | Yedeğin açıldığını düzenli doğrulamak | Sunucu/disk kaybında hizmeti ayağa kaldırmak ya da ayrı ortamda kurtarmayı doğrulamak |
| Canlıya etkisi | Yok (ama canlının kaynağını kullanır) | Yok (canlıya hiç bağlanmaz) |

**Felaket kurtarma prosedürü (sunucu ya da disk tamamen kaybolursa):** ayrıntısı `deploy/oracle/KURULUM.md` bölüm 7'de.
Özet:
1. Yeni bir makinede node + psql + boş bir PostgreSQL hazırlayın. Bu depoyu (ya da en az `deploy/oracle/panel/backup_crypto.mjs`
   ve `deploy/oracle/restore.sh`) edinin.
2. Uzak depodan (Backblaze B2 / R2 / S3) en son `trlive-TARİH.sql.gz.enc` dosyasını indirin (`rclone copyto …`).
3. **Çevrimdışı özel anahtarı** o makineye geçici alın.
4. `./deploy/oracle/restore.sh trlive-TARİH.sql.gz.enc ozel-anahtar.pem postgresql://…/trlive_restore`
5. Özeti (kullanıcı/Coin/Diamond/Fasulye/bayi stoğu/defter) beklenen değerlerle karşılaştırın, sonra hizmeti bu veritabanına
   yöneltin. Özel anahtarı makineden silin.

Betik önce tüm dosyayı doğrular (`open`): yalnızca çıkış kodu 0 ise veritabanına yazar. Canlı `trlive` veritabanını ve dolu
bir veritabanını `--force` olmadan reddeder.

**Test planı ve bu ortamda yürütülen doğrulama (izole veritabanları, canlıya dokunmadan):**

| Adım | Beklenen | Sonuç |
|---|---|---|
| Kaynak DB'den TRLB2 şifreli yedek al, ayrı BOŞ bir DB'ye `restore.sh` ile kurtar | Kullanıcı/Coin/Diamond/Fasulye/bayi stoğu/defter birebir aynı | ✅ (12.345 kullanıcı, toplamlar birebir eşit) |
| Yanlış özel anahtar | Reddedilir, hedefe hiçbir şey yazılmaz | ✅ (hedef 0 tablo) |
| Bozuk yedek dosyası (1 bayt) | Reddedilir | ✅ |
| Hedef = canlı `trlive`, `--force` yok | Reddedilir | ✅ |
| Dolu hedef DB, `--force` yok | Reddedilir | ✅ |

> **Kritik uyarı:** Özel anahtarın **iki çevrimdışı kopyası da kaybolursa**, var olan şifreli yedeklerin (yerel ve uzak)
> hiçbiri açılamaz ve kurtarma **mümkün değildir**. İki kopyayı ayrı fiziksel yerlerde saklayın; hiçbirini sunucuya,
> veritabanına, GitHub'a veya buluta koymayın.

---

## Değişen / eklenen dosyalar

| Dosya | Değişiklik | Konu |
|---|---|---|
| `backend/src/migrations/128_finance_guard.sql` | finance_owners + finance_guard trigger; `event_reward`→`event_prize`; gizli `owner_adjust` bütçesi | 1, gizleme |
| `backend/src/infrastructure/database/finance_actor.js` | owner işlem işareti (AsyncLocalStorage) | 1 |
| `backend/src/infrastructure/database/database.js` | tx/query işareti `SET LOCAL` ile iletir | 1 |
| `backend/src/middleware/authentication/privilege.js` | requireOwner isteği işaretle çalıştırır | 1 |
| `backend/src/modules/admin/admin_coins.routes.js` | owner kullanıcı yüklemesi varsayılan gizli `owner_adjust` | gizleme |
| `backend/src/modules/admin/admin_security.routes.js` | ekonomi ayarı kaydı owner işaretiyle; değişmeyen anahtar yazılmaz | 1 |
| `backend/src/modules/wallet/coin_budgets.service.js` | `owner_*` bütçeleri listede gizli; eski `event_reward` gizli kalır | gizleme |
| `backend/src/modules/admin/admin_panel.routes.js`, `admin_security.routes.js`, `admin_events.routes.js` | denetim kaydı görüntüleyicileri owner işlemlerini gizler | gizleme |
| `deploy/oracle/db_roles.sql`, `db_roles.sh` | finance_owners uygulamaya salt okunur + canlı sınaması | 1 |
| `deploy/oracle/finance_owners.sh` | OWNER_USER_IDS → finance_owners eşitleme (süper kullanıcı) | 1 |
| `deploy/oracle/update.sh` | sağlık kontrolü + otomatik geri dönüş + bad-commit | 2 |
| `deploy/oracle/restore.sh` | ayrı ortam felaket kurtarma | 4 |
| `deploy/oracle/panel/backup_crypto.mjs`, `Dockerfile` | `selftest` komutu; derleme anı öz-test (önceki tur) | 3 |
| `deploy/oracle/restore.sh` | ayrı ortam felaket kurtarma | 4 |
| `deploy/oracle/panel/server.mjs` | "Sahip özel Coin işlemleri" bölümü: 7 gün inceleme + onaylı silme + mutabakat tabanı düzeltme + makbuz | 0 |
| `backend/src/modules/admin/dealer_promo.rules.js`, `admin_dealers.routes.js` | haftalık 10M sınırı kaldırıldı | 0b |
| `web/panel/src/modules/admin/dealers/dealers.tsx` | promo sınırı arayüzü "Yok" | 0b |
| `backend/src/migrations/128_finance_guard.sql` | gizli `owner_adjust` bütçesi (owner kullanıcı yüklemesinin gizli kanalı) | 0, 1 |
| `backend/test/backup_crypto.test.js`, `db_roles_grants.test.js`, `dealer_promo.test.js`, `e2e/api.e2e.js` | yeni/güncellenen testler | 0, 0b, 1, 3, 4 |

## Owner mali hareketlerinin gizlenmesi (istediğiniz davranış)

- Owner'ın kullanıcıya doğrudan yüklemesi/düşmesi varsayılan olarak gizli `owner_adjust` kanalıyla yazılır: **kullanıcı kendi
  geçmişinde, yönetici panelinin hiçbir listesinde ve bütçe kartlarında görmez.**
- Owner'ın bayi ödülleri (önceki tur) ve tüm owner mali işlemlerinin denetim kaydı satırları, üç yönetim denetim
  görüntüleyicisinin hepsinden gizlenir (admin/yardımcı admin göremez).
- Kayıt **yalnızca veritabanında**, değiştirilemez/silinemez olarak kalır. Gerekçe: günlük mutabakat (bakiye ↔ defter) ve
  bir sızma şüphesinde inceleme buna bağlıdır. Talebiniz üzerine silme/otomatik silme eklenmedi; bunun neden güvenliği
  bozacağı ayrıca iletildi.
- Haftalık 10.000.000 Coin ödül sınırı, "zaten geçmem" dediğiniz için emniyet freni olarak korundu (sizi engellemez).

## Canlı kurulumdan önce sizin yapmanız gerekenler (bu sürüme özel ek)

Önceki kontrol listesindeki adımlara ek olarak:

1. **`finance_owners` otomatik eşitlenir:** `OWNER_USER_IDS`'i panelden girdikten sonra sunucu en geç 5 dakikada (ya da
   kurulumda hemen) owner'ı `finance_owners`'a yazar. Owner hesabını `OWNER_USER_IDS` ayarından SONRA açsanız bile en geç
   5 dakikada tanınır. Panelde owner Coin yükleyebildiğini görene kadar bekleyin.
2. **Önemli sıra:** Bu sürüm (2.163.1) yüklendikten sonra 2.160.0'a geri dönerseniz mali işlemler (owner dahil) veritabanı
   korumasıyla **donar** — çünkü eski kod owner işaretini koymaz. Geri dönüş paketi yalnızca acil bir hata durumunda
   kullanılmalı; geri dönüşte Coin/Fasulye/bayi işlemleri çalışmaz. Kalıcı dönüş gerekiyorsa önce bana danışın (koruma
   tetikleyicisi ayrı bir adımla güvenli biçimde kaldırılır).
3. Felaket kurtarma için: uzak (offsite) yedek hedefini panelden tanımlayın ve özel anahtarın iki çevrimdışı kopyasını saklayın.

## Canlı sistemde henüz yapılmamış işlemler

Bu oturumda hiçbiri canlıda yapılmadı: sürümün yüklenmesi, migration 128, finance_owners eşitlemesi, rol ayrımı, owner
kurulumu, yedek/anahtar işlemleri, geri dönüş. Canlı veritabanı değişmedi.
