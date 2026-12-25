-- Migration 167 geri alma: yalnız "gizliyken engellendi" bilgisi silinir, engeller durur.
BEGIN;
ALTER TABLE user_blocks DROP COLUMN IF EXISTS was_hidden;
DELETE FROM schema_migrations WHERE version = '167';
COMMIT;
