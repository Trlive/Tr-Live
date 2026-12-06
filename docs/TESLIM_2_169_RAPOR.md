# TR Live 2.169.0 teslim raporu

Dal: `ccr-80e047e0-denetim`. Bu belge ZIP içindedir; sır (şifre, token, anahtar, canlı veritabanı bilgisi) içermez.

## Pakette ne var
- `kaynak/`: tüm depo (git arşivi, o commit). Roket: `backend/src/modules/rooms/rocket.*`, migration 141 (+ geri alma `tools/sql/geri_al_141_room_rocket.sql`),
  `mobile/lib/widgets/room_rocket.dart`, panel `web/panel/src/modules/admin/events/rocket.tsx`, belge `docs/ODA_ROKETI.md`,
  uygulama içi 5 seviye roket görseli `mobile/assets/images/rocket_lv1..5.webp`.
- `tasarim/`: tasarım dosyaları — `roket/` (5 seviye roket özgün PNG, kesimler, uygulamaya giren webp'ler, rozet/banner),
  `game_center_kapaklar/` (Ludo/TEK kapakları), `ekran_goruntuleri/` (yerel Flutter çizimi: roket, Game Center ana ekran, ayrıntı, oda paneli),
  `panel_ekranlari/`.

## Bu oturumda yapılanlar
Game Center yeniden tasarımı (2.167.0); masasız Coin'li sağlayıcı oyun altyapısı (2.168.0, Coin yalnız TR Live finans yolundan);
Etkinlikler oyunları (Kedi Çarkı vb.) için Game Center giriş kapısı (2.169.0, Coin/sonuç etkinlik sisteminde kalır); oda içi Roket Patlaması.

## Doğrulama
Backend testleri 697 geçti; Flutter testleri geçti; e2e 72/72. Önceki commitlerin CI sonucu bu raporda doğrulanmış değildir.

## Yapılmayan / bilinen sınırlar
- Fiziksel cihazda hiçbir özellik denenmedi (ekran görüntüleri yerel Flutter çizimidir, cihaz görüntüsü değildir).
- APK üretilmedi (Android SDK ve resmi imza anahtarı bu ortamda yok). Üretmek için GitHub → Actions → Build Android APK.
- Canlı sunucu / veritabanına erişim yok; dağıtım ve migration uygulaması yapılmadı. Migration 141 onayınızla uygulanır.
- Wild King: başlığı 2.163.4 eski-terim engeline takılır, kaynak kodu depoda yok; karar bekliyor.
- "Ortak tur / herkes aynı sonucu görsün" sunucusu uygulanmadı; karar bekliyor.
- Etkinlik bileti sözleşme gereği 2 saatlik (tek kullanımlık değil).
