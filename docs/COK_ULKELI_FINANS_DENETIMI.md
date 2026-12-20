# TR Live — Çok Ülkeli Finans Mimarisi (Türkiye + Azerbaycan): Düzeltilmiş Tasarım ve İkinci Denetim

> **Not (2026-12-19):** Geçerli yönetim kararları: G1–G8 tek rapor `docs/FINANCIAL_DECISIONS.md`; tek merkezli ekonomi tasarımı `docs/TEK_MERKEZLI_FINANS_KARARI.md` (v3); PR sırası `docs/FINANCIAL_REMEDIATION_PLAN.md`; açık riskler `docs/OPEN_RISKS.md`. Aşağıdaki G bölümündeki karar listesi artık **kararlaştırılmıştır** (madde 5 dahil: sabit iade rezervi yok, önceki %10 / 120 gün önerisi İPTAL). Bu belgedeki §E pazar tablosu ve AZN paket önerileri ilk aşamada **pasiftir**.

Sürüm: 2 (2026-12-19) · Önceki sürüm: commit `ffaee2c` (bu belge onun yerini alır) · Kod tabanı: `ccr-80e047e0-denetim`

> **Kapsam:** yalnız denetim ve mimari tasarım.
> Kod, migration, yapılandırma, canlı veritabanı, sunucu, sağlayıcı hesabı ve para hareketi **değiştirilmedi.**
> Satır numaraları bu dalın bugünkü hâline göredir; yollar `backend/src/` altındadır.
> Durum etiketleri: **VAR** (kodda kanıtlı) · **KISMİ** · **YOK** · **DOĞRULANMADI**

---

## A. Önceki raporda doğru olanlar

| # | Tespit | Kanıt |
|---|---|---|
| A1 | Coin bakiyesi tek alandır: `users.coins`, eksiye düşemez | `migrations/004_profile_wip_agency.sql:17` `CHECK (coins >= 0 AND diamonds >= 0)` |
| A2 | Sipariş para birimi yalnız `TRY`/`USDT`, sağlayıcı yalnız `paytr`/`usdt_trc20`/`bank`, iade durumu yok | `migrations/122_payment_orders.sql:21-23` |
| A3 | Kullanıcı paketleri TL'ye sabit | `modules/payments/payments.service.js:90` ve `:140` (`currency = 'TRY'`) |
| A4 | Kur tek ayar değeri, geçmişi yok | `payUsdtRateKurus`: `modules/admin/admin_agencies.routes.js:203`, `admin_security.routes.js:304` |
| A5 | Sipariş tamamlama tekrar korumalı | `fulfillOrder` satırı `FOR UPDATE` kilitler; `paid` ise `{already:true}` döner (`payments.service.js:208-216`) |
| A6 | PayTR geri bildirimi imzalı, sabit zamanlı karşılaştırma | `paytrCallbackValid` → `crypto.timingSafeEqual` (`payments.rules.js:113-117`); kullanım `pay.routes.js:75` |
| A7 | Çekimde hesap bilgisi serbest metin, tek kapı telefon doğrulaması | `usd_wallet.service.js:211-213` (`phone_verified_at`), `:222` (`account` düz metin) |
| A8 | Finans tablolarında güncelleme yalnız izinli sütunlarda | `deploy/oracle/db_roles.sql:105-152` (sütun bazlı `@update` listesi), `:121,131` (silme yasağı) |
| A9 | Owner 2FA + `trlive_minter` kapısı | migration 128-130 (`finance_guard`) |
| A10 | Yalnız Google Play iadesinde Coin geri alınıyor | `play_billing.service.js:138-158` |

---

## B. Düzeltilmesi gereken teknik ve finansal hatalar

| # | Önceki raporda | Gerçek durum (kanıt) | Düzeltme |
|---|---|---|---|
| B1 | `gc_wallet_tx` bir Coin defteri olarak sayıldı | Bakiye defteri **değil**. Sağlayıcı isteklerinin tekrar/çakışma kaydıdır. Coin `activity_coins.applyOn` ile hareket eder (`users.coins` + `activity_ledger` + `financial_audit_logs`, `activity_coins.service.js:40-75`). `gc_wallet_tx` yalnız `ledger_tx_id` ile ona bağlanır (`game_center/wallet_gateway/core.js:3,181-185`). Mutabakat onu doğru biçimde hesaba katmaz (`wallet/reconcile.service.js:63-77`) | §1'de üç katman ayrı tanımlandı |
| B2 | "Ajans komisyonu: `agency_commissions` VAR" | Tablo var (`migrations/004…sql`) ama **hiçbir kod satır yazmıyor** (`grep "INSERT INTO agency_commissions"` boş). Gerçek yol: `agency_statements` (`006…sql:189`) → `STATEMENTS.agency` → `creditUsd` (`usd_wallet.service.js:95-100`) | Ajans komisyonu "VAR, `agency_statements` + `usd_transactions` üzerinden" olarak düzeltildi; `agency_commissions` ölü tablo |
| B3 | "Tek merkezli günlük mutabakat VAR" | **KISMİ.** Yalnız `users.coins` ve `users.diamonds` doğrulanıyor. **Bayi stoğu** (`dealer_accounts.coin_balance`) ve **Fasulye** (`users.usd_cents`) günlük mutabakatta yok. `usd_wallet.service.js:376` yalnız toplamı gösterir | §1.4 ve PR-1 |
| B4 | USDT, para birimleri tablosunda TRY ile aynı sütunda gösterildi; CHECK listesine `USDT` eklenmesi önerildi | USDT fiat para birimi değildir. Dijital varlıktır ve bir ağ üzerinde (TRON/TRC20) taşınır | §2: para birimi / varlık / ağ / ödeme yöntemi ayrıldı |
| B5 | "`country_code` NULL = TR" önerildi | Belirsiz ve yanlış: eski bir kayıt TR dışı bir kullanıcıya ait olabilir | §3: `NOT VALID` kısıtı. Eski satır "bilinmiyor" kalır, yeni satırda zorunlu |
| B6 | Siparişe yalnız `fx_rate_id` yazılması önerildi | Yetersiz. Kur satırı sonradan düzeltilirse sipariş anındaki değer kaybolur | Kur **değeri** de siparişe kopyalanır (§C.2) |
| B7 | Tek `ledger_entries` tablosu, tek tutar havuzu | Farklı birimler (Coin, Elmas, Fasulye, TRY, AZN) aynı havuzda denkleştirilemez | §7: her fiş tek birim; birimler arası köprü "takas hesabı" ile |
| B8 | "Tam IBAN şifreli saklanır" (anahtar yönetimi yok) | Kodda alan şifreleme yardımcı kodu **yok** (`createCipheriv` hiçbir yerde geçmiyor). Log maskeleme listesi `iban`/`account` içermiyor (`infrastructure/observability/log.js:19`) | §5: anahtar sürümü, kör indeks, maskeleme |
| B9 | Toplu ödeme "tahsilat adaptörünün payout yeteneği" | Tahsilat ve ödeme (payout) farklı sözleşme ve lisans konularıdır | Ayrı `payout` adaptör ailesi (§6.3) |
| B10 | Rezerv "her siparişten % ayrılır" | Belirsiz. Gerçek para bakiyede değil, şirket banka hesabındadır | Rezerv yalnız muhasebe hesabı olarak tasarlandı (§7); oran owner kararı |
| B11 | Bayi defteri ayrıntısız geçildi | `dealer_transactions.coin_amount` **işaretsiz** (tür belirliyor), `balance_after` yok (`002…sql:10`); `status` güncellenebilir (`db_roles.sql:148`) | Bayi mutabakatı `type` → işaret eşlemesiyle (§1.4) |
| B12 | Play iadesi "VAR" | **KISMİ.** Geri alma mevcut bakiyeyle sınırlı (`play_billing.service.js:143`); kalan tutar hiçbir yere borç olarak yazılmıyor; harcanmış Coin'in hediye/maaş etkisi izlenmiyor | §4 borç ve blokaj modeli |
| B13 | Play satın almalarının para birimi belirtilmedi | `play_purchases` fiyat ve para birimi **tutmuyor** (`125_play_billing.sql:9-21`); fiyatı Google belirliyor | Ülke raporunda Play satırları "tutar: Play raporundan" olarak ayrılır |

---

## 1. Coin kayıt zinciri (kanıtlı)

### 1.1 Katmanlar

| Katman | Tablo | Rol | Bakiye mi? |
|---|---|---|---|
| Bakiye | `users.coins`, `users.diamonds` | Tek gerçek bakiye | **Evet** |
| Bakiye | `users.usd_cents` (Fasulye) | Maaş/hakediş bakiyesi (Coin değil) | **Evet** (ayrı birim) |
| Bakiye | `dealer_accounts.coin_balance` | Bayi stoğu; kullanıcıya geçmemiş Coin | **Evet** (ayrı hesap) |
| Defter | `wallet_transactions` | Coin/Elmas hareketleri, işaretli | Hayır |
| Defter | `activity_ledger` | Oyun turu Coin hareketleri, işaretli, `balance_after` var | Hayır |
| Defter | `usd_transactions` | Fasulye hareketleri, `balance_after` var, `UNIQUE(type, ref_id)` (`075…sql:27`) | Hayır |
| Defter | `dealer_transactions` | Bayi stok hareketleri (işaretsiz + tür) | Hayır |
| Protokol | `gc_wallet_tx` | Sağlayıcı isteği tekrar/çakışma kaydı → `ledger_tx_id` | Hayır |
| Protokol | `payment_orders`, `payment_events`, `play_purchases` | Tahsilat durumu ve ham geri bildirimler | Hayır |
| Denetim | `financial_audit_logs` | Her harekette önce/sonra bakiyesi | Hayır |

### 1.2 Coin'i değiştiren servisler

`UPDATE users SET coins` 22 dosyada geçiyor (aynı commit'te `grep` ile tarandı). Her biri aynı transaction'da **bir** deftere yazar:

- **`wallet_transactions`'a yazanlar:**
  - satın alma: `payments.service.js:260-263` (`web_topup`), `play_billing.service.js:115`
  - bayi satışı: `dealers.service.js:28-31`, `:66-69` (`dealer_credit`)
  - hediye: `gifts.routes.js:181,335,340`
  - Fasulye→Coin: `usd_wallet.service.js:336`
  - yönetici: `admin_coins.routes.js:30`
  - mağaza, oda, roket, aile, CP, check-in, WIP, guardian, sohbet, haftalık etkinlik, şans kesesi
  - Play iadesi: `play_billing.service.js:145-149`
- **`activity_ledger`'a yazan:** yalnız `activity_coins.applyOn` (`activity_coins.service.js:62-68`). Game Center geçidi de buradan geçer.

### 1.3 Aynı hareket iki defterde mi?

- **Hayır.** `applyOn` açıkça `wallet_transactions`'a yazmaz (`activity_coins.service.js:36-38` açıklama, `:64` sorgu).
- `gc_wallet_tx` bakiye toplamına girmez.
- Mutabakat eşitliği (`reconcile.service.js:6-11`):
  `Δusers.coins = Δ(Σ wallet_transactions.coin_amount) + Δ(Σ activity_ledger.amount)`
- Elmas için: `Δusers.diamonds = Δ(Σ wallet_transactions.diamond_amount)`.

### 1.4 Eksik mutabakat (tasarım; kod yok)

1. **Fasulye:** kullanıcı başına `users.usd_cents − taban = Σ usd_transactions.amount_cents − taban`, ayrıca her satırda `balance_after` zinciri.
2. **Bayi stoğu:** `coin_balance` farkı ile `dealer_transactions` toplamı karşılaştırılır. Tür→işaret eşlemesi:
   - artı: `stock_purchase`, `bonus`, `promo`, `admin_topup`
   - eksi: `sale` (`status <> 'refunded'`)
   - Kesin tür listesi PR-1'de kod taranarak çıkarılır; buradaki liste **DOĞRULANMADI**.
3. **Sistem geneli Coin denkliği (günlük rapor):**
   `Σ users.coins + Σ dealer coin_balance = toplam ihraç − toplam yakılan`
   Fiş türetilmeden önce yalnız rapor olarak tutulur.

**İkinci Coin ekonomisi, yeni cüzdan veya yeni bakiye alanı önerilmiyor.**

---

## 2. Para birimi ve ödeme varlığı

### 2.1 Kavramlar

| Kavram | Değerler | Not |
|---|---|---|
| **Fiat para birimi** (ISO 4217) | `TRY`, `AZN`, `USD`, `EUR` | Fiyat listesi ve muhasebe birimi |
| **Dijital varlık** | `USDT` | Para birimi değildir |
| **Ağ** | `TRON` (TRC20) | Bugün tek ağ: `runUsdtWatcher` (`payments.service.js:328`) |
| **Ödeme yöntemi** | `card`, `bank_transfer`, `crypto`, `carrier_billing`, `store_iap` | Kullanıcının nasıl ödediği |
| **Sağlayıcı** | `paytr`, `usdt_trc20` (zincir izleme), `bank`, `google_play`, ileride AZ sağlayıcısı | Kim tahsil ediyor |

### 2.2 En küçük birim ve hassasiyet

| Birim | En küçük birim | Ondalık | Saklama |
|---|---|---|---|
| TRY | kuruş | 2 | BIGINT |
| AZN | qəpik | 2 | BIGINT |
| USD | cent | 2 | BIGINT |
| EUR | cent | 2 | BIGINT |
| USDT (TRC20) | 10⁻⁶ | 6 | BIGINT. Bugün de `amount_minor` mikro birimde (`122…sql:20`) |
| Coin, Elmas | 1 | 0 | BIGINT |
| Fasulye | 1/100 (sent) | 2 | BIGINT (`usd_cents`) |

- Kur `NUMERIC(20,10)` olarak tutulur ve yalnız dönüşüm anında kullanılır.
- Sonuç her zaman en küçük birime **aşağı** yuvarlanır, yöntem kayıtlıdır. Kayan nokta kullanılmaz.

### 2.3 Geçmiş TRY siparişleri

- `payment_orders.currency` sütunu **anlamını korur**: `amount_minor` hangi birimde (bugün `TRY` veya `USDT`).
- Yeni alanlar ayrı eklenir (§C.2). Eski satırlar güncellenmez.

---

## 3. Ülke ve pazar modeli

| Alan | Anlam | Kaynak | Değişebilir mi? |
|---|---|---|---|
| `users.country_code` | Kullanıcının **beyan ettiği** ülke | Profil (`me.routes.js:119-123`) | Evet, kullanıcı değiştirir; finans kararında tek başına kullanılmaz |
| `market_code` (sipariş) | Satışın yapıldığı **pazar** (`TR`, `AZ`) | Sipariş anında sunucu kuralıyla (paket pazarı) | **Hayır** |
| `billing_country` (sipariş) | Ödeyenin faturalandırma/kart ülkesi | Sağlayıcı bildirirse; yoksa NULL = "bildirilmedi" | Hayır |
| `provider_country` | Sağlayıcının lisanslı olduğu ülke | Sağlayıcı yapılandırması (kod sabiti) | Sürümlü |
| `payee_country` (çekim alıcısı) | Banka hesabının ülkesi | IBAN ön eki (`TR`, `AZ`) | Alıcı kaydıyla birlikte |
| Play ülkesi | Mağaza ülkesi | `X-Play-Country` (`billing_choice.rules.js:16`) | İstek başına |

**Değiştirilemezlik:**

- Sipariş anı alanları (`market_code`, `price_currency`, `price_minor`, `fx_rate_id`, `fx_rate_value`, `billing_country`) INSERT'te yazılır.
- `db_roles.sql` `payment_orders` için yalnız `pay_data, status, note, paid_at, provider_ref, decided_by` sütunlarına UPDATE izni verir (`:117`, `:151`). Bu yüzden yeni sütunlar uygulama rolü için **otomatik olarak güncellenemez.** Ek tetikleyici gerekmez; test edilmesi gerekir (§F).

**Eski kayıtlar:**

- Kısıt `ADD CONSTRAINT … CHECK (market_code IS NOT NULL) NOT VALID` ile eklenir.
- PostgreSQL mevcut satırları doğrulamaz, yeni satırlarda zorunlu kılar.
- Eski satırların `market_code` alanı NULL kalır ve raporda **"v2 öncesi — pazar kaydı yok"** başlığında ayrı gösterilir. Hiçbir varsayılan atanmaz.

---

## 4. İade ve ters ibraz

### 4.1 Durumlar

Sipariş (`payment_orders.status`):

```
created → paid → refunded | partially_refunded
               → disputed → chargeback_won  (tekrar paid etkisi)
                          → chargeback_lost (reversed)
```

Her olay ayrı, ekleme-yalnız bir `payment_reversals` satırıdır. Sipariş satırı silinmez. `status` zaten izinli sütundur (`db_roles.sql:151`).

### 4.2 Coin etkisi: telafi kuralları

Bir ödeme geri alındığında geri alınacak Coin = siparişin `coins + bonus_coins` tutarı (kısmi iadede orantılı, aşağı yuvarlanır). Sıra:

1. **Kullanıcının mevcut bakiyesinden** alınır. `wallet_transactions` eksi satır (`payment_reversal`); orijinal `web_topup` satırı kalır.
2. **Yetmeyen kısım `coin_debts` kaydı olur.**
   - `users.coins` eksiye düşmez (A1).
   - Sonraki yüklemede önce borç kapatılır: yükleme tam yazılır, ardından eksi `debt_offset` satırı yazılır. Mutabakat eşitliği bozulmaz.
3. **Harcanmış Coin hediyeye gittiyse:**
   - Normal hediyede alıcıya Coin kadar Elmas geçer (`gifts.routes.js:305`, `creditOf`).
   - Alıcıdaki bu Elmaslar `gift_holds` ile **blokaja** alınır: maaş hesabı (`payouts.service.js:129`) blokajdaki hediyeleri dönem kapanışına katmaz.
   - Owner inceleme sonrası ya serbest bırakır ya da eksi Elmas satırıyla (`chargeback_reversal`) geri alır.
   - Masum alıcıdan otomatik geri alma **yapılmaz**.
4. **Hakediş oluştuysa:**
   - Dönem kapanmamışsa → blokaj yeterli.
   - Kapanmış ve Fasulye yazılmışsa → yayıncı/ajans için `usd_debts`. Sonraki maaştan mahsup edilir; bekleyen çekim `pending`'de tutulur.
5. **Bayi siparişi geri alınırsa:**
   - Bayi stoğu düşülür (`dealer_transactions` `chargeback`).
   - Stok yetmezse bayi borcu oluşur ve bayi yeni satıştan **bloke** edilir.
   - Bayiden Coin almış son kullanıcılara dokunulmaz.

### 4.3 Somut örnekler (gerçek oranlar: hediye 1 Coin = 1 Elmas; Elmas→maaş oranı mevcut kurallardan)

| Senaryo | Kullanıcı | Yayıncı | Ajans | Bayi |
|---|---|---|---|---|
| U 7.000 Coin aldı (42,99 TL), hiç harcamadı, chargeback kaybedildi | −7.000 Coin, borç 0 | — | — | — |
| U 7.000 aldı, 5.000'ini H'ye hediye etti, kalan 2.000; chargeback | −2.000 Coin, **borç 5.000** | H'nin o 5.000 Elmas'ı blokajda; dönem kapanışına girmez | Takım Elmas'ı 5.000 eksik hesaplanır (blokaj sürerken) | — |
| Aynı, ama H'nin dönemi kapanmış ve maaş Fasulye olarak yazılmış | borç 5.000 Coin | O hediyeye düşen Fasulye kadar **Fasulye borcu**; sonraki maaştan mahsup; bekleyen çekim tutulur | Komisyon farkı kadar ajans Fasulye borcu | — |
| Bayi B 100.000 Coin stok aldı, 60.000 sattı, kart chargeback | — | — | — | Stok −40.000, **bayi borcu 60.000 Coin karşılığı**; yeni satış blokajı; 60.000 alan kullanıcılara dokunulmaz |
| Kısmi iade %50, U 7.000 aldı | −3.500 Coin (bakiye yetmezse borç) | — | — | — |

Hiçbir örnekte orijinal satır silinmez veya güncellenmez. Yalnız telafi satırları eklenir.

---

## 5. IBAN ve ödeme alıcısı

### 5.1 Doğrulama seviyeleri (birbirinden ayrı)

| Seviye | Ne kanıtlar | Bağımlılık |
|---|---|---|
| L1 Biçim | Ülke kodu, uzunluk (TR = 26, AZ = 28), karakter seti, ISO 13616 mod-97 = 1 | **Yok**, yerel kod |
| L2 Banka kodu | TR: 5 haneli banka kodu listede mi; AZ: 4 harfli banka kodu | Banka kodu listesi (kamuya açık; güncel tutulmalı) |
| L3 Hesap var mı | Hesabın açık olduğu | Banka/ödeme kuruluşu hizmeti, **DOĞRULANMADI** |
| L4 Hesap sahibi eşleşmesi | Ad-soyad = hesap sahibi | Banka/ödeme kuruluşu hizmeti, **DOĞRULANMADI** |
| KYC | Kimlik ve adres doğrulaması | KYC sağlayıcısı + hukuki eşik kararı, **DOĞRULANMADI** |

L1 geçmek hesabın var olduğunu **kanıtlamaz**. Panel L1'i "biçim doğru" diye gösterir, "doğrulandı" diye değil.

### 5.2 Saklama

- `payout_recipients`: `user_id, payee_country, iban_ct BYTEA, iban_iv, iban_tag, key_version SMALLINT, iban_bidx BYTEA, iban_last4, holder_name, level (L1..L4), created_at`.
- Şifreleme **AES-256-GCM.** Anahtar ortam değişkeninden gelir (`FIN_PII_KEY_v{n}`, 32 bayt), DB'de ve depoda yoktur (mevcut kural: `providers.js` anahtarları yalnız ortam değişkeninde).
- **Kör indeks:** `HMAC-SHA256(FIN_PII_BIDX_KEY, normalize(iban))`. Aynı IBAN'ı birden çok hesabın kullandığını şifre çözmeden bulur (dolandırıcılık sinyali).
- **Anahtar rotasyonu:** yeni sürüm eklenir; arka plan işi eski sürümle şifrelenmiş satırları yeniden şifreler; eski anahtar ancak sayaç 0 olunca kaldırılır.
- **Şifre çözme:** yalnız ödeme dosyası/ödeme API çağrısı anında, owner 2FA ile, denetim kaydı yazılarak.
- **Maskeleme:**
  - Panel ve API yanıtları yalnız `TR** **** … 1234` gösterir. Bugün tam `account` dönüyor (`usd_wallet.service.js:178`), değişmesi gerekir.
  - Log maskeleme listesine `iban|account|holder_name` eklenir (`log.js:19`).
- Eski `usd_withdrawals.account` satırları değiştirilmez. Yeni çekimler `recipient_id` referansıyla açılır.

---

## 6. Ödeme sağlayıcı adaptörleri

### 6.1 Mevcut sağlayıcıların gerçek yetenekleri

| Yetenek | PayTR | USDT TRC20 | Havale | Google Play |
|---|---|---|---|---|
| Ödeme başlatma | VAR `paytrCheckout` (`providers.js:30`) | VAR benzersiz tutar (`payments.rules.js:33`) | VAR (manuel bilgi) | VAR (uygulama) |
| Geri bildirim imza doğrulaması | VAR (`payments.rules.js:113`) | Yok: zincir sorgusu (`runUsdtWatcher`, `payments.service.js:328`) | Yok: owner onayı (`payments_admin.routes.js:71`, `requireOwner`) | VAR (Google doğrulama) |
| Tekrar koruması | VAR (`fulfillOrder` + `UNIQUE(provider, provider_ref)`) | VAR | VAR | VAR (`purchase_token` PK) |
| Zaman/replay penceresi | YOK (sipariş durumu tekrarı zararsız kılıyor) | n/a | n/a | n/a |
| Durum sorgulama | **YOK (kodda)** | Zincirden (dolaylı) | n/a | VAR |
| İade | **YOK (kodda)**. Sağlayıcıda olup olmadığı **DOĞRULANMADI** | **Otomatik iade yok**: zincir üstü manuel gönderim | Manuel | Google tarafında; bize "void" gelir (`play_billing.service.js:138`) |
| Mutabakat raporu | **YOK** | Zincir (tx hash) | Banka ekstresi (manuel) | Play raporları (entegre değil) |

### 6.2 Adaptör sözleşmesi (tahsilat)

```
id, version
providerCountry, markets[], currencies[] | assets[{asset, network}], methods[]
capabilities: { checkout, verifyCallback, statusQuery, refund, partialRefund, settlementReport }
createCheckout(order) / verifyCallback(req) / queryStatus(ref) / refund(order, minor) / fetchSettlement(day)
```

- Desteklenmeyen yetenek `capabilities.x = false` olur ve çağrı `NOT_SUPPORTED` hatası verir. Panel bu işlemi düğme olarak göstermez.
- **Kayıt defteri statiktir.** Adaptörler `payments/adapters/index.js` içinde `import` ile listelenir. Veritabanı yalnız **açık/kapalı + gizli olmayan ayar** tutar.
- DB'de bilinmeyen bir `id` görmezden gelinir. DB'den modül yolu, kod veya `eval` **yüklenmez** (Game Center'daki "paket sunucu kodu çalıştırılmaz" kuralıyla aynı ilke).
- **Etkinleştirme:** varsayılan KAPALI. Açma owner 2FA ister ve `finance_guard` korumalı yapılandırma anahtarıdır (migration 130 deseni). Anahtarlar ortam değişkeninde değilse açılamaz.
- **Taşıma (davranış değişmeden):** PayTR, USDT ve havale önce bu arayüzün arkasına alınır. Mevcut `pay.routes.js` ve `payments.service.js` testleri (`test/payments.test.js`, `dealer_payments_pg.test.js`) **değiştirilmeden** geçmelidir.

### 6.3 Ödeme (payout) adaptörleri: ayrı aile

`createBatch(items)`, `batchStatus(id)`, `itemStatus(ref)`. İlk sürüm "banka dosyası üret, owner bankaya elle yüklesin". API ancak sözleşmeden sonra.

---

## 7. Çift taraflı muhasebe (gölge mod)

- **Yeni cüzdan yok.** Kaynak kayıtlar (`wallet_transactions`, `activity_ledger`, `usd_transactions`, `dealer_transactions`, `payment_orders`, `payment_reversals`, `play_purchases`) **tek gerçek** kalır.
- `ledger_journals(id, source_table, source_id, unit, posted_at, UNIQUE(source_table, source_id, unit))` ve `ledger_lines(journal_id, account, debit, credit)` gece işiyle **türetilir.** Tekrar çalıştırmak aynı sonucu üretir.
- **Birim kuralı:** her fiş tek birimdedir (`COIN`, `DIAMOND`, `FASULYE`, `TRY`, `AZN`, `USD`, `EUR`, `USDT`). `Σ borç = Σ alacak` fiş başına ve birim başına kontrol edilir. Birimler **asla** toplanmaz.
- **Birimler arası olay** (örnek: 42,99 TL ödeme → 7.000 Coin):
  - TRY fişi: Borç *Sağlayıcı alacağı (PayTR)* 4.299 / Alacak *Ertelenmiş gelir* 4.299
  - COIN fişi: Borç *Coin ihraç takası* 7.000 / Alacak *Kullanıcı Coin yükümlülüğü* 7.000
  - İki fiş `group_id` ile bağlanır.
- **Örnek hesaplar:** Kullanıcı Coin yükümlülüğü, Bayi stok yükümlülüğü, Yayıncı Elmas yükümlülüğü, Fasulye yükümlülüğü, Coin ihraç/yakma takası, Sağlayıcı alacağı (sağlayıcı başına), İade rezervi (muhasebe), Ödenecek maaş, Gelir.
- **Gölge mod çıktısı (günlük rapor):**
  - dengesiz fiş sayısı;
  - hesap bakiyesi ↔ gerçek bakiye farkı (Coin: `Σ users.coins`; bayi: `Σ coin_balance`; Fasulye: `Σ usd_cents`).
- Bakiyeye ve akışa **dokunmaz**. Muhasebe ekibi onaylamadan resmî defter sayılmaz.

---

## 8. Hukuki ve platform bağımlılıkları (risk başlıkları)

Hukuki görüş değildir. Her başlık avukat ve mali müşavir teyidi gerektirir.

| # | Başlık | Türkiye | Azerbaycan |
|---|---|---|---|
| L1 | **Ödeme hizmeti** | Başkası adına tahsilat ödeme hizmeti sayılabilir; lisanslı kuruluş üzerinden yapılmalı (6493 sayılı Kanun çerçevesi) | Lisans Azərbaycan Mərkəzi Bankı (AMB) tarafından verilir. AMB e-para/ödeme kuruluşları listesi yayımlıyor ([AMB kitapçığı](https://uploads.cbar.az/assets/Elektron%20pul%20t%C9%99%C5%9Fkilatlar%C4%B1%20v%C9%99%20%C3%B6d%C9%99ni%C5%9F%20t%C9%99%C5%9Fkilatlar%C4%B1n%C4%B1n_m%C9%99lumat%20kitab%C3%A7as%C4%B1_en_%2030.09.2024_1.pdf)) |
| L2 | **Bayi tahsilatı** | Bayinin kullanıcıdan para alıp Coin yüklemesi: aracılık/ödeme hizmeti riski, fatura ve vergi | Aynı risk + yerel tüzel kişilik/temsil |
| L3 | **Elektronik para** | Coin'in paraya çevrilebilir olup olmadığı belirleyici. Kullanıcı Coin'i çekemiyor; Fasulye (yayıncı) paraya çevrilebiliyor → ayrı değerlendirme | Aynı soru, AMB tanımlarıyla |
| L4 | **Yayıncı hakedişi** | Bağımsız çalışan / serbest meslek, stopaj, fatura | Yerel vergi ve sınır ötesi ödeme |
| L5 | **Google Play** | Dijital ürün uygulama içinde Play Faturalandırma ile satılır; alternatif faturalandırma yalnız uygun ülke/programda (`billing_choice.rules.js:26`, `docs/BAYI_PLAY_UYUM.md`) | Aynı. AZ'nin program kapsamı **DOĞRULANMADI** |
| L6 | **Apple** | Dijital para birimi uygulama içi satın almaya tabi; iOS ödeme kodu **yok** | Aynı |

**Lisans ile iş modeli kabulü farklı şeylerdir.** Bir kuruluşun lisanslı olması, sosyal canlı yayın + sanal hediye + yayıncı hakedişi modelini kabul ettiği anlamına gelmez. Her aday için **yazılı ticari ve hukuki kabul** gerekir. O olmadan hiçbir sağlayıcı onaylı sayılmaz.

Sağlayıcı belgelerinin herkese açık durumu (önceki rapordan, değişmedi):
- Payriff [docs](https://docs.payriff.com)
- PayerMax [ülke tablosu](https://docs-v2.payermax.com/en/doc-center/appendix/collection/supported-country-region-currency.html) (AZ/AZN listede; sözleşmeye bağlı)
- Rapyd [docs](https://docs.rapyd.net/en/create-payment.html)
- Epoint: yalnız ikincil kaynak ([apis.io](https://apis.io/providers/epoint/))
- PayPorter: portal resmîliği doğrulanmadı ([commitup.github.io](https://commitup.github.io/api-doc-v2/pos/))
- Payguru: herkese açık API belgesi bulunamadı

---

## C. Mevcut tabloları koruyarak önerilen nihai şema

Hepsi **yalnız ekleme**. Sütun silme, tip değiştirme ve eski satır güncelleme yok.

### C.1 Yeni referans tabloları (bakiye tutmaz)

| Tablo | Sütunlar | Not |
|---|---|---|
| `fx_rates` | `id, base, quote, rate NUMERIC(20,10), source, valid_from, created_by, created_at` | Ekleme-yalnız; yazma `finance_guard` (owner 2FA) |
| `payment_providers` | `id, enabled, config JSONB (gizli olmayan), updated_by, updated_at` | Kod kayıt defterindeki id'lerle eşleşmeyen satır yok sayılır |

### C.2 Mevcut tablolara eklenen sütunlar

| Tablo | Yeni sütun | Kısıt |
|---|---|---|
| `coin_packages` | `market_code CHAR(2)` | `NOT VALID CHECK (market_code IS NOT NULL)`. Mevcut paketler owner'ın açık kararıyla `TR` yapılır (migration'da değil, panelden) |
| `payment_orders` | `market_code, price_currency, price_minor, fx_rate_id, fx_rate_value, billing_country, asset_network` | Yeni satırda zorunlu (`NOT VALID`); UPDATE izni verilmez (`db_roles.sql:151` listesine **eklenmez**) |
| `payment_orders.currency` CHECK | `TRY, AZN, USD, EUR, USDT` | Anlamı: `amount_minor` birimi (§2.3) |
| `payment_orders.provider` CHECK | Kod kayıt defterindeki id'ler | Yeni sağlayıcı için migration yine gerekir. Bilinçli tercih: DB kısıtı ikinci kilit olarak kalır |
| `payment_orders.status` CHECK | `+ refunded, partially_refunded, disputed, chargeback_won, chargeback_lost` | |
| `dealer_accounts` | `market_code, settle_currency` | `NOT VALID` |
| `usd_withdrawals` | `recipient_id` | Yeni çekimlerde zorunlu (`NOT VALID`) |

### C.3 Yeni hareket tabloları (ekleme-yalnız; `db_roles.sql`'e eklenecek)

| Tablo | Amaç |
|---|---|
| `payment_reversals` | `order_id, kind, amount_minor, currency, provider_ref, coins_target, coins_taken, created_by`; `UNIQUE(order_id, kind, provider_ref)` |
| `coin_debts` / `usd_debts` | Borç ve mahsup (`origin_reversal_id`, `amount`, `settled`, `status`) |
| `gift_holds` | `gift_transaction_id, reversal_id, status (held/released/reversed), decided_by` |
| `payout_recipients` | §5.2 |
| `ledger_journals` / `ledger_lines` | §7, gölge |
| `provider_settlements` / `provider_settlement_items` | Sağlayıcı günlük raporu ve 3 yönlü fark |
| `recon_usd_*`, `recon_dealer_*` | §1.4. Mevcut `wallet_recon_*` deseniyle |

Ölü tablo `agency_commissions` **silinmez** (silme bu aşamada yasak). Yalnız belgelenir.

---

## D. Ödeme ve iade işlem akışları

**D1. Kart ödemesi (TR, PayTR):**
1. `createOrder`: pazar, fiyat, kur anlık görüntüsü INSERT edilir.
2. `adapter.createCheckout`
3. Geri bildirim → `verifyCallback`. İmza bozuksa 400 (`pay.routes.js:75-78`).
4. `fulfillOrder`: `FOR UPDATE`, tutar ve para birimi eşleşmesi (`payments.service.js:212-221`), tek seferlik Coin yazımı ve defter satırı.
5. Tekrarlanan geri bildirim `{already:true}` döner.

**D2. Kart ödemesi (AZ, sözleşmeli sağlayıcı):** D1 ile aynı, `currency = AZN`. Adaptör sözleşmeden sonra yazılır.

**D3. USDT:**
1. Benzersiz mikro tutar.
2. Zincir izleme.
3. `provider_ref` = tx hash.
4. `asset_network = TRON`. Fiat fiyat ve kur anlık görüntüsü siparişte kalır.

**D4. Tam iade (sağlayıcı destekliyorsa):**
1. Owner 2FA.
2. `adapter.refund` çağrılır.
3. Başarılıysa tek transaction'da: `payment_reversals` + sipariş `status = refunded` + §4.2 adım 1-5.
4. Sağlayıcı "beklemede" derse durum `refund_pending` olarak tutulur, Coin geri alma sonuca göre yapılır.

**D5. Ters ibraz:**
1. Sağlayıcı bildirimi veya ekstre → `disputed`.
2. Coin hareketi **yapılmaz**, yalnız ilgili hediye/hakedişe blokaj konur.
3. `chargeback_lost` → §4.2 telafileri yazılır.
4. `chargeback_won` → blokaj kalkar, telafi yazılmaz.

**D6. Çekim:**
1. Alıcı kaydı (L1 zorunlu).
2. `requestWithdrawal` (`usd_wallet.service.js:205`) `recipient_id` ile.
3. Borç varsa mahsup.
4. Owner onayı → ödeme dosyası veya API.
5. `paid` / `rejected`. Reddedilirse mevcut `withdraw_refund` tekil yolu kullanılır (`075…sql:27`).

**D7. Günlük sağlayıcı mutabakatı:**
1. `fetchSettlement(gün)` → sağlayıcı satırları.
2. 3 yönlü karşılaştırma: sağlayıcıda var / bizde yok, tutar farkı, durum farkı.
3. Sonuçlar panelde gösterilir. Otomatik Coin hareketi yapılmaz.

---

## E. Türkiye + Azerbaycan ülke/pazar modeli

| Konu | TR pazarı | AZ pazarı |
|---|---|---|
| Fiyat para birimi | TRY | AZN |
| Paket listesi | `coin_packages.market_code = 'TR'` | `= 'AZ'`, ayrı fiyatlar (owner belirler) |
| Pazar seçimi | Sunucu kuralı (owner kararı, §G). Kullanıcının beyan ettiği ülke tek başına yetmez | Aynı |
| Kanal | Play içi → Play Faturalandırma. Web/bayi → PayTR, USDT, havale | Play içi → Play. Web → sözleşmeli AZ sağlayıcısı (yokken AZ web satışı kapalı) |
| Bayi | `dealer_accounts.market_code = 'TR'`, stok maliyeti TRY | `'AZ'`, stok maliyeti AZN. `stock_cost_try` alanı TR bayileri için kalır; AZ için ayrı alan veya TRY karşılığı (owner kararı) |
| Çekim | TR IBAN (26) | AZ IBAN (28) |
| Rapor | Pazar × para birimi × kanal × sağlayıcı. Para birimleri toplanmaz | Aynı. Ortak tablo yalnız Coin adediyle verilir |

---

## F. Güvenlik ve test senaryoları

Her PR kendi testlerini getirir. Mevcut testler gevşetilmez.

| # | Senaryo | Beklenen |
|---|---|---|
| F1 | Aynı PayTR geri bildirimi 2 kez, paralel | Tek Coin yazımı (`fulfillOrder` kilidi) |
| F2 | Tutar 1 kuruş eksik | Coin yok, `amount_mismatch` olayı |
| F3 | Sipariş AZN, geri bildirim TRY | `currency_mismatch`, Coin yok |
| F4 | Uygulama rolüyle `UPDATE payment_orders SET market_code/fx_rate_value` | **İzin hatası** (gerçek PG, `db_roles.sql` uygulanmış) |
| F5 | `market_code` NULL yeni sipariş | CHECK hatası; eski satır okunabilir |
| F6 | Kur satırı sonradan eklendi | Eski siparişin `fx_rate_value` değeri aynı kalır |
| F7 | Chargeback, bakiye 2.000, hedef 7.000 | −2.000, borç 5.000, `users.coins` = 0 |
| F8 | Borçlu kullanıcı 7.000 yükledi | Borç kapanır, bakiye 2.000; mutabakat farkı 0 |
| F9 | Blokajlı hediye ile dönem kapatma | Blokajdaki Elmas maaşa girmez |
| F10 | Aynı iade 2 kez | `UNIQUE` → tek telafi |
| F11 | `refund` desteklemeyen adaptör | `NOT_SUPPORTED`; panelde düğme yok |
| F12 | DB'de bilinmeyen sağlayıcı id'si `enabled=true` | Yok sayılır, yüklenmez |
| F13 | 2FA'sız sağlayıcı açma | `finance_guard` reddi |
| F14 | IBAN: geçerli TR, geçerli AZ, mod-97 hatalı, uzunluk hatalı, küçük harf/boşluk | Normalize edilir, doğru sonuç |
| F15 | Log çıktısında IBAN | Maskeli |
| F16 | Eski anahtarla şifreli satır + rotasyon | Çözülür, yeni sürümle yeniden şifrelenir |
| F17 | Gölge defter: her fiş | Birim başına Σ borç = Σ alacak; birimler arası toplam yok |
| F18 | Fasulye ve bayi mutabakatı, elle bozulmuş bakiye | Fark raporlanır, otomatik düzeltme yok |
| F19 | PayTR/USDT/havale taşıma sonrası | Mevcut `payments.test.js`, `dealer_payments_pg.test.js` değişmeden geçer |

---

## G. Dış bağımlılıklar ve şirket sahibinden gereken kararlar

**Kararlar (owner)** — hepsi 19.12.2026 itibarıyla verildi; güncel hâli `docs/FINANCIAL_DECISIONS.md`:
1. Pazar belirleme kuralı. Örnek seçenekler: Play ülkesi / IP / telefon ülke kodu / beyan; hangisi öncelikli.
2. AZN paket fiyatları ve bonusları.
3. Kur kaynağı (merkez bankası / elle) ve onay yetkisi.
4. Ters ibraz politikası:
   - borç limiti;
   - borçlu hesabın kısıtları;
   - hediye blokaj süresi;
   - masum alıcıdan geri alma yapılıp yapılmayacağı.
5. İade rezervi → **Sabit rezerv yok;** iade/ters ibraz G4 ile; sağlayıcının zorunlu rezervi ayrı izlenir. (%10 / 120 gün önerisi İPTAL.)
6. AZ bayilerinin stok maliyeti para birimi → **TRY;** gerçek tahsilat para birimi ayrıca kaydedilir.
7. Çekimde KYC → **Zorunlu;** IBAN sahipliği doğrulanır (L3/L4), üçüncü kişiye ödeme yok; sabit eşik yok, mevcut asgari tutar korunur.
8. `agency_commissions` → **Silinmez;** kullanılmadığı kanıtlandı (yazan kod yok), yeni yazım kapatılacak, geçmiş arşiv.

**Dış bağımlılıklar:**
- Avukat görüşü (L1–L4, iki ülke).
- Mali müşavir: fatura/KDV/ƏDV, yayıncı stopajı.
- Her sağlayıcıdan:
  - yazılı iş modeli kabulü;
  - sözleşme;
  - sandbox anahtarı;
  - iade, ters ibraz ve mutabakat API belgesi.
- Banka: toplu ödeme formatı veya API, hesap/sahip doğrulama hizmeti.
- Play Console: AZ için faturalandırma ayarları.

---

## H. Ayrı PR'lara bölünmüş uygulama sırası

| PR | İçerik | Bağımlılık | Para akışına etkisi |
|---|---|---|---|
| PR-1 | Fasulye + bayi stok mutabakatı (§1.4), salt okunur rapor | Yok | Yok |
| PR-2 | Log maskeleme (`iban`, `account`) + panel/API'de hesap bilgisini maskeleme | Yok | Yok |
| PR-3 | Şema: para birimi/varlık/ağ, pazar ve kur anlık görüntüsü, `fx_rates` (`NOT VALID` kısıtlar); yeni siparişte TR/TRY değerleri sunucuda doldurulur | Yok | Yok (TR davranışı aynı) |
| PR-4 | Adaptör kayıt defteri; PayTR, USDT ve havaleyi davranış değişmeden taşıma | PR-3 | Yok (eşdeğerlik testleri) |
| PR-5 | `payment_reversals`, `coin_debts`, `usd_debts`, `gift_holds` + panel (owner 2FA) | PR-3, owner kararı G4 | Yalnız owner işlemiyle |
| PR-6 | `payout_recipients`, IBAN L1, AES-GCM + kör indeks + rotasyon | Anahtar üretimi (owner) | Yok |
| PR-7 | Pazar bazlı paketler ve raporlar | G1, G2 | Yok (AZ kapalıyken) |
| PR-8 | Gölge çift taraflı defter | PR-3, PR-5 | Yok |
| PR-9 | İlk AZ sağlayıcı adaptörü (varsayılan KAPALI) | Sözleşme + sandbox + hukuki kabul | Açılınca |
| PR-10 | Sağlayıcı mutabakatı | Sağlayıcı rapor API'si | Yok |
| PR-11 | Toplu ödeme (önce dosya) | Banka formatı | Owner onayıyla |
| PR-12 | USD/EUR | Sözleşme | Açılınca |

Her PR:
- ayrı commit ve ayrı test setiyle gelir;
- migration'ları önce test veritabanında prova edilir;
- main'e birleştirme ve canlıya alma kararı owner'ındır (birleştirme = otomatik güncelleme).
