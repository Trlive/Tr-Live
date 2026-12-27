-- Migration 169 geri alma: uygulama özgünlük denetiminin kayıtları silinir (hiçbir uygulama artık "değiştirilmiş" sayılmaz).
BEGIN;
DROP TABLE IF EXISTS app_signers;
ALTER TABLE user_sessions
  DROP COLUMN IF EXISTS app_check,
  DROP COLUMN IF EXISTS app_check_note,
  DROP COLUMN IF EXISTS app_check_at;
DELETE FROM schema_migrations WHERE version = '169';
COMMIT;
