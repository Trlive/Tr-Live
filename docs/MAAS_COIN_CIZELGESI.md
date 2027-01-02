# TR Live finans tasarımı: maaş, prim, Coin, bayi, hediye ve mağaza (Aralık 2026)

## 0. Yürürlükteki kararlar (owner, 21.12.2026 — sürüm 2.188.0)

| Konu | Karar | Sistemde |
|---|---|---|
| Maaş tablosu | **Plan B**: sesli %45→%60, görüntülü = sesli × 1,5 (tavan %70), ajans primi %10 | Güncelleme kurulunca sunucu ilk açılışta sesli ve görüntülü tabloyu **bir kez** Plan B'ye çevirir (kotalar ve şartlar aynı kalır). Önceki tablo denetim kaydında: panel → "Önceki tabloyu yükle". |
| Bayi | Toptan fiyat = web fiyatı **−%8** (50 TL'ye yuvarlı); hacim kademe bonusları değişmedi | Migration 164 bayi paketlerini günceller; eski fiyatlar geri alma için kayıtta. |
| Kur | **1 $ = 52 TL, 6 ay sabit** (22.06.2027'ye kadar) | Kur tablosunda "sabit" kayıt; TCMB kurları rapor için yazılmaya devam eder ama geçerli kur 52'dir. Süre bitince normal kural döner. |
| Google Play / App Store | Mağaza fiyatı web fiyatından yüksek, **ayarlanabilir** (başlangıç %15 / %15) | Panel → Mali kayıtlar → Coin paketleri: "Mağaza fiyat farkı" ve her paketin önerilen Play / App Store fiyatı. Aynı fiyat Play Console / App Store Connect'e girilir. |
| Web fiyatları | Değişmedi (7.000 Coin = 42,99 TL ≈ 0,83 $) | — |
| Maaş ödemesinde kesinti | Stopaj ve dağıtım payını **aracı kurum** ödeme yaparken yayıncı / ajanstan keser | Uygulamada ek kesinti yok. |

Bayi paketleri (web fiyatının %8 altı):

| Coin | Mevcut fiyat | Önerilen fiyat | 1 TL'ye Coin |
|---:|---:|---:|---:|
| 480K | 2.500 TL | 2.700 TL | 177,8 |
| 960K | 5.000 TL | 5.400 TL | 177,8 |
| 2,88M | 15.000 TL | 16.250 TL | 177,2 |
| 4,8M | 25.000 TL | 27.100 TL | 177,1 |
| 9,6M | 50.000 TL | 54.250 TL | 177,0 |
| 19,2M | 100.000 TL | 108.500 TL | 177,0 |

Coin paketleri ve önerilen mağaza fiyatı (fark %15):

| Coin | Web / havale (KDV dahil) | Google Play | 1 TL'ye Coin (web) | Web bonusu |
|---:|---:|---:|---:|---:|
| 7.000 | 42,99 TL | 49,99 TL | 162,8 | %0,0 |
| 35.000 | 214,99 TL | 244,99 TL | 162,8 | %0,0 |
| 70.500 | 429,99 TL | 494,99 TL | 164,0 | %0,7 |
| 142.000 | 849,99 TL | 974,99 TL | 167,1 | %2,6 |
| 360.000 | 2.149,99 TL | 2.469,99 TL | 167,4 | %2,8 |
| 725.000 | 4.299,99 TL | 4.944,99 TL | 168,6 | %3,5 |
| 1.460.000 | 8.499,99 TL | 9.774,99 TL | 171,8 | %5,5 |

100.000 TL brüt satış başına (52 TL kur, bayi %8, mağaza +%15):

| Senaryo | Net gelir | Plan | Ortalama ödeme oranı | Maaş + prim | **Şirkete kalan (vergi ve gider öncesi)** |
|---|---:|---|---:|---:|---:|
| İyimser | $1.542 | Mevcut | %89,5 | $1.107 | **$435 (%28,2)** |
| İyimser | $1.542 | Plan A | %63,1 | $780 | **$762 (%49,4)** |
| İyimser | $1.542 | Plan B | %68,1 | $842 | **$700 (%45,4)** |
| Normal | $1.519 | Mevcut | %89,5 | $1.246 | **$273 (%18,0)** |
| Normal | $1.519 | Plan A | %63,1 | $878 | **$641 (%42,2)** |
| Normal | $1.519 | Plan B | %68,1 | $949 | **$571 (%37,6)** |
| Kötü | $1.295 | Mevcut | %89,5 | $1.560 | **-$265 (%-20,4)** |
| Kötü | $1.295 | Plan A | %64,6 | $1.125 | **$170 (%13,2)** |
| Kötü | $1.295 | Plan B | %69,6 | $1.213 | **$82 (%6,4)** |

Senaryo varsayımları: İyimser: Web %50 · Havale %5 · Bayi %35 · Play %10 (pay %15), ücretsiz Coin %10, maaşa giren elmas %70, ters ibraz %0,5, kur 52, görüntülü elmas %25; Normal: Web %35 · Havale %5 · Bayi %40 · Play %20 (pay %15), ücretsiz Coin %15, maaşa giren elmas %75, ters ibraz %1, kur 52, görüntülü elmas %25; Kötü: Web %20 · Havale %0 · Bayi %40 · Play %40 (pay %30), ücretsiz Coin %25, maaşa giren elmas %85, ters ibraz %2, kur 55, görüntülü elmas %35.

> Aşağıdaki bölümler (1–18) karar öncesi tasarım çalışmasıdır; rakamların bir kısmı 51 TL kur ve %10 bayi varsayımıyla hesaplandı.
> Güncel rakamlar yukarıdaki tablolardır. Vergi ve komisyon oranları **mali müşavirle doğrulanmalı**.
> Tablolar `node backend/tools/economy_plan.mjs` ile yeniden üretilir; plan tanımları `backend/src/modules/payroll/pay_presets.js` içindedir.

## 1. Kısa cevap

**"Yayıncıya %55–60, ajansa %10, bayiye %10 verirsek kalan bizi kurtarır mı?"**

- **Brüt satış üzerinden: hayır.** 100 TL'lik satıştan önce KDV (16,7 TL) ve ödeme komisyonu düşer. Yayıncıya %55
  verilirse şirkete web satışında 15,8 TL, bayi satışında 9,1 TL, Google Play'de 5,8 TL kalır. %60'ta bu 10,8 / 4,1 /
  0,8 TL olur; Play payı %30'a çıkarsa eksiye düşer. Sunucu, personel, reklam, ücretsiz Coin, ters ibraz ve %25
  kurumlar vergisi bu paradan ödenemez.
- **Net gelir üzerinden (KDV ve komisyon düştükten sonra): evet.** Plan B tam olarak budur: üst seviyede yayıncıya
  netin %60'ı, ajansa %10.
- **Asıl risk bugünkü tablo.** Bugün yayıncı ve ajansa netin **%86–99'u** ödeniyor. Kötü senaryoda her 100.000 TL
  satışta 285 $ zarar var.
- **Öneri: Plan A.** Sesli maaş kota büyüdükçe netin %40'ından %55'ine çıkar. Görüntülü = sesli × 1,5 (en çok %65).
  Ajans her seviyede %10. Normal senaryoda şirkete vergi ve gider öncesi netin %43'ü kalır (bugün %19).
  Yayıncı toplamak için daha cömert seçenek **Plan B**: sesli %45 → %60, görüntülü en çok %70.
- **Dikkat:** Plan A'da seviye 1 sesli maaş 15 $'dan 7 $'a iner (Plan B'de 8 $). Bu, yayıncı kaybettirebilir.
  Değişiklik en az 15 gün önce duyurulmalı (Yayıncı sözleşmesi 6.5, Ajans sözleşmesi 6.3) ve ayın 1'inde kaydedilmeli.

## 2. Bugünkü sistem (koddan; canlı veriye bakılmadı)

| Kalem | Bugün |
|---|---|
| Para akışı | Kullanıcı Coin alır → hediye gönderir → yayıncıya 1 Coin = 1 Elmas → elmas kotası maaşa döner (1 $ = 1 Fasulye) → Fasulye bankaya (KYC), Coin'e veya bayiye |
| Maaş tablosu | 44 seviye; sesli ve görüntülü aynı tutar (seviye 1: 200K elmas = 15 $ … seviye 44: 2,5B elmas = 168.750 $) |
| Ajans primi | Seviye başına sabit tutar, maaşın üstüne ayrıca ödenir (seviye 1: 2 $ … seviye 24: 1.750 $) |
| Asistan payı ve davet primi | Ajans priminden en çok %75 asistana (2.199.0; panelden değişir); davet eden ajansa, davet ettiği ajansın priminin %5'i |
| Ay sonu kuralı (açık) | Kota kadar elmas maaş için düşülür (tam maaş); kalan dönem elması 5 Elmas = 1 Coin'e çevrilir |
| Web Coin paketleri | 7.000 = 42,99 TL · 35.000 = 214,99 TL · 70.500 = 429,99 TL |
| Bayi paketleri | 480K = 2.500 TL … 19,2M = 100.000 TL (192 Coin / TL; webden ≈ %15 ucuz) |
| Bayi aylık kademesi | Gümüş (100K TL) %2 · Altın (500K TL) %4 · Elmas (1,5M TL) %6 ek Coin |
| WIP (30 gün) | 5K · 12K · 25K · 50K · 90K · 150K · 250K · 400K · 650K · 1M; SWIP 2M |
| Fasulye → Coin | 1 Fasulye = 4.000 Coin (geçici değer) |
| Mağaza | Ürün alımında Coin yakılır, elmas oluşmaz |

Kasım 2026 önerisi bugünkü tablonun maliyetini bayi fiyatına göre (brüt) ölçmüştü: %67–78. Bu belge KDV ve komisyon
düştükten sonraki **net** gelire göre ölçer: %86–99. İkisi aynı gerçeği gösterir; net ölçü şirkete gerçekten kalan
parayı gösterir.

## 3. Rakipler ne yapıyor (aracı sitelerden; doğrulanmamış)

Bigo, MICO, YoHo ve Xena maaş ve fiyat tablolarını resmî olarak yayınlamıyor. Aşağıdaki rakamlar Coin satan aracı
sitelerden ve rehberlerden derlendi; birbirleriyle çelişiyor. Son sütun bu rakamlardan **bizim hesabımızdır**.

| Uygulama | Kullanıcı fiyatı (iddia) | Yayıncı tarafı (iddia) | Yayıncıya dönen (brüt satışın) |
|---|---|---|---|
| Bigo Live | 100 elmas ≈ 1,96 $ web, ≈ 3,14 $ uygulama içi | 210 Fasulye = 1 $; hediyede %50 platform payı iddiası; resmî yayıncıya ayrıca maaş/bonus | ≈ %10–25 + maaş programı |
| MICO | ≈ 110 Coin / 1 $ (MENA'da 143) | 286 elmas = 1 $; yayıncı elmas değerinin %75'ini alır iddiası | ≈ %30–40 |
| YoHo | 10.000 elmas: web 196 $, uygulama içi 314 $ | 210 Fasulye = 1 $; ajans hediye gelirinin %20–50'sini alır iddiası | resmî tablo yok |
| Xena | 3.350 Coin = 0,49 $ (≈ 6.800 Coin / 1 $) | Coin → Fasulye ≈ 2:1; ajans kademesine göre %60–90 | hesaplanamadı |
| TikTok LIVE | — | Mağaza payı düştükten sonra netin ≈ %50'si | ≈ %35–50 |
| Twitch Bits | 100 Bit ≈ 1,40 $ | Bit başına 0,01 $ | ≈ %70 |
| YouTube Super Chat | — | Mağaza payı düştükten sonra %70 | ≈ %50–70 |

**TR Live aynı ölçüyle (web satışının brüt fiyatına göre):**

| | Seviye 1 | En üst seviye |
|---|---:|---:|
| Bugün (sesli = görüntülü) | ≈ %71 | ≈ %71 (seviyeye göre %68–78) |
| Plan A sesli / görüntülü | %33 / %50 | %51 / %59 |
| Plan B sesli / görüntülü | %37 / %54 | %55 / %63 |

Plan A bile Bigo ve MICO'nun iddia edilen payından cömert, TikTok ve YouTube düzeyinde. Yeni bir uygulamanın yayıncı
çekmesi için bu yeterli; bugünkü %68–78 sürdürülemez. Ortak bir sektör alışkanlığı da TR Live'da var: web/havale
fiyatı uygulama içi fiyattan ucuz (rakiplerde ≈ %35–40).

## 4. Vergi ve giderler

| Kalem | Hesapta kullanılan | Not |
|---|---|---|
| KDV | %20 (KDV dahil fiyatın %16,7'si) | Coin satışı. Play satışında KDV'yi Google hesaplar ve faturalar (doğrulanmalı) |
| Sanal POS (PayTR) | %2,5 | Yeni üyelere %2,19'dan başlıyor (7 gün valörlü); teklif alınmalı |
| Bayiden tahsilat | %1 | |
| Google Play | %15 (normal) / %30 (kötü senaryo) | Türkiye için 31.12.2026'ya kadar yeni oranlar duyuruldu: tek seferlik alımda yeni yüklemede %20, mevcut yüklemede %25, yıllık ilk 1M $ için %10, dış bağlantıyla %20 (haber kaynağı; resmî sayfadan doğrulanmalı) |
| Dijital hizmet vergisi | Uygulanmaz | 2026 %5, 2027 %2,5. Muafiyetin bitmesi için Türkiye'de 20M TL **ve** dünyada 750M € birlikte aşılmalı |
| Kurumlar vergisi | %25 | Kâr üzerinden; senaryo tablosunda düşülmedi |
| Yayıncı ödemesinde stopaj | 20/B istisnası: banka %15 keser (nihai vergi) | 2026 sınırı ≈ 5,3M TL (kesinleşmedi). 20/B dışındaki ödemelerde GVK 94 stopajı gündeme gelir: mali müşavir |
| Ters ibraz | Senaryoya göre %0,5–2 | |
| Ücretsiz Coin (görev, etkinlik, ödül) | Senaryoya göre %10–25 | Gelir getirmez ama elmas ve maaş üretir |

## 5. 100 TL satıştan ne kalır

| Kanal | 1 TL'ye Coin | 1 TL'den kalan net | 1 $ net için elmas |
|---|---:|---:|---:|
| Web (PayTR) | 162,8 | 80,8 kuruş | 10.273 |
| Havale / EFT | 162,8 | 83,3 kuruş | 9.965 |
| Bayi (mevcut, ≈%15 indirim) | 195,8 | 82,3 kuruş | 12.131 |
| Google Play (%15 pay), Play fiyatı = web | 162,8 | 70,8 kuruş | 11.724 |
| **Önerilen:** Bayi (%10 indirim) | 184,5 | 82,3 kuruş | 11.431 |
| **Önerilen:** Google Play %15, fiyat web +%14 | 142,8 | 70,8 kuruş | 10.284 |

"1 $ net için elmas" sütunu: şirkete 1 $ net gelir getiren elmas sayısı. Tasarımda **10.500** kullanılır (web ile
bayi arası). Bugün bayi kanalı 12.131 elmasta 1 $ getiriyor: bayi çok ucuz alıyor (§11).

**Brüt %55 yayıncı + %10 ajans + %10 bayi:**

| Kanal | KDV | Komisyon / mağaza | Bayi | Yayıncı | Ajans | **Kalan** |
|---|---:|---:|---:|---:|---:|---:|
| Web (PayTR) | 16,7 | 2,5 | 0 | 55 | 10 | **15,8 TL** |
| Bayi | 15,0 | 0,9 | 10 | 55 | 10 | **9,1 TL** |
| Google Play %15 | 16,7 | 12,5 | 0 | 55 | 10 | **5,8 TL** |
| Google Play %30 | 16,7 | 25,0 | 0 | 55 | 10 | **-6,7 TL** |

**Brüt %60 yayıncı + %10 ajans + %10 bayi:**

| Kanal | KDV | Komisyon / mağaza | Bayi | Yayıncı | Ajans | **Kalan** |
|---|---:|---:|---:|---:|---:|---:|
| Web (PayTR) | 16,7 | 2,5 | 0 | 60 | 10 | **10,8 TL** |
| Bayi | 15,0 | 0,9 | 10 | 60 | 10 | **4,1 TL** |
| Google Play %15 | 16,7 | 12,5 | 0 | 60 | 10 | **0,8 TL** |
| Google Play %30 | 16,7 | 25,0 | 0 | 60 | 10 | **-11,7 TL** |

## 6. Önerilen sistem: kota büyüdükçe pay büyür

| | Plan A (önerilen) | Plan B (iddialı) |
|---|---:|---:|
| Sesli maaş (netin) | %40 → %55 | %45 → %60 |
| Görüntülü maaş | sesli × 1,5, en çok %65 | sesli × 1,5, en çok %70 |
| Ajans primi (her seviye) | %10 | %10 |
| En üst seviyede toplam (sesli / görüntülü) | %65 / %75 | %70 / %80 |

- Elmas kotaları, gün ve saat şartları ve seviye ödülleri **aynı kalır**; yalnız $ tutarları değişir.
- Pay 200K kotada başlangıç değerindedir, 100M kotada son değerine ulaşır. Aradaki seviyelerde kotanın logaritmasıyla
  düzgün artar. Yani "yüksek kota = yüksek maaş" hem tutarda hem oranda geçerlidir.
- Maaş tam dolardır, aşağı yuvarlanır. Ay sonu kuralı açıkken tam maaş ödenir. Kural kapatılırsa kullanılan
  Yöntem 1 = tam maaşın %60'ı.
- Ajans primi yayıncının maaşından kesilmez, ayrıca ödenir.

**Örnek (seviye 10, 5M elmas = 476 $ net değer, Plan A):** sesli 227 $ (%47,7), görüntülü 309 $ (%65 tavan),
ajans 47 $ (%10).

**Görüntülü kaç kat kazandırır?** Plan A'da görüntülü maaş sesliye göre seviye 1–5'te ≈ 1,5 kat, seviye 10'da 1,36,
seviye 16'da 1,27, seviye 24 ve üstünde 1,18 kat. Her seviyede tam 1,5 kat verilirse üst seviyede görüntülü yayıncıya
ve ajansa netin %92,5'i gider (55 × 1,5 + 10) ve Play satışında zarar edilir. Her seviyede tam 1,5 kat isteniyorsa
sesli tavanı %43'e inmelidir.

## 7. Seviyeye göre ödeme oranı

Yayıncı maaşı + ajans primi, kotanın net değerine göre (1 $ net = 10.500 elmas). Küçük seviyelerde tam dolara aşağı
yuvarlama nedeniyle oran planın biraz altındadır.

| Seviye | Kota | Mevcut | Plan A sesli | Plan A görüntülü | Plan B sesli | Plan B görüntülü |
|---|---:|---:|---:|---:|---:|---:|
| 1 | 200K | %89,3 | %42,0 | %63,0 | %47,3 | %68,3 |
| 5 | 1,2M | %97,1 | %53,4 | %74,4 | %58,6 | %79,6 |
| 10 | 5M | %86,9 | %57,5 | %74,8 | %62,6 | %79,8 |
| 16 | 20M | %89,3 | %61,1 | %75,0 | %66,0 | %80,0 |
| 20 | 40M | %89,3 | %62,8 | %75,0 | %67,8 | %80,0 |
| 24 | 100M | %89,3 | %65,0 | %75,0 | %70,0 | %80,0 |
| 30 | 350M | %89,3 | %65,0 | %75,0 | %70,0 | %80,0 |
| 36 | 650M | %89,3 | %65,0 | %75,0 | %70,0 | %80,0 |
| 44 | 2,5B | %89,3 | %65,0 | %75,0 | %70,0 | %80,0 |

## 8. Üç örnek maaş listesi

Seçili seviyeler aşağıda. 44 seviyenin tamamı Ek A (Plan A), Ek B (Plan B) ve Ek C'de (bugün).

| Seviye | Kota | Bugün (sesli = görüntülü) | Plan A sesli | Plan A görüntülü | Plan B sesli | Plan B görüntülü | Ajans primi (bugün → A ve B) |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 200K | $15 | $7 | $11 | $8 | $12 | $2 → $1 |
| 2 | 300K | $23 | $11 | $17 | $13 | $19 | $4 → $2 |
| 3 | 500K | $39 | $20 | $30 | $22 | $33 | $8 → $4 |
| 5 | 1,2M | $86 | $50 | $74 | $56 | $80 | $25 → $11 |
| 7 | 2,2M | $132 | $95 | $136 | $106 | $146 | $51 → $20 |
| 10 | 5M | $300 | $227 | $309 | $251 | $333 | $114 → $47 |
| 13 | 10M | $630 | $470 | $619 | $518 | $666 | $194 → $95 |
| 16 | 20M | $1.350 | $973 | $1.238 | $1.068 | $1.333 | $350 → $190 |
| 20 | 40M | $2.700 | $2.011 | $2.476 | $2.201 | $2.666 | $700 → $380 |
| 24 | 100M | $6.750 | $5.238 | $6.190 | $5.714 | $6.666 | $1.750 → $952 |
| 30 | 350M | $23.625 | $18.333 | $21.666 | $20.000 | $23.333 | $6.125 → $3.333 |
| 36 | 650M | $43.875 | $34.047 | $40.238 | $37.142 | $43.333 | $11.375 → $6.190 |
| 44 | 2,5B | $168.750 | $130.952 | $154.761 | $142.857 | $166.666 | $43.750 → $23.809 |

## 9. Senaryolar: 100.000 TL satış başına

| Senaryo | Net gelir | Plan | Ortalama ödeme oranı | Maaş + prim | **Şirkete kalan (vergi ve gider öncesi)** |
|---|---:|---|---:|---:|---:|
| İyimser | $1.572 | Mevcut | %89,5 | $1.117 | **$455 (%29,0)** |
| İyimser | $1.572 | Plan A | %63,1 | $787 | **$785 (%49,9)** |
| İyimser | $1.572 | Plan B | %68,1 | $850 | **$722 (%45,9)** |
| İyimser | $1.572 | Düz %55 | %71,2 | $888 | **$684 (%43,5)** |
| İyimser | $1.572 | Düz %60 | %76,9 | $959 | **$613 (%39,0)** |
| Normal | $1.549 | Mevcut | %89,5 | $1.260 | **$289 (%18,7)** |
| Normal | $1.549 | Plan A | %63,1 | $888 | **$661 (%42,7)** |
| Normal | $1.549 | Plan B | %68,1 | $959 | **$590 (%38,1)** |
| Normal | $1.549 | Düz %55 | %71,2 | $1.002 | **$547 (%35,3)** |
| Normal | $1.549 | Düz %60 | %76,9 | $1.082 | **$467 (%30,1)** |
| Kötü | $1.295 | Mevcut | %89,5 | $1.580 | **-$285 (%-22,0)** |
| Kötü | $1.295 | Plan A | %64,6 | $1.139 | **$156 (%12,0)** |
| Kötü | $1.295 | Plan B | %69,6 | $1.229 | **$67 (%5,1)** |
| Kötü | $1.295 | Düz %55 | %73,9 | $1.305 | **-$10 (%-0,7)** |
| Kötü | $1.295 | Düz %60 | %79,9 | $1.410 | **-$114 (%-8,8)** |

Senaryo varsayımları: İyimser: Web %50 · Havale %5 · Bayi %35 · Play %10 (pay %15), ücretsiz Coin %10, maaşa giren elmas %70, ters ibraz %0,5, kur 51, görüntülü elmas %25; Normal: Web %35 · Havale %5 · Bayi %40 · Play %20 (pay %15), ücretsiz Coin %15, maaşa giren elmas %75, ters ibraz %1, kur 51, görüntülü elmas %25; Kötü: Web %20 · Havale %0 · Bayi %40 · Play %40 (pay %30), ücretsiz Coin %25, maaşa giren elmas %85, ters ibraz %2, kur 55, görüntülü elmas %35.

- Bugünkü tablo iyimser senaryoda bile netin yalnız %29'unu bırakır; kötü senaryoda zarar eder.
- Plan A her senaryoda kârdadır; kötü senaryoda bile netin %12'si kalır.
- Her seviyede aynı oran ("Düz %55 / %60": sesli sabit, görüntülü × 1,5, ajans %10) kötü senaryoda zarar eder.
- Bu rakamlar vergi ve gider öncesidir. Sunucu, personel, reklam ve %25 kurumlar vergisi bu kalandan ödenir.

## 10. Coin paketleri

| Coin | Web / havale (KDV dahil) | Google Play | 1 TL'ye Coin (web) | Web bonusu |
|---:|---:|---:|---:|---:|
| 7.000 | 42,99 TL | 49,99 TL | 162,8 | %0,0 |
| 35.000 | 214,99 TL | 244,99 TL | 162,8 | %0,0 |
| 70.500 | 429,99 TL | 489,99 TL | 164,0 | %0,7 |
| 142.000 | 849,99 TL | 969,99 TL | 167,1 | %2,6 |
| 360.000 | 2.149,99 TL | 2.449,99 TL | 167,4 | %2,8 |
| 725.000 | 4.299,99 TL | 4.899,99 TL | 168,6 | %3,5 |
| 1.460.000 | 8.499,99 TL | 9.689,99 TL | 171,8 | %5,5 |

- Mevcut 3 paket ve fiyatları **aynı kalır**; 4 büyük paket eklenir. Büyük pakette %2,6–5,5 bonus.
- Google Play fiyatı web +%14: Play'in %15 payı düştükten sonra şirkete kalan net, web ile aynı olur (10.284 / 10.273
  elmas). Kullanıcıya gösterilen fiyatı Play Console belirler.
- Web ve havale en ucuz kanal olarak kalır.

## 11. Bayi paketleri ve kademeler

| Coin | Mevcut fiyat | Önerilen fiyat | 1 TL'ye Coin |
|---:|---:|---:|---:|
| 480K | 2.500 TL | 2.650 TL | 181,1 |
| 960K | 5.000 TL | 5.300 TL | 181,1 |
| 2,88M | 15.000 TL | 15.900 TL | 181,1 |
| 4,8M | 25.000 TL | 26.550 TL | 180,8 |
| 9,6M | 50.000 TL | 53.050 TL | 181,0 |
| 19,2M | 100.000 TL | 106.100 TL | 181,0 |

- Bayi web fiyatının %10 altından alır; web fiyatından satarsa ≈ %11 kazanır. İstenen "%10 bayi" payı budur.
- Bugün bayi webden ≈ %15 ucuz alıyor, kademeyle %6 daha ekleniyor; bayiye giden pay %20'yi geçebiliyor. Bayi
  satışları toplamın %35–40'ı olduğu için bu büyük bir kayıp.
- Aylık kademe önerisi: **Gümüş %1 · Altın %2 · Elmas %3** (bugün %2 / %4 / %6).
- Mevcut bayilere en az 15 gün önce duyurulur; alınmış stok eski maliyetiyle kalır.

## 12. Hediye fiyat merdiveni

TL karşılığı web fiyatıyla (7.000 Coin = 42,99 TL).

| Grup | Coin fiyatları | TL karşılığı (yaklaşık) |
|---|---|---|
| Mini | 1 · 10 · 50 · 99 | 0,01 · 0,06 · 0,31 · 0,61 TL |
| Popüler | 199 · 499 · 999 | 1,22 · 3,06 · 6,14 TL |
| Orta | 1.999 · 4.999 · 9.999 | 12,28 · 30,70 · 61,41 TL |
| Büyük | 15K · 20K · 30K · 50K | 92 · 123 · 184 · 307 TL |
| Lüks | 99.999 · 199.999 · 299.999 · 500K | 614 · 1.228 · 1.842 · 3.071 TL |
| Efsane | 800K · 1M · 1,2M · 1,5M · 2M · 5M | 4.913 · 6.141 · 7.370 · 9.212 · 12.283 · 30.707 TL |
| Şanslı | 10 · 50 · 100 · 500 | 0,06 · 0,31 · 0,61 · 3,07 TL |

- Mevcut hediyeler en yakın basamağa taşınır; aralarındaki sıra korunur.
- Hediye fiyatı yayıncı ekonomisini değiştirmez (1 Coin = 1 Elmas); yalnız kullanıcının bir hediyeye ne harcadığını
  belirler.
- YoHo ekran görüntülerindeki fiyatlar (bayrak 15K, kişiye özel 20K, ayrıcalık 100 – 2M, şanslı büyük ödül 1M) bu
  basamaklarla örtüşür.

## 13. Mağaza fiyatları (30 gün)

| Ürün | Normal | Nadir | Epik | Efsane |
|---|---:|---:|---:|---:|
| Çerçeve | 10K | 30K | 100K | 300K |
| Giriş efekti | 15K | 45K | 150K | 450K |
| Araç | 30K | 90K | 300K | 900K |
| Sohbet balonu | 8K | 25K | 80K | 250K |
| Profil kartı | 10K | 30K | 100K | 300K |
| Oda kartı | 15K | 45K | 150K | 450K |
| Mikrofon dalgası | 5K | 15K | 50K | 150K |

- 7 gün = 30 günlük fiyatın %30'u; 90 gün = 2,5 katı.
- TL karşılığı: 10K ≈ 61 TL, 100K ≈ 614 TL, 300K ≈ 1.842 TL, 900K ≈ 5.527 TL.
- Rozetler satılmaz, kazanılır. Mağaza alımı Coin yakar, elmas üretmez: maaş maliyeti yoktur.

## 14. Fasulye, WIP ve şanslı hediye

| Ayar | Bugün | Öneri | Neden |
|---|---:|---:|---|
| Fasulye → Coin (kendine) | 4.000 | **8.000** | Web'de 1 $ ≈ 8.300 Coin eder; yayıncı maaşını Coin'e çevirince bunun ≈ %96'sını alır. Bugün yarısını alıyor |
| Bayiye gönderim kuru | 4.000 | **9.000** | Bayi yayıncıya nakit öder, stoğa Coin alır: 1 TL'ye ≈ 176 Coin. Toptandan (181) biraz pahalı, webden (163) ucuz; bayi yine kazanır |

- Şirket için de kârlı: yayıncıya nakit ödenecek 1 $ yerine Coin verilir; bu Coin'ler hediye edilince doğurduğu
  maaş 1 $'dan azdır.
- İki değer de para döngüsü sınırının altındadır. Sınır, maaş tablosunun en cömert seviyesidir: bugünkü tabloda
  1 $ = 10.638 elmas, Plan A'da 14.000, Plan B'de 13.125. Test ile doğrulandı; kurlar tablodan önce de girilebilir.
- WIP fiyatları ve şanslı hediye oranları aynı kalır.

## 15. Primler

| Prim | Kural | Şirkete maliyeti |
|---|---|---|
| Ajans primi | Her seviyede kotanın net değerinin %10'u (Plan A ve B) | Netin %10'u, maaş tablosunda dahil |
| Asistan payı | Ajans priminden en çok %75 (ajans belirler) | Ek maliyet yok: ajansın priminden verilir |
| Davet primi | Davet edilen ajansın priminin %5'i | Ajans primlerinin %5'i ≈ netin %0,5'i |
| Seviye ödülleri | VIP gün, rozet, özel ID | Coin maliyeti yok |
| Saatlik şampiyon | 1M üzeri atış alan saatte birinci ve birinci destekçiye 10K Coin | Saat başına en çok 20K Coin (≈ 123 TL) |
| Roket ve etkinlikler | Panelden ayarlanan ödüller | Etkinlik bütçesine göre |

Kodda olmayan ama istenirse eklenebilecek iki prim (onay gerekir):

- **Yeni yayıncı desteği:** ilk ayında seviye 1'e ulaşan yeni yayıncıya tek seferlik 5 $. Maliyet: yeni yayıncı başına
  en çok 5 $.
- **Ajans büyüme primi:** önceki aya göre toplam elmasını %20 artıran ajansa ek %1. Maliyet: büyüyen ajansın netinin %1'i.

## 16. Panelde uygulama (sırayla)

1. Plan seçilir (öneri: **Plan A**). Yayıncı ve ajanslara **en az 15 gün önce** duyurulur.
2. **Ayın 1'inde:** Ayarlar → Ajans ve maaş → Maaş tabloları → **Sesli** → "Hazır tarife" → Plan A → Önizleme
   (geri dönüş oranı) → Kaydet (owner + 2FA). Aynısı **Görüntülü** sekmesinde yapılır.
   Kayıt açık dönemin tahminlerini hemen yeniden hesaplar; bu yüzden ay ortasında kaydedilmez.
3. **Geri dönüş:** aynı ekranda "Önceki tabloyu yükle" → Kaydet. Her kayıtta eski tablo denetim kaydına yazılır.
4. **Coin paketleri:** Mali kayıtlar → Coin paketleri: 4 yeni paket ve Play ürün kimlikleri. Play Console'da aynı
   kimlikler §10'daki Play fiyatlarıyla açılır.
5. **Bayi:** Bayi Mağazası → paket fiyatları ve aylık kademe (§11).
6. **Hediye ve mağaza:** Mağaza ve hediye → Katalog (§12, §13).
7. **Fasulye kurları:** Fasulye Cüzdanı → ayarlar (§14).

## 17. Mali müşavire sorulacaklar

- Coin satışında KDV %20 ve faturalama (web, havale, bayi, Play).
- Yayıncı ödemeleri: 20/B istisnası mı, GVK 94 stopajı mı; Azerbaycan'daki yayıncılar.
- Bayi satışının muhasebesi (komisyon mu, alım-satım mı).
- Google Play gelirinin vergilendirilmesi ve Google faturaları.
- İade ve ters ibrazda KDV düzeltmesi.
- Ücretsiz Coin'in (ödül, etkinlik) vergisel durumu.
- Dijital hizmet vergisi muafiyetinin teyidi.

## 18. Kaynaklar (çoğu aracı site; doğrulanmamış)

- Bigo: [Buffget — Beans to USD](https://buffget.com/news/bigo-live-host-salary-calculation-how-to-convert-beans-to-usd-official-formula-16xqsqm), [TOPUPlive — Diamonds price](https://www.topuplive.com/news/bigo-live-diamonds-price-guide.html)
- MICO: [BitTopup — host salary chart](https://news.bittopup.com/news/mico-host-salary-chart-2025-200--6k-agency-rates), [BitTopup — agency commission](https://news.bittopup.com/news/mico-live-agency-commission-50-85-host-rates-explained), [BitTopup — payout](https://bittopup.com/article/MICO-Live-2025-Payout-286-Diamonds1-5K-Net-After-Fees-Taxes), [BitTopup — coins 2026](https://bittopup.com/article/MICO-Live-Coins-2026-Price-Changes-How-to-Buy-Guide), [Topuplist — withdrawal](https://topuplist.com/blogs/detail/mico-diamonds-withdrawal-guide)
- YoHo: [Buffget — solo vs agency](https://buffget.com/news/yoho-beans-to-usd-solo-vs-agency-earnings-explained), [Lootbar — host earnings](https://www.lootbar.com/blog/en/yoho-host-earnings-realistic-income-breakdown.html)
- Xena: [Buffget — host salary 2026](https://buffget.com/news/xena-live-host-salary-2026-coins-rate-and-withdrawal-guide), [BitTopup — agency 2026](https://bittopup.com/article/Xena-Live-Agency-2026-Free-Join-Tier-System-What-New-Hosts-Actually-Earn)
- Platform karşılaştırmaları: [TTCalculator](https://ttcalculator.net/learn/tiktok-vs-youtube-vs-twitch-live/), [Statista — creators' cut](https://www.statista.com/statistics/1394689/live-streaming-video-content-creators-cut), [Influencer Marketing Hub](https://influencermarketinghub.com/live-gifting-earnings/)
- Google Play: [Resmî — lower service fees](https://support.google.com/googleplay/android-developer/answer/16954621?hl=en), [Google Türkiye blogu](https://blog.google/intl/tr-tr/sirket-haberleri/google-play-is-modeli-ile-ilgili-guncellemeler/), [Chip](https://www.chip.com.tr/guncel/google-play-turkiyede-kapilari-aciyor-alternatif-odeme-31-aralika-kadar-geliyor_185499.html)
- Dijital hizmet vergisi: [PwC Türkiye](https://www.pwc.com.tr/tr/hizmetlerimiz/vergi/bultenler/2025/dijital-hizmet-vergisi-oranini-degistiren-cumhurbaskani-karari-yayimlandi.html), [Alo Maliye](https://www.alomaliye.com/2025/12/25/dijital-hizmet-vergisi-oranlari-tablosu-ve-aciklamalar/)
- 20/B ve Play gelirleri: [Alo Maliye — 20/B](https://www.alomaliye.com/2026/02/21/sosyal-icerik-ureticilerine-yapilan-odemelerden-gelir-vergisi-ve-kdv-uygulamasi/), [Öner Hukuk](https://oner.av.tr/sosyal-icerik-ureticilerinin-vergilendirilmesi/), [Alo Maliye — App Store / Play](https://www.alomaliye.com/2026/02/18/app-store-ve-google-playden-elde-edilen-gelirler-nasil-vergilendirilir/)
- Sanal POS: [Karekod](https://karekod.org/blog/sanal-pos-komisyon-oranlari/), [Ticimax — PayTR](https://www.ticimax.com/blog/paytr-komisyon-oranlari)

## Ek A. Plan A — 44 seviye

| Seviye | Elmas kotası | Sesli maaş | Görüntülü maaş | Ajans primi |
|---|---:|---:|---:|---:|
| 1 | 200K | $7 | $11 | $1 |
| 2 | 300K | $11 | $17 | $2 |
| 3 | 500K | $20 | $30 | $4 |
| 4 | 800K | $33 | $49 | $7 |
| 5 | 1,2M | $50 | $74 | $11 |
| 6 | 1,6M | $68 | $99 | $15 |
| 7 | 2,2M | $95 | $136 | $20 |
| 8 | 2,8M | $123 | $173 | $26 |
| 9 | 3,6M | $161 | $222 | $34 |
| 10 | 5M | $227 | $309 | $47 |
| 11 | 6,25M | $287 | $386 | $59 |
| 12 | 7,5M | $348 | $464 | $71 |
| 13 | 10M | $470 | $619 | $95 |
| 14 | 12,5M | $595 | $773 | $119 |
| 15 | 15M | $720 | $928 | $142 |
| 16 | 20M | $973 | $1.238 | $190 |
| 17 | 25M | $1.229 | $1.547 | $238 |
| 18 | 30M | $1.488 | $1.857 | $285 |
| 19 | 35M | $1.749 | $2.166 | $333 |
| 20 | 40M | $2.011 | $2.476 | $380 |
| 21 | 45M | $2.274 | $2.785 | $428 |
| 22 | 50M | $2.539 | $3.095 | $476 |
| 23 | 75M | $3.879 | $4.642 | $714 |
| 24 | 100M | $5.238 | $6.190 | $952 |
| 25 | 125M | $6.547 | $7.738 | $1.190 |
| 26 | 150M | $7.857 | $9.285 | $1.428 |
| 27 | 200M | $10.476 | $12.380 | $1.904 |
| 28 | 250M | $13.095 | $15.476 | $2.380 |
| 29 | 300M | $15.714 | $18.571 | $2.857 |
| 30 | 350M | $18.333 | $21.666 | $3.333 |
| 31 | 400M | $20.952 | $24.761 | $3.809 |
| 32 | 450M | $23.571 | $27.857 | $4.285 |
| 33 | 500M | $26.190 | $30.952 | $4.761 |
| 34 | 550M | $28.809 | $34.047 | $5.238 |
| 35 | 600M | $31.428 | $37.142 | $5.714 |
| 36 | 650M | $34.047 | $40.238 | $6.190 |
| 37 | 700M | $36.666 | $43.333 | $6.666 |
| 38 | 750M | $39.285 | $46.428 | $7.142 |
| 39 | 1B | $52.380 | $61.904 | $9.523 |
| 40 | 1,25B | $65.476 | $77.380 | $11.904 |
| 41 | 1,5B | $78.571 | $92.857 | $14.285 |
| 42 | 1,75B | $91.666 | $108.333 | $16.666 |
| 43 | 2B | $104.761 | $123.809 | $19.047 |
| 44 | 2,5B | $130.952 | $154.761 | $23.809 |

## Ek B. Plan B — 44 seviye

| Seviye | Elmas kotası | Sesli maaş | Görüntülü maaş | Ajans primi |
|---|---:|---:|---:|---:|
| 1 | 200K | $8 | $12 | $1 |
| 2 | 300K | $13 | $19 | $2 |
| 3 | 500K | $22 | $33 | $4 |
| 4 | 800K | $36 | $53 | $7 |
| 5 | 1,2M | $56 | $80 | $11 |
| 6 | 1,6M | $76 | $106 | $15 |
| 7 | 2,2M | $106 | $146 | $20 |
| 8 | 2,8M | $136 | $186 | $26 |
| 9 | 3,6M | $178 | $240 | $34 |
| 10 | 5M | $251 | $333 | $47 |
| 11 | 6,25M | $317 | $416 | $59 |
| 12 | 7,5M | $383 | $500 | $71 |
| 13 | 10M | $518 | $666 | $95 |
| 14 | 12,5M | $654 | $833 | $119 |
| 15 | 15M | $791 | $1.000 | $142 |
| 16 | 20M | $1.068 | $1.333 | $190 |
| 17 | 25M | $1.348 | $1.666 | $238 |
| 18 | 30M | $1.631 | $2.000 | $285 |
| 19 | 35M | $1.915 | $2.333 | $333 |
| 20 | 40M | $2.201 | $2.666 | $380 |
| 21 | 45M | $2.488 | $3.000 | $428 |
| 22 | 50M | $2.777 | $3.333 | $476 |
| 23 | 75M | $4.236 | $5.000 | $714 |
| 24 | 100M | $5.714 | $6.666 | $952 |
| 25 | 125M | $7.142 | $8.333 | $1.190 |
| 26 | 150M | $8.571 | $10.000 | $1.428 |
| 27 | 200M | $11.428 | $13.333 | $1.904 |
| 28 | 250M | $14.285 | $16.666 | $2.380 |
| 29 | 300M | $17.142 | $20.000 | $2.857 |
| 30 | 350M | $20.000 | $23.333 | $3.333 |
| 31 | 400M | $22.857 | $26.666 | $3.809 |
| 32 | 450M | $25.714 | $30.000 | $4.285 |
| 33 | 500M | $28.571 | $33.333 | $4.761 |
| 34 | 550M | $31.428 | $36.666 | $5.238 |
| 35 | 600M | $34.285 | $40.000 | $5.714 |
| 36 | 650M | $37.142 | $43.333 | $6.190 |
| 37 | 700M | $40.000 | $46.666 | $6.666 |
| 38 | 750M | $42.857 | $50.000 | $7.142 |
| 39 | 1B | $57.142 | $66.666 | $9.523 |
| 40 | 1,25B | $71.428 | $83.333 | $11.904 |
| 41 | 1,5B | $85.714 | $100.000 | $14.285 |
| 42 | 1,75B | $100.000 | $116.666 | $16.666 |
| 43 | 2B | $114.285 | $133.333 | $19.047 |
| 44 | 2,5B | $142.857 | $166.666 | $23.809 |

## Ek C. Bugünkü tablo — 44 seviye

| Seviye | Elmas kotası | Sesli maaş | Görüntülü maaş | Ajans primi |
|---|---:|---:|---:|---:|
| 1 | 200K | $15 | $15 | $2 |
| 2 | 300K | $23 | $23 | $4 |
| 3 | 500K | $39 | $39 | $8 |
| 4 | 800K | $60 | $60 | $15 |
| 5 | 1,2M | $86 | $86 | $25 |
| 6 | 1,6M | $96 | $96 | $36 |
| 7 | 2,2M | $132 | $132 | $51 |
| 8 | 2,8M | $168 | $168 | $61 |
| 9 | 3,6M | $216 | $216 | $81 |
| 10 | 5M | $300 | $300 | $114 |
| 11 | 6,25M | $375 | $375 | $143 |
| 12 | 7,5M | $470 | $470 | $150 |
| 13 | 10M | $630 | $630 | $194 |
| 14 | 12,5M | $790 | $790 | $240 |
| 15 | 15M | $950 | $950 | $285 |
| 16 | 20M | $1.350 | $1.350 | $350 |
| 17 | 25M | $1.688 | $1.688 | $437 |
| 18 | 30M | $2.025 | $2.025 | $525 |
| 19 | 35M | $2.362 | $2.362 | $613 |
| 20 | 40M | $2.700 | $2.700 | $700 |
| 21 | 45M | $3.038 | $3.038 | $787 |
| 22 | 50M | $3.375 | $3.375 | $875 |
| 23 | 75M | $5.062 | $5.062 | $1.313 |
| 24 | 100M | $6.750 | $6.750 | $1.750 |
| 25 | 125M | $8.438 | $8.438 | $2.187 |
| 26 | 150M | $10.125 | $10.125 | $2.625 |
| 27 | 200M | $13.500 | $13.500 | $3.500 |
| 28 | 250M | $16.875 | $16.875 | $4.375 |
| 29 | 300M | $20.250 | $20.250 | $5.250 |
| 30 | 350M | $23.625 | $23.625 | $6.125 |
| 31 | 400M | $27.000 | $27.000 | $7.000 |
| 32 | 450M | $30.375 | $30.375 | $7.875 |
| 33 | 500M | $33.750 | $33.750 | $8.750 |
| 34 | 550M | $37.125 | $37.125 | $9.625 |
| 35 | 600M | $40.500 | $40.500 | $10.500 |
| 36 | 650M | $43.875 | $43.875 | $11.375 |
| 37 | 700M | $47.250 | $47.250 | $12.250 |
| 38 | 750M | $50.625 | $50.625 | $13.125 |
| 39 | 1B | $67.500 | $67.500 | $17.500 |
| 40 | 1,25B | $84.375 | $84.375 | $21.875 |
| 41 | 1,5B | $101.250 | $101.250 | $26.250 |
| 42 | 1,75B | $118.125 | $118.125 | $30.625 |
| 43 | 2B | $135.000 | $135.000 | $35.000 |
| 44 | 2,5B | $168.750 | $168.750 | $43.750 |
