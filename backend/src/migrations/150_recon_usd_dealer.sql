-- PR-1: Günlük mutabakata Fasulye (users.usd_cents) ve bayi stoğu (dealer_accounts.coin_balance) eklenir.
-- Yalnız denetim: bakiyeye ve deftere dokunmaz, fark bulursa kaydeder ve alarm verir.
--
-- Fasulye, kullanıcı başına:
--     users.usd_cents - taban.usd_cents == Σ usd_transactions.amount_cents - taban.led_usd
-- Bayi stoğu, bayi başına:
--     coin_balance - taban.coin_balance == net(dealer_transactions) - taban.led_net
--   net: artı türler (stock_purchase, bonus, credit, promo, admin_topup, usd_transfer, sub_transfer_in) toplanır;
--   eksi türler (sale, sub_transfer_out) yalnız status 'done' / 'scheduled' iken düşülür ('cancelled' / 'refunded'
--   satışın Coin'i stoğa geri döndüğü için net etkisi sıfırdır). Bilinmeyen tür ayrıca sayılır; tahminle işaret verilmez.
--
-- Tabanlar ayrı ve ekleme-yalnız tablolardadır: mevcut wallet_recon_baseline satırları değiştirilmez.
-- Mevcut tablolara yalnız varsayılanlı sütun eklenir; eski satırlar ve eski panel yanıtı aynı kalır.

CREATE TABLE IF NOT EXISTS recon_usd_baseline(
  user_id    UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  usd_cents  BIGINT NOT NULL,
  led_usd    BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS recon_dealer_baseline(
  dealer_id    UUID PRIMARY KEY REFERENCES dealer_accounts(id) ON DELETE CASCADE,
  coin_balance BIGINT NOT NULL,
  led_net      BIGINT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Kullanıcı farkı satırına Fasulye farkı (Coin/Elmas farkıyla aynı satır; kullanıcı başına tek kayıt).
ALTER TABLE wallet_recon_items ADD COLUMN IF NOT EXISTS usd_diff   BIGINT NOT NULL DEFAULT 0;
ALTER TABLE wallet_recon_items ADD COLUMN IF NOT EXISTS actual_usd BIGINT;

-- Bayi farkları (bayi kullanıcı değildir; ayrı tablo).
CREATE TABLE IF NOT EXISTS recon_dealer_items(
  id             BIGSERIAL PRIMARY KEY,
  run_id         BIGINT NOT NULL REFERENCES wallet_recon_runs(id) ON DELETE CASCADE,
  dealer_id      UUID   NOT NULL REFERENCES dealer_accounts(id) ON DELETE CASCADE,
  coin_diff      BIGINT NOT NULL,
  actual_balance BIGINT NOT NULL,
  unknown_rows   INT    NOT NULL DEFAULT 0,
  resolved       BOOLEAN NOT NULL DEFAULT FALSE,
  resolved_by    UUID REFERENCES users(id),
  resolved_at    TIMESTAMPTZ,
  resolve_note   TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_recon_dealer_items_run ON recon_dealer_items(run_id);
CREATE INDEX IF NOT EXISTS idx_recon_dealer_items_open ON recon_dealer_items(created_at DESC) WHERE NOT resolved;

-- Çalışma özeti: Fasulye ve bayi sayıları. `mismatches` anlamı korunur (farklı kullanıcı sayısı; artık Fasulye dahil).
ALTER TABLE wallet_recon_runs ADD COLUMN IF NOT EXISTS usd_diff             BIGINT NOT NULL DEFAULT 0;
ALTER TABLE wallet_recon_runs ADD COLUMN IF NOT EXISTS total_usd            BIGINT NOT NULL DEFAULT 0;
ALTER TABLE wallet_recon_runs ADD COLUMN IF NOT EXISTS dealers_checked      INT    NOT NULL DEFAULT 0;
ALTER TABLE wallet_recon_runs ADD COLUMN IF NOT EXISTS dealer_mismatches    INT    NOT NULL DEFAULT 0;
ALTER TABLE wallet_recon_runs ADD COLUMN IF NOT EXISTS dealer_diff          BIGINT NOT NULL DEFAULT 0;
ALTER TABLE wallet_recon_runs ADD COLUMN IF NOT EXISTS total_dealer_coins   BIGINT NOT NULL DEFAULT 0;
ALTER TABLE wallet_recon_runs ADD COLUMN IF NOT EXISTS dealer_unknown_rows  INT    NOT NULL DEFAULT 0;
