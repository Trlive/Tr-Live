-- Google Play ile uygulama içi Coin satışı (v2.157.0).
-- coin_packages.play_product_id: Play Console'da tanımlanan "uygulama içi ürün" kimliği (ör. coins_7000). Boşsa paket
-- uygulamada Google Play ile satılmaz. Fiyatı Google belirler (kullanıcının ülkesine göre); price_cents yalnızca rapor içindir.
ALTER TABLE coin_packages ADD COLUMN IF NOT EXISTS play_product_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS coin_packages_play_product_uq ON coin_packages(play_product_id) WHERE play_product_id IS NOT NULL;
ALTER TABLE coin_packages ADD COLUMN IF NOT EXISTS bonus_coins BIGINT NOT NULL DEFAULT 0 CHECK (bonus_coins >= 0);

-- Her Google satın alması bir kez işlenir (birincil anahtar: Google'ın satın alma jetonu).
CREATE TABLE IF NOT EXISTS play_purchases (
  purchase_token TEXT PRIMARY KEY,
  order_id       TEXT,
  user_id        UUID NOT NULL REFERENCES users(id),
  product_id     TEXT NOT NULL,
  quantity       INT NOT NULL DEFAULT 1,
  coins          BIGINT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'credited' CHECK (status IN ('credited', 'voided')),
  consumed       BOOLEAN NOT NULL DEFAULT FALSE,
  voided_at      TIMESTAMPTZ,
  clawback_coins BIGINT NOT NULL DEFAULT 0,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS play_purchases_user_idx ON play_purchases(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS play_purchases_unconsumed_idx ON play_purchases(created_at) WHERE consumed = FALSE;
