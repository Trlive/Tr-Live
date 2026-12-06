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

## Test panelinde yayın ve karşılaştırma (K2)

Hazırlık (staging) sunucusu yok (`ARCHITECTURE_AUDIT.md` I-04). Bu yüzden "test paneli", **yerel test veritabanına
bağlanan yerel sunucu ve yerel API'ye derlenmiş gerçek panel** demektir. Canlı panele ve canlı veritabanına
**hiçbir şey yayınlanmadı.**

### Kanıtlar

| Ne | Araç | Sonuç |
|---|---|---|
| Panel tarayıcıda açıldı; beş yuva "Yayınla" düğmesiyle %100 / en düşük 2.163.7 yayınlandı, sonra "Acil kapat" ile geri çekildi | `tools/panel_sdui_slot_rehearsal.mjs` (Playwright) | **36/36 GEÇTİ** |
| Her yuva: yayın öncesi boş → yayın sonrası içerik → eski sürüm (2.150.0) boş → %0 sonrası boş | aynı araç ve e2e "SDUI yuva ekranları (137)" | GEÇTİ |
| Yuva yayını diğer 7 SDUI ekranının kullanıcı yanıtını değiştirmedi | aynı araç | GEÇTİ |
| Panel canlı TR Live sunucusuna hiç istek atmadı (yalnız 127.0.0.1 serbest; Google Fonts engellendi) | aynı araç | GEÇTİ |
| Panelde JavaScript hatası yok | aynı araç | GEÇTİ |
| **Mevcut ekranla karşılaştırma:** her yuva, yerleşik ekranın üst ve alt öğeleri arasında doğru sırada çiziliyor; taslaktaki tüm metinler görünüyor; 360×640 ekranda, 1.0 ve 1.3 yazı ölçeğinde taşma ya da hata yok; yuva yayınsızken yerleşik ekran birebir aynı | `mobile/test/sdui_slot_drafts_test.dart` (fikstür: `mobile/test/fixtures/sdui_slot_drafts.json`, sunucu doğrulayıcısının çıktısı) | **GEÇTİ**: Mobile CI çalışması 47569733585, 121/121 Flutter testi; 15 yuva testi dahil |
| Fikstür, migration 137'deki taslağın sunucudaki çözümlenmiş hâliyle aynı | `test/sdui_v2_drafts.test.js` | GEÇTİ |

### Bu çalışmada bulunan ve düzeltilen panel hataları

1. **Yanlış "yayınlanmamış değişiklik" uyarısı.** Migration'la gelen ham taslak, yayından hemen sonra bile panelde
   değişmiş görünüyordu. Bu durum dört yuvada oluşuyordu: events, settings, profile_sections, agency.
   - Neden: yayın, doğrulayıcının normalleştirdiği hâli saklıyor; karşılaştırma ise ham taslağın özetiyle yapılıyordu.
   - Düzeltme: `draftRevision()` taslağı da doğrulayıcıdan geçirip karşılaştırıyor. Veri değişmedi.
   - Testler: birim testi ve e2e (`dirty === false`).
2. **`agency` etiketi** panelde "henüz bağlı değil" yazıyordu. Ekran artık `income_screens.dart` içinde bağlı;
   etiket "Ajans merkezi — üst alan" oldu.

### Canlıda yayın prosedürü (YAPILMADI, ayrı onayınızı bekliyor)

1. Migration 137 canlıya uygulanmış olmalı (`docs/MIGRATION_134_137_PLANI.md`).
2. Panel → Sistem Ayarları → Ekran Düzenleri → ilgili yuva:
   - "Önizle (2.163.7 gözüyle)";
   - Yüzde **1**, en düşük sürüm **2.163.7**, "Yayınla".
3. Bir gün hata/şikâyet yoksa yüzdeyi 10 → 50 → 100'e çıkarın.
4. Sorun çıkarsa **"Acil kapat"** (%0) seçin. Sunucu değişikliği en geç 30 sn içinde yansıtır (önbellek süresi).
   Telefon, kullanıcı o ekranı **bir sonraki açışında** (internet varsa) yerleşik ekrana döner ve kayıtlı kopyayı
   siler. Açık duran ekran anında değişmez; internetsiz kullanıcı bağlanana kadar kayıtlı kopyayı görür.
   Yeni APK gerekmez.
