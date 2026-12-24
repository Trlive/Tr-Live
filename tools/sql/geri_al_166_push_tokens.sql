-- Migration 166 geri alma: yalnız bildirim jetonları silinir (telefonlar sonraki açılışta yeniden kaydolur).
BEGIN;
DROP TABLE IF EXISTS push_tokens;
DELETE FROM schema_migrations WHERE version = '166';
COMMIT;
