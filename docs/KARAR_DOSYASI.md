# Karar dosyası: canlıya geçiş öncesi onayınızı bekleyen kararlar

> **Durum (6 Aralık 2026):** Bu dosya yalnız karar vermeniz için hazırlandı. Canlıda **hiçbir işlem yapılmadı**:
> dağıtım, migration, SDUI yayını, finans taşıması, Oracle kaynağı ya da ücretli işlem yok. Canlı veritabanına
> bağlanılmadı. Kararlarınız gelince bile her canlı adım için ayrıca açık onayınız istenecek.

> **Güncelleme (6 Aralık 2026):** Ayrıntılar ve bu oturumdaki testler `docs/KARAR_SON_NETLESTIRME.md` belgesinde.
> Değişenler: (1) finansta **iki kişi onayı yok, tüm onaylar yalnız owner**; (2) canlı sunucu `main` dalını
> otomatik kurduğu için dağıtımda büyük olasılıkla **131–137** çalışır (yalnız 134–137 değil); (3) "Bu sürüme dön"
> o sürümün yayın oranını da geri getirir; (4) giriş yapmamış kullanıcı SDUI'yi hiçbir oranda almaz.

Kararlarınızı en kolay şu biçimde iletebilirsiniz: `11.1 evet`, `11.3 tek satış 3.000.000`, `B-2 seçenek 1` gibi.

İçindekiler:
1. Migration 134–137: tek tablo
2. 14 finans iş kuralı kararı
3. B sunucusu seçenekleri
4. %1 SDUI yayını nasıl işler
5. RNNoise test APK'sı ve test belgesi
6. Oracle ön kontrol betiği ve yetki sınırım

---

## 1. Migration 134–137

### 1.1 Önce bilmeniz gereken tek kural

**Dağıtım = migration.** Sunucu imajı açılırken bekleyen migration'ları kendiliğinden çalıştırır, sunucu ancak bundan
sonra başlar. Yani "kodu dağıt ama migration'ı çalıştırma" diye bir seçenek yok. İkisine **birlikte** onay verilir.
Dağıtım ayrıca bu daldaki kod düzeltmelerini de canlıya getirir (müzik kısma düzeltmesi, panel düzeltmeleri, modül
taşımaları).

### 1.2 Tek tablo

| # | Ne değişir | Canlıya etkisi (kullanıcı ne görür) | Kendiliğinden çalışma riski | Geri dönüş adımları |
|---|---|---|---|---|
| **134** | Ayarlar tablosuna `music_media_path` adlı **kapalı** bir deneme anahtarı eklenir (1 satır) | **Hiçbir şey.** Anahtar kapalı. Açılsa bile yalnız listeye eklenen en çok 5 test kullanıcısında çalışır | **Çok düşük.** Aynı satır zaten varsa dokunmaz, üzerine yazmaz | 1) Panelde anahtarı kapalı tutmak yeterli (10 sn içinde geçerli). 2) İstenirse geri alma betiği satırı siler. Ön koşul yok |
| **135** | Haftalık etkinlik **Coin ödülüne** veritabanı kilidi eklenir. Veri yazılmaz | Kullanıcı bir şey görmez. Yöneticiler için: Coin ödülünü **yalnız owner** değiştirebilir (bugün de uygulama böyle). Coin dışı alanlar (eşya, WIP, kurallar, açık/kapalı) eskisi gibi | **Düşük, ama bir davranış farkı var:** kod eski sürüme dönerse owner'ın Coin ödülü değişikliği kaydedilmez, hata verir. Veri bozulmaz, güvenli taraftadır. İleride Coin ödülünü değiştiren bir migration yazılırsa reddedilir | Geri alma betiği kilidi kaldırır. Ön koşul yok, veri değişmez. Sonuç: koruma yalnız uygulamada kalır (bugünkü durum) |
| **136** | İki sunuculu yapı için **3 boş tablo** eklenir | **Hiçbir şey.** Tek sunucu modunda tablolar boş kalır, kimse yazmaz | **Çok düşük.** Yalnız ekleme yapar; tablo varsa dokunmaz. Para tablolarına yetki vermez | Geri alma betiği 3 tabloyu siler. **Ön koşul:** bekleyen iç çağrı sayısı 0 olmalı (tek sunucuda her zaman 0) |
| **137** | 5 ekran yuvasına (`events`, `family`, `settings`, `profile_sections`, `agency`) **taslak** yazılır, yayınlanmaz | **Hiçbir şey.** Yayın yapılmadıkça uygulama yerleşik ekranı gösterir | **Çok düşük.** Panelden elle düzenlenmiş ya da yayınlanmış bir yuvaya dokunmaz | Geri alma betiği taslakları boşaltır. **Ön koşul:** yuva yayınlandıysa önce panelden "Acil kapat" |
| **Ortak** | Dört dosyanın hiçbiri kullanıcı, bakiye, Coin, Diamond, Fasulye, WIP, bayi, ödeme ya da maaş tablolarına dokunmaz | — | Her dosya tek parça çalışır: hata olursa o dosya hiç uygulanmamış sayılır. Prova: test veritabanında geri al → uygula → geri al → yeniden uygula, **43/43 + 43/43**; 15 para/kimlik tablosu bayt bayt aynı kaldı | Ters sırayla geri alınır: 137 → 136 → 135 → 134. Kodun eski sürüme dönmesi otomatik güncellemenin sağlık kontrolüyle olur |

### 1.3 Canlıya geçiş sırası (onayınızdan sonra, YAPILMADI)

| Adım | Ne yapılır | Kim |
|---|---|---|
| 1 | Panelden şifreli yedek alınır ve yedeğin açıldığı doğrulanır | Siz |
| 2 | Yalnız okuyan ön kontrol: son migration 133 mü, deneme anahtarı yok mu, 5 yuva boş mu | Siz (sorgular hazır) |
| 3 | Dağıtım: imaj açılır, 134–137 uygulanır, sunucu başlar | Onayınızla |
| 4 | Son kontrol: sağlık ekranı yeşil, kilit kurulu, panelde etkinliğin Coin dışı alanı kaydediliyor | Siz / birlikte |
| 5 | Sorun olursa: geri alma betikleri ters sırayla | Onayınızla |

**Önerdiğim karar:** Onaylayın; en az trafik saatinde (bkz. B-5), yedek alındıktan hemen sonra.
Ayrıntı: `docs/MIGRATION_134_137_PLANI.md`.

---

## 2. Finans iş kuralı kararları (14 karar)

Bu kurallar finans uçları B sunucusuna taşınırken geçerli olacak. **Hiçbiri uygulanmadı.** "Bugün" sütunu canlıdaki
davranıştır. Kararınız gereği tüm finans yazma işlemleri **yalnız owner**a bağlanır; üst yöneticilerin finans yetkisi kalkar. Bu, yetkisi çalınmış bir üst yönetici hesabının para üretmesini veya para çıkarmasını engeller. Bedeli: owner hesabı
tek anahtar olur (önlemler: `docs/KARAR_SON_NETLESTIRME.md` bölüm 2.3).

| # | Konu | Bugün | Önerilen yeni davranış | Güvenlik etkisi | Önerdiğim varsayılan |
|---|---|---|---|---|---|
| 11.1 | Yöneticinin bir bayinin stoğundan kullanıcıya Coin geçirmesi | Herhangi bir üst yönetici, owner olmadan, herhangi bir bayinin stoğundan herhangi bir kullanıcıya Coin geçirebilir | Bu işlem **kaldırılır**. Gerçekten gerekirse yalnız owner, B yönetiminde | **Yüksek kazanç.** Bugün en geniş tek kişilik Coin aktarma yolu bu. Kaldırılınca ele geçirilmiş bir yönetici hesabı bayi stoğunu boşaltamaz | **Evet, kaldırılsın** |
| 11.2 | Bayilerin giriş yöntemi | Uygulama oturumu + sözleşme onayı | B sunucusunun kendi oturumu + bayiye **iki adımlı doğrulama (TOTP) zorunlu** | **Yüksek kazanç.** Bayinin telefonu ya da şifresi ele geçse bile doğrulama kodu olmadan satış yapılamaz. Bedeli: bayiler için yeni bir giriş adımı | **Evet.** Bayilere taşımadan en az 1 hafta önce duyuru ve kurulum rehberi |
| 11.3 | Sabit tutar limitleri | **Yok.** Yalnız istek sayısı sınırı var (ör. saatte 60 satış) | Bayi başına tek satış en çok **5.000.000**, günlük **50.000.000** Coin. Tüm bayilerin saatlik toplamı son 30 günün saatlik ortalamasının **5 katını** geçerse satışlar otomatik dondurulur. Bir kullanıcıya bayilerden günlük en çok **100.000.000** Coin | **Yüksek kazanç.** Hata ya da hırsızlık olursa zarar bu tutarlarla sınırlı kalır. Değerler gerçek işlemlerden düşük seçilirse dürüst bayiler takılır | **Evet, önerilen değerlerle.** Siz son 90 günün en büyük gerçek satışına bakın (yalnız okuyan rapor); limit bunun yaklaşık 2 katı olsun. İlk ay gözden geçirilir |
| 11.4 | Fasulye çekimini "ödendi" yapmak (gerçek para çıkışı) | Tek bir üst yönetici yeterli | **Yalnız owner**, para gönderilmeden önce, her işlemde doğrulama koduyla. **500 $** üstü tutar ikinci kez yazılarak onaylanır; günlük **2.000 $** aşımında owner'a uyarı | **Orta-yüksek kazanç.** Para çıkışı üst yöneticilerden alınıp owner'a bağlanır. İki kişi onayı yok (kararınız) | **Evet, yalnız owner** |
| 11.5 | Elle havale / USDT ödemesini "geldi" diye onaylamak (Coin üretir) | Tek owner | **Yalnız owner** (bugünkü gibi), B yönetiminde, Coin yazılmadan önce. **5.000 TL / 150 USDT** üstünde tutar ikinci kez yazılır | **Küçük kazanç** (yanlış tuşa karşı). İki kişi onayı yok (kararınız) | **Evet, yalnız owner** |
| 11.6 | Bayi stoğu üretme, ödül stoğu, yükleme onayı | Owner + 2FA, tek kişi | **Yalnız owner** başlatır ve tamamlar, her işlemde doğrulama kodu; 11.3 limitleri owner için de geçerli | Değişmez (owner zaten tek yetkili); limitler eklenir | **Evet, yalnız owner** |
| 11.7 | Kademe, kampanya, paket ve ödeme yöntemi ayarları | Tek üst yönetici | **Yalnız owner**, B yönetiminde | **Orta kazanç.** Bonus ve fiyat ayarı üst yöneticilerden alınır | **Evet, yalnız owner** |
| 11.8 | 5 dakikalık zamanlanmış satış | Teslim anında kullanıcı aktif değilse Coin bayinin stoğuna geri döner | **Aynen korunur.** B bekletir, teslim anında A'ya yazar | Değişmez | **Aynen korunsun** |
| 11.9 | Aile katkısı | Bayi satışı, web ve Play yüklemesi aile katkısı yazar (web'de yalnız paket Coin'i) | **Aynen korunur.** A, Coin'i yazarken katkıyı da yazar | Değişmez | **Aynen korunsun** |
| 11.10 | Kullanıcı hareket dökümünde Coin'in kaynağı | Bayi satışı / web yükleme / Play yükleme olarak görünür | **Aynen korunur.** A yalnız bu üç türü kabul eder | **Küçük kazanç.** B'den gelen beklenmeyen bir tür reddedilir | **Aynen korunsun** |
| 11.11 | Fasulye → bayi Coin kuru | A panelinden ayarlanır | Kuru **B** belirler. A gördüğü kuru da gönderir; uyuşmazsa B işlemi reddeder | **Orta kazanç.** A ele geçse bile kuru değiştirip fazla Coin alamaz | **Evet** |
| 11.12 | Bayi API'si kullanılınca sözleşmenin otomatik kabulü | Kabul kaydı A'da tutulur | B, A'ya "otomatik kabul" bildirimi gönderir; kayıt yine A'da | Değişmez (kayıt aynı yerde) | **Evet** |
| 11.13 | A yönetim panelinden finans ekranları | Panel finans tablolarını doğrudan okur ve yazar | A paneli B'den **yalnız okur**. Para hareketi yaratan her işlem B yönetiminde | **Yüksek kazanç.** A paneli ele geçse bile para hareketi yaratılamaz. Bedeli: finans işlemleri için ikinci bir yönetim ekranı | **Evet** |
| 11.14 | Google Play iadesi | Coin bakiyesi kadar geri alınır; bakiye yetmezse eksik kısım kayda geçer | **Aynen korunur** | Değişmez | **Aynen korunsun** |

**Özet:** 10 karar "evet" (davranış değişir), 4 karar "aynen korunsun" (11.8, 11.9, 11.10, 11.14). Değişen kararlar
bayi, ödeme ve yönetici akışlarını etkiler; kullanıcının hediye, oda ve sohbet deneyimi değişmez.

**Kararınız:** iki kişi onayı yok; 11.4–11.7 ve 11.13'teki yazma işlemleri **yalnız owner**. Riskler ve önlemler: `docs/KARAR_SON_NETLESTIRME.md` bölüm 2.3.
Ayrıntı ve uç listesi: `docs/B_SUNUCUSU_FINANS_UCLARI.md`.

---

## 3. B sunucusu seçenekleri

> **Hiçbir kaynak oluşturulmadı, ücretli işlem yapılmadı, Oracle hesabınıza erişimim yok.** Ücretler Oracle'ın liste
> fiyatlarına göre **tahminidir**. Kesin rakam için oracle.com/cloud/costestimator kullanın ya da ön kontrol çıktısını
> iletin.

### B-1 Bölge

| Seçenek | Artı | Eksi | Tahmini ek ücret |
|---|---|---|---|
| **1. A ile aynı bölge** (A'nın adresi Frankfurt bölgesine işaret ediyor; ön kontrolle doğrulanacak) | İki sunucu aynı özel ağda konuşur, internete çıkmaz. Gecikme 1 ms altı. Ücretsiz kota bu bölgede geçerli | İki sunucu aynı veri merkezi arızasından etkilenir (yedekler ayrı tutulur) | 0 $ |
| 2. Başka bir AB bölgesi | Bölge arızasında B ayakta kalabilir | Bölgeler arası özel bağlantı (DRG eşleme) gerekir: kurulum karmaşık. Gecikme 10–30 ms. Ücretsiz sunucu kotası yalnız ana bölgede geçerli, B ücretli olur | ~14 $/ay + veri aktarımı |

**Önerim: Seçenek 1.**

### B-2 Ücret

B için gereken boyut: 1 işlemci çekirdeği (OCPU), 6 GB bellek, 50 GB disk.

| Seçenek | Koşul | Tahmini aylık |
|---|---|---|
| **1. Ücretsiz kota içinde** | Hesaptaki ücretsiz Ampere (A1) kotası 4 çekirdek / 24 GB ise ve A 2 / 12 kullanıyorsa B sığar. Ön kontrol bunu gösterir | **0 $** (disk 200 GB'lık ücretsiz kotaya sığar; Bastion ve NAT ücretsiz) |
| 2. Kota yetmezse kullandıkça öde | 1 çekirdek × ~0,01 $/saat + 6 GB × ~0,0015 $/saat | **~14 $/ay** (≈ 7,4 $ işlemci + 6,7 $ bellek) |
| Ek: yedek deposu | Ücretsiz nesne deposu 20 GB. Yedekler bunu aşarsa | GB başına ~0,026 $/ay (100 GB ≈ 2,6 $) |

Not: Hesap "yalnız ücretsiz" türdeyse Oracle uzun süre boşta görünen ücretsiz sunucuları geri alabilir. Finans
sunucusu için hesabın **kullandıkça öde** türüne geçirilmesi ve **aylık bütçe uyarısı** (ör. 20 $, %50 ve %100'de
e-posta) önerilir. Kota içinde kaldıkça fatura yine 0 $ olur.

**Önerim:** Ücretsiz kota içinde, hesap kullandıkça öde türünde + 20 $ bütçe uyarısı. Kararı ön kontrol çıktısından
sonra kesinleştirelim.

### B-3 Alan adı

Bugün A, ücretsiz `sslip.io` adresiyle çalışıyor.

| Seçenek | Yıllık | Artı | Eksi |
|---|---|---|---|
| **1. Kendi `.com` alan adınız** (ör. `pay.<alanadi>.com`) | ~10–15 $ | Sizin denetiminizde. PayTR geri dönüş adresi ve bayi girişi için güvenilir, kalıcı adres. Cloudflare ücretsiz planıyla yönetim girişi korunabilir | Satın alma ve DNS ayarı sizde |
| 2. `.com.tr` alan adı | ~benzer (kayıt firmasına göre) | Türkiye'deki kullanıcılar için tanıdık | Kayıt adımları `.com`'a göre biraz daha uzun olabilir |
| 3. `sslip.io` ile devam | 0 $ | Hemen kullanılabilir | Adres size ait değil, IP değişince değişir. Ödeme ve finans için **önerilmez** |

**Önerim: Seçenek 1.** İki alt adres: `pay.` (ödeme ve bayi) + B yönetimi için yalnız giriş yapan kişilerin
açabildiği ayrı bir adres (Cloudflare Access, 50 kullanıcıya kadar ücretsiz). Satın almayı siz yaparsınız.

### B-4 B yöneticisi: yalnız owner (kararınız)

İki kişi onayı kaldırıldı. B'de tek finans yetkilisi **owner**dır; diğer yöneticiler B'ye erişemez. Hesap kurtarma
planı ve tek owner modelinin riskleri: `docs/KARAR_SON_NETLESTIRME.md` bölüm 2.3 ve 3.3.

### B-5 Bakım saati

Taşıma günü yaklaşık **15 dakika** finans işlemleri durur. Bu sürede uygulama, odalar, sohbet ve hediye çalışır;
yalnız Coin satın alma, bayi satışı ve çekim bekler.

| Seçenek | Artı | Eksi |
|---|---|---|
| **1. Hafta içi 04:00–05:00 (Türkiye saati)** | Genelde en az satış olan saat | Sizin ve ikinci yöneticinin uyanık olması gerekir |
| 2. Pazar 09:00–10:00 | Sabah, dinlenmiş olunur | Hafta sonu trafiği daha yüksek olabilir |
| 3. Panel ölçümlerine göre siz seçin | Gerçek veriye dayanır | Önce panelde saatlik satış grafiğine bakmanız gerekir |

**Önerim:** Seçenek 1, ama kesin saati panel ölçümleriyle (en az satış olan saat) doğrulayın. Bayilere 48 saat önce
duyuru.

### B-6 Gizli bilgilerin saklanması (PayTR, TronGrid, Google anahtarları)

| Seçenek | Ücret | Artı | Eksi |
|---|---|---|---|
| **1. OCI Vault** | Ücretsiz kota içinde (sınırları Oracle belgesinden doğrulayın) | Anahtarlar diskte düz yazı durmaz. Kim ne zaman okudu kayda geçer. Değiştirmek kolay | Kurulumu biraz daha uzun |
| 2. Sunucuda yalnız yöneticinin okuyabildiği dosya | 0 $ | En basit | Disk görüntüsü ya da yanlış yedekle sızabilir; erişim kaydı yok |
| 3. Şifreli dosya, şifre anahtarı Vault'ta | 0 $ | Dosya kopyalansa bile işe yaramaz | İki parçayı yönetmek gerekir |

**Önerim: Seçenek 1.** Taşımadan sonra PayTR ve Google anahtarları **yenilenmeli** (bugüne kadar A'da durdukları için).
Bunu yalnız siz yapabilirsiniz.

---

## 4. %1 SDUI yayını nasıl işler

SDUI: ekranın düzenini uygulamayı güncellemeden panelden değiştirmek. 5 yuvanın taslağı hazır; yayın yapılmadı.

| Konu | Nasıl çalışır |
|---|---|
| **Kim görür (%1)** | Her kullanıcı her ekran için 0–99 arası **sabit** bir numara alır. Numara, kullanıcı kimliği ve ekran adından hesaplanır. %1'de numarası 0 olanlar görür. Aynı kişi her açılışta aynı sonucu alır: bir görüp bir görmemek olmaz |
| **Oran artınca** | %1'de görenler %10'da da görür, yeni kişiler eklenir. Kimse geri düşmez |
| **Farklı ekranlar** | Her ekranın grubu ayrıdır. `events`'i gören %1 ile `family`'yi gören %1 farklı kişilerdir |
| **Giriş yapmamış kullanıcılar** | **Hiçbir oranda** görmez (%100 dahil); sunucu oturumsuz isteği reddeder, uygulama yerleşik ekranı gösterir (test edildi) |
| **Sürüm koşulu** | En düşük sürüm **2.163.7** verilir. Daha eski uygulamalar yeni düzeni hiç almaz, yerleşik ekranı görür. Uygulamanın tanımadığı bir parça varsa o parça atlanır, uygulama çökmez |
| **Bozuk düzen** | Boş ya da bozuk bir düzen telefona kaydedilmez; kullanıcı eldeki ekranı görmeye devam eder |
| **Yanlışlıkla geniş yayın** | Panel varsayılan olarak %1 ile yayınlar. %10'un üstü için ayrıca "Emin misiniz?" sorar |
| **Kimin yaptığı** | Her yayın ve oran değişikliği sunucu kaydına yöneticinin kimliğiyle yazılır |

### Hata takibi

| Kaynak | Ne gösterir | Sınırı |
|---|---|---|
| Panel → Güvenlik → **İstemci hataları** | Telefonda yakalanan hatalar: kullanıcı, uygulama sürümü, cihaz, hata metni. En sık hatalar özetlenir. 30 gün / son 5.000 kayıt | Hata **hangi ekranda** oldu bilgisini ayrıca taşımaz; hata metninden anlaşılır |
| Panel → Sistem izleme → ölçümler | Son 24 saatin istemci hata sayısı | Toplam sayı; %1'de küçük artışlar gözden kaçabilir |
| Kullanıcı şikâyetleri / destek | Görsel sorunlar (yanlış yazı, bozuk düzen) | Elle takip |

%1 yaklaşık her 100 kullanıcıdan biri demektir; sorun az sayıda kişiyi etkiler, ama hata sinyali de zayıf olur. Bu
yüzden her basamakta en az 1 gün beklenir. *(İsteğe bağlı iyileştirme: bir sonraki APK'da hatalara ekran adı
eklenebilir. Bu bir kod değişikliğidir, onayınızı bekler.)*

### Geri alma

| Yol | Ne yapar | Ne zaman etkili olur |
|---|---|---|
| **"Acil kapat"** (oran %0) | Yuvayı herkes için kapatır | Sunucu en geç **30 saniyede** yansıtır. Telefon, kullanıcı o ekranı **bir sonraki açışında** (internet varsa) yerleşik ekrana döner ve kayıtlı kopyayı siler. Ekran açıkken anında değişmez. İnternetsiz kullanıcı bağlanana kadar kayıtlı kopyayı görür |
| **"Bu sürüme dön"** | Daha önce yayınlanmış bir sürüme döner. **O sürümün yayın oranını da geri getirir** (ör. %1) | Aynı süreler; dönüşten sonra oranı kontrol edin |
| Yeni APK | Gerekmez | — |

### Önerilen yayın planı

| Basamak | Oran | Bekleme | Geçiş koşulu |
|---|---|---|---|
| 0 | Panelde "Önizle (2.163.7 gözüyle)" | — | Görüntü doğru |
| 1 | **%1**, en düşük sürüm 2.163.7, **tek yuva** | 1 gün | Yeni hata türü yok, şikâyet yok |
| 2 | %10 | 1 gün | Aynı |
| 3 | %50 | 1 gün | Aynı |
| 4 | %100 | — | Tüm etkin kullanıcılar görür (giriş yapmamışlar hariç) |

**Önerdiğim varsayılan:** Önce migration 137 canlıda olmalı. Beş yuvayı aynı anda değil, **tek tek** yayınlayın. İlk
yuva `settings` olsun: para ya da sıralama göstermez, en düşük risklidir. Ayrıntı: `docs/SDUI_SCREEN_MAP.md`.

---

## 5. RNNoise test APK'sı ve test belgesi

| Bilgi | Değer |
|---|---|
| Doğrudan indirme (GitHub hesabıyla giriş gerekir) | https://github.com/Trlive/Tr-Live/actions/runs/47561535660/artifacts/15951130650 |
| Derleme sayfası | https://github.com/Trlive/Tr-Live/actions/runs/47561535660 |
| Son indirme tarihi | **19 Aralık 2026** |
| Paket adı | `com.trlive.tr_live.rnnoisetest` (normal uygulamanın yanına ayrı kurulur) |
| Sürüm | 2.163.7 (kod 144), Android 7.0 – 16 (API 24–36) |
| APK SHA-256 | `254ad0ffde22272fb53067da01188a540ff18d1c82099565e63b1af023ee0137` |
| ZIP SHA-256 | `1e650dcc985fe45175df517012f6aa2e9a686d24fac5fb490f4b638c6bb353f7` |
| Türkçe kurulum ve test belgesi | `docs/RNNOISE_TEST_APK_KURULUM.md` (9 senaryo) |

APK dosyası ve test belgesi bu mesajla birlikte de gönderildi. **Gerçek telefon testi yapılmadı.** Ses kalitesi,
sizin Omix O1 üzerindeki sonuçlarınız gelene kadar "doğrulandı" sayılmaz.

---

## 6. Oracle ön kontrol betiği ve yetki sınırım

### 6.1 Yetkim

| Soru | Yanıt |
|---|---|
| Oracle hesabınıza erişimim var mı? | **Hayır.** |
| Betiği sizin yerinize çalıştırabilir miyim? | **Hayır.** Sizin hesabınızda işlem yapma yetkim yok. Betiği siz Cloud Shell'de çalıştırırsınız. |
| Sunucu, ağ, kural ya da ücretli bir kaynak oluşturdum mu? | **Hayır.** Hiçbir şey oluşturulmadı ya da doğrulanmadı. |
| Şifre ya da API anahtarı paylaşmanız gerekiyor mu? | **Hayır.** Paylaşmayın. Yalnız betiğin çıktısını iletin. |

### 6.2 Betik ne yapar

`deploy/oracle/b/oci_on_kontrol.sh` yalnız Oracle'ın **okuma** komutlarını (`get`, `list`, kota sorgusu) kullanır.
Oluşturma, değiştirme, silme, sunucu başlatma ya da durdurma komutu **yoktur**. Cloud Shell ücretsizdir; betik ücret
doğurmaz.

| Topladığı bilgi | Neden |
|---|---|
| Bölme (compartment) adı ve bölgedeki veri merkezleri | B'nin nereye kurulacağı |
| Ampere (A1) kotası: toplam, kullanılan, boşta (çekirdek ve bellek) | B'nin ücretsiz sığıp sığmadığı (B-2) |
| Sanal ağlar ve alt ağlar (genel IP'ye kapalı mı, yönlendirme tablosu) | B'nin özel alt ağı için yer |
| Ağ geçitleri: NAT, internet, Oracle hizmet geçidi | B'nin internete yalnız dışa doğru çıkabilmesi |
| Güvenlik grupları ve kuralları | Hangi portların açık olduğu |
| A (ve varsa B) sunucusunun boyutu, durumu, özel ve genel IP'si | A ile B'nin özel ağda konuşması |
| Bütçe ve uyarılar | Ücret sürprizini önlemek |

| Toplamadığı bilgi |
|---|
| Şifre, API anahtarı, SSH anahtarı, sertifika ya da herhangi bir gizli bilgi |
| Veritabanı içeriği, kullanıcı verisi, bakiye ya da finans kaydı |
| Fatura ya da kredi kartı bilgisi |

Çıktıda kaynak kimlikleri (OCID) ve özel IP adresleri bulunur. Bunlar gizli bilgi değildir; isterseniz iletmeden önce
kısaltabilirsiniz.

Kullanım:
```
bash oci_on_kontrol.sh <BOLME_OCID> <A_SUNUCU_OCID>
```

---

## Onayınızı bekleyen işlemler (özet)

| # | İşlem | Bu dosyadaki bölüm | Önerim |
|---|---|---|---|
| 1 | Canlı dağıtım + migration 134–137 (birlikte) | 1 | Onay; yedekten hemen sonra, en az trafik saatinde |
| 2 | 14 finans iş kuralı | 2 | 10 "evet", 4 "aynen korunsun"; onaylar yalnız owner; 11.3 değerleri 90 günlük rapordan sonra |
| 3 | B sunucusu: bölge, ücret, alan adı, bakım saati, gizli bilgi | 3 | Aynı bölge, ücretsiz kota + bütçe uyarısı, kendi alan adınız, tek yetkili owner, hafta içi 04:00, OCI Vault |
| 4 | Üretimde SDUI yayını | 4 | Migration'dan sonra, tek yuva, %1 ile başlayarak |
| 5 | Finans uçlarının B'ye taşınması | 2 + 3 | Kararlar ve B kurulumu bittikten sonra, önce yedek kopyasında prova |

Sizden gelecek bilgiler: Oracle ön kontrol çıktısı ve RNNoise telefon testi sonuçları.
