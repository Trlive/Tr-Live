# B sunucusuna taşınacak finans uçları ve iş kuralları (K4)

**Durum:** yalnızca envanter. **Hiçbir uç taşınmadı, hiçbir kural değiştirilmedi.** Bölüm 11'deki iş kuralı
kararlarınız gelmeden taşıma başlamaz.

- **Kaynak:** bu daldaki kod. `app.js` bağlantı noktaları ve her route dosyası satır satır okundu.
- **Sınır:** `docs/IKI_SUNUCU_NIHAI_MIMARI.md` §"Düzeltilmiş sınır":
  - **B:** gerçek paranın girdiği ve çıktığı her yer (ödeme siparişi, Google Play, bayi stoğu, nakit çıkışı).
  - **A:** Coin, Elmas, Fasulye bakiyeleri, maaş ve uygulama içi ekonomi.

**Gösterim**
- **B** = tamamen B'ye taşınır.
- **A→B** = A'da kalır ama B'den okur ya da B'ye talep yollar.
- **B→A** = B işlemi yapar, A'ya outbox ile `credit` çağırır.
- **A** = A'da kalır.
- **Yetki:**
  - `auth`: uygulama oturumu.
  - `contract(dealer)`: bayilik sözleşmesi onayı.
  - `SA`: süper yönetici (admin rolü + 2FA).
  - `owner`: işletme sahibi + 2FA.
- **Limit:** `userLimit(ad, adet, süre)`, `ipLimit(...)`. `idem` = `Idempotency-Key` zorunlu (24 saat).

## 1. Özet

| Grup | Bağlantı noktası | Uç sayısı | Hedef |
|---|---|---|---|
| G1 Bayi Merkezi | `/api/dealer` | 20 | B (bayi oturumu B'de) |
| G2 Bayi API'si | `/dealer-api` | 7 | B |
| G3 Bayi talep sayfası | `/dealer-topup` | 1 | B |
| G4 Web ödeme ve PayTR bildirimi | `/pay` | 9 | B |
| G5 Google Play | `/api/billing/play` | 2 | B→A |
| G6 Ödeme yönetimi | `/api/admin/payments` | 12 | B yönetimi |
| G7 Bayi yönetimi | `/api/admin/dealers…`, `/api/admin/topup-requests…` | 11 | B yönetimi |
| G8 Bayi mağaza yönetimi | `/api/admin/dealer-shop` | 6 | B yönetimi |
| G9 Fasulye cüzdanı | `/api/usd`, `/api/admin/usd` | 11 | **bölünür**: 4 A, 7 A↔B |
| G10 Okuma yapan diğer yerler | sözleşmeler | 2 | A→B (salt okunur iç API) |
| Arka plan işleri | — | 4 | B (biri B→A) |

Toplam **81 uç ve 4 iş**. A'da kalan yönetim bağlantıları (`panel-links`) finans değildir, listeye alınmadı.

## 2. G1: Bayi Merkezi (`/api/dealer`, `dealers.routes.js`)

Ortak koşullar:
- Tüm uçlar `auth` + `contract(dealer)` ister.
- `myDealer()`: kullanıcının **aktif** bayi hesabı yoksa 403 "Bayi hesabınız bulunmuyor".
- `noPlayPurchase` olan uçlar Google Play'den kurulmuş istemcide stok satın almayı göstermez (Play ödeme politikası).

| # | Uç | Limit / idem | İş kuralları (bugün) | Yazdığı tablolar | B'de |
|---|---|---|---|---|---|
| 1 | `GET /me` | — | Bayi kartı, bakiye | — | B |
| 2 | `GET /stats` | — | Satış özeti | — | B |
| 3 | `GET /lookup` | 120/dk | ID ya da kullanıcı adıyla **aktif** kullanıcı bulunur. Bayi kendini seçemez. Yalnız herkese açık profil döner | — | B → A `GET /internal/users/lookup` |
| 4 | `POST /sell` | 60/saat, idem | Tutar pozitif büyük sayı. Alıcı aktif ve bayinin kendisi değil (kendine yükleme `/self`'tedir). Geçiş süresi **0 ya da 5 dk**. Bayi stoğu ≥ tutar olmalı (satır kilitli). Stok maliyeti ortalama maliyetle düşer. İsteğe bağlı TL satış bedeli (12 hane, 2 ondalık). Anında satışta kullanıcıya Coin + bildirim; 5 dk'lıkta "scheduled" kaydı. **Aile katkısı** (`addFamilyContrib`) eklenir | `dealer_accounts`, `dealer_transactions`, `users.coins`, `wallet_transactions('dealer_credit')`, `financial_audit_logs` | B: stok −, satış kaydı + outbox → A `POST /internal/coins/credit` (A: Coin +, defter, aile katkısı) |
| 5 | `POST /self` | 30/saat, idem | Bayi stoğundan kendi kullanıcı hesabına, anında. Kurallar `/sell` ile aynı | aynı | aynı (B→A) |
| 6 | `GET /subs` | — | Yalnız ana bayi görür. Alt bayinin alt bayisi olmaz (en çok iki kat) | — | B |
| 7 | `POST /subs/:subId/transfer` | 60/saat, idem | Kendine aktarım yok. Tutar > 0. Alt bayi alt bayiye aktaramaz. Hedef gerçekten bu bayinin alt bayisi olmalı. Bakiye yeterli olmalı. Maliyet oranında taşınır | `dealer_accounts` ×2, `dealer_transactions` ×2, `financial_audit_logs` | B (A'ya hiç dokunmaz) |
| 8 | `GET /transactions` | — | Tarih aralığı + tür filtresi, sayfalı | — | B |
| 9 | `GET /topup-packages` | — | Stok paketleri ve etkin ödeme yöntemleri | — | B |
| 10 | `POST /topup-requests` | 30/saat, idem | Paket zorunlu. Yöntem seçildiyse etkin ve bağlantısı hazır olmalı. `TR` + 6 haneli referans kodu üretilir. Ödeme bağlantısı doldurulup döner | `dealer_topup_requests` | B |
| 11 | `GET /topup-requests` | — | Bayinin kendi talepleri | — | B |
| 12 | `GET /shop` | — | Paket + kademe + kampanya teklifi | — | B |
| 13 | `POST /orders` | 30/saat | Doğrudan stok siparişi (PayTR, USDT, havale). Kurallar G4 `createOrder` ile aynı. `kind='dealer'` | `payment_orders` | B |
| 14 | `GET /orders` | — | Son 50 sipariş | — | B |
| 15 | `GET /orders/:orderNo` | — | Sipariş no biçimi + bayiye ait olmalı | — | B |
| 16 | `POST /transactions/:id/cancel` | 60/saat | Yalnız **teslim edilmemiş** (scheduled) 5 dk'lık satış iptal edilir. Stok ve maliyet geri döner | `dealer_transactions`, `dealer_accounts`, `financial_audit_logs` | B (A'ya henüz yazılmamıştır) |
| 17 | `GET /finance` | — | Gelir-gider: alımlar, satış bedeli, stok maliyeti, brüt kâr | — | B |
| 18 | `GET /api-keys` | — | Son 50 anahtar | — | B |
| 19 | `POST /api-keys` | 10/saat | Bayide `api_enabled` olmalı. En çok **5 etkin** anahtar ve **20 IP/CIDR**. Günlük Coin sınırı (0 = sınırsız). Gizli değer yalnız özetlenmiş saklanır | `dealer_api_keys`, `financial_audit_logs` | B |
| 20 | `DELETE /api-keys/:id` | — | İptal edilir | `dealer_api_keys` | B |

## 3. G2: Bayi API'si (`/dealer-api`, `dealer_api.routes.js`)

Ortak koşullar:
- `Authorization: Bearer <önek.gizli>`. Anahtar özeti eşleşmeli ve iptal edilmemiş olmalı.
- Bayi aktif ve `api_enabled` olmalı. İstemci IP'si anahtarın izin listesinde olmalı.
- Anahtar başına 120 istek/dk.
- Kullanımda bayilik sözleşmesi **otomatik kabul** kaydı tutulur (engellemez).

| # | Uç | İş kuralları | B'de |
|---|---|---|---|
| 21 | `GET /docs` | Belge sayfası | B |
| 22 | `GET /v1/me` | Bayi ve bakiye | B |
| 23 | `GET /v1/users/:userId` | 5–12 haneli uygulama ID'si, aktif hesap | B → A lookup |
| 24 | `POST /v1/recharges` | `clientOrderId` 1–64 karakter ve bayi başına benzersiz. **Aynı numara + aynı alıcı + aynı tutar** gelirse ilk sonuç döner, farklıysa 409. Geçiş süresi 0/5. `priceTry` biçimi denetlenir. Bayi kendi hesabına yükleyemez. Anahtarın **24 saatlik Coin sınırı** aşılırsa 429. Sonra `dealerSell` | B → A credit |
| 25 | `GET /v1/recharges/:clientOrderId` | Durum: completed / scheduled / cancelled / refunded | B |
| 26 | `POST /v1/recharges/:clientOrderId/cancel` | Yalnız scheduled iptal edilir | B |
| 27 | `GET /v1/recharges` | Liste | B |

## 4. G3: Bayi talep sayfası

| # | Uç | Kural | B'de |
|---|---|---|---|
| 28 | `GET /dealer-topup` | IP başına 300/saat. WebView H5 sayfası | B (finans alt alan adı) |

## 5. G4: Web ödeme sayfası ve PayTR bildirimi (`/pay`, `pay.routes.js`, `payments.service.js`)

| # | Uç | Limit | İş kuralları | Yazdığı tablolar | B'de |
|---|---|---|---|---|---|
| 29 | `GET /pay`, `/pay/done` | IP 600/saat | Nonce'lu CSP ile sayfa | — | B |
| 30 | `GET /pay/api/config` | IP 600/saat | `payWebTopupEnabled` kapalıysa boş. Sağlayıcılar panel ayarı ve anahtarlara göre listelenir | — | B (ayar B yapılandırmasına) |
| 31 | `POST /pay/api/code` | IP 20/saat; hesap 180 sn'de 1, günde 20 | Uygulamadaki ID'ye 6 haneli kod; kod uygulama içi sohbete (TR Live Ekibi) gider | `web_pay_codes` | B → A kod iletimi |
| 31a | `POST /pay/api/login`, `/logout` | IP 60/saat; kod başına 5 deneme | Kod 10 dk, sayfa oturumu 30 dk; uygulama hesabına giriş vermez | `web_pay_codes`, `web_pay_sessions` | B |
| 31b | `GET /pay/api/me` | IP 600/saat | Oturumdaki hesabın adı, avatarı; bayiyse bayi paketleri | — | B → A lookup |
| 32 | `POST /pay/api/orders` | IP 30/saat | Aşağıdaki `createOrder` kuralları geçerli | `payment_orders`, `payment_events` | B |
| 33 | `GET /pay/api/orders/:orderNo` | IP 1200/saat | Tahmin edilemez sipariş no. Alıcı adı dönmez | — | B |
| 34 | `POST /pay/callback/paytr` | gövde 20 KB | **İmza (hash) B'deki PayTR anahtarıyla** doğrulanır, geçersizse 400 ve Coin yok. `success` → `settle` (tutar `payment_amount` kuruş). Diğer durumda `failOrder`. İş hatasında "OK" (PayTR yeniden denemesin), veritabanı hatasında 5xx (yeniden denesin) | `payment_orders`, `payment_events` + Coin ya da stok | B; kullanıcı siparişi B→A credit, bayi siparişi B'de stok + |

**`createOrder` kuralları**
- Sağlayıcı etkin olmalı.
- Bayi siparişi bayi hesabı ister. Paket geçerli olmalı. Teklif: paket bonusu + aylık hacim kademesi (`dealer_tiers`) +
  kampanya (`dealer_campaigns`).
- Kullanıcı siparişi web yükleme açık olmalı. Paket geçerli olmalı. Yalnız kampanya bonusu uygulanır.
- Fiyat > 0 olmalı.
- Süre (TTL): havale **48 saat**, diğerleri panel `payOrderTtlMin` (en az 5 dk, varsayılan 30).
- USDT siparişi benzersiz kuruş farklı tutar alır. Çakışma çoksa 503.

**`fulfillOrder` kuralları**
- Sipariş var olmalı ve sağlayıcı aynı olmalı. Para birimi aynı olmalı. İptal edilmiş olmamalı.
- **Tutar birebir aynı** olmalı. Aksi hâlde `amount_mismatch` olayı yazılır ve 409 döner.
- Zaten ödenmişse tekrar yazmaz.
- Bayi siparişi: stok + (coins + bonus), maliyet = fiyat, bonus ayrı satır.
- Kullanıcı siparişi: Coin + (coins + bonus), `wallet_transactions('web_topup')`, aile katkısı yalnız **paket Coin'i**
  üzerinden.

## 6. G5: Google Play (`/api/billing/play`, `play_billing.service.js`)

| # | Uç | Limit | İş kuralları | Yazdığı tablolar | B'de |
|---|---|---|---|---|---|
| 35 | `GET /products` | — | Satıştaki ürünler | — | B (A üzerinden taşınır) |
| 36 | `POST /verify` | 60/10 dk | Ürün satışta olmalı. Aynı token başka hesaba aitse 409. Daha önce yüklenmişse yalnız tüketme (consume) yeniden denenir. Google API: 404/400 → "bulunamadı", 5xx → 502 (yeniden dene). Doğrulama sonrası Coin yazılır ve token tüketilir | `play_purchases`, `users.coins`, `wallet_transactions('play_topup')`, `financial_audit_logs` | B: Google doğrulama (hizmet hesabı **yalnız B'de**) + `play_purchases` + outbox → A credit |

## 7. G6: Ödeme yönetimi (`/api/admin/payments`, tümü `SA`)

| # | Uç | Ek yetki | İş kuralları | B'de |
|---|---|---|---|---|
| 37 | `GET /status` | — | Sağlayıcı yapılandırma durumu | B yönetimi |
| 38 | `GET /summary` | — | Özet | B yönetimi |
| 39 | `GET /orders` | — | Liste ve filtre | B yönetimi (A paneli salt okunur görebilir) |
| 40 | `GET /orders/:orderNo/events` | — | Sipariş olayları | B yönetimi |
| 41 | `POST /orders/:orderNo/confirm` | **owner**, 120/saat | **Kart (PayTR) elle teyit edilemez**, yalnız havale ve USDT. Zaten ödendiyse 409. Aynı dekont/işlem no ikinci siparişte kullanılamaz (benzersiz) | B yönetimi, **yalnız owner** (karar 11.5) |
| 42 | `POST /orders/:orderNo/cancel` | — | Yalnız created / expired / failed iptal edilir. **Ödenmiş sipariş iptal edilemez**. Not ≤ 300 | B yönetimi |
| 43 | `GET /unmatched` | — | Eşleşmeyen USDT girişleri | B yönetimi |
| 44 | `GET /incentives` | — | Kademe ve kampanyalar | B yönetimi |
| 45 | `PUT /tiers` | **owner** (v2.191.0) | En çok 12 kademe | B yönetimi (karar 11.7) |
| 46 | `POST /campaigns` | **owner** (v2.191.0) | Kampanya oluşturur | B yönetimi |
| 47 | `PATCH /campaigns/:id` | **owner** (v2.191.0) | Kampanya günceller | B yönetimi |
| 48 | `DELETE /campaigns/:id` | **owner** (v2.191.0) | Kampanya siler | B yönetimi |

## 8. G7 ve G8: Bayi ve bayi mağazası yönetimi (`admin_dealers.routes.js`, `dealers.routes.js` shopAdminRouter)

| # | Uç | Yetki | İş kuralları | B'de |
|---|---|---|---|---|
| 49 | `GET /api/admin/dealers` | SA | Liste | B yönetimi |
| 50 | `POST /api/admin/dealers` | SA | Komisyon 0–10000 baz puan | B yönetimi |
| 51 | `POST /api/admin/dealers/:id/parent` | SA | Kendine bağlanamaz. Alt bayi ana bayi olamaz. Alt bayisi olan alt bayi yapılamaz (en çok iki kat) | B yönetimi |
| 52 | `POST /api/admin/dealers/:id/update` | SA | Ad, durum ve benzeri | B yönetimi |
| 53 | `GET /api/admin/dealers/:id/transactions` | SA | Tarih süzgeci | B yönetimi |
| 54 | `POST /api/admin/dealers/:id/coins` | SA + **owner**, idem | **Bayi stoğu üretir** (Coin üretimi). İsteğe bağlı bedel = maliyet | B yönetimi, yalnız owner (karar 11.6) |
| 55 | `GET /api/admin/dealer-promos` | SA + owner | Ödül listesi | B yönetimi |
| 56 | `POST /api/admin/dealer-promos` | SA + owner, idem | Tüm bayiler bulunmalı. **Durdurulmuş bayiye ödül verilmez**. Maliyet 0 | B yönetimi, yalnız owner |
| 57 | ~~`POST /api/admin/dealers/:id/sell`~~ | — | **Kaldırıldı** (v2.191.0, karar 11.1) | — |
| 58 | `GET /api/admin/topup-requests` | SA | Durum: pending / approved / rejected | B yönetimi |
| 59 | `POST /api/admin/topup-requests/:id/review` | SA; **onay için owner** | Onayda stok artar, ret bakiyeye dokunmaz | B yönetimi, yalnız owner |
| 60–65 | `/api/admin/dealer-shop`: `GET /`, `PUT` ve `DELETE /packages/:code`, `POST /methods`, `PATCH` ve `DELETE /methods/:id` | okuma SA, yazma **owner** (v2.191.0, karar 11.7) | Stok paketleri ve ödeme yöntemleri (bağlantı şablonu) | B yönetimi |

## 9. G9: Fasulye (dolar) cüzdanı (`usd.routes.js`, `usd_wallet.service.js`)

Fasulye bakiyesi (`users.usd_cents`) ve defteri (`usd_transactions`) **A'da kalır** (sınır kararı D3). Para çıkan
işlemler bölünür.

| # | Uç | Yetki / limit | İş kuralları | Hedef |
|---|---|---|---|---|
| 66 | `GET /api/usd/me` | auth | Bakiye, bekleyen maaş | A |
| 67 | `GET /api/usd/dealers` | auth | Transfer yapılabilecek aktif bayiler (kendisi hariç, en çok 200) | A→B (bayi listesi B'den) |
| 68 | `POST /api/usd/withdrawals` | 20/saat, idem | Özellik açık olmalı. Tutar ≥ `usdWithdrawMinCents`. **24 saatlik çıkış sınırı** `usdDailyOutCents` (gönderim + bayi transferi + çekim toplamı). Fasulye hemen düşer | A: Fasulye − (bekleyen) → B: `usd_withdrawals` kaydı |
| 69 | `POST /api/usd/withdrawals/:id/cancel` | 20/saat | Yalnız sahibi ve yalnız **pending** iptal eder. Fasulye iade edilir | A↔B (B durum, A iade) |
| 70 | `POST /api/usd/dealer-transfers` | 20/saat, idem | Açık olmalı. Tutar ≥ `usdDealerMinCents`. Coin = sent × `usdDealerCoinsPerUsd` / 100 > 0. Kendi bayi hesabına gönderemez. Günlük çıkış sınırı | A: Fasulye − (bekleyen) → B: stok +, `usd_dealer_transfers` → A kesinleşir; hata olursa A iade eder |
| 71 | `POST /api/usd/coin-exchanges` | 30/saat, idem | Fasulye → Coin (uygulama içi) | A |
| 72 | `GET /api/admin/usd` | SA | Bekleyen talepler | A + B'den okuma |
| 73 | `POST /api/admin/usd/withdrawals/:id/pay` | **owner** (v2.191.0, karar 11.4), idem | Pending olmalı. "Ödendi" olur, Fasulye zaten düşmüştür | **B yönetimi + bağımsız onay** (karar 11.4) |
| 74 | `POST /api/admin/usd/withdrawals/:id/reject` | SA, idem | Ret nedeni 2–300 karakter. Fasulye iade edilir | B karar → A iade |
| 75 | `GET /api/admin/usd/users/:userId` | SA | Kullanıcı cüzdanı | A |
| 76 | `POST /api/admin/usd/adjust` | **owner**, idem | Elle düzeltme, not zorunlu | A |

## 10. G10 ve arka plan işleri

| # | Yer | Bugün | Ayrılınca |
|---|---|---|---|
| 77 | `contracts.routes.js:124` (bayi sözleşmesi taraf listesi) | `dealer_accounts` okur | A→B `GET /internal/dealers/:userId` (salt okunur) |
| 78 | `contracts.service.js:41` (bayi seviyesi) | `dealer_accounts` okur | aynı |
| İ1 | `startDealerDeliveryTicker` (`dealers.routes.js:244`) | 5 dk'lık satışları teslim eder. Kullanıcı artık aktif değilse stoğa iade eder | B: zamanı gelince outbox → A credit. A "kullanıcı aktif değil" derse B stoğa iade eder |
| İ2 | `runUsdtWatcher` | TronGrid'den gelen USDT girişlerini tutara göre eşler (süresi dolmuş siparişi 24 saate kadar) | B |
| İ3 | `expireOrders` | Süresi geçen siparişi `expired` yapar | B |
| İ4 | Play iade takibi (`clawback`) | İade edilen satın almanın Coin'ini geri alır (bakiye kadar) | B: `play_purchases.status='voided'` → A `POST /internal/coins/clawback` |

## 11. Onayınızı bekleyen iş kuralı kararları

> **Güncelleme (6 Aralık 2026):** iki kişi onayı (dört göz) **kaldırıldı**; tüm finans onayları yalnız owner. Güncel
> tablo: `docs/KARAR_DOSYASI.md` bölüm 2 ve `docs/KARAR_SON_NETLESTIRME.md` bölüm 2.

Bunlar bugünkü davranıştan **farklı** olacak ya da bugün kodda **olmayan** kurallardır. Hiçbiri uygulanmadı. Her
birinde bir öneri var; "evet", "hayır" ya da başka bir değer yazmanız yeterli.

| # | Konu | Bugün | Öneri |
|---|---|---|---|
| 11.1 | Yöneticinin bayi stoğundan satışı (`POST /api/admin/dealers/:id/sell`, uç 57) | Yalnız SA ister, owner gerekmez. Bir yönetici herhangi bir bayinin stoğundan herhangi bir kullanıcıya Coin geçirebilir | **Kaldırılsın.** Gerekirse B yönetiminde yalnız owner |
| 11.2 | Bayi oturumu | A'nın uygulama oturumu + sözleşme onayı | B'nin kendi oturumu (EdDSA) + bayiye **TOTP zorunlu** (mimari D5). Bayiler için yeni bir giriş adımı demektir |
| 11.3 | Sabit tutar limitleri (mimari §2.4) | Kodda **yok**; yalnız istek sayısı sınırları var (ör. 60 satış/saat) ve bayi API anahtarının günlük sınırı | Bayi tek satış 5.000.000, günlük 50.000.000 Coin. Tüm bayiler saatlik toplamı 30 günlük ortalamanın 5 katını geçerse satışlar dondurulur. Kullanıcıya B kaynaklı günlük 100.000.000 Coin. **Değerleri siz belirleyin** |
| 11.4 | Fasulye çekimini "ödendi" yapmak (uç 73) | Tek SA yeterli | B yönetiminde. 500 $ üstünde **iki kişi**, günlük toplam 2.000 $ üstünde tüm çıkışlar onaya düşer. B yöneticilerinin kim olacağı |
| 11.5 | Elle havale/USDT teyidi (uç 41) | Tek owner | B yönetiminde. Eşik üstünde (ör. 5.000 TL) iki kişi |
| 11.6 | Bayi stoğu üretme ve ödül (uç 54, 56, 59 onay) | Owner + 2FA, tek kişi | B yönetiminde **yalnız owner** (kararınız: iki kişi onayı yok) |
| 11.7 | Kademe, kampanya, paket ve ödeme yöntemi değişikliği (uç 45–48, 60–65) | SA, tek kişi | B yönetiminde **yalnız owner** |
| 11.8 | 5 dk'lık satışta teslim anı | Teslimde kullanıcı aktif değilse stoğa iade | Aynen korunsun (B bekletir, A'ya teslimde yazar) |
| 11.9 | Aile katkısı | Bayi satışı, web ve Play yüklemesi aile katkısı yazar (web'de yalnız paket Coin'i) | Aynen korunsun; A, `credit` sırasında yazar |
| 11.10 | Bayi→kullanıcı Coin kaynağının görünürlüğü | Kullanıcı defterinde `dealer_credit` / `web_topup` / `play_topup` | Aynen korunsun; `credit` çağrısı türü taşır, A yalnız bu üç türü kabul eder |
| 11.11 | Fasulye→bayi kuru (`usdDealerCoinsPerUsd`) | A panel ayarı | Kuru **B** belirlesin. A gönderdiği kuru da yollar, uyuşmazsa B reddeder |
| 11.12 | Bayi API'sinde sözleşme otomatik kabul | API kullanılınca A'da kayıt | B, A'ya "bayi sözleşmesi otomatik kabul" bildirir (outbox). Kayıt A'da kalır |
| 11.13 | A'nın yönetim panelinden finans görünümü | Doğrudan tablo okur ve yazar | A paneli B'den **yalnız okur**. Yazma işlemleri B yönetiminde |
| 11.14 | Google Play iadesi | Coin bakiye kadar geri alınır, bakiye yetmezse kalan kayda geçer | Aynen korunsun (A `clawback`) |

## 12. Sonraki adım (onayınızdan sonra)

1. Bölüm 11 kararları koda **yazılı kural** olarak işlenir; her biri için ayrı test.
2. İç API uçları B tarafında yazılır: `credit`, `clawback`, `lookup`, `dealers/:userId`. Altyapı hazır:
   `backend/src/infrastructure/internal_auth/` (mTLS, HMAC, nonce, idempotency, outbox; migration 136).
3. Uçlar `FINANCE_MODE=local|remote` ile iki modlu yayınlanır. Varsayılan `local`, yani bugünkü davranış.
4. Prova: üretim yedeğinin kopyasında aktarım, doğrulama ve geri dönüş (mimari §5.2).

**Bu belge hazırlanırken hiçbir uç taşınmadı, hiçbir finans kaydına dokunulmadı.**
