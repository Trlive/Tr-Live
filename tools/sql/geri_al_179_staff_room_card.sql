-- Migration 179'u geri alır. Verilmiş yönetim kartları çantada pasif kalır (eski sürüm bu çizimi tanımaz, kartı çerçevesiz gösterir).
BEGIN;
DROP TRIGGER IF EXISTS users_staff_room_card ON users;
DROP TRIGGER IF EXISTS inventory_staff_room_card ON inventory_items;
DROP FUNCTION IF EXISTS staff_room_card_drop();
DROP FUNCTION IF EXISTS staff_room_card_guard();
ALTER TABLE store_items DROP CONSTRAINT IF EXISTS store_items_staff_only;
UPDATE inventory_items SET is_active = FALSE WHERE item_type = 'room_card' AND metadata->>'assetUrl' = 'style:room_staff';
DELETE FROM store_items WHERE image_url = 'style:room_staff';
DELETE FROM schema_migrations WHERE version = '179';
COMMIT;
