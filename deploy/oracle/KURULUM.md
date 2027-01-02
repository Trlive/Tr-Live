# Oracle Cloud'a taşıma (telefonla, komut yazmadan)

Kurulan: PostgreSQL, uygulama sunucusu, LiveKit (ses/görüntü, dakika sınırı yok), HTTPS (Caddy), yönetim paneli,
günlük yedek ve otomatik güncelleme. Sunucu ana dala bakar ve yeni sürümü **yalnız o sürümün GitHub testlerinin hepsi geçince** kurar
(yükledikten sonra genelde 10–20 dakika). Test düşerse, sürerse, eksikse ya da GitHub'dan öğrenilemezse çalışan sürüm sürer; nedeni
sunucu panelinde (Yapılacaklar ve Güncelleme kaydı) yazar. Testler düzelince kurulum kendiliğinden olur.
Depo gizliyse yönetim panelindeki GitHub erişim anahtarının iki okuma izni olmalı: **Contents: Read** (kodu indirmek) ve
**Actions: Read** (test sonucunu okumak). İkincisi yoksa hiçbir yeni sürüm kurulmaz.

## 1. Sunucuyu aç
1. cloud.oracle.com → hesap aç (kart doğrulaması ister; Always Free ücretsizdir). Bölge: Frankfurt (ya da yakın bir Avrupa bölgesi).
2. Compute → Instances → **Create instance**
   - Image: varsayılan **Oracle Linux 9** ya da **Canonical Ubuntu 24.04** (ikisi de olur)
   - Shape: **Ampere – VM.Standard.A1.Flex**, 2 OCPU, 12 GB bellek
   - SSH keys: "Generate a key pair for me" → özel anahtarı indir ve sakla (normalde gerekmez).
   - En altta **Show advanced options → Management → Paste cloud-init script**: `deploy/oracle/cloud-init.sh`
     dosyasının tamamını yapıştır, içindeki şifreyi kendi şifrenle değiştir (en az 10 karakter, harf ve rakam).
   - **Create**. "Out of capacity" hatası alırsan birkaç saat sonra tekrar dene.
3. Sunucunun **Public IP address** değerini not al (ör. 130.61.12.34).

## 2. Portları aç (hemen, sunucu açılırken)
Instance sayfası → Primary VNIC → **Subnet** → Security Lists → Default Security List → **Add Ingress Rules**.
Her biri için Source CIDR `0.0.0.0/0`:
- IP Protocol **TCP**, Destination Port **80**
- IP Protocol **TCP**, Destination Port **443**
- IP Protocol **TCP**, Destination Port **7881**
- IP Protocol **UDP**, Destination Port **7882**

## 3. Paneli aç
15-20 dakika sonra tarayıcıda: `https://130-61-12-34.sslip.io/panel` (IP'deki noktalar tire olur).
Kullanıcı adı herhangi bir şey, şifre cloud-init'e yazdığın şifre. "Uygulama sunucusu: ✅ çalışıyor" görmelisin.
- Sayfa "güvenli değil" derse ya da açılmazsa: portlar geç açıldıysa güvenlik sertifikası 1 saate kadar gecikebilir.
- Şifre kabul edilmezse: Instance → **Console connection / Console history** bölümünde "TR LIVE PANEL SIFRESI"
  satırında otomatik üretilen şifre yazar (cloud-init şifresi uygun değilse üretilir).

## 4. Verileri taşı
Panel → **Eski veritabanını aktar** → Render'daki `DATABASE_URL` değerini (dışarıdan erişilebilen "External" adres)
yapıştır → AKTAR yaz → Verileri aktar. Bittiğinde "BAŞARILI: sayılar eşit" yazar. Kullanıcıların az olduğu bir
saatte yapın; aktarma sırasında uygulama birkaç dakika kapalı olur. (Odaya yüklenen müzik dosyaları taşınmaz.)
Panel → **Ayarlar**: Render'da olan `ADMIN_USERNAMES`, `GOOGLE_*`, `FACEBOOK_*` vb. değerleri buraya da girin.

## 5. Uygulamayı yeni sunucuya bağla
1. GitHub → depo → Settings → Secrets and variables → Actions → **Variables** → New repository variable:
   `API_URL` = `https://130-61-12-34.sslip.io`
2. Actions → "Build Android APK" → Run workflow (adres kutusunu boş bırak) → yeni APK'yı dağıt.
3. Eski uygulamalar için: **eski** sunucuda (Render) Yönetim → Uygulama ayarları → En düşük sürüm = yeni sürüm,
   indirme bağlantısı = yeni APK. Böylece eski uygulamalar "Güncelleme gerekli" der.
4. Her şey yolundaysa birkaç gün sonra Render'ı durdurabilirsin.

## 6. Kısıtlı Wi-Fi ve operatör ağlarında ses
**Nasıl çalışır:** Ses ve görüntü önce UDP 7882'den geçer. UDP'yi kesen ağlarda telefon kendiliğinden TCP 7881'e döner; 2. bölümdeki iki kural bu yüzden şarttır.
TURN, 7882'yi ve 7881'i kesip 3478'e izin veren ağlar için ek yoldur. **Panelde ayarı yok; sertifika alınabiliyorsa kendiliğinden devreye girer.**

Sizin yapacağınız tek şey: Oracle konsolunda 2. bölümdeki gibi (Source CIDR `0.0.0.0/0`) bir kural daha ekleyin: IP Protocol **UDP**, Destination Port **3478**.
(Eski belgede yazan TCP 5349 kuralı gerekmez; eklediyseniz zararı yoktur.)

- **Alan adı:** sslip.io ya da kendi alan adınız fark etmez. `turn.<ip-tireli>.sslip.io` adı kullanılır; ek DNS kaydı gerekmez. Sertifikayı Caddy kendisi alır
  (ilk güncellemede 90 saniyeye kadar beklenir; alınamazsa 6 saat sonra yeniden denenir, kurulum yavaşlamaz).
- **Güvence:** TURN'lü ayarla ses sunucusu açılmazsa otomatik olarak TURN'süz ayara dönülür (günlükte "UYARI" satırı) ve bir daha denenmez. Yeniden denemek için sunucuda
  `/opt/trlive/state/turn-failed` dosyasını silin.
- **Bilinen sınır:** Yalnızca 443'e izin veren ağlarda (bazı okul, iş, otel Wi-Fi'ları) odaya girilir ama **ses gelmez**. İki nedeni var: LiveKit telefonlara şifreli TURN adresini
  hep 443 olarak verir, o kapıda ise web sunucusu (Caddy) çalışır; telefonun ses kütüphanesi de Let's Encrypt sertifikasını tanımaz. Çözümü 443'e gelen `turn.` adını ses
  sunucusuna yönlendirmek ve bu ad için başka bir sağlayıcıdan (ör. ZeroSSL) sertifika almaktır. 443'ten her şey geçtiği için önce ikinci bir makinede denenmelidir.
- **Sertifika yenileme** (yaklaşık 60 günde bir) ses sunucusunu yeniden başlatmaz; açık odalarda ses kesilmez.
- **Kapatmak** isterseniz sunucuda `/opt/trlive/env/extra.env` dosyasına `TURN_ENABLED=0` satırı ekleyin.

## 7. Yedekler: yerel ve (önerilen) uzak kopya
Yedek yalnızca sunucuda durursa sunucu kaybolunca (disk arızası, hesap kapanması) veri de kaybolur. Bu yüzden her gece alınan yedeğin bir kopyasını **başka bir yere** koyun.

- **Yerel yedek:** her gece `/opt/trlive/backups` altına, son 7 gün; her yeni sürümden önce alınan yedeklerin son 7'si ayrıca saklanır. Yedek alınamazsa ya da dosya bozuk/şüpheli küçükse hata verilir ve eski yedekler SİLİNMEZ.
- **Uzak kopya (isteğe bağlı):** S3 uyumlu bir depolama (Backblaze B2: ilk 10 GB ücretsiz, Cloudflare R2, Oracle Object Storage, AWS S3). Özel (herkese açık olmayan) bir kova açın;
  yalnızca o kovaya yazma ve silme yetkisi olan bir anahtar üretin. Panelde (`/panel` → **Ayarlar → Uzak yedek**) **tek alanı** doldurup Kaydet'e basın, boşlukla ayırarak:
  `uç-nokta kova anahtar-kimliği gizli-anahtar [bölge]`
  Örnek: `https://s3.us-west-004.backblazeb2.com kovam 004abc... K004xyz... us-west-004`
  Backblaze'de bölge yazılmazsa adresten alınır. Gerekli aracı (rclone) ilk uzak kopyada sunucu kendisi kurar (Ubuntu ve Oracle Linux). Uzak kopya her gece
  ve **Yedek → Şimdi yedek al**'a basınca alınır, orada 30 gün saklanır. "Son yedek" satırında **dış kopya gönderildi** yazmalı.
- **Başarısız olursa:** yerel yedek yine alınır; uzak kopya gitmediyse paneldeki "Son yedek" satırında **DIŞ KOPYA gitmedi** ve nedeni yazar.
- **Geri yükleme (yeni, boş bir veritabanına):** yedek dosyasını sunucuya alıp
  `gunzip -c trlive-2026-11-30.sql.gz | docker exec -i trlive-postgres-1 psql -U trlive trlive`
  Çalışan bir veritabanının üzerine yüklemeden önce mutlaka güncel bir yedek alın.
- **Şifreli yedekten geri yükleme (`.sql.gz.enc`, TRLB2 / eski TRLB1):** önce dosyayı TAMAMEN çözün, çıkış kodu 0 ise yükleyin
  (doğrulanmamış veri asla veritabanına gitmez; dosya değiştirilmiş ya da eksikse araç hata verir):
  `node deploy/oracle/panel/backup_crypto.mjs open trlive-2026-11-30.sql.gz.enc ozel-anahtar.pem > yedek.sql.gz && echo DOGRULANDI`
  `gunzip -c yedek.sql.gz | docker exec -i trlive-postgres-1 psql -U trlive trlive`
  Özel anahtarı sunucuya kalıcı olarak koymayın; işlemden sonra silin. Önce panelden **geri yükleme provası** yapmak daha güvenlidir.
- **Felaket kurtarma — sunucu ya da disk tamamen kaybolduysa (ayrı/yeni makine):** canlı sunucuya gerek yoktur; uzak (offsite)
  yedek ve çevrimdışı özel anahtar yeter.
  1. Yeni makinede node, psql ve boş bir PostgreSQL kurun; bu depoyu (en az `deploy/oracle/restore.sh` ve
     `deploy/oracle/panel/backup_crypto.mjs`) edinin.
  2. Uzak depodan en son şifreli yedeği indirin: `rclone copyto offsite:KOVA/trlive/trlive-2026-11-30.sql.gz.enc ./ ...`
  3. Çevrimdışı özel anahtarı geçici olarak bu makineye alın.
  4. `./deploy/oracle/restore.sh trlive-2026-11-30.sql.gz.enc ozel-anahtar.pem postgresql://KULLANICI:ŞİFRE@127.0.0.1/trlive_restore`
     Betik önce dosyanın tamamını doğrular (çıkış kodu 0 değilse veritabanına hiçbir şey yazmaz), sonra boş veritabanına yükler
     ve kullanıcı/Coin/Diamond/Fasulye/bayi stoğu/defter özetini yazar. Canlı `trlive` veritabanını ve dolu bir veritabanını
     `--force` olmadan reddeder.
  5. Özeti son yedek öncesi beklenen değerlerle karşılaştırın, sonra hizmeti bu veritabanına yöneltin. Özel anahtarı makineden silin.
  **Uyarı:** Özel anahtarın iki çevrimdışı kopyası da kaybolursa yedekler hiçbir şekilde açılamaz; kurtarma mümkün değildir.

## 8. Medya depolama (R2): veritabanı şişmesin
Avatar, hediye animasyonu, müzik gibi dosyalar önce veritabanına yazılır, arka plan işi onları Cloudflare R2'ye taşır. R2'yi yönetim panelinde bir kez yapılandırın
(hesap kimliği, kova, anahtarlar, herkese açık adres); gerisi otomatiktir:
- Taşınan dosya doğrulanır (R2'den geri okunur, boyut karşılaştırılır) ve `/media/…` adresi CDN'e yönlendirilir; sunucu ve veritabanı dosyayı artık okumaz.
- Taşımadan **7 gün sonra** veritabanındaki kopya silinir (her dosyada yeniden doğrulanır: R2'de şimdi var ve boyutu aynı olmalı). Böylece veritabanı ve yedekleri büyümez.
  Silinen alan yeniden kullanılır; dosya boyutunun küçülmesi için ayrıca `VACUUM FULL` gerekir (kesinti ister, şart değil).
- Dosya silinince (hesap silme, avatar değişimi, medya yedeği temizleme) R2'deki nesne de silinir: silme kuyruğu her 10 dakikada bir çalışır. R2 o an erişilemezse anahtar kuyrukta bekler.
- **Önemli:** kopya silindikten sonra medyanın tek kaynağı R2'dir; gece alınan veritabanı yedeği medyayı içermez. R2 kovasını düzenli olarak başka bir yere kopyalayın
  (örn. `rclone sync r2:kovam yedek:kovam`).
- R2 yapılandırılmazsa her şey eskisi gibi çalışır (dosyalar veritabanında kalır); medya 500 MB'ı aşınca günlükte `media_db_growth` uyarısı çıkar.

## 9. Web panel giriş bağlantıları (yönetim / ajans / bayi)

Her panelin kurulumda üretilen kendine özel, tahmin edilemez bir giriş bağlantısı vardır (`https://ALAN/<gizli kod>`).
Bağlantılar **sunucu panelinde** (`https://ALAN/panel`, şifreli) **Genel** sekmesi → "Panel giriş bağlantıları" bölümündedir.

- **Yönetim paneli:** yalnızca siz. Yardımcı adminlere tek tek siz iletin.
- **Ajans paneli:** ajans sahipleri ve asistanları (yönetim panelinde Ajanslar sayfasında da kopyalanır).
- **Bayi paneli:** bayiler (yönetim panelinde Bayiler sayfasında da kopyalanır).

Bağlantı bir tarayıcıda bir kez açılınca o tarayıcı 1 yıl hatırlar. Bağlantı olmadan `/yonetim/admin`, `/yonetim/agency`,
`/yonetim/dealer` ve eski panel seçim sayfası **"bulunamadı" (404)** döner. Uygulama içi sayfalar (`/yonetim/m/...`) etkilenmez.
Bağlantı sızarsa: sunucu panelinde **YENILE** yazıp "Tüm bağlantıları yenile". Eski bağlantılar ve tarayıcılardaki eski izinler
geçersiz olur; şifreler ve oturumlar değişmez. Gizli bağlantı ek bir katmandır: asıl koruma hesap şifresi, iki adımlı doğrulama
ve sunucudaki yetki denetimidir.

## 10. Bayi API'si ve ayrı Coin yükleme sitesi

**Bayi API'si:** bayi kendi sitesinden / botundan, kendi Coin stoğundan müşterinin ID'sine yükleme yapar.
1. Yönetim paneli → Bayiler → bayiyi seç → **API erişimini aç**.
2. Bayi, Bayi Paneli → **API Anahtarları**'ndan anahtar oluşturur (sunucusunun IP'sini ve isterse günlük sınırı yazar). Anahtar bir kez gösterilir.
3. Belge ve örnek kodlar: `https://ALAN/dealer-api/docs`. API adresi: `https://ALAN/dealer-api/v1`.

**Ayrı yükleme sitesi (YoHo Online Recharge gibi):** kendi alan adınızda bir alt alan adı açın (ör. `odeme.alanadi.com`). DNS'te A kaydını
bu sunucunun IP'sine yönlendirin. Sunucu panelinde **PAY_DOMAIN** alanına yazıp kaydedin. Birkaç dakika içinde `https://odeme.alanadi.com`
yalnızca Coin yükleme sayfasını açar; panel ve API o adreste yoktur. Ödeme anahtarları (PayTR, USDT) da aynı bölümdedir.

## 11. Disk: büyütme ve dolduysa kurtarma
Sunucu yerini kendisi açar (`disk.sh`): boş alan 3 GB'ın altına inince artıkları ve en eski yedekleri siler, sığmayan sürümü indirmez.
5 GB'ın altında işletme sahibine ve yöneticilere bildirim gider (`ALERT_DISK_GB`), 2 GB'ın altında bir kez daha.

**Büyütme (bir kez yapılır, önerilir):** Oracle'ın ilk verdiği disk 47 GB'tır; ücretsiz hak, hesaptaki bütün diskler için toplam 200 GB'tır.
Oracle sayfasının sağ üstündeki **Cloud Shell**'de çalıştırın (SSH anahtarı gerekmez, sunucu kapanmaz, veri silinmez):
```
curl -fsSL https://raw.githubusercontent.com/Trlive/Tr-Live/main/deploy/oracle/disk_buyut.sh | bash -s -- SUNUCU_IP
```
Disk 150 GB olur (hesapta başka disk varsa toplam 200 GB'ı aşmayacak kadar). Sunucu yeni alanı 5 dakika içinde kendisi kullanır; sunucu
panelindeki Disk satırında görünür. Disk Oracle sayfasından elle büyütülürse de aynısı olur. Oracle'da büyütülen disk küçültülemez.

**Disk tamamen dolduysa (uygulama 503 veriyorsa)** yeni sürüm de inemez; bir kez elle yer açmak gerekir.
Sunucuya SSH ile girip (kullanıcı adı Oracle Linux'ta `opc`, Ubuntu'da `ubuntu`; anahtar sunucu açılırken indirilen dosyadır):
```
sudo bash -c 'cd /opt/trlive/src || exit 1; rm -rf hediyeler .git/objects/pack/tmp_*; docker builder prune -af >/dev/null; git fetch -q --depth 1 origin main && git reset -q --hard origin/main; docker start trlive-postgres-1 trlive-backend-1; systemctl start --no-block trlive-update; df -h /'
```
Yeni kod önce elle indirilir: eski güncelleme betiği indirme sonrası toplama yaparken diski bir kez daha doldurabilir (denendi).
Kod klasöründeki her şey GitHub'da olduğundan bu komut veri silmez.

## Notlar
- Google/Facebook girişinde yönlendirme adresleri yeni adresle (`https://…sslip.io/api/auth/oauth/google/callback`
  ve `…/facebook/callback`) güncellenmelidir. Google, sslip.io adreslerini yayın modunda kabul etmeyebilir; o
  durumda ucuz bir alan adı alınır (A kaydı ve `lk.` alt alanı sunucu IP'sini göstermeli) ve panelde "Alan adı"
  alanına yazılır. sslip.io adresi her zaman çalışmaya devam eder.
- Yedekler her gece sunucuda `/opt/trlive/backups` altında (son 7 gün); isteğe bağlı uzak kopya için 7. bölüm.
