# TR LIVE — AŞAMA 1.1: Düzeltilmiş rapor ve mimari tutarlılık

Tarih: 29 Kasım 2026 · Önceki belgeler: `IKI_SUNUCU_NIHAI_MIMARI.md`, `TR_LIVE_ASAMA_1_ON_DENETIM.md`
Bu belge iki belgenin **yerine geçer**. Çelişen yerlerde bu belge geçerlidir.

Etiketler: **DOĞRULANDI** · **DOĞRULANMADI** · **RİSKLİ** · **DÜZELTİLMELİ** · **BLOKER**

> **Erişim:** Bu çalışmada OCI hesabına, Sunucu A'ya ve Cloudflare hesabına erişim yoktu. Bu oturumdan sunucunun
> herkese açık adresine de bağlanılamadı (çalışma ortamının ağ kuralı). Oracle ve canlı sistem değerleri
> **DOĞRULANMADI**. Kanıtlananlar depodan (kod, compose, şema) ve kaynaklı belgelerden. Bu çalışmada hiçbir gizli
> anahtar, şifre ya da ödeme bilgisi istenmedi ve görülmedi.

---

## 1. Önceki belgelerdeki çelişkiler ve düzeltmeleri

| # | Önceki ifade | Sorun | Düzeltme | Etiket |
|---|---|---|---|---|
| Ç1 | Nihai rapor §6/§10: "B → A TCP **3000**" | A'nın 3000'i `127.0.0.1`'e bağlı uygulama dinleyicisi. VCN'ye açılması hem uygulamanın tüm API'sini B'ye açar hem de kısıtı çiğner | B→A bağlantısı **ayrı iç API** ile: A'nın **özel VNIC IP'si:3443**, yalnızca mTLS. 3000 hiçbir yerde VCN'ye açılmaz | DÜZELTİLMELİ (belge) |
| Ç2 | Aşama 1 D5: "nsg-app: B'den TCP 3000" | Ç1 ile aynı | `nsg-app`: B'den **TCP 3443** | DÜZELTİLMELİ (belge) |
| Ç3 | Aşama 1 D4: "A ↔ B iç API (B→A Coin yükleme, A→B okuma)" ve §9'da 3443 | Port ve yön tek tabloda değil | Tek tablo: §2.1 | DÜZELTİLMELİ (belge) |
| Ç4 | Nihai rapor §1/§7: finans trafiği A üzerinden "SNI geçirme" | Aşama 1'de Cloudflare Tunnel önerildi; iki tasarım birlikte duruyordu | **Tek tasarım: Cloudflare Tunnel → B.** Finans trafiği A'dan geçmez. SNI geçirme (caddy-l4) kaldırıldı | DÜZELTİLMELİ (belge) |
| Ç5 | Nihai rapor §1: "A'dan geçen trafiği göremez (SNI geçirme)" ve "Cloudflare proxy" birlikte | Cloudflare TLS'i sonlandırır; güven sınırına girer, bu yazılmamıştı | §3.4: Cloudflare güven sınırında | DÜZELTİLMELİ (belge) |
| Ç6 | Aşama 1 B: "PAYG'de 3.000/18.000 doğrulanırsa B ücretsiz sığar" | Ücretsiz olacağı varsayımına yol açıyor | Maliyet yalnızca aralık olarak; kesin karar Console doğrulamasına bağlı (§5) | DÜZELTİLMELİ (belge) |
| Ç7 | Nihai rapor §1: "B → A Coin yükleme çağrısı … mutabakat farkı ortaya çıkarır" | "A ele geçirilirse sahte Coin oluşamaz" şartı karşılanmıyor ama açıkça yazılmamıştı | §4: **BLOKER** olarak yazıldı | BLOKER |
| Ç8 | Nihai rapor §4.4: "Fasulye → bayiye transfer: A usd_cents − → B stok +" | A'nın beyan ettiği Fasulye, B'de **bayi stoğu** yaratıyor: A ele geçirilirse stok üretilir | §4: nakit çıkışı sayılır, aynı onay ve limitlere bağlanır | BLOKER (çözüm tasarlandı, karar gerekli) |

---

## 2. Tek ve tutarlı ağ mimarisi

```
                         ┌──────────────── Cloudflare (TLS'i sonlandırır; güven sınırında) ────────────────┐
                         │  app.<alan>  (proxy) ──► A:443                                               │
                         │  pay.<alan>        ──► Tunnel ──► B: 127.0.0.1:8101  (herkese açık, Access YOK)│
                         │  bayi.<alan>       ──► Tunnel ──► B: 127.0.0.1:8102  (B girişi + MFA [+Access])│
                         │  fin.<alan>        ──► Tunnel ──► B: 127.0.0.1:8103  (Access + B girişi + MFA) │
                         └──────────────────────────────────────────────────────────────────────────────┘
  İnternet ──(UDP/TCP doğrudan, Cloudflare DIŞINDA)──► A: 7881/tcp, 7882/udp, 3478/udp, 5349/tcp (LiveKit)

  VCN (mevcut)
  ├── Public subnet (mevcut) ── Sunucu A ── genel IP
  │      127.0.0.1:3000  uygulama (DEĞİŞMEZ, dışarı açılmaz)
  │      <A_özel_IP>:3443 iç API (YENİ, yalnız mTLS, yalnız B'den)
  │
  └── Private subnet (YENİ) ── Sunucu B ── genel IP YOK, route: 0.0.0.0/0 → NAT GW; Oracle → Service GW
         <B_özel_IP>:3100 finans iç API (yalnız mTLS, yalnız A'dan)
         127.0.0.1:8101/8102/8103 yalnız cloudflared için
         127.0.0.1:5432 PostgreSQL (finans)
         cloudflared ──(dışarıya açılan bağlantı, NAT üzerinden)──► Cloudflare
```

### 2.1 Bağlantı tablosu (tek kaynak)

Bu portlar rapor, NSG, güvenlik duvarı, Compose ve uygulama tasarımında **aynen** kullanılacak.

| # | Kaynak | Hedef | Port | Amaç | Kimlik doğrulama | Etiket |
|---|---|---|---|---|---|---|
| K1 | B (finans servisi) | A `<A_özel_IP>` | **3443/tcp** | A'da izin verilen işlemler: kullanıcı varlığı/durumu sorgusu, **B kaynaklı** Coin yükleme (ödenmiş sipariş, bayi satışı), Fasulye işlemi sonucu bildirimi | mTLS (B istemci sertifikası) + HMAC + Idempotency-Key | DÜZELTİLMELİ (yeni dinleyici, Aşama 4) |
| K2 | A (uygulama) | B `<B_özel_IP>` | **3100/tcp** | B'de izin verilen işlemler: **salt okuma** (bayi bilgisi, sipariş durumu) ve **talep oluşturma** (çekim talebi, Fasulye→bayi talebi). B'de para yaratan ya da onaylayan hiçbir uç **yok** | mTLS (A istemci sertifikası) + HMAC + Idempotency-Key | DÜZELTİLMELİ (Aşama 4) |
| K3 | cloudflared (B) | B `127.0.0.1:8101` | yerel | `pay.`: sağlayıcı bildirimleri, web yükleme API'si | yerel; servis yalnız 127.0.0.1 | Tasarım |
| K4 | cloudflared (B) | B `127.0.0.1:8102` | yerel | `bayi.`: bayi paneli + bayi API | yerel + B'nin kendi bayi girişi | Tasarım |
| K5 | cloudflared (B) | B `127.0.0.1:8103` | yerel | `fin.`: finans yönetim paneli (onaylar) | yerel + Access + B girişi + MFA | Tasarım |
| K6 | B | İnternet (NAT GW) | 443/tcp çıkış | Cloudflare Tunnel, PayTR API, TronGrid, Google Play API, paket güncellemeleri | — | Tasarım |
| K7 | B | Oracle Object Storage (Service GW) | 443 | Şifreli yedekler, defter özeti çapası | IAM politikası | Tasarım |
| K8 | OCI Bastion | A ve B | 22/tcp | Yönetim | süreli Bastion oturumu + SSH anahtarı | Tasarım (A'da 22 kapatma en son) |
| K9 | İnternet / Cloudflare | A | 443, 80 | Uygulama, web, yönetim, LiveKit sinyali | mevcut | DOĞRULANDI (depo) |
| K10 | İnternet | A | 7881/tcp, 7882/udp, 3478/udp, 5349/tcp | LiveKit medya / TURN, **Cloudflare dışında** | LiveKit belirteci | DOĞRULANDI (depo) |
| — | Her yön | A:3000, A:5432, B:5432, B:8101–8103 | — | **VCN'ye açılmaz** | — | Kural |

### 2.2 NSG ve güvenlik duvarı (aynı portlarla)

| NSG | Yön | Kaynak / hedef | Port | Not |
|---|---|---|---|---|
| `nsg-app` (A) | giriş | mevcut genel kurallar | 80, 443, 7881, 7882/udp, 3478/udp, 5349 | değişmez |
| `nsg-app` (A) | giriş | `nsg-fin` | **3443/tcp** | yeni |
| `nsg-fin` (B) | giriş | `nsg-app` | **3100/tcp** | yeni |
| `nsg-fin` (B) | giriş | Bastion özel uç noktası | 22/tcp | yeni |
| `nsg-fin` (B) | çıkış | 0.0.0.0/0 | 443/tcp | NAT üzerinden |
| `nsg-fin` (B) | çıkış | `nsg-app` | 3443/tcp | yeni |
| B private subnet security list | — | **boş** (tüm kurallar NSG'de) | — | Varsayılan security list B'ye **bağlanmaz** (Aşama 1 E5) |

Sunucu içi güvenlik duvarı (A `firewall.sh`, B yeni): yalnız yukarıdaki portlar. A'da 3443 yalnızca B'nin özel IP'sinden.

---

## 3. Cloudflare Tunnel akışı (kesin)

### 3.1 Alan adları ve koruma

| Alan adı | Kim kullanır | Cloudflare Access | Uygulama kimlik doğrulaması | Etiket |
|---|---|---|---|---|
| `pay.<alan>` | PayTR bildirimi, web yükleme sayfası, uygulama içi ödeme API'si | **Yok** (sağlayıcı oturum açamaz). Yalnız WAF hız sınırı ve gerekirse PayTR IP listesi | Sağlayıcı **imzası zorunlu** (PayTR hash). Web yükleme: sipariş, ödeme doğrulanmadan Coin yazmaz | Tasarım |
| `bayi.<alan>` | bayiler (uygulama içi WebView + tarayıcı), bayi API entegrasyonları | **Karar gerekli** (bkz. bloker B-7): insan girişi için Access (e-posta kodu, bayi listesi) ya da yalnız B girişi; makine API'si için Access **service token** ya da yalnız API anahtarı + IP listesi | B'nin **kendi** bayi girişi + TOTP. A'nın oturumu geçmez | DÜZELTİLMELİ |
| `fin.<alan>` | finans yöneticileri | **Zorunlu**: belirli e-postalar + MFA, cihaz/IP koşulu önerilir | B'nin kendi yönetici hesabı + TOTP (Access'ten **bağımsız** ikinci katman) | Tasarım |

### 3.2 Kurallar
1. Ödeme sağlayıcısı yolları (`pay.<alan>/callback/*`) **hiçbir Access uygulamasının kapsamında olmaz**. Ayrı alan
   adında durdukları için Access giriş ekranına yönlenmezler.
2. `cloudflared` yapılandırmasında yalnızca üç giriş (ingress) olur: `pay. → 127.0.0.1:8101`,
   `bayi. → 127.0.0.1:8102`, `fin. → 127.0.0.1:8103`. Sonda `http_status:404` (geri kalan her şey reddedilir).
   B'nin 3100, 5432 ve 22 portları tünelde **yok**.
3. `cloudflared` ayrı, yetkisiz bir sistem kullanıcısıyla çalışır.
4. **Tunnel token'ı yalnız B'de**: root 600 dosya ya da OCI Vault. A'da, A'nın erişebildiği bir depoda (git, A'nın
   yedekleri, A'nın ortam dosyaları) **bulunmaz**. Depoya yalnızca örnek yapılandırma girer (token'sız).
5. 8101–8103'teki servisler gelen isteğin Cloudflare'den geldiğini kontrol eder: Access JWT (`Cf-Access-Jwt-Assertion`)
   doğrulaması `fin.` ve Access'li `bayi.` için zorunlu.

### 3.3 LiveKit
Ses/görüntü (WebRTC UDP, TURN) **bu mimarinin dışında** kalır. Doğrudan A'nın genel IP'sine gelir. Cloudflare proxy
ve Tunnel LiveKit medyasını taşımaz. Etiket: DOĞRULANDI (WebRTC gereği) · kabul edilen risk: A'nın IP'si görünür.

### 3.4 Güven sınırı notu
Cloudflare **TLS'i sonlandırır**: `pay.`, `bayi.` ve `fin.` trafiği Cloudflare'in altyapısında açık metin olarak
işlenir. Bu yüzden **Cloudflare, finans güven sınırının içindedir**. Sonuçlar:
- Cloudflare hesabı ayrıcalıklı bir hesaptır: donanım anahtarı / MFA, en az iki yönetici, API token'ları dar yetkili.
- Cloudflare hesabı ele geçirilirse trafik yönlendirilebilir. Bu yüzden **sağlayıcı imzası** (PayTR hash, Google Play
  doğrulaması, zincir sorgusu) Cloudflare'e güvenmeden B'de doğrulanır. Ödeme başarısını Cloudflare'den gelen hiçbir
  şey kendi başına yaratamaz.
- Etiket: RİSKLİ (kabul edilen, belgelenmiş).

---

## 4. Finans güven sınırı: Sunucu A tamamen ele geçirildi

**Varsayım:** Saldırgan A'da root. A'nın veritabanı (`users.coins`, `diamonds`, `usd_cents`, maaş tabloları), A'nın
kodu, A'nın mTLS istemci sertifikası ve A→B HMAC anahtarı onun elinde.

**Temel ilke:** A'nın beyan ettiği **hiçbir bakiye ya da talep, B için ödeme yetkisi değildir.** B'de para yaratan ya
da dışarı çıkaran her olay ya (a) dış sağlayıcının B'de doğrulanan kanıtına ya da (b) B'nin kendi yönetim
arayüzünde, A'dan bağımsız insan onayına dayanır.

| # | Şart | Saldırganın deneyeceği | Engel | Sonuç |
|---|---|---|---|---|
| G1 | Sahte Coin yüklemesi oluşturamamalı | A veritabanında `users.coins` değiştirmek; A'nın kendi "ödül / admin düzeltme" yolları | **Coin A'da tutuluyor ve A meşru olarak da Coin üretiyor** (koddan doğrulandı: `admin_adjustment`, `daily_bonus`, `lucky_gift_win`, `event_reward`, `family_reward`, `diamond_exchange`, `usd_coin_exchange`). A'nın root'u bunu her zaman yapabilir. **İki sunucu bunu engellemez** | **BLOKER (B-1)**: şart bu mimaride karşılanamaz. Ulaşılabilir hedef: "A'da üretilen Coin gerçek paraya dönüşemez" (G4–G5) + tespit |
| G2 | B'de bayi stoğu yaratamamalı / artıramamalı | K2'den "stok ekle" çağrısı; sahte ödeme bildirimi; Fasulye→bayi transferi | K2'de stok artıran uç **yok**. Stok yalnız: (i) B'nin doğruladığı ödeme, (ii) B'de 4 göz onaylı elle düzeltme, (iii) Fasulye→bayi transferi: **G4 gibi nakit çıkışı sayılır**, B'de bekletme + limit + eşik üstü 4 göz onayıyla | Sağlanır (iii için karar: B-3) |
| G3 | Gerçek ödeme olmadan "ödeme başarılı" oluşturamamalı | Sahte PayTR bildirimi, sahte Play satın alması, sahte USDT | PayTR hash anahtarı (salt) **yalnız B'de**. Play doğrulaması B'den Google API'ye. USDT: B kendi TronGrid sorgusuyla zincirde görür. A'nın bildirim yolu **yok** (bildirimler Tunnel'den doğrudan B'ye) | Sağlanır (anahtarlar B'ye taşınıp **yenilendikten** sonra: B-5) |
| G4 | B'de çekilebilir bakiye veya hakediş üretememeli | A'da `usd_cents` / maaş ekstresi / elmas değiştirip çekim talebi açmak | Bkz. 4.1. A'nın beyanı tek başına yetki değil. B'de: kullanıcı başına hakediş defteri yalnız **dönem kapanışında, B'ye akan olay kaydından** hesaplanır; bekletme süresi; küresel üst sınır (nakit çıkışı ≤ doğrulanmış nakit girişinin oranı); eşik üstü 4 göz | **Kısmen. BLOKER (B-2)**: tam bağımsız doğrulama mümkün değil (4.1). Kalan risk sınırlandırılır ve kabul edilmesi gerekir |
| G5 | Kendi çekim talebini onaylayamamalı | K2'den "onayla"; A'nın yönetim paneli | Onay ucu **yalnız `fin.`'de** (Access + B girişi + MFA). K2'de onay ucu yok. Talep eden ≠ onaylayan (B'de kimlik eşlemesi) | Sağlanır |
| G6 | B'nin finans defterini değiştirememeli | B veritabanına bağlanmak | A'dan B:5432'ye ağ yolu yok. Uygulama rolünde UPDATE/DELETE yok. Satırlar zincirli özet. **Günlük özet B dışına** (Object Storage, saklama kilidi) | Sağlanır |
| G7 | Ödeme anahtarlarına ve USDT imzalama anahtarına erişememeli | A'nın dosyalarını okumak | PayTR, TronGrid, Google Play servis hesabı **yalnız B'de**; **A'dakiler taşınınca yenilenir** (eskiler zaten A'da duruyordu). **USDT özel anahtarı hiçbir sunucuda yok** (koddan doğrulandı: yalnız tahsilat adresi + okuma anahtarı). USDT çıkışları sunucu dışından (soğuk cüzdan) | Sağlanır (B-5'ten sonra). USDT: DOĞRULANDI (kod) |

### 4.1 `users.usd_cents` ve A'daki maaş / elmas verisi B tarafından nasıl doğrulanır

**Gerçek durum:** Hakediş (maaş, ajans primi), A'daki hediyelerden (elmas) hesaplanır. Hediyeler A'daki Coin'le
yapılır, Coin'in bir kısmı da A'da meşru olarak üretilir (G1). Bu yüzden **B, bir kullanıcının hakedişinin doğru
olduğunu A'ya hiç güvenmeden ispatlayamaz.** Bunu iddia eden bir tasarım yanlış olur.

**Önerilen savunma (katmanlı, hepsi B'de):**

| Katman | Ne yapar | A ele geçirilirse etkisi |
|---|---|---|
| L1 Olay akışı | A, hediye / Coin üretimi / elmas olaylarını **gerçekleştiği anda** B'ye imzalı ve sıralı akıtır (outbox). B, zincirli ve değiştirilemez saklar | Saldırgan **geçmişi** değiştiremez (B'de). Ancak ele geçirmeden **sonrası** için sahte olay üretebilir |
| L2 Coin kaynağı (provenance) | B her olayda Coin'in kaynağını bilir: "ödenmiş" (B'nin onayladığı yükleme) / "promosyon" (A'da üretilmiş) | Hakediş hesabı ödenmiş Coin'e oranlanabilir (iş kararı: B-2) |
| L3 Hakediş defteri | Çekilebilir tutar yalnız B'de, dönem kapanışında L1'den **B'nin kendisi** hesaplar. A'nın `usd_cents` değeri yalnız "gösterim" | A'daki sayı değişse de B'deki çekilebilir tutar değişmez |
| L4 Küresel tavan | Son 30 gün nakit çıkışı ≤ son 30 gün doğrulanmış nakit girişi × oran (ör. %70) | Saldırganın çıkarabileceği tutarın üst sınırı belli |
| L5 Bekletme | Hakediş, dönem kapanışından **7 gün** sonra çekilebilir olur | Tespit için zaman |
| L6 Anomali + dondurma | Kullanıcı / ajans başına ani artış, yeni hesap, döngü (kendine hediye) → otomatik dondurma | — |
| L7 İnsan onayı | Eşik üstü (ör. 500 $) ve ilk çekim → `fin.`'de 4 göz, B'nin L1 kanıt görünümüyle | — |

**Kalan risk:** Ele geçirmeden sonra üretilen sahte olaylar L4 tavanı ve L5–L7 içinde fark edilmezse ödenebilir.
Bu risk **sıfırlanamaz**, yalnız sınırlanır. İş tarafından kabul edilmesi gerekir: **BLOKER (B-2)**.

### 4.2 Ters yön: B ele geçirilirse
B, K1 üzerinden A'da Coin yükleyebilir. A tarafında: çağrı başına ve günlük üst sınır, her çağrıda B sipariş
numarası, günlük mutabakat (B ödenmiş siparişler = A'daki B kaynaklı yüklemeler). Etiket: RİSKLİ (sınırlı).

---

## 5. Oracle maliyet ve kota belirsizliği (korunuyor)

**Erişim:** OCI hesabına erişim yok. Aşağıdakilerin hiçbiri bu hesap için doğrulanmadı.

| Konu | Bilinen | Etiket |
|---|---|---|
| Always Free A1 hakkı | Oracle'ın kendi kaynaklarında **iki farklı değer** var: 1.500 OCPU-saat / 9.000 GB-saat (≈ 2 OCPU / 12 GB) ve 3.000 / 18.000 (≈ 4 / 24). **Hangisinin bu tenancy için geçerli olduğu bilinmiyor** | DOĞRULANMADI |
| Ücretli (PAYG) hesapta hak | Üçüncü taraf kaynaklar farklı şeyler söylüyor. **B'nin ücretsiz olacağı varsayılmaz** | DOĞRULANMADI |
| Bu tenancy'nin gerçek limiti | Önceki ekran görüntüsü: 2 OCPU / 12 GB, tamamı A'da | DOĞRULANMADI (Console / CLI çıktısı yok) |
| Kurulum kararı | Console'daki limit + Always Free uygunluğu + Oracle'dan yazılı teyit olmadan **sunucu kurulmaz** | BLOKER (B-4) |

**Sunucu B için kalem kalem maliyet** (1 OCPU / 6 GB, 730 saat/ay). Fiyatlar **liste fiyatı iddiasıdır**, Oracle canlı
fiyat listesi ve Cost Estimator ile doğrulanmalıdır. Hiçbiri kesin değildir.

| Kalem | Ücretsiz hakka girerse | Girmezse (liste fiyatı iddiası) | Etiket |
|---|---|---|---|
| A1 OCPU | 0 | 1 × 730 × 0,01 $ ≈ 7,30 $ | DOĞRULANMADI |
| A1 bellek | 0 | 6 × 730 × 0,0015 $ ≈ 6,57 $ | DOĞRULANMADI |
| Boot volume (50 GB) | 0 (200 GB ücretsiz havuzda yer varsa; A'nın diski bilinmiyor) | fiyat bulunamadı (bir kaynakta ~0,024 $/GB-ay; türü belirsiz) | DOĞRULANMADI |
| Blok volume (finans DB, ör. 50 GB) | aynı havuz | aynı | DOĞRULANMADI |
| NAT Gateway | bilinmiyor (ücretsiz katmanda kullanılabilirliği tartışmalı) | fiyat bulunamadı | DOĞRULANMADI |
| Service Gateway | — | bulunamadı | DOĞRULANMADI |
| Dış trafik | ilk 10 TB/ay ücretsiz (eski belge) | B'nin trafiği çok düşük | DOĞRULANMADI |
| Bastion | 0 (Oracle SSS: ücretsiz) | 0 | DOĞRULANDI (Oracle SSS) |
| Cloudflare Tunnel / Access | ücretsiz planlar (Access: belli kullanıcı sayısına kadar) | — | DOĞRULANMADI (plan sınırları güncel sayfadan) |
| Object Storage (yedek) | ücretsiz hak (eski belge: 20 GB) | — | DOĞRULANMADI |

**Toplam:** 0 $ ile ~14 $ + (disk, NAT, trafik: bilinmiyor) / ay. **Kesin bir rakam verilmiyor.**

---

## 6. Bulgu özeti

| Bulgu | Etiket |
|---|---|
| A'nın veritabanı portu dışarı açık değil (compose) | DOĞRULANDI (depo) |
| A:3000 yalnız 127.0.0.1 | DOĞRULANDI (depo) |
| USDT özel anahtarı sunucuda yok | DOĞRULANDI (kod) |
| Google Play servis hesabı özel anahtarı A'da | DÜZELTİLMELİ (B'ye + yenileme) |
| PayTR anahtarları A'da | DÜZELTİLMELİ (B'ye + yenileme) |
| A meşru olarak Coin üretiyor (7 yol) | DOĞRULANDI (kod) → G1 BLOKER |
| Hakediş A'nın verisinden hesaplanıyor | DOĞRULANDI (kod) → G4 BLOKER |
| Fasulye→bayi transferi A beyanıyla stok yaratıyor | DOĞRULANDI (kod) → B-3 |
| Cloudflare güven sınırında | RİSKLİ (kabul edilmeli) |
| LiveKit IP'si görünür | DOĞRULANDI · kabul edilen risk |
| Uygulama DB'ye süper kullanıcıyla bağlanıyor | DÜZELTİLMELİ |
| Yedekler şifresiz | DÜZELTİLMELİ |
| SSH 22 durumu | DOĞRULANMADI · RİSKLİ |
| Oracle kota / maliyet | DOĞRULANMADI → B-4 |
| Alan adı yok | BLOKER (B-6) |

---

**Bu aşamada hiçbir canlı sistem değişikliği yapılmadı.** Oracle, Cloudflare, sunucu, güvenlik duvarı, Compose,
PostgreSQL, uygulama kodu, bakiyeler ve ödeme anahtarlarına dokunulmadı. Yalnızca bu belge ve bloker listesi depoya
eklendi.
