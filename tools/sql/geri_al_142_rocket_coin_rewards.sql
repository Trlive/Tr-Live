-- Migration 142'yi geri alır: Coin/WIP ödül satırlarını siler ve kısıtları eski hâline getirir. Verilmiş Coin ödülleri (wallet_transactions) silinmez.
BEGIN;
DELETE FROM rocket_rewards WHERE kind <> 'item';
ALTER TABLE rocket_rewards DROP CONSTRAINT IF EXISTS rocket_rewards_kind_check;
ALTER TABLE rocket_rewards DROP COLUMN IF EXISTS coins;
ALTER TABLE rocket_rewards DROP COLUMN IF EXISTS wip_level;
ALTER TABLE rocket_rewards DROP COLUMN IF EXISTS kind;
ALTER TABLE rocket_rewards ALTER COLUMN store_item_id SET NOT NULL;
ALTER TABLE rocket_rewards ALTER COLUMN days SET NOT NULL;
ALTER TABLE rocket_rewards ADD CONSTRAINT rocket_rewards_days_check CHECK (days BETWEEN 1 AND 365);
DELETE FROM schema_migrations WHERE version = '142';
COMMIT;
