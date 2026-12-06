-- Roket ödülüne küçük Coin ödülü ve WIP (VIP) 5–10 gün ödülü (sahibin kararı). Coin, kazanana otomatik yazılan yeni Coin'dir (haftalık etkinlik ödülü gibi:
-- wallet_transactions 'event_reward' + denetim kaydı); bu yüzden Coin ödülünü yalnız işletme sahibi (owner) ayarlar.
-- Mevcut eşya ödül satırlarına dokunmaz. Geri alma: tools/sql/geri_al_142_rocket_coin_rewards.sql
ALTER TABLE rocket_rewards ADD COLUMN IF NOT EXISTS kind VARCHAR(8) NOT NULL DEFAULT 'item';
ALTER TABLE rocket_rewards ADD COLUMN IF NOT EXISTS coins BIGINT;
ALTER TABLE rocket_rewards ADD COLUMN IF NOT EXISTS wip_level INT;
ALTER TABLE rocket_rewards ALTER COLUMN store_item_id DROP NOT NULL;
ALTER TABLE rocket_rewards ALTER COLUMN days DROP NOT NULL;
ALTER TABLE rocket_rewards DROP CONSTRAINT IF EXISTS rocket_rewards_days_check;
ALTER TABLE rocket_rewards DROP CONSTRAINT IF EXISTS rocket_rewards_kind_check;
ALTER TABLE rocket_rewards ADD CONSTRAINT rocket_rewards_kind_check CHECK (
  (kind = 'item' AND store_item_id IS NOT NULL AND days BETWEEN 1 AND 365 AND coins IS NULL AND wip_level IS NULL)
  OR (kind = 'coin' AND store_item_id IS NULL AND days IS NULL AND wip_level IS NULL AND coins BETWEEN 1 AND 100000)
  OR (kind = 'wip' AND store_item_id IS NULL AND coins IS NULL AND wip_level BETWEEN 5 AND 10 AND days BETWEEN 1 AND 365)
);
