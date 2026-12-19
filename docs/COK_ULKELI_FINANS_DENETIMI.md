# TR Live — Çok Ülkeli Finans Altyapısı (Türkiye + Azerbaycan): Denetim ve Hazırlık Raporu

Tarih: 2026-12-19 · Kod tabanı: `ccr-80e047e0-denetim` (c1df141 üzeri) · Aşama: **yalnız denetim ve mimari hazırlık**

> Bu aşamada **hiçbir kod, migration, canlı sunucu, canlı veritabanı, ödeme sağlayıcısı hesabı veya para hareketi değiştirilmedi.**
> Hiçbir sağlayıcı "onaylı" kabul edilmedi. Aşağıdaki sağlayıcı bilgileri yalnız herkese açık kaynaklardan okunan, **sözleşmeyle doğrulanmamış** bilgilerdir.

Statüler: **VAR** (kodda çalışıyor) · **KISMİ** (bir kısmı var) · **YOK** · **DOĞRULANMADI** (kaynak/sözleşme gerekli)

---

## 0. Kısa sonuç

1. **Coin defteri zaten tek ve merkezî.** Bütün Coin hareketleri `users.coins` + ekleme-yalnız defterler (`wallet_transactions`, `activity_ledger`, `gc_wallet_tx`) üzerinden gidiyor. İkinci bir Coin ekonomisine **gerek yok**, kurulmamalı.
2. **Para birimi altyapısı Türkiye'ye kilitli.** `payment_orders.currency` yalnız `TRY`/`USDT` kabul ediyor; kullanıcı paketleri sabit `currency = 'TRY'` filtresiyle okunuyor; fiyatlar `price_try` (TL) alanında. **AZN eklemek için şema değişikliği şart.**
3. **Sağlayıcılar bir adaptör arayüzü değil, sabit liste.** `provider IN ('paytr','usdt_trc20','bank')` CHECK kısıtı ve `providers.js` içinde `if` blokları. Yeni sağlayıcı = migration + kod.
4. **İade / ters ibraz (chargeback) durumu yok.** PayTR/havale/USDT siparişleri ödendikten sonra geri alınamıyor; yalnız Google Play iadesi için geri alma (clawback) var.
5. **Çekimlerde IBAN/alıcı doğrulaması yok.** Hesap bilgisi serbest metin; tek kapı telefon doğrulaması. Ödeme elle yapılıyor.
6. **Güvenlik temeli sağlam** (ekleme-yalnız DB yetkileri, `finance_guard` tetikleyicisi, owner 2FA, günlük iç mutabakat). Eksik olan: **çift taraflı defter**, **sağlayıcı tarafı mutabakat** ve **iade rezervi**.

**Önerilen sıra:** Önce şema hazırlığı (ülke/para birimi/kur geçmişi/iade durumları) → sağlayıcı adaptör arayüzü (PayTR'yi bu arayüze taşı, davranış aynı) → Azerbaycan için **tek** sağlayıcı (sözleşme imzalandıktan sonra) → çekim doğrulaması → sağlayıcı mutabakatı → çift taraflı defter (gölge mod).

---

## 1. Ülke ve para birimi mimarisi

| Gereksinim | Durum | Kanıt |
|---|---|---|
| TRY | **VAR** | `payment_orders.currency` (`src/migrations/122_payment_orders.sql:21`) |
| AZN | **YOK** | Aynı CHECK kısıtı yalnız `('TRY','USDT')` |
| USD / EUR | **YOK** (fiat olarak) | USDT var ama kripto; USD "Fasulye" cüzdanı (`usd_cents`) maaş içindir, satış para birimi değildir |
| Ülkeye göre paket ve fiyat | **YOK** | `coin_packages.currency` alanı var (`024…sql:11`) ama paketler `currency = 'TRY'` ile sabit okunuyor (`payments.service.js:90`, `:140`); ülke sütunu yok |
| Döviz kuru kaydı ve geçmişi | **YOK** | Tek ayar değeri `payUsdtRateKurus` (`admin_agencies.routes.js:203`, varsayılan 4200 kuruş); geçmiş tutulmuyor |
| Tek merkezli Coin defteri | **VAR** | `users.coins` + `wallet_transactions` / `activity_ledger` / `gc_wallet_tx`; günlük mutabakat `wallet/reconcile.service.js:40` |
| Ülke bazlı satış/muhasebe raporu | **YOK** | Siparişlerde ülke boyutu yok; yalnız `users.country_code` (migration 066) ve Play ülke başlığı (`billing_choice.rules.js:16`) |
| PayTR'ye giden para birimi | Sabit | `currency: 'TL'` (`providers.js:37`) |

**Önerilen tasarım (mevcut tablolar genişletilir, yeni Coin tablosu yok):**

- `coin_packages`: `country_code CHAR(2)` ekle (NULL = TR, geriye uyumlu). `currency` alanı zaten var. Paket sorgusu `currency='TRY'` yerine "kullanıcının ülkesi → izinli para birimi" kuralıyla.
- `payment_orders`: CHECK kısıtını `TRY, AZN, USD, EUR, USDT` olacak şekilde genişlet; `country_code`, `fx_rate_id` ekle. `price_try` alanı **silinmez**. Raporlar için TRY karşılığı olarak tutulmaya devam eder.
- **Yeni tek tablo:** `fx_rates(id, base, quote, rate NUMERIC(18,8), source, valid_from, created_by)`. Ekleme-yalnız; sipariş anındaki kur kimliği siparişe yazılır. Kur değişikliği `finance_guard` kapsamına alınır (owner 2FA).
- Tutarlar **en küçük birim** (kuruş / qəpik / sent) olarak `BIGINT` tutulmaya devam eder (`amount_minor`); kayan nokta yok.

---

## 2. Ödeme sağlayıcı adaptör mimarisi

### 2.1 Mevcut durum

| Sağlayıcı | Durum | Kanıt |
|---|---|---|
| PayTR iFrame (kart) | **VAR** | `providers.js:20,37`; HMAC token + geri bildirim imza doğrulaması |
| USDT TRC20 | **VAR** | TronGrid izleyici, benzersiz tutar eşleme |
| Havale/EFT | **VAR** | Yönetici onayı |
| Google Play | **VAR** | `play_billing.service.js` (iade → clawback `:149`) |
| Adaptör arayüzü | **YOK** | Sağlayıcılar `if` blokları ve DB CHECK kısıtı ile sabit |
| Tekrar korumalı sipariş tamamlama | **VAR** | `fulfillOrder` satırı `FOR UPDATE` kilitler, bir kez yükler (`payments.service.js:208`); `UNIQUE(provider, provider_ref)` |
| Ham geri bildirim kaydı | **VAR** | `payment_events` (ekleme-yalnız) |

### 2.2 Önerilen adaptör sözleşmesi

Her sağlayıcı `backend/src/modules/payments/adapters/<ad>.js` altında **bağımsız** bir modül olur ve aynı arayüzü uygular:

```
id, countries[], currencies[], capabilities{refund, partialRefund, payout, statusQuery}
createCheckout(order)        → { redirectUrl | formFields }
verifyCallback(req)          → { ok, orderNo, providerRef, amountMinor, currency, status }
queryStatus(orderNo)         → aynı biçim (geri bildirim kaçarsa)
refund(order, amountMinor)   → { ok, refundRef }   (destekliyorsa)
fetchSettlement(date)        → [ { providerRef, amountMinor, fee, status } ]  (mutabakat)
```

- Etkinleştirme **iki kapılı:** (1) kodda adaptör var, (2) panelde owner 2FA ile açılmış + anahtarlar ortam değişkeninde. Anahtarlar **asla** DB'ye veya depoya yazılmaz (mevcut kural, `providers.js`).
- `provider` CHECK kısıtı, adaptör kaydına bağlı bir **`payment_providers`** referans listesiyle değiştirilir. Bu liste yeni bir cüzdan değildir, yalnız yapılandırmadır.
- Mevcut PayTR / USDT / havale kodu **davranış değişmeden** bu arayüze taşınır. İlk adım budur, çünkü testlerle eşdeğerlik kanıtlanabilir.

### 2.3 Aday sağlayıcılar: herkese açık bilgilerin durumu

Hiçbiri **onaylı değil**. Tablo yalnız "resmî teknik belge bulunabiliyor mu" sorusunu yanıtlar. Lisans, komisyon, sektör kabulü (sosyal canlı yayın / sanal para) ve sözleşme koşulları **DOĞRULANMADI**.

| Aday | Pazar | Resmî API belgesi | AZN | Notlar |
|---|---|---|---|---|
| PayTR | TR | Var (mevcut entegrasyon) | Hayır (TL) | Zaten çalışıyor |
| Payriff | AZ | Var: [docs.payriff.com](https://docs.payriff.com) | Muhtemel, **doğrulanmadı** | Resmî belge iade ve fatura API'sinden söz ediyor. Topluluk kütüphaneleri var ([PyPI](https://pypi.org/project/payriff/), [Packagist](https://packagist.org/packages/npa/payriff)); biri belge ile API'nin tutarsız olduğunu belirtiyor → sandbox testi şart |
| Epoint | AZ | Geliştirici portalı var; doğrudan okunamadı. İkincil özetler: [apis.io](https://apis.io/providers/epoint/), [paymentproviders.io](https://paymentproviders.io/providers/epoint-az.md) | Muhtemel, **doğrulanmadı** | İkincil kaynaklara göre `public_key` + SHA1 imza, imzalı `result_url` geri bildirimi, durum sorgu API'si. İmza algoritması (SHA1) güvenlik değerlendirmesi gerektirir |
| PayerMax | Çok ülkeli | Var: [desteklenen ülkeler tablosu](https://docs-v2.payermax.com/en/doc-center/appendix/collection/supported-country-region-currency.html) | Tabloda AZ satırı var (AZN, USD) | Belge, para birimlerinin **sözleşmede açılanlarla sınırlı** olduğunu söylüyor. Türkiye satırı **doğrulanmadı** |
| Rapyd | Çok ülkeli | Var: [docs.rapyd.net](https://docs.rapyd.net/en/create-payment.html) | **Doğrulanmadı** | Ülkeye göre ödeme yöntemi listesi sandbox uç noktasıyla sorgulanabilir. AZ/AZN sonucu görülmedi |
| PayPorter | TR | Bir portal bulundu ([commitup.github.io](https://commitup.github.io/api-doc-v2/pos/)); resmî olduğu **doğrulanmadı** | Bilinmiyor | Barındırılan ödeme sayfası + geri bildirim + durum sorgu akışı anlatılıyor |
| Payguru | TR | Herkese açık API belgesi **bulunamadı** | Hayır | Operatör faturası / ATM / havale. Bilgiler yalnız üye iş yeri onayından sonra veriliyor ([Wix yardım](https://support.wix.com/en/article/connecting-payguru-as-a-payment-provider.md)) |

**Önemli dış bağımlılık:** Sanal para / canlı yayın hediyesi satan platformları her ödeme kuruluşu kabul etmez. Bu, teknik değil **ticari ve hukuki** bir sorudur ve her aday için yazılı olarak teyit edilmelidir. Google Play içinden yapılan satın almalar için mağaza faturalandırma kuralları ayrıca geçerlidir (`billing_choice.rules.js`, `docs/BAYI_PLAY_UYUM.md`).

---

## 3. Coin satış ve bayi sistemi

| Gereksinim | Durum | Kanıt / not |
|---|---|---|
| Ana şirket satışları | **VAR** | Kullanıcı siparişleri (`payment_orders.kind='user'`), web yükleme sayfası |
| Yetkili Coin Seller (bayi) | **VAR** | `dealer_accounts.coin_balance`, `dealer_transactions`, alt bayi |
| Ülke bazlı bayi yönetimi | **YOK** | `dealer_accounts`'ta ülke sütunu yok |
| Toptan Coin fiyatları | **VAR (yalnız TRY)** | `dealer_packages`, kademe (`dealer_tiers`), kampanya |
| Bayi komisyonu | **VAR** | `commission_bps`, ağırlıklı ortalama maliyet ve kâr (`payments.rules.js`) |
| Satış limitleri | **KISMİ** | Hız sınırı ve API anahtarı IP listesi var; **günlük/aylık tutar ve ülke limiti yok** |
| Sipariş ve tahsilat takibi | **VAR** | `payment_orders`, `dealer_topup_requests`, panel `admin/payments` |
| İade ve ters ibraz kontrolü | **YOK** | Sipariş durumunda `refunded`/`chargeback` yok (`122…sql:23`); bayi stoğu geri alınamıyor |

**Öneri:**

- `dealer_accounts`: `country_code` ve `currency` ekle.
- `dealer_limits(dealer_id, period, max_coins, max_amount_minor)` ekle. Tek küçük yapılandırma tablosu; bakiye tutmaz.
- `payment_orders.status` değerlerine `refunded`, `chargeback` ekle. Ters işlem, kullanıcıdan veya bayiden Coin geri alımını **mevcut** `wallet_transactions` / `dealer_transactions` içine eksi kayıt olarak yazar (Play clawback ile aynı desen). Bakiye yetmezse eksik tutar "alacak" olarak işaretlenir ve hesap incelemeye düşer.

---

## 4. Yayıncı ve ajans finansı

| Gereksinim | Durum | Kanıt / not |
|---|---|---|
| Hediye kazancı (Elmas) | **VAR** | `gift_transactions`, dönem dönüşümü `period_diamond_conversions` |
| Sesli/görüntülü maaş | **VAR** | `host_pay_levels`, `host_pay_levels_video`, `payroll/settlement.service.js` |
| Performans primi | **VAR** | `agency_rewards`, `salary_weights.rules` |
| Ajans komisyonu | **VAR** | `agency_commissions` (ekleme-yalnız) |
| Hakediş onayı | **VAR** | Dönem kapatma `closePeriod`; tekil `UNIQUE(type, ref_id)` ile tek sefer |
| Çekim talebi | **VAR** | `usd_wallet.service.js:205` `requestWithdrawal` |
| IBAN ve alıcı doğrulaması | **YOK** | `account` serbest metin (`:222`); tek kapı `phone_verified_at` (`:211-213`). IBAN sağlama toplamı, ad-soyad eşleşmesi ve KYC yok |
| Toplu ödeme entegrasyonu | **YOK** | Ödeme elle yapılıyor; durum yönetici tarafından `paid` yapılıyor |
| Çok para birimli ödeme | **YOK** | USD cüzdanı sent cinsinden; AZN veya TRY karşılığı hesaplanmıyor |

**Öneri:**

- **IBAN doğrulaması (dış bağımlılık yok, hemen yapılabilir):** ISO 13616 mod-97 sağlama toplamı ve ülke uzunluğu (TR = 26, AZ = 28 karakter).
- Alıcı kaydı: `payout_recipients(user_id, country, iban_hash, iban_last4, holder_name, verified_at, verified_by)`. Tam IBAN şifreli saklanır; loglara yalnız son 4 hane yazılır.
- Ad-soyad eşleşmesi ve KYC: banka ya da ödeme kuruluşunun doğrulama hizmeti gerekir → **DOĞRULANMADI** (sözleşmeye bağlı).
- Toplu ödeme: adaptörün `payout` yeteneği üzerinden; önce "dosya üret, banka portalına elle yükle" modu, sonra API.

---

## 5. Finansal güvenlik

| Gereksinim | Durum | Kanıt / not |
|---|---|---|
| Çift taraflı muhasebe defteri | **YOK** | Defterler tek taraflı ve işaretli tutar tutuyor. Telafi eden kontrol: günlük bakiye↔defter mutabakatı (`reconcile.service.js`, migration 092) |
| Değiştirilemez işlem kayıtları | **VAR** | `deploy/oracle/db_roles.sql`: `trlive_app` rolünden finans tablolarında UPDATE/DELETE/TRUNCATE alınmış |
| Idempotent ödeme/webhook | **VAR** | `UNIQUE(provider, provider_ref)`, `fulfillOrder FOR UPDATE`, `payment_events` |
| Yetkisiz bakiye değişikliği engeli | **VAR** | `finance_guard` tetikleyicisi (migration 128-130): owner 2FA + `trlive_minter` rolü |
| Chargeback / iade rezervi | **YOK** | Rezerv hesabı ve tutma süresi yok |
| Günlük sağlayıcı mutabakatı | **YOK** | Yalnız iç mutabakat var; sağlayıcı ödeme raporuyla karşılaştırma yok |
| Finansal denetim kaydı | **VAR** | `financial_audit_logs` (`001_core.sql:9`) |

**Öneri:**

- **Çift taraflı defter, ikinci Coin ekonomisi olmadan:** Mevcut defterler **kaynak kayıt olarak kalır**. Bunların yanına yalnız muhasebe görünümü olarak `ledger_entries(tx_id, account, debit_minor, credit_minor, currency)` eklenir. Hesaplar: Kullanıcı Coin yükümlülüğü, Bayi stoğu, Sağlayıcı alacağı, Gelir, İade rezervi, Ödenecek maaş. Önce **gölge mod**: üretir ve kontrol eder (borç = alacak), bakiyeye dokunmaz.
- **İade rezervi:** Her ödenmiş fiat siparişin belirli bir yüzdesi rezerv hesabına ayrılır ve N gün tutulur. **Yüzde ve süre ticari karardır, onaysız belirlenmeyecek.**
- **Sağlayıcı mutabakatı:** `fetchSettlement` ile günlük rapor alınır. `payment_orders` ile 3 yönlü karşılaştırma yapılır: sağlayıcıda var / bizde yok, tutar farkı, durum farkı. Sonuçlar mevcut `wallet_recon_*` deseninde tutulur.

---

## 6. Bağımlılıklar (kod dışı, kullanıcı/şirket tarafında)

1. **Azerbaycan'da tüzel kişilik veya yerel ödeme kuruluşu sözleşmesi.** Hangi sağlayıcının sanal para/hediye satışını kabul ettiği yazılı teyit edilmeli.
2. Her sağlayıcı için **sandbox hesabı ve test anahtarları.** Kullanıcı tarafından açılır; ben hesap açmadım ve açmayacağım.
3. **AZN fiyat listesi.** Ticari karar; mevcut TL fiyatlarından otomatik türetilmemeli.
4. **Kur kaynağı kararı.** Örneğin merkez bankası günlük kuru veya elle girilen kur, ve kim onaylar.
5. **Vergi ve muhasebe.** Türkiye'de KDV/e-fatura, Azerbaycan'da ƏDV; ülke bazlı raporun alanlarını muhasebeci belirlemeli.
6. **İade rezervi oranı ve tutma süresi.** Ticari karar.
7. **Çekimde KYC seviyesi ve ad-soyad eşleşme hizmeti.** Banka veya ödeme kuruluşu sözleşmesi gerekir.
8. **Google Play / App Store kuralları.** Uygulama içi Coin satışı mağaza faturalandırmasına tabidir; harici ödeme yalnız izinli ülke/kanalda (`billing_choice.rules.js:26`).

---

## 7. Önerilen entegrasyon sırası

Her aşama ayrı PR olur. Migration'lar yalnız ekleme yapar ve önce test veritabanında prova edilir. **Canlıya alma kararı kullanıcınındır.**

| # | Aşama | Dış bağımlılık | Risk |
|---|---|---|---|
| 1 | **Şema hazırlığı:** para birimi CHECK genişletme, `country_code` (paket, sipariş, bayi), `fx_rates`, `refunded`/`chargeback` durumları. Varsayılanlar mevcut davranışı korur (TR/TRY) | Yok | Düşük |
| 2 | **Adaptör arayüzü:** PayTR, USDT ve havaleyi davranış değişmeden taşı; eşdeğerlik testleri | Yok | Orta (ödeme yolu) |
| 3 | **İade/ters ibraz akışı + IBAN mod-97 doğrulaması** | Yok | Düşük-orta |
| 4 | **Ülke bazlı paket, fiyat ve rapor:** panelde ülke seçimi, satış raporu ülke/para birimi kırılımı | AZN fiyat listesi | Düşük |
| 5 | **İlk Azerbaycan sağlayıcısı:** yalnız sözleşme imzalanıp sandbox anahtarı geldikten sonra; varsayılan KAPALI | Sözleşme + sandbox | Orta |
| 6 | **Sağlayıcı mutabakatı:** günlük rapor ve 3 yönlü karşılaştırma | Sağlayıcı rapor API'si | Düşük |
| 7 | **Çift taraflı defter (gölge mod) + iade rezervi** | Rezerv oranı kararı | Orta |
| 8 | **Toplu ödeme:** önce dosya üretimi, sonra API | Banka/kuruluş sözleşmesi | Orta-yüksek |
| 9 | USD / EUR | Sözleşme | Düşük (1-4 hazırsa) |

1-3 numaralı aşamalar dış bağımlılık olmadan kodlanabilir ve test edilebilir. 5 ve sonrası sözleşmelere bağlıdır.

---

## 8. Kesin olarak YAPILMAYANLAR (bu aşamada)

- Kod, migration veya yapılandırma değiştirilmedi; yalnız bu belge eklendi.
- Canlı sunucuya veya veritabanına bağlanılmadı.
- Hiçbir ödeme sağlayıcısında hesap açılmadı; hiçbir sağlayıcı "onaylı" sayılmadı.
- Ticari oran (fiyat, komisyon, rezerv, maaş) belirlenmedi veya değiştirilmedi.
- Para hareketi başlatılmadı.
