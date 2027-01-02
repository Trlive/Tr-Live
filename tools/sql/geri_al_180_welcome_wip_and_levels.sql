-- Migration 180'i geri alır. Bekleyen WIP süreleri kaybolmaz: saklanan üyelik hemen geri verilir (süren hediye WIP'in yerine geçer).
BEGIN;
UPDATE user_wip w SET level = p.level, starts_at = NOW(), expires_at = NOW() + (p.seconds_left * INTERVAL '1 second'), is_active = TRUE
  FROM user_wip_paused p WHERE p.user_id = w.user_id;
DROP TABLE IF EXISTS user_wip_paused;
ALTER TABLE agency_settings DROP CONSTRAINT IF EXISTS agency_settings_welcome_wip_check;
ALTER TABLE agency_settings DROP COLUMN IF EXISTS agency_levels_visible;
ALTER TABLE agency_settings DROP COLUMN IF EXISTS welcome_pack_wip_days;
DELETE FROM schema_migrations WHERE version = '180';
COMMIT;
