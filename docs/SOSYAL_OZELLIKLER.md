# Sosyal özellikler — durum (v2.183.0)

Durum etiketleri: **Tamamlandı ve test edildi** (otomatik test var) · **Kodlandı ancak gerçek cihaz testi bekliyor** ·
**Kısmen tamamlandı** · **Tamamlanamadı**. Hiçbir madde telefonda denenmedi.

| # | Özellik | Durum | Kanıt (kod) |
|---|---------|-------|-------------|
| 1 | Normal / renkli / özel ID | Tamamlandı ve test edildi (önceden vardı) | `admin.shared.js` COLORED_IDS, `id_badge.dart`, özel ID atama `admin_users.routes.js` |
| 2 | Gizli kullanıcı (gizlilik ayarları) | Tamamlandı ve test edildi (önceden vardı) | `users/privacy.service.js`, migration 048 |
| 3 | Hayalet kullanıcı | Tamamlandı ve test edildi | `rooms/ghost.service.js`; v2.183: sahip/yardımcı/moderatör listede işaretli görür; gerçek üyedir (yasak, kapasite), herkese açık sayıda görünmez — `test/ghost_mode_pg.test.js` |
| 4 | WIP / VIP / SVIP | Tamamlandı ve test edildi (önceden vardı, değiştirilmedi) | `system/wip.service.js`, `wip_style.dart`, `wip_items.dart` |
| 5 | Giriş efekti | Kodlandı ancak gerçek cihaz testi bekliyor (önceden vardı) | `store_screens.dart`, `room_members.dart` |
| 6 | Giriş aracı | Kodlandı ancak gerçek cihaz testi bekliyor (önceden vardı) | `wip_items.dart` |
| 7 | Mikrofon ses dalgası | Kodlandı ancak gerçek cihaz testi bekliyor | v2.183: mavi + pembe kodla çizilen dalga, gerçek ses seviyesiyle büyür (`style_cosmetics.dart` StyleMicWave, `room_livekit.dart` `_audioLevel`) |
| 8 | Mini profil kartı | Kodlandı ancak gerçek cihaz testi bekliyor | v2.183: 2 kart (Aurora, Kraliyet) — `StyleCardBackdrop` |
| 9 | Özel profil kartı | Kodlandı ancak gerçek cihaz testi bekliyor | Aynı 2 kart saatlik şampiyona 1 gün verilir |
| 10 | Oda kartı (dışarıdan) | Kodlandı ancak gerçek cihaz testi bekliyor | v2.196: Neon, Altın + ödül kartları (Haftalık Kral / Kraliçe / Yıldız, Saatlik Yıldız). Kartta yalnız sahibinin seçtiği kart görünür — `RoomOrnament`, `room_card.dart` |
| 11 | Saatlik sıralama + ödül | Tamamlandı ve test edildi | `analytics/hourly_rank.service.js`, migration 159–160, `test/hourly_rank_pg.test.js` (6 test) |
| 12 | 5 saniyelik marka gösterimi | Kodlandı ancak gerçek cihaz testi bekliyor | `brand_intro.dart` (geçilebilir, panelden sıklık) |

## Saatlik şampiyon ödülleri (v2.183, owner kararı)

Her saat kapanınca, ödül açıksa (migration 160 açar):

- **1. yayıncı:** cinsiyet kadınsa pembe, değilse mavi **çerçeve + sohbet balonu + rozet**, ayrıca **özel profil kartı**
  (kadın: Aurora, diğer: Kraliyet), **yayın çerçevesi** (pembe / mavi) ve **Saatlik Yıldız oda kartı**. Süre 1 saat (sonraki saatin sonucuna kadar); destekçi setinin süresi 24 saat.
- **İlk 3 destekçi:** cinsiyet rengine göre çerçeve + yayın çerçevesi + sohbet balonu + rozet, 24 saat.
- **Coin:** saatlik puanı **1.000.000** ve üstüyse 1. yayıncıya ve 1. destekçiye **10.000 Coin** (bir kez; cüzdan
  geçmişinde "saatlik ödül" olarak görünür). Destekçi için de aynı eşik uygulanır.
- **Oda listesinde üstte:** 1. yayıncının odası saat kapandıktan sonra **15 dakika** listenin başında, kartında
  "Saatlik 1" şeridiyle.
- Eşyalar yuva boşsa otomatik takılır; doluysa kullanıcı Görünüm'den takar. Aynı saat iki kez ödüllendirilmez
  (iki sunucuda da `ON CONFLICT` kilidi).
- Coin miktarı ve eşiği yalnız owner değiştirebilir (sunucu + veritabanı tetikleyicisi `hourly_coin_guard`).
- Görseller APK'ya gömülmez, indirilmez: kodla çizilir (`image_url = 'style:<ad>'`).
- Geri alma: `tools/sql/geri_al_160_hourly_champion_styles.sql` (verilmiş Coin geri alınmaz).
