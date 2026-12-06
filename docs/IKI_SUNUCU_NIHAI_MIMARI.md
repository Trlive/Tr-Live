# TR Live: iki sunuculu mimari, nihai tasarım ve uygulama talimatı

Tarih: 29 Kasım 2026 · Önceki rapor: `IKI_SUNUCU_ON_DENETIM.md` · Durum: **yalnızca rapor.** Sunucu, veritabanı ve
kod değişmedi; bakiyelere dokunulmadı.

Bu rapordaki şema bulguları, deponun 122 migration dosyasından ve uygulama kodundan **tek tek çıkarıldı**. Sunucu ve
Oracle hesabıyla ilgili değerler hâlâ Ek A komutlarının çıktısını bekliyor (önceki rapor).

---

## 0. Ön rapora göre düzeltmeler

| # | Ön raporda | Düzeltme | Neden |
|---|---|---|---|
| D1 | Maaş tabloları (`payout_periods`, `host_statements`, `agency_statements`, `salary_*`) B'ye | **A'da kalır** | 9 modül kullanıyor (ajans, yayıncı, yönetim, otomatik dönem kapanışı, uyarılar). Hesap A'daki hediye verisinden yapılıyor. Ayrıca bu tablolara bağlı, ilk listede olmayan **3 tablo** var: `assistant_statements`, `referral_statements`, `period_diamond_conversions`. B'ye taşımak her dönem kapanışını sunucular arası işlem yapar, güvenliğe katkısı yok |
| D2 | `financial_audit_logs` B'ye | **A'da kalır; B'nin kendi değiştirilemez defteri olur** | 26 modül yazıyor (mağaza, WIP, oyunlar, yönetim…). Çoğu finans dışı |
| D3 | `usd_transactions`, `usd_coin_exchanges` B'ye | **A'da kalır** | Fasulye bakiyesi (`users.usd_cents`) A'da. Bu tablolar onun defteri |
| D4 | Taşıma yöntemi: logical replication | **Bakım penceresinde seçili tablo aktarımı**. Replication yalnızca veri büyükse | Replication A'da yeniden başlatma ve port açma gerektiriyor (bkz. 5. bölüm) |
| D5 | Bayi işlemleri A'nın oturumuyla | **B, bayiyi kendisi doğrular**, A yalnızca taşır | A ele geçirilirse bayi adına işlem yapılamamalı (bkz. 1. bölüm) |
| D6 | Para silen / ödeyen işlemler | **B'de bağımsız onay** (A'dan bağımsız yönetim girişi) | 1. bölüm |

### Düzeltilmiş sınır

| Sunucu A: uygulama ve uygulama içi ekonomi | Sunucu B: para girişi, bayi, nakit çıkışı |
|---|---|
| `users`: **coins, diamonds, usd_cents** | `payment_orders`, `payment_events`, `play_purchases` |
| `wallet_transactions`, `financial_audit_logs` | `dealer_accounts`, `dealer_transactions`, `dealer_packages`, `dealer_tiers`, `dealer_campaigns`, `dealer_pay_methods`, `dealer_topup_requests`, `dealer_api_keys`, `dealer_api_orders` |
| maaş: `payout_periods`, `host/agency/assistant/referral_statements`, `period_diamond_conversions`, `salary_advances`, `salary_transfer_runs` | nakit çıkışı: `usd_withdrawals`, `usd_dealer_transfers` |
| `usd_transactions`, `usd_coin_exchanges` | **yeni:** `finance_ledger` (değiştirilemez, zincirli özet), `outbox`, `approvals` |
| hediye, oda, aile, oyun, mağaza, WIP, sözleşmeler | ödeme anahtarları (yalnızca burada) |

Kısaca: **B, gerçek paranın girdiği ve çıktığı her yeri tutar. A, uygulamanın içinde dönen sanal ekonomiyi tutar.**

---

## 1. A ele geçirilirse: B nasıl korunur

**Varsayım:** Saldırgan A'da root. A'nın tüm dosyalarını, ortam değişkenlerini, veritabanını, A→B istemci
sertifikasını ve HMAC anahtarını okuyabilir, TLS'i A'da çözdüğü için A'dan geçen trafiği görebilir.

**Hedef:** Saldırgan bu durumda bile B'de (a) bayi stoğu yaratamamalı, (b) şirketten nakit çıkışı başlatamamalı, (c) ödeme
anahtarlarını alamamalı, (d) B'nin kayıtlarını silememeli ya da değiştirememeli.

| Tehdit | Önlem | Sonuç |
|---|---|---|
| Sahte "ödeme geldi" ile bayi stoğu yaratmak | Stok yalnızca **B'nin kendi doğruladığı** ödemeyle artar: PayTR imzası (anahtar B'de), TronGrid zincir sorgusu (B yapar), Google Play API (anahtar B'de). A'nın "ödeme geldi" demesi hiçbir şey yazmaz | Engellenir |
| Bayi adına satış yapmak (A'daki oturumu taklit ederek) | Bayi işlemleri **B'nin verdiği ayrı oturumla** yapılır: B'de giriş + bayiye ait TOTP. B'nin JWT anahtarı A'da yoktur (EdDSA, özel anahtar yalnızca B'de) | A'daki anahtarlarla bayi oturumu üretilemez |
| A'dan geçen bayi oturumunu çalmak (TLS A'da çözülüyor) | Finans alan adı (`pay.`/`fin.` alt alan adı) için A'da **TLS geçirme (SNI passthrough)**: şifreli trafik A'dan B'ye açılmadan aktarılır, TLS'i B çözer. A trafiği göremez | Engellenir. Bkz. 7. bölüm, sertifika B'de |
| Nakit çıkışı (Fasulye → admin ödemesi, bayi transferi) başlatmak | A yalnızca **talep** oluşturur. Ödeme "ödendi" durumuna B'nin **kendi yönetim arayüzünde**, ayrı hesap + TOTP ile, eşik üstünde **iki kişi onayıyla** geçer. B yönetimi internete açık değildir (Bastion / Cloudflare Access) | A tek başına para çıkaramaz |
| B'ye çok sayıda küçük istek (limit aşımı) | B tarafında sabit limitler (bkz. 2.4): bayi başına günlük satış, saatlik toplam, kullanıcı başına yükleme. Aşımda **otomatik dondurma** + uyarı | Zarar sınırlı ve fark edilir |
| B'nin kayıtlarını değiştirmek | B'nin veritabanına A'nın erişimi yoktur (ağda kapalı). Defter **yalnızca ekleme**: uygulama rolünün UPDATE/DELETE yetkisi yok; her satır bir öncekinin özetini taşır (zincir) | Değişiklik yapılamaz, yapılırsa fark edilir |
| B → A Coin yükleme çağrısını kötüye kullanmak | Bu çağrıyı **B yapar, A değil**. A ele geçirilmişse Coin zaten A'da: saldırgan A'nın veritabanına doğrudan yazabilir. Bu risk iki sunucuyla değişmez; günlük **mutabakat** (B'deki ödenmiş siparişler = A'daki B kaynaklı Coin yüklemeleri) farkı ortaya çıkarır | Tespit edilir |

**Ters yön (B ele geçirilirse):** B, A'ya yalnızca `credit` çağırabilir. A tarafında da limit vardır: çağrı başına üst
sınır, günlük toplam üst sınır, her çağrıda B'deki sipariş numarası zorunlu, mutabakat. B'nin A'ya başka yetkisi yoktur.

## 2. mTLS, HMAC, limitler, idempotency, bağımsız onay

### 2.1 mTLS (sunucular arası)
- Özel CA, çevrim dışı tutulur. A'ya ve B'ye ayrı sertifikalar (sunucu + istemci), **30 gün** geçerlilik, otomatik yenileme.
- B'nin 3100 portu yalnızca A'nın istemci sertifikasını kabul eder; A'nın iç API portu yalnızca B'ninkini kabul eder.
- Sertifika iptali: CA'dan yeni sertifika + eskisinin parmak izi engel listesine.

### 2.2 HMAC (her istek)
- Başlıklar: `X-Ts` (Unix saniye), `X-Nonce` (128 bit rastgele), `X-Sig = HMAC-SHA256(anahtar, yöntem\nyol\nts\nnonce\nsha256(gövde))`.
- B, ±120 saniye dışındaki zamanı ve daha önce görülen nonce'u (10 dakika saklanır) **reddeder**: tekrar oynatma olmaz.
- Anahtar yönleri ayrıdır: A→B anahtarı ≠ B→A anahtarı. 90 günde bir değişir; geçişte eski ve yeni birlikte kabul edilir.
- mTLS + HMAC birlikte: biri sızarsa diğeri yetmez. Ağ kuralı (NSG) da üçüncü katmandır.

### 2.3 Idempotency
- Para hareketi yapan her çağrıda zorunlu `Idempotency-Key`: sipariş no, satış kimliği, transfer kimliği.
- Bugünkü `idempotency_keys` tablosu (24 saat) iki tarafta da kullanılır. **Sunucular arası çağrılar için süre 30 gün**:
  outbox günlerce yeniden deneyebilir.
- B'de `outbox(id, hedef, anahtar, gövde, deneme, sonraki_deneme, durum)`: önce B'nin işlemi ve outbox satırı **aynı
  veritabanı işleminde** yazılır, sonra gönderilir. Başarısız çağrı üstel gecikmeyle 7 gün denenir, sonra uyarı.

### 2.4 İşlem limitleri (B'de, panelden değil B'nin yapılandırmasından)

| Limit | Önerilen başlangıç | Aşılınca |
|---|---|---|
| Bayi başına tek satış | 5.000.000 Coin | red |
| Bayi başına günlük satış | 50.000.000 Coin | red + uyarı |
| Tüm bayiler saatlik toplam | son 30 gün ortalamasının 5 katı | **bayi satışları dondurulur** + uyarı |
| Kullanıcıya B kaynaklı günlük Coin | 100.000.000 | red + inceleme |
| Nakit çıkışı tek işlem | 500 $ üstü | iki kişi onayı |
| Nakit çıkışı günlük toplam | 2.000 $ üstü | tüm çıkışlar onaya düşer |

A'da da aynalı limitler: `POST /internal/coins/credit` çağrı başına ve günlük üst sınır.

### 2.5 Bağımsız onay (B yönetimi)

> **Güncelleme (6 Aralık 2026, kullanıcı kararı):** iki kişi onayı **uygulanmayacak**. B'deki tüm finans onayları
> yalnız owner tarafından, her işlemde doğrulama koduyla yapılır. Bu bölümdeki dört göz tasarımı yürürlükte değildir.
> Güncel kurallar: `docs/KARAR_SON_NETLESTIRME.md` bölüm 2.
- B'nin kendi yönetim arayüzü: yalnızca Bastion / Cloudflare Access üzerinden. A'nın yönetim panelinden **erişilemez**.
- B yöneticileri ayrı hesaplar + TOTP. A'daki admin rolü B'de geçerli değildir.
- Dört göz: eşik üstü nakit çıkışı, elle stok düzeltmesi, iade ve limit değişikliği iki farklı B yöneticisi ister.
  İstekte bulunan kendi isteğini onaylayamaz.
- Her onay B defterine yazılır (kim, ne zaman, hangi IP, gerekçe).

## 3. PostgreSQL süper kullanıcı ayrımı (A ve B için aynı)

**Bugün:** `POSTGRES_USER=trlive` süper kullanıcı. Uygulama da migration'lar da bu kullanıcıyla çalışıyor (backend
konteyneri her açılışta `migration_runner.js` çalıştırıyor, `DATABASE_URL` aynı).

**Hedef roller:**

| Rol | Yetki | Kim kullanır |
|---|---|---|
| `postgres` (süper) | her şey | yalnızca sunucuda elle bakım (`docker exec`). Ağdan giriş yok |
| `trlive_owner` | şemanın ve tabloların sahibi, DDL | **yalnızca migration** (ayrı tek seferlik konteyner) |
| `trlive_app` | tablolarda SELECT/INSERT/UPDATE/DELETE, dizilerde USAGE; DDL yok, süper değil | çalışan uygulama |
| `trlive_ro` | yalnızca SELECT | yedek, raporlar |

**Değiştirilemez tablolar:** `trlive_app` için `financial_audit_logs` (A) ve `finance_ledger` (B) üzerinde
`REVOKE UPDATE, DELETE, TRUNCATE`.

**Uygulama adımları (bakım penceresinde, sırayla, her biri geri alınabilir):**
1. Tam yedek + yedekten geri yükleme denemesi (ayrı makinede).
2. Rolleri oluştur. `trlive_owner`'a mevcut tabloların sahipliğini ver (`REASSIGN OWNED BY trlive TO trlive_owner`),
   `trlive_app`'e yetkiler ve `ALTER DEFAULT PRIVILEGES` (yeni tablolar otomatik yetki alsın).
3. Kodda küçük değişiklik: migration için `MIGRATION_DATABASE_URL` (owner), uygulama için `DATABASE_URL` (app).
   Dockerfile'daki `migration_runner && server` satırı ikiye ayrılır.
4. `pgcrypto` uzantısı zaten kurulu. Owner'ın süper olmasına gerek yok.
5. `trlive` süper kullanıcısının şifresi değiştirilir ve ağdan girişi `pg_hba` ile kapatılır.
6. **Geri dönüş:** `DATABASE_URL` eski kullanıcıya çevrilir (rol değişiklikleri veriye dokunmaz).
7. **Test:** uygulama rolüyle `CREATE TABLE` / `DROP` denemesi **hata vermeli**; tüm birim ve uçtan uca testler geçmeli.

## 4. Finans tablolarının ilişkileri (şemadan çıkarıldı)

### 4.1 Yabancı anahtarlar (FK)

| B tablosu | Başvurduğu tablolar | Sınırı geçen FK (B → A) |
|---|---|---|
| payment_orders | dealer_accounts, **users** | users |
| payment_events | payment_orders | — |
| play_purchases | **users** | users |
| dealer_accounts | **users** (bayi sahibi) | users |
| dealer_transactions | dealer_accounts, payment_orders, **users** | users |
| dealer_topup_requests | dealer_accounts, dealer_pay_methods, **users** | users |
| dealer_api_orders | dealer_accounts, dealer_api_keys, dealer_transactions, **users** | users |
| usd_withdrawals | **users** | users |
| usd_dealer_transfers | dealer_accounts, **users** | users |
| dealer_packages, dealer_tiers, dealer_campaigns, dealer_pay_methods, dealer_api_keys | — | — |

**A'dan B'ye FK:** yok. Maaş tablolarına bağlı 3 tablo (`assistant_statements`, `referral_statements`,
`period_diamond_conversions` → `payout_periods`) A'da kaldığı için sorun çıkarmaz (D1).

**Sonuç:** B'deki `users` başvuruları **ayrı veritabanında FK olamaz.** Çözüm:
- B'de `user_refs(id UUID PRIMARY KEY, public_id, durum, guncelleme)`: A'dan gelen hafif kopya. FK'lar buna bağlanır.
- A, kullanıcı silindiğinde ya da askıya alındığında B'ye olay gönderir (outbox, aynı mekanizma).

### 4.2 Tetikleyiciler, fonksiyonlar, görünümler
- Finans tablolarında **tetikleyici yok**. Mevcut tetikleyiciler (`users_admin_public_id`, skor tablosu, medya silme,
  sözleşme değişmezliği) A'da kalan tablolarda.
- Finans tablolarını kullanan görünüm (view) ya da SQL fonksiyonu **yok**.

### 4.3 Diziler (sequence)
- `payment_events.id` ve `dealer_tiers.id` SERIAL. Taşımada değerleri aktarılır, sonra B'de dizi `setval(max(id))`.
- Sözleşme numarası dizileri (`contract_no_dealer` vb.) A'da kalır (sözleşmeler A'da).
- Diğer finans tabloları UUID (`gen_random_uuid`): dizi sorunu yok.

### 4.4 Kodda sınırı geçen yerler (değişmesi gerekenler)

| Kod | Bugün (tek işlem) | Ayrılınca |
|---|---|---|
| `dealers/dealers.service.js` → `dealerSell` | bayi stoğu − / kullanıcı Coin + / wallet_transactions | B: stok − + outbox → A: credit |
| `payments/payments.service.js` → `fulfillOrder` | sipariş ödendi + Coin ya da bayi stoğu | B: sipariş + (bayi ise stok) / (kullanıcı ise outbox → A: credit) |
| `payments/play_billing.service.js` | doğrulama + Coin | B: Google doğrulama → A: credit |
| `wallet/usd_wallet.service.js` → bayiye transfer | usd_cents − / bayi stoğu + | A: usd_cents − (bekleyen) → B: stok + → A: kesinleşir. Hata olursa A iade eder |
| `wallet/usd_wallet.service.js` → admine çekim | usd_cents − / usd_withdrawals | A: usd_cents − → B: çekim kaydı + **bağımsız onay** |
| `contracts/*` | bayi seviyesi için `dealer_accounts` okur | A → B: `GET /internal/dealers/:userId` (salt okunur) |
| `admin/admin_dealers.routes.js`, `payments_admin.routes.js` | doğrudan tablo | A'nın yönetim paneli B'den **okur**; yazma işlemleri B yönetiminde |

## 5. Taşıma yöntemi: logical replication değerlendirmesi ve geri dönüş

### 5.1 Logical replication'ın bu sistemdeki eksikleri

| Konu | Durum |
|---|---|
| `wal_level=logical` | A'da PostgreSQL ayarı değişir ve **yeniden başlatma** gerekir |
| Ağ | B'nin A'nın 5432 portuna erişmesi gerekir. Bugün port yalnızca docker iç ağında; özel IP'ye açmak **A'da değişiklik** |
| FK farkı | B'de `users` yok. Abone şemasında FK'lar `user_refs`'e bağlanmalı, ilk eşitleme sırası dikkat ister |
| Diziler | Kopyalanmaz (4.3). Elle `setval` |
| DDL | Kopyalanmaz. Geçiş süresince A'da şema değişikliği dondurulmalı |
| Yetki | Yayın için owner / replikasyon rolü gerekir (3. bölüm önce yapılmalı) |
| Yarar | Kesintiyi dakikalardan saniyelere indirir. Ama veri küçükse fark önemsiz |

**Öneri:** Finans tabloları büyük olasılıkla küçük (bayi, sipariş, çekim kayıtları). Ek A'daki satır sayıları
doğrularsa (toplam < ~5 milyon satır) **bakım penceresinde seçili tablo aktarımı**:
`pg_dump --data-only -t …` → B'ye yükleme → doğrulama. A'da kalıcı ayar değişikliği gerekmez.

### 5.2 Taşıma adımları

| Adım | İş | Doğrulama |
|---|---|---|
| T-7 gün | Kod iki modlu yayınlanır: `FINANCE_MODE=local` (bugünkü davranış) / `remote` (B). Varsayılan `local` | tüm testler |
| T-1 gün | Prova: üretim yedeği ayrı makinede açılır, aktarım + doğrulama + geri dönüş baştan sona denenir. Süre ölçülür | prova raporu |
| T0 | Bakım: finans yazma yolları kapanır (uygulama "bakımda" der; oda ve hediye çalışır) | açık sipariş = 0 ya da listelenir |
| T0+2 dk | `user_refs` doldurulur, B tabloları aktarılır, `setval` | — |
| T0+5 dk | **Doğrulama:** her tabloda satır sayısı, `sum(coin_balance)`, `sum(coins)`, `sum(amount_minor)`, sipariş durumlarının dağılımı, tüm satırların özet karşılaştırması (`md5(string_agg(…))`) A ve B'de birebir | biri tutmazsa → **geri dön** |
| T0+8 dk | `FINANCE_MODE=remote`, A'daki finans tabloları `trlive_app` için **salt okunur** (REVOKE INSERT/UPDATE/DELETE) | duman testleri: bayi satışı, test siparişi |
| T0+10 dk | Finans açılır | izleme 24 saat |
| T+30 gün | A'daki eski finans tabloları arşivlenir (silinmeden önce şifreli yedek) | — |

### 5.3 Geri dönüş senaryoları

| Ne zaman | Nasıl | Veri kaybı |
|---|---|---|
| Doğrulama tutmadı (T0+5) | `FINANCE_MODE=local`, A tablolarına yazma geri verilir. B'ye hiç yazılmadı | yok |
| Açtıktan sonra ilk saatlerde sorun | `FINANCE_MODE=local` + B'de kesimden sonra oluşan satırlar (`created_at > T0` ve güncellenenler) A'ya aynı betikle geri aktarılır. Outbox'ta bekleyen çağrılar tamamlanır ya da iptal listesi çıkarılır | yok (betik + doğrulama) |
| B tamamen kaybedildi | B'nin şifreli yedeği (15 dk'da bir WAL arşivi önerilir) yeni B'ye açılır. Arada kalan siparişler sağlayıcı kayıtlarından (PayTR, TronGrid, Google) mutabakatla tamamlanır | en çok 15 dk, sağlayıcı kayıtlarıyla kapatılır |

**Bakiyeler:** Coin, Elmas, Fasulye **A'da kalır ve taşınmaz.** Hiçbir adım bunları değiştirmez. Her adımdan önce ve
sonra A'nın günlük mutabakatı (`reconcile.service.js`: bakiye = defter toplamı) ayrıca çalıştırılır.

## 6. Oracle A1 kotası ve maliyet: doğrulama planı

1. **Konsol:** Governance & Administration → Limits, Quotas and Usage → Service: Compute → "Standard A1 core count"
   ve "Standard A1 memory": **Limit / Kullanılan / Kullanılabilir**.
2. **CLI** (Cloud Shell):
   `oci limits resource-availability get --service-name compute --limit-name standard-a1-core-count -c <TENANCY_OCID> --availability-domain <AD>`
   (aynısı `standard-a1-memory-count` için).
3. **Not:** Oracle'ın Always Free belgesine göre A1 hakkı genellikle 4 OCPU / 24 GB'tır. Ekran görüntüsünde 2 / 12
   görünmesinin nedeni (hesap türü, bölge, eski limit) **1. ve 2. adımla doğrulanmalı**. 4 / 24 ise Sunucu B
   (1 OCPU / 6 GB) **ücretsiz** sığar.
4. **Maliyet:** oracle.com/cloud/costestimator ile "A1.Flex 1 OCPU + 6 GB + 50 GB blok disk + NAT Gateway" hesaplanır.
   Pay As You Go'ya geçilecekse önce **Budget** (ör. aylık 20 $) ve %50 / %100 uyarısı kurulur.
5. **Karar tablosu:** limit ≥ 3 OCPU ise ücretsiz; değilse Pay As You Go + bütçe uyarısı. A'yı küçültmek önerilmez.

## 7. Ödeme anahtarları yalnızca B'de

| Anahtar | Bugün | Hedef |
|---|---|---|
| PayTR merchant ID / key / salt | A'nın `.env`'i | **B** (OCI Vault ya da root 600 dosya). A'dan silinir |
| USDT adresi + TronGrid API anahtarı | A | B |
| Google Play servis hesabı JSON'u | A | B (doğrulama B'ye taşınır) |
| Havale bilgisi | A'daki ayar | B (siparişte B gösterir) |
| B'nin JWT özel anahtarı (EdDSA) | — | yalnızca B. A yalnızca açık anahtarı da tutmaz; doğrulama B'de |
| A↔B HMAC ve mTLS anahtarları | — | her iki tarafta kendi yönü |

**Trafik:**
- PayTR bildirimi `https://pay.<alanadi>/callback/paytr` adresine gelir. A, SNI geçirmeyle (TLS çözmeden) B'ye aktarır.
  İmzayı B doğrular. Anahtar A'da olmadığı için A sahte bildirim üretemez.
- Web yükleme sayfası ve bayi sayfaları aynı alan adından, aynı geçirme yöntemiyle B'ye gider.
- **Geçiş sonrası anahtar yenileme zorunlu:** Anahtarlar bugüne kadar A'da durduğu için taşıma bitince PayTR anahtarları
  PayTR panelinden **yenilenir**, Google servis hesabı anahtarı değiştirilir. Eski anahtarlar geçersiz olur.
- B'nin `.env`'i ve yedekleri şifreli. Yedeklerde anahtar yok (ayrı saklanır).

## 8. B'nin genel IP'siz ve özel ağda olduğunu doğrulayan testler

Kurulumdan sonra çalıştırılır. Hepsi **beklenen sonucu** vermeden canlıya geçilmez.

| # | Test | Nerede | Beklenen |
|---|---|---|---|
| P1 | `oci compute instance list-vnics --instance-id <B>` | Cloud Shell | `public-ip` **boş** |
| P2 | `oci network subnet get --subnet-id <özel subnet>` | Cloud Shell | `prohibit-public-ip-on-vnic: true` |
| P3 | Özel subnet route table'ı | Cloud Shell | 0.0.0.0/0 → **NAT Gateway**. Internet Gateway **yok** |
| P4 | `curl -s https://ifconfig.me` | B | NAT Gateway'in IP'si (B'nin kendi IP'si değil) |
| P5 | `curl -m5 https://www.paytr.com -o /dev/null -w '%{http_code}'` | B | 200/30x (çıkış çalışıyor) |
| P6 | `nc -zv <B özel IP> 3100` | A | açık |
| P7 | `nc -zv <B özel IP> 5432` ve `22` | A | **kapalı** (22 yalnızca Bastion'dan) |
| P8 | `ss -lntp` | B | PostgreSQL yalnızca 127.0.0.1. 3100 yalnızca özel IP |
| P9 | İstemci sertifikasız `curl https://<B>:3100/health` | A | TLS hatası (mTLS reddi) |
| P10 | Geçerli sertifika, yanlış HMAC | A | 401 |
| P11 | Geçerli istek aynı nonce ile iki kez | A | ikincisi 401 (tekrar koruması) |
| P12 | Aynı `Idempotency-Key` ile iki credit | B→A | Coin **bir kez** yazılır |
| P13 | Limit üstü satış | test bayisi | red + uyarı |
| P14 | Dış tarama: `nmap -Pn <A genel IP>` | dış makine | yalnızca 80, 443, 7881, 7882/udp, 3478/udp, 5349. **3100 yok** |
| P15 | Genel DNS'te B'ye ait kayıt | dış makine | yok (finans alan adı A'nın IP'sine çıkar) |
| P16 | A'dan B veritabanına bağlantı denemesi | A | bağlantı reddi |
| P17 | `trlive_app` ile `DROP TABLE` / defterde `UPDATE` | A ve B | yetki hatası |

---

## Adım adım uygulama talimatı

Her aşama ayrı onayla başlar. Önceki aşama doğrulanmadan sonrakine geçilmez.

| Aşama | İş | Canlıya etkisi | Kim |
|---|---|---|---|
| **1** | Ek A çıktıları; kota doğrulama (6. bölüm); alan adı + Cloudflare; bütçe uyarısı | yok | siz (Oracle) + ben (değerlendirme) |
| **2** | Yedek şifreleme + geri yükleme provası | yok | ben (kod) + siz (anahtarı saklama) |
| **3** | PostgreSQL rol ayrımı (3. bölüm) | ~5 dk bakım | ben (kod + betik) + siz (çalıştırma) |
| **4** | Kod: finans modülünün ayrı servis olarak çalışabilmesi, `FINANCE_MODE`, iç API, mTLS + HMAC, outbox, limitler, B defteri, B yönetimi ve dört göz. Önce **tek sunucuda iki süreç** olarak; testler + yeni güvenlik testleri | yok (`local` modda yayınlanır) | ben |
| **5** | Ağ: özel subnet, route table, NAT ve Service Gateway, NSG'ler, Bastion. SSH 22'nin A'da kapatılması | yok (yalnızca ekleme; 22 en son) | siz (konsol) + ben (adım adım liste) |
| **6** | Sunucu B: kurulum betiği, PostgreSQL, finans servisi, sertifikalar | yok | ben (betik) + siz (çalıştırma) |
| **7** | 8. bölüm testleri (P1–P17) | yok | birlikte |
| **8** | Prova taşıma (üretim yedeğiyle, ayrı makinede) | yok | birlikte |
| **9** | Taşıma (5.2) + duman testleri + 24 saat izleme | finans ~10–15 dk | birlikte |
| **10** | Ödeme anahtarlarının yenilenmesi ve A'dan silinmesi; 30 gün sonra arşiv | yok | siz (PayTR / Google paneli) + ben |

**Benden bağımsız gereken kararlar:**
- Pay As You Go (6. bölüm sonucuna göre).
- Alan adı.
- B yönetimi için en az **iki** yönetici (dört göz kuralı).
- Bakım penceresi saati.
