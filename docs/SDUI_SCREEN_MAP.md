# 11 ekranın gerçek karşılıkları

Plandaki ekran adları koddaki dosyalarla birebir örtüşmüyor. Varsayımla düzen yazmak,
hiç açılmayacak ekranlar üretmek demekti; bu yüzden önce eşleştirildi.

| Plandaki ad | Koddaki gerçek yer | Durum | Karar |
|---|---|---|---|
| Yardım / SSS | `support_screens.dart` → `CustomerServiceScreen` | ✅ bağlandı (v2.148.0) | SDUI |
| Etkinlik listesi | **Ayrı ekran değil** — etkinlikler zaten sunucudan geliyor (`/api/activities`), kart olarak çiziliyor ve WebView'de açılıyor | zaten dinamik | `repeater` ile kart listesi |
| Etkinlik detayı | WebView (etkinliğin kendi sayfası) | zaten dinamik | SDUI'ye gerek yok |
| **`event_screen.dart`** | Mevsimsel etkinlik SANATI (tema görseli, hafta tarihleri, kral/kraliçe) | 869 satır, görsel ağırlıklı | **SDUI'ye UYGUN DEĞİL** — tasarımın kendisi ekran |
| Bildirimler | `notification_screens.dart` → `NotificationsPage` | ✅ **bağlandı (v2.148.4)** — `repeater` ile ilk gerçek veri bağlama | SDUI |
| Duyuru / gelen kutusu | `inbox_screens.dart` → `OfficialChannelScreen` | 990 satır, 10 durumlu sınıf, kaydırma konumu + rozet sıfırlama | **kısmi**: duyuru listesi SDUI, sohbet akışı yerel |
| Arkadaşlar | `social_screens.dart` → `FriendsScreen` | ✅ **liste bağlandı (v2.148.5)** — istekler sekmesi yerel | kısmi |
| İlişkiler | `relations_screens.dart` → `RelationListScreen` | 917 satır, 16 durumlu sınıf | **kısmi**: liste SDUI, yakınlık/istek akışları yerel |
| Aile merkezi | `family_screen.dart` | 1490 satır, 24 durumlu sınıf | **kısmi**: tanıtım/kurallar SDUI, üyelik işlemleri yerel |
| Ajans merkezi | `income_screens.dart` | 424 satır | **uygun**: bilgi ve rapor görünümü |
| Bayi merkezi | `dealer_center_screen.dart` | 1006 satır | **kısmi**: katalog SDUI, satın alma yerel |
| Ayarlar | `settings_screens.dart` | 656 satır | **kısmi**: bilgi/yönlendirme satırları SDUI, anahtarlar yerel |
| Başvuru formu | ajans/bayi içinde, ayrı ekran değil | — | `form` bileşeniyle SDUI |
| Profil bölümleri | `profile_screen.dart` | 398 satır | **uygun**: bilgi kartları |

## Çıkarılan ders

Plan "12 ekranı SDUI'ye taşı" diyordu. Gerçekte:

- **İkisi zaten dinamik** (etkinlik listesi ve detayı sunucudan geliyor) — yapılacak iş yok.
- **Biri hiç uygun değil** (`event_screen`): orada tasarımın kendisi üründür; sunucudan
  gelen bir ağaçla çizilemez, çizilse de kötüleşir.
- **Altısı kısmi**: ekranın bilgi/liste kısmı SDUI'ye gider, işlem akışı (üyelik, ödeme,
  istek kabul) yerel kalır. Mimari ilke zaten bunu söylüyor.

Yani hedef "11 ekranı taşımak" değil, **her ekranın SDUI'ye giden kısmını taşımak**.
Ekranı tümden taşımaya çalışmak, bugün çalışan akışları bozmak olurdu.

## Sıra

1. ~~Bildirimler~~ ✅ · ~~Arkadaş listesi~~ ✅ · sonra duyurular · bayi kataloğu

   **Not:** Arkadaşlar ekranı iki sekmeli (`TabBarView`), bayi kataloğu satın alma akışıyla
   iç içe. İkisi de "listeyi ayır, işlemi yerel bırak" cerrahisi istiyor; aceleye gelmez.
2. Bilgi ekranları: ajans merkezi · profil bölümleri
3. Form: ajans/bayi başvurusu
4. Kısmi: aile tanıtımı · ayarlar bilgi satırları

## Durum (denetim dalı, N5)

| Ekran (screen_id) | Uygulamada | Sunucuda | Not |
|---|---|---|---|
| help | tam ekran, yerleşik yedekle | referans taslak (106) | |
| inbox | tam ekran, yerleşik yedekle | referans taslak (107) | |
| relations | arkadaş listesi, yerleşik yedekle | referans taslak (108) | istekler sekmesi yerel |
| events | yuva (`event_screen.dart`) | **taslak (137)** | etkinlik sanatı yerel |
| family | yuva (`family_screen.dart`) | **taslak (137)** | üyelik işlemleri yerel |
| settings | yuva (`settings_screens.dart`) | **taslak (137)** | anahtarlar yerel |
| profile_sections | yuva (`profile_screen.dart`) | **taslak (137)** | |
| agency | **yuva (`income_screens.dart`, yeni)** | **taslak (137)** | ajans merkezi zaten WebView |
| dealer | — | boş | Bayi Merkezi WebView'e taşındı (sunucudan dinamik); SDUI gerekmez |
| apply_form | — | boş | başvurular ajans/bayi WebView'lerinde; SDUI gerekmez |
| campaign, event_detail | — | boş | etkinlik sayfası WebView (zaten dinamik) |

Taslaklar **yayınlanmadı**: kullanıcı tarafında hiçbir şey değişmedi. Yayın panelden kademeli (%1 → %100) yapılır, geri alma
panelde tek tık (önceki sürüm). Yuva yayın yokken görünmez; sunucu yanıt vermezse yerleşik ekran çizilir (üç kademeli
yedek). Göç taslakları `test/sdui_v2_drafts.test.js` ile sunucu doğrulayıcısından geçirilir.
