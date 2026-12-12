-- Migration 144'ü geri alır: açık odalar kısmi indeksini siler. Veriye dokunmaz; sorgular eski (tam tablo taraması)
-- planına döner. CONCURRENTLY işlem içinde çalışmadığı için BEGIN kullanılmaz.
DROP INDEX CONCURRENTLY IF EXISTS idx_rooms_active_created;
DELETE FROM schema_migrations WHERE version = '144';
