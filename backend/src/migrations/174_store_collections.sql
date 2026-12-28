-- 2.198.0: haftalık birincilere yayın çerçevesi, saatlik rozetin kalkması ve mağazada iki koleksiyon.
--
-- 1) Haftalık Kral, Kraliçe ve Yıldızlar: ödül YALNIZ 1.ye ve yalnız "Yayın Çerçevesi" (7 gün). 2. ve 3.nün üyelik ödülleri,
--    1.nin üyelik ve oda kartı ödülü kalkar. Haftanın çifti DEĞİŞMEZ. Panelden konmuş Coin ödülü varsa ona dokunulmaz
--    (Coin ödülünü yalnız işletme sahibi değiştirir, migration 135). Eski liste weekly_event_rewards_174 tablosunda saklanır.
-- 2) Saatlik Şampiyon Rozeti kalkar: katalogda pasif, çantadakiler görünmez (kayıt silinmez).
-- 3) Mağazanın 8 dalına ikişer yeni eşya: "Safir Taç" ve "Kızıl Hilal" koleksiyonları. Çizimleri uygulamadadır
--    (style:*_sapphire / style:*_crescent). SATIŞTA: 30 günlük, 20.000–100.000 Coin (işletme sahibinin kararı); fiyat ve satış
--    yönetim panelinden değiştirilir. 2.198.0'dan eski uygulamalara gösterilmez (store.routes.js).
--
-- Bakiye ve mali kayıtlara dokunmaz. Geri alma: tools/sql/geri_al_174_store_collections.sql

-- ---------------------------------------------------------------- 1) Haftalık ödüller
INSERT INTO store_items(category, name, image_url, price_coins, duration_days, is_active, for_sale, sort_order)
SELECT 'live_frame', v.name, v.url, 0, 7, TRUE, FALSE, 900
  FROM (VALUES
    ('Haftalık Kral Yayın Çerçevesi',    'style:live_king'),
    ('Haftalık Kraliçe Yayın Çerçevesi', 'style:live_queen'),
    ('Haftalık Yıldız Yayın Çerçevesi',  'style:live_star')
  ) AS v(name, url)
 WHERE NOT EXISTS (SELECT 1 FROM store_items s WHERE s.image_url = v.url);

CREATE TABLE IF NOT EXISTS weekly_event_rewards_174 (
  kind     TEXT PRIMARY KEY,
  rewards  JSONB,
  saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON TABLE weekly_event_rewards_174 IS '2.198.0 öncesi haftalık ödül listesi (yalnız geri alma için).';
INSERT INTO weekly_event_rewards_174(kind, rewards)
SELECT kind, rewards FROM weekly_event_config WHERE kind <> 'couple' ON CONFLICT (kind) DO NOTHING;

UPDATE weekly_event_config c
   SET rewards = (
         SELECT jsonb_object_agg(k.rank,
                  COALESCE((SELECT jsonb_agg(x ORDER BY o) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c.rewards->k.rank) = 'array' THEN c.rewards->k.rank ELSE '[]'::jsonb END) WITH ORDINALITY t(x, o)
                             WHERE x->>'type' = 'coins'), '[]'::jsonb)
                  || CASE WHEN k.rank = '1' THEN jsonb_build_array(jsonb_build_object(
                       'type', 'item', 'category', 'live_frame', 'itemKey', s.id::text, 'name', s.name, 'assetUrl', s.image_url, 'wipLevel', NULL, 'days', 7)) ELSE '[]'::jsonb END)
           FROM (VALUES ('1'), ('2'), ('3')) AS k(rank)),
       updated_at = NOW()
  FROM store_items s
 WHERE c.kind <> 'couple'
   AND s.image_url = CASE c.kind WHEN 'king' THEN 'style:live_king' WHEN 'queen' THEN 'style:live_queen' ELSE 'style:live_star' END;

-- ---------------------------------------------------------------- 2) Saatlik rozet
UPDATE store_items SET is_active = FALSE WHERE category = 'badge' AND image_url IN ('style:badge_champ_blue', 'style:badge_champ_pink');
UPDATE inventory_items SET is_active = FALSE
 WHERE item_type = 'badge' AND is_active = TRUE AND metadata->>'assetUrl' IN ('style:badge_champ_blue', 'style:badge_champ_pink');

-- ---------------------------------------------------------------- 3) Koleksiyonlar
INSERT INTO frames(name, image_url, is_active)
SELECT v.name, v.url, TRUE FROM (VALUES ('Safir Taç Çerçeve', 'style:frame_sapphire'), ('Kızıl Hilal Çerçeve', 'style:frame_crescent')) AS v(name, url)
 WHERE NOT EXISTS (SELECT 1 FROM frames f WHERE f.image_url = v.url);
INSERT INTO entrance_effects(name, animation_url, duration_ms, is_active)
SELECT v.name, v.url, 5000, TRUE FROM (VALUES ('Safir Taç Girişi', 'style:entry_sapphire'), ('Kızıl Hilal Girişi', 'style:entry_crescent')) AS v(name, url)
 WHERE NOT EXISTS (SELECT 1 FROM entrance_effects e WHERE e.animation_url = v.url);

INSERT INTO store_items(category, name, image_url, ref_id, price_coins, duration_days, is_active, for_sale, sort_order)
SELECT v.category, v.name, v.url,
       CASE v.category WHEN 'frame' THEN (SELECT f.id FROM frames f WHERE f.image_url = v.url LIMIT 1)
                       WHEN 'entrance_effect' THEN (SELECT e.id FROM entrance_effects e WHERE e.animation_url = v.url LIMIT 1) END,
       v.price, 30, TRUE, TRUE, 900
  FROM (VALUES
    ('frame',           'Safir Taç Çerçeve',            'style:frame_sapphire', 40000),
    ('frame',           'Kızıl Hilal Çerçeve',          'style:frame_crescent', 40000),
    ('chat_bubble',     'Safir Taç Balonu',             'style:bubble_sapphire', 20000),
    ('chat_bubble',     'Kızıl Hilal Balonu',           'style:bubble_crescent', 20000),
    ('entrance_effect', 'Safir Taç Girişi',             'style:entry_sapphire', 85000),
    ('entrance_effect', 'Kızıl Hilal Girişi',           'style:entry_crescent', 85000),
    ('mini_card',       'Safir Taç Profil Kartı',       'style:card_sapphire', 50000),
    ('mini_card',       'Kızıl Hilal Profil Kartı',     'style:card_crescent', 50000),
    ('mic_wave',        'Safir Taç Dalgası',            'style:wave_sapphire', 30000),
    ('mic_wave',        'Kızıl Hilal Dalgası',          'style:wave_crescent', 30000),
    ('vehicle',         'Safir Fayton',                 'style:ride_sapphire', 100000),
    ('vehicle',         'Hilal Gemisi',                 'style:ride_crescent', 100000),
    ('room_card',       'Safir Taç Oda Kartı',          'style:room_sapphire', 60000),
    ('room_card',       'Kızıl Hilal Oda Kartı',        'style:room_crescent', 60000),
    ('live_frame',      'Safir Taç Yayın Çerçevesi',    'style:live_sapphire', 70000),
    ('live_frame',      'Kızıl Hilal Yayın Çerçevesi',  'style:live_crescent', 70000)
  ) AS v(category, name, url, price)
 WHERE NOT EXISTS (SELECT 1 FROM store_items s WHERE s.image_url = v.url);
