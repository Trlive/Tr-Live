# TR LIVE — AŞAMA 1.1: Bloker listesi

Kuruluma (Aşama 2 ve sonrası) geçilmesini engelleyen konular, **önem sırasıyla**. Ayrıntılar:
`TR_LIVE_ASAMA_1_1_DUZELTILMIS_RAPOR.md`.

Bir bloker ancak **kabul kriterinin tamamı** sağlandığında kapanır.

| Sıra | Kod | Konu | Neden engel | Kabul kriteri | Sahibi | Etiket |
|---|---|---|---|---|---|---|
| 1 | **B-1** | "A ele geçirilirse sahte Coin oluşturulamamalı" şartı bu mimaride karşılanamaz | Coin A'da tutuluyor ve A meşru olarak 7 yoldan Coin üretiyor. Root sahibi bunu her zaman yapabilir | (a) Şartın yazılı olarak şöyle değiştirildiğine dair karar: **"A'da üretilen Coin gerçek paraya dönüşemez; A'daki Coin manipülasyonu en geç 24 saatte tespit edilir"**, **ya da** (b) Coin bakiyesinin B'ye taşınması kararı (hediye hızını ve mimariyi baştan değiştirir; ayrı çalışma ister) | İş sahibi | BLOKER |
| 2 | **B-2** | Hakediş (maaş, prim, Fasulye) B tarafından tam bağımsız doğrulanamaz | Hakediş, A'daki hediye / elmas verisinden çıkıyor | Yazılı kararlar: (1) katmanlı savunma L1–L7 benimsendi; (2) **küresel tavan oranı** (ör. son 30 gün nakit çıkışı ≤ doğrulanmış nakit girişi × %70); (3) **bekletme süresi** (öneri 7 gün); (4) **4 göz eşiği** (öneri 500 $) ve ilk çekimde zorunlu onay; (5) hakedişin promosyon Coin'den gelen kısmının nasıl ele alınacağı; (6) **kalan riskin kabul edildiği** | İş sahibi | BLOKER |
| 3 | **B-3** | Fasulye → bayi transferi, A'nın beyanıyla B'de bayi stoğu yaratıyor | A ele geçirilirse stok (dolayısıyla satılabilir Coin) üretilir | Bu transferin **nakit çıkışı** sayılması ve B-2 kontrollerine (bekletme, tavan, eşik) bağlanması kararı; ya da transferin kaldırılması | İş sahibi | BLOKER |
| 4 | **B-4** | Oracle kota ve maliyet belirsiz | Oracle'ın kendi kaynaklarında iki farklı ücretsiz hak (1.500 / 9.000 ve 3.000 / 18.000). Tenancy değerleri okunmadı | (1) Console → Limits, Quotas and Usage: A1 core ve A1 memory **limit / kullanılan / kullanılabilir** ekran görüntüsü; (2) Console'da Always Free uygunluk durumu; (3) PAYG'de A1 hakkı için **Oracle'dan yazılı yanıt**; (4) NAT Gateway, boot ve blok volume fiyatları Cost Estimator çıktısıyla; (5) aylık bütçe ve uyarı kararı | İş sahibi (Oracle hesabı) | BLOKER |
| 5 | **B-5** | Ödeme anahtarları A'da duruyor | A ele geçirildiyse anahtarlar zaten sızmış sayılır. B'ye taşımak yetmez | Taşıma planında: PayTR merchant key/salt **yenileme**, Google Play servis hesabı anahtarı **yenileme**, TronGrid anahtarı yenileme adımları ve sorumlu kişi; eski anahtarların iptal edildiğinin doğrulanması | İş sahibi + uygulama | BLOKER (taşıma öncesi) |
| 6 | **B-6** | Alan adı yok | Cloudflare Tunnel / Access / proxy `sslip.io` ile çalışmaz | Alan adı satın alındı, Cloudflare'e eklendi (yalnız DNS, proxy kapalı), kayıt sahibi hesap MFA'lı | İş sahibi | BLOKER |
| 7 | **B-7** | `bayi.` alan adında Cloudflare Access politikası | Uygulama içi WebView'de Access girişinin bayi deneyimine etkisi bilinmiyor. Makine API'si Access'ten geçemez | Karar: (a) insan girişi için Access (e-posta kodu, bayi listesi) + makine API'si için service token, **ya da** (b) Access yok, yalnız B girişi + TOTP + WAF hız sınırı. Seçilen yolun WebView'de denenmiş olması | İş sahibi + uygulama | BLOKER |
| 8 | **B-8** | `fin.` için en az iki ayrı finans yöneticisi | 4 göz kuralı tek kişiyle çalışmaz | İki kişinin adı, ayrı e-posta, ayrı MFA cihazı; talep eden ≠ onaylayan kuralının bu iki kişiyle uygulanabildiği | İş sahibi | BLOKER |
| 9 | **B-9** | Canlı altyapının doğrulanmamış durumu | VCN / subnet / route / security list / NSG / SSH 22 / disk / CPU-RAM okunmadı | Aşama 1 Ek 1 komutlarının çıktıları (anahtar ya da şifre içermeyen) paylaşıldı. Aşama 1 raporundaki DOĞRULANMADI satırları kapatıldı | İş sahibi | BLOKER |
| 10 | **B-10** | Cloudflare hesabının güven sınırında olması | Cloudflare TLS'i sonlandırıyor | Cloudflare hesabında MFA (tercihen donanım anahtarı), en az iki yönetici, dar yetkili API token'ları; riskin kabul edildiğine dair yazılı not | İş sahibi | BLOKER |

## Bloker olmayan, sıradaki işler (bilgi için)

| Konu | Etiket | Aşama |
|---|---|---|
| Şifreli yedek + geri yükleme provası | DÜZELTİLMELİ | 2 |
| PostgreSQL rol ayrımı (süper kullanıcı) | DÜZELTİLMELİ | 3 |
| A'da `<A_özel_IP>:3443` iç API, B'de `<B_özel_IP>:3100`, mTLS + HMAC + outbox + limitler | DÜZELTİLMELİ | 4 |
| `caddy:2` sürümünün sabitlenmesi | RİSKLİ | ayrı onayla |
| Sunucu paneli `/panel` için ek koruma (Access) | RİSKLİ | alan adından sonra |
| SSH 22'nin Bastion'a alınması | RİSKLİ · DOĞRULANMADI | en son |

---

**Bu aşamada hiçbir canlı sistem değişikliği yapılmadı.**
