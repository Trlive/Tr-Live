# Bayi sistemi ve Google Play uyumu

Bu belge, bayi (Coin satıcısı) sisteminin Google Play'de sorun çıkarmadan nasıl çalıştığını anlatır. Bigo, Yoho ve Mico
gibi uygulamalar da aynı modeli kullanır: uygulama içinde yalnızca Google Play ödemesi vardır, bayilik işi uygulama
dışında yürür.

## 1. Kuralın kendisi (kısaca)

Google Play, uygulama içinde satılan dijital ürünlerin (Coin dahil) **yalnızca Google Play ödemesiyle** satılmasını ister.
Uygulama içinde **başka bir ödeme yoluna yönlendirmek** de yasaktır: link, buton, "bayiden al", "web'den daha ucuz",
IBAN, USDT adresi, WhatsApp numarası gibi şeyler bu kapsamdadır.

Yasak olmayanlar:
- Kullanıcının uygulama **dışında** (web sitesi, bayi, sosyal medya) Coin alması ve hesabına yüklenmesi.
- Uygulamanın, hesabına bir yerden yüklenen Coin'i göstermesi.
- Yayıncının kazancını (Fasulye / dolar) nakde çevirmesi. Bu bir ödeme değil, kazanç çekimidir.

## 2. TR Live'da nasıl çalışıyor

| Kim | Google Play sürümünde uygulama içinde | Uygulama dışında |
|---|---|---|
| Normal kullanıcı | Yalnızca "Coin Yükle" (Google Play ödemesi) | Web yükleme sayfası (`/pay`) veya bir bayiden Coin alabilir. Uygulama bu yollardan hiç bahsetmez |
| Bayi | Bayi merkezi: kullanıcıya Coin gönderme, işlem geçmişi, gelir-gider | **Stok alımı** (kart / USDT / havale) web bayi panelinden yapılır |
| Yayıncı / ajans | Fasulye cüzdanı: Coin'e çevirme, admine ya da bayiye gönderme | Bayi yayıncıya nakit öder |

Kodda alınan önlemler (v2.161.0):
- Uygulama her istekte kanalını bildirir (`X-App-Channel: play` ya da `direct`).
- Play sürümünde bayi merkezinde **"Stok Yükle", "Taleplerim" ve "Siparişlerim" görünmez**. Önceden buton görünüyor ve
  basınca "bayi paneli bağlantısını kullanın" diyordu; bu da yönlendirme sayılırdı, o yüzden kaldırıldı.
- Sunucu, Play sürümünden gelen stok alma isteklerini (`/api/dealer/shop`, `/orders`, `/topup-packages`,
  `/topup-requests`) **reddeder** (403). Web bayi paneli bu başlığı göndermediği için etkilenmez.
- Kullanıcının "Coin Yükle" ekranı yalnızca Google Play paketlerini gösterir.
- Yan yüklenen APK (`direct`) eskisi gibi çalışır; bayi uygulamadan da stok alabilir.

### v2.162.0: Bayi Merkezi sunucuda

- Uygulamadaki Coins Bayisi Merkezi artık sunucudaki sayfadır (`/yonetim/m/dealer/`), uygulama WebView ile açar. Eski
  native bayi ekranları silindi. Sekmeler: Coin Sat, Hareketler, Gelir-Gider, Stok Al, Alt Bayiler, API.
- **Stok Al** sekmesini sunucu açar ya da kapatır (`/api/dealer/me` → `stockPurchase`). Kural tek yerde:
  `backend/src/modules/payments/billing_choice.rules.js`.
  - Yan yüklenen APK ve web bayi paneli: her zaman açık.
  - Google Play sürümü: yalnızca Panel → Uygulama ayarları → "Google Play: ödeme seçimi ülkeleri" açıkken ve kullanıcının
    Google Play ülkesi listedeyse açık. Liste başlangıçta boştur.
- Uygulama Google Play ülkesini Play'den alır ve sunucuya `X-Play-Country` ile bildirir.
- Kart ödeme sayfası (PayTR) WebView'de açılamadığı için uygulama onu dış tarayıcıda açar. Köprü yalnızca paytr.com
  adreslerine izin verir.

### 2.199.0: web yükleme sayfası ve Bayi Merkezi'ndeki "Yükleme"

- `/pay` sayfasına uygulamadaki ID ve uygulamanın sohbetine gelen 6 haneli kodla girilir. Kullanıcı kendi hesabına Coin alır; hesap
  bayiyse aynı sayfada kendi bayi paketlerini de görür. Kod gönderilen kişi dışında kimse o hesaba sipariş açamaz.
- Bayi Merkezi'ndeki **Yükleme** düğmesi bu sayfayı açar. Play sürümünde **gizlidir**; yalnız şu iki durumda görünür:
  1. "Google Play: ödeme seçimi ülkeleri" açık ve bayinin Play ülkesi listede.
  2. İşletme sahibi Panel → Uygulama ayarları'nda "Bayi Merkezi'ndeki Yükleme Play sürümünde her ülkede görünsün" anahtarını açtı
     (`dealerWebTopupInPlay`). **Bu, Google'ın ödeme kuralına aykırı sayılabilir ve uygulama mağazadan kaldırılabilir.**
- Bayi, Play sürümünü kullansa da sayfanın adresini kendi tarayıcısına yazıp stok alabilir; bu yol uygulamanın dışındadır.

## 3. Bayiliği nasıl duyurmalı (lansman)

- **Adı:** Uygulama dışında İngilizce "Official Coin Reseller" (Resmi Coin Bayisi). Uygulamanın içinde bayiler yalnızca
  kendilerine görünen "Coins Bayisi Merkezi"ni görür. Normal kullanıcıya bayilik tanıtılmaz.
- **Nerede:** Web sitesi, sosyal medya hesapları, ajanslar ve bayilerin kendi kanalları. Uygulama içinde değil.
- **Bayi bulma:** Bayi adayları web sitesindeki iletişim adresinden ya da ajanslar aracılığıyla gelir. Yönetim bayiyi
  panelden açar ve bayi sözleşmesini onaylar.
- **Dolandırıcılığa karşı:** İsterseniz web sitesinde resmi bayi listesi yayınlanabilir (Bigo böyle yapar). Bu, sahte
  "bayi" dolandırıcılığını azaltır. Liste uygulamaya konmaz.

## 4. Yapılmaması gerekenler (Play hesabının kapanma riski)

Bunların hiçbiri kodla tamamen engellenemez. Panelden içerik girerken dikkat edin:

1. Banner, duyuru, sistem mesajı, push bildirimi ya da SDUI ekranlarına **web yükleme sayfasının linkini, bayi
   iletişim bilgisini, IBAN, USDT adresi veya WhatsApp numarasını koymayın.**
2. "Web'den alırsan %20 fazla Coin", "bayiden daha ucuz" gibi Play dışı ödemeyi teşvik eden kampanya metinleri
   uygulama içinde yayınlanmaz. Web sitesinde ve sosyal medyada yapılabilir.
3. Resmi hesaplardan (yönetim, destek) kullanıcılara özel mesajla bayi önerilmez.
4. Play mağaza sayfasındaki açıklamada bayilik ve web yükleme anlatılmaz.
5. Kullanıcıların sohbette yazdıkları kullanıcı içeriğidir. Yine de resmi hesapların bayi reklamı yapmaması gerekir.
   Bayilerin uygulama içinde reklam yapmasını topluluk kurallarıyla yasaklamak iyi olur (spam / reklam kuralı zaten var).

## 5. Hukuki yapı (bayi sözleşmesi bunu esas alır)

- Şirket bayiye Coin'i **toptan satar ve faturasını keser**. Bayi Coin'i **kendi adına ve kendi fiyatıyla** satar.
  Şirket son kullanıcıdan bayi aracılığıyla para toplamaz. Bu yüzden ödeme aracılığı (lisans gerektiren iş) sayılmaz.
- Bayi kimliği doğrulanır (KYC). USDT ile çalışan bayilerde kaynağı belirsiz para riskine dikkat edilir. Büyük ve
  olağandışı hacimler panelde izlenir.
- Web yükleme sayfasındaki kart ödemesi şirketin kendi satışıdır (PayTR üzerinden), bayiden bağımsızdır.

Bu bölüm bir avukatla gözden geçirilmelidir.

## 6. Google Play başvurusunda

- Veri güvenliği ve ödeme sorularında: "Uygulama içi dijital ürünler yalnızca Google Play Faturalandırma ile satılır."
- İnceleme ekibi bir bayi hesabıyla girerse stok alımını göremez. Bayi merkezi yalnızca Coin gönderme ve rapor gösterir.
- Test hesabı olarak normal kullanıcı hesabı verin; bayi hesabı vermeniz gerekmez.
