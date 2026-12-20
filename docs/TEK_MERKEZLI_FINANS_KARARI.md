# TR Live — Tek Merkezli Finans ve Ortak Coin Ekonomisi: Tasarım ve Etki Analizi

Sürüm 3 (2026-12-19) · `docs/COK_ULKELI_FINANS_DENETIMI.md` (v2) üzerine **geçerli karar belgesi**
Durum etiketleri: **VAR** (kodda kanıtlı) · **YOK** · **DOĞRULANMADI** · **YAPILMADI**

> **Kapsam:** yalnız tasarım ve etki analizi.
> Kod, migration, fiyat, ödeme sağlayıcısı ve canlı finansal veri **değiştirilmedi.**
> Satır numaraları `backend/src/` altındadır.

---

## 0. Geçerli kararlar ve öncekilerle ilişkisi

| Karar | Durum | Bu belgede |
|---|---|---|
| **Tek merkezli ekonomi:** TR ve AZ aynı Coin/Elmas, hediye, maaş, ajans ve bayi kurallarını kullanır | **Geçerli (yeni)** | §1 |
| **G1 – Pazar** | **Yeniden yazıldı:** ticari pazar ilk aşamada her sipariş için `TR`; kullanıcının gerçek ülkesi ayrı ve kanıt temelli kaydedilir | §2 |
| **G2 – AZN fiyatlandırma** | **İlk aşamadan çıkarıldı**; gelecekte açılabilir (yalnız fiyat/ödeme katmanı) | §3, Ek-A |
| **G3 – Kur** (TCMB / CBA, kaynak-zaman-değer, sipariş anında sabit, sessiz eski kur yok, referans ≠ tahsilat kuru) | **Geçerli.** İlk aşamada yalnız raporlama ve USDT için gerekir | §6 |
| **G4 – Ters ibraz** (ekleme-yalnız ters kayıt, borç, negatif bakiye yok, mahsup, kısıtlama, ban, ilişkili cihaz yasağı, kazanılırsa geri alma) | **Geçerli, TR ve AZ için aynı** | §7 |
| G4-a – Cihaz | **Geçerli:** 365 gün geriye tarama; güçlü cihaz eşleşmesi olmadan otomatik cihaz yasağı yok | §7.5 |
| G5–G8 | **Kararlaştı (19.12.2026).** Ayrıntı: `docs/FINANCIAL_DECISIONS.md`. G5'in önceki "%10 / 120 gün" hâli İPTAL | §10 |
| v2 §E "TR/AZ pazar tablosu", §C.2 `coin_packages.market_code` | **Pasif.** Gelecek genişleme için saklanır | §3 |

---

## 1. Ortak Coin/Elmas defterinin bütünlüğü (kanıt)

| Kontrol | Sonuç | Kanıt |
|---|---|---|
| Hediye, maaş, ajans, bayi ve Fasulye kodunda ülke/bölge koşulu var mı? | **Yok** | `grep "country\|region"` boş: `modules/gifts/gifts.routes.js`, `wallet/payouts.service.js`, `payroll/*`, `dealers/dealers.service.js`, `agencies/*`, `wallet/usd_wallet.service.js` |
| Coin→Elmas oranı ülkeye göre değişiyor mu? | **Hayır.** Normal hediyede 1 Coin = 1 Elmas | `gifts.routes.js:305` (`creditOf`) |
| Maaş tablosu ülkeye göre mi? | **Hayır**, tek tablo | `host_pay_levels`, `host_pay_levels_video` (ülke sütunu yok) |
| Mutabakat ülkeye göre mi? | **Hayır** | `wallet/reconcile.service.js:6-11, 63-77` |
| "Bölge" alanı finansı etkiliyor mu? | **Hayır.** Yalnız ana sayfa sekmesi; TR ve AZ aynı sekmede (`uz`) | `shared/constants/regions.js:5,10-15`; `rooms/rooms.routes.js:20-22,77` |
| Bakiye tek alan mı, eksiye düşebiliyor mu? | Tek alan; eksiye düşemez | `migrations/004…sql:17` |

**Sonuç:** Ortak ekonomi için Coin/Elmas tarafında **hiçbir değişiklik gerekmez.**

**Kalıcı kural:** `wallet_transactions`, `activity_ledger`, `gift_transactions`, `usd_transactions` ve `dealer_transactions` tablolarına **ülke sütunu eklenmez.** Ülke bilgisi yalnız tahsilat katmanında (`payment_orders`, Play satın almaları) tutulur.

**Ortak işlem testi:** **YAPILMADI** (bu aşamada kod yazmak yasaktı). Senaryolar §9'da, uygulama PR-T'de.

---

## 2. G1 (yeniden): ticari pazar ile kullanıcı ülkesi ayrıdır

### 2.1 Sipariş anında değiştirilemez kayıt (`payment_orders` yeni sütunlar)

| Sütun | İlk aşama değeri | Kaynak |
|---|---|---|
| `market_code` | Her zaman `TR` | Sunucu sabiti; kullanıcıdan gelmez |
| `collection_currency` | `TRY` (PayTR, havale) veya `USDT` | Mevcut `currency` sütunuyla aynı anlam (`122…sql:20-21`) |
| `provider_country` | `TR` (PayTR, havale) | Adaptör sabiti |
| `customer_country` | Çözülen ülke (aşağıda) | Kanıt sırası |
| `customer_country_basis` | `provider_verified` / `store_verified` / `kyc` / `phone_verified` / `declared` / `unknown` | Hangi kanıtın kullanıldığı |
| `country_signals` JSONB | Tüm sinyaller (IP dahil) | Denetim için |
| `country_conflict` BOOL | Güçlü sinyaller çelişiyor mu? | Hesaplanır |
| `tax_rule_version` | Uygulanan vergi kuralının sürümü | Mali müşavirin belirlediği tablo |

Bu sütunlar INSERT anında yazılır. `db_roles.sql:117,151` uygulama rolüne yalnız `pay_data, status, note, paid_at, provider_ref, decided_by` sütunlarında UPDATE izni verdiği için yeni sütunlar **kendiliğinden değiştirilemez** olur. Bu gerçek PostgreSQL'de test edilecek.

Sağlayıcı komisyonu sipariş anında bilinmez. Sağlayıcı raporundan `provider_settlement_items.fee_minor` olarak ayrıca kaydedilir.

### 2.2 Kullanıcı ülkesini çözme sırası

| Sıra | Sinyal | Kodda durum |
|---|---|---|
| 1 | Ödeme kuruluşunun doğruladığı ülke (kart/fatura ülkesi) | **DOĞRULANMADI.** PayTR geri bildiriminde böyle bir alan kodda okunmuyor (`pay.routes.js:72-90`) |
| 2 | Mağaza ülkesi (sunucu tarafından doğrulanmış) | **Kodda yok ama mümkün.** Google `ProductPurchase.regionCode` alanını belgeliyor ([Google](https://developers.google.com/android-publisher/api-ref/rest/v3/purchases.products)). Kod bu yanıttan yalnız `orderId` ve `quantity` okuyor (`play_billing.service.js:50,55`) |
| 3 | KYC / ikamet | **KISMİ.** `users.kyc_status` var (`006…sql:100`), ama ikamet ülkesi alanı yok |
| 4 | Doğrulanmış telefon ülke kodu (+90 / +994) | **VAR** (`users.phone`, `phone_verified_at`: `035…sql:2`, `068…sql:4`) |
| 5 | Kullanıcı beyanı | **VAR** (`users.country_code`, `me.routes.js:119-123`), en zayıf sinyal |
| — | IP ülkesi | **Yalnız risk sinyali.** Kodda IP→ülke kütüphanesi yok |
| — | `X-Play-Country` başlığı | **İstemci bildiriyor** (`billing_choice.rules.js:16`). Doğrulanmış mağaza ülkesi sayılmaz; yalnız kanal seçiminde kullanılır |

### 2.3 Çelişki

- Tek ekonomide fiyat ülkeye göre değişmediği için çelişki **Coin miktarını etkilemez.** Yalnız vergi ve hukuki raporlamayı etkiler.
- **Tasarım:** `country_conflict = true` olan sipariş panelde "ülke incelemesi" kuyruğuna düşer. Coin yazımı **durdurulmaz.**
- **G1-a KARARLAŞTI (owner, 19.12.2026):** "Ülke çelişkisinde Coin yüklemesi durmasın." Çelişkili sipariş yalnız inceleme kuyruğuna düşer.

---

## 3. G2: ilk aşamada pasif, gelecekte yalnız fiyat/ödeme katmanında açılır

- İlk aşamada `coin_packages` değişmez. Kullanıcı paketleri bugünkü gibi TRY'dir (`payments.service.js:90,140`). AZ kullanıcısı aynı paketleri görür.
- **Gelecek açılış yolu (Coin/Elmas'a dokunmadan):**
  1. `coin_packages.market_code` ve `price_currency` eklenir.
  2. Sipariş `market_code` değeri `TR` sabitinden pazar kuralına geçer.
  3. Pazara özel tahsilat adaptörü eklenir.
- Coin miktarı, hediye fiyatı, Elmas oranı ve maaş tablosu **değişmez.**
- AZN fiyat analizi gelecekte kullanılmak üzere Ek-A'da saklanmıştır.

---

## 4. Türkiye merkezli kanallarla Azerbaycan kullanıcısından tahsilat

| Kanal | Teknik | Sözleşme / mevzuat | Durum |
|---|---|---|---|
| **PayTR** (kart) | Kod TL gönderir (`providers.js:37`). AZ kullanıcının kartından TL çekilir; kur dönüşümünü ve komisyonu kartı veren banka yapar | Yabancı kart kabulüne dair PayTR'nin herkese açık resmî belgesi **bulunamadı** ([paytr.com](https://www.paytr.com/en)) | **DOĞRULANMADI.** PayTR'den yazılı teyit şart |
| **Google Play** | AZ kullanıcı AZ mağazasından yerel fiyatla öder; tahsilatı Google yapar | Azerbaycan, Google'ın vergi dahil fiyat listesinde ([Google](https://support.google.com/googleplay/android-developer/answer/138000)). Google'ın AZ için satıcı (merchant of record) ve KDV ödeyici olup olmadığı **DOĞRULANMADI** ([vergi sayfası](https://support.google.com/googleplay/answer/2850368)) | En temiz kanal; `regionCode` ile ülke doğrulanabilir |
| **Havale** | Yurt dışından TL veya döviz SWIFT; manuel onay (`payments_admin.routes.js:71`) | Banka uyum (AML) süreçleri | Teknik olarak mümkün; maliyetli |
| **USDT TRC20** | Sınırsız (`payments.service.js:328`) | **Hukuki risk:** TCMB'nin 2021 tarihli *Ödemelerde Kripto Varlıkların Kullanılmamasına Dair Yönetmelik*'i Türkiye'de ödemelerde kripto varlık kullanımını yasaklıyor. Bu risk **mevcut TR kanalı için de** geçerli | **Avukat görüşü öncelikli** |
| **TR bayisi → AZ kullanıcı** | Bayi parayı platform dışında alır, Coin'i platformda yükler (`dealers.service.js:25-45`) | Sınır ötesi tahsilatı bayi yapıyor: aracılık ve vergi riski | **DOĞRULANMADI** |

**Önemli:** Türkiye'de tahsilat yapılması, AZ'deki kullanıcının hukuki ve vergisel konumunun Türkiye'deki gibi olduğu anlamına gelmez. Her başlık ayrıca teyit edilir (§5).

---

## 5. Gereksinim bayrakları (ayrı ayrı)

| Başlık | Türkiye kullanıcısı | Azerbaycan kullanıcısı |
|---|---|---|
| **Vergi** | KDV ve e-fatura/e-arşiv; mali müşavir teyidi | TR'den AZ tüketicisine dijital hizmet satışında AZ KDV'si (ƏDV) yükümlülüğü **DOĞRULANMADI**; Play'de Google'ın rolü **DOĞRULANMADI** |
| **Tüketici mevzuatı** | 6502 sayılı Kanun ve Mesafeli Sözleşmeler Yönetmeliği (anında ifa edilen dijital içerikte cayma hakkı istisnası, açık onay şartı) | AZ tüketici mevzuatının uygulanıp uygulanmadığı **DOĞRULANMADI** |
| **Ödeme lisansı** | Tahsilat lisanslı kuruluş (PayTR) üzerinden; TR Live lisans sahibi değil (6493 sayılı Kanun) | AZ mevzuatının TR kuruluşu üzerinden yapılan tahsilata etkisi **DOĞRULANMADI** |
| **Kripto** | TCMB 2021 yönetmeliği: **yüksek risk** | AZ kuralları **DOĞRULANMADI** |
| **Mağaza (Google)** | Uygulama içi dijital ürün Play Faturalandırma ile satılır; harici ödeme yalnız izinli program ve ülkede (`billing_choice.rules.js:26`) | Aynı; AZ'nin alternatif faturalandırma kapsamı **DOĞRULANMADI** |
| **Mağaza (Apple)** | iOS ödeme kodu yok; açılırsa uygulama içi satın alma zorunlu | Aynı |
| **Yayıncı hakedişi** | Stopaj, fatura ve serbest meslek durumu | AZ'deki yayıncıya TR'den ödeme: vergi ve sınır ötesi transfer **DOĞRULANMADI** |

---

## 6. Ülke bazlı raporlama (Coin ekonomisinden bağımsız)

- **Kaynak:** yalnız tahsilat katmanı: `payment_orders` anlık görüntüsü, `payment_reversals`, sağlayıcı raporları.
- **Boyutlar:** dönem × `customer_country` (+ `basis`) × kanal × sağlayıcı × `collection_currency`.
- **Para birimleri toplanmaz.** TRY karşılığı sütunu G3 kurlarıyla ayrı verilir (kur kimliği ve değeri satırda).
- **Play satırları:** `play_purchases` fiyat ve para birimi tutmuyor (`125…sql:9-21`). Tutarlar Play kazanç raporundan içe aktarılır; o zamana kadar yalnız adet ve ülke gösterilir.
- **Coin tarafı:** hediye ve maaş raporları ülke kırılımı **olmadan** kalır. Gerekirse rapor anında `users.country_code` ile "beyan edilen ülke" etiketiyle gösterilir; defterlere yazılmaz.
- **G3'ün ilk aşamadaki kullanımı:**
  - TRY dışı raporlama kurları (USD, EUR, AZN);
  - USDT siparişlerinde varlık kuru (bugün tek ayar `payUsdtRateKurus`, `admin_agencies.routes.js:203`).
  - Kur yoksa ilgili rapor satırı "kur yok" görünür. USDT siparişi açılmaz; TRY siparişi etkilenmez.

---

## 7. G4: ters ibraz, borç, ban (TR ve AZ için aynı)

### 7.1 Mevcut koddaki karşılıklar ve boşluklar

| Gereksinim | Kodda | Kanıt |
|---|---|---|
| Hesap banı | **VAR** | `users.account_status IN ('active','banned','deleted')` (`004…sql:23`) |
| İlişkili cihaz yasağı | **YOK** | Yalnız `user_sessions.device_id` var (`027…sql:14,31`) ve bu değeri **istemci bildiriyor**. IP engeli var (`firewall_blocks`, `005…sql:101-108`) |
| Negatif bakiye yasağı | **VAR** | `004…sql:17` |
| Borç kaydı ve mahsup | **YOK** | Play iadesi bakiye kadar alıyor, kalanını kaybediyor (`play_billing.service.js:143`) |
| Satın alma / hediye kısıtı | **YOK** | `createOrder`, hediye gönderme ve `requestWithdrawal` (`usd_wallet.service.js:205`) yalnız hesap durumuna bakıyor |
| Kısmi iade tavanı | **YOK** | İade durumu yok (`122…sql:23`) |

### 7.2 Durum makinesi

Sipariş (`payment_orders.status`, izinli sütun):

```
created ─► paid ─► refund_pending ─► refunded | partially_refunded ─► (yeni kısmi iade) …
             │
             └─► disputed ─► chargeback_lost ─► chargeback_won   (ikinci sunum / tahkim kazanıldı)
                        └──► chargeback_won
```

İtiraz kaydı (`payment_disputes`, ayrı tablo):

| Geçiş | Tetikleyen | Coin / hesap etkisi |
|---|---|---|
| → `opened` | Sağlayıcı bildirimi veya owner | Geçici **satın alma + hediye gönderme** kısıtı; ilgili hediyelerde Elmas blokajı. Coin hareketi yok |
| `opened` → `won` | Sağlayıcı | Kısıt ve blokaj kalkar |
| `opened` → `lost` | Sağlayıcı (doğrulanmış) | Ters kayıt: harcanmamış Coin iptal edilir, harcanmış kısım borç olur; **hesap banı + ilişkili cihaz yasağı** |
| `lost` → `won` | Sağlayıcı (ikinci sunum) | Borç `cancelled`, alınan Coin geri yazılır (artı satır), ban ve cihaz yasağı kalkar, blokaj çözülür |

Her geçiş `payment_dispute_events` tablosuna eklenir. Durum geriye yalnız tanımlı geçişlerle döner.

### 7.3 Tekrar ve tavan korumaları

| Risk | Koruma |
|---|---|
| Aynı itiraz bildirimi birden çok kez geliyor | `payment_disputes UNIQUE(provider, provider_dispute_id)`; olaylar `UNIQUE(provider, provider_event_id)` |
| Aynı kayıp iki borç üretiyor | `payment_reversals UNIQUE(dispute_id, kind)`; `coin_debts UNIQUE(reversal_id)`; `dispute_impacts UNIQUE(dispute_id, party_type, party_id, unit)` |
| Kısmi iadeler sipariş tutarını aşıyor | `payment_reversals` ekleme tetikleyicisi sipariş satırını `FOR UPDATE` kilitler ve `Σ amount_minor + yeni ≤ order.amount_minor` koşulunu denetler. Servis aynı kontrolü yapar; tetikleyici ikinci kilittir |
| İade sonrası ters ibraz | Ters ibraz tutarı `≤ amount_minor − Σ iade` |
| Coin iki kez geri alınıyor | Hedef Coin = verilen Coin × tutar / sipariş tutarı (aşağı yuvarlanır), önceki geri alımlar düşülür |
| Kilitlenme (deadlock) | Sabit sıra: `payment_orders` → `users` (id sırasıyla) → `dealer_accounts` → borç satırları. Mevcut `fulfillOrder` sırasıyla uyumlu (`payments.service.js:209,257`) |

### 7.4 Harcanmış Coin'in izi ve taraf etkileri

- **İz kuralı:** Coin birbirinin yerine geçebildiği için harcanan kısım, ödeme anından sonraki harcamalardan **ilk giren ilk çıkar** sırasıyla belirlenir. Kural deterministiktir ve kaydedilir.
- **Kullanıcı:**
  - Bakiyeden alınabilen kadar eksi satır (`payment_reversal`).
  - Kalan kısım `coin_debts` kaydı olur. Bakiye eksiye düşmez.
  - **Mahsup:** sonraki **yüklemelerde** (`web_topup`, Play, `dealer_credit`) aynı transaction'da yükleme tam yazılır, ardından eksi `debt_offset` satırı yazılır.
  - Banlı hesapta mahsup olmaz; borç alacak olarak raporlanır.
- **Yayıncı:**
  - Elmas **otomatik silinmez.**
  - İlgili hediyeler blokajdayken maaş kapanışına girmez (`payouts.service.js:129` sorgusu blokajı hariç tutacak).
  - Kayıpta varsayılan karar "serbest bırak, zararı platform üstlenir".
  - Eksi Elmas yalnız owner 2FA + gerekçeyle yazılır (örneğin işbirliği tespiti, `salary_loop_guard`).
- **Ajans:** komisyon yayıncı Elmasından hesaplanır.
  - Dönem kapanmamışsa blokaj yeterlidir, ayrı borç yok.
  - Kapanmışsa ve owner sorumlu tutarsa yalnız o Elmaslara düşen komisyon kadar `usd_debts` yazılır (tek `dispute_impacts` satırı).
- **Bayi:**
  - Bayinin kendi stok siparişi geri alınırsa stok düşülür; yetmezse bayi borcu oluşur ve yeni satış durdurulur.
  - Bayiden Coin almış kullanıcılara dokunulmaz.
- **Mükerrer borç yok:** her etki `dispute_impacts` içinde tek satırdır. Aynı Coin hem kullanıcıya hem yayıncıya borç olarak yazılmaz.

### 7.5 İlişkili cihaz yasağı tasarımı

- `device_bans(device_hash, source_dispute_id, status, created_by, lifted_by, created_at)`, ekleme-yalnız olay günlüğüyle.
- **Kapsam (G4-a):** banlanan hesabın son **365 gün** içinde kullandığı cihazlar (`user_sessions`) taranır.
- **Güçlü cihaz eşleşmesi olmadan otomatik yasak yok.** `device_id` istemciden geldiği için güçlü sayılmaz; ilk aşamada tarama yalnız elle inceleme listesi üretir, yasağı yetkili kişi koyar.
- Otomatik yasak ancak güçlü cihaz kanıtı (örneğin Play Integrity) kodlanıp test edildikten sonra açılabilir (ayrı bağımlılık).
- 365 günlük tarama için oturum kayıtlarının saklama süresi doğrulanmalı (`docs/OPEN_RISKS.md` R-09).
- **Kazanılırsa:** cihaz yasakları `lifted` olur.

### 7.6 Mutabakat gereksinimleri

- **Günlük:**
  - açık borç toplamı;
  - kısmi iade toplamı ≤ sipariş tutarı (ihlal sayısı 0 olmalı);
  - itiraz ↔ sağlayıcı raporu;
  - blokajdaki Elmas toplamı.
- Ana mutabakat eşitliği bozulmaz: her Coin hareketi yine `wallet_transactions` satırıdır, borçlar bakiyeye girmez.

---

## 8. Etki analizi (gelecek PR'lar ne değiştirir)

| Bileşen | Değişiklik | Risk |
|---|---|---|
| `payments.service.js` `createOrder` / `fulfillOrder` | Sipariş anlık görüntü alanları; Coin miktarı ve akış aynı | Düşük |
| `play_billing.service.js` | `regionCode` okuma; iadede kalan tutarı borca yazma (bugün kayboluyor) | Orta (davranış değişir) |
| `gifts.routes.js`, `createOrder`, `requestWithdrawal`, oturum açma | Kısıt, ban ve cihaz yasağı kontrolü | Orta |
| `payouts.service.js` dönem kapanışı | Blokajdaki hediyeleri hariç tutma | Orta (maaş hesabı) |
| `deploy/oracle/db_roles.sql` | Yeni ekleme-yalnız tablolar | Düşük |
| **Değişmeyenler** | Hediye fiyatları, Coin/Elmas oranı, maaş tablosu, ajans ve bayi kuralları, mutabakat formülü | — |

---

## 9. TR + AZ ortak işlem test planı (YAPILMADI, PR-T)

| # | Senaryo | Beklenen |
|---|---|---|
| T1 | AZ kullanıcı → TR yayıncıya hediye | 1 Coin = 1 Elmas; mutabakat farkı 0 |
| T2 | TR kullanıcı → AZ yayıncıya hediye | Aynı |
| T3 | TR ajansındaki AZ yayıncının dönem kapanışı | Aynı maaş tablosu; Fasulye defteri tekil (`UNIQUE(type, ref_id)`) |
| T4 | TR bayisi → AZ kullanıcıya satış | `dealer_credit`; bayi stoğu düşer |
| T5 | AZ kullanıcı Play satın alması (`regionCode` = AZ) | `market_code` = TR, `customer_country` = AZ, `basis` = `store_verified` |
| T6 | Beyan TR, telefon +994 | `customer_country` = AZ (`phone_verified`), `country_conflict` = true, Coin yazılır |
| T7 | AZ kullanıcıda ters ibraz kaybı | TR kullanıcısıyla birebir aynı yaptırım ve borç |
| T8 | Uygulama rolüyle sipariş anlık görüntü sütununu güncelleme | İzin hatası |
| T9 | Ülke raporu | TRY ve USDT ayrı; Coin raporlarında ülke sütunu yok |

---

## 10. Açık kararlar

- ~~G1-a~~ **Karar verildi:** Coin yüklemesi durmaz, yalnız inceleme kuyruğu (§2.3).
- ~~G4-a~~ **Karar verildi:** 365 gün tarama, güçlü eşleşme olmadan otomatik yasak yok (§7.5).
- ~~G5–G8~~ **Karar verildi (19.12.2026):** `docs/FINANCIAL_DECISIONS.md`. G5: sabit iade rezervi yok; önceki %10 / 120 gün önerisi İPTAL.
- **Hukuki öncelik:** USDT kanalı (TCMB 2021 yönetmeliği) ve PayTR yabancı kart teyidi.

---

## 11. Güncellenmiş PR sırası

> G5–G8 sonrası güncel sıra: `docs/FINANCIAL_REMEDIATION_PLAN.md` (bu tablonun yerini alır).

| PR | İçerik | Ön koşul |
|---|---|---|
| PR-1 | Fasulye ve bayi stok mutabakatı (salt okunur) — **KODLANDI, yerel PostgreSQL'de test edildi, canlıda çalışmadı** (migration 150) | — |
| PR-2 | IBAN/hesap maskeleme (log + panel) | — |
| PR-3 | Sipariş anlık görüntü sütunları (§2.1), `NOT VALID` kısıtlar, `fx_rates` (G3) | — |
| PR-4 | Play `regionCode` okuma + ülke çözümleyici + ülke raporu | PR-3 |
| PR-5 | Adaptör kayıt defteri (PayTR, USDT ve havale davranış değişmeden) | PR-3 |
| PR-6 | G4: itiraz durum makinesi, ters kayıt, borç/mahsup, kısıt, ban, 365 gün cihaz taraması (elle inceleme), itiraz bazlı blokaj | PR-3, PR-5 |
| PR-T | TR + AZ ortak işlem testleri (§9) | PR-3, PR-4, PR-6 |
| PR-7 | Gölge çift taraflı defter | PR-6 |
| Gelecek | AZN paketleri / yerel ödeme kanalı (G2) | Yönetim kararı + sözleşme |

---

## Ek-A. Gelecek AZN fiyatlandırması için analiz (uygulanmayacak)

> **DÜZELTME (19.12.2026):** Bu ekteki "en kötü durum marjı" hesabı **hatalıdır**. Ajans primi, zaten primi içeren
> Elmas/$ oranının üstüne bir kez daha (%26) eklenmişti. Koddaki formülle (`paytable.rules.js:172-184`) 43 TL/$'da en kötü
> durum marjı perakende web ≈ %+17, bayi ≈ %+6, Play ≈ %+3'tür. Aşağıdaki AZN oran tablosu da bu yüzden geçersizdir ve
> AZN fiyatlandırması açılırsa yeniden hesaplanmalıdır. Doğru hesap: `docs/USD_REFERANSLI_FINANS.md` §5.

**Varsayımlar:**
- 1 $ = 43 TL (`docs/MAAS_COIN_CIZELGESI.md`'nin Kasım 2026 sürümüyle aynı; güncel sürüm 51 TL kullanır).
- 1 $ = 1,70 AZN (CBA resmî kuru, uygulamada canlıdan alınmalı).
- KDV: TR %20, AZ %18. Mali müşavir teyidi gerekir.
- Sağlayıcı komisyonu bilinmiyor; %2 / %3,5 / %5 senaryoları, Play için %15.
- En kötü durum: satın alınan Coin'in tamamı, en yüksek $/Elmas seviyesindeki yayıncılara hediye edilip maaşa dönüşür, üstüne %26 ajans primi ödenir. Ortalama durum çok daha iyidir; belgeye göre ortalama dönüş ≈ %55.

**Önemli bulgu (bugünkü TR ekonomisi):**
- 7.000 Coin = 42,99 TL paketiyle (`migrations/024…sql:16`; canlı fiyat panelden değişmiş olabilir, **DOĞRULANMADI**):

| Maaş tablosu | En kötü durum marjı (KDV ve %2–3,5 komisyon sonrası) |
|---|---|
| Bugünkü (≈ 10.600 Elmas / 1 $) | **%−2 ile %−4** (zarar) |
| Kasım 2026 önerisi (≈ 13.750 Elmas / 1 $) | **%+19 ile %+21** |

- Bu sonuç Kasım 2026 önerisindeki "%67–78 geri dönüş" uyarısını vergi dahil hesapla doğruluyor (güncel ölçü:
  `MAAS_COIN_CIZELGESI.md` §2, net gelire göre %86–99).
- **Tutarsızlık:** yedek bayi listesinde 1.000.000 Coin = 7.500 TL (`payments/dealer_packages.js:13`, ≈ 133 Coin/TL). Bu, perakende paketten (≈ 163 Coin/TL) ve belgedeki 192 Coin/TL'den farklı. Canlı değerler panelden okunmalı.

**Gelecek AZN için Coin/AZN oranı** (en kötü durumda %20 marj hedefi):

| Komisyon | Bugünkü maaş tablosu | Önerilen maaş tablosu |
|---|---|---|
| %2 | ≈ 3.260 | ≈ 4.220 |
| %3,5 | ≈ 3.180 | ≈ 4.130 |
| %5 | ≈ 3.110 | ≈ 4.030 |
| %15 (Play) | ≈ 2.610 | ≈ 3.390 |

Karşılaştırma: TR fiyatının dolar paritesi ≈ 4.120 Coin/AZN.
- Önerilen maaş tablosuyla, TR paritesi en kötü durumda bile ≈ %20 marj bırakıyor.
- Bugünkü tabloyla aynı marj için AZ fiyatının ≈ %23–30 daha pahalı olması gerekirdi.
- **Öneri:** AZN paketleri açılmadan önce maaş tablosu kararı verilmeli. Fiyatlar yuvarlak AZN noktalarında (1,99 / 4,99 / 9,99 …) sabitlenmeli, Coin miktarı bu orana göre ayarlanmalı. **Yönetim onayı olmadan uygulanmaz.**
