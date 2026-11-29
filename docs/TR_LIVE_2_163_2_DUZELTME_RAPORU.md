# TR Live 2.163.2 — Çelişki Düzeltmeleri + finance_guard Güvenlik Düzeltmesi: GEÇTİ / KALDI

Tarih: 2026-11-29 · Sürüm: 2.163.2. Canlı Oracle'a bağlanılmadı, canlı veritabanına dokunulmadı, dağıtım yapılmadı, gerçek
bakiye işlenmedi, gerçek anahtar üretilmedi. Tüm testler bu ortamda gerçek PostgreSQL ile çalıştırıldı; madde 3 için doğrudan
PostgreSQL (rol ayrımlı) testleri sunulmuştur.

Kod commit'i: `eae2111` (tam: eae2111d1e9401ab47c6ae6055143416dc2032ca) (dal `ccr-80e047e0-r0c4op`).

| Madde | Sonuç |
|---|---|
| 1. Owner 7 günlük saklama + onaylı silme (gerçekten uygulandı; rapor çelişkisi düzeltildi) | **GEÇTİ** |
| 2. Haftalık 10.000.000 Coin sınırı tamamen kaldırıldı (rapor çelişkisi düzeltildi) | **GEÇTİ** |
| 3. finance_guard taklit açığı | **owner→kullanıcı Coin üretimi: GEÇTİ (kapatıldı, doğrudan PG kanıtı)** · bayi/Fasulye/ayar türleri: **AÇIK/KALDI** (gerekçe + öneri aşağıda) |
| 4. Önceki dört güvenlik düzeltmesi korundu | **GEÇTİ** |

---

## Madde 1 — Owner 7 günlük saklama + onaylı silme: **GEÇTİ** (zaten uygulanmıştı; çelişki düzeltildi)

Silme ZATEN uygulanmıştı (2.163.1, Konu 0). Haklı olduğunuz nokta: 2.163.1 raporunda önceki sürümden kalma, "silme
eklenmedi" diyen **çelişkili cümleler** vardı. O cümleler düzeltildi (artık "GEÇERSİZDİR" notuyla). Gerçek davranış:

- Owner'ın kullanıcıya özel Coin yüklemeleri gizli `owner_adjust` türüyle yazılır (hiçbir ekranda görünmez).
- Sunucu panelinde "Sahip özel Coin işlemleri" bölümü: kayıtlar listelenir; **7 günü dolanlar "SIL" onayıyla veritabanından
  gerçekten silinir**, 7 günü dolmayanlar silinemez.
- Silme, kullanıcı bakiyesini / hediye / Diamond / maaş / çekim kayıtlarını bozmaz; mutabakat tabanı aynı işlemde düzeltilir.

**Finansal bağımlılık + silme testi (gerçek PostgreSQL, bu turda tekrar doğrulandı):**

| Adım | Sonuç |
|---|---|
| Seed: owner_adjust +300k(10g), +50k(2g), +400k(8g); hediye −20k; taban alındı | mutabakat farkı 0 |
| 7 günü dolanları sil | silindi=2 (700k), kalan owner_adjust=50k (7g dolmayan korundu) |
| Silme sonrası mutabakat farkı | **0** (yanlış alarm yok) |
| Kullanıcı bakiyeleri | değişmedi |
| Hediye satırı | duruyor |

`wallet_transactions`'a hiçbir foreign key bağlı değildir (doğrulandı) → silme zincirleme etki yaratmaz.

## Madde 2 — Haftalık 10.000.000 Coin sınırı tamamen kaldırıldı: **GEÇTİ**

Kaldırma 2.163.1'de yapılmıştı; 2.163.1 raporundaki "korundu/emniyet freni" cümlesi çelişkiliydi, düzeltildi. Bu turda
**kod, API ve testlerde** hiçbir haftalık limit kalmadığı ayrıca doğrulandı:

- Kod: `dealer_promo.rules.js`'den `WEEKLY_PROMO_LIMIT` ve `assertWeeklyPromo` **silindi**; rotada sınır denetimi ve 409
  hatası **yok**. GET `/api/admin/dealer-promos` → `weeklyLimit: null`, `remainingThisWeek: null`.
- i18n: artık kullanılmayan "Haftalık bayi ödül sınırı 10.000.000 Coin…" mesajı **9 dilin hepsinden kaldırıldı**.
- Test: e2e'de 10M üstü ödül (17M) artık **reddedilmiyor**, bakiyeye ekleniyor; birim testi sınır testinden arındırıldı.
- Bayi ödülünün diğer işleyişi (gizli defter, gizli denetim kaydı, 50 bayi/istek girdi sağlığı) değişmedi.

## Madde 3 — finance_guard taklit açığı

### Doğrudan PostgreSQL testi (rol ayrımlı: trlive_app, trlive_owner, süper kullanıcı)

**Önce (yalnızca migration 128):** `trlive_app` rolü oturum değişkenini owner'a ayarlayıp Coin bastı — **AÇIK**:
```
trlive_app> SELECT set_config('trlive.finance_actor', '<owner-uuid>', true);
trlive_app> INSERT INTO wallet_transactions(..., 'owner_adjust', 999999, ...);   → INSERT 0 1  (BAŞARILI = taklit)
```

### Düzeltme (migration 129) + sonuç: **owner→kullanıcı Coin üretimi GEÇTİ (kapatıldı)**

owner→kullanıcı Coin üretimi (`owner_adjust`, `admin_adjustment`) artık yalnızca **owner yetkili bir veritabanı rolü**
(trlive_owner üyesi ya da süper kullanıcı = sunucu paneli) tarafından yazılabilir. Oturum değişkeni tek başına yetmez;
uygulama rolü bu satırları **hiçbir değişkenle** yazamaz.

```
=== 1) trlive_app owner_adjust basmayı dener →  ERROR: finance_guard: owner Coin üretimi yalnızca sunucu panelinden
                                                       (owner yetkili bağlantı) yapılabilir; uygulama rolü bu işlemi yapamaz
       owner_adjust satırı: 0   (ENGELLENDİ)
=== 2) PANEL (süper kullanıcı) owner_adjust basar → INSERT 0 1   (owner_adjust satırı: 1)
=== 3) trlive_app NORMAL hediye basar → INSERT 0 1   (etkilenmez)
=== 4) trlive_app bayi stok (dealer_credit) → INSERT 0 1   (app-side, işleyişi değişmedi)
```

Owner artık kullanıcıya özel Coin'i **sunucu panelinden** ("Sahip özel Coin işlemleri" → "Kullanıcıya özel Coin yükle/düş")
yapar. HTTP ile panel testi: +5000 yükleme (bakiye 1000→6000, gizli owner_adjust satırı), negatife düşürme reddi, olmayan
kullanıcı reddi — hepsi doğru; aynı sırada trlive_app'in owner_adjust denemesi reddedildi.

Uygulama ucu (`POST /api/admin/users/:id/coins`) owner özel Coin (owner_adjust) için artık **409** döner ve panele
yönlendirir (bütçe basımları — test/telafi/pazarlama — uygulamada kalır).

### Hâlâ AÇIK (dürüst bildirim): bayi, Fasulye ve ekonomi ayarı türleri — **KALDI**

Aynı taklit, şu türler için **hâlâ mümkündür** (uygulama rolü oturum değişkenini ayarlayıp yazabilir):
`dealer_transactions` (bayi stok 'credit', ödül 'promo', talep onayı 'admin_topup'), `usd_transactions` (Fasulye
'admin_adjust'), manuel ödeme onayı, ekonomi ayarları (`app_config`), Coin paketleri, maaş tabloları.

**Neden kapatılmadı (teknik gerçek):** Uygulamanın bu işlemleri yapabildiği HER mekanizma, uygulama bağlantısını ele
geçiren bir saldırgan tarafından da kullanılabilir — oturum değişkeni, imzalı belirteç ya da SECURITY DEFINER fonksiyon fark
etmez; hepsi uygulama rolüne açık olmak zorundadır (meşru işlem uygulamadan yapılıyorsa). Tek gerçek çözüm, o işlemi
uygulamadan alıp **yalnızca owner panelinden** (süper kullanıcı) yapılır hale getirmektir — tıpkı Coin üretiminde yaptığımız
gibi. owner→kullanıcı Coin için bunu yaptım. Bayi ödülü için ise sizin kesin talimatınız **"mevcut işleyişini değiştirme"**;
bayi ödülünü panele taşımak tetikleme yerini değiştirir. Bu yüzden onu ve benzer bayi/Fasulye işlemlerini **bu turda
taşımadım** ve GEÇTİ olarak işaretlemiyorum.

**Gerçekçi risk düzeyi:** Bu taklit, saldırganın `trlive_app` veritabanı bağlantısıyla **ham SQL çalıştırabilmesini**
gerektirir. Bu da ya trlive_app şifresine erişim (sunucu dosyalarına erişim = sunucu ele geçirme, önceki raporlarda kapsam
dışı sayıldı) ya da uygulamada bir **SQL enjeksiyon açığı** gerektirir. Uygulama baştan sona parametreli sorgular kullanır
(SQL enjeksiyonu beklenmez). Yine de owner→kullanıcı Coin üretimi — en yüksek değerli, doğrudan nakde çevrilebilir mint —
artık bu düzeyde bile taklit edilemez.

**Öneriniz için karar:** Bayi stok/ödül/talep onayını ve Fasulye düzeltmesini de **owner paneline taşımamı** onaylarsanız
(bayi ödülünün etkisi/işleyişi birebir aynı kalır, yalnızca tetikleme sunucu paneline geçer), bu türlerin taklidini de
tamamen kapatırım. Onayınızı bekliyorum; işleyiş değişikliği olduğu için sizin kararınız olmadan yapmadım.

## Madde 4 — Önceki dört güvenlik düzeltmesi korundu: **GEÇTİ**

Değiştirilmedi; regresyonla doğrulandı:
- Geri dönüş güvenliği (finance_guard migration 128 + 129; eski sürümde Coin üretilemez).
- Otomatik güncelleme sağlık kontrolü + otomatik geri dönüş (`update.sh`).
- Node 24.22.3 / TRLB2 (öz-test + 9 test + panel provası, gerçek Node 24.22.3).
- Ayrı ortam yedek kurtarma (`restore.sh`).

## Testler (bu ortam)

| Test | Sonuç |
|---|---|
| e2e, uygulama trlive_app rolüyle (E2E_DB_ROLES=1) | ✅ 65/65 |
| e2e, normal | ✅ 64/64 (+1 yalnızca rol modunda) |
| Birim testleri | ✅ 580/580 (3 ortam testi atlandı) |
| `npm run check` | ✅ |
| Yönetim paneli tür denetimi (tsc) | ✅ |
| Doğrudan PG: owner→kullanıcı Coin taklidi (önce AÇIK, sonra ENGELLENDİ) | ✅ |
| Panel owner Coin yükleme (HTTP, rol ayrımlı DB) | ✅ |
| 7 günlük silme + mutabakat tabanı | ✅ |

## Değişen dosyalar (bu tur)

| Dosya | Değişiklik | Madde |
|---|---|---|
| `backend/src/migrations/129_finance_guard_role.sql` | owner→kullanıcı Coin üretimi için owner-rol zorunluluğu (taklit engeli) | 3 |
| `backend/src/modules/admin/admin_coins.routes.js` | owner özel Coin (owner_adjust) uygulamadan 409 → panele yönlendirme | 3 |
| `deploy/oracle/panel/server.mjs` | "Kullanıcıya özel Coin yükle/düş" formu (süper kullanıcı mint) | 3 |
| `backend/e2e/api.e2e.js` | panel-eşdeğeri owner mint yardımcısı; owner coin uçları 409 bekler | 3 |
| `backend/src/shared/i18n/messages.*.json` | kullanılmayan haftalık-sınır mesajı kaldırıldı; yeni 409 mesajı 9 dilde | 2, 3 |
| `backend/src/modules/.../dealer_promo.rules.js`, `admin_dealers.routes.js`, `web/panel/.../dealers.tsx` | (2.163.1) haftalık sınır yok | 2 |
| `docs/TR_LIVE_2_163_1_SON_4_DUZELTME_RAPORU.md` | çelişkili cümleler düzeltildi | 1, 2 |

## Canlı öncesi not

2.163.2 yüklendikten sonra owner, kullanıcıya özel Coin'i **sunucu panelinden** yapar (uygulama ekranından değil). Bu
koruma rol ayrımı (trlive_app) açıkken tam etkilidir; rol ayrımı yapılmadan uygulama süper kullanıcıdır ve bu korumanın
ötesindedir (rol ayrımı ön koşul). Canlıda hiçbir işlem yapılmadı.
