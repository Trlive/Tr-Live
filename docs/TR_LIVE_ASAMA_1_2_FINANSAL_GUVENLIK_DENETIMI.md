# TR LIVE — AŞAMA 1.2: Finansal güvenlik denetimi

Tarih: 29 Kasım 2026 · Esas: `TR_LIVE_ASAMA_1_1_DUZELTILMIS_RAPOR.md`, `TR_LIVE_ASAMA_1_1_BLOKER_LISTESI.md`
Kapsam: yalnızca inceleme. Kod, veritabanı, sunucu, bakiye değişmedi.

Kategoriler: **ÇÖZÜLDÜ** · **ÇÖZÜLMEDİ** · **BLOKER** · **İŞLETME SAHİBİ KARARI GEREKİYOR** · **KANIT GEREKİYOR**

Her tespitte **[Kod]** depodan doğrulanmış bulgudur, **[Tasarım]** önerilen mimarinin özelliğidir (henüz kodda
yok), **[Varsayım]** doğrulanmamış kabuldür.

---

## 0. Kapsam değişikliği (işletme kararı)

- Coin üretimi ve özel Coin yönetimi **işletme sahibinin yetkisidir.** Aşama 1.1'deki **B-1 bloker değildir**,
  kapsamdan çıkarıldı.
- Bu raporda Coin yalnızca maaş, çekim ve bayi stoğuna etkisi açısından ele alınır.
- Talimat gereği, bu yetkinin **işletme sahibi dışındaki hesaplarca** kullanılabildiği yerler ayrı bulgu olarak
  bildirilir (§1).

---

## 1. Coin ve para benzeri yetkilerin kimde olduğu (mevcut kod)

| # | Tespit | Dayanak | Kategori |
|---|---|---|---|
| Y1 | **Yardımcı admin (`support`) rolü sıfırdan Coin yükleyebilir.** Herhangi bir normal kullanıcıya, tek seferde en çok 100.000, saatte en çok 30 kez, 24 saatte toplam `SUPPORT_COIN_DAILY_LIMIT` (varsayılan **1.000.000**). Düşemez, yönetici hesaplarına yükleyemez. **[Kod]** | `admin/admin_coins.routes.js:17-40`; izin listesi `admin/admin.routes.js` (`'load_coins'`); varsayılan `config.js:81`; hedef denetimi `admin/admin.shared.js:87-92` | İŞLETME SAHİBİ KARARI GEREKİYOR |
| Y1-a | Bu Coin hediye → elmas → maaş → Fasulye → nakit / bayi stoğu zincirine girebilir (bkz. §2). Yani yardımcı admin, işbirlikçi bir yayıncıyla, sınırlı da olsa **nakde dönüşebilen** değer üretebilir. **[Kod]** zincirin her halkası aşağıda gösterildi | §2 | İŞLETME SAHİBİ KARARI GEREKİYOR |
| Y2 | **`admin` rolündeki her hesap** sınırsız Coin ekleyip düşebilir. **[Kod]** | `admin/admin_coins.routes.js:10-17` | KANIT GEREKİYOR: kaç hesap `admin` rolünde? Yalnız işletme sahibi mi? |
| Y3 | `admin` rolü Fasulye (`users.usd_cents`) bakiyesini **elle artırıp azaltabilir**. Fasulye nakit yükümlülüğüdür. **[Kod]** | `wallet/usd.routes.js:51, 67` → `wallet/usd_wallet.service.js:344-354` (`adminAdjust`) | KANIT GEREKİYOR (Y2 ile aynı) |
| Y4 | `admin` rolü bayi stoğunu doğrudan yükleyebilir. **[Kod]** | `admin/admin_dealers.routes.js:67` (`requireSuperAdmin`) | KANIT GEREKİYOR (Y2 ile aynı) |
| Y5 | Çekim talebini **ödendi** yapan ve Fasulye'yi elle değiştiren aynı rol. **Dört göz yok**: aynı kişi bakiye ekleyip kendi ya da yakınının talebini ödendi yapabilir. **[Kod]** | `wallet/usd.routes.js:51-58` (tek `requireSuperAdmin`) | ÇÖZÜLMEDİ (mevcut sistem). Hedef mimaride §4 |
| Y6 | Bayiler ve ajanslar Coin **üretemez**: bayi yalnız kendi stoğundan satar, ajans yalnız rapor görür. **[Kod]** | `dealers/dealers.service.js` (`dealerSell` stoktan düşer); ajans yolları `agencies/*` | ÇÖZÜLDÜ |

---

## 2. Maaş → Fasulye → çekim / bayi stoğu zinciri (mevcut kod)

| Halka | Ne olur | Dayanak | Not |
|---|---|---|---|
| H1 | Hediye: gönderenin Coin'i düşer, alıcıya elmas yazılır | `gifts/gifts.routes.js` | A'da, tek işlem |
| H2 | Dönem kapanışı: elmas + saat → maaş / ajans ekstresi | `wallet/payouts.service.js` (`creditPeriod` çağrısı `:390`) | A'da |
| H3 | Ekstre otomatik olarak Fasulye'ye yatar (`usd_cents +`) | `wallet/salary_transfer.service.js:63-114` → `usd_wallet.service.js:139` (`creditPeriod`) → `:56` | A'da, **insan onayı yok** (otomatik aktarım açıksa) |
| H4a | Fasulye → admin'e çekim talebi | `usd_wallet.service.js:200` (`requestWithdrawal`) | Talep; ödeme admin işaretler (Y5) |
| H4b | **Fasulye → bayi stoğu**: Fasulye düşer, bayi stoğu `coinsPerUsd` kuruyla **aynı işlemde, anında** artar | `usd_wallet.service.js:252-287` (`transferToDealer`), stok artışı `:270` | **Onay yok, bekletme yok.** Bayi bu stoğu kullanıcılara satıp nakit alır |
| H4c | Fasulye → Coin (kendine ya da başkasına) | `usd_wallet.service.js:288` (`exchangeToCoins`) | Coin döngüsü |

**Sonuç [Kod]:** Bugün A'daki bir elmas kaydı, insan onayı olmadan **bayi stoğuna** (H3 → H4b) ve onaylı çekime
(H3 → H4a) dönüşebiliyor. İki sunucuya geçişte bu zincirin **B tarafında kırılması** gerekiyor.

---

## 3. Senaryo: A tamamen ele geçirildi

**Varsayım [Varsayım, denetim gereği]:** Saldırgan A'da root. Kod, veritabanı, A'nın mTLS istemci sertifikası,
A→B HMAC anahtarı onun elinde. A'nın imzaladığı her şey saldırganca da imzalanabilir.

| # | Soru | Bugün (tek sunucu) | Hedef mimaride | Kategori |
|---|---|---|---|---|
| S1 | Sahte hediye / elmas olayı oluşturulabilir mi? | **Evet.** A'nın veritabanına doğrudan yazılır **[Kod]** | **Evet.** Hediye ve elmas A'da. Saldırgan A'nın olay imzalayıcısını da kullanır; B'ye giden imzalı olay **kanıt sayılamaz** | ÇÖZÜLMEDİ (mimari gereği). Etkisi S2–S4'te kesilir |
| S2 | Kazanılmamış maaş / hakediş B'ye aktarılabilir mi? | Evet: H2 → H3 otomatik **[Kod]** | **Aktarılabilir ama ödenemez:** A yalnız "hakediş beyanı" gönderir. B'de **çekilebilir bakiye**, beyandan değil yalnız **B onayıyla** doğar (§4, seçenek P2) | ÇÖZÜLDÜ **[Tasarım]**, koşul: otomatik onay eşiği = İŞLETME SAHİBİ KARARI |
| S3 | Sahte Fasulye ile bayi stoğu oluşturulabilir mi? | **Evet, anında** (H4b) **[Kod]** | Fasulye→bayi bir **nakit çıkışı** sayılır: B'de **rezervasyon** açılır, stok ancak B onayı + bekletme sonrası yazılır (§4.3) | ÇÖZÜLDÜ **[Tasarım]**, sınırlar İŞLETME SAHİBİ KARARI |
| S4 | Sahte çekim talebi / ödeme emri oluşturulabilir mi? | Talep: evet. "Ödendi": A'daki admin rolüyle evet (Y5) **[Kod]** | **Talep: evet** (A'nın hakkı). **Ödeme emri: hayır.** Onay ucu yalnız `fin.` (Access + B girişi + MFA). A→B bağlantısında (K2) onay ucu yok. Talep eden ≠ onaylayan | ÇÖZÜLDÜ **[Tasarım]** |
| S5 | A'daki kayıt değişiklikleri B tarafından bağımsız tespit edilebilir mi? | Hayır. Mutabakat A'da çalışıyor (`wallet/reconcile.service.js`) **[Kod]**: A ele geçirilirse güvenilmez | **Kısmen.** (a) Olaylar gerçekleştiği anda B'ye akar ve B'de zincirlenir: **geçmişin sonradan değiştirilmesi** tespit edilir (sıra boşluğu, özet uyuşmazlığı). (b) Ele geçirmeden **sonra** üretilen tutarlı sahte olaylar teknik olarak ayırt **edilemez**; yalnızca istatistiksel anomali ve ekonomik tavanla yakalanır | ÇÖZÜLMEDİ (b için). KANIT GEREKİYOR (anomali eşikleri gerçek veriyle) |
| S6 | B'nin finans kayıtları A üzerinden değiştirilebilir / silinebilir mi? | — | **Hayır.** A'dan B:5432'ye ağ yolu yok. K2'de güncelleme ya da silme ucu yok. Uygulama rolünde UPDATE/DELETE yok. Satırlar zincirli. Günlük özet B dışına (saklama kilitli depolama) | ÇÖZÜLDÜ **[Tasarım]**. KANIT GEREKİYOR (Aşama 1.1 P16–P17 testleri kurulumdan sonra) |

---

## 4. B'nin bağımsız doğrulaması (B-2 ve B-3)

### 4.1 Temel gerçek
A tamamen ele geçirildiğinde, A'nın ürettiği ya da imzaladığı hiçbir veri (hediye, elmas, ekstre, `usd_cents`)
B için kanıt değildir. **Bir hakedişin "gerçekten kazanıldığını" A'ya güvenmeden ispatlayan teknik bir kaynak yoktur.**
Hakediş A'daki etkileşimden doğar. Bu yüzden B'nin yapabileceği tek şey, **A'nın beyanını yetki olmaktan çıkarmak**
ve yükümlülüğü B'de ayrı bir **izin** adımına bağlamaktır.

### 4.2 Seçeneklerin karşılaştırması

| Seçenek | Nasıl | A ele geçirilirse | Gecikme / erişilebilirlik | Değerlendirme |
|---|---|---|---|---|
| **P1: Her hediyede B'ye anlık istek** (B "harcama izni" verir) | Hediye işlemi B'nin onayını bekler | B, yalnız **B'nin bildiği Coin'le** yapılan hediyeyi onaylayabilir. Ama Coin A'da üretilebildiği için (işletme yetkisi + Y1) B hangi Coin'in "gerçek" olduğunu yine A'dan öğrenir: **güvenlik kazancı sınırlı** | Her hediyeye VCN içi gidiş-dönüş + B'nin işlemi eklenir (**[Varsayım]** birkaç ms; ölçülmeli). Asıl sorun erişilebilirlik: **B (1 OCPU, tek örnek) çökerse tüm hediyeler durur.** Combo hediyede saniyede çok istek | **Önerilmez** |
| **P2: B onaylı işlem izni (yükümlülük anında)** | A hakedişi **beyan** eder. B'de "beklemede" kayıt açılır. Çekilebilir bakiye ancak B'nin onay kuralı (otomatik eşik içinde ya da insan onayı) geçince doğar. Ödeme yalnız `fin.`'den | Saldırgan beyan gönderebilir. Eşik üstü her şey **insan onayına** düşer. Eşik altı otomatik onaylar, **otomatik onay sınırları kadar** risk taşır | Hediye yolunu etkilemez. B kapalıyken yalnız çekim ve dönüşüm bekler | **Önerilen (çekirdek)** |
| **P3: Rezervasyon** (Fasulye→bayi, çekim) | A'da Fasulye düşülür, B'de rezervasyon açılır. Stok ya da ödeme bekletme sonrası ve onayla. Reddedilirse iade | Sahte Fasulye'den doğan rezervasyon bekletmede yakalanabilir; stok hemen oluşmaz | Bayi stoğu gecikmeli gelir (iş etkisi) | **Önerilen (B-3 için)** |
| **P4: Bağımsız işlem kaydı (olay akışı)** | A olayları anında B'ye akıtır. B zincirler ve saklar | Geçmişin değiştirilmesi tespit edilir (S5a). Yeni sahte olayları kanıtlamaz | Asenkron; hediye yolunu etkilemez | **Önerilen (tespit katmanı)** |
| P5: Ekonomik tavan | B, son N günün **B'de doğrulanmış nakit girişi** (PayTR, USDT, Google Play) ile nakit çıkışını karşılaştırır | Saldırganın çıkarabileceği **toplam** tavanla sınırlı | Yok | **Önerilen (son savunma)** |

**Önerilen mimari: P2 + P3 + P4 + P5.** P1 önerilmez.

### 4.3 Kurallar (teknik, sayısal değerler §5'te öneri)

| # | Kural | Neyi çözer | Kategori |
|---|---|---|---|
| R1 | B'de **çekilebilir bakiye** ve **bayi stoğu** yalnızca şu kaynaklardan doğar: (a) B'nin sağlayıcıdan doğruladığı ödeme, (b) B'de onaylanmış hakediş izni (P2), (c) B'de onaylanmış rezervasyon (P3), (d) `fin.`'de dört göz onaylı düzeltme. **Başka yol yoktur** | S2, S3 | ÇÖZÜLDÜ [Tasarım] |
| R2 | Maaş hesabı ve çekilebilirlik A'nın `users.usd_cents` alanına **bağlı değildir**. `usd_cents` A'da yalnız **gösterim**. Çekilebilir tutar B'deki izin defterinden okunur | "usd_cents'e bağımlılık" | ÇÖZÜLDÜ [Tasarım] |
| R3 | Fasulye → bayi stoğu **gerçek ekonomik yükümlülüktür**: kurdan (bugün `usdDealerCoinsPerUsd`, `system/app_config.service.js:96`) bağımsız olarak nakit çıkışı limitlerine ve tavana sayılır | B-3 | ÇÖZÜLDÜ [Tasarım], limitler İŞLETME SAHİBİ KARARI |
| R4 | Onay ucu yalnız `fin.`'de. K2 (A→B) yalnız **beyan / talep / okuma** içerir. Bu, uç listesiyle sınanır (test: K2'de onay, stok artırma, defter güncelleme ucu olmadığının listesi) | S4 | ÇÖZÜLDÜ [Tasarım], KANIT GEREKİYOR (kurulumda) |
| R5 | Onaylayan kişi, talebin sahibi ya da yararlanıcısıyla aynı kişi olamaz. Eşik üstü işlemler iki farklı B yöneticisi ister | Y5 | ÇÖZÜLDÜ [Tasarım]; **iki yönetici şartı** Aşama 1.1 B-8 |
| R6 | İnsan onayında gösterilen kanıt, **B'nin kendi** verisinden üretilir: P4 akışının ele geçirmeden önceki kısmı, B'de doğrulanmış ödeme geçmişi (yayıncıya hediye gönderenlerin **B'de doğrulanmış** yüklemesi var mı?), anomali puanı. A'nın o anki ekranı kanıt sayılmaz | S5 | ÇÖZÜLDÜ [Tasarım] |
| R7 | Otomatik onay **açıksa**, otomatik onaylanan toplam **kalan risktir**: A ele geçirilip fark edilmezse bu kadar kayıp olabilir. Otomatik onay **kapalıysa** (her şey insan onayı) S2 tam kapanır, ama iş yükü artar | S2 sınırı | İŞLETME SAHİBİ KARARI GEREKİYOR |
| R8 | B erişilemezken: hediye, oda ve Coin çalışır; çekim, Fasulye→bayi ve Fasulye→Coin **sıraya alınır** (A'da bekleyen) | Erişilebilirlik | ÇÖZÜLDÜ [Tasarım] |

### 4.4 Hediye başına B'ye anlık istek: gecikme ve erişilebilirlik
- **[Kod]** Hediye bugün tek veritabanı işlemiyle, satır kilidiyle çalışıyor; combo hediye 5 sn içinde art arda gönderim
  üretiyor (`docs/EKONOMI.md` "Combo hediye").
- **[Varsayım]** Aynı bölgede VCN içi gidiş-dönüş ve B'nin işlemi birkaç milisaniye eklenir. **Ölçülmedi:** KANIT
  GEREKİYOR (B kurulunca yük testi).
- Belirleyici olan gecikme değil, **erişilebilirlik**: B tek örnek ve 1 OCPU. P1'de B'nin her kesintisi tüm uygulamanın
  hediye ekonomisini durdurur. Bu yüzden P1 reddedildi, P4 (asenkron) seçildi.

---

## 5. Bu raporun dayandığı varsayımlar

| # | Varsayım | Doğrulama |
|---|---|---|
| V1 | B'nin kendi yönetim arayüzü (`fin.`) A'dan bağımsız kimlik doğrulamayla kurulacak | Aşama 1.1 §3 (tasarım) |
| V2 | En az iki ayrı finans yöneticisi olacak | Aşama 1.1 B-8 (açık) |
| V3 | Ödeme anahtarları B'ye taşınıp **yenilenecek** | Aşama 1.1 B-5 (açık) |
| V4 | Ele geçirme, otomatik onay ve bekletme süresi içinde fark edilebilir | Anomali eşikleri gerçek veriyle belirlenmeli: KANIT GEREKİYOR |

---

## 6. Özet tablo

| Konu | Kategori |
|---|---|
| Coin üretimi (işletme yetkisi) | Kapsam dışı (işletme kararı) |
| Y1 yardımcı admin Coin yüklemesi | İŞLETME SAHİBİ KARARI GEREKİYOR |
| Y2–Y4 `admin` rolünün kapsamı | KANIT GEREKİYOR |
| Y5 çekimde dört göz yok (bugün) | ÇÖZÜLMEDİ (hedefte R5) |
| S1 sahte hediye / elmas | ÇÖZÜLMEDİ (mimari gereği; etkisi kesilir) |
| S2 kazanılmamış hakediş | ÇÖZÜLDÜ [Tasarım] + otomatik onay kararı |
| S3 sahte Fasulye → bayi stoğu | ÇÖZÜLDÜ [Tasarım] + limit kararı |
| S4 sahte çekim / ödeme emri | ÇÖZÜLDÜ [Tasarım] |
| S5 A değişikliklerinin tespiti | ÇÖZÜLMEDİ (ele geçirme sonrası) · KANIT GEREKİYOR |
| S6 B kayıtlarının A'dan değiştirilmesi | ÇÖZÜLDÜ [Tasarım] · KANIT GEREKİYOR |
| B-2 (Aşama 1.1) | Teknik çözüm: P2 + P3 + P4 + P5. Sayılar: İŞLETME SAHİBİ KARARI |
| B-3 (Aşama 1.1) | Teknik çözüm: P3 + R3. Sayılar: İŞLETME SAHİBİ KARARI |
| Hediye başına anlık B isteği (P1) | Reddedildi (erişilebilirlik). Gecikme: KANIT GEREKİYOR |

---

**Bu aşamada hiçbir canlı sistem değişikliği yapılmadı.** Kod, veritabanı, sunucu yapılandırması, servisler, finansal
kayıtlar ve bakiyeler değişmedi. Yalnızca bu rapor ve karar belgesi depoya eklendi.
