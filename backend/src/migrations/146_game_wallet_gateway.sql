-- 146: Ortak oyun Coin geçidi (Unified Game Wallet Gateway, Seamless model).
--
-- Yeni cüzdan, yeni Coin ya da paralel bakiye defteri YOKTUR. Coin yine yalnız activity_coins.applyOn ile hareket eder
-- (users.coins + activity_ledger + financial_audit_logs). Bu migration yalnız şunları ekler:
--   1) Oyun ekonomisi 'outcome': sonucu sağlayıcının belirlediği tur (slot, fishing benzeri). Harcama ve kazanç TR Live
--      finans çekirdeğinde, oyunun yayınlanmış limitleriyle (gc_games.outcome_limits) denetlenerek işlenir.
--   2) Sağlayıcı ayarları: protokol adaptörü, ikinci (geçiş) anahtar değişkeni, sağlayıcı sınırları ve geçidin sağlayıcı
--      başına AÇIK/KAPALI anahtarı (varsayılan KAPALI; owner açar).
--   3) gc_wallet_tx: sağlayıcı işlem kimliği ↔ TR Live defter kaydı eşlemesi. Tekrar koruması (aynı kimlik → ilk yanıt),
--      çakışma tespiti (aynı kimlik, farklı içerik), geri alınan kimliğin mezar taşı, işlem durumu sorgusu ve sağlayıcı
--      mutabakatı bu tablodan yapılır. Bakiye tutmaz; para kaynağı activity_ledger'dır. Yalnız eklenir (db_roles.sql).
-- Mevcut satırlar DEĞİŞMEZ: mevcut ekonomiler ('free', 'fee', 'pool') ve sağlayıcılar aynen kalır.

ALTER TABLE gc_games DROP CONSTRAINT IF EXISTS gc_games_economy_check;
ALTER TABLE gc_games ADD CONSTRAINT gc_games_economy_check CHECK (economy IN ('free', 'fee', 'pool', 'outcome'));
ALTER TABLE gc_sessions DROP CONSTRAINT IF EXISTS gc_sessions_economy_check;
ALTER TABLE gc_sessions ADD CONSTRAINT gc_sessions_economy_check CHECK (economy IN ('free', 'fee', 'pool', 'outcome'));

-- Sağlayıcı sonuçlu turun sınırları (yayınlanan sürümün anlık görüntüsüne girer; değişiklik owner yayını ister):
-- { minSpend, maxSpend, maxWinPerRound, maxMultiplier, maxSessionDebit, maxDailyDebitPerUser } — tamsayı Coin / kat.
ALTER TABLE gc_games ADD COLUMN IF NOT EXISTS outcome_limits JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE gc_providers ADD COLUMN IF NOT EXISTS adapter TEXT NOT NULL DEFAULT 'native';
ALTER TABLE gc_providers ADD COLUMN IF NOT EXISTS secret_env_next TEXT;
ALTER TABLE gc_providers ADD COLUMN IF NOT EXISTS limits JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE gc_providers ADD COLUMN IF NOT EXISTS wallet_enabled BOOLEAN NOT NULL DEFAULT FALSE;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gc_providers_adapter_check') THEN
    ALTER TABLE gc_providers ADD CONSTRAINT gc_providers_adapter_check CHECK (adapter ~ '^[a-z0-9_]{2,30}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gc_providers_secret_env_next_check') THEN
    ALTER TABLE gc_providers ADD CONSTRAINT gc_providers_secret_env_next_check
      CHECK (secret_env_next IS NULL OR secret_env_next ~ '^GC_[A-Z0-9_]{2,60}$');
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS gc_wallet_tx (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  provider_id     TEXT NOT NULL REFERENCES gc_providers(id),
  provider_tx_id  TEXT NOT NULL CHECK (provider_tx_id ~ '^[A-Za-z0-9_.:-]{1,100}$'),
  op              TEXT NOT NULL CHECK (op IN ('debit', 'credit', 'rollback', 'refund', 'settle')),
  model           TEXT CHECK (model IS NULL OR model IN ('pool', 'fee', 'outcome')),  -- boş: oturumu çözülemeyen ret ya da mezar taşı
  game_id         UUID,                                   -- oyun silinmez (gc_games ON DELETE RESTRICT); kayıt ondan bağımsız kalır
  session_id      UUID,
  user_id         UUID,                                   -- tek oyunculu işlemde oyuncu; tur iptali/sonucunda boş
  round_id        TEXT CHECK (round_id IS NULL OR round_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  ref_tx_id       TEXT CHECK (ref_tx_id IS NULL OR ref_tx_id ~ '^[A-Za-z0-9_.:-]{1,100}$'),
  amount          BIGINT NOT NULL DEFAULT 0,              -- oyuncunun Coin'ine etkisi (harcama eksi); çok oyunculu işlemde 0
  request_hash    TEXT NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  http_status     INT NOT NULL,                           -- 200 = uygulandı; 4xx = kalıcı ret (aynı kimlik aynı yanıtı alır)
  response        JSONB NOT NULL,
  ledger_tx_id    TEXT,                                   -- activity_ledger.tx_id (activity = 'game_center')
  key_slot        TEXT NOT NULL DEFAULT 'current' CHECK (key_slot IN ('current', 'next')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (provider_id, provider_tx_id)
);
CREATE INDEX IF NOT EXISTS idx_gc_wallet_tx_round ON gc_wallet_tx(provider_id, game_id, round_id) WHERE round_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_gc_wallet_tx_ref ON gc_wallet_tx(provider_id, ref_tx_id) WHERE ref_tx_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_gc_wallet_tx_user ON gc_wallet_tx(user_id, created_at DESC) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_gc_wallet_tx_session ON gc_wallet_tx(session_id) WHERE session_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_gc_wallet_tx_time ON gc_wallet_tx(provider_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_gc_wallet_tx_ledger ON gc_wallet_tx(ledger_tx_id) WHERE ledger_tx_id IS NOT NULL;

COMMENT ON TABLE gc_wallet_tx IS 'Oyun Coin geçidi: sağlayıcı işlem kimliği → TR Live defter kaydı. Bakiye değil; para activity_ledger''dadır. Yalnız eklenir.';
COMMENT ON COLUMN gc_providers.wallet_enabled IS 'Ortak Coin geçidi bu sağlayıcı için açık mı (owner). Kapalıyken yeni harcama ve bakiye sorgusu 403; açık turların kazancı/iadesi/kapanışı sürer.';
COMMENT ON COLUMN gc_providers.secret_env_next IS 'Anahtar değişimi: geçiş süresince ikinci imza anahtarının ortam değişkeni adı (anahtarın kendisi değil).';
COMMENT ON COLUMN gc_games.outcome_limits IS 'Sağlayıcı sonuçlu turun sınırları (minSpend, maxSpend, maxWinPerRound, maxMultiplier, maxSessionDebit, maxDailyDebitPerUser).';
