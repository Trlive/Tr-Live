-- Migration 160'ı geri alır: saatlik ödülleri kapatır, şampiyon ayarını ve Coin korumasını kaldırır.
-- Kodla çizilen eşyalar envanterde kalabilir (süreli, kendiliğinden biter); katalogdan pasif yapılır, silinmez.
-- Verilmiş Coin ödülleri (wallet_transactions 'event_reward') SİLİNMEZ.
BEGIN;
DROP TRIGGER IF EXISTS trg_hourly_coin_guard ON hourly_rank_config;
DROP FUNCTION IF EXISTS hourly_coin_guard();
UPDATE hourly_rank_config SET enabled = FALSE, updated_at = NOW() WHERE id = TRUE;
ALTER TABLE hourly_rank_config DROP COLUMN IF EXISTS champion;
ALTER TABLE hourly_rank_results DROP COLUMN IF EXISTS coins;
UPDATE store_items SET is_active = FALSE WHERE image_url LIKE 'style:%';
UPDATE frames SET is_active = FALSE WHERE image_url LIKE 'style:%';
DELETE FROM schema_migrations WHERE version = '160';
COMMIT;
