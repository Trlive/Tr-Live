# TR Live 2.163.3 — Son Finansal Yetki Denetimi ve Canlı Öncesi Kapanış: GEÇTİ / KALDI

Tarih: 2026-11-29 · Sürüm: 2.163.3. Canlı Oracle'a bağlanılmadı, canlı veritabanına dokunulmadı, dağıtım yapılmadı,
gerçek bakiye değiştirilmedi, gerçek anahtar üretilmedi. Tüm testler bu ortamda gerçek PostgreSQL ile çalıştırıldı;
madde 1 ve 3 için doğrudan PostgreSQL rol testleri sunulmuştur.

Kod commit'i: `0c9e570` (tam: 0c9e5702e318be0c3a7b6af37623a20b29df991b) (dal `ccr-80e047e0-r0c4op`). Migration'lar: 128 (finance_guard), 129, **130 (ayrı finans rolü)**.

| Madde | Sonuç |
|---|---|
| 1. Finansal işlemlerin yetki ayrımı (8 işlem) | **GEÇTİ** (hepsi; ayrı finans bağlantısıyla) |
| 2. Owner 7 günlük saklama/silme politikası doğrulaması | **GEÇTİ** |
| 3. Test zorunlulukları | **GEÇTİ** |
| 4. Teslim raporu | bu belge |

Açık kalan güvenlik riski gizlenmedi; bölüm "Kalan risk"te açıkça yazılmıştır.

---

## Çözümün özü: ayrı, sınırlı yetkili finans bağlantısı (migration 130)

İstediğiniz gibi, bir **SECURITY DEFINER fonksiyonu tek başına çözüm olarak sunulmadı**. Bunun yerine **ayrı bir veritabanı
rolü ve bağlantısı** tasarlandı:

- `trlive_app` — uygulamanın normal bağlantısı. Mali kayıt (Coin/Fasulye/bayi mint, onay, ekonomi ayarı) **YAZAMAZ**.
- `trlive_finance` — **ayrı şifreli** bağlantı. Yalnızca uygulamanın işletme sahibi (requireOwner + 2FA) mali uçları bunu
  kullanır (`FINANCE_DATABASE_URL`). "minter" yetkisine sahiptir.
- `trlive_minter` — NOLOGIN işaret rolü; guard bunu arar. `trlive_owner` (migration) ve `trlive_finance` üyedir; sunucu
  paneli süper kullanıcıdır. `trlive_app` **üye değildir**.

`finance_guard` (migration 130) korunan HER mali yazmada iki şeyi birden ister: (a) işletme sahibi işareti
(`trlive.finance_actor`), (b) **yazan bağlantının minter olması**. `trlive_app` işareti taklit etse bile minter olmadığı
için reddedilir; ayrıca `SET ROLE trlive_finance` ile de geçemez (ayrı login + şifre, üye değil). Node tarafında, işletme
sahibi mali isteği (`currentFinanceActor()` set) otomatik olarak finans havuzundan (trlive_finance) yürür; **bayi
promosyonunun tetikleme akışı, API'si ve kullanıcı deneyimi değişmez** — yalnızca arkadaki DB bağlantısı değişir.

Rol ayrımı yoksa (trlive_minter yok) kontrol yalnızca işarete düşer (eski sürüme/geri dönüşe karşı korur); rol ayrımı
olmadan uygulama zaten süper kullanıcıdır — rol ayrımı bu korumanın ön koşuludur.

---

## Madde 1 — İşlem bazında yetki ayrımı: **GEÇTİ**

Her işlem için: API (requireOwner = owner + 2FA), yazılan korumalı kayıt, yetki kontrolü, ve **doğrudan SQL saldırısı**
(trlive_app `set_config('trlive.finance_actor', owner)` + yazma) sonucu.

| # | İşlem | API (requireOwner) | Korumalı kayıt | trlive_app SQL saldırısı | trlive_finance |
|---|---|---|---|---|---|
| 1 | Bayi stok yükleme/düşme | `POST /api/admin/dealers/:id/coins` | `dealer_transactions 'credit'` | **ENGELLENDİ** ✓ | yazar ✓ |
| 2 | Bayi promosyon / etkinlik ödülü | `POST /api/admin/dealer-promos` | `dealer_transactions 'promo'` | **ENGELLENDİ** ✓ | yazar ✓ (UX değişmedi) |
| 3 | Bayi talep onayı | `POST /api/admin/topup-requests/:id/review` (approve) | `dealer_transactions 'admin_topup'` | **ENGELLENDİ** ✓ | yazar ✓ |
| 4 | Fasulye düzeltme | `POST /api/admin/usd/adjust` | `usd_transactions 'admin_adjust'` | **ENGELLENDİ** ✓ | yazar ✓ |
| 5 | Manuel ödeme onayı | `POST /api/admin/payments/orders/:no/confirm` | `payment_orders status→paid, decided_by` | **ENGELLENDİ** ✓ (durum 'created' kaldı) | yazar ✓ (paid) |
| 6 | Coin paketleri | `POST/PUT /api/admin/coin-packages…` | `coin_packages` | **ENGELLENDİ** ✓ | yazar ✓ |
| 7 | Maaş tabloları | `PUT /api/admin/agencies/pay-levels` | `host_pay_levels(_video)` | **ENGELLENDİ** ✓ | yazar ✓ |
| 8 | Ekonomi ayarları | `PUT /api/admin/app-config` (ekonomi anahtarları) | `app_config` (lucky*/usd*/pay*/altBilling*) | **ENGELLENDİ** ✓ | yazar ✓ |
| + | Owner→kullanıcı özel Coin | **sunucu paneli** (uygulama ucu 409) | `wallet_transactions 'owner_adjust'` | **ENGELLENDİ** ✓ | panel (süper) yazar ✓ |
| + | Kullanıcıya bütçe basımı (test/telafi/pazarlama) | `POST /api/admin/users/:id/coins` (budgetKey) | `wallet_transactions 'system_test'…` | **ENGELLENDİ** ✓ | yazar ✓ |

Ek olarak:
- `trlive_app`, `SET ROLE trlive_finance` **yapamaz** (permission denied) — rol yükseltemez.
- Ödeme sağlayıcısı bildirimi (webhook, `decided_by` NULL) `trlive_app` ile çalışmaya devam eder (korunmaz, mint değildir).
- Normal kullanıcı işlemleri (hediye, satın alma) etkilenmez — `trlive_app` ile çalışır.

**Doğrudan PostgreSQL çıktısı (rol ayrımlı DB):**
```
trlive_app + finance_actor taklidi:  owner_adjust → ENGELLENDİ · system_test → ENGELLENDİ · usd admin_adjust → ENGELLENDİ
                                      dealer promo → ENGELLENDİ · dealer credit → ENGELLENDİ · coin paketi → ENGELLENDİ
                                      maaş tablosu → ENGELLENDİ · ekonomi ayarı → ENGELLENDİ · manuel ödeme onayı → ENGELLENDİ
trlive_finance:                       aynı işlemler → GEÇER (yazar)
trlive_app SET ROLE trlive_finance:   permission denied
```

## Madde 2 — Owner 7 günlük saklama/silme politikası: **GEÇTİ** (doğrulandı; değiştirilmedi)

| Doğrulama | Sonuç |
|---|---|
| İlk 7 gün kayıtlar yalnızca Owner'da | ✅ Gizli `owner_adjust` türü hiçbir uygulama/yönetim ekranında görünmez; yalnızca sunucu panelinde (PANEL_PASSWORD) listelenir |
| 7 gün dolmadan silinmez | ✅ Silme SQL'i `created_at < now() - interval '7 days'`; 7 günü dolmayan hem SQL'de hem arayüzde kilitli |
| Silme Owner'ın açık onayıyla | ✅ Panelde "SIL" yazma zorunlu; başka yol yok |
| Silme kullanıcı bakiyesini / diğer finansal kayıtları değiştirmez | ✅ Yalnızca `owner_adjust` satırları ve mutabakat tabanı; `users.coins`, hediye, Diamond, maaş, çekim değişmez (test) |
| `wallet_recon_baseline` değişiminin etkisi açıklanıyor | ✅ Aşağıda |
| Silme sonrası toplamların bağımsız bütünlük kontrolü | ✅ Aşağıda |

**`wallet_recon_baseline` neden ve nasıl değişiyor (denetim/mutabakat etkisi):** Günlük mutabakat şu değişmezi kontrol eder:
`users.coins − taban.coins == Σdefter − taban.led_coins`. Bir `owner_adjust +M` satırı silinince `Σdefter` M azalır; değişmez
bozulur ve **her gün büyüyen yanlış bir "kayıtsız bakiye" alarmı** oluşurdu. Silmeyle **aynı işlemde**, etkilenen her
kullanıcının `taban.led_coins` değeri M azaltılır — silinen tutar tabana "önceden var olan" gibi katılır. Bu bir **örtbas
değildir**: matematiksel olarak tutarlı bir yeniden tabanlama; silinmeyen her kaydın mutabakatı aynen çalışmaya devam eder.
Bu nedenle silme sonrası mutabakat farkı **0** kalır (yanlış alarm yok) ve tabanın ne kadar/niçin değiştiği değiştirilemez
makbuzda (count + toplam) durur.

**Bağımsız bütünlük kontrolü (silme sonrası, gerçek PG testi):**

| Adım | Sonuç |
|---|---|
| Seed: owner_adjust +300k(10g)/+50k(2g)/+400k(8g), hediye −20k; taban alındı | mutabakat farkı **0** |
| 7 günü dolanları sil (700k, 2 satır) | kalan owner_adjust=50k (7g dolmayan korundu) |
| **Silme sonrası mutabakat farkı** | **0** (bağımsız yeniden hesapla: `(users.coins−taban.coins)−(Σdefter−taban.led_coins)` = 0) |
| Kullanıcı bakiyeleri / hediye satırı | değişmedi / duruyor |

`wallet_transactions`'a hiçbir foreign key bağlı değildir → silme zincirleme etki yaratmaz. Ayrıca sunucu panelinde salt
okunur **Mutabakat kanıtı** (taban al / karşılaştır) aracı, kesim anından önceki tüm finansal tabloların sayı ve
toplamlarını bağımsız karşılaştırır.

## Madde 3 — Test zorunlulukları: **GEÇTİ**

| Zorunluluk | Kanıt | Sonuç |
|---|---|---|
| Doğrudan PostgreSQL rol testleri | 8 işlem + owner_adjust/budget için trlive_app ENGELLENDİ, trlive_finance GEÇER; SET ROLE reddi | ✅ |
| Yetkisiz SQL işlem testleri | trlive_app finance_actor taklidiyle mint/onay denemeleri reddedildi | ✅ |
| API yetki testleri | e2e: owner-only uçlar (403 owner_only / mfa_required), owner (finans havuzu) geçer | ✅ |
| Normal bayi promosyon/ödül akışı regresyon | e2e "Bayi etkinlik / promosyon ödülü" rol modunda finans havuzuyla geçti; UX/akış değişmedi | ✅ |
| Owner işlemleri ve MFA | e2e Paket 1 + Konu 1: 2FA'sız 403 mfa_required, owner 2FA ile geçer | ✅ |
| Mutabakat ve silme | 7 günlük silme + taban düzeltme, fark 0 | ✅ |
| e2e (E2E_DB_ROLES=1, uygulama trlive_app) | **66/66** | ✅ |
| e2e (normal) | **64/64** (+2 yalnızca rol modunda) | ✅ |
| Birim testleri | **580/580** (3 ortam testi atlandı) | ✅ |
| `npm run check`, panel tsc | ✅ | ✅ |
| Yeni e2e: "Konu 3: mali kayıtları yalnızca ayrı finans bağlantısı yazabilir" | ✅ (rol modunda) | ✅ |

## Değişen dosyalar (bu tur)

| Dosya | Değişiklik |
|---|---|
| `backend/src/migrations/130_finance_minter.sql` | finance_guard: korunan TÜM mali yazmalarda minter rolü zorunlu |
| `deploy/oracle/db_roles.sql` | `trlive_minter` + `trlive_finance` rolleri, üyelik, bağlantı yetkisi |
| `deploy/oracle/db_roles.sh` | FINANCE_DB_PASSWORD üretimi + canlı rol sınamasına minter/finance kontrolleri |
| `deploy/oracle/install.sh` | `FINANCE_DATABASE_URL` (trlive_finance) stack.env'e |
| `backend/src/infrastructure/database/database.js` | ayrı finans havuzu; owner mali isteği (finance_actor) finans havuzundan yürür |
| `backend/e2e/api.e2e.js` | rol modunda FINANCE_DATABASE_URL; "Konu 3" doğrudan rol testi |

## Kalan risk (gizlenmedi)

- **Tam Node süreç ele geçirme (RCE):** Node süreci hem trlive_app hem trlive_finance kimlik bilgilerini bellekte tutar.
  Süreci tümüyle ele geçiren biri finans bağlantısını da kullanabilir. Bu, sunucu root ele geçirme ile aynı seviyedir ve
  owner rolü/rol ayrımı buna karşı bağımsız güvence olarak sunulmaz (önceki raporlardaki not geçerli). Bu düzeltmenin
  hedefi — ve kapattığı — **trlive_app rolünün/bağlantısının** ele geçirilmesi (şifre sızması ya da SQL enjeksiyonu)
  durumunda yetkisiz mali kayıt oluşturulması/onaylanmasıdır; bu artık **engellenmiştir**.
- **Rol ayrımı ön koşuldur:** Sunucu panelinden "Rolleri ayır" yapılmadan uygulama süper kullanıcıdır ve bu korumanın
  ötesindedir. Canlı kurulumda rol ayrımı uygulanmalıdır.
- **Sunucu paneli:** owner→kullanıcı özel Coin ve yedek/rol işlemleri süper kullanıcı panelinden yapılır; PANEL_PASSWORD
  güçlü tutulmalı.

## Canlı öncesi

Bu aşamada hiçbir canlı kurulum/dağıtım yapılmadı. Canlıda: 2.163.3 yüklenir → panelden rol ayrımı uygulanır (trlive_app +
trlive_finance + trlive_minter oluşur, FINANCE_DATABASE_URL yazılır) → owner/MFA kurulur. Rol ayrımı uygulanınca bu
koruma tam etkilidir.
