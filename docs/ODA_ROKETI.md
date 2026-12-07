# Oda Roketi (Roket Patlaması) — v2.165.0

Odaya gönderilen hediyeler odanın roketine yakıt olur. Hedefe ulaşan roket patlar; ödüller katkı verenlere OTOMATİK verilir
ve patlama, oda sahibi + patlatanın adıyla uygulamadaki tüm açık odalara duyurulur.

## Davranış
| Konu | Kural |
|---|---|
| Yakıt | Hediyenin kredi değeri (şanslı hediyede alıcı payı). **Kendine gönderilen de sayılır** (panelden kapatılabilir: `room_rocket_self_fuel`, varsayılan açık). Her hediye işlemi bir kez sayılır (`rocket_fuel_log`). |
| Seviyeler | LV1–LV5, hedefler 1.000.000 / 1.500.000 / 4.000.000 / 9.000.000 / 10.000.000 (panelden değişir). Taşan yakıt sonraki seviyeye geçer. |
| Tur | 12 saat; 01:00 ve 13:00 (GMT+0) sıfırlanır. Patlamamış roketin yakıtı tur bitince silinir. |
| BUFF | Odada combo ×5 ve üzeri olunca 5 dk boyunca yakıt 2 kat. Sürerken yeniden tetiklenmez. Uygulamada "HOT hediye" kavramı olmadığından çarpan tüm hediyelere uygulanır (referans uygulamadan sapma). |
| Ödül | MVP (en çok yakıt veren): MVP ödülleri. 2. ve 3.: havuzdan **kesin** bir ödül. Diğerleri: asgari katkıyı (hedefin %0,1'i) geçerse %50 ihtimalle havuzdan bir ödül (en çok 17 kişi). |
| Ödül türü | Mağaza eşyası (envanter, süreli, gün ayarlanır), **WIP 5–10** (gün) ve **küçük Coin** (v2.170). MVP listesi ile havuz ayrıdır. Coin ödülünü yalnız işletme sahibi ayarlar; Coin kazanana otomatik yazılır (`event_reward`). Elmas/Fasulye verilmez; roket bakiye düşmez. |
| Duyuru | `rocket_boom_global`: "<oda sahibi> adlı kullanıcının odasında <patlatan> tarafından Roket Patlatıldı! Eğlenceyi kaçırma" — gizli odalar duyurulmaz. |
| Rozet | **Bu sürümde yok** (ayrı karar). |

## Yetki ve işletme
- Ayarlar (hedef + ödül eşyaları): Panel → Etkinlikler → **Oda roketi**. Yalnız **yönetici** (`admin`) değiştirir; yardımcı admin 403 alır; her kayıt `financial_audit_logs`'a (`rocket_config`) yazılır.
- Acil kapatma: aynı sayfadaki "Açık" kutusu ya da Özellik Bayrakları → `room_rocket`. Kapalıyken yakıt eklenmez, uygulamada roket görünmez. Bayrağı yalnız sunucu okur (uygulama güncellemesi gerekmez).
- Kendine hediye: aynı sayfadaki "Kendine gönderilen hediye de yakıt sayılsın" kutusu (`PUT /api/admin/rocket/self-fuel`, yalnız süper yönetici, denetim kaydı). Kurallar metni bu ayara göre değişir.
- Patlama geçmişi ve verilen ödüller panelde "Son patlamalar" altında.

## Teknik
- Migration `141_room_rocket.sql` (geri alma: `tools/sql/geri_al_141_room_rocket.sql`, verilmiş envanter eşyalarına dokunmaz).
- Sunucu: `modules/rooms/rocket.{rules,service,routes}.js`; hook `gifts.routes.js` (hediye işlemi bittikten sonra, hata hediyeyi bozmaz).
- Uçlar: `GET /api/rooms/:roomId/rocket`, `GET|PUT /api/admin/rocket/config`, `PUT /api/admin/rocket/enabled`, `GET /api/admin/rocket/explosions`.
- Soket: `room_rocket` (durum), `room_rocket_boom` (odaya), `rocket_boom_global` (herkese).
- Uygulama: `widgets/room_rocket.dart` (sağ altta küçük simge + ilerleme; sheet: LV sekmeleri, ilerleme, ilk 3, ödüller, kurallar).

## Test durumu
Birim (kurallar), gerçek PostgreSQL (yakıt, tek sayım, patlama, ödül, tur sıfırlama, BUFF, Coin değişmez, acil kapatma), e2e (hediye → yakıt, kendine hediye sayılır, ayar kapalıyken sayılmaz, yetkiler). Flutter arayüzü yalnız CI'da analiz/test edilir; **fiziksel cihazda denenmedi**.
