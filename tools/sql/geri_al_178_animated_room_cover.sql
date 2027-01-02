-- Migration 178'i geri alır. Odalar sabit kapak fotoğrafına döner; verilmiş haklar çantadan kalkar.
-- Önce eski sunucu sürümü kurulur (yeni sürüm room_cover_now işlevini kullanır).
BEGIN;
DROP FUNCTION IF EXISTS room_cover_now(UUID, TEXT, TEXT);
DROP FUNCTION IF EXISTS room_gif_right(UUID);
ALTER TABLE room_profiles DROP COLUMN IF EXISTS cover_anim_url;
UPDATE wip_tiers SET features = features - 'animatedRoomCover';
UPDATE inventory_items SET is_active = FALSE WHERE item_type = 'room_cover';
DELETE FROM store_items WHERE category = 'room_cover';
ALTER TABLE store_items DROP CONSTRAINT IF EXISTS store_items_room_cover_grant_only;
ALTER TABLE store_items DROP CONSTRAINT IF EXISTS store_items_category_check;
ALTER TABLE store_items ADD CONSTRAINT store_items_category_check
  CHECK (category IN ('frame','chat_bubble','entrance_effect','mini_card','mic_wave','vehicle','badge','room_card','live_frame'));
DELETE FROM schema_migrations WHERE version = '178';
COMMIT;
