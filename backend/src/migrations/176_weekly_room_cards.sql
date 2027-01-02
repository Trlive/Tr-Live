-- 2.200.0: haftalık birincilerin oda kartı ve saatlik 2. / 3. etiketi.
--
-- 1) Haftalık Kral, Kraliçe ve Yıldız oda kartı 3 günlüktür; kazanana hafta kapanınca sistem verir (weekly_events.service.js).
--    Panelde girilen ödüllere dokunulmaz.
-- 2) Kral ve Kraliçe kartı satışa çıkarılamaz (veritabanında da korunur).
-- Saatlik 2. ve 3.nün oda etiketi var olan saatlik sonuçtan okunur: tablo gerekmez.
--
-- Bakiye ve mali kayıtlara dokunmaz. Geri alma: tools/sql/geri_al_176_weekly_room_cards.sql
INSERT INTO store_items(category, name, image_url, price_coins, duration_days, is_active, for_sale, sort_order)
SELECT 'room_card', v.name, v.url, 0, 3, TRUE, FALSE, 900
  FROM (VALUES
    ('Haftalık Kral Oda Kartı',    'style:room_king'),
    ('Haftalık Kraliçe Oda Kartı', 'style:room_queen'),
    ('Haftalık Yıldız Oda Kartı',  'style:room_star')
  ) AS v(name, url)
 WHERE NOT EXISTS (SELECT 1 FROM store_items s WHERE s.image_url = v.url);

UPDATE store_items SET duration_days = 3 WHERE image_url IN ('style:room_king', 'style:room_queen', 'style:room_star') AND duration_days <> 3;
UPDATE store_items SET for_sale = FALSE WHERE image_url IN ('style:room_king', 'style:room_queen') AND for_sale;

ALTER TABLE store_items DROP CONSTRAINT IF EXISTS store_items_winner_only;
ALTER TABLE store_items ADD CONSTRAINT store_items_winner_only CHECK (NOT (for_sale AND image_url IN ('style:room_king', 'style:room_queen')));
