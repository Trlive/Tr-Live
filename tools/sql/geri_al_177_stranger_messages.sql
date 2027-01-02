-- 177_stranger_messages.sql geri alma. Yalnız mesaj haklarının sayacı silinir; gönderilmiş mesajlar ve Coin kayıtları kalır.
BEGIN;
DROP TABLE IF EXISTS dm_stranger_sends;
DELETE FROM schema_migrations WHERE version = '177';
COMMIT;
