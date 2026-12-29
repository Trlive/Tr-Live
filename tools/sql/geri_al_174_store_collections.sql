-- Migration 174'ü geri alır. Kazananlara verilmiş süreli çerçeveler çantada kalır (kendiliğinden biter).
-- Satın alınmış koleksiyon eşyası varsa katalog satırı silinmez, yalnız pasif olur.
BEGIN;
-- Haftalık ödüller: Coin ödülü bugünkü hâliyle kalır (yalnız işletme sahibi değiştirir), diğerleri eski listeye döner.
UPDATE weekly_event_config c
   SET rewards = (
         SELECT jsonb_object_agg(k.rank,
                  COALESCE((SELECT jsonb_agg(x) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c.rewards->k.rank) = 'array' THEN c.rewards->k.rank ELSE '[]'::jsonb END) x WHERE x->>'type' = 'coins'), '[]'::jsonb)
                  || COALESCE((SELECT jsonb_agg(x ORDER BY o) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(b.rewards->k.rank) = 'array' THEN b.rewards->k.rank ELSE '[]'::jsonb END) WITH ORDINALITY t(x, o)
                                WHERE x->>'type' <> 'coins'), '[]'::jsonb))
           FROM (VALUES ('1'), ('2'), ('3')) AS k(rank)),
       updated_at = NOW()
  FROM weekly_event_rewards_174 b
 WHERE b.kind = c.kind;
DROP TABLE weekly_event_rewards_174;

UPDATE store_items SET is_active = TRUE WHERE category = 'badge' AND image_url IN ('style:badge_champ_blue', 'style:badge_champ_pink');
UPDATE inventory_items SET is_active = TRUE
 WHERE item_type = 'badge' AND metadata->>'assetUrl' IN ('style:badge_champ_blue', 'style:badge_champ_pink') AND (expires_at IS NULL OR expires_at > NOW());

CREATE TEMP TABLE yeni_174 ON COMMIT DROP AS
SELECT s.id, s.ref_id, s.category,
       EXISTS (SELECT 1 FROM inventory_items i WHERE i.item_type = s.category AND (i.item_key = s.id::text OR i.item_key = s.ref_id::text)) AS used
  FROM store_items s
 WHERE s.image_url LIKE 'style:%\_sapphire' OR s.image_url LIKE 'style:%\_crescent' OR s.image_url IN ('style:live_king', 'style:live_queen', 'style:live_star');
UPDATE store_items SET is_active = FALSE, for_sale = FALSE WHERE id IN (SELECT id FROM yeni_174 WHERE used);
DELETE FROM store_items WHERE id IN (SELECT id FROM yeni_174 WHERE NOT used);
DELETE FROM frames WHERE id IN (SELECT ref_id FROM yeni_174 WHERE category = 'frame' AND NOT used);
DELETE FROM entrance_effects WHERE id IN (SELECT ref_id FROM yeni_174 WHERE category = 'entrance_effect' AND NOT used);
DELETE FROM schema_migrations WHERE version = '174';
COMMIT;
