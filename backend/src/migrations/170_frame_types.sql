-- Çerçeveler dört ayrı işe ayrıldı (2.196.0). Her biri çantada AYRI eşyadır; kullanıcı her birini ayrı seçer:
--   frame       Profil çerçevesi   profil fotoğrafının çevresi (değişmedi)
--   live_frame  Yayın çerçevesi    görüntülü odadaki / konuk penceresindeki kare (YENİ tür)
--   room_card   Oda kartı          ana sayfadaki oda kartının çerçevesi
--   ödül        Haftalık Kral / Kraliçe / Yıldız ve Saatlik Yıldız: kazanana SÜRELİ oda kartı olarak verilir
--
-- Neden: Kral / Kraliçe / Yıldız çerçevesi eşya değildi; odanın üstüne kendiliğinden biniyor, sahibinin seçtiği oda kartını
-- eziyordu. Görüntülü karelerin çerçevesi de profil çerçevesinden uyduruluyordu, ayrıca seçilemiyordu.
--
-- 1) store_items: 'live_frame' türü.
-- 2) Yeni eşyalar (kodla / uygulamadaki çizimle gösterilir). SATIŞTA DEĞİL, fiyatı 0: satışa açma ve fiyat yönetim panelinden.
-- 3) Haftalık Kral, Kraliçe ve Yıldızların 1.sine 7 günlük oda kartı ödülü eklenir. Coin ve diğer ödüller değişmez.
-- 4) Geçen haftanın birincilerine kartları, hafta sonuna kadar verilir. Takılı bir oda kartı olanın seçimine dokunulmaz.
--
-- Bakiye ve mali kayıtlara dokunmaz. Geri alma: tools/sql/geri_al_170_frame_types.sql

ALTER TABLE store_items DROP CONSTRAINT IF EXISTS store_items_category_check;
ALTER TABLE store_items ADD CONSTRAINT store_items_category_check
  CHECK (category IN ('frame','chat_bubble','entrance_effect','mini_card','mic_wave','vehicle','badge','room_card','live_frame'));

INSERT INTO store_items(category, name, image_url, price_coins, duration_days, is_active, for_sale, sort_order)
SELECT v.category, v.name, v.url, 0, v.days, TRUE, FALSE, 900
  FROM (VALUES
    ('live_frame', 'Altın Yayın Çerçevesi',  'style:live_gold',   7),
    ('live_frame', 'Mavi Yayın Çerçevesi',   'style:live_blue',   7),
    ('live_frame', 'Pembe Yayın Çerçevesi',  'style:live_pink',   7),
    ('live_frame', 'Mor Yayın Çerçevesi',    'style:live_violet', 7),
    ('room_card',  'Haftalık Kral Oda Kartı',    'style:room_king',   7),
    ('room_card',  'Haftalık Kraliçe Oda Kartı', 'style:room_queen',  7),
    ('room_card',  'Haftalık Yıldız Oda Kartı',  'style:room_star',   7),
    ('room_card',  'Saatlik Yıldız Oda Kartı',   'style:room_hourly', 1)
  ) AS v(category, name, url, days)
 WHERE NOT EXISTS (SELECT 1 FROM store_items s WHERE s.image_url = v.url);

-- Haftalık 1.lik ödülü: oda kartı. Panelden zaten bir oda kartı seçilmişse ya da 5 ödül doluysa dokunulmaz.
UPDATE weekly_event_config c
   SET rewards = jsonb_set(COALESCE(c.rewards, '{}'::jsonb), '{1}', COALESCE(c.rewards->'1', '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
         'type', 'item', 'category', 'room_card', 'itemKey', s.id::text, 'name', s.name, 'assetUrl', s.image_url, 'wipLevel', NULL, 'days', 7)), TRUE),
       updated_at = NOW()
  FROM store_items s
 WHERE c.kind <> 'couple'
   AND s.image_url = CASE c.kind WHEN 'king' THEN 'style:room_king' WHEN 'queen' THEN 'style:room_queen' ELSE 'style:room_star' END
   AND jsonb_array_length(COALESCE(c.rewards->'1', '[]'::jsonb)) < 5
   AND NOT COALESCE(c.rewards->'1', '[]'::jsonb) @> '[{"category":"room_card"}]'::jsonb;

-- Geçen haftanın birincileri (kart, bu haftanın sonunda biter).
WITH won AS (
  SELECT DISTINCT w.user_id, s.id::text AS item_key, s.name, s.image_url, w.week_start + INTERVAL '14 days' AS until,
         CASE w.kind WHEN 'king' THEN 1 WHEN 'queen' THEN 2 ELSE 3 END AS pri
    FROM weekly_event_results w
    JOIN users u ON u.id = w.user_id AND u.account_status = 'active'
    JOIN store_items s ON s.image_url = CASE w.kind WHEN 'king' THEN 'style:room_king' WHEN 'queen' THEN 'style:room_queen' ELSE 'style:room_star' END
   WHERE w.rank = 1 AND w.kind <> 'couple'
     AND w.week_start = (date_trunc('week', NOW() AT TIME ZONE 'Europe/Istanbul') - INTERVAL '7 days') AT TIME ZONE 'Europe/Istanbul'
), ranked AS (
  SELECT won.*, ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY pri) AS n,
         EXISTS (SELECT 1 FROM inventory_items i WHERE i.user_id = won.user_id AND i.item_type = 'room_card' AND i.is_active = TRUE
                   AND (i.expires_at IS NULL OR i.expires_at > NOW()) AND i.metadata->>'equipped' = 'true') AS has_card
    FROM won
)
INSERT INTO inventory_items(user_id, item_type, item_key, item_name, expires_at, metadata)
SELECT user_id, 'room_card', item_key, name, until,
       jsonb_build_object('assetUrl', image_url, 'eventReward', 'Etkinlik ödülü: geçen haftanın birincisi', 'equipped', n = 1 AND NOT has_card)
  FROM ranked;
