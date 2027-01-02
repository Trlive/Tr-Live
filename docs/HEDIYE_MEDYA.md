# Hediye, çerçeve ve giriş efekti dosyaları

Şeffaf animasyonların biçimi, sunucunun dosyaya ne yaptığı, hediyenin ekranda nereye konduğu ve ölçümler.
Kod: `backend/src/modules/media/media_vap.service.js` (dönüştürme), `media_matte.*` (siyah zeminden maske),
`media_budget.service.js` (bakım), `mobile/lib/services/fx_place.dart` (ekrandaki yer), `mobile/lib/widgets/anim_asset.dart` (oynatıcı).

## 1. Ne yüklenmeli

En iyiden en zayıfa. Yan yana iki sürüm varsa üstteki seçilir.

| Dosya | Sonuç |
|---|---|
| VAP (`vapc` ayarlı MP4) ya da maskesi yan yana / alt alta duran MP4 | En temiz. Telefona uygunsa görüntüye hiç dokunulmaz |
| Şeffaf WebM, MOV, hareketli PNG | Temiz; standart biçime çevrilir |
| SVGA, Lottie | Olduğu gibi oynar. SVGA'nın sesi, ad ve fotoğraf yeri çalışır. SVGA 1.x ve içinde kod (expression) olan Lottie desteklenmez |
| Siyah zeminli MP4 | Çevrilir, ama maske tahmindir: kenarlar ve koyu yarı saydam yerler gerçek maskeli dosya kadar temiz olmaz |
| Siyah gökyüzlü manzara (bina, tekne, şehir) | Gökyüzü ve boş şeritler şeffaf, manzaranın kendisi dolu |
| Kendi arka planı olan video | Şeffaf yapılamaz; kenarları yumuşatılır, siyahtan açılıp siyaha söndüğü yerler saydamlaşır |
| PAG | Desteklenmez. Satıcıdan aynı efektin VAP ya da WebM sürümü istenir |

## 2. Tek standart biçim

```
+----------------+----+--------+   renk : asıl renk x şeffaflık (ön-çarpımlı, siyah üstünde)
|  renk (w x h)  | 4  | maske  |   maske: kare bütçesine sığan en büyük boy, en az yarım
+----------------+----+--------+   H.264, BT.709 sınırlı aralık (dosyada yazılı), AAC ses
```

- **Neden ön-çarpımlı:** oynatıcı ekrana `renk + (1 - alfa) x zemin` çizer. Çarpılmamış renk kenarda beyaz hale bırakır.
- **Neden kare bütçesi:** kare 1080p'yi (8160 blok) aşarsa ucuz telefonun video çözücüsü dosyayı açamaz.
- **Üst sınır:** hediye 750x1624, 30 kare/sn; çerçeve ve koltuk efekti daha küçük. Sınırı en çok %10 aşan dosya olduğu gibi kalır.
- **Renk etiketi:** etiketsiz VAP dosyaları BT.601 ile üretilmiştir; telefon tahmin edip rengi kaydırmasın diye dosyaya yazılır.
- `vapc` ayarının en üst düzeyinde `tr` bulunur: `b` çizimin göründüğü kutu, `m` asıl gövde (binde), `e` tuvalin kenarında kesilen
  yönler (`ltrb`), `c` doluluk (%). Eski uygulama sürümleri bu alanı tanımaz ve yok sayar.

## 3. Kayıtlı dosyaların bakımı

Güncellemeden üç dakika sonra başlar; makine boşken dakikada bir video, en düşük işlemci önceliğiyle. İki sunucu aynı dosyayı almaz.

1. Maskesi "ne kadar parlaksa o kadar dolu" diye üretilmiş dosya (eski dönüştürücü) bulunur, maskesi yeni yöntemle baştan çıkarılır.
2. Daha önce küçültülmüş dosyanın orijinali yedekte duruyorsa kopya ondan yenilenir.
3. Renk ile maskenin yeri ters yazılmışsa düzeltilir; ayarı olmayan MP4 çevrilir.
4. Ekrandaki yer bilgisi ve eksik renk etiketi yazılır. SVGA, Lottie ve resimler yalnız ölçülür, değiştirilmez.

Hazır paketle gelen videoların maskesi bu yöntemle çıkarıldığı için işaretlidir (`tr.v`); bakım onlara dokunmaz.

Yeni dosya yeni adresle kaydedilir; telefonlar onu indirir. Eskisi yedekte kalır: panelde **Geri al**. Otomatik silme yoktur.
İşlenemeyen dosya panelde adıyla **Onarılamadı** görünür; **Dosyayı değiştir** hediyenin adını, fiyatını, sırasını ve satın almış
kişilerin eşyasını korur. "Sınır dışı" tutulan ve elle geri alınan dosyanın görüntüsüne dokunulmaz.

**Hediye dosyaları depoya konmaz** (`.gitignore`): sunucunun veritabanında durur, yedeği de oradadır. Yenisi yönetim panelinden yüklenir.

**Hazır paket (yalnız sunucudaki klasör ya da panelden zip):** `hediyeler/hazir/packN/` içindeki `g_ad.mp4` + `g_ad_icon.png` dosyalarını sunucu açılışta kendisi kurar
(`backend/src/modules/assets/asset_packs.service.js`; canlıda klasör salt okunur bağlanır). Yalnız kayıtlı sürümü N'den küçük olan
hediye güncellenir: ad, fiyat, sıra, sahipler aynı kalır, eski video yedeğe geçer, elle yüklenmiş simge korunur, silinmiş hediye geri
gelmez. Aynı paket ikinci açılışta bir şey yapmaz; panelden geri alınan hediye geri alınmış kalır. Panelden `TR-Live-paket-N.zip`
yüklemek de aynı işi yapar.

## 4. Ekrandaki yer

| Ekran | Kural |
|---|---|
| Oda (sesli ve görüntülü) | Üst bar ile alt bar arasında; barların üstüne çıkmaz. İki yana uzanan sahne bu alanı doldurur (kenarda düz kesik görünmez) |
| Küçük hediye (çizimi bu alanın en çok %55'i) | Sohbet bölümünde, tamamı görünecek boyda. Çok koltuklu odada en az %38'lik yer ayrılır |
| Görüntülü yayın | Üstten ekranın %36'sı (yayıncının yüzü) açık kalır. Hediye gerektiği kadar aşağı iner; uzun nesne en çok %80'e küçülür |
| PK | Açık kalan yer iki görüntünün tamamıdır (en çok ekranın %45'i) |
| Bütün ekrana yayılan sahne (kapı, konfeti) | Kaydırılmaz |
| Giriş efekti | Basık dosya sohbetin üstünde tam genişlikte şerit; öteki hediye gibi yerleşir |
| Uçan yazı ve şanslı çanta şeridi | Sohbet bölümünde, ekranın ortasının az altında; çanta şeridi yazının hemen altında |
| Koltuk hediyesi | Sesli odada avatar dairesinde. Görüntü penceresinde kesilmeden; tek yayıncıda göğüs hizasında |

Aynı kural panelde ("Göster") de çalışır. İkisi `mobile/test/fixtures/fx_place_cases.json` içindeki ortak örneklerle sınanır.

## 5. Ölçümler

Ölçümler denetim bilgisayarında, satıcının örnek dosyalarıyla yapıldı. **Gerçek telefonda ölçülmedi.** Sayılar PSNR (dB, yüksek olan
iyidir): efekt koyu / orta / beyaz zemine konup doğru sonuçla karşılaştırılır.

**Siyah zeminli videodan maske** (gerçek maskesi bilinen altı efektin siyah zeminli kopyası, eski → yeni):

| Efekt | Koyu zemin | Orta | Beyaz | Gövdede eksik doluluk |
|---|---|---|---|---|
| Noel | 34,7 → 42,6 | 26,5 → 29,0 | 20,9 → 23,9 | %31 → %5 |
| Yıldız | 33,6 → 41,0 | 26,5 → 27,0 | 20,3 → 21,9 | %37 → %3 |
| Müzik kutusu | 34,9 → 39,4 | 26,1 → 26,3 | 20,4 → 21,2 | %26 → %7 |
| Kanat | 36,3 → 40,7 | 30,8 → 27,5 | 25,8 → 22,8 | %7 → %1 |
| Madalya | 35,6 → 42,1 | 21,6 → 28,2 | 15,8 → 23,2 | %45 → %5 |
| Kelebek | 37,8 → 46,2 | 32,0 → 32,2 | 26,5 → 27,3 | %21 → %0 |

Gerçek maskeli dosya çevrilince aynı ölçü 38–46 dB'dir: en iyi sonuç maskeli dosyadan alınır.

**Kayıtlı eski dosyanın onarımı:** 12 örnekten 10'u onarıldı, 2'si zaten iyiydi. Gövdedeki eksik doluluk %18–51'den %1–10'a indi; biri
(siyah zeminde siyah pano) düzelmedi. Koyu zeminde yaklaşık 1 dB kaybedilir (ikinci sıkıştırma).

**Tür kararı:** 105 kaynak videonun 70'i nesne, 25'i siyah gökyüzlü manzara, 10'u tam sahne sayıldı.

## 6. Sınırlar

- Onarım, eksik gövdeyi doldurur; dosyada olmayan ayrıntıyı geri getiremez. İkinci sıkıştırma koyu zeminde yaklaşık 1 dB kaybettirir.
- Siyah nesne siyah zeminde görünmez: videoda bilgisi yoktur, maskesi çıkarılamaz. Gerçek maskeli dosya gerekir.
- Ses ve görüntünün birlikte başlaması, ucuz telefonların çözücü davranışı ve iPhone ancak gerçek cihazda doğrulanır.
- Satıcı örneklerindeki filigran silinmez; temiz ve lisanslı kopya satıcıdan alınır. Bu dosyalar herkese açık depoya konmaz.

## 7. Testler

`backend/test/media_vap.test.js` (dönüştürme, yapay dosyalarla), `media_care_pg.test.js` (bakım, geri alma, değiştirme),
`gift_pack_pg.test.js` (hazır paketin kurulması),
`mobile/test/{fx_place,fx_sound,anim_asset,room_fx,gift_fusion,svga_lite}_test.dart`, `web/panel/test/fx-place.test.mjs`.
