# Mimari

Son güncelleme: 2.191.0 (sayılar koddan alındı; tam listeler `generated/` altında).

## Bileşenler

```
 Android uygulaması (Flutter 3.50.3)          Web paneli (Next.js, /yonetim)     Bayi / ödeme sayfaları (/pay, /dealer-api)
   │ HTTPS /api/*   JSON, Bearer token              │ HTTPS /api/admin/* ...               │
   │ WSS   /ws      oda ve kişi olayları            │                                      │
   │ WebRTC         ses / görüntü                   │                                      │
   ▼                                                ▼                                      ▼
 ───────────────────────── tek Oracle ARM sunucu · Docker Compose (deploy/oracle/compose.yml) ─────────────────────────
 caddy (443)      sertifika, yönlendirme: alan adı → backend / web / panel / LiveKit
 backend          Node.js 22 + Express 5, TEK süreç (src/server.js): API + WebSocket + zamanlayıcılar
 postgres         PostgreSQL 18 · 206 tablo · 164 migration (dış ağa kapalı)
 livekit          LiveKit SFU 1.13.11 (host ağı: 7880 WebSocket · 7881 TCP · 7882 UDP): ses ve görüntü paketleri yalnız buradan geçer
 web              tanıtım sitesi + yönetim/ajans/bayi paneli (statik dosyalar, veritabanına erişmez)
 panel            sunucu paneli (/panel): kurulum, ayar, yedek, güncelleme durumu
 zamanlı işler    5 dakikada bir main dalını kontrol edip günceller (sağlık kontrolü + geri dönüş) · 04:30 şifreli yedek
```

Ses ve görüntü backend'den **geçmez**: uygulama odaya girince backend yetkili bir LiveKit anahtarı üretir, medya doğrudan
telefon ↔ LiveKit arasında akar. Backend odayı LiveKit webhook'ları ve kendi WebSocket'iyle izler.

| Katman | Teknoloji | Not |
|---|---|---|
| Mobil | Flutter, yalnızca Android (`com.trlive.tr_live`) | `livekit_client`, `flutter_webrtc`; yerel eklentiler: `mobile/yerel/trlive_voice` (RNNoise, uzamsal ses), `trlive_capture` (ekran görüntüsü engeli), `flutter_vap_kit` (şeffaf mp4 hediye) |
| Ses/görüntü | LiveKit SFU | Opus 64 kbps'ye kadar, DTX, FEC, RED; koltuk sayıları 2, 4, 5, 6, 8, 9, 12, 15, 20, 25, 30 |
| API | Express 5 | Async hatalar otomatik `next(err)`'e gider · 729 uç (74 dosya), kimlik kapısı her uçta `generated/api.md`'de yazılı |
| Veritabanı | PostgreSQL, ham SQL | Para işlemleri için satır kilidi (`FOR UPDATE`) ve kısıtlar; üretimde ayrı roller (uygulama, finans, migration, salt okunur) |
| Gerçek zamanlı | `ws` (Socket.IO yok) | Hafif; istemci yeniden bağlanmayı kendisi yönetir |
| Medya dosyaları | PostgreSQL, isteğe bağlı Cloudflare R2 | Hediye / çerçeve / efekt dosyaları imzalı ve süreli adresle verilir |

## İstek akışı

1. `firewall()` — IP yasağı, WAF kuralları (SQLi/yol gezintisi kalıpları), IP başına dakikalık sınır. Kötü davranış puanı eşiği geçen IP otomatik yasaklanır.
2. `helmet` başlıkları, `cors`, `express.json({limit: 100kb})`, `bodyGuard` (aşırı derin JSON, `__proto__` anahtarları).
3. Zorunlu güncelleme kapısı: `X-App-Version` başlığı yönetim panelindeki en düşük sürümün altındaysa 426.
4. Router: `requireAuth` → `authenticateToken` her istekte kullanıcıyı (ve cihaz oturumunu) veritabanından okur: hesap aktif mi, ban süresi doldu mu, `token_version` güncel mi, oturum kapatılmış mı.
5. Uç bazlı hız sınırı `userLimit(ad, adet, süre)`.
6. İş mantığı. Para/bakiye değişen her işlem tek `tx()` içinde; ilgili satırlar **id sırasıyla** kilitlenir (deadlock önlemi).
7. Hata yakalayıcı: 4xx mesajı aynen, PostgreSQL hata kodları Türkçe mesaja çevrilir, 5xx ayrıntısı istemciye gitmez.

## Gerçek zamanlı katman

* Bağlantı: `wss://SUNUCU/ws?token=JWT[&roomId=...]`. Kullanıcı başına en fazla 5, IP başına 300 bağlantı (mobil operatörlerde binlerce kişi aynı IP'yi paylaşır); 10 sn'de 40 mesaj sınırı.
* İstemci `room_subscribe` ile odaya abone olur; sunucu üyeliği doğrular.
* "Yazıyor...": istemci `typing {to}` gönderir (en fazla 2,5 sn'de bir); sunucu yalnızca arkadaş, engelsiz ve DM'i açık kişiye `typing` iletir.
* Çevrimiçi durumu: istemci ekranda gördüğü kişileri `presence_watch` ile bildirir; sunucu anlık durumu (`presence_state`) ve değişiklikleri (`presence`) gönderir. Son bağlantı kapanınca 20 sn tolerans vardır (ağ geçişlerinde durum titremesin); sonra `users.last_seen_at` yazılır.
* Sunucu olayları: `hub.sendToUser`, `hub.broadcastRoom`, `hub.broadcastGlobal` (tam liste: [generated/realtime.md](generated/realtime.md)).
* Sunucu 30 sn'de bir ping atar; mobil istemci 70 sn sessizlikte bağlantıyı yarı açık sayıp yeniden kurar.
* **Sınır:** hub bellek içidir; backend tek süreç çalışır. İkinci backend örneği için ortak yayın kanalı (ör. Redis) gerekir. İkinci **medya** sunucusu backend'i etkilemez (`IKI_SUNUCU_NIHAI_MIMARI.md`).

## Zamanlayıcılar (backend)

Hepsi `src/server.js`'te başlar; üst üste binebilecek olanlar `nonOverlapping` ile korunur.

| Sıklık | İş |
|---|---|
| 2 sn | oda müzik sırası · PK bitişi · oda içi oyunlar |
| 5–15 sn | Game Center oturumları · şanslı çanta · puan tablosu · bayi teslimatları |
| 30–60 sn | sinyali 3 dakikadır gelmeyen üyeyi odadan çıkarma · WIP biten hareketli fotoğraf · mikrofon görünümü ve oda teması süresi · ödeme siparişleri · saatlik sıralama · medya indirme sayaçları |
| 3–10 dk | Fasulye maaşı (kota dolunca) · dönem kapanışı · uyarılar · ilişki daveti iadesi · koruyucu puanı · ajans transferi · haftalık etkinlikler · gizlilik · medyayı R2'ye taşıma |
| 1 saat | kur · maaş aktarımı · Google Play iade denetimi · süresi dolan yasaklar, tek seferlik istek anahtarları (24 saat) |
| günde bir | bakiye ↔ defter mutabakatı · finans denetimi · bildirim ve aile temizliği |

## Mobil uygulama yapısı

```
mobile/lib/
  main.dart            tema, dil, hata ekranı, kaydırma davranışı
  screens/             ekranlar; oda ekranı `room_screen.dart` + `room/` (sahne, koltuklar, LiveKit, sohbet, üyeler, PK, roket)
  widgets/             ortak bileşenler: tema (Pal/Gap/Rad), koltuk düzeni, hediye şeridi, SVGA/VAP oynatıcı ...
  services/            api · oturum · WebSocket · müzik · ön plan servisi · bildirim · önbellek · gürültü engelleme · uzamsal ses · yayın koruması
  game_center/         oyun merkezi, açılış ve oyun penceresi (WebView)
  hybrid/              sunucudan yönetilen ekranlar (SDUI), özellik anahtarları, WebView köprüsü
  l10n/                9 dil: metinler Türkçe yazılır, `tx('…')` ile çevrilir; dilde yoksa İngilizcesi gösterilir
```

Tasarım ölçüleri: `widgets/app_theme.dart` (renk `Pal`, boşluk `Gap`, köşe `Rad`), koltuk yerleşimi `widgets/seat_picker.dart` (`seatLayouts`, ekran genişliğine oranlı).

Yoho ölçüleri (ekran genişliği w'ye oranla; Yoho ile yan yana ekran görüntüsünden, v2.39):

| Öğe | Değer |
|---|---|
| Oda başlığı 1. satır | durum çubuğunun hemen altı, yükseklik 0,093w |
| Oda başlığı 2. satır | üst kenarı 0,113w, yükseklik 0,046w; başlık toplamı ≈ 0,161w (`RoomGeom`) |
| 30 mikrofon | daire 0,0937w · sütun merkezleri 0,075 + k×0,170 · satır aralığı 0,165w · ilk daire üst kenarı başlığın 0,100w altı · numara merkezi daire merkezinin 0,080w altı |
| Alt bar | yükseklik 0,122w, düğme 0,084w, hediye 0,094w, merkezler 0,5 + k×0,1435 |
| Çerçeve | avatar çapının ×1,6'sı (`kFrameScale`), koltuk kutusunun dışına taşar |
| Ana sayfa | kenar 0,037w · kart arası 0,020w · sekme yazısı merkezi durum çubuğunun 21 dp altı · banner 55 dp'de, 3:1 · kart kare 0,453w + ad alanı 0,104w |

Koltuk ölçeği yalnızca ekran genişliğine (çok kısa ekranlarda gövde yüksekliğine) bağlıdır; oturmak, izleyici, klavye,
başlıktaki rozetler hiçbir ölçüyü değiştirmez. Başlık, koltuk adları, alt bar ve oda kartları telefonun yazı boyutundan etkilenmez.

Yayın başlat ve görüntülü oda düzenleri (v2.40, `screens/go_live_screen.dart`, `widgets/video_grid.dart`):

| Öğe | Değer |
|---|---|
| Yayın başlat | kapat düğmesi = alt bar düğmesi (0,084w) · yazı kutuları 0,087w (32–42 dp) · kapak kare = 2 kutu + ara · tür düğmeleri 0,115w · başlat satırı 0,12w |
| Çoklu yayın ızgarası | 4: yayıncı 0,75w × 1w + sağda 3 hücre (0,25w × w/3) · 6: yayıncı 2×2 hücre (hücre w/3) · 9: 3×3 · 12: 4×3 (hücre 0,25w); kenar boşluğu yok |
| Canlı yayın | yayıncı tam ekran (koltuk 0) · konuk pencereleri sağda 0,27w × 4:3, en fazla 3 · sohbet solda, sahnenin alt %46'sı |
| Sesli mikrofon modu önizlemesi | odadaki koltuk yerleşimiyle aynı oran (`seatLayoutFor`) |
| Mesajlar | kartlar 0,2w × 0,236w (yana kayar) · satır yüksekliği 0,19w · avatar yarıçapı 0,066w |

Sunucu: görüntülü odalarda `rooms.layout` = `grid` (çoklu) | `live` (canlı; koltuk sayısı 4 sabit).

## Backend dosya yapısı

```
backend/
  src/server.js            açılış, zamanlayıcılar, kapanış
  src/app.js               ara katmanlar, yönlendirici bağlama, hata yanıtları
  src/modules/<ad>/        28 modül: *.routes.js (uçlar), *.service.js (veritabanı), *.rules.js (saf iş kuralları)
  src/middleware/          kimlik, yetki, güvenlik duvarı, tek seferlik istek, ölçüm
  src/infrastructure/      veritabanı, WebSocket, LiveKit, depolama, şifreleme, sunucular arası iç API
  src/shared/              hata, çeviri, ortak kurallar
  src/migrations/*.sql     sıralı şema değişiklikleri; geri alma betikleri `tools/sql/geri_al_*.sql`
  scripts/check.mjs        söz dizimi, tanımsız ad, SQL, sözleşme ve sayfa denetimleri
  scripts/gen_docs.mjs     docs/generated/* üretir
  tools/yuk_testi.mjs      yük testi (yalnız yerel, geçici veritabanında)
  test/                    birim ve PostgreSQL testleri (node --test)
  e2e/                     uçtan uca API testleri (gerçek PostgreSQL ister)
```

Modüller arası bağımlılıklar: [MODUL_BAGIMLILIK_HARITASI.md](MODUL_BAGIMLILIK_HARITASI.md).

## Dağıtım

* GitHub Actions: `backend.yml` (denetim, birim, PostgreSQL ve uçtan uca testler), `mobile.yml` (analiz + test), `panel.yml`, `voice_engine.yml` (yerel ses kodu), `apk_build.yml` (imzalı APK / Play paketi).
* Sunucu: main dalına birleştirilen sürüm 5 dakika içinde kendiliğinden kurulur (`deploy/oracle/update.sh`): önce yedek, sonra migration ve sağlık kontrolü, sorun olursa çalışan son sürüme dönüş. Kurulum: `deploy/oracle/KURULUM.md`.
* Uzaktan ayarlar (`app_config` tablosu, Panel > Uygulama ayarları): en düşük/güncel sürüm, indirme bağlantısı, moderasyon kuralları, şanslı hediye oranları — yeni APK yayınlamadan değişir.
* Ortam değişkenlerinin listesi: `backend/.env.example`; üretimde sunucu panelinden girilir, depoda tutulmaz.
