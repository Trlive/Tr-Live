-- Ayrı ETKİNLİK işlem defteri (ürün kararı: "tek Coin, ayrı hesaplama, kayıtları ayır").
--
-- Model: Coin TEKTİR (users.coins). Etkinlik (oyun) harcaması buradan DÜŞER, etkinlik kazancı buraya EKLENİR — bakiye tek
-- yerdedir. Ancak etkinlik turlarının AYRINTISI normal `wallet_transactions` defterine (ve Mali Kayıtlar ekranına) yazılmaz;
-- bunun yerine bu AYRI etkinlik defterinde tutulur. Böylece normal mali hareketler ekranı etkinlik turlarıyla dolmaz, ama
-- hiçbir hareket SİLİNMEZ/GİZLENMEZ/DENETİM DIŞINA çıkmaz: her tur değiştirilemez bir satırdır ve mutabakat bu defteri kapsar.
--
-- Mutabakat (reconcile.service.js) genişletildi: kullanıcı başına
--     users.coins - taban.coins == (Σ wallet_transactions - taban.led_coins) + (Σ activity_ledger - taban.led_activity)
-- Yani bakiyeyi değiştiren etkinlik hareketi `wallet_transactions` yerine `activity_ledger`'a yazılır; iki defter birlikte
-- bakiyeyi birebir açıklar. `wallet_recon_baseline.led_activity` bunun için eklenir (mevcut tabanlar için 0; eski etkinlik
-- satırları zaten `wallet_transactions`'ta kaldığı için tutarlıdır).

CREATE TABLE IF NOT EXISTS activity_ledger (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id       UUID NOT NULL REFERENCES users(id),
  activity      TEXT NOT NULL,                       -- etkinlik/oyun paketi kimliği ya da sağlayıcı etkinlik kimliği
  provider      TEXT,                                -- sağlayıcı/paket adı (varsa; gösterim için)
  type          TEXT NOT NULL CHECK (type IN ('spend', 'win', 'refund', 'cancel')),
  amount        BIGINT NOT NULL,                     -- işaretli: spend/cancel negatif, win/refund pozitif
  balance_after BIGINT NOT NULL,                     -- işlem sonrası users.coins (tek bakiye)
  tx_id         TEXT NOT NULL,                        -- idempotency / tekrar callback anahtarı
  round_id      TEXT,                                -- etkinlik turu kimliği (varsa)
  status        TEXT NOT NULL DEFAULT 'ok',
  metadata      JSONB,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (activity, tx_id)                            -- aynı etkinlik+işlem iki kez işlenemez (çift ödül/çift düşme engeli)
);
CREATE INDEX IF NOT EXISTS idx_activity_ledger_user ON activity_ledger(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_ledger_activity ON activity_ledger(activity, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_ledger_created ON activity_ledger(created_at DESC);
COMMENT ON TABLE activity_ledger IS 'Ayrı etkinlik işlem defteri: etkinlik turu harcama/kazanç/iade kayıtları. Bakiye tek Coin (users.coins); bu satırlar wallet_transactions''a YAZILMAZ ama mutabakata DAHİLDİR (reconcile led_activity). Değiştirilemez, silinemez.';

-- Mutabakat tabanına etkinlik defteri toplamı. Mevcut tabanlar 0 alır (eski etkinlik satırları wallet_transactions''ta
-- kaldığı için tutarlı). Bundan sonra alınan tabanlar o anki Σ activity_ledger''ı saklar.
ALTER TABLE wallet_recon_baseline ADD COLUMN IF NOT EXISTS led_activity BIGINT NOT NULL DEFAULT 0;
