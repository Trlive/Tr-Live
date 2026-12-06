# Canlıya geçiş: son netleştirme (6 Aralık 2026)

`docs/KARAR_DOSYASI.md` esas alındı. Bu belge o dosyayı **günceller**; çelişen yerde bu belge geçerlidir.

> **Canlıda hiçbir işlem yapılmadı.** Dağıtım, migration, SDUI yayını, finans taşıması ya da Oracle işlemi yok.
> Canlı veritabanına bağlanılmadı. Bütün testler bu oturumda, yerel ve izole test veritabanlarında çalıştırıldı.

**Sizin kararınızla değişen:** finansta **iki kişi onayı yok**. Tüm finans onayları ve Coin üretimi **yalnız owner**
tarafından yapılır.

---

## 1. Migration'lar

### 1.0 Önce düzeltme: canlıya giden migration sayısı 4 değil, büyük olasılıkla 7

| Bulgu | Kanıt | Anlamı |
|---|---|---|
| Canlı sunucu her 5 dakikada GitHub'daki **`main`** dalını çeker ve yeni sürümü kendiliğinden kurar | `deploy/oracle/update.sh` (`BRANCH=main`) | **`main`'e birleştirmek = canlıya dağıtmak.** Ayrı bir "dağıt" düğmesi yok |
| `main`'deki son migration **130** | `main` dalının dosya listesi | Canlı veritabanı `main` ile aynıysa dağıtımda **131–137** birlikte çalışır |
| Bu dal `main`'den 148 commit ileride ve 20 commit geride (zip yüklemeleri) | git karşılaştırması | Dağıtım için önce birleştirme gerekir. Birleştirme ayrı onay ister |

Canlının gerçekte hangi migration'da olduğunu yalnız siz doğrulayabilirsiniz (ön kontrol sorgusu, bölüm 1.5). Önceki
belgede yazan "133 son olmalı" ifadesi doğrulanmamış bir varsayımdı.

131–133'ün yaptıkları:

| # | Ne yapar | Veri değişir mi |
|---|---|---|
| 131 | Eski bahis adlı etkinlik ve oyun kayıtlarını **kapatır ve arşivler** (silmez). Etkinlik silinince mali geçmişin de silinmesini engeller | Evet: eski adlı katalog kayıtları kapalı olur. Bakiye ve defter değişmez |
| 132 | Ayrı **etkinlik defteri** tablosu ve mutabakat için bir sütun ekler | Yeni tablo; mevcut satır değişmez |
| 133 | Sözleşmelere "genel koşullar" türünü ve numara sayacını ekler | Hayır |

131–133 için hazır geri alma betiği **yok**. Geri dönüşü yalnız yedekten olur; bu yüzden bu üçü "geri alınmaz, ileri
düzeltilir" sayılmalıdır.

### 1.1 Şifreli yedek ve geri açma doğrulaması

Canlıdaki betiklerin **kendisi** bu oturumda test veritabanında çalıştırıldı (`tools/yedek_geri_yukleme_provasi.sh`).

| Adım | Ne yapılır | Kim | Başarı koşulu | Bu oturumda test |
|---|---|---|---|---|
| 1 | Panelden "şimdi yedek al" | Siz | Panelde "TAMAM (şifreli)" ve dosya adı | `backup.sh` çalıştı: **TRLB2** başlıklı şifreli dosya |
| 2 | Yedeğin anahtarsız açılmadığını görmek | Betik | Dosya düz gzip olarak açılamaz | ✓ |
| 3 | Yedeği **ayrı bir boş veritabanına** açmak (canlıya değil) | Siz, özel anahtarla | `restore.sh` 4/4 adım tamam | ✓ |
| 4 | Yanlış anahtar denemesi | Betik | Reddedilir, hedefe hiçbir şey yazılmaz | ✓ reddedildi, hedefte 0 tablo |
| 5 | Kaynak ile açılan kopyayı karşılaştırmak | Betik | Tüm tablolarda satır sayısı ve içerik özeti aynı | ✓ **165 tablonun tamamı birebir aynı** (kullanıcı, defter, bayi, denetim kayıtları dahil) |
| 6 | Özet sayılar | Siz | Kullanıcı / Coin / Diamond / Fasulye toplamları yedek anındaki özetle aynı | ✓ manifest ile aynı |

Canlıda yapılacak: adım 1, sonra adım 3–6 **ayrı bir makinede** ya da panelin "geri yükleme provası" ile. Özel anahtar
yalnız sizde olduğu için bu adımı yalnız siz yapabilirsiniz. Not: canlıda PostgreSQL 18, testte 16 kullanıldı.

### 1.2 Eski uygulama sürümüne dönüşte veritabanı uyumluluğu

**Test edildi:** canlıdaki `main` kodu (2.163.3) iki ayrı veritabanında, kendi uçtan uca testleriyle çalıştırıldı.

| Veritabanı | Sonuç |
|---|---|
| 2.163.3'ün kendi şeması (son migration 130) | 64 geçti, 0 kaldı, 2 atlandı |
| **Bu dalın şeması (131–137 uygulanmış)** | **64 geçti, 0 kaldı, 2 atlandı**. Eski kod yeni şemada aynı sonucu verdi |

Atlanan 2 test yalnız rol ayrımlı modda çalışan testlerdir (iki koşuda da aynı).

Eski kod yeni şemada çalışırken bilinmesi gereken farklar (kod incelemesi; ayrıca test edilmedi):

| Migration | Eski kodla davranış | Risk |
|---|---|---|
| 131 | Mali geçmişi olan bir etkinliği silmeye çalışırsa veritabanı reddeder | Güvenli tarafta: veri kaybı yerine hata |
| 132 | Yeni sürümün çalıştığı sürede etkinlik turları ayrı deftere yazılmış olur. Eski kodun günlük mutabakatı bu defteri bilmez ve bu kullanıcılar için **yanlış alarm** üretebilir | Bakiye değişmez. Mutabakat farkı kendiliğinden düzeltmez, yalnız kaydeder. Panelde "çözüldü" işaretlenir |
| 133 | Yeni sözleşme türünü kullanmaz | Yok |
| 134, 136, 137 | Eski kod bu tabloları ve bayrağı bilmez, dokunmaz | Yok |
| 135 | Eski kod etkinlik ödülünü owner işareti olmadan yazar. Kilit varken **Coin ödülü değişikliği reddedilir**; Coin dışı alanlar kaydedilir | Güvenli tarafta: eski sürüm çalıştığı sürece etkinlik Coin ödülü değiştirilemez (veri bozulmaz) |

### 1.3 Güvenli geri dönüş sırası

Kod geri alındığında migration'lar **kendiliğinden geri alınmaz**. Bu bilinçli bir tasarımdır: eski kod yeni şemada
çalışır (1.2).

| Sıra | Adım | Ne zaman |
|---|---|---|
| 1 | SDUI yayınındaysa **Acil kapat** (%0) | Sorun ekranla ilgiliyse ilk iş |
| 2 | **Kodu geri al.** Otomatik: yeni sürüm 90 sn içinde sağlık kontrolünü geçemezse sunucu kendiliğinden önceki sürüme döner. Elle: `main`'i önceki commit'e döndürmek (onayınızla) | Kod kaynaklı her sorunda |
| 3 | **Migration'lara dokunma.** Eski kod yeni şemayla uyumlu | Varsayılan |
| 4 | Yalnız belirli bir migration sorun çıkarırsa: geri alma betiği, ters sırayla **137 → 136 → 135 → 134**, ön koşullarıyla | 137: yuva yayınlanmamış olmalı. 136: bekleyen iç çağrı 0. 134–135: ön koşul yok |
| 5 | 131–133 geri alınmaz; sorun olursa yeni bir migration ile ileri düzeltilir | — |
| 6 | **Yedekten geri yükleme yalnız felakette.** Yedek alındıktan sonraki tüm işlemler (hediye, satış, ödeme) kaybolur | Veri bozulması gibi son çare durumlar |

### 1.4 Migration yarıda kalırsa

**Test edildi:** 136 bilerek bozuldu ve 133'teki bir veritabanında çalıştırıldı.

| Gözlem | Sonuç |
|---|---|
| 134 ve 135 | Uygulandı ve kaydedildi |
| 136 | Hata verdi; **hiçbir parçası kalmadı** (tablolar oluşmadı, kayıt yok) |
| 137 | Hiç denenmedi |
| Migration aracı | Çıkış kodu 1. İmaj komutu "migration başarılıysa sunucuyu başlat" olduğu için **sunucu başlamaz** |
| Kilit | Bırakıldı (aynı anda iki migration engeli takılı kalmadı) |
| Düzeltilmiş dosyayla yeniden çalıştırma | 136 ve 137 uygulandı, kaldığı yerden devam etti |

Canlıda olacak olan: sunucu açılmaz, otomatik güncelleme 90 sn içinde sağlıksız görür ve **önceki koda döner**. Önceki
kod yarım şemayla (ör. 134–135 uygulanmış) çalışır; bu uyumludur (1.2). Bu sürede uygulama birkaç dakika kesilebilir.
**Kurtarma:** hatalı dosya düzeltilir ve yeniden yüklenir; migration kaldığı yerden devam eder. Yedeğe gerek kalmaz.

### 1.5 Her migration için kontrol listesi

Ön kontroller yalnız okuyan hesapla yapılır. Hepsi panelin SQL ekranında ya da `psql` ile çalışır.

| # | Canlı öncesi (beklenen) | Canlı sonrası (beklenen) |
|---|---|---|
| Genel | Son migration numarası not edilir (130 ya da 133) | Son migration **137**; `/health` yeşil; panel açılıyor |
| 131 | Eski adlı etkinlik sayısı not edilir | Bu kayıtlar kapalı ve arşivli; etkinlik siparişleri ve tur geçmişi satır sayısı **aynı** |
| 132 | Etkinlik defteri tablosu yok | Tablo var ve boş; mutabakat çalışınca fark 0 |
| 133 | Sözleşme türleri: yayıncı, ajans, bayi | "genel" türü de kabul ediliyor; mevcut sözleşme sayısı aynı |
| 134 | `music_media_path` bayrağı yok | Bayrak var, **kapalı**, oran 0 |
| 135 | Etkinlik ödülü kilidi yok | Kilit var (1 tetikleyici). Panelde etkinliğin Coin dışı alanı kaydediliyor; Coin ödülü yalnız owner ile değişiyor |
| 136 | İç API tabloları yok | 3 tablo var, hepsi boş |
| 137 | 5 yuvanın taslak durumu not edilir | Elle düzenlenmemiş yuvalarda taslak var; **hiçbiri yayında değil** |
| Para | Kullanıcı Coin/Diamond/Fasulye toplamları, bayi stoğu, defter satır sayısı not edilir | Hepsi **aynı** (migration'lar para yazmaz) |

---

## 2. Finans güvenliği: tek owner modeli

### 2.1 Kim ne yapabilir

| İşlem | Bugün (canlı) | Karar (tek owner) |
|---|---|---|
| 11.6 Coin üretme: bayi stoğu, ödül, yükleme onayı | Owner + iki adımlı doğrulama | **Yalnız owner** başlatır ve tamamlar. Başka hiçbir rol Coin üretemez |
| 11.5 Elle havale / USDT teyidi | Yalnız owner | **Yalnız owner** |
| 11.4 Fasulye çekimini ödemek | **Üst yönetici yeterli** | **Yalnız owner** (değişiklik) |
| 11.7 Kademe, kampanya, paket, ödeme yöntemi | Üst yönetici | **Yalnız owner** (değişiklik) |
| 11.1 Yöneticinin bayi stoğundan satışı | Üst yönetici | **Kaldırılır** (önceki öneri aynen) |
| Diğer yöneticiler | — | Finans ekranlarını göremez ve işlem yapamaz; B sunucusuna erişemez |

### 2.2 Tutar, para birimi ve aşama

İki kişi onayı olmadığı için eşikler artık **ikinci kişiyi değil**, owner'ın kendi ek doğrulamasını tetikler.

| Konu | Para birimi | Hangi aşamada | Her işlemde | Eşik üstünde (öneri) |
|---|---|---|---|---|
| 11.5 Havale teyidi | TL | Ödeme "geldi" işaretlenmeden, yani **Coin yazılmadan önce** | Owner + o anda girilen doğrulama kodu | **5.000 TL** üstünde tutar ikinci kez yazılarak onaylanır (yanlış tuşa karşı) |
| 11.5 USDT teyidi | USDT | Aynı aşama; işlem kimliği (TxID) zorunlu | Aynı | **150 USDT** üstünde aynı ek onay. Kur sabit tutulmadığı için USDT eşiği ayrı yazıldı |
| 11.4 Fasulye ödemesi | USD (Fasulye USD cinsinden tutulur) | Owner onayı **para gönderilmeden önce**; "ödendi" işareti gönderim referansıyla | Owner + doğrulama kodu | **500 $** üstünde ek onay. Günlük toplam **2.000 $**'ı geçince owner'a uyarı gider (işlem durmaz) |
| 11.6 Coin üretme | Coin | İşlem anında | Owner + doğrulama kodu | 11.3 limitleri owner için de geçerli olur (aşağıda) |

Eşik değerleri öneridir; 5.000 TL / 150 USDT / 500 $ / 2.000 $ için "evet" ya da yeni değer yazmanız yeterli.

### 2.3 Tek owner modelinin riski ve önlemleri

İki kişi onayı kaldırılınca **owner hesabı tek anahtar** olur: ele geçerse finansın tamamı ele geçer; owner
ulaşılamazsa finans işlemleri durur.

| Risk | Önlem | Durum |
|---|---|---|
| Owner şifresi çalınır | İki adımlı doğrulama zorunlu; finans işleminde kod **her seferinde** yeniden istenir | Kod zorunluluğu bugün var. Her işlemde yeniden isteme B'de yazılacak |
| Telefon çalınır | Önerilen: donanım anahtarı (FIDO2/WebAuthn), iki adet | **Karar sizin** (yaklaşık 25–50 $/adet; satın alma yapılmadı) |
| Owner oturumu başka cihazda açılır | Finans yalnız kayıtlı cihazdan; yeni cihaz girişinde e-posta uyarısı | B'de yazılacak |
| Büyük tek seferlik zarar | 11.3 limitleri owner'ın Coin üretimine de uygulanır; aşım için ertesi gün ya da limit değişikliği gerekir | B'de yazılacak; değerler rapordan sonra |
| İz kalmaması | Her finans işlemi denetim kaydına yazılır; günlük özet owner'a gider | Denetim kaydı bugün var; günlük özet B'de yazılacak |
| Owner ulaşılamaz | Uygulama, odalar ve hediye çalışmaya devam eder; yalnız onay bekleyen ödemeler bekler | Tasarım gereği güvenli taraf |

### 2.4 11.3 limitleri: 90 günlük rapor

Limitler **rapor olmadan kesinleştirilmedi.** Canlı veritabanına erişimim olmadığı için raporu siz çalıştırırsınız.

- Betik: `tools/sql/rapor_bayi_satis_90gun.sql`.
- **Yalnız okur:** salt okunur işlem açar ve sonunda geri alır. Testte yazma girişimini PostgreSQL'in kendisi reddetti.
- Kişisel veri çıkmaz: kullanıcı adı ya da kimliği yok, bayiler yalnız sıra numarasıyla görünür.
- Doğrulama: sentetik 3.000 satışlık test veritabanında çalıştı. Veri özeti çalıştırmadan önce ve sonra aynıydı.
  Sonuçlar bağımsız sorguyla tutuyor.

Raporun verdiği ve limitlerin hesaplanacağı değerler:

| Limit | Rapordaki satır | Önerilecek kural |
|---|---|---|
| Tek satış üst sınırı | 2. tek satış: en büyük, p99 | En büyük gerçek satışın yaklaşık 2 katı, yuvarlanmış |
| Bayi başına günlük | 3. bayi-gün: en büyük, p99 | En büyük gerçek bayi-gününün yaklaşık 2 katı |
| Kullanıcıya günlük Coin | 4. kullanıcı-gün: en büyük, p99 | En büyük gerçek kullanıcı-gününün yaklaşık 2 katı |
| Toplu donma eşiği | 5. son 30 günün en yoğun saati / saatlik ortalama | Gerçek en yoğun katın üstünde (öneri 5×). Gerçek kat 5'e yakınsa yükseltilir |

Çalıştırma:
`psql "<salt okunur bağlantı>" -X -A -F ' | ' -f tools/sql/rapor_bayi_satis_90gun.sql > bayi_rapor.txt`

### 2.5 B kesilirse: bekleme, tek Coin, tekrar deneme

**Test edildi** (`backend/test/internal_outage_pg.test.js`): gerçek PostgreSQL, gerçek `users.coins` ve defter
tablosu, gerçek mTLS + imzalı istek.

| Senaryo | Sonuç |
|---|---|
| Karşı sunucu kapalı, 3 deneme | Çağrı kuyrukta **bekledi** (kaybolmadı). Coin yazılmadı. Bekleme her denemede uzadı |
| Sunucu açıldı | Çağrı **bir kez** teslim edildi. Coin bir kez yazıldı, defterde **tek satır** oluştu |
| Aynı çağrı aynı anahtarla 5 kez, eşzamanlı | Coin yine bir kez yazıldı. 5 tekrarın hepsi ilk yanıtı aldı |
| Coin yazımı ortada veritabanı hatasıyla kesildi | Bakiye de anahtar kaydı da geri alındı. Yeniden deneme Coin'i bir kez yazdı |

Önceden var olan testler de bu oturumda yeniden geçti: yanıtı kaybolan çağrının tekrarında tek etki, iki işçinin aynı
satırı göndermemesi, 7 günü aşan çağrının "ölü" sayılması.

**Henüz olmayan:**
- Gerçek `credit` ucu ve A'nın "finans geçici kullanılamıyor" ekranı yazılmadı (finans taşıması onay bekliyor). Test,
  aynı altyapıyla kurulmuş bir test ucuyla yapıldı.
- 7 gün içinde teslim edilemeyen çağrı "ölü" olur ve uyarı verir. Elle inceleme gerekir; kendiliğinden yeniden
  denenmez.

---

## 3. B sunucusu

### 3.1 A sunucusu ve kota: gerçek durum doğrulanamadı

| Soru | Durum |
|---|---|
| A'nın ve A1 kotasının gerçek durumu | **Doğrulanmadı.** Oracle hesabınıza erişimim yok; okuma da dahil hiçbir çağrı yapılmadı |
| Nasıl doğrulanır | Siz Cloud Shell'de `deploy/oracle/b/oci_on_kontrol.sh` çalıştırırsınız. Betiğe bu turda **disk listesi** eklendi (önyükleme ve blok diskler, yalnız okuma). Betikte oluşturma, değiştirme ya da silme komutu yok (denetlendi) |

### 3.2 Ücretsiz kotaya sığma hesabı

Oracle'ın ücretsiz Ampere kotası ayda 3.000 çekirdek-saat ve 18.000 GB-saattir; bu, sürekli 4 çekirdek / 24 GB demektir.
A'nın değerleri, daha önce paylaştığınız ekran görüntüsüne dayanır; benim doğrulamam değildir.

| | Çekirdek | Bellek | Disk |
|---|---|---|---|
| Ücretsiz kota | 4 | 24 GB | 200 GB (tüm diskler) |
| A (ekran görüntüsüne göre) | 2 | 12 GB | **bilinmiyor** (ön kontrol gösterecek) |
| B (plan) | 1 | 6 GB | 50 GB |
| **Toplam** | **3** | **18 GB** | A + 50 GB |
| Sonuç | **Sığar** (1 çekirdek boşta) | **Sığar** (6 GB boşta) | A'nın diski **150 GB'ı geçmiyorsa** sığar |

Kesin sonuç ancak ön kontrol çıktısıyla verilebilir. Ücretli kaynak, alan adı, anahtar taşıma ve sunucu kurulumu ayrıca
onayınızı bekler.

### 3.3 Yetki ayrımı (tek owner) ve hesap kurtarma planı

İki yönetici gerekmediği için B'de tek finans yetkilisi vardır: **owner**.

| Hesap | Yetki | Erişemez |
|---|---|---|
| Owner | B yönetimi, tüm finans işlemleri, Oracle konsolu | — |
| Diğer yöneticiler (A paneli) | Oda, kullanıcı, içerik yönetimi | B sunucusu, finans ekranları, Oracle |
| Oracle "acil durum" kullanıcısı (öneri) | Oracle hesabına giriş (yalnız owner yedeği) | Günlük kullanılmaz; bilgisi kapalı zarfta |

| Kayıp | Kurtarma | Hazırlık (owner yapar) |
|---|---|---|
| Owner telefonu / doğrulama uygulaması | Kurtarma kodlarıyla giriş, yeni cihaza kurulum | Kurtarma kodları iki ayrı yerde kâğıtta |
| Donanım anahtarı (alınırsa) | İkinci anahtarla giriş, kayıp anahtar iptal edilir | İki anahtar, ayrı yerlerde |
| Oracle hesabına giriş | Acil durum kullanıcısı ya da Oracle desteği (kimlik doğrulamayla) | Acil durum kullanıcısı + kapalı zarf |
| Yedek özel anahtarı | İkinci çevrimdışı kopya. **İki kopya da yoksa yedekler açılamaz** | İki çevrimdışı kopya (USB + kâğıt) |
| Owner uzun süre ulaşılamaz | Finans işlemleri bekler; uygulama çalışır. Kapalı zarf yalnız sizin belirlediğiniz kişiye | Kimin açacağını siz belirlersiniz |

---

## 4. SDUI: ilk yayın yalnız `settings`

### 4.1 Test ortamında kanıt (bu oturum)

Gerçek sunucu ve gerçek PostgreSQL ile yeni e2e testi: "settings ilk yayın provası".

| Denetim | Sonuç |
|---|---|
| %1'de görme ya da görmeme, her kullanıcının sabit numarasıyla birebir | ✓ |
| Kesin seçim: numarası N olan kullanıcı oran N'de görmez, N+1'de görür | ✓ |
| %1 → %10 → %50 → %100: önceki aşamada gören kimse düşmez | ✓ |
| %100'de eski uygulama (2.163.6) yine görmez | ✓ |
| İkinci sürüm yayınlanıp **Bu sürüme dön** ile ilk sürüme dönüldü | ✓ İlk sürümün içeriği geldi |
| **Acil kapat** sonrası tüm etkin kullanıcılar yerleşik ekranda | ✓ |

Test sırasında bulunan iki gerçek davranış (önceki belgeyi düzeltir):
1. **"Bu sürüme dön", o sürümün yayın oranını da geri getirir.** %1 ile yayınlanmış bir sürüme dönülürse ekran yine
   %1'e iner. Dönüşten sonra oranı kontrol edin.
2. **Giriş yapmamış kullanıcı SDUI'yi hiçbir oranda almaz**, %100'de bile (sunucu oturumsuz isteği reddeder; uygulama
   yerleşik ekranı gösterir). `settings` zaten giriş gerektirdiği için etkisi yok. Önceki belgedeki "%100'de giriş
   yapmamışlar da görür" ifadesi yanlıştı.

Telefon tarafı (önbellek temizleme) kodda incelendi, otomatik testi yok; bkz. "Eksik testler".

### 4.2 Aşamalar: bekleme ve durdurma kuralları

| Aşama | En az bekleme | Geçiş koşulu (hepsi) | Hemen "Acil kapat" (biri yeterli) |
|---|---|---|---|
| Önizleme | — | Panelde "Önizle (2.163.7)" doğru görünüyor | — |
| **%1** | 24 saat | Panel → İstemci hataları: 2.163.7'de **yeni tür hata yok**; şikâyet yok; owner kendi telefonunda ekranı açıp kontrol etti (gerekirse oranı geçici yükselterek) | Ekranla ilgili tek bir çökme ya da bozuk görünüm bildirimi; yanlış ekrana yönlendirme |
| **%10** | 24 saat | Aynı; 2.163.7 hata sayısı önceki günden belirgin fazla değil | Hata sayısı önceki günün **2 katını** geçerse; ekranla ilgili şikâyet |
| **%50** | 48 saat (bir hafta sonu dahil) | Aynı | Aynı |
| **%100** | — | — | Aynı; geri dönüş için önce "Bu sürüme dön", ardından oran kontrolü |

Diğer 4 yuva (`events`, `family`, `profile_sections`, `agency`), `settings` %100'de bir hafta sorunsuz kaldıktan sonra
ayrı ayrı onayınızla.

### 4.3 Ayrı kod değişikliği olarak bildirilen: hatalara ekran adı ve sürüm

| | |
|---|---|
| Neden gerekli | Bugün telefon hataları hangi SDUI ekranında ve hangi yayın sürümünde olduğunu taşımıyor. %1'de sinyal zayıf |
| Değişiklik | Telefon, SDUI ekranında oluşan hataya `sdui:<ekran>@<yayın sürümü>` etiketi ekler. Sunucuda şema değişikliği gerekmez |
| Bedeli | **Yeni APK gerekir**; yalnız yeni sürümü kuranlarda çalışır |
| Durum | **Yapılmadı.** Ayrı onayınızı bekliyor. `settings` yayını için şart değil (4.2'deki kurallar onsuz da uygulanabilir) |

---

## 5. RNNoise ve müzik

| Gereksinim | Durum | Kanıt |
|---|---|---|
| Test APK'sı ve SHA-256 korunur | **Korundu, değişmedi.** `254ad0ffde22272fb53067da01188a540ff18d1c82099565e63b1af023ee0137`, 2.163.7 (144), son indirme 19 Aralık 2026 | `docs/RNNOISE_TEST_APK_KURULUM.md` |
| Omix O1'de fiziksel test | **YAPILMADI.** Ses kalitesi ve müzikle etkileşim gerçek cihazda doğrulanmadı | — |
| RNNoise yalnız mikrofonu işler, müzik çıkışına dokunmaz | Kodda: RNNoise yalnız mikrofonun "işleme sonrası" kancasına bağlanıyor; çalma (hoparlör) tarafına kanca yok. Müzik ayrı bir çalarla çalınıyor | `TrliveVoicePlugin.java` (yalnız `capturePostProcessing`) |
| Konuşmada müzik otomatik kısılmaz | Müzik düzeyini hesaplayan fonksiyonun "biri konuşuyor" girdisi **yok**; bunu bir test kilitliyor. Not: konuşma sırasında **hediye/araç efekt sesleri** kısılıyor (0,6 → 0,3); müzik değil | `music_level.dart`, `room_audio.dart`, `test/music_level_test.dart` |
| Müzik seviyesini kullanıcı kontrol eder | Düzey = kullanıcı düzeyi × DJ oda düzeyi; susturma kullanıcıda | `music_level.dart` |
| Test bitmeden varsayılan açılmaz | RNNoise derleme bayrağı varsayılan **kapalı**. Yalnız test APK'sı ve ses motoru CI derlemesi açık derleniyor; üretim derlemesinde yok. `music_media_path` bayrağı kapalı, en çok 5 test kullanıcısı | `denoiser.dart` (`defaultValue: false`), iş akışları, `feature_flags.service.js` |

Flutter testleri (`music_level_test`, `denoiser_flag_test`) bu ortamda çalıştırılamaz (Flutter kurulu değil); bu
commit'in Flutter CI sonucu ayrıca raporlanır.

---

## 6. Bu oturumda çalıştırılan testler

| Test | Sonuç | Ne kanıtlar |
|---|---|---|
| Yedek + geri açma provası (gerçek `backup.sh` / `restore.sh`) | **GEÇTİ** | Şifreli yedek, yanlış anahtar reddi, 165 tablo birebir |
| Eski kod (2.163.3) eski şemada | 64 geçti / 0 kaldı / 2 atlandı | Karşılaştırma tabanı |
| Eski kod (2.163.3) yeni şemada (131–137) | **64 geçti / 0 kaldı / 2 atlandı** | Geri dönüşte veritabanı uyumu |
| Migration yarıda kalma provası | Beklenen davranış | Yarım dosya iz bırakmaz, sunucu açılmaz, düzeltmeyle devam eder |
| 90 günlük rapor (sentetik veri) | Çalıştı, veri değişmedi | Raporun doğruluğu ve salt okunurluğu |
| B kesintisi testi (yeni) | **2/2 geçti** | Bekleme, tek Coin, idempotency |
| Backend birim testleri (tümü) | **675/675 geçti** | Gerileme yok |
| Backend e2e (temiz veritabanı) | **70 geçti / 0 kaldı / 2 atlandı** | Yeni `settings` provası dahil |
| `npm run check` | Temiz | — |

| Migration provası (`settings` düzeltmesinden sonra, aynı e2e veritabanında, yerel) | **Tüm denetimler geçti** (42 GEÇTİ satırı) | Test, yuvayı yayın öncesine döndürüyor; prova bozulmuyor |
| GitHub CI, commit `4b8f923` | **e2e, unit (Node 20), unit (Node 22), analyze (Mobile: `flutter analyze` + `flutter test`) başarılı** | Aynı testlerin temiz CI ortamında tekrarı |

Önceki raporlardaki panel provası (36/36) bu oturumda **yeniden çalıştırılmadı**. Önceki raporda migration provası 43 denetim
sayıyordu; bu oturumda 42 GEÇTİ satırı sayıldı. Fark incelenmedi; sayım yöntemi farklı olabilir, doğrulanmış bir açıklama değildir.
