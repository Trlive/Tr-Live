-- Migration 181'i geri alır: özel mikrofon emojileri silinir (yüklenen görsel dosyaları media_files'ta kalır).
BEGIN;
DROP TABLE IF EXISTS mic_emojis;
DELETE FROM schema_migrations WHERE version = '181';
COMMIT;
