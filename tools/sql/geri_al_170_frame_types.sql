-- Migration 170'i geri alır. Kazananlara verilmiş süreli kartlar çantada kalır (kendiliğinden biter).
-- Yayın çerçeveleri ve ödül kartları katalogdan silinir; haftalık ödül listesinden yalnız 170'in eklediği kartlar çıkar.
BEGIN;
UPDATE weekly_event_config c
   SET rewards = jsonb_set(c.rewards, '{1}', COALESCE((SELECT jsonb_agg(x ORDER BY o) FROM jsonb_array_elements(c.rewards->'1') WITH ORDINALITY t(x, o)
                                                        WHERE COALESCE(x->>'assetUrl', '') NOT IN ('style:room_king', 'style:room_queen', 'style:room_star')), '[]'::jsonb)),
       updated_at = NOW()
 WHERE jsonb_typeof(c.rewards->'1') = 'array';
DELETE FROM store_items WHERE category = 'live_frame' OR image_url IN ('style:room_king', 'style:room_queen', 'style:room_star', 'style:room_hourly');
ALTER TABLE store_items DROP CONSTRAINT IF EXISTS store_items_category_check;
ALTER TABLE store_items ADD CONSTRAINT store_items_category_check
  CHECK (category IN ('frame','chat_bubble','entrance_effect','mini_card','mic_wave','vehicle','badge','room_card'));
DELETE FROM schema_migrations WHERE version = '170';
COMMIT;
