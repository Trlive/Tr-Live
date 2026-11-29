# TR LIVE — Toplu güvenlik denetimi ve kurulum planı

Tarih: 29 Kasım 2026 · Bu belge Aşama 1, 1.1 ve 1.2 belgelerinin **tek ve son özetidir.** Çelişen yerlerde bu belge
geçerlidir. Yeni denetim aşaması yoktur: sonda doğrudan uygulanacak görev listesi var.

Durumlar: **TAMAM** · **UYGULANMALI** · **BENİM KARARIM GEREKİYOR** · **DIŞ KANIT GEREKİYOR**

Bu çalışmada kod, veritabanı, bakiye ve sunucu değişmedi. OCI, Cloudflare ve sunucuya erişim yoktu: bunlara ait
her şey DIŞ KANIT GEREKİYOR.

**Kesin işletme kararı:** Coin üretim yetkisi **yalnızca işletme sahibine** aittir.

---

## 1. Mevcut durum

| # | Konu | Durum | Dayanak |
|---|---|---|---|
| M1 | Tek sunucu: Oracle Frankfurt, A1.Flex 2 OCPU / 12 GB; PostgreSQL, uygulama, LiveKit, Caddy aynı makinede | DIŞ KANIT GEREKİYOR (değerler kurulum belgesi ve ekran görüntüsünden) | `deploy/oracle/KURULUM.md`, `compose.yml` |
| M2 | Veritabanı portu dışarı kapalı; uygulama, panel ve web yalnız 127.0.0.1 | TAMAM (depo) | `deploy/oracle/compose.yml` |
| M3 | Ses/görüntü portları (7881, 7882/udp, 3478/udp, 5349) genel IP'de | TAMAM (WebRTC gereği, kabul edilen risk) | `deploy/oracle/firewall.sh` |
| M4 | Uygulama veritabanına **süper kullanıcıyla** bağlanıyor; migration her açılışta aynı kullanıcıyla | UYGULANMALI | `compose.yml` (`POSTGRES_USER`), `backend/Dockerfile` CMD |
| M5 | Yedekler günlük, **şifresiz**; geri yükleme provası yok | UYGULANMALI | `deploy/oracle/backup.sh` |
| M6 | Ödeme anahtarları (PayTR, TronGrid, Google Play servis hesabı) A'da | UYGULANMALI (B'ye taşıma + **yenileme**) | `payments/providers.js`, `payments/play_billing.rules.js` |
| M7 | USDT özel anahtarı hiçbir sunucuda yok (yalnız tahsilat adresi + okuma anahtarı) | TAMAM | `payments/providers.js:3` |
| M8 | Bayi Merkezi sunucuda (WebView); Google Play sürümünde stok alımı ülke listesiyle | TAMAM | v2.162.0 |
| M9 | Alan adı yok (`sslip.io`) | BENİM KARARIM GEREKİYOR | — |
| M10 | SSH 22, security list, VCN, route, disk, CPU/RAM | DIŞ KANIT GEREKİYOR | Aşama 1 Ek 1 komutları |
| M11 | Oracle Always Free A1 hakkı: Oracle kaynaklarında 1.500 / 9.000 ve 3.000 / 18.000 birlikte geçiyor; tenancy değeri okunmadı | DIŞ KANIT GEREKİYOR | Aşama 1 B |

## 2. Doğrulanmış açıklar (koddan)

| # | Açık | Dayanak | Durum |
|---|---|---|---|
| A1 | **Yardımcı admin (`support`) sıfırdan Coin yükleyebiliyor**: tek seferde 100.000, saatte 30, günde `SUPPORT_COIN_DAILY_LIMIT` (varsayılan 1.000.000). İşletme kararına **aykırı** | `admin/admin_coins.routes.js:17-40`, `admin/admin.routes.js` (`'load_coins'`), `config.js:81` | UYGULANMALI |
| A2 | **Her `admin` hesabı** sınırsız Coin ekleyip düşebiliyor. "İşletme sahibi" diye ayrı bir kimlik yok (roller yalnız `user` / `support` / `admin`) | `admin_coins.routes.js:10-17`; `migrations/004_profile_wip_agency.sql:26` | UYGULANMALI |
| A3 | `admin`, Fasulye'yi (`usd_cents`) elle değiştirebiliyor | `wallet/usd.routes.js:51,67` → `usd_wallet.service.js:344` | UYGULANMALI |
| A4 | `admin`, bayi stoğunu doğrudan yükleyebiliyor | `admin/admin_dealers.routes.js:67` | UYGULANMALI |
| A5 | Çekim talebini "ödendi" yapan ve Fasulye'yi değiştiren aynı rol. **Dört göz yok** | `wallet/usd.routes.js:51-58` | UYGULANMALI |
| A6 | Maaş ekstresi Fasulye'ye **otomatik** yatıyor | `wallet/salary_transfer.service.js:63-114` → `usd_wallet.service.js:139` | UYGULANMALI |
| A7 | Fasulye → bayi stoğu **anında**, onaysız, beklemesiz | `wallet/usd_wallet.service.js:252-287` | UYGULANMALI |
| A8 | Ekonomiyi değiştiren ayarlar (şanslı hediye oranı, kurlar, ödüller) her `admin` tarafından değiştirilebiliyor | `admin/admin_security.routes.js:275` (`requireSuperAdmin`) | UYGULANMALI |
| A9 | İki aşamalı doğrulama yönetici hesaplarında **zorunlu değil** (yalnız açan hesapta) | `auth/auth.routes.js:161` (`twoFactorEnabled`) | UYGULANMALI |
| A10 | Sunucu paneli (`/panel`) yalnız şifreyle korunuyor; paneli bilen sunucuyu yönetir | `deploy/oracle/panel/server.mjs` | UYGULANMALI |
| A11 | Bakiye mutabakatı A'da çalışıyor; A ele geçirilirse güvenilmez | `wallet/reconcile.service.js` | UYGULANMALI (B'de bağımsız mutabakat) |

## 3. Yetki matrisi (hedef)

Yeni kimlik: **`owner`** = işletme sahibi. Sunucu yapılandırmasında açıkça listelenen kullanıcı kimliği (veritabanındaki
bir rol değil; böylece A'nın veritabanı değişse bile kendiliğinden genişlemez), ayrıca **zorunlu 2FA**.

| İşlem | owner | admin | support | bayi | ajans | yayıncı / kullanıcı | Bugün |
|---|---|---|---|---|---|---|---|
| Coin üretme / düşme (elle) | ✅ (2FA) | ❌ | ❌ | ❌ | ❌ | ❌ | admin ✅, support ✅ (A1, A2) |
| Ekonomi ayarları (oran, kur, ödül) | ✅ | ❌ (görür) | ❌ | ❌ | ❌ | ❌ | admin ✅ (A8) |
| Fasulye elle düzeltme | ✅ B'de dört göz | ❌ | ❌ | ❌ | ❌ | ❌ | admin ✅ (A3) |
| Bayi stoğu elle yükleme | ✅ B'de dört göz | ❌ | ❌ | ❌ | ❌ | ❌ | admin ✅ (A4) |
| Bayi stoğu (doğrulanmış ödemeyle) | otomatik (B) | — | — | ✅ sipariş | — | — | ✅ |
| Kullanıcıya Coin satışı | — | — | — | ✅ (stoktan) | — | — | ✅ |
| Çekim talebi | — | — | — | — | ✅ | ✅ | ✅ |
| Çekim onayı / ödendi | ✅ `fin.` (eşik üstü 2. yönetici) | ✅ `fin.` finans yöneticisiyse | ❌ | ❌ | ❌ | ❌ | admin ✅ tek kişi (A5) |
| Fasulye → bayi | — | — | — | — | ✅ talep | ✅ talep | anında (A7) |
| Kullanıcı yönetimi (ban, ad, fotoğraf) | ✅ | ✅ | ✅ (dar) | ❌ | ❌ | ❌ | ✅ |
| Seviye / WIP / eşya verme | ✅ | ✅ | ✅ (sınırlı) | ❌ | ❌ | ❌ | ✅ (değişmez) |

**Finans yöneticisi:** `fin.`'de ayrı hesap. Owner + en az bir kişi daha (dört göz). B'nin kendi giriş + 2FA'sı.

## 4. Nihai hedef mimari

### 4.1 Sunucu ve ağ

| Bileşen | Tasarım | Durum |
|---|---|---|
| Sunucu A | Mevcut. Uygulama, LiveKit, Coin / elmas / Fasulye **gösterimi**, maaş hesabı | TAMAM (değişmez) |
| Sunucu B | Genel IP'siz özel subnet. Finans servisi + finans PostgreSQL (127.0.0.1) + cloudflared | UYGULANMALI |
| B kaynak ihtiyacı | 1 OCPU / 6 GB A1, 50 GB boot + 50 GB blok (finans DB) | DIŞ KANIT GEREKİYOR (kota, fiyat) |
| B maliyeti | 0 $ ile ~14 $/ay + disk, NAT, trafik (fiyatları doğrulanmadı). **Ücretsiz olacağı varsayılmaz** | DIŞ KANIT GEREKİYOR |
| Bağlantılar | B → A `<A_özel_IP>:3443` · A → B `<B_özel_IP>:3100` · cloudflared → B `127.0.0.1:8101/8102/8103` · A:3000 ve tüm 5432'ler VCN'ye kapalı | UYGULANMALI |
| A ↔ B kimlik | mTLS (özel CA, 30 gün) + HMAC (zaman + nonce + gövde özeti) + Idempotency-Key | UYGULANMALI |
| Ağ | B: kendi route table (NAT + Service GW), **kendi boş security list'i**, NSG'ler; Bastion ile yönetim | UYGULANMALI |
| Cloudflare | `app.` proxy → A · `pay.` Tunnel → B (Access **yok**, sağlayıcı imzası zorunlu) · `bayi.` Tunnel → B (B girişi + 2FA; Access kararı) · `fin.` Tunnel → B (Access + B girişi + 2FA). LiveKit dışarıda. **Cloudflare güven sınırında** | UYGULANMALI + karar |

### 4.2 Veri sınırı

| A (uygulama ekonomisi) | B (gerçek para) |
|---|---|
| users (coins, diamonds, usd_cents: **gösterim**), wallet_transactions, financial_audit_logs, hediyeler, maaş tabloları, usd_transactions, usd_coin_exchanges | payment_orders, payment_events, play_purchases, dealer_* (9 tablo), usd_withdrawals, usd_dealer_transfers + **yeni**: hakediş izin defteri, rezervasyonlar, olay akışı, zincirli finans defteri, outbox, onaylar, user_refs |

## 5. Finansal güvenlik (B-2, B-3): P2 + P3 + P4 + P5

**İlke:** A'nın gönderdiği hiçbir bakiye, ekstre ya da imzalı olay B'de ödeme yetkisi değildir.

| Parça | Ne | Bağımlılıkları | Durum |
|---|---|---|---|
| **P2** Hakediş izni | A dönem kapanışında hakedişi **beyan** eder → B'de "beklemede". Çekilebilir tutar yalnız B kuralıyla (eşik içinde otomatik / üstünde insan) doğar. `usd_cents` yalnız gösterim | B izin defteri; `fin.` onay ekranı; iki finans yöneticisi; A'da `creditPeriod` → "beyan gönder" değişikliği | UYGULANMALI · eşikler KARARIM |
| **P3** Rezervasyon | Fasulye→bayi ve çekim: A'da Fasulye "bekleyen"e alınır, B'de rezervasyon; bekletme + onay sonrası stok yazılır ya da ödenir; red → iade | B rezervasyon tablosu; A'da `transferToDealer` ve `requestWithdrawal` değişikliği; outbox | UYGULANMALI · süreler KARARIM |
| **P4** Olay akışı | Hediye, Coin üretimi, elmas, ekstre olayları **anında** B'ye (asenkron, outbox), B'de sıralı ve zincirli | A outbox; B olay tablosu; sıra numarası; özetin günlük B dışına (Object Storage, saklama kilitli) yazılması | UYGULANMALI |
| **P5** Tavan | Son 30 gün nakit çıkışı ≤ B'de doğrulanmış nakit girişi × oran; aşınca tüm onaylar insana | B'nin ödeme kayıtları (PayTR, TronGrid, Google) | UYGULANMALI · oran KARARIM |
| Ek | Anomali (ani artış, yeni hesap, kendine hediye döngüsü) → otomatik dondurma; onay ekranında B'nin kendi kanıtı | P4 verisi | UYGULANMALI · eşikler DIŞ KANIT (gerçek veri) |
| Reddedilen | P1 (her hediyede B'ye anlık istek): B tek ve 1 OCPU, kesintisi tüm hediyeleri durdurur | — | TAMAM (karar) |

**Sonuç (A tamamen ele geçirilirse):**

| Saldırı | Sonuç |
|---|---|
| Sahte hediye / elmas | Engellenemez (A'da). Etkisi aşağıda kesilir |
| Sahte maaş / hakediş | Beyan olur, **ödenmez**: B onayı gerekir |
| Sahte bayi stoğu | Oluşmaz: yalnız doğrulanmış ödeme, onaylı rezervasyon ya da dört göz |
| Sahte çekim / ödeme emri | Talep olur, **ödeme emri olmaz**: onay yalnız `fin.` |
| B kayıtlarını değiştirme | Yok: ağ yolu yok, uç yok, defter zincirli |
| Ödeme anahtarları | B'de ve yenilenmiş |
| **Kalan risk** | Otomatik onay **açıksa**, onun tavanı kadar (§8'deki karar). Kapalıysa yok, ama her çekim insan onayı |

## 6. Kurulum ön şartları: B-4 … B-10 tek tablo

| Kod | Konu | Gereken kanıt / iş | Durum |
|---|---|---|---|
| B-4 | Oracle kota ve maliyet | Console → Limits: A1 core/memory limit-kullanılan-kalan; Always Free uygunluğu; PAYG'de A1 hakkı için Oracle'dan yazılı yanıt; Cost Estimator çıktısı (A1, boot, blok, NAT); bütçe ve uyarı | DIŞ KANIT GEREKİYOR + KARARIM |
| B-5 | Ödeme anahtarları | Taşıma günü: PayTR key/salt yenileme, Google Play servis hesabı anahtarı yenileme, TronGrid yenileme; eskilerin iptali | UYGULANMALI (taşımada) |
| B-6 | Alan adı | Satın alma, Cloudflare'e ekleme (önce yalnız DNS), kayıt hesabında 2FA | KARARIM |
| B-7 | `bayi.` Access | (a) insan girişi için Access + makine API'si için service token, ya da (b) yalnız B girişi + 2FA + WAF | KARARIM |
| B-8 | İki finans yöneticisi | İki kişi, ayrı e-posta, ayrı 2FA cihazı | KARARIM |
| B-9 | Canlı altyapı | Aşama 1 Ek 1 komut çıktıları | DIŞ KANIT GEREKİYOR |
| B-10 | Cloudflare hesabı | 2FA (tercihen donanım anahtarı), iki yönetici, dar yetkili API token'ları, güven sınırının yazılı kabulü | KARARIM |

## 7. Yedekleme, veri taşıma, geri dönüş, mutabakat

| Adım | İçerik | Durum |
|---|---|---|
| Y1 Şifreli yedek | A ve B: `pg_dump` → şifreleme (açık anahtarla; özel anahtar sunucuda **değil**, işletme sahibinde) → Object Storage / S3. B'de ayrıca 15 dakikalık WAL arşivi | UYGULANMALI |
| Y2 Geri yükleme provası | Ayda bir, ayrı makinede açılır; satır sayıları ve toplamlar karşılaştırılır | UYGULANMALI |
| T1 İki modlu kod | `FINANCE_MODE=local` (bugünkü) / `remote` (B). Önce `local` yayınlanır | UYGULANMALI |
| T2 Prova | Üretim yedeğiyle ayrı makinede tam taşıma + doğrulama + geri dönüş; süre ölçülür | UYGULANMALI |
| T3 Taşıma | Bakım penceresi (~10–15 dk, yalnız finans durur): `user_refs` → B tabloları (`pg_dump --data-only -t`) → `setval` (payment_events, dealer_tiers) | UYGULANMALI · saat KARARIM |
| T4 Doğrulama | Her tabloda satır sayısı + `sum(coin_balance)`, `sum(coins)`, `sum(amount_minor)` + satır özetleri A = B. Biri tutmazsa geri dönüş | UYGULANMALI |
| T5 Açılış | `FINANCE_MODE=remote`; A'daki finans tabloları salt okunur; duman testleri | UYGULANMALI |
| G1 Geri dönüş (doğrulamada) | `local`'e dön; B'ye hiç yazılmadı | UYGULANMALI |
| G2 Geri dönüş (açıldıktan sonra) | `local` + B'de kesimden sonraki satırlar betikle A'ya + outbox'ın tamamlanması | UYGULANMALI |
| G3 B kaybı | Şifreli yedek + WAL → yeni B; aradaki siparişler sağlayıcı kayıtlarından | UYGULANMALI |
| R1 Günlük mutabakat (B'de) | B ödenmiş siparişler = A'daki B kaynaklı Coin yüklemeleri; olay akışında sıra boşluğu yok; zincir özeti = B dışındaki çapa; tavan | UYGULANMALI |
| R2 A'nın mutabakatı | Mevcut `reconcile.service.js` korunur (A içi tutarlılık) | TAMAM |

**Bakiyeler:** Coin, elmas, Fasulye A'da kalır ve taşınmaz. Her adımdan önce ve sonra A mutabakatı çalışır.

## 8. Test ve kabul kriterleri

| # | Test | Kabul | Durum |
|---|---|---|---|
| K1 | Mevcut 562 birim + 61 uçtan uca test | hepsi geçer (her aşamada) | TAMAM (bugün) |
| K2 | Owner olmayan admin / support Coin yükleyemez | 403 | UYGULANMALI |
| K3 | 2FA'sız yönetici girişi | reddedilir | UYGULANMALI |
| K4 | Uygulama rolüyle `DROP TABLE` / defterde `UPDATE` | yetki hatası | UYGULANMALI |
| K5 | A→B (K2) uç listesi | onay / stok artırma / güncelleme / silme ucu yok | UYGULANMALI |
| K6 | Sahte hakediş beyanı | B'de "beklemede"; çekilebilir değil | UYGULANMALI |
| K7 | Fasulye→bayi | stok bekletme + onay öncesi artmaz; red → Fasulye iade | UYGULANMALI |
| K8 | Talep eden kendi talebini onaylar | reddedilir | UYGULANMALI |
| K9 | Aynı Idempotency-Key ile iki Coin yüklemesi | bir kez | UYGULANMALI |
| K10 | Yanlış HMAC / tekrar nonce / sertifikasız | 401 / TLS hatası | UYGULANMALI |
| K11 | Ağ: B genel IP yok, route NAT, 5432 / 22 A'dan kapalı, dış taramada 3100 yok (Aşama 1.1 P1–P17) | tümü | UYGULANMALI |
| K12 | Yedekten geri yükleme | toplamlar eşit | UYGULANMALI |
| K13 | Taşıma provası | doğrulama eşit, geri dönüş < 15 dk | UYGULANMALI |
| K14 | B kapalıyken | hediye / oda çalışır; çekim sıraya girer | UYGULANMALI |

## 9. İşletme sahibinden beklenen kararlar (tek tablo)

**Kesinleşmiş:** Coin üretim yetkisi yalnız işletme sahibinde.

Aşağıdakilerin **hiçbiri kesinleşmedi**: hepsi öneridir.

| # | Karar | Önerilen | Alternatif | Güvenlik etkisi | Maliyet / işletme etkisi |
|---|---|---|---|---|---|
| D1 | Owner hesabı | Tek hesap, zorunlu 2FA | Owner için ikinci yedek hesap (kasada) | Coin üretimi tek kişide | Owner erişemezse Coin üretilemez (yedek hesap bunu çözer) |
| D2 | Yardımcı adminin Coin yüklemesi | **Kapat** (karar gereği) | — | A1 kapanır | Destek ekibi Coin hediyesi veremez; owner'a iletir |
| D3 | Mevcut `admin` hesapları | Owner dışındakiler `admin` olarak kalır ama Coin / Fasulye / stok / ekonomi ayarı yetkisi olmaz | Owner dışındakileri `support`'a indirmek | A2–A4, A8 kapanır | Yönetim işleri owner'a yığılabilir |
| D4 | Yönetici hesaplarında 2FA | Zorunlu (admin, support, finans yöneticisi, bayi) | Yalnız admin ve finans | Hesap ele geçirme riski düşer | Bayiler için ek adım |
| D5 | Çekim bekleme süresi | 7 gün | 3 / 14 gün | Tespit süresi | Yayıncı memnuniyeti |
| D6 | Kullanıcı başına çekim limiti | günde 300 $, ayda 3.000 $ | Seviyeye göre (16+ seviye için yüksek) | Tek hesap kaybı sınırlı | Üst seviye yayıncılar takılabilir |
| D7 | Toplam tavan oranı | %70 | %60 / %80 | Toplam kaybın üst sınırı | Maaş tablosu bugün %67–78 ödüyor: düşük oran meşru ödemeyi takar |
| D8 | İnsan onayı eşiği | 200 $ üstü + her kullanıcının ilk çekimi; 1.000 $ üstü iki yönetici | 0 $ (her çekim insan) | 0 $ ise S2 tamamen kapanır | Onay iş yükü |
| D9 | Otomatik onay günlük tavanı | 500 $ | 0 (otomatik onay yok) | Fark edilmeyen ele geçirmede günlük kayıp tavanı | — |
| D10 | Fasulye → bayi | 48 saat bekletme; bayi başına günde 1.000 $ karşılığı; ilk dönüşüm insan onayı | Kaldırmak (yalnız admine çekim) | B-3 kapanır | Yayıncılar nakde geç ulaşır |
| D11 | Promosyon / ödül Coin'inin maaşa etkisi | Tam sayılır; onay ekranında "doğrulanmış ödemeyle desteklenen oran" gösterilir; düşük oran + yüksek tutar → insan onayı | Promosyon kısmını oranla düşürmek | Bedava Coin'in nakde dönüşmesi sınırlanır | Düşürmek yayıncı gelirini azaltır |
| D12 | Maaşın otomatik Fasulye'ye aktarımı | Otomatik aktarım sürer ama **çekilebilir** sayılmaz (P2) | Aktarımı da onaya bağlamak | — | — |
| D13 | Oracle hesap türü | B-4 kanıtları gelince karar | Always Free'de kalmak (B kurulamaz) | — | 0 – ~14 $/ay + bilinmeyen kalemler |
| D14 | Aylık bütçe uyarısı | 20 $ | — | — | Sürpriz fatura önlenir |
| D15 | Alan adı | `.com` | `.live`, `.app` | Cloudflare için şart | ~10–20 $/yıl (DIŞ KANIT) |
| D16 | `bayi.` Access | Yalnız B girişi + 2FA + WAF | Access (e-posta kodu) + service token | Access ek katman | WebView'de ek giriş adımı |
| D17 | İki finans yöneticisi | Owner + 1 güvenilir kişi | Owner + muhasebeci | Dört göz | Ek kişi |
| D18 | Bakım penceresi | Gece 04:00–04:30 (TR) | — | — | Finans ~15 dk kapalı |
| D19 | Yedek şifre anahtarının saklanması | Owner'da, çevrim dışı + yedek kopya kasada | Parola yöneticisi | Sunucu ele geçse de yedek okunmaz | Anahtar kaybolursa yedek açılmaz |

## 10. Blokerler ve çözüm sırası

| Sıra | Bloker | Kapatan | Sonrasında açılan |
|---|---|---|---|
| 1 | D1–D4 kararları | Owner | Görev 1–3 (kod, tek sunucuda) |
| 2 | D5–D12 kararları | Owner | Görev 6 (P2–P5 kodu) |
| 3 | B-9 altyapı kanıtı | Owner (komut çıktıları) | Görev 9 |
| 4 | B-4 Oracle kanıtı + D13–D14 | Owner | Görev 9–10 |
| 5 | B-6 alan adı + B-10 Cloudflare hesabı | Owner | Görev 8, 10 |
| 6 | B-7, B-8 (D16–D17) | Owner | Görev 7, 10 |
| 7 | B-5 anahtar yenileme | Owner + ben (taşıma günü) | Görev 13 |

---

## 11. Uygulanacak görev listesi (tek liste, sırayla)

Her görev ayrı onayla başlar; hepsinde mevcut testler + yeni kabul testleri geçmeden canlıya çıkılmaz. 1–7 tek
sunucuda yapılır ve iki sunucudan bağımsız olarak güvenliği hemen artırır.

| # | Görev | Ön şart | Kabul | Yapan |
|---|---|---|---|---|
| 1 | **Owner kimliği + Coin yetkisi**: `OWNER_USER_IDS` sunucu ayarı; Coin yükleme / düşme, Fasulye düzeltme, bayi stoğu yükleme ve ekonomi ayarları yalnız owner; yardımcı adminin Coin yüklemesi kapalı | D1–D3 | K2 | ben (kod) + siz (ayar) |
| 2 | **Yöneticilerde zorunlu 2FA** | D4 | K3 | ben |
| 3 | **Çekimde dört göz** (talep eden ≠ onaylayan, eşik üstü iki kişi) tek sunucuda | D8, D17 | K8 | ben |
| 4 | **Şifreli yedek + geri yükleme provası** | D19 | K12 | ben (betik) + siz (anahtar) |
| 5 | **PostgreSQL rol ayrımı** (owner / app / ro; migration ayrı) | 4 | K4, K1 | ben (betik + kod) + siz (5 dk bakım) |
| 6 | **P2 + P3 + P4 + P5** tek sunucuda `FINANCE_MODE=local` ile: hakediş izni, rezervasyon (Fasulye→bayi, çekim), olay akışı, tavan, anomali | D5–D12 | K6, K7, K14 | ben |
| 7 | **Finans servisinin ayrılması** (aynı makinede iki süreç): iç API (3100 / 3443), mTLS + HMAC + Idempotency, outbox, K2 uç listesi | 6 | K5, K9, K10 | ben |
| 8 | Alan adı + Cloudflare (önce yalnız DNS) | D15, B-10 | DNS çözülüyor | siz |
| 9 | Altyapı kanıtları + Oracle kota / maliyet | B-9, B-4 | raporlar kapanır | siz |
| 10 | **Ağ + Sunucu B**: özel subnet, kendi security list, NAT, Service GW, NSG, Bastion; B kurulum betiği; cloudflared (`pay.`, `bayi.`, `fin.`) | 7, 8, 9, D13, D16 | K11 | siz (konsol) + ben (betik, adım listesi) |
| 11 | `fin.` finans yönetim arayüzü + iki finans yöneticisi | 10, D17 | K8 (B'de) | ben + siz |
| 12 | **Taşıma provası** (üretim yedeğiyle) | 10, 11 | K13 | birlikte |
| 13 | **Taşıma** + anahtar yenileme + 24 saat izleme | 12, D18, B-5 | T4 eşitliği, duman testleri | birlikte |
| 14 | Son sıkılaştırma: A'da 443'ü Cloudflare'e kısıtlama, `/panel` için Access, SSH'ı Bastion'a alma, `caddy` sürümünü sabitleme | 13 | K11 tekrar | siz + ben |

---

**Bu çalışmada hiçbir canlı sistem değişikliği yapılmadı.** Kod, veritabanı, bakiye ve sunucu değişmedi; yalnızca bu
belge depoya eklendi.
