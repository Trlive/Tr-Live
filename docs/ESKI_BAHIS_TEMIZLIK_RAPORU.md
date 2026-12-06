# Eski bahis / King Bahsi / Wild King kalıntıları — temizlik raporu (v2.163.4)

Taranan sürüm: **2.163.3** (yüklediğiniz zip). Teslim: **2.163.4**. Canlı veritabanına dokunulmadı; hiçbir mali kayıt silinmedi ya da değiştirilmedi.

## 1. Kısa sonuç

1. **"King Bahsi" ve "Wild King" ifadesi deponun hiçbir dosyasında yok** (metin, ikili dosya, arşiv: 0 eşleşme). Panelde gördüğünüz kayıt **koddan değil, veritabanındaki veriden** geliyor.
2. Dünkü ekran görüntünüz (29.11.2026 22:19–22:20) **iki Coin'li oyunun canlıda çalıştığını** kanıtlıyor: Kedi Çarkı ve "Wild King".
3. Adı "bahis modülü" olan **birinci taraf bir modül artık yok** (kaldırılmış). Ama Coin'i tur başına düşüp yatıran **iki mekanizma çalışıyor**; adlandırma bunu değiştirmez.
4. **Kritik bulgu:** panelden etkinlik ya da oyun paketi silmek, o etkinliğin **tüm mali sipariş/tur geçmişini de siliyordu** (ON DELETE CASCADE). "King Bahsi" kaydını panelden silmek tam yasakladığınız şeyi yapardı. Düzeltildi (arşivleme).
5. "Wild King bahsi" satırlarını **bu depodaki kod yazmamış**; kimin yazdığı bu ortamdan KESİN söylenemez (bölüm 2.4).

## 2. "King Bahsi" nereden geliyor — kanıtlar

### 2.1 Depoda arama
| Arama | Sonuç |
|---|---|
| `King Bahsi`, `King Bahis`, `Wild King` (tüm metin, ikili dosya, zip) | **0 eşleşme** |
| depoda zip/arşiv | yok |
| `Kedi Çarkı` / `kedi` / `çark` / `wheel` | adıyla **yok**; yalnızca "Şans Çarkı" adlı `soon` yer tutucusu (migration 080 tohumu) |
| `king` sözcüğü (71 satır) | bahisle ilgisiz kullanımlar (haftalık etkinlik sıralaması, rozet, tema) |

### 2.2 Ekran görüntüsü (uygulama → Cüzdan ve Coin geçmişi)
| Saat | Başlık (tür etiketi) | Altyazı (`description`) | Tutar |
|---|---|---|---|
| 22:20 | Etkinlik kaybı | **Wild King bahsi** | −200 Coin |
| 22:20 | Etkinlik kazancı | **Wild King kazancı** | +2.404 Coin |
| 22:20 | Etkinlik kaybı | **Wild King bahsi** | −200 Coin |
| 22:19 | Etkinlik kazancı | Etkinlik kazancı: Kedi Çarkı | +22.500.000 Coin |
| 22:19 | Etkinlik kaybı | Etkinlik kaybı: Kedi Çarkı | −100.000 Coin (×2) |

Uygulama altyazı olarak `description` alanını olduğu gibi çiziyor (`misc_screens.dart`); kullanıcının gördüğü eski ifade **veritabanındaki satırın metni**.

### 2.3 Bu sürümün kodu hangi metni üretiyor?
Coin hareketinin açıklamasını yazan yalnızca iki yer var (2.163.3):
- Oyun paketi cüzdanı (`CoinWallet`, `game_wallet.service.js`): `Etkinlik kaybı: <ad>` / `Etkinlik kazancı: <ad>`
- Sağlayıcı API'si (`/api/activity-provider/:id/balance`, `activities.routes.js`): `Etkinlik kaybı[: <sağlayıcı metni>]`

**`"<ad> bahsi"` ya da `"<ad> kazancı"` (öneksiz) biçimini üreten hiçbir kod yok.** Bu biçim, yüklediğiniz ilk sürümdeki (2.152.3) `CoinWallet` şablonuydu (`` `${this.name} bahsi` ``, `` `${this.name} kazancı` ``): ekran görüntüsündeki "Wild King bahsi / Wild King kazancı" ile birebir aynı.

### 2.4 Kim yazdı? (kesin söylenemez)
Aynı dakikada **iki biçim** birlikte görünüyor: Kedi Çarkı satırları yeni biçimde, Wild King satırları eski biçimde. Bu, canlı sistemde şu ihtimallerden en az birini gösterir:
1. canlıda **eski bir sürüm** (ya da iki farklı sürüm) çalışıyor;
2. Wild King, **`trusted` (güvenilir) bir oyun paketi**: bu paketler ham `query/tx` alır ve istediği açıklamayla defter satırı yazabilir (`plugins.service.js`);
3. başka bir yoldan, bu zip'te olmayan bir kod.

Ayırt etmek için `tools/sql/eski_bahis_denetimi.sql` bölüm **B** (`trusted` sütunu), **C** (açıklama), **D** (`activity_bet` eylemi) ve **E** (sağlayıcı siparişleri) çalıştırılmalı.

### 2.5 Panelde nereden görünür? (hepsi veri)
| Ekran | Sunucu | Tablo.sütun | Not |
|---|---|---|---|
| Etkinlikler / Oda Etkinlikleri | `activities.routes.js` | `activity_items.title` | **Paket kurulunca manifest adından OTOMATİK oluşur** (`plugins.service.js` `installPackage`) |
| Oyun Paketleri | `plugins.service.js` | `game_plugins.name/id` | paketi yükleyenin verdiği ad |
| Mali Kayıtlar → Cüzdan hareketleri | `admin_panel.routes.js` | `wallet_transactions.description` | ham gösteriliyordu |
| Mali Kayıtlar → İşlem kaydı | `admin_security.routes.js` | `financial_audit_logs.action/metadata` | `metaSummary` her alanı ham yazar (`game`, `reason` dahil); `action` için oyun sözlüğü yoktu (ham `activity_bet`) |
| Uygulama → Cüzdan geçmişi | `me.routes.js` | `wallet_transactions.description` | ekran görüntüsündeki yer |

## 3. Eski bahis modülünün geçmişi (migration kanıtları)
- **082** `activity_rounds` (`bet`, `payout`, `multiplier`) ve `min_bet/max_bet`: istemci bildirimli Coin turları.
- **090** eski **Crash** denemesi söküldü: `crash_bets`, `crash_rounds` DROP; `/g/crash/` etkinlikleri DELETE; `game_kv.crash_settings` silindi. (Bu DELETE de aynı CASCADE tehlikesini taşıyordu.)
- **091** (v2.131.0) istemci bildirimli tur uçları (`/bet`, `/settle`) kaldırıldı; `activity_rounds` salt okunur denetim geçmişi olarak kaldı.

## 4. Bahis modülü hâlâ çalışıyor mu? (kanıtlı)
| Mekanizma | Durum | Kanıt |
|---|---|---|
| Birinci taraf bahis modülü (Crash, istemci bildirimli turlar) | **Çalışmıyor** | `bet/settle/crash/bahis` adlı API ucu yok (guard testi); SDK'da Coin yöntemi yok; crash tabloları düşürülmüş; `activity_rounds`'a kodda **hiçbir referans yok** (yalnızca okunur geçmiş) |
| Sağlayıcı Coin API'si (`/:id/balance`) | **Çalışıyor** | Kedi Çarkı satırları (22:19). Bu, Kedi Çarkı'nın işleyişi; **korundu** |
| Oyun paketi cüzdanı (`ctx.wallet`) | **Çalışıyordu** | "Wild King" satırları (22:20). **Bu sürümle** eski adlı paket çalışmaz ve cüzdan `GAME_RETIRED` döner |
| Şanslı hediye (havuz) | Ayrı mekanizma | dokunulmadı |

**Dürüst not:** Kedi Çarkı da Coin yatırıp rastlantıya bağlı sonuç ödeyen bir oyundur (−100.000 / +22.500.000). Bir şeyin adını değiştirmek hukuki ya da mağaza açısından niteliğini değiştirmez; bunu bir avukata danışmanızı öneririm.

## 5. Yapılanlar
**Veri koruma (en önemlisi)** — `131_legacy_betting_cleanup.sql`
- `activity_orders` ve `activity_rounds` bağı **CASCADE → RESTRICT** (etkinlik silinse de mali geçmiş silinmez).
- `activity_items.archived_at` eklendi; eski adlı etkinlik kartları **kapatılıp arşivlenir** (silinmez); eski adlı oyun paketleri **kapatılır** (silinmez).
- Silme yolları (`DELETE /activities/:id`, `removePackage`) artık mali kaydı olan etkinliği **arşivler**, olmayanı siler (`activity_archive.service.js`).
- Yönetici listesi arşivlenenleri varsayılan olarak gizler (`?archived=1` ile görülür).

**Çalışma zamanı engeli**
- Eski adlı paket çalıştırılmaz/kurulamaz; eski adlı etkinlik Coin API'sinde reddedilir, eski adla etkinlik oluşturulamaz/yeniden adlandırılamaz; cüzdan eski adlı oyuna `GAME_RETIRED` döner.
- Yeni defter açıklamasına sağlayıcı/paket serbest metni eski terim içeriyorsa girmez (ham metin `activity_orders.reason` ve denetim kaydında kalır).

**Gösterim temizliği (veri değişmez)** — `shared/legacy_terms.js`
- Kullanıcı cüzdan geçmişi, yönetici cüzdan hareketleri ve denetim kaydı: eski terim tarafsız etikete/maskeye çevrilir; yönetici yanıtında özgün değer `descriptionRaw` / `metadataRaw` alanında durur. Eski uygulama sürümleri de düzelir (sunucu tarafı).
- Panel sözlüğüne `activity_spend / activity_win / activity_bet` etiketleri (3 satır).

**Diğer:** iki yorum satırı ve üretilmiş API belgesi; `tools/sql/eski_bahis_denetimi.sql` (YALNIZCA okur); `messages.en.json`'a iki hata mesajı; `legacy_cleanup_guard.test.js` (kalıcı koruma).

## 6. Dokunulmayanlar ve nedeni
- **Geçmiş mali satırlar** (cüzdan hareketi, denetim kaydı, sipariş, tur): silme/değiştirme için kanıt gerekir; yalnızca gösterim maskelenir.
- **Uygulanmış migration dosyaları** (082/090/091): değiştirmek veritabanını değiştirmez, yalnızca geçmişi siler.
- **`activity_rounds` verisi ve `bet` sütun adı**: denetim geçmişi.
- `.bet` alan adı filtresi (spam), bayilik sözleşmesi ve topluluk kuralı metinleri (bahis yasağı): ürün özelliği değil, yasak maddeleri.
- Kedi Çarkı'nın Coin işleyişi: değişmedi.

## 7. Canlıda yapılacaklar (sırayla)
1. 2.163.4'ü yükleyin (migration 131 çalışır; mali satıra dokunmaz).
2. `tools/sql/eski_bahis_denetimi.sql` bölüm **A, B, E**: Wild King kaydı hangisi, `trusted` mı, Kedi Çarkı dışında hangi etkinlikler sipariş yazmış.
3. Bölüm **H** ile doğrulayın: açık kalan eski adlı kayıt 0; `activity_orders/rounds` satır sayıları aynı.
4. Wild King kaydı adı eski terim içermiyorsa (ör. "Slot") migration kapatmaz: panelde kapatın ya da silin (mali kaydı varsa arşivlenir).
5. Kedi Çarkı'nı deneyin; eski satırların uygulamada "Etkinlik kaybı/kazancı" olarak görüldüğünü kontrol edin.

## 8. Doğrulama ve sınırlar
- Tam takım: 472+ test; orijinal 2.163.3'e göre **yeni başarısızlık 0** (kalan başarısızlıklar bu ortamda `pg/ws` paketlerinin olmaması). Statik denetim (`check.mjs`) ve `verify.mjs` temiz.
- Yeni testler: `legacy_terms`, `activity_archive`, `legacy_cleanup_guard`, `wallet_retired`. Cüzdan engeli gerçek cüzdan koduyla (geçici kalıplarla) çalıştırıldı.
- **Migration 131 gerçek PostgreSQL'de çalıştırılmadı** (bu ortamda yok); şema/sütun adları tüm migration'lardan çıkarılıp doğrulandı. İlk dağıtımı bir test ortamında deneyin.
- Panel TSX değişikliği yalnızca 3 sözlük satırı; derlenmedi. Flutter koduna dokunulmadı.
