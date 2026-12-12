# TR Live — Ortak Oyun Finans Geçidi (Unified Game Wallet Gateway): Faz 1 analiz ve mimari önerisi

Tarih: 2026-12-12 · Kod tabanı: v2.175.0 (`ccr-80e047e0-denetim`, `e771545`) · Bu belge yalnız analizdir: **kod, migration,
canlı sunucu ya da canlı veritabanı değişikliği yok.**

Durum etiketleri:
- **KANITLANDI:** koddan doğrulandı (dosya ve satır verildi).
- **TEST EDİLDİ:** depodaki bir test bunu gerçek PostgreSQL'de doğruluyor (test adı verildi).
- **YEREL OLARAK YENİDEN ÜRETİLDİ:** bu analiz sırasında yerel test veritabanında denendi; depoya test eklenmedi.
- **DOĞRULANAMADI:** kaynağa erişilemedi ya da kaynak resmî değil.
- **ÜRÜN SAHİBİ KARARI:** kod değil, iş/hukuk kararı gerekiyor.

---

## Özet (yönetici için)

1. **TR Live'da zaten tek bir oyun finans çekirdeği var ve yeterince sağlam.**
   - Tek Coin bakiyesi (`users.coins`), ayrı ve yalnız eklenebilir etkinlik defteri (`activity_ledger`), tek yazma yolu
     (`activity_coins.applyOn`).
   - Atomik kilit, işlem kimliğiyle tekrar koruması, denetim kaydı ve günlük mutabakat mevcut.
   - **Yeni cüzdan, yeni Coin ya da paralel defter gerekmiyor.** Geçit bu çekirdeğin önüne kurulmalı.
2. **Game Center'ın sağlayıcı yolu sektör standardından daha sıkı.** Sağlayıcı Coin tutarı göndermez, yalnız sıralama
   gönderir; ödülü TR Live hesaplar. Bu, "sağlayıcı Coin üretemez" kuralını kendiliğinden sağlar.
   - Ama yaygın sağlayıcı protokolleriyle (bahis/kazanç tutarı gönderen) doğrudan uyumlu değil. Geçidin asıl işi, bu
     protokolleri **tutar sınırı denetlenen** ortak işlemlere çevirmek olmalı.
3. **Kodda üç somut sorun bulundu:**
   - **(a) Eski "Etkinlik" sağlayıcı ucu sağlayıcının belirlediği tutarı sınırsız uyguluyor.** Kedi Çarkı bu yolda.
     (`activities.routes.js:189`, KANITLANDI.)
   - **(b) Hesabı askıya alınmış tek bir oyuncu, Game Center zamanlayıcısının bütün iade işini durdurabiliyor.**
     YEREL OLARAK YENİDEN ÜRETİLDİ (§9.1).
   - **(c) Aynı işlem kimliği farklı içerikle tekrar gelirse fark edilmiyor;** ilk sonuç sessizce dönüyor (§9.2).
4. **En büyük risk teknik değil, ekonomik ve hukuki.**
   - Oyundan kazanılan Coin hediye edilebiliyor. Hediye Elmas'a, Elmas maaşa, maaş Fasulye'ye ve nakde dönüşebiliyor.
   - "Coin yatır → şans → Coin" ile birleşince bu, kumar niteliği riskidir.
   - Kodda şansa dayalı havuz zaten kapalı (`rules.js:13`, `:90`). Kedi Çarkı ise bu kuralın dışında kalan eski yoldan
     çalışıyor.
   - Karar ürün sahibine ve hukuka ait (§5).
5. **Önerilen yol:**
   - Seamless (tek bakiye TR Live'da) birincil model.
   - Transfer modeli yalnız sağlayıcı zorunlu tutarsa ve ayrı bir fazda.
   - Önce üç sorunun giderilmesi, sonra geçit çekirdeği.
   - Sağlayıcı adaptörü ancak anlaşma, resmî API belgesi ve test ortamı olunca.

---

## 1. Mevcut finans sisteminin teknik analizi

### 1.1 Para birimleri (KANITLANDI)

| Birim | Nerede | Nasıl gelir | Nereye gider | Kaynak |
|---|---|---|---|---|
| **Coin** | `users.coins` (tek bakiye) | Bayi/ödeme yüklemesi, ödüller, Elmas bozdurma, Fasulye→Coin, etkinlik/oyun kazancı | Hediye, mağaza, oyun girişi | `docs/EKONOMI.md`, `activity_coins.service.js` |
| **Elmas (Diamond)** | `users.diamonds` | Alınan hediye (1 Coin = 1 Elmas) | Bozdurma (5 Elmas = 1 Coin) ya da yayıncı maaşı | `docs/EKONOMI.md` |
| **Fasulye** (USD cüzdanı, sent) | `usd_*` tabloları | Maaş, ajans primi | Coin'e çevirme, çekim talebi, bayiye aktarım | `modules/wallet/usd_wallet.service.js:1-10` |
| **Bayi stoku** | `dealer_*` | Ödeme/yönetici | Kullanıcıya Coin satışı | `modules/dealers/` |

**"Hil Coin":** Kodda bu adla ayrı bir birim bulunamadı (`mobile/lib`, `backend/src` ve panelde arandı). Belgelerde
yalnız ad olarak geçiyor (`docs/MODULE_STANDARD.md:247`). Hangi birimi kastettiği ürün sahibince teyit edilmeli. Bu belgede
"çekilebilir değer" Fasulye olarak alındı.

### 1.2 Oyun/etkinlik Coin çekirdeği (KANITLANDI + TEST EDİLDİ)

Tek yazma yolu `backend/src/modules/games/activity_coins.service.js` → `applyOn(c, userId, {...})` (satır 37). Her
hareket için sırasıyla:
1. Kullanıcı satırını `FOR UPDATE` ile kilitler; yalnız `account_status = 'active'` (satır 43).
2. `(activity, tx_id)` daha önce işlendiyse tekrar uygulamaz. İlk sonucun bakiyesini döner; başka kullanıcıdaysa
   `TXID_CONFLICT` (satır 47-48).
3. Bakiye eksiye düşecekse `INSUFFICIENT_FUNDS`.
4. `users.coins` günceller. `activity_ledger` tablosuna tek satır, `financial_audit_logs` tablosuna denetim satırı yazar.
   Hepsi aynı işlemde.

Destekleyen yapı:
- **Şema güvencesi:** `activity_ledger` üzerinde `UNIQUE (activity, tx_id)` (`migrations/132_activity_ledger.sql`).
  Türler `spend | win | refund | cancel`.
- **Yalnız ekleme:** `deploy/oracle/db_roles.sql:102,125`. Uygulama rolü `trlive_app`, `activity_ledger` ve
  `financial_audit_logs` üzerinde UPDATE/DELETE yapamaz.
- **Mutabakat:** `modules/wallet/reconcile.service.js` → `runReconciliation` (satır 40), günlük. Kullanıcı başına
  `users.coins − taban = (Σ wallet_transactions − taban) + (Σ activity_ledger − taban)`. Defter dışı her bakiye değişimi
  yakalanır.
- **Testler** (`backend/test/activity_coins.test.js`, gerçek PostgreSQL):
  - tekrar callback;
  - tx_id çakışması;
  - yetersiz bakiye;
  - 20 eşzamanlı harcama;
  - iade;
  - iki defterli mutabakat.

**Değerlendirme:** Seamless Wallet çekirdeğinin istediği atomiklik, işlem kimliği, değiştirilemez kayıt ve mutabakat
**var**. Korunmalı.

### 1.3 Para sisteminin genel kuralları (KANITLANDI)

- Bakiye eksiye düşemez: `users_balances_nonneg` kısıtı.
- Kilit sırası id'ye göre (`docs/EKONOMI.md`).
- Tutarlar `BigInt`.
- Normal para uçlarında `Idempotency-Key` (`migrations/028_idempotency.sql`, ARCHITECTURE_AUDIT F-00).
- Mali tablolara ham yazım `finance_guard` tetikleyicisiyle korunuyor (`migrations/128-130`).

### 1.4 Sağlayıcıya açık mevcut iki yol

| Yol | Dosya | Tutarı kim belirler | Kimlik | Anahtar | Durum |
|---|---|---|---|---|---|
| **A. Eski Etkinlik sağlayıcı API'si** `POST /api/activity-provider/:id/balance` | `modules/games/activities.routes.js:189` | **Sağlayıcı** (`amount`, + kazanç / − harcama, 15 haneye kadar, üst sınır yok) | 2 saatlik oyun bileti (`{token}`) | `activity_items.app_secret`, **veritabanında düz metin** | Kedi Çarkı bu yolda (`docs/ESKI_BAHIS_NIHAI_DENETIM_2_163_4.md`, Kategori C) |
| **B. Game Center sağlayıcı işlemleri** `POST /api/game-center/providers/:id/ops` (+ `/result`) | `modules/game_center/direct.service.js:168` (`providerOp`), `game_center.routes.js:303,333` | **TR Live.** Sağlayıcı yalnız sıralama gönderir; havuz defterden hesaplanır, dağıtılan ≤ toplanan | 60 sn tek kullanımlık kod → 15 dk oyun bileti, takma kimlik (pid) | Ortam değişkeni (`gc_providers.secret_env`, `GC_…`) | King için hazır; bugün kayıtlı harici sağlayıcı yok |

**Yol A, istenen kurallarla çelişiyor.** Sağlayıcı kendi isteğiyle tutar belirleyebiliyor ve tur başına havuz sınırı yok.
Anahtarı ele geçiren biri sınırsız Coin yazabilir. **KANITLANDI** (`activities.routes.js:195-215`, pozitif `amount`
doğrudan `win` olarak uygulanıyor).

---

## 2. Game Center ile finans altyapısının uyumu (KANITLANDI + TEST EDİLDİ)

- **Tek kapı:** Game Center Coin'e yalnız `modules/game_center/coin_adapter.js` üzerinden dokunuyor. Bütün işlevleri
  (`chargeEntry`, `refundEntry`, `payPrize`, `chargeRoundEntry`, `refundRoundEntry`, `payRoundPrize`) `applyOn`'a
  devrediyor. İşlem kimlikleri oturuma bağlı ve belirlenimci, örneğin `<oturum>:r:<tur>:win`.
- **Masasız sağlayıcı oyunu** (`direct.service.js`):
  - Kilit sırası: tur kilidi (`pg_advisory_xact_lock`) → kullanıcılar (id sırasıyla) → oturum.
  - Sağlayıcı olay kimliği aynı işlemde `gc_events` tablosuna yazılır. Benzersizlik `uq_gc_events_key`,
    `migrations/138_game_center.sql:163`.
  - Kapanan tura giriş, iade ya da ikinci sonuç işlenmez.
  - Sonucu gelmeyen tur, oyunun süresi + 10 dk sonra herkese iade edilir (`sweepRounds`, satır 276).
  - Dağıtım + platform payı = havuz; havuz aşılırsa işlem geri alınır (satır 241).
- **Ekonomi kuralları** (`rules.js`):
  - `free` / `fee` / `pool`.
  - Havuz için owner uygunluk kaydı şart.
  - Şansa dayalı havuz kodda kapalı (satır 13, 90).
- **İlgili testler:**
  - `game_center_pg.test.js`: eşzamanlı iki giriş (biri 402), çift istek tek düşme, tekrarlı sonuç ödemez, zamanlayıcı
    iadesi, masasız tur akışı, mutabakat.
  - `game_center_lobby_pg.test.js`: son koltuğa iki davet kabulü.
  - Uçtan uca testte imzalı sağlayıcı sonucu.

**Uyum sonucu:** Game Center finansı mevcut çekirdeğe doğru bağlı. **Geçit için eksik olanlar** (sektör protokollerine
göre, §3-4):

| Eksik | Bugün | Gerekli |
|---|---|---|
| Bakiye sorgusu (sağlayıcı) | Yok (`/play/me` yalnız oturum bilgisi) | Yalnız oturumdaki oyuncu için, süreli |
| İşlem durumu sorgusu | Yok | Kimlikle "işlendi mi, sonucu ne" |
| Belirli işleme göre geri alma (`reference`) | İade yalnız tur/oyuncu bazında | İşlem kimliğine göre geri alma |
| Önce geri alma, sonra gecikmiş giriş | Giriş yoksa iade 404 döner; geç gelen giriş sonra kabul edilir | "Mezar taşı": geri alınan kimlik bir daha işlenmez |
| Aynı kimlik, farklı içerik | Sessizce "duplicate" (`direct.service.js:180`) | 409 "çakışan tekrar" + alarm |
| Tekrarda ilk sonucu dönmek | Yalnız `{duplicate: true}` | İlk yanıtın aynısı |
| Anahtar değiştirme (rotasyon) | Tek anahtar | Geçiş süresince iki anahtar |
| Sağlayıcı bazında mutabakat | Yok (yalnız kullanıcı bazında) | Sağlayıcı raporu ↔ TR Live defteri |

---

## 3. Yalla, BIGO ve sağlayıcı entegrasyon modelleri

**Kaynak kısıtı:** Bu ortamın ağ izni yalnız belirli sitelere açık. Sağlayıcı belgelerinin sayfaları doğrudan
açılamadı (docs.hub88.io, docs.sud.tech, docs.sportradar.com). Aşağıdaki bilgiler arama motoru üzerinden resmî sayfaların
özetinden alındı ve öyle işaretlendi. Uygulamadan önce sayfalar doğrudan okunmalı.

| Model | Örnek | Bakiye nerede | Tutarı kim belirler | Tekrar / geri alma | Kaynak niteliği |
|---|---|---|---|---|---|
| **Seamless (casino toplayıcı)** | Hub88 Operator Wallet API | Operatörde | Sağlayıcı (bet/win tutarı) | `transaction_uuid` + `reference_transaction_uuid`. Aynı kimlik farklı tutar/tur/kullanıcıyla gelirse `RS_ERROR_DUPLICATE_TRANSACTION`. Bet 200 almazsa sağlayıcı rollback üretir. Win/rollback'te bilet süresi denetlenmez. İmza RSA-SHA256, `X-Hub88-Signature`, ham gövde üzerinden. | Resmî sayfa (arama özeti) |
| **Seamless (sosyal oda içi oyun)** | SUD (sesli oda mini oyunları) | Uygulamada | Sağlayıcı (`update_score`: `type` 1 = harcama, 2 = kazanç; `score` tutarı) | `order_id` tekrar anahtarı. Yetersiz bakiye ve tekrar için özel hata. Kimlik: kısa kod → SSToken (`get_sstoken`), `get_user_info`. Oyun başlangıç/sonuç bildirimi `report_game_info`. `get_score` kullanımdan kalkmış; `get_account` bahis tipi oyunlar için. | Resmî GitBook (arama özeti) |
| **Seamless (casino, eski belgeler)** | Pragmatic Play | Operatörde | Sağlayıcı | Tekrar edilen iade tek işlem yaratır. İkinci denemede de işlenmeyen bahis için sağlayıcı iade gönderir. | **DOĞRULANAMADI** (resmî olmayan kopyalar) |
| **Transfer** | PG Soft, BetSolutions vb. | Sağlayıcıda (oyun içi bakiye) | Operatör aktarır | Deposit/withdraw, her biri tekrar anahtarlı; durum sorgusu çoğunda geçmiş/defter ucu ile | **DOĞRULANAMADI** (aracı ve yansı siteler) |
| **TR Live Game Center (bugün)** | `/providers/:id/ops` | TR Live'da | **TR Live** (sağlayıcı yalnız sıralama) | `eventId`, tur kapanışı, zaman aşımı iadesi | KANITLANDI |

**Önemli ayrım:** Hub88 ve Pragmatic gibi casino sağlayıcıları gerçek parayla şans oyunu içeriği dağıtır. Lisans ister
ve TR Live'ın ürün kuralına aykırıdır. Burada yalnız **cüzdan protokolü kalıpları** için örnek alındılar; bu tür
içerik önerilmiyor.

**Yalla** (yalnız şirketin kamuya açık bildirimleri):
- 20-F, "ödeme yapan kullanıcıyı" platformda sanal para ile oyun oynamış ya da sanal ürün almış kullanıcı olarak tanımlıyor.
- Oyun gelirini sohbet gelirinden ayrı bildiriyor: 2025 yılında 124,0 milyon USD; 2026 2. çeyrekte 34,2 milyon USD.
- Yalla Ludo kendi oyun uygulaması.
- İç cüzdan mimarisi, oyun sağlayıcılarıyla para modeli ve kazancın nakde dönüşüp dönüşmediği **DOĞRULANAMADI**.

**BIGO:** Oyun finans mimarisi hakkında resmî kaynak bulunamadı. **DOĞRULANAMADI.**

**Çıkarım:** Sosyal uygulamalara oda içi oyun sağlayan (SUD gibi) sağlayıcılar da sağlayıcı tutar bildirimine dayanıyor.
TR Live'ın "yalnız sıralama" kuralı bu protokollerle doğrudan çalışmaz. Geçit, sağlayıcı tutarlarını kabul edip **tur
başına korunum sınırıyla** denetlemeli (§5.2).

---

## 4. Seamless ve Transfer: teknik karşılaştırma

| Ölçüt | Seamless | Transfer |
|---|---|---|
| Doğruluk kaynağı | Tek: TR Live defteri | İki: TR Live + sağlayıcı oyun bakiyesi |
| Kullanıcı deneyimi | Aktarım yok, bakiye her yerde aynı | Otomatik aktarımla gizlenebilir ama oyun sırasında bakiye "dışarıda" |
| Yarım işlem riski | Tek işlemde düş/yaz; ağ kopması: sağlayıcı aynı kimlikle tekrarlar | Aktarım iki sistemde. Kopmada para "yolda" kalır; durum sorgusu, kalıcı kuyruk ve mutabakat şart |
| TR Live'da gereken yeni parça | Adaptör + kural katmanı (tablo gerekmeyebilir) | Kalıcı aktarım kaydı (durum makinesi), dışarı giden çağrı kuyruğu, sağlayıcı bazında emanet hesabı, günlük mutabakat |
| Sağlayıcı arızasının etkisi | Yalnız o sağlayıcının turları açık kalır; zaman aşımı iadesi | Aktarılan Coin, sağlayıcı dönene kadar kullanıcıya kapalı |
| "Sağlayıcı Coin üretemez" kuralı | Tur sınırıyla doğrudan uygulanır | Dönüşte "gönderilen + kazanç ≤ sınır" denetimi gerekir |
| Uyum (bakiye kimde) | Para hiç TR Live dışına çıkmaz | Coin dış sistemde tutulur (kayıt ve hukuk yükü) |

**Karar:** Seamless birincil model. Transfer yalnız sağlayıcı başka yol sunmuyorsa ve ayrı bir fazda (§12).

---

## 5. TR Live için önerilen nihai mimari

### 5.1 Katmanlar

```
Sağlayıcı (HTTP, kendi protokolü)
   │  imza + zaman + tekrar denetimi (adaptör: protokole özgü)
   ▼
Adaptör katmanı  — sağlayıcı isteğini ORTAK işleme çevirir; DB'ye dokunmaz
   │  { op, providerId, txId, refTxId?, sessionId, pid, round, amount?, ranking?, requestHash }
   ▼
Geçit çekirdeği  — tek giriş noktası: yetki matrisi, ekonomi kuralı, tur korunumu, tekrar/çakışma, mezar taşı
   │  tur kilidi → kullanıcı kilitleri (id sırası) → applyOn
   ▼
Mevcut finans çekirdeği — activity_coins.applyOn → users.coins + activity_ledger + financial_audit_logs (DEĞİŞMEZ)
```

### 5.2 Ortak işlemler (geçit sözleşmesi v2)

| İşlem | Anlamı | Kural |
|---|---|---|
| `balance` | Oturumdaki oyuncunun Coin'i | Yalnız açık oturum + o oyuncu. Başka kullanıcı sorgulanamaz. |
| `debit` | Tur girişi / harcama | Tutar oyunun yayınlanmış seçeneklerinden. Oturum `playing`. Tur açık. |
| `credit` | Kazanç | **Yalnız `pool` oyunda ve tur kapanırken.** Turda Σ kazanç ≤ Σ giriş − platform payı (korunum). Yalnız turun katılımcılarına. `fee`/`free` oyunda reddedilir. |
| `rollback` | Belirli işlemin geri alınması | `refTxId` zorunlu. Bilinmeyen kimlik → mezar taşı yazılır; geç gelen asıl işlem reddedilir. |
| `refund` | Tur iptali | Tur kapanır, herkese iade. |
| `settle` | Tur sonucu | Bugünkü "yalnız sıralama" yolu korunur (TR Live dağıtır). Tutar öneren sağlayıcı için `credit` + korunum. |
| `status` | İşlem durumu | Kimliğe göre: işlenmedi / işlendi (+ ilk yanıt) / geri alındı. |

Ortak tekrar kuralı (Hub88 kalıbı):
- Aynı `txId` ve aynı içerik → ilk yanıt aynen döner.
- Aynı `txId`, farklı içerik (`requestHash` farklı) → 409 ve panelde alarm.

### 5.3 Neden yeni tablo gerekmeyebilir (ilk aşama)

- **İşlem/olay kaydı:** `gc_events`, benzersiz `(game_id, source, event_key)`. İçeriğe `requestHash` ve ilk yanıt
  eklenebilir.
- **Para kaydı:** `activity_ledger` (`activity = 'game_center'`, `metadata.round`).
- **Mezar taşı:** `gc_events` tablosunda `op.rollback_tombstone` olayı.
- Gerekirse küçük ekler (§8): `gc_providers.secret_env_next` (anahtar geçişi), sağlayıcı mutabakat tablosu,
  `metadata->>'round'` dizini.

### 5.4 Yetki matrisi (sağlayıcı için)

| Varlık | Okuma | Yazma |
|---|---|---|
| Coin (yalnız oturumdaki oyuncu) | `balance` | `debit` / `credit` / `rollback`, yalnız geçit kurallarıyla |
| Başka kullanıcıların Coin'i | ✗ | ✗ |
| Elmas, Fasulye (çekilebilir), yayıncı/ajans kazancı, bayi stoku | ✗ | ✗ |
| Ödül tutarı (fee / free oyun) | — | ✗ |
| Kendi sonucunu "onaylı" saymak | — | ✗ (sonuç ya oyun motorundan ya imzalı bildirimden; tutar sınırı TR Live'da) |
| Oyun kataloğu | Doğrulama | Yalnız taslak; yayın owner'da (`provider_contract.validateCatalog`) |

### 5.5 Para türleri ve nakit köprüsü (ÜRÜN SAHİBİ KARARI)

- **Bugünkü durum (KANITLANDI):**
  - Coin tek bakiye. Satın alınmış, promosyon ve oyundan kazanılmış Coin ayırt edilmiyor (bu sizin "tek Coin" kararınız,
    `docs/ETKINLIK_EKONOMISI_2_163_5.md` §0).
  - Oyundan kazanılan Coin hediye edilebiliyor. Hediye Elmas'a, Elmas maaşa, maaş Fasulye'ye dönüşüyor; Fasulye nakit
    çekilebiliyor.
  - Yani "oyun kazancı → nakit" köprüsü dolaylı olarak var (`docs/ESKI_BAHIS_NIHAI_DENETIM_2_163_4.md`, "Parasal köprü").
- **Talep:** "Oyun kazancı varsayılan olarak çekilebilir bakiyeye dönüşmesin." Yeni cüzdan da açılmayacak. Seçenekler:

| Seçenek | Ne yapar | Artı | Eksi |
|---|---|---|---|
| **A. Yalnız `free` / `fee` + beceri havuzu** | Şansa dayalı oyunlarda Coin ödülü yok (bugünkü Game Center kuralı) | Kod hazır; mağaza riski en düşük | Kedi Çarkı'nın bugünkü "Coin ödüllü çark" biçimi korunamaz |
| **B. Kaynak takibi (salt okunur)** | Defterden kullanıcı başına "net oyun kazancı" hesaplanır, panelde ve maaş incelemesinde işaretlenir | Yeni bakiye yok; ödemeden önce görünür | Engellemez, yalnız gösterir |
| **C. Kaynak sınırı (zorlayıcı)** | Net oyun kazancını aşan Coin, Elmas üreten hediyede kullanılamaz | Nakit köprüsünü keser | Tek Coin modelinde karmaşık; kullanıcıya açıklanması zor; yeni iş kuralı |

**Önerim:** A + B ile başlamak; C ancak hukuk görüşü isterse. Hangi ülkede, hangi oyun için hangi modelin uygun olduğu
mevzuat değerlendirmesi gerektirir. Kod bunu çözemez.

### 5.6 King ve Kedi

- Kaynaklar sizde; depoya ZIP gelmedi. **Bu, oyunların olmadığı anlamına gelmiyor.** Bağlanma yolu hazır
  (`docs/KING_KEDI_GAME_CENTER.md`): oyun sunucusunda motor, Coin TR Live'da, ayrı köken, uygulamaya gömülmez.
- **King** (dört kişilik kâğıt oyunu, beceri + şans): `pool` + owner uygunluk kaydıyla mümkün.
- **Kedi Çarkı:** Bugünkü biçimi "Coin yatır → şans → Coin" ve eski Yol A'dan çalışıyor. Game Center'a **aynı ekonomiyle
  geçemez** (`rules.js:90`). Seçenekler:
  - Coin ödülsüz katılım ücreti (`chance + fee`, uygunluk kaydıyla).
  - Ödülü Coin olmayan bir ödüle (rozet, çerçeve vb.) çevirmek.
  - Hukuki görüşle ayrı karar.
  - Oyun kuralları ve tasarımı değişmez; yalnız Coin ekonomisi kararı gerekiyor. **ÜRÜN SAHİBİ KARARI.**

---

## 6. Korunacak bileşenler (dosya bazında)

| Dosya / bileşen | Neden korunur |
|---|---|
| `modules/games/activity_coins.service.js` (`applyOn`) | Tek yazma yolu; atomik, tekrar korumalı, denetimli. Geçit bunun önüne kurulur. |
| `migrations/132_activity_ledger.sql`, `deploy/oracle/db_roles.sql` (yalnız ekleme) | Değiştirilemez defter |
| `modules/wallet/reconcile.service.js` | Kullanıcı bazında mutabakat zaten iki defteri kapsıyor |
| `modules/game_center/coin_adapter.js` | Game Center'ın tek Coin kapısı. Geçit çekirdeği bunu kullanır. |
| `modules/game_center/direct.service.js` (kilit sırası, tur korunumu, zaman aşımı iadesi) | Geçidin `settle` / `refund` / `debit` mantığının temeli |
| `modules/game_center/provider_contract.js`, `backend/game_host/provider_kit.js` | Kayıt, katalog doğrulama, sağlık, imza. Sözleşme v1 olarak kalır. |
| `modules/game_center/rules.js` | Ekonomi ve uyum kapısı |
| `infrastructure/internal_auth/outbox.js` (+ migration 136) | Transfer modeli gerekirse dışarı giden çağrı kuyruğunun hazır kalıbı |
| Ludo/TEK motorları ve `sessions.service.js` | Oyun kuralları değişmez |

## 7. Gerçekten değişmesi gerekenler

| # | Dosya / servis | Değişiklik | Neden | Öncelik |
|---|---|---|---|---|
| 1 | `modules/game_center/sessions.service.js` `sweep()` (satır 860-906) ve `direct.service.js` `sweepRounds` | Her oturum/tur kendi try/catch'i ile. Biri hata verirse diğerleri işlenir; hata panele yazılır. | §9.1: tek hatalı masa tüm iadeleri durduruyor | **Hemen** |
| 2 | `activity_coins.applyOn` (satır 43) çağrı politikası | İade ve geri almanın (`refund`/`cancel`) askıdaki hesaba da uygulanması ya da ayrı bekletme kaydı | Askıya alınan oyuncunun kendi girişinin iadesi hiç yapılamıyor | **Hemen** (ÜRÜN SAHİBİ KARARI: askıdaki hesaba iade yapılsın mı) |
| 3 | `modules/games/activities.routes.js` `/:id/balance` (Yol A) | Ya kapatılmalı (Kedi Çarkı geçide taşınana kadar dondurulur), ya tur başına korunum + tutar üst sınırı eklenmeli. `app_secret` ortam değişkenine taşınmalı. | Sağlayıcı sınırsız Coin yazabiliyor; anahtar düz metin | **Yüksek** (ÜRÜN SAHİBİ KARARI) |
| 4 | `direct.service.js` `providerOp` (satır 179-180) | `requestHash` saklanır; farklı içerikli tekrar 409 alır; tekrarda ilk yanıt döner | §9.2 | Yüksek |
| 5 | Yeni: `modules/game_center/wallet_gateway/` (çekirdek + adaptörler) | Ortak işlemler (§5.2), mezar taşı, durum sorgusu, sağlayıcı bazında sınırlar | Çoklu sağlayıcı | Faz 1 |
| 6 | `gc_providers` | İkinci anahtar sütunu (geçiş süresince iki anahtar) | Anahtar değiştirme | Faz 1 |
| 7 | `deploy/oracle/db_roles.sql` | `gc_events` yalnız ekleme listesine | Tekrar anahtarları ve tur kapanışları değiştirilemesin | Faz 1 |
| 8 | Panel (§10) | Geçit ekranları | Görünürlük ve kontrollü düzeltme | Faz 1-2 |

## 8. Veritabanı ve finansal veri tutarlılığı planı

**Değişmez kurallar (mevcut, korunur):**
1. Coin değişimi yalnız `applyOn` ile, tek işlemde: bakiye + defter + denetim.
2. Her işlem kimliği `(activity, tx_id)` ile tekil. Geçit kimlikleri `gw:<sağlayıcı>:<sağlayıcı-işlem-kimliği>` biçiminde
   olur; sağlayıcılar birbirinin kimliğiyle çakışamaz.
3. Tur korunumu: Σ kazanç + platform payı ≤ Σ giriş − Σ iade (bugün `direct.service.js:241` aynı kuralı uyguluyor).
4. Günlük kullanıcı mutabakatı (değişmez).

**Eklenecek tutarlılık katmanları:**

| Katman | Nasıl | Migration |
|---|---|---|
| Çakışan tekrar | `gc_events.payload.requestHash` | Gerekmez (JSONB) |
| Mezar taşı | `gc_events` tablosunda `op.rollback_tombstone` | Gerekmez |
| Tur dizini | `activity_ledger((metadata->>'round'))` dizini, tur sayısı artınca | Evet (yalnız dizin). Büyük tabloda `CONCURRENTLY` ve owner onayıyla |
| Sağlayıcı mutabakatı | Sağlayıcının günlük işlem raporu ↔ `activity_ledger WHERE provider = …` farkları | Evet, küçük tablo (`gc_provider_recon_runs/items`), ancak ilk gerçek sağlayıcıyla |
| İkinci anahtar | `gc_providers.secret_env_next` | Evet, tek sütun |
| Transfer modeli (gerekirse) | `gc_transfers` durum makinesi (`pending → sent → confirmed / failed → reconciled`) + outbox | Evet. Yalnız Faz 4. |

Her migration yalnız ekleme yapar, bir geri alma betiğiyle gelir ve önce test veritabanında prova edilir (138/145 provaları
gibi). Canlıda çalıştırma owner kararıdır.

## 9. Güvenlik ve eşzamanlılık riskleri

### 9.1 Askıdaki hesap zamanlayıcıyı durduruyor — YEREL OLARAK YENİDEN ÜRETİLDİ

- **Kod:**
  - `applyOn` yalnız etkin hesapla çalışıyor (`activity_coins.service.js:43`). Askıdaki hesaba iade `NO_USER` (403)
    döner.
  - `sweep()` içindeki döngüde (`sessions.service.js:881`) her masanın işlemi ayrı korunmuyor. Hata bütün `sweep()`'i
    düşürüyor.
  - Böylece aynı turda kalan masalar, açılış kodu temizliği ve masasız tur iadeleri (`extraSweeps`, satır 906) de
    çalışmıyor.
- **Deneme (yerel PostgreSQL 16, boş test veritabanı, migration 145'e kadar):**
  1. İki ayrı lobi masası kuruldu, ikisinin de girişi 100 Coin; masalardan birindeki oyuncu askıya alındı.
  2. İki masanın da süresi dolduruldu ve `sweep()` çağrıldı.
- **Sonuç:**
  - `sweep()` "Hesap etkin değil." (403) ile düştü.
  - İki masa da `waiting` durumunda kaldı.
  - **Diğer masadaki normal oyuncunun 100 Coin'i iade edilmedi.**
- **Etki:** Zamanlayıcı her 5 sn'de aynı hatayı alır. Askıdaki oyuncunun masası listede kaldıkça diğer iadeler de
  gecikebilir. Mutabakat bozulmaz (Coin kaybolmaz); ama iade yapılmaz.
- **Kapsam:** Bu davranış v2.175'ten önce de vardı (lobi zamanlayıcısı v2.168+). Depodaki testler bu durumu kapsamıyor.

### 9.2 Çakışan tekrar fark edilmiyor (KANITLANDI)

- `providerOp` aynı `eventId` için içeriğe bakmadan `{ ok: true, duplicate: true }` döner (`direct.service.js:179-180`).
- `applyOn` aynı `tx_id` için tutara bakmadan ilk bakiyeyi döner (satır 47-50).
- Coin yanlış hareket etmez. Ama sağlayıcı hatası (aynı kimliği başka tutar için kullanmak) sessiz kalır ve iki taraf
  arasında fark doğar.
- Hub88 bu durumda açık hata döndürür.

### 9.3 Diğer riskler

| Risk | Bugün | Öneri |
|---|---|---|
| Sağlayıcı sınırsız Coin yazabilir (Yol A) | Var | §7 madde 3 |
| Anahtar düz metin (Yol A, `activity_items.app_secret`) | Var | Ortam değişkeni / sır deposu |
| Anahtar değiştirmede kesinti | Tek anahtar | İki anahtar süresi |
| Tekrar saldırısı | ±300 sn + olay kimliği (Game Center), ±5 dk + orderId (Yol A) | Korunur |
| İmza kanonikleştirme | Alanlar `|` ile birleştiriliyor (Game Center) | Adaptör sağlayıcının yöntemini birebir uygular (ör. ham gövde RSA) |
| Kilitlenme (deadlock) | Tur kilidi → kullanıcılar id sırasıyla; hediye akışı da id sırasıyla | Geçit aynı sırayı zorunlu kılar |
| Bir sağlayıcının taşkını | Uç bazında IP sınırı (`ipLimit('gc_provider_ops', 600/dk)`); veritabanı havuzu ortak | Sağlayıcı başına eşzamanlılık sınırı (semafor) + zaman aşımı; sağlayıcı bazında sınır |
| Çok sunucu | Kilitler veritabanında (güvenli); hız sınırları ve cüzdan bildirimleri süreç içinde | Çok sunucuya geçişte ortak sayaç ve yayın kanalı (iki sunucu mimarisi belgesi) |
| `gc_events` değiştirilebilir | Uygulama rolü UPDATE/DELETE yapabilir | Yalnız ekleme listesine (§7 madde 7) |
| Nakit köprüsü | Oyun kazancı → hediye → Elmas → maaş → nakit | §5.5 (ÜRÜN SAHİBİ KARARI) |

## 10. Yönetim paneli geliştirme planı

Mevcut Game Center panelinde sağlayıcı kaydı, sağlık, katalog doğrulama, oyunlar, bakım, sürüm, oturum ayrıntısı ve olay
süzgeci var (v2.175). Eklenecekler:

| Ekran | İçerik | Yetki |
|---|---|---|
| Sağlayıcı ayrıntısı | Entegrasyon tipi (Seamless/Transfer), sözleşme sürümü, anahtar durumu ("ayarlı / geçişte"), sağlık geçmişi, son 24 saat işlem/hata sayısı | Admin görür, owner değiştirir |
| İşlemler | Sağlayıcı / oyun / tur / kullanıcı / durum süzgeci; işlem kimliği ve bağlı defter satırları | Admin (salt okunur) |
| Uyarılar | Çakışan tekrar (409), açık kalan eski turlar, zamanlayıcı hataları, korunum ihlali denemeleri, imza hataları | Admin |
| Mutabakat | Sağlayıcı raporu ↔ TR Live farkları, çözüldü işareti (silme yok) | Owner |
| Telafi işlemi | Yalnız `refund` / `cancel`. Gerekçe + owner iki adımlı doğrulama. Kimlik `adj:<kayıt>`. Denetim kaydı zorunlu. Bakiye doğrudan düzenlenemez. | **Yalnız owner + MFA** |
| Oyun ↔ para birimi | Bugün tek birim (Coin). Ekran yalnız "Coin / ücretsiz" gösterir; yeni birim eklenmez. | Owner |

Mevcut owner/admin ayrımı ve owner işlemlerinde zorunlu iki adımlı doğrulama korunur (`docs/YETKI_MATRISI.md`).

## 11. Düşük maliyetli test ve doğrulama planı

İstenen 11 senaryonun bugünkü durumu:

| Senaryo | Durum | Kanıt / plan |
|---|---|---|
| İki eşzamanlı Coin tahsilatı | **TEST EDİLDİ** | `game_center_pg.test.js` "eşzamanlı: … biri 402"; `activity_coins.test.js` "20 paralel harcama" |
| Aynı işlemin iki kez gönderilmesi | **TEST EDİLDİ** | `activity_coins.test.js` "idempotency"; `game_center_pg.test.js` "çift istek tek düşme, tekrarlı sonuç ödemez" |
| İşlem sırasında sunucunun kapanması | Kodla güvenceli, **test yok** | Tek veritabanı işlemi. Plan: işlem ortasında bağlantıyı kesen PG testi (yarım satır kalmadığını doğrular). |
| Sağlayıcının cevap vermemesi | **TEST EDİLDİ** (zaman aşımı iadesi) | `game_center_pg.test.js` "zamanlayıcı …" ve masasız tur testi |
| Sonuç sonrası ödülün yarım kalması | Kodla güvenceli, **test yok** | Bütün dağıtım tek işlemde. Plan: dağıtım ortasında hata enjekte edip hiçbir ödemenin yazılmadığını doğrulamak. |
| Aynı ödülün iki kez dağıtılması | **TEST EDİLDİ** | Masasız tur testi "kapalı tur işlenmez"; tekrarlı sonuç testi |
| İadenin tekrar gönderilmesi | Kısmen | Olay kimliğiyle korunuyor. Plan: farklı olay kimliğiyle aynı iade → 409 (tur kapalı) testi. |
| İki sağlayıcı, aynı kullanıcı, eşzamanlı | **Test yok** | Plan: iki sağlayıcıdan aynı kullanıcıya paralel giriş; bakiye tutarlı, eksiye düşmez. |
| Oturum kapandıktan sonra eski istek | Kısmen | Kod 409 dönüyor (`s.status !== 'playing'`). Plan: hedefli test. |
| Sağlayıcı ↔ TR Live bakiye uyuşmazlığı | **Yok** (sağlayıcı mutabakatı yok) | Faz 1 mutabakat + testi |
| Yetkisiz finans girişimi | **TEST EDİLDİ** (imza / zaman) | Uçtan uca Game Center testi |
| *(Ek)* Askıdaki hesap zamanlayıcıyı durdurur | **YEREL OLARAK YENİDEN ÜRETİLDİ** | Düzeltmeyle birlikte kalıcı test |

**Kota politikası:**
- Yalnız yeni/değişen dosyalar için hedefli testler yazılır: `game_center_pg` + yeni `wallet_gateway_pg`.
- Önce yerelde bir kez çalıştırılır. Değişiklikler bitince CI bir kez çalışır.
- Tam uçtan uca takım yalnız son turda (CI içinde) çalışır.

## 12. Aşamalı uygulama ve devreye alma planı

| Faz | İçerik | Ön koşul | Canlıya etkisi |
|---|---|---|---|
| **0: Acil düzeltmeler** | §7 madde 1-2 (zamanlayıcı yalıtımı, askıdaki hesap iadesi), madde 4 (çakışan tekrar) + testler | Owner: askıdaki hesaba iade politikası | Küçük; bayrak gerekmez |
| **0b: Eski Yol A kararı** | Kedi Çarkı'nın ekonomisi (§5.6) ve `/activity-provider` ucunun geleceği | ÜRÜN SAHİBİ + hukuk | Karara göre |
| **1: Geçit çekirdeği** | `wallet_gateway/` (ortak işlemler, mezar taşı, durum sorgusu, sağlayıcı sınırları), TR Live yerel adaptörü (bugünkü `/ops` yolu birebir korunur), ikinci anahtar, `gc_events` yalnız ekleme, panel ekranları | Faz 0 | Yeni uçlar bayrak arkasında, varsayılan kapalı |
| **2: King / Kedi** | ZIP'ler gelince oyun sunucusunda; King beceri havuzu (uygunluk kaydıyla); Kedi kararlaştırılan ekonomiyle | Kaynaklar + owner kararı | Owner yayını |
| **3: İlk lisanslı sağlayıcı** | Sözleşme + resmî API belgesi + test ortamı. Adaptör yazılır; sağlayıcının sertifikasyon senaryoları ve bizim §11 senaryolarımız geçmeden yayın yok. | Ticari anlaşma | Tek sağlayıcı, bayrak + izinli kullanıcılarla |
| **4: Transfer modeli** | Yalnız gerekirse: `gc_transfers`, outbox, durum sorgusu, emanet mutabakatı | Seamless sunmayan sağlayıcı | Ayrı karar |

Her fazda:
- Migration'lar test veritabanında provadan geçer.
- Canlıda çalıştırma owner kararıdır.
- Gerçek cihaz ve gerçek sağlayıcıyla doğrulanmayan hiçbir şey "doğrulandı" sayılmaz.

---

## Bu analizde yapılmayanlar

- Kod, migration ve test eklenmedi; depoda yalnız bu belge var.
- §9.1 için yazılan deneme betiği depoya girmedi; yerel bir test veritabanında bir kez çalıştırıldı.
- Canlı sunucuya ve canlı veritabanına bağlanılmadı. Kedi Çarkı'nın ya da eski etkinliklerin canlıda açık olup olmadığı
  bilinmiyor.
- Sağlayıcı belgeleri doğrudan açılamadı (ağ izni). Bilgiler arama özetlerinden alındı ve öyle işaretlendi.
- Hiçbir sağlayıcı eklenmedi. Sahte kayıt yok.

## Kaynaklar

- Hub88 Operator API — Wallet API: https://docs.hub88.io/developer-docs/operator-api-reference/wallet-api
- Hub88 Seamless Wallet yanıt durumları (Operator): https://docs.hub88.io/developer-docs/operator-api-reference/operator-api-overview/seamless-wallet-response-statuses-operator-api
- Hub88 Supplier Wallet API: https://docs.hub88.io/developer-docs/supplier-api-reference/wallet-api
- SUD sunucu belgesi (HTTPS callback listesi): https://docs-gitbook.sud.tech/en-US/app/Server/
- SUD `update_score`: https://docs-gitbook.sud.tech/en-US/app/Server/HttpsCallback/update_score.html
- SUD `get_sstoken`: https://docs-gitbook.sud.tech/en-US/app/Server/HttpsCallback/get_sstoken.html
- SUD `report_game_info`: https://docs-gitbook.sud.tech/en-US/app/Server/HttpsCallback/report_game_info.html
- Yalla Group 20-F (2024): https://sec.gov/Archives/edgar/data/1794350/000095017024046629/yala-20231231.htm
- Yalla Group 2026 2. çeyrek sonuçları: https://technode.global/prnasia/yalla-group-limited-announces-unaudited-second-quarter-2026-financial-results/
- Pragmatic Play (resmî olmayan kopya, yalnız kalıp için): https://www.scribd.com/document/745866493/Pragmatic-integration-api-specification-old
- Transfer modeli örnekleri (resmî olmayan): https://pgsoft-docs.pages.dev/ · https://apis.io/apis/betsolutions/betsolutions-transfer-wallet-api/
