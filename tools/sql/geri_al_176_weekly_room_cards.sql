-- Migration 176'yı geri alır. Kazananlara verilmiş süreli kartlar çantada kalır (kendiliğinden biter).
BEGIN;
ALTER TABLE store_items DROP CONSTRAINT IF EXISTS store_items_winner_only;
UPDATE store_items SET duration_days = 7 WHERE image_url IN ('style:room_king', 'style:room_queen', 'style:room_star');
DELETE FROM schema_migrations WHERE version = '176';
COMMIT;
