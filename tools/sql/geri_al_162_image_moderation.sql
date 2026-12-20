-- 162'yi geri alır (önce uygulama 2.184.x'e döndürülmeli). İncelemede bekleyen görsellerin gizleme işareti kaldırılır,
-- yani herkese görünür olurlar: geri almadan önce panelde bekleyenleri kontrol edin.
BEGIN;
UPDATE media_files SET meta = meta - 'mod' WHERE meta ? 'mod';
DROP TABLE IF EXISTS image_moderation;
DELETE FROM schema_migrations WHERE version = '162';
COMMIT;
