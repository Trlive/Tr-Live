-- Migration 173'ü geri alır. Verilmiş kararlar (onay / kaldırma) olduğu gibi kalır.
BEGIN;
ALTER TABLE image_moderation DROP COLUMN IF EXISTS scan_error, DROP COLUMN IF EXISTS scan_tries, DROP COLUMN IF EXISTS scan_next;
DELETE FROM schema_migrations WHERE version = '173';
COMMIT;
