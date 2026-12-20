-- Migration 150'yi geri alır: Fasulye + bayi stoğu mutabakat tabloları ve sütunları kaldırılır.
-- Bakiyelere ve defterlere dokunmaz (150 yalnız denetim kaydı ekler). Eski kod yeni sütunları okumadığı için
-- geri dönüşte önce kod, sonra bu betik uygulanabilir.
BEGIN;
DROP TABLE IF EXISTS recon_dealer_items;
DROP TABLE IF EXISTS recon_dealer_baseline;
DROP TABLE IF EXISTS recon_usd_baseline;
ALTER TABLE wallet_recon_items DROP COLUMN IF EXISTS usd_diff;
ALTER TABLE wallet_recon_items DROP COLUMN IF EXISTS actual_usd;
ALTER TABLE wallet_recon_runs
  DROP COLUMN IF EXISTS usd_diff, DROP COLUMN IF EXISTS total_usd, DROP COLUMN IF EXISTS dealers_checked,
  DROP COLUMN IF EXISTS dealer_mismatches, DROP COLUMN IF EXISTS dealer_diff, DROP COLUMN IF EXISTS total_dealer_coins,
  DROP COLUMN IF EXISTS dealer_unknown_rows;
DELETE FROM schema_migrations WHERE version = '150';
COMMIT;
