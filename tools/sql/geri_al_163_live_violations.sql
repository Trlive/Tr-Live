-- Migration 163'ü geri alır (canlı yayın ihlalleri). İhlal geçmişi silinir; süren yayın yasakları kalkar.
BEGIN;
DROP TABLE IF EXISTS live_violations;
ALTER TABLE users DROP COLUMN IF EXISTS live_banned_until;
DELETE FROM schema_migrations WHERE version = '163';
COMMIT;
