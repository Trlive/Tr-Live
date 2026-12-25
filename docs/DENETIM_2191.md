# 2.191.0 — Bütün sistem denetimi ve onarım raporu

25 Aralık 2026 · İncelenen: 2.190.2 (`2852828`) · Onarılmış: 2.191.0

> **Bu rapor "canlıya hazır" ilanı değildir.** Denemelerin tamamı denetim bilgisayarında yapıldı (x86, 4 çekirdek, 16 GB).
> Canlı sunucuya, canlı veritabanına ve gerçek kullanıcı verisine dokunulmadı. Gerçek telefon yoktu: ses, görüntü, ısınma ve
> Google Play satın alması telefonda denenmeden "doğrulandı" sayılmamalıdır.

## Kısa özet

| Önem | Anlamı | Bulunan | Düzeltilen | Kalan |
|---|---|---|---|---|
| **P0** | Para veya güvenlik için kritik | 3 | 3 | 0 |
| **P1** | Temel işlevi bozan | 9 | 9 | 0 |
| **P2** | Performans veya özellik sorunu | 49 | 48 | 1: yalnız 443 kapısına izin veren ağlarda ses yok (§14) |
| **P3** | Küçük hata, iyileştirme | 70 kadar | çoğu | §14 |

Bunlara ek olarak bağımsız son inceleme 15 sorun daha buldu. Bir bölümü bu turda yapılan değişikliklerdeki hatalardı.
Hepsi düzeltildi (§17).

- **Değişmeyenler:** tasarım, Coin fiyatları, oranlar, maaş tablosu, komisyonlar, finans kilidi, kullanıcı bakiyeleri, ses sağlayıcısı.
- **Gürültü engelleme ve mikrofon zinciri değişmedi.** Yapay zekâ kapalıyken zincir, sesi beğenilen 2.163.3 ve 2.163.7
  sürümleriyle aynı. Fark edilen kötüleşme başka üç yerden geliyordu ve düzeltildi (§10).
- **Bu güncelleme kurulurken bütün servisler bir kez yeniden başlar** (veritabanı ve ses sunucusu dahil). Sakin saatte yapın (§16).

---

## 1. Mimari haritası

Tam harita: [MIMARI.md](MIMARI.md) (bu denetimde koddan yeniden yazıldı). Kısaca:

```
Android uygulaması ──HTTPS/WSS──▶ Node.js 22 (tek süreç) ──▶ PostgreSQL 18
        │                               ▲
        └────ses / görüntü (WebRTC)────▶ LiveKit 1.13.11 ──olaylar──┘
Web paneli (Next.js) ──HTTPS──▶ aynı Node.js
```

Hepsi tek Oracle ARM sunucusunda, Docker Compose ile çalışır. `main` dalı 5 dakikada bir denetlenir ve kendiliğinden kurulur.
Koddan sayılan: 729 uç, 206 tablo, 164 migration, 28 sunucu modülü, 66 gerçek zamanlı olay.

## 2. İncelenen ve incelenmeyen alanlar

Yöntem: dört bağımsız uzman incelemesi (uygulama ve arayüz · sunucu, veritabanı, güvenlik · ses ve görüntü · performans, sunucu
betikleri, panel), para yollarının ayrıca satır satır denetimi, düzeltmelerden sonra iki yeni bağımsız son inceleme.

| Alan | Yapılan |
|---|---|
| Uygulama (`mobile/lib`, 178 dosya) | Ekranların, oda kodunun, servislerin ve pencerelerin tamamına yakını okundu. Taşma taraması: ana sekmeler, mağaza, 2/5/8/9/12/15/20/30 koltuklu sesli odalar, görüntülü odalar; 360×640, yazı 1,0 ve 1,3 kat, Türkçe ve Almanca |
| Sunucu (`backend/src`, 544 dosya) | Ara katmanlar, altyapı ve modüllerin tamamına yakını okundu. 729 ucun hepsi misafir, kullanıcı, yardımcı admin ve sahip olmayan yönetici olarak gerçekten çağrıldı |
| Para | Hediye, Coin, Elmas, Fasulye, çekim, maaş, ajans, bayi, ödeme siparişi, Google Play, iade, ters ibraz, mutabakat: kayıt, kilit ve tekrar yolları |
| Ses ve görüntü | Mikrofondan kulaklığa bütün zincir; LiveKit ve flutter_webrtc kaynakları; gerçek LiveKit 1.13.11 sunucusuyla denemeler; yerel C kodu bellek denetleyicileriyle |
| Panel | 425 API çağrısının hepsi gerçek uçlarla eşleştirildi; 42 yönetim ve 12 ajans/bayi sayfası tarayıcıda açıldı |
| Sunucu betikleri, CI | Kurulum, güncelleme, yedek, geri yükleme; 11 iş akışı |

**İncelenmeyen veya yalnız göz gezdirilen:**

- Canlı sunucu, canlı veritabanı, Oracle konsolu, güvenlik duvarı, Play Console, Firebase ve Google Cloud ayarları (erişim yok).
- Gerçek telefon, tablet, ARM işlemci; gerçek Google Play ve gerçek bildirim.
- Figma dosyası: adresi depoda yok, yalnız yerleşim özeti var (`figma_notlari.md`). Tasarım, uygulamanın kendi koduna göre denetlendi.
- iPhone sürümü (derlenen bir hedef değil).
- `svga_path.dart`, `countries.dart`, `world_countries.dart` açılmadı. Çizim kodunun yalnız zamanlayıcı ve veri okuma kısmı okundu.
- Çevirilerin dil kalitesi (yalnız eksik metin ve yer tutucu denetlendi).
- Panelin telefon içinde açılan üç sayfası (`/m/*`) tarayıcıda denenmedi.

---

## 3–5. Bulgular, düzeltilen dosyalar ve nedenleri

"Kayıt" sütunu düzeltmenin git numarasıdır; `git show <numara>` bütün dosyaları ve gerekçeyi gösterir. Yollar kısaltıldı:
`m/` = `mobile/lib/`, `b/` = `backend/src/`, `p/` = `web/panel/src/`.

Toplam 288 dosya değişti. Tam liste: `git diff --name-only 2852828..HEAD`.

### P0 — kritik

| # | Ne oluyordu | Kök neden ve düzeltme | Başlıca dosyalar | Kayıt |
|---|---|---|---|---|
| P0-1 | Aynı para işlemi iki kez yapılabiliyordu (Fasulye→Coin, bayiye gönderim, çekim talebi, WIP) | İşlem kaydedildikten sonra gelen bir hata tekrar korumasını siliyordu. Kaydı yapılmış işlem artık işaretleniyor; sonucu belirsizse tekrar edilmiyor | `b/middleware/validation/idempotency.js`, `b/infrastructure/database/{database,money_commit}.js`, `m/services/api.dart` | `92a2103`, `f117285`, `d59bb33`, `8184671`, `b403bed` |
| P0-2 | Google Play: para alınıyor, Coin verilmiyor, iade de olmuyordu | Uygulama, sunucunun reddettiği ödemeyi de Google'a onaylıyordu. Artık yalnız Coin yazılınca onaylanıyor; onaylanmayanı Google 3 gün içinde iade eder | `m/services/play_billing.dart`, `b/modules/payments/play.routes.js` | `4a62b7f` |
| P0-3 | Bir yönetici sınırsız Coin üretebiliyordu (finans kilidi açıkken de) | Etkinlik sağlayıcı anahtarını her yönetici koyabiliyordu. Yalnız işletme sahibinde (kayıtlı karar 11.6) | `b/modules/games/activities.routes.js` | `779656c` |

### P1 — temel işlevi bozan

| # | Ne oluyordu | Düzeltme | Başlıca dosyalar | Kayıt |
|---|---|---|---|---|
| P1-1 | Sözleşmesini onaylamamış ajansın primi, para yatmadan "ödendi" oluyordu | Özeti yalnız parayı yatıran kod kapatabilir | `b/modules/admin/admin_events.routes.js`, `b/modules/wallet/usd.routes.js` | `92a2103` |
| P1-2 | Yarıda kesilen Google Play satın alması hiç verilmiyordu | Açılışta, öne gelişte ve Coin ekranında Google'a soruluyor | `m/services/play_billing.dart`, `m/main.dart` | `4a62b7f` |
| P1-3 | Bildirimden veya arkadaş listesinden açılan oda görünmüyordu ama ses ve mikrofon çalışıyordu | Üstteki sayfalar önce kapanıyor | `m/screens/home_screen.dart`, `m/services/push_service.dart` | `861e913` |
| P1-4 | Kişinin kartından gönderilen hediye başkasına gidiyordu | Alıcı her zaman kartın sahibi | `m/screens/gift_sheet.dart` | `ef09530` |
| P1-5 | Bir yönetici, işletme sahibinin hesabını denetim kuyruğundan askıya alabiliyordu | Sahip ve personel koruması tek işlevde, bütün ceza yollarında | `b/middleware/authentication/privilege.js`, `b/modules/moderation/queue.service.js` | `aacc66e` |
| P1-6 | Odadan çıkan kişiye maaş saati yazılmaya devam ediyordu | Koltuk ile mikrofon oturumu aynı işlemde değişiyor; sahipsiz oturum 30 sn'de bir kapatılıyor | `b/modules/rooms/{mic.service,rooms_mic.routes,rooms.service}.js` | `8379e9d` |
| P1-7 | Küçük dosyalı dev bir fotoğraf sunucunun belleğini doldurabiliyordu | Ölçü sınırı (25 milyon piksel; hareketlide 4 milyon), aynı anda en çok 2 görsel | `b/modules/media/{images.service,image_moderation.service,moderation_frames}.js` | `db47f3f`, `48af899` |
| P1-8 | Bir yönetici bayi paketini, fiyatını ve ödeme bağlantısını değiştirebiliyordu | Yalnız işletme sahibi; eski ve yeni değer denetim kaydında (karar 11.7) | `b/modules/admin/admin_dealers.routes.js`, `b/modules/dealers/dealers.routes.js` | `779656c` |
| P1-9 | İkinci veya eski ses bağlantısı kapanınca süren odanın sesi kısılıyor, Bluetooth mikrofonu gidiyordu | Telefonun görüşme oturumu artık odanın kendisine ait | `m/services/room_audio.dart`, `m/screens/room/room_livekit.dart` | `61817b7` |

### P2 — performans veya özellik

**Uygulama**

| # | Ne oluyordu | Başlıca dosyalar | Kayıt |
|---|---|---|---|
| P2-1 | Google ödeme penceresi kapatılınca bütün satın alma düğmeleri ölü kalıyordu | `m/screens/coin_shop_screen.dart` | `4a62b7f` |
| P2-2 | Yeni kullanıcı kayıt sayfasında sonsuz dönen simgeyle kalabiliyordu | `m/screens/profile_setup_screen.dart` | `8e53269` |
| P2-3 | Bildirime dokununca sayfa çok geç açılıyor ya da hiç açılmıyordu | `m/services/push_service.dart` | `861e913` |
| P2-4 | Özel sohbette kısa kopma, yüklenmiş mesajları siliyor ya da hata sayfası gösteriyordu | `m/screens/messages_screen.dart`, `m/widgets/chat_merge.dart` | `8e53269` |
| P2-5 | Profildeki paylaşımlar, kişinin bütün geçmişini birden indiriyordu | `m/screens/feed_screen.dart` | `8e53269` |
| P2-6 | Harcama onayları dahil 426 metin öbür dillerde Türkçe kalıyordu | 44 ekran dosyası, `m/l10n/*` | `5c38718` |
| P2-7 | Dil listesinin son dilleri ekranın altında kalıyor, seçilemiyordu | `m/screens/settings_screens.dart` | `8e53269` |
| P2-8 | Web oyunu kapanınca bütün uygulamanın dikey ekran kilidi kalkıyordu | `m/game_center/gc_launcher.dart` | `8e53269` |
| P2-9 | Bağlantı kötüyken oyun penceresi 20 saniye kapanmıyordu | `m/game_center/gc_launcher.dart` | `8e53269` |
| P2-10 | Şifreli odaya bildirimden veya davet koduyla girilemiyordu | `m/screens/room_screen.dart`, `b/modules/rooms/rooms.routes.js` | `8e53269` |
| P2-11 | Şans kesesinden sonra eski Coin bakiyesi görünüyordu | `m/widgets/lucky_bag.dart`, `b/modules/gifts/luckybag.routes.js` | `8e53269` |
| P2-12 | Takip ve hayran listeleri 30 kişide kesiliyordu | `b/modules/users/users.routes.js` | `8e53269` |
| P2-13 | Sohbet listesi 50 kişide kesiliyor, okunmamış sayısı silinemiyordu | `b/modules/messaging/messages.routes.js` | `8e53269` |
| P2-14 | Coin yüklemede ID değiştirilince, geç gelen eski arama yanıtı ilk kişiyi seçili bırakabiliyordu | `b/modules/payments/pay_page.js`, `p/modules/dealer/coin_orders/sell.tsx` | `17b4b41` |

**Güvenlik, gizlilik ve yönetim**

| # | Ne oluyordu | Başlıca dosyalar | Kayıt |
|---|---|---|---|
| P2-15 | Okumayan bir bağlantı sunucunun belleğini büyütebiliyordu | `b/infrastructure/websocket/realtime.js` | `1e6b068` |
| P2-16 | Kimliksiz, geçersiz oyun istekleri veritabanını sınırsız büyütebiliyordu | `b/modules/game_center/{game_center.routes,sessions.service}.js` | `1e6b068` |
| P2-17 | Bir yönetici roketin hedefini düşürüp odaları Coin kaynağı yapabiliyordu | `b/modules/rooms/rocket.routes.js` | `1e6b068` |
| P2-18 | Bir yönetici herhangi bir bayinin stoğundan satış yapabiliyordu (karar 11.1 ile kaldırılmıştı) | `b/modules/admin/admin_dealers.routes.js` | `779656c` |
| P2-19 | Bir yönetici şanslı havuzlara Coin ekleyebiliyordu | `b/modules/admin/admin_security.routes.js` | `779656c` |
| P2-20 | Gizli kullanıcının adı engel listesinde ve başkasının ilişki duvarında görünüyordu | `b/modules/moderation/safety.routes.js`, `b/modules/relations/cp.routes.js`, migration 167 | `2253c4a` |
| P2-21 | Oda, aile ve ajans görselinde dış internet adresi kabul ediliyordu (denetimden geçmiyor, bakanların IP'si sızıyordu) | `b/modules/media/images.service.js`, `m/screens/room/room_admin.dart` | `2253c4a` |
| P2-22 | Engellenen kişi gönderiye yorum yapıp beğenebiliyordu | `b/modules/moments/feed.routes.js` | `2253c4a` |
| P2-23 | Tek şikâyetten aynı anda birden çok yayın cezası çıkabiliyordu; personel koruması yoktu | `b/modules/moderation/live_moderation.service.js` | `aacc66e` |
| P2-24 | Denetim kuyruğundaki "Odadan yasakla" hep hata veriyordu | `b/modules/moderation/queue.service.js` | `aacc66e` |
| P2-25 | Yenileme yanıtı ağda kaybolunca kullanıcı hesabından ve odadan atılıyordu | `b/modules/users/sessions.service.js` | `24b452c` |
| P2-26 | E-posta kodunda "en çok 5 deneme" sınırı işlemiyordu | `b/modules/notifications/email_codes.service.js` | `24b452c` |
| P2-27 | Silinen hesapta e-posta ve bildirim adresi kalıyordu | `b/modules/users/account_delete.service.js` | `24b452c` |
| P2-28 | Etkinlik kartları her açılışta bütün hediyeleri baştan topluyordu | `b/modules/events/weekly_events.service.js` | `1e6b068` |
| P2-29 | Panelde paket yükleme ve küçük resim doldurma hep hata veriyordu | `b/modules/assets/asset_packs.service.js`, `b/modules/admin/admin_catalog.routes.js` | `1e6b068` |
| P2-30 | Hareketli fotoğrafın yalnız birkaç karesi denetleniyor, WebP olanlar hep onaya düşüyordu | `b/modules/media/moderation_frames.js` | `db47f3f`, `a41cbae` |
| P2-31 | Bir yönetici e-posta sunucusunu veya telefon doğrulama projesini değiştirip şifre sıfırlama kodu alabilirdi | `b/modules/admin/admin_security.routes.js` | `a9864f2` |

**Ses ve görüntü**

| # | Ne oluyordu | Başlıca dosyalar | Kayıt |
|---|---|---|---|
| P2-32 | Yavaş internette odadan çıkan kişi sonradan ses sunucusuna bağlanıyordu | `m/screens/room/room_livekit.dart` | `61817b7` |
| P2-33 | Yayın izni gelmeden mikrofon açılmaya çalışılıyor, her deneme 10 saniye bekletiyordu | `m/screens/room/room_livekit.dart` | `61817b7` |
| P2-34 | Küçültülmüş görüntülü oda görüntüyü indirmeyi sürdürüyordu (dakikada 10–22 MB) | `m/screens/room_screen.dart` | `61817b7` |
| P2-35 | Yalnız 443 kapısına izin veren ağlarda ses yok | — | **açık**, §14 |
| P2-36 | Odaya girer girmez koltuğa oturan kişi 30 saniyeden uzun süre duyulmuyordu | `b/modules/rooms/{livekit_webhook.routes,publish_policy.rules}.js` | `7049478`, `61817b7` |
| P2-37 | Yayındayken HD açılınca bit hızı eski kalıyor, kamera öne dönüyordu | `m/screens/room/room_livekit.dart` | `61817b7` |
| P2-38 | Kablolu kulaklıkta oda sesi 1,7–5,3 dB kısık geliyordu | `m/services/spatial_audio.dart` | `6b4d5db` |
| P2-39 | Görüntülü yayın 15–20 saniyede bir kısa süre takılıyordu | `m/services/live_guard.dart`, `mobile/yerel/trlive_voice/…/FrameGrabber.java` | `c0806d3` |

**Hız, sunucu betikleri ve panel**

| # | Ne oluyordu | Başlıca dosyalar | Kayıt |
|---|---|---|---|
| P2-40 | Aynı istekte oturum 7 kez denetleniyordu | `b/middleware/authentication/auth.js` | `e6f19e4` |
| P2-41 | Ana sayfa oda listesi her telefon için baştan hesaplanıyordu | `b/modules/rooms/{room_list,rooms.routes}.js` | `e6f19e4` |
| P2-42 | Bir yayıncıya hediye yağmuru bütün uygulamayı bekletiyordu | `b/modules/gifts/gifts.routes.js`, `b/shared/utils/load_guard.js` | `e6f19e4` |
| P2-43 | İlk denemesi yarıda kesilen bozuk güncelleme geri alınmıyordu | `deploy/oracle/update.sh` | `8763e02` |
| P2-44 | Geçici ağ hatası sağlam sürümü "bozuk" sayıyor, bozuk sürüm kendiliğinden yeniden kurulabiliyordu | `deploy/oracle/update.sh` | `8763e02` |
| P2-45 | Disk dolunca yedek alınmadığı hâlde "yedek tamam" deniyordu | `deploy/oracle/backup.sh` | `8763e02` |
| P2-46 | Aynı gün yapılan çok güncelleme eski günlük yedekleri siliyordu | `deploy/oracle/backup.sh` | `8763e02` |
| P2-47 | Yedek, boş bir yeni sunucuya hatayla geri yükleniyordu | `deploy/oracle/restore.sh` | `8763e02` |
| P2-48 | Panelde "Kur" sekmesi beyaz sayfa açıyordu | `p/modules/admin/wallet/fin-ops.tsx`, `p/app/error.tsx` | `e7cb888` |
| P2-49 | Panel, hesaplar tutarken de "Fark var" gösteriyordu | `b/modules/admin/admin_finance.routes.js` | `e7cb888` |

### P3 — küçük hatalar (düzeltilenler)

- **Aynı anda gelen işlemler** (`a233e50`, `08780eb`): on ayrı yerde işlemlerin birbirini kilitlemesi ya da yarıda kalması: ajans
  daveti ve transferi, zamanlanmış bayi teslimi, ters ibraz, roket patlaması, aynı ürünü hediye etme, eşleşmeyen USDT, Google iadesi.
- **Özel mesaj** (`abc75f8`): yanıtı kaybolan mesaj iki kez gidiyordu; klavye son mesajı örtüyordu.
- **İzinler** (`5f90710`, `7174116`): kalıcı kapatılmış mikrofon/kamera için "Ayarları aç".
- **Sunucudan gelen ekranlar** (`7ebc218`): dokuz düğmenin dokuzu da olmayan adrese gidiyordu.
- **Küçük ekran hataları** (`214f831`, `8c31338`, `0ed9031`): arama, akış, oda listesi, koltuk penceresi, PK kurulumu, müzik listesi,
  tarih seçici, aile sayfası, taşan yazılar, saatlik sıralama, roket animasyonu, telefon doğrulamada iki sayfanın birden kapanması.
- **Sunucu** (`1e6b068`, `61e4d3d`, `15aa86d`): Ludo'da ayrılanın 6'sı sonraki oyuncuya geçiyordu; bozuk tarih 500 veriyordu; her
  sohbet mesajı boşuna bir veritabanı işlemi açıyordu; Node 20'nin desteği bitmişti; servis günlükleri sınırsızdı; günlük finans
  denetimi sık güncellenen sunucuda çalışmıyordu.
- **CI** (`aacc66e`, `a233e50`, `15aa86d`): altı test dosyası ve veritabanı yetkilerini sınayan iki test hiç çalışmıyordu; şimdi çalışıyor.
- **Belgeler** (`a5c6787`): mimari belgesi eski kurulumu anlatıyordu; uç listesi 60'a yakın yönetici ucunu yanlışlıkla "açık" yazıyordu.

---

## 6. Güvenlik

**Sonuç:** P0-3, P1-5, P1-7, P1-8 ve P2-15 … P2-31 düzeltildi. Kalan açık güvenlik kararları §14'te.

Yapılan denetimler ve sonuçları:

- **Yetki:** Belgedeki 729 ucun hepsi dört kimlikle gerçekten çağrıldı (1.396 istek). Her uç, belgede yazdığı gibi reddetti.
- **Başkasının verisi (IDOR):** 141 yazma ve 170 kadar okuma ucunda başkasının kaydına erişen yol bulunmadı.
- **SQL:** Sorgu metnine giren 326 değişken parça kod çözümleyiciyle bulunup tek tek denetlendi: hepsi koddaki sabitler ya da izin
  listesinden geliyor. Kullanıcının yazdığı değer sorguya yalnız parametre olarak gidiyor.
- **Oturum:** Kapalı, süresi dolmuş, imzasız ve başka yöntemle imzalanmış anahtarlar reddediliyor.
- **Dosya yükleme:** Ölçü, tür ve kare denetimi; dış adres kabul edilmiyor; hareketli fotoğrafın bütün akışından 8 kare inceleniyor.
- **Bağımlılıklar:** `npm audit` sunucuda 0 açık.
- **Gizli bilgi:** Bu denetimde eklenen bütün satırlar tarandı, anahtar veya parola yok (yalnız testlerdeki uydurma değerler). Eski bir
  Android imza anahtarı git geçmişinde duruyor (bugünkü anahtar değil; `docs/security/SECURITY_FINDINGS.md` SEC-01). Play Console'da
  kullanılmadığı doğrulanmalı.
- **Bazı bulguların ayrıntısı**, canlı sunucu güncellenene kadar burada yazılmadı; işletme sahibine ayrıca bildirildi.

## 7. Uygulama (Flutter) performansı

Telefon olmadığı için **kare hızı, açılış süresi, bellek ve ısınma ölçülmedi.** Kod ve test ortamında kanıtlananlar:

| Konu | Önce | Sonra |
|---|---|---|
| Profildeki paylaşımlar (200 gönderi) | Kaydırmadan 10 istek, 200 kart | Sona yaklaştıkça sayfa sayfa |
| Küçültülmüş görüntülü oda | Görüntü inmeye devam (1,3–3 Mbit/sn) | İnmiyor; ses sürüyor |
| Yayın denetim karesi (JPEG) | Kamera iş parçacığında tam boy, 720p'de 20 ms (sunucu çekirdeği) | Küçük kopya, arka planda |
| Saatlik sıralama | Arka planda da 15 sn'de bir istek | Yalnız ekrandayken |
| Roket animasyonu | Güç tasarrufunda da her karede çiziliyordu | Duruyor |
| Bırakılmayan denetleyici, zamanlayıcı, dinleyici | Bütün `State` sınıfları tarandı: yok | — |

## 8. Sunucu performansı

Aynı bilgisayarda sunucu, veritabanı ve yük aracı birlikte çalıştı. **Sayılar yalnız birbirine göre anlamlıdır; canlı sunucunun
kaç kişi taşıdığını göstermez.** Ses ve görüntü yükü bu testte yoktur.

**Ağır yük — 2.500 sanal kullanıcı, 30 saniye**

| Ölçü | 2.190.2 | 2.191.0 |
|---|---|---|
| İstek / saniye | 825 | 843 |
| Hatalı istek | 4.037 | 562 |
| Ulaşan sohbet mesajı | 6.220 | 22.618 |
| Sohbet gecikmesi (orta / en kötü %5) | 3,6 sn / 4,1 sn | 0,007 sn / 2,4 sn |
| Node işlemci (tek çekirdek) | %102 | %73 |
| PostgreSQL işlemci | %159 | %98 |
| Açılış listeleri (en kötü %5) | 6–7 sn | 16 sn * |

\* Bu satır kötüleşmiş görünür: eski sürümde bu isteklerin çoğu 20 saniyede zaman aşımına uğrayıp "hata" sayılıyordu; yenisinde geç de
olsa yanıt alıyor. Yani bu yükte ilk açılış hâlâ yavaştır. Sınır, tek çekirdekte çalışan Node sürecidir.

**Orta yük — 600 sanal kullanıcı:** PostgreSQL %135 → %69, Node %60 → %44; oda içi isteklerin en kötü %5'i 4,0 → 1,3 sn. Sunucu yeniden
başlayınca son telefonun toparlanması 15,0 → 8,6 sn. Hediye yağmurunda öbür isteklerin en kötü %5'i 1.388 → 13 ms.

**Hafif yük — 300 sanal kullanıcı:** fark yok.

Yük testi aracı artık depoda: `backend/tools/yuk_testi.mjs`. Yalnız adında `yuk`, `test` ya da `e2e` geçen yerel veritabanında çalışır.

## 9. LiveKit ve WebRTC

- **Oda ömrü:** İzin geç gelince mikrofon 0,5–12 saniyelik gecikmelerin hepsinde açılıyor, en çok bir ek bağlantı kuruluyor, döngü yok.
  İzin hiç gelmezse bir uyarı çıkıyor. (Gerçek oda ekranı ve gerçek LiveKit SDK'sı, taklit sunucu ve telefonla.)
- **Koltuğa oturma:** Gerçek LiveKit sunucusunda eski kodda 25 saniyede 0 bayt ses; yeni kodda yaklaşık 1 saniyede ses.
- **Çıkış:** Mikrofon, kamera ve bağlantı kapanıyor. İnternet kopukken kamera da hemen kapanıyor.
- **Ses paketleri:** FEC, DTX, RED ve NACK gerçek sunucuda gerçekten anlaşılıyor (iki uçla doğrulandı).
- **Koltuk düzenleri:** 2, 4, 5, 6, 8, 9, 12, 15, 20, 25, 30 sunucuda destekleniyor; koltuk ve kullanıcı yönetimi birbirini etkilemiyor.
- **Kapasite:** Kaç kişinin aynı anda sorunsuz ses alacağı **ölçülmedi**. 1.500 kişilik oda için kanıt yoktur.

## 10. Ses kalitesi

**Bugünkü zincir (varsayılan ayar):**
mikrofon (görüşme kaynağı) → yankı giderme → gürültü bastırma → otomatik ses düzeyi → yüksek geçiren süzgeç → Opus 48 kHz, 20 ms,
en çok 64 kbit/sn, FEC + DTX + RED → LiveKit (yeniden sıkıştırmaz) → alıcı tamponu → görüşme sesi.

- **Çift işleme yok:** Bir yankı giderici, bir gürültü bastırıcı (telefonun kendisininki, WebRTC ya da yapay zekâ; hiçbir zaman ikisi
  birden), bir ses düzeyi denetimi.
- **Tek anahtar:** WebRTC gürültü bastırması kendiliğinden çalışır. "Gürültü engelleme" anahtarı yalnız yapay zekâyı (RNNoise) açar;
  varsayılanı kapalıdır. Bu davranış korunmuştur.
- **Müzik konuşurken kısılmıyor.** Yalnız hediye efekt sesleri konuşma sırasında azalıyor.

**Eski, beğenilen sürümlerle karşılaştırma** (2.163.3 ve 2.163.7; kitaplık sürümleri aynı):

| Parça | Sonuç |
|---|---|
| Mikrofon ayarları, Opus, DTX, RED | Aynı |
| Kablolu kulaklık | 2.171.0'dan beri 1,7–5,3 dB daha kısıktı → düzeltildi; hesapla −0,4 … +1,0 dB |
| Görüntülü oda | 2.186.0'dan beri 15–20 saniyede bir takılıyordu → kare arka planda alınıyor |
| PK veya başarısız bağlantı sonrası | Ses kulaklık hoparlörüne geçiyor, kısılıyordu (eski sürümlerde de vardı) → düzeltildi |

Bunlar kod, sinyal hesabı ve gerçek ses sunucusuyla gösterildi. **Kulakla ve telefonda doğrulanmadı.**

**Bilinen sınır:** Kendi yankı gidericisi olmayan telefonlarda, hoparlörden çalan müzik ve hediye sesi açık mikrofona girer. Eski
sürümlerde de böyleydi. Telefon testi 7 bunun için.

## 11. Görüntü kalitesi

Gerçek SDK'dan okunan yayın ayarları (VP8, üç katman, izlenmeyen katman durur, izleyenin ekranına göre katman seçilir):

| Durum | En üst katman | Toplam yükleme |
|---|---|---|
| Canlı yayın, HD açık, güçlü telefon | 1920×1080, 30 kare, 3 Mbit/sn | 3,6 Mbit/sn |
| Canlı yayın, güçlü telefon | 1280×720, 25 kare, 2 Mbit/sn | 2,6 Mbit/sn |
| Canlı yayın, diğer telefonlar | 960×540, 25 kare, 1,3 Mbit/sn | 1,9 Mbit/sn |
| Çoklu görüntülü oda | 960×540, 25 kare, 0,8 Mbit/sn | 1,4 Mbit/sn |
| Güç tasarrufu | 640×360, 20 kare, 0,45 Mbit/sn | 0,6 Mbit/sn |

Ağ zayıflayınca sunucu yalnız görüntüden kısar, sesi durdurmaz. Bu ayarlar değiştirilmedi; yalnız yayındayken HD'ye geçişte bit
hızının güncellenmemesi (P2-37), takılma (P2-39) ve küçültülmüş odada boşa indirme (P2-34) düzeltildi. Netlik, gecikme ve ısınma
telefonda ölçülmedi.

---

## 12. Test sonuçları

Ortam: x86, 4 çekirdek, Node 22, PostgreSQL 16, Flutter 3.50.3. "Önce" 2.190.2, "sonra" bütün düzeltmelerden sonrasıdır.

| Test | Komut | Önce | Sonra |
|---|---|---|---|
| Sunucu birim | `npm test` | 832 testin 813'ü geçti, 19'u atlandı ¹ | 860 testin 841'i geçti, 19'u atlandı ¹ |
| Kod denetimi | `node scripts/check.mjs` | geçti | geçti |
| Uçtan uca (canlıdaki ayrı veritabanı yetkileriyle) | `npm run test:e2e` | 76 testin 74'ü geçti, 2'si atlandı | 76 / 76 |
| Veritabanı testleri | CI listesi (`backend.yml`) | 127 / 127 | 167 / 167 |
| Eşzamanlılık | `npm run test:pg` | geçti | geçti |
| Para, yetki, gizlilik, yük (kendi veritabanında) | `node --test test/*_pg.test.js` (CI listesi) | yalnız finans kilidi: 11 / 11 | 89 / 89 |
| Üretim imajı + PostgreSQL 18 | derlenen Docker imajında uçtan uca + yukarıdaki liste | yapılmadı | uçtan uca 76 / 76, para ve yetki 89 / 89 (PostgreSQL 18.7, Node 22.24.0) |
| Panel | `tsc`, `eslint`, `next build` | tsc ve eslint temiz | üçü de temiz |
| Uygulama çözümleyicisi | `flutter analyze` | 0 hata, 0 uyarı | 0 hata, 0 uyarı (352 küçük öneri) |
| Uygulama testleri | `flutter test` | 309 geçti | 381 geçti, 10'u bir alt satırda koşar |
| Google Play akışı | `flutter test --dart-define=CHANNEL=play test/play_billing_test.dart` | — | 10 / 10 |
| Ses eklentisi, Java tarafı | `native/tests/jni/run.sh` | — | geçti |
| Ses motoru, C | `ctest` | 6 / 6 | 6 / 6 |
| Biçim | `dart format --set-exit-if-changed` | — | **geçmiyor:** 234 dosyanın 232'si farklı satır genişliğinde. Bilerek uygulanmadı: davranışı değiştirmez, her satırı değişmiş gösterir |

¹ Atlananlar veritabanı isteyen testlerdir; "Veritabanı testleri" satırında çalışırlar.

**Yeni testler:** sunucuda 15, uygulamada 11 yeni dosya. Hatalar için yazılan testler eski davranışla da çalıştırıldı ve başarısız
olduğu görüldü; yani hata geri gelirse test yakalar. Eski kodda denenmeyenler: "25 MB üstü şarkı" ve "ayarlara yönlendirme"
testleri, bir de yalnız yeni bir işlevi sınayan ikisi (`live_guard_test`, `load_guard.test`).

**Değiştirilen eski testler:** Hiçbir test silinmedi, gevşetilmedi. Uçtan uca testlerin üçü yeni kurala göre güncellendi: yenileme
anahtarı aynı istekte aynı yanıtı veriyor; oda listesi 2 saniye bellekten geliyor; dış adresli oda teması reddediliyor.

**Test edilmeyen koşullar:** gerçek telefon, gerçek Google Play, gerçek bildirim, ARM işlemci, canlı veri büyüklüğü, gerçek ses ve
görüntü yükü, ses sunucusunun yeniden başlaması, bir saat arka planda kalma, panel para formlarının tarayıcıda elle denenmesi.

## 13. Android derlemesi

- Bu denetim ortamında Android SDK yok; APK **yalnız GitHub'da** derlenebilir.
- 2.190.2 (`2852828`): GitHub'da derlendi, emülatörde açıldı, testler yeşil.
- 2.191.0: bu rapor yazıldığında GitHub'a gönderilmemişti, bu yüzden **henüz derlenmedi**. Sonuç, gönderilince GitHub'daki denetimlerde görünür.
- Android tarafında değişen beş yer ilk kez o derlemede sınanacak: ayarlara yönlendirme (`MainActivity.kt`), bildirim servisi
  (`AndroidManifest.xml`), denetim karesi (`FrameGrabber.java`, `TrliveVoicePlugin.java`) ve eklenti arayüzü. Denetim karesi sınıfı
  gerçek WebRTC sınıflarıyla derlendi ve JVM'de test edildi; cihazda denenmedi.
- Paket kimliği `com.trlive.tr_live` ve imza anahtarı değişmedi.

---

## 14. Kalan sorunlar

**Düzeltilmeyen P2**

- **Yalnız 443 kapısına izin veren ağlarda ses gelmez** (bazı okul, iş, otel ağları). Çözüm 443'ü paylaştırmayı ve başka bir
  sağlayıcıdan sertifika almayı gerektirir; bütün site aynı kapıdan geçtiği için önce ikinci bir makinede denenmeli
  (`deploy/oracle/KURULUM.md` §6).

**İşletme sahibinin kararı gereken**

| Konu | Durum |
|---|---|
| Hukuki kapı: USDT, PayTR yabancı kart, vergi, kimlik doğrulama | Doğrulanmadı (`OPEN_RISKS.md` R-01 … R-04). Finans kilidi bunlar bitmeden açılmamalı |
| Kimliksiz para çekme ve Fasulye→bayi aktarımı | Koruma kodda hazır, anahtarları kapalı |
| Tek tek maaş ödemesi kimlik ister, toplu ödeme istemez | Kural seçilmeli |
| Dönem kapanışında atlanan hakediş | Sonradan yalnız elle ödenebiliyor |
| Bayi paketinde fiyat 0 yazılabiliyor | İsteniyorsa engellenebilir |
| `main` dalı korumasız: birleştirilen her şey canlıya kurulur | GitHub'da dal koruması önerilir |
| Azerbaycan telefonunda uygulama İngilizce açılıyor | Türkçe açılması önerilir |
| 450 kadar metin yedi dilde İngilizce | Para ile ilgili olanlar sekiz dilde tamam |
| Yüklenip kullanılmayan görseller hiç silinmiyor | Süre ve kota kararı gerekir |
| Bu sürümden önce silinen hesaplarda e-posta duruyor | Tek seferlik temizlik geri alınamaz; onay gerekir |
| Özel mesajların saklama süresi | Sınırsız |

**Bilinen küçük sınırlar**

- Sunucu tek Node süreciyle çalışır; toplu açılışta sınır odur. İkinci süreç için ortak yayın kanalı gerekir.
- WhatsApp gibi uygulama aramaları tanınmıyor; oda sesi arama sırasında sürebilir (telefon testi 5).
- Bağlantı kopukken odadan çıkınca (kapalı) mikrofonun Android göstergesi 10 saniyeye kadar kalabilir.
- Uzun bir sunucu kesintisinden sonra açık mikrofon oturumları kesinti süresini de sayar.
- Panel para formlarındaki tekrar koruması, sayfa yenilenirse sıfırlanır.
- Bayi yükleme talebinin yanıtı kaybolursa iki bekleyen talep oluşabilir (para hareketi yok).
- Yanıtı kaybolan bir ödemeden sonraki 10 dakika içinde aynı ödeme bilerek yeniden yapılırsa ekran "başarılı" der ama ikinci ödeme
  yapılmaz. İki kez ödetmemek için böyle; bakiye doğruyu gösterir.
- 2.191.0'a geçmeyen telefonlarda, yanıtı kaybolan bir işlemin tekrarı genel istek sınırına takılırsa sonraki dokunuş ikinci kez
  ödetebilir. Çok nadir; yeni sürümde düzeltildi.
- Hâlâ büyüyen tablolar var (oda mesajları, mikrofon oturumları, günlük sayaçlar). Bugünkü boyutta sorun değil.
- Kullanıcı araması ve birkaç yönetim raporu kayıt sayısıyla yavaşlar (50.000 kullanıcıda arama 52–187 ms).

## 15. Gerçek telefonda yapılması gereken testler

İki telefon (A ve B), aynı oda, B'de kulaklık. Her denemede telefon modeli ve Android sürümü not edilmeli.

**Önce para ve temel akış**

1. **Google Play:** satın al, vazgeç, internet kesikken satın al, uygulamayı öldürüp yeniden aç. Coin bir kez gelmeli.
2. **Bildirim:** uygulama kapalıyken, arkadayken, odadayken ve şifreli oda için bildirime dokun. Oda görünür açılmalı.
3. **İzinler:** mikrofon ve kamerayı iki kez reddet, "Ayarları aç"tan izin ver, dön. Ses ve kamera kendiliğinden açılmalı.

**Ses**

4. **Koltuk:** odaya girip 1 saniye içinde otur ve konuş. B 1–2 saniyede duymalı. 10 kez tekrarla.
5. **WhatsApp araması:** A koltuktayken arama gelsin. B aramayı duyuyor mu? Kapanınca A'nın sesi geri geliyor mu?
6. **Kablolu ve Bluetooth kulaklık:** aynı konuşmacı, aynı ses düzeyi. Kısılma, tıklama ya da hoparlöre geçme olmamalı.
7. **Müzik yankısı:** A hoparlörle, mikrofon açık, odada müzik. B müziği iki kez duymamalı.
8. **PK sonrası:** görüntülü PK başlat, bitir. Ses kısılmamalı, kulaklık hoparlörüne geçmemeli.
9. **Ağ değişimi:** konuşurken Wi-Fi'den mobil internete geç; sessizlik kaç saniye?

**Görüntü ve kararlılık**

10. **Takılma:** canlı yayında 2 dakika hızlı say. 15–20 saniyede bir kesinti olmamalı. HD açıkken de dene.
11. **Isınma:** 30 dakika yayın; ısınma uyarısı, kare hızı ve pil.
12. **Arka plan:** odadayken ana ekrana dön (ses sürmeli); uygulamayı kaydırıp kapat (bildirim kaybolmalı).
13. **Oyun:** bağlantı kötüyken web oyununu kapat; ekran dikey kalmalı.
14. **20 koltuklu dolu odada hediye animasyonları** (zayıf telefon), tablet, Arapça ve büyük yazı.

## 16. Canlıya almadan önce kontrol listesi

**Birleştirmeden önce**

- [ ] GitHub'daki bütün denetimler ve Android derlemesi yeşil.
- [ ] §15'teki 1–4, 6, 10 ve 12. testler derlenen APK ile yapıldı.
- [ ] Sunucu panelinden yedek alındı; yedek anahtarı elinizde.
- [ ] Sakin bir saat seçildi. Veritabanı ve ses sunucusu dahil bütün servisler bir kez yeniden başlar, açık odalar kopar.

**Birleştirdikten sonra** (sunucu kendisi kurar; ilk kontrol 5 dakika içinde başlar)

- [ ] Sunucu panelinde durum "sağlıklı", sürüm 2.191.0.
- [ ] Yönetim paneli → Coin → "Kur" sekmesi açılıyor; mutabakat kartı "fark yok".
- [ ] Bir odaya girip ses ve hediye denendi.
- [ ] Hata kayıtlarında "Tümünü temizle"ye bir kez basıldı.
- [ ] Etkinlikler ekranında "Coin API" işareti olan kayıt varsa işletme sahibi kontrol etti.
- [ ] Google Play'e 2.191.0 yüklendi. Uygulama içindeki düzeltmeler eski sürümlerde çalışmaz.

**Sorun çıkarsa**

- Sunucu sağlıklı açılmazsa kendiliğinden önceki sürüme döner.
- Bu ilk kurulumu hâlâ eski güncelleme betiği yapar. Yalnız ağ hatası yüzünden başarısız olursa sürümü bozuk sayıp yeniden denemez:
  `main` dalına yeni bir kayıt göndermek (ya da sunucuda `/opt/trlive/state/bad-commit` dosyasını silmek) yeniden başlatır.
- Elle dönmek için GitHub'da birleştirme geri alınır (Revert). Veritabanına dokunmak gerekmez: 2.190.2 sunucusu, migration 167
  uygulanmış veritabanında uçtan uca testlerin 76'sını da geçti.
- Migration'ın kendisini geri almak gerekirse: `tools/sql/geri_al_167_block_was_hidden.sql`.

**Finans kilidini açmadan önce:** `OPEN_RISKS.md` R-01 … R-04 yazılı olarak doğrulanmalı.

## 17. Bağımsız son inceleme

İki yeni inceleyici, düzeltmeleri baştan sona ve yazanlardan bağımsız okudu; denemelerini kendi kopyalarında yaptı.

15 sorun bulundular. Kritik (P0) yoktu ve hiçbir düzeltmenin geri alınması gerekmedi. Hepsi düzeltildi. "Bu tur" yazanlar bu
denetimde yapılan değişikliklerin getirdiği ya da eksik bıraktığı hatalardır.

| Önem | Ne bulundu | Kaynağı | Kayıt |
|---|---|---|---|
| P1 | Mikrofon izni telefon ayarlarından açılıp dönülünce ses yayına girmiyordu | bu tur (`5f90710`) | `7174116` |
| P1 | Kamera izni kalıcı kapalıyken yayın ekranı durmadan yeniden deniyordu | bu tur (`5f90710`) | `7174116` |
| P2 | Yanıtı kaybolan bir satın almanın tekrarı sıklık sınırına takılırsa sonraki dokunuş ikinci kez ödetebiliyordu | bu tur, eksik (`92a2103`) | `d59bb33`, `8184671` |
| P2 | Yanıtı kaybolan satıştan sonra başka kişiye yapılan satış "gönderildi" görünüyor ama gitmiyordu | eski | `b403bed` |
| P2 | Gerçek boyutunu gizleyen GIF, boyut ve müstehcenlik denetiminden geçiyordu | bu tur, eksik (`db47f3f`) | `48af899` |
| P2 | Bomboş yeni bir sunucuya kurulum yarıda sessizce duruyordu | eski | `b136465` |
| P3 | Şanslı havuza Coin ekleme isteği, bağlantı koparsa iki kez işlenebiliyordu | bu tur, eksik (`92a2103`) | `f117285` |
| P3 | Hareketli PNG'nin yalnız ilk karesi denetleniyordu | eski | `a41cbae` |
| P3 | Sıklık sınırına takılan tekrar, saklanan yanıtı alamıyordu | eski | `8184671` |
| P3 | Kamera kapanırken görüntülü sekmeye dönülünce önizleme dönen simgede kalıyordu | bu tur, eksik (`61817b7`) | `7174116` |
| P3 | İnternet kopukken odadan çıkınca kamera 10 saniye açık kalıyordu | bu tur (`61817b7`) | `d59bb33` |
| P3 | İlk izin penceresi yanıtsız kapatılınca yalnız "Ayarları aç" çıkabiliyordu (Android 11+; telefonda doğrulanmadı) | bu tur (`5f90710`) | `d59bb33` |
| P3 | Uzun çeviriler 320 dp telefonda düğmeye sığmıyordu ("Koruyucu Ol" ödeme düğmesi dahil) | bu tur (`5c38718`) | `8c31338` |
| P3 | Toplu şarkı ekleme, sınır dolunca Türkçe dışındaki dillerde durmuyordu | eski | `8c31338` |
| P3 | `CHANGES.md` henüz yazılmamış bu rapora bağlantı veriyordu | bu tur | bu rapor |

Bunların yanında birkaç küçük gözlem de düzeltildi: uygulama kaydırılıp kapatılınca oda bildirimi kalıyordu (`f691080`); ses sunucusu
geciktiğinde yanlışlıkla "mikrofon iznini kontrol et" deniyordu (`8c31338`).

**Denendi, sorun bulunmadı:** eski sunucunun yeni veritabanıyla çalışması; güncelleme betiğinin eski sürümden ilk çalışması (başarı,
derleme hatası, sağlıksız sürüm, yedek hatası); 200 eşzamanlı hediye; 60 eşzamanlı görsel denetimi; yayın izni gecikmeleri; HD ve kamera
değişimi; Google Play akışı; hediye alıcısı; eski uygulama ile yeni sunucu ve tersi; yeni testlerin eski kodda başarısız olduğu.
