# USD referanslı tek merkezli finans: tersine inceleme ve etki analizi

> **Durum: TASLAK — yönetim onayı bekliyor.** Bu belge için kod, migration, fiyat, maaş, komisyon, ödeme sağlayıcısı ayarı
> ve canlı veritabanı **değiştirilmedi**. Rakamlar koddaki varsayılan değerlerden hesaplandı. Canlı panelde değiştirilmiş
> olabilirler (**DOĞRULANMADI**). §4'teki kalem karşılıkları 1 $ = 43 TL ile hesaplanmıştı; §5 senaryoları 51 TL planlama tabanına göre güncellendi. Gerçek kur canlıda `fx_rates` tablosundan gelir.
>
> Korunan kararlar: G1–G8, G4-a (365 gün; güçlü eşleşme olmadan otomatik cihaz yasağı yok), G5 (sabit %10/120 gün rezerv
> **yok**), TR+AZ ortak Coin/Elmas ekonomisi, 1 Coin = 1 Elmas. Bkz. `docs/FINANCIAL_DECISIONS.md`.

## 0. Özet

1. **Sistem bugün zaten yarı yarıya dolar bazlı.** Gider tarafı (yayıncı maaşı, ajans primi, Fasulye) **USD sent** ile
   tutuluyor. Gelir tarafı (Coin paketleri, bayi stoku, siparişler) **TL** ile tutuluyor. Kur riski tamamen şirkette:
   TL değer kaybettikçe aynı Coin satışı daha az dolar getiriyor, ama maaş borcu dolar olarak sabit kalıyor.
2. **Kur için sistemde tek bir sayı var:** `payUsdtRateKurus = 4200` (1 USDT = 42,00 TL). Kaynağı, tarihi ve geçmişi yok.
   Hem USDT sipariş tutarı hem maaş geri dönüş önizlemesi bu sayıyı kullanıyor.
3. **En kötü durumda başa baş kur** (satılan Coin'in tamamı en cömert maaş seviyesine dönerse):
   - perakende web (PayTR): ≈ 51,7 TL/$
   - bayi toptan (480K = 2.500 TL): ≈ 45,8 TL/$
   - Google Play: ≈ 44,3 TL/$

   Kur bu değerleri geçerse en kötü durumda zarar başlar. Bugünkü TL fiyatları dolara bağlanmadığı için bu eşik her kur
   artışında yaklaşır.
4. **Düzeltme (önceki raporlar):** `TEK_MERKEZLI_FINANS_KARARI.md` Ek-A'daki "bugünkü tabloyla en kötü durumda %−2 ile %−4
   zarar" sonucu **hatalıydı**: ajans primi iki kez sayılmıştı. Koddaki formülle (`paytable.rules.js:172-184`, ajans primi
   dahil) 43 TL/$'da en kötü durum marjı perakende web için ≈ **%+17**, Play için ≈ %+3, bayi için ≈ %+6'dır (§5). Ek-A'daki
   AZN oran tablosu da bu yüzden yeniden hesaplanmalıdır; uygulanmadığı için canlıya etkisi yok.
5. **Öneri:** USD'yi "liste fiyatı" yap, TL'yi tahsilat para birimi olarak bırak. TL fiyat = USD liste fiyatı × onaylı
   kur, kurallı yuvarlama. Sipariş anında USD referansı ve kur sürümü değişmez biçimde yazılsın. Maaş zaten USD olduğu
   için maaş tarafında hesap değişmez; yalnız **ödeme anındaki TL kuru ve TL tutarı** kaydedilsin. Ayrıntı §7.

## 1. Bugünkü para birimi haritası (kanıt)

| Kalem | Birim | Kanıt |
|---|---|---|
| Coin paketi (web / PayTR / USDT / havale) | TL kuruş (`price_cents`, `currency` varsayılan `'TRY'`) | `migrations/024_levels_packages_support.sql:7-16` (7.000 = 42,99 TL; 35.000 = 214,99; 70.500 = 429,99); `payments.service.js:90,140` yalnız `currency = 'TRY'` paketleri satar |
| Google Play paketi | Play'in yerel fiyatı | Sistemde **tutar kaydı yok**, yalnız Coin miktarı yazılıyor (`payments/play_billing.service.js:117-121`) |
| Sipariş | `price_try` + `amount_minor` (TRY kuruş ya da USDT 1e-6) + `currency IN ('TRY','USDT')` | `migrations/122…sql:19-21` |
| USDT/TL kuru | Tek ayar `payUsdtRateKurus` (4200) | `app_config.service.js:110`; kullanım `payments.service.js:176` ve `admin_agencies.routes.js:198-204` (maaş önizlemesi TL→$ için de bunu kullanır) |
| Hediye fiyatı | Coin | — |
| Coin → Elmas | 1 : 1 | `docs/TEK_MERKEZLI_FINANS_KARARI.md` §1 |
| Yayıncı maaşı (sesli) | **USD sent** (`salary1Cents`, `salary2Cents`) | `payroll/paytable.rules.js:15-69` |
| Yayıncı maaşı (görüntülü) | **USD sent**; başlangıçta sesli tablonun kopyası, panelden ayrı | `migrations/076_voice_video_pay.sql:3-9` |
| Ajans primi | **USD sent** (seviye başına `agencyCents`) | `paytable.rules.js:15-69` |
| Yardımcı (asistan) payı | Ajans priminin **içinden** bölüşüm, ek maliyet değil (`owner_cents = prim − asistan`) | `wallet/payouts.service.js:340-356` |
| Davet (referans) primi | Davet edilen ajansın priminin **%5'i, ek maliyet** (`referral_bps` 500) | `migrations/047_agency_v2.sql:78`; `payouts.service.js:373` |
| Ajans para birimi ayarı | `'USD'` | `migrations/006…sql:109`; `payroll/agency_metrics.service.js:34` |
| Fasulye bakiyesi | **USD sent** (`users.usd_cents`, 1 Fasulye = 1 $) | `migrations/075_usd_wallet.sql:5-12` |
| Fasulye → Coin | 4.000 Coin / $ ("GEÇİCİ" notlu) | `app_config.service.js:95-101` |
| Fasulye → bayi stoku | 4.000 Coin / $ ("GEÇİCİ" notlu) | aynı yer |
| Bayi toptan paket | TL (`price_try`) | `migrations/080…sql:51-58` (480.000 Coin = 2.500 TL …); yedek sabit liste `payments/dealer_packages.js:10-15` (1M = 7.500 TL) |
| Bayi stok maliyeti | TL (`stock_cost_try`, hareket başına `cost_try`/`price_try`) | `migrations/122…sql:85-87` |
| Para döngüsü koruması | En cömert seviye **10.638 Elmas / $** (ajans primi dahil, davet hariç) | `paytable.rules.js:172-197`; `agencies/salary_loop_guard.service.js` |
| Çekim (Fasulye → banka) | USD sent talep; TL karşılığı ve ödeme kuru **kaydedilmiyor** | `usd_wallet.service.js` (`usd_withdrawals.amount_cents`) |

## 2. Değer zinciri (bugün)

```
Kullanıcı TL öder ──► Coin (users.coins) ──hediye──► Elmas (1:1) ──dönem kapanışı──► maaş + ajans primi (USD sent)
   │  paket TL                                                                          │
   │  bayi TL (platform dışı tahsilat)                                                  ▼
   └─ Play (tutar kaydı yok)                                    Fasulye (users.usd_cents, USD)
                                                                 ├─► çekim: yönetici elle öder (TL kuru kaydı yok)
                                                                 ├─► Coin'e çevirme: 4.000 Coin / $
                                                                 └─► bayiye: bayi stoğuna 4.000 Coin / $
```

Kur riski iki yerde doğuyor: (1) gelir TL, maaş USD; (2) çekim ödenirken kullanılan TL kuru sistemde yok, gerçek nakit
maliyeti raporlanamıyor.

## 3. Bugünkü sistem ile USD referanslı sistem arasındaki fark

| Konu | Bugün | USD referanslı (öneri) |
|---|---|---|
| Paket fiyatı | Sabit TL | USD liste fiyatı; TL = USD × onaylı kur, kurallı yuvarlama |
| Kur | Tek sayı, geçmişsiz | `fx_rates`: kaynak, değer, geçerlilik, kayıt zamanı, sürüm, onaylayan |
| Sipariş anlık görüntüsü | `price_try`, tutar, para birimi | + USD referans tutarı, kur sürümü (`fx_rate_id`), gerçek tahsilat para birimi ve tutarı, sağlayıcı komisyonu |
| Play | Tutar yok | Play fiyatı ve para birimi kaydı (istemcinin bildirdiği değil; Play raporlarından mutabakat) |
| Bayi stoku | TL | USD referans + TL tahsilat ayrı; ortalama maliyet hem TL hem USD |
| Maaş / ajans | USD (değişmez) | USD (değişmez); ödeme anında TL kuru ve TL tutarı kaydedilir |
| Fasulye kurları | 4.000 Coin / $ | Aynı (onay olmadan değişmez) |
| Hediye | Coin | Aynı; panelde isteğe bağlı USD karşılığı gösterimi |
| Rapor | TL ve USD karışık | USD ve TRY ayrı sütunlar; ikisi asla toplanmaz |

## 4. Kalemlerin USD karşılığı (1 $ = 43 TL varsayımıyla)

| Kalem | Değer | USD karşılığı |
|---|---|---|
| 7.000 Coin | 42,99 TL | ≈ 1,00 $ brüt · 0,83 $ KDV'siz → **≈ 7.000 Coin / $** |
| 35.000 Coin | 214,99 TL | ≈ 5,00 $ brüt |
| 70.500 Coin | 429,99 TL | ≈ 10,00 $ brüt |
| Bayi 480.000 Coin | 2.500 TL | ≈ 58,1 $ → **≈ 8.256 Coin / $** |
| Bayi yedek liste 1.000.000 Coin | 7.500 TL | ≈ 174 $ → ≈ 5.733 Coin / $ (canlı tablo doluysa kullanılmaz; **tutarsızlık**) |
| Maaş: 1 $ için gereken Elmas | seviyeye göre 10.638–12.227 | en cömert: seviye 3 (500 bin Elmas = 39 $ + 8 $ ajans) |
| Davet primi dahil en cömert | 10.549 Elmas / $ | — |
| Fasulye → Coin | 4.000 Coin / $ | 1 $ maaş Coin'e çevrilip yeniden hediye edilirse en çok ≈ 0,38 $ maaş üretir → **döngü yok** |

Seviye örnekleri (sesli tablo, varsayılan):

| Seviye | Elmas | Maaş (yüksek olan) | Ajans | Elmas / $ |
|---|---|---|---|---|
| 1 | 200.000 | 15 $ | 2 $ | 11.765 |
| 3 | 500.000 | 39 $ | 8 $ | **10.638** (en cömert) |
| 5 | 1.200.000 | 86 $ | 25 $ | 10.811 |
| 8 | 2.800.000 | 168 $ | 61 $ | 12.227 |
| 16–44 | 20M–2,5 milyar | — | — | 11.765 |

## 5. Kur değişiminin kârlılığa etkisi (senaryolar)

Varsayımlar (hepsi **doğrulanmadı**, mali müşavir ve sözleşme teyidi gerekir):
- KDV %20, satış fiyatına dahil.
- PayTR komisyonu %3,5. Play payı %15. Bayi satışında platform komisyonu yok; bayi tahsilatı platform dışında.
- Gider: maaş + ajans primi + %5 davet primi, en cömert seviye (10.549 Elmas / $).
- Senaryo, satılan Coin'in ne kadarının maaşa dönüştüğüdür:
  - **en kötü:** %100
  - **normal:** %60 (varsayım)
  - **iyimser:** %35 (varsayım)

  Gerçek oran canlı veriden ölçülmelidir: dönemde ödenen USD maaş + prim ÷ dönem satışının USD karşılığı (salt okunur
  sorgu, §8).
- Sunucu, destek, pazarlama, vergi dışı giderler **dahil değil**. Bu bir brüt katkı marjıdır.

Marj = (net gelir − yayıncı − ajans − davet) ÷ net gelir. 1 milyon Coin başına. **Planlama tabanı 1 $ = 51,00 TL**
(yönetim kararı, ANA KOMUT §2); 52 / 53 / 55 / 60 stres senaryosudur. 51 TL koda **sabit yazılmadı**: siparişte kullanılan
kur `fx_rates` tablosundaki geçerli sürümdür (§7.1). Hesap `backend/tools/usd_scenarios.mjs` ile yeniden üretilir; kalem kalem
tam döküm (KDV, mağaza, ödeme kuruluşu, yayıncı, ajans, davet, bayi payı) `docs/USD_KUR_SENARYOLARI.md` dosyasındadır.

| Kanal | Kur (TL/$) | Net gelir $ | En kötü | Normal | İyimser |
|---|---|---|---|---|---|
| Perakende web 7.000 (PayTR) | **51** | **96** | **%1,4** | **%40,8** | **%65,5** |
|  | 52 | 94 | **%−0,5** | %39,7 | %64,8 |
|  | 53 | 93 | **%−2,5** | %38,5 | %64,1 |
|  | 55 | 89 | **%−6,3** | %36,2 | %62,8 |
|  | 60 | 82 | **%−16,0** | %30,4 | %59,4 |
| Google Play 7.000 | **51** | **82** | **%−15,2** | **%30,9** | **%59,7** |
|  | 52 | 81 | **%−17,5** | %29,5 | %58,9 |
|  | 53 | 79 | **%−19,7** | %28,2 | %58,1 |
|  | 55 | 76 | **%−24,2** | %25,5 | %56,5 |
|  | 60 | 70 | **%−35,5** | %18,7 | %52,6 |
| Bayi 480K = 2.500 TL | **51** | **85** | **%−11,4** | **%33,2** | **%61,0** |
|  | 52 | 83 | **%−13,6** | %31,9 | %60,2 |
|  | 53 | 82 | **%−15,8** | %30,5 | %59,5 |
|  | 55 | 79 | **%−20,1** | %27,9 | %58,0 |
|  | 60 | 72 | **%−31,1** | %21,4 | %54,1 |

**Başa baş kur (en kötü durum):** perakende web ≈ 51,7 · bayi ≈ 45,8 · Play ≈ 44,3 TL/$.

**51 TL tabanında sonuç:** en kötü durumda (satılan Coin'in tamamı en cömert maaş seviyesine dönerse) yalnız perakende web
başa baş noktasının hemen altında kalıyor (%1,4); **Google Play ve bayi kanalı zararda**. 52 TL'de web de zarara geçiyor.
Normal ve iyimser senaryolar 60 TL'de bile pozitif. Bu tablo karar girdisidir; fiyat, maaş ve komisyon **değiştirilmedi**.

Okuma:
- Fiyatlar TL'de sabit kaldıkça her %10 kur artışı, en kötü durum marjını kanala göre 12–20 puan düşürüyor.
- Normal senaryoda kur 60 TL'ye çıksa bile marj pozitif kalıyor; risk, maaşa dönüşüm oranının yüksek olduğu dönemlerde
  ve Play/bayi kanalında yoğunlaşıyor.
- Bayi kanalı perakendeden ≈ %15 daha ucuz Coin veriyor. Bayiden alınan Coin en cömert seviyeye dönerse marj en ince
  bu kanalda kalıyor.

## 6. Maaş ve komisyonların sürdürülebilirliği

- **Maaş tablosu** (sesli ve görüntülü ayrı tablolar; görüntülü başlangıçta sesli tablonun kopyası) zaten USD. Kur
  değişimi maaşı değiştirmez, satış gelirinin USD değerini değiştirir. USD referanslı fiyat, kur riskini maaştan değil
  fiyattan yönetir.
- **En kötü durum, 43 TL/$:** perakende %17, bayi %6, Play %3 brüt katkı. Sunucu, destek ve vergi dışı giderler bundan
  karşılanacağı için Play ve bayi kanalı en kötü durumda **sürdürülemez sınırda**.
- **Ajans primi:** maaşın %13–38'i kadar (seviye 6'da 36 $ / 96 $). Yardımcı payı primin içinden çıktığı için ek maliyet
  değil. Davet primi %5 ek maliyet.
- **Görüntülü tablo:** canlıda sesliden farklı düzenlenmiş olabilir (**DOĞRULANMADI**). Döngü koruması iki tabloyu
  birlikte denetler (`cheapestDiamondsPerUsd(pay.levels, pay.videoLevels)`).
- Önerilen tablolar (`docs/MAAS_COIN_CIZELGESI.md` §6: Plan A / Plan B, panelde "Hazır tarife") en kötü durumu
  belirgin iyileştirir. Bu bir ticari karardır, bu çalışmada **uygulanmadı**.
- Kanıt: panelde **Maaş → Geri dönüş önizlemesi** (`paybackPreview`) aynı hesabı kayıtlı tablo ve paketlerle yapar. Bu
  önizleme TL→$ için tek kur ayarını (`payUsdtRateKurus`) kullanır; kur tablosu gelince ona bağlanmalıdır.

## 7. Önerilen USD finans tablosu (öneri, onay bekler)

### 7.1 Kur yönetimi
- **Tablo:** `fx_rates(id, base 'USD', quote 'TRY'|'AZN'|'EUR'|'USDT', rate NUMERIC(18,6), source, valid_at, fetched_at,
  version, status 'pending'|'approved'|'rejected', approved_by, approved_at)`. Yalnız ekleme yapılır; satır değişmez.
- **Kaynak (G3):** TRY için TCMB, AZN için CBA. USDT ayrı dijital varlıktır; kuru ödeme kanalından ya da onaylı ayardan
  gelir. Kaynak alınamazsa yeni kur yazılmaz, satış eski kurla **sessizce sürmez**. Son onaylı kurun yaşı eşiği geçerse
  (öneri 72 saat) panel uyarır ve owner kararı beklenir.
- **Güncelleme ve onay:** günlük çekim. Önceki onaylı kurdan sapma bant içindeyse (öneri ±%3) otomatik onay; bant dışıysa
  owner + 2FA onayı.
- **Geçmişe etki yok:** siparişler kendi kur sürümünü taşır. Bakiye, Fasulye ve kazanılmış hakediş kurdan etkilenmez.

### 7.2 Paket fiyatları (örnek, onay olmadan uygulanmaz)

Coin miktarları **aynı kalır**. Önerilen USD liste fiyatları bugünkü TL fiyatların 43 TL/$ karşılığıdır.

| Paket | USD liste | TL @43 | TL @50 |
|---|---|---|---|
| 7.000 Coin | 0,99 $ | 42,99 TL | 49,99 TL |
| 35.000 Coin | 4,99 $ | 214,99 TL | 249,99 TL |
| 70.500 Coin | 9,99 $ | 429,99 TL | 499,99 TL |

- **Yuvarlama:** TL = USD × onaylı kur, yukarı doğru en yakın ",99"a.
- **Bant:** fiyat yalnız hesaplanan değer mevcut fiyattan %3'ten fazla saparsa değişir. Böylece kullanıcı her gün fiyat
  değişikliği görmez.
- **Play:** Play Console fiyatları ayrıca yönetilir. Sistem yalnız Play'in bildirdiği tutarı kaydeder.

### 7.3 Bayi
- Toptan paket USD referanslı listelenir (örnek: 480.000 Coin = 58,14 $), TL karşılığı aynı kurla hesaplanır.
- Bayinin gerçek tahsilat para birimi ve tutarı ayrı alanda tutulur (G6).
- Ortalama stok maliyeti TL olarak kalır (G6: ana muhasebe para birimi TRY). Sipariş anı kuruyla USD karşılığı rapor
  için ayrıca tutulur.
- Hacim kademeleri ve bonuslar **değişmez**.

### 7.4 Hediye ve Elmas
1 Coin = 1 Elmas korunur. Hediye fiyatları Coin olarak kalır. Panelde "≈ USD" yalnız gösterim olarak eklenebilir;
geçmiş hediye kayıtları değişmez.

### 7.5 Maaş, ajans, Fasulye
- Tablolar zaten USD; değer değişmez.
- Çekim ödenirken TL kuru, TL tutarı ve kur kaynağı kaydedilir (yeni sütunlar). Kazanılmış hakediş kurla azalmaz.
- Fasulye → Coin kurları (4.000) onaysız değişmez. Bunlar Coin'in USD değeriyle (≈ 7.000–8.250 Coin/$) karşılaştırılarak
  ayrıca karar verilir.

## 8. Finansal raporlama tasarımı

| Gösterge | Para birimi | Kaynak | Bugün var mı? |
|---|---|---|---|
| Coin satışının USD değeri | USD | sipariş USD referansı | **Yok** (USD alanı yok) |
| Gerçek tahsilat | TRY / USDT | `payment_orders.amount_minor`, `currency` | Var (Play hariç) |
| Sağlayıcı komisyonu | tahsilat para birimi | yeni `provider_fee_minor` | **Yok** |
| Yayıncı hakedişi | USD | `host_statements` | Var |
| Ajans primi / asistan / davet | USD | `agency_statements`, `assistant_statements`, `referral_statements` | Var |
| Bayi stok ve satış kârı | TRY | `dealer_transactions.cost_try` / `price_try` | Var (TL) |
| Brüt ve net gelir | USD ve TRY ayrı | yukarıdakilerin birleşimi | **Yok** |
| Kur farkı | TRY | sipariş kuru ↔ ödeme kuru | **Yok** |
| İade ve ters ibraz zararı | USD ve TRY ayrı | G4 kayıtları (PR-6) | **Yok** |
| Ülke ve kanal bazlı tahsilat | TRY / USDT | sipariş ülke ve kanal alanları (PR-3/PR-4) | **Yok** |

**Gerçek dönüşüm oranı ölçümü** (salt okunur, canlıda çalıştırılmadı): dönemde ödenen maaş, prim, asistan ve davet
toplamı (USD) ÷ aynı dönemdeki sipariş TL toplamının o günkü kurla USD karşılığı. Kur tablosu olmadan bu oran ancak
yaklaşık hesaplanır.

## 9. Geçiş planı (veri kaybı yok, geçmiş değişmez)

1. **Yalnız eklemeli şema:** yeni tablo `fx_rates`, siparişe ve çekime yeni sütunlar. Mevcut sütunlar ve kayıtlar
   değişmez.
2. **Eski siparişler:** USD alanları boş kalır ("kur bilinmiyor"). Tahminle **doldurulmaz**. Raporlar bu siparişleri
   ayrı satırda gösterir.
3. **Fiyat geçişi:** önce yalnız önizleme (bugünkü TL fiyat ↔ USD listeden hesaplanan TL; hiçbir şey değişmez). Owner
   onayından sonra fiyat güncellenir. `coin_packages` zaten `finance_guard` (migration 128) ile korunuyor.
4. **Maaş ve hakediş:** kapanmış dönemler değişmez. Tablo değişikliği olursa sözleşmedeki 15 günlük duyuru süresi
   geçerlidir (`MAAS_COIN_CIZELGESI.md` §16).
5. **Geri alma:** her PR'ın geri alma betiği yalnız eklenen tablo ve sütunları kaldırır. Fiyat değişikliği eski satır
   değerine döndürülür (önceki değer `financial_audit_logs`'ta).

## 10. PR sırası (`FINANCIAL_REMEDIATION_PLAN.md` ile birleşik)

| Sıra | PR | İçerik | Para akışını değiştirir mi? | Onay |
|---|---|---|---|---|
| 1 | **PR-2** | IBAN ve hesap gizleme (loglar, API, panel) + kayıtlı tam görüntüleme | Hayır | — (kodlandı) |
| 2 | **PR-8** | `agency_commissions` yeni yazımı kapatma | Hayır | Canlı sayım 0 olmalı |
| 3 | **PR-3U** | `fx_rates` + sipariş anlık görüntüsü (USD referans, kur sürümü, gerçek tahsilat, sağlayıcı komisyonu) | Hayır (yalnız kayıt) | Kur kaynağı ve bant kararı |
| 4 | **PR-3P** | USD referanslı fiyat **önizlemesi** (panel, salt okunur) + maaş önizlemesini kur tablosuna bağlama | Hayır | — |
| 5 | **PR-3F** | Onaylı fiyat güncelleme akışı (owner + 2FA, bant, yuvarlama) | **Evet** (fiyat) | USD liste fiyatları |
| 6 | **PR-U1** | Çekim ödemesinde TL kuru, TL tutarı ve kur kaynağı kaydı | Hayır | — |
| 7 | **PR-U2** | Finans raporu (USD ve TRY ayrı) | Hayır | — |
| 8 | **PR-7a** | G7 kimlik doğrulama kapısı (çekim + Fasulye → bayi) | **Evet** (çekim koşulu) | Duyuru tarihi |
| 9 | PR-4, PR-5, PR-6, PR-9, PR-10, PR-T, PR-11 | Mevcut plandaki sırayla | — | — |

## 11. Test senaryoları (her PR için)

- **Kur:**
  - kaynak alınamazsa yeni kur yazılmaz;
  - eski kurla sessiz satış olmaz;
  - bant dışı değişiklik owner + 2FA olmadan onaylanamaz;
  - `fx_rates` satırı güncellenemez ve silinemez (rol testi).
- **Sipariş:** kur değişse bile sipariş kendi USD tutarını ve kur sürümünü korur; aynı ödeme bildirimi iki kez Coin
  yüklemez.
- **Fiyat:** yuvarlama sınır değerleri (,99), bant içi kurda fiyat değişmez, finance_guard owner dışı değişikliği reddeder.
- **Maaş:** kapanmış dönemin USD tutarı kur değişiminden etkilenmez. Çekim ödenince TL kuru kaydedilir, USD tutarı değişmez.
- **Rapor:** USD ve TRY sütunları hiçbir toplamda birleşmez. Eski (kursuz) siparişler ayrı satırda.
- **TR + AZ:** aynı paket, aynı Coin; ülke yalnız raporda ayrışır.
- **Regresyon:** mevcut e2e (dolar cüzdanı, bayilik v2, bayi API, Paket 1 owner kapısı) ve `reconcile.test.js`.

## 12. Güvenlik bulguları (ayrı takip; `docs/OPEN_RISKS.md`)

- **SEC-G7-1:** Çekim yalnız telefon doğrulamasıyla açılıyor; kimlik doğrulaması ve IBAN sahipliği aranmıyor
  (`usd_wallet.service.js` `requestWithdrawal`).
- **SEC-G7-2:** Fasulye → bayi aktarımında hiçbir kimlik kapısı yok (`transferToDealer`). Bayi karşılığını platform
  dışında nakit öderse bu, **kimliksiz para çekme yoludur**.

Düzeltme PR-7a'dadır; duyuru tarihi owner kararıdır.

## 13. Yönetimden beklenen kararlar

1. USD liste fiyatları (öneri: bugünkü TL fiyatların 43 TL/$ karşılığı: 0,99 / 4,99 / 9,99 $).
2. Kur kaynağı ayrıntısı: TCMB döviz alış, satış ya da efektif satış. Güncelleme saati.
3. Otomatik onay bandı (öneri ±%3) ve en eski kur yaşı (öneri 72 saat).
4. TL yuvarlama kuralı (öneri: yukarı ",99").
5. Bayi toptan USD listesi; yedek listedeki tutarsızlığın (1M = 7.500 TL) giderilmesi.
6. Fasulye → Coin ve bayi kurları (bugün 4.000; değişiklik ancak ayrı onayla).
7. Maaş tablosu: bugünkü tablo mu, `MAAS_COIN_CIZELGESI.md` Plan A / Plan B mi (ticari karar; bu belge değiştirmez).
