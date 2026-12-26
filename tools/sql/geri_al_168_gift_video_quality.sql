-- Migration 168 geri alma: şeffaf hediye videolarının eski üst sınırı (540x960 @24) yeniden yazılır. Dosyalara dokunulmaz.
BEGIN;
INSERT INTO app_config(key, value) VALUES ('mediaMp4MaxWidth', '540'), ('mediaMp4MaxHeight', '960'), ('mediaMp4MaxFps', '24')
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();
DELETE FROM schema_migrations WHERE version = '168';
COMMIT;
