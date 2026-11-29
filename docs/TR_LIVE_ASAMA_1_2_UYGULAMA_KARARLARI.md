# TR LIVE — AŞAMA 1.2: Uygulama kararları

Tarih: 29 Kasım 2026 · Ayrıntı: `TR_LIVE_ASAMA_1_2_FINANSAL_GUVENLIK_DENETIMI.md`

Bu belge kararları ikiye ayırır:
- **A. Teknik kararlar:** mimarinin güvenliği için gerekli olanlar. Önerilen olarak işaretlidir, Aşama 1.2 onayıyla
  kesinleşir.
- **B. İşletme kararları:** sayısal değerler ve iş kuralları. **Hiçbiri kesinleştirilmedi**, yalnızca öneridir.

---

## A. Teknik kararlar (önerilen)

| # | Karar | Dayanak | Kategori |
|---|---|---|---|
| T1 | A'nın gönderdiği hiçbir bakiye, ekstre ya da imzalı olay B'de **ödeme yetkisi** değildir. A yalnız **beyan / talep** gönderir | Denetim §4.1 | ÇÖZÜLDÜ [Tasarım] |
| T2 | B'de çekilebilir bakiye ve bayi stoğu yalnızca dört kaynaktan doğar: B'de doğrulanmış ödeme · B'de onaylı hakediş izni · B'de onaylı rezervasyon · `fin.`'de dört göz onaylı düzeltme | Denetim R1 | ÇÖZÜLDÜ [Tasarım] |
| T3 | Hakediş için **P2 (B onaylı işlem izni)**, Fasulye→bayi ve çekim için **P3 (rezervasyon)**, tespit için **P4 (anında olay akışı, B'de zincirli)**, son savunma olarak **P5 (ekonomik tavan)** | Denetim §4.2 | ÇÖZÜLDÜ [Tasarım] |
| T4 | **P1 (her hediyede B'ye anlık istek) kullanılmaz** | Denetim §4.4: erişilebilirlik | ÇÖZÜLDÜ [Tasarım] |
| T5 | A'daki `users.usd_cents` yalnız gösterimdir. Çekilebilir tutarın tek kaynağı B'deki izin defteri | Denetim R2; bugünkü bağımlılık `wallet/usd_wallet.service.js:56-57, 139, 252-287` | ÇÖZÜLDÜ [Tasarım] |
| T6 | A→B bağlantısında (K2, port 3100) onay, stok artırma, defter güncelleme ya da silme ucu **bulunmaz**. Kurulumda uç listesiyle test edilir | Denetim R4 | KANIT GEREKİYOR (kurulumda) |
| T7 | Onay arayüzü yalnız `fin.<alan>` (Cloudflare Access + B'nin kendi girişi + MFA). Talep eden ≠ onaylayan. Eşik üstü iki farklı yönetici | Denetim R4, R5; Aşama 1.1 §3 | ÇÖZÜLDÜ [Tasarım]; iki yönetici: Aşama 1.1 **B-8 (açık)** |
| T8 | İnsan onayında kanıt **B'nin kendi verisinden**: P4 akışı, B'de doğrulanmış ödeme geçmişi, anomali puanı | Denetim R6 | ÇÖZÜLDÜ [Tasarım] |
| T9 | B erişilemezken hediye ve oda çalışır. Nakit çıkışı işlemleri A'da sıraya alınır | Denetim R8 | ÇÖZÜLDÜ [Tasarım] |
| T10 | Bugünkü tek sunucu sisteminde de, iki sunucuya geçmeden **önce** uygulanabilecek iyileştirmeler: (a) Fasulye→bayi'yi anlıktan rezervasyona çevirmek (`transferToDealer`), (b) çekim ödemesinde dört göz, (c) otomatik maaş aktarımının çekilebilir bakiyeden ayrılması. **Kod değişikliğidir, ayrı onay ister** | Denetim §2 (H3, H4b), Y5 | İŞLETME SAHİBİ KARARI GEREKİYOR (zamanlama) |

---

## B. İşletme kararları (YALNIZ ÖNERİ, kesinleşmedi)

| # | Konu | Neden gerekli | Öneri (başlangıç) | Seçenekler / etkisi | Kategori |
|---|---|---|---|---|---|
| İ1 | **Çekim bekleme süresi** (hakedişin çekilebilir olması için) | Ele geçirmenin fark edilmesi için zaman (S5) | 7 gün | 3 gün: daha az koruma · 14 gün: yayıncı memnuniyetsizliği | İŞLETME SAHİBİ KARARI GEREKİYOR |
| İ2 | **Günlük / aylık çekim limiti** (kullanıcı başına) | Tek hesaptan büyük çıkışı sınırlar | Günlük 300 $, aylık 3.000 $ | Üst seviye yayıncılar için ayrı limit (maaş tablosunun 16+ seviyeleri 1.000 $'ı aşıyor) | İŞLETME SAHİBİ KARARI GEREKİYOR |
| İ3 | **Küresel tavan**: son 30 gün nakit çıkışı ≤ doğrulanmış nakit girişi × oran | Toplam kaybın üst sınırı | %70 | Maaş tablosu bugün girişin %67–78'ini geri ödüyor (`MAAS_COIN_CIZELGESI.md`); oran bunun altındaysa meşru ödemeler de takılır | İŞLETME SAHİBİ KARARI GEREKİYOR |
| İ4 | **Fasulye → bayi stoğu sınırları** | B-3: Fasulye'nin anında stoğa dönmesi | Bekletme 48 saat; bayi başına günlük 1.000 $ karşılığı; ilk dönüşüm insan onayıyla | Kaldırmak da bir seçenek (yayıncı yalnız admine çeker) | İŞLETME SAHİBİ KARARI GEREKİYOR |
| İ5 | **İnsan onayı eşiği** | Otomatik onay = kalan risk (R7) | Tek işlemde 200 $ üstü ve **her kullanıcının ilk çekimi** insan onayı; 1.000 $ üstü iki yönetici | Eşik 0: her şey insan onayı (S2 tam kapanır, iş yükü artar) | İŞLETME SAHİBİ KARARI GEREKİYOR |
| İ6 | **Otomatik onayın günlük toplam üst sınırı** | Fark edilmeyen ele geçirmede günlük kayıp tavanı | Günlük 500 $; aşınca tüm onaylar insana düşer | — | İŞLETME SAHİBİ KARARI GEREKİYOR |
| İ7 | **Promosyon ve ödül Coin'inin maaşa etkisi** | Coin'in bir kısmı ödemeden doğuyor (işletme yetkisi, Y1, ödüller, şanslı hediye) | Hakediş tam sayılır, ama B'de "doğrulanmış ödemeyle desteklenen oran" onay ekranında gösterilir; düşük oranlı yüksek hakediş insan onayına düşer | (a) tam say · (b) promosyon kısmını oranla düşür · (c) yalnız göster. (b) yayıncı gelirini etkiler | İŞLETME SAHİBİ KARARI GEREKİYOR |
| İ8 | **Yardımcı adminin Coin yüklemesi** (Y1) | Sınırlı da olsa nakde dönüşebilen değer üretiyor | Kapat (`SUPPORT_COIN_DAILY_LIMIT=0`, kod değişmez) ya da yalnız işletme sahibine bırak | Açık kalırsa: günlük 1.000.000 Coin (varsayılan) tavan | İŞLETME SAHİBİ KARARI GEREKİYOR |
| İ9 | **`admin` rolündeki hesaplar** (Y2–Y4) | Sınırsız Coin, Fasulye ve stok yetkisi | Yalnız işletme sahibi. Diğerleri `support` ya da daha dar rol | Mevcut hesap listesi gerekli | KANIT GEREKİYOR → İŞLETME SAHİBİ KARARI |
| İ10 | **Fasulye kurları** (`usdCoinsPerUsd`, `usdDealerCoinsPerUsd`) | Dönüşüm yükümlülüğün büyüklüğünü belirler | Mevcut değerler korunur; değişiklik ayrı karar | `MAAS_COIN_CIZELGESI.md` §4 | İŞLETME SAHİBİ KARARI GEREKİYOR |

---

## C. Kanıt gerektiren konular

| # | Kanıt | Nasıl (salt okunur) | İlgili |
|---|---|---|---|
| K1 | `admin` ve `support` rolündeki hesapların sayısı ve kimler olduğu | Yönetim paneli → Kullanıcılar → rol filtresi, ya da sunucuda: `SELECT system_role, count(*) FROM users WHERE system_role IN ('admin','support') GROUP BY 1` | İ9, Y2–Y4 |
| K2 | Son 90 günde nakit girişi (doğrulanmış ödemeler), maaş aktarımı, çekim ve Fasulye→bayi toplamları | Yönetim paneli finans raporları | İ3 tavanının meşru ödemeleri takmadığının teyidi |
| K3 | Yardımcı adminlerin son 90 gündeki Coin yüklemeleri | `financial_audit_logs` (`action='admin_coin_adjustment'`) panelden | İ8 |
| K4 | Hediye başına B gidiş-dönüş gecikmesi | B kurulduktan sonra yük testi | T4 teyidi |
| K5 | K2 uç listesinde yasak uç olmadığı; B defterinin A'dan değiştirilemediği | Kurulumdan sonra Aşama 1.1 P6–P17 | T6, S6 |

---

## D. Bloker durumu (Aşama 1.1 listesine göre)

| Kod | Önce | Şimdi |
|---|---|---|
| B-1 | BLOKER | **Kapsam dışı**: işletme kararı (Coin yetkisi işletme sahibinde) |
| B-2 | BLOKER | Teknik çözüm belirlendi (T1–T3, T5, T7, T8). **İŞLETME SAHİBİ KARARI GEREKİYOR**: İ1, İ2, İ3, İ5, İ6, İ7 |
| B-3 | BLOKER | Teknik çözüm belirlendi (P3 + R3). **İŞLETME SAHİBİ KARARI GEREKİYOR**: İ4 |
| B-4 … B-10 | BLOKER | Değişmedi |
| **Yeni** | — | **İ8 / İ9** (yardımcı admin Coin yüklemesi, admin rolü kapsamı): İŞLETME SAHİBİ KARARI + KANIT GEREKİYOR |

---

**Bu aşamada hiçbir canlı sistem değişikliği yapılmadı.**
