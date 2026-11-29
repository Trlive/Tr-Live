-- Paket 1 — mali işlemler için VERİTABANI koruması (uygulama sürümünden bağımsız).
--
-- Aşağıdaki satırlar yalnızca işlemde `trlive.finance_actor` ayarı finance_owners'taki bir hesap ise yazılabilir:
--   wallet_transactions : yönetici Coin yükleme/düşme ('admin_adjustment') ve bütçe basımları (tür = coin_budgets.key)
--   usd_transactions    : yönetici Fasulye düzeltmesi ('admin_adjust')
--   dealer_transactions : bayi stok yükleme ('credit'), etkinlik/promosyon ödülü ('promo'), bayi talep onayı ('admin_topup')
--   payment_orders      : elle ödeme onayı (status → 'paid' ve decided_by dolu). Ödeme sağlayıcısı bildirimleri (decided_by
--                         boş) etkilenmez.
--   coin_packages, host_pay_levels, host_pay_levels_video : her değişiklik
--   app_config          : ekonomi anahtarlarının DEĞERİ değişince (liste: admin_security.routes.js OWNER_CONFIG_KEYS)
--
-- İşareti yalnızca 2.163.0+ kodundaki requireOwner (owner + 2FA'lı oturum) koyar. Eski sürüm (ör. 2.160.0) bu işareti bilmez:
-- o sürüme dönülürse yardımcı admin ve admin dahil HİÇ KİMSE bu mali işlemleri yapamaz (owner da — mali işlemler donar).
-- finance_owners'ı yalnızca sunucu (kurulum / sunucu paneli, süper kullanıcı) yazar; uygulamanın yazma yetkisi yoktur
-- (db_roles.sql). Not: veritabanı süper kullanıcısı tetikleyiciyi kapatabilir; bu, sunucu root erişimiyle aynı düzeydir.
-- Sonraki bir migration bu tablolara veri yazması gerekirse ALTER TABLE … DISABLE TRIGGER / ENABLE TRIGGER kullanır.

CREATE TABLE IF NOT EXISTS finance_owners (
  user_id  UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  added_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Bütçe anahtarı 'event_reward', sistemin haftalık etkinlik ödüllerinin defter türüyle AYNIYDI: yönetici basımı otomatik
-- ödülden ayırt edilemiyordu. Bütçe 'event_prize' olur; eski 'event_reward' satırları gizli kalır (coin_budgets.service.js).
UPDATE coin_budgets SET key = 'event_prize'
 WHERE key = 'event_reward' AND NOT EXISTS (SELECT 1 FROM coin_budgets WHERE key = 'event_prize');
-- Owner'ın kullanıcıya doğrudan yüklemesi/düşmesi bu gizli 'bütçe' türüyle yazılır: kullanıcı kendi geçmişinde,
-- yönetici panelinde ve bütçe kartlarında GÖRÜNMEZ (coin_budgets.service.js hiddenTxTypes + admin_finance listBudgets
-- 'owner_' anahtarlarını dışlar). Limit 0 = sınırsız. Kayıt yalnızca defterde (wallet_transactions) kalır: mutabakat buna bağlı.
INSERT INTO coin_budgets(key, name, monthly_limit, note) VALUES
  ('owner_adjust', 'Sahip işlemi', 0, 'İşletme sahibinin kullanıcıya doğrudan Coin yüklemesi/düşmesi. Hiçbir yönetim ekranında görünmez.')
ON CONFLICT (key) DO NOTHING;

CREATE INDEX IF NOT EXISTS wallet_tx_budget2_idx ON wallet_transactions(transaction_type, created_at)
  WHERE transaction_type IN ('system_test', 'event_prize', 'vip_compensation', 'marketing', 'owner_adjust');

CREATE OR REPLACE FUNCTION finance_actor_ok() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM finance_owners WHERE user_id::text = NULLIF(current_setting('trlive.finance_actor', true), ''))
$$;

CREATE OR REPLACE FUNCTION finance_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  need boolean := false;
  k text;
  owner_keys text[] := ARRAY['luckyEnabled', 'luckyRtpBps', 'luckyJackpotShareBps', 'luckyReceiverBps', 'luckyMaxWin',
    'checkinEnabled', 'checkinCoins', 'flyTextCoins',
    'usdEnabled', 'usdAutoCredit', 'usdWithdrawMinCents', 'usdDealerMinCents', 'usdDealerCoinsPerUsd', 'usdCoinsPerUsd',
    'usdCoinsPerUsdOthers', 'usdExchangeMinCents', 'usdDailyOutCents',
    'payPaytrEnabled', 'payUsdtEnabled', 'payBankEnabled', 'payWebTopupEnabled', 'payUsdtRateKurus', 'payOrderTtlMin', 'payBankInfo',
    'altBillingEnabled', 'altBillingCountries'];
BEGIN
  IF TG_TABLE_NAME = 'wallet_transactions' THEN
    need := NEW.transaction_type = 'admin_adjustment' OR EXISTS (SELECT 1 FROM coin_budgets WHERE key = NEW.transaction_type);
  ELSIF TG_TABLE_NAME = 'usd_transactions' THEN
    need := NEW.type = 'admin_adjust';
  ELSIF TG_TABLE_NAME = 'dealer_transactions' THEN
    need := NEW.type IN ('credit', 'promo', 'admin_topup');
  ELSIF TG_TABLE_NAME = 'payment_orders' THEN
    need := NEW.status = 'paid' AND OLD.status IS DISTINCT FROM 'paid' AND NEW.decided_by IS NOT NULL;
  ELSIF TG_TABLE_NAME IN ('coin_packages', 'host_pay_levels', 'host_pay_levels_video') THEN
    need := true;
  ELSIF TG_TABLE_NAME = 'app_config' THEN
    k := CASE WHEN TG_OP = 'DELETE' THEN OLD.key ELSE NEW.key END;
    need := k = ANY(owner_keys) AND (TG_OP <> 'UPDATE' OR OLD.value IS DISTINCT FROM NEW.value);
  END IF;
  IF need AND NOT finance_actor_ok() THEN
    RAISE EXCEPTION 'finance_guard: bu mali işlem yalnızca işletme sahibinin 2FA''lı oturumuyla yapılabilir (%)', TG_TABLE_NAME
      USING ERRCODE = '42501';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

DROP TRIGGER IF EXISTS trg_finance_guard ON wallet_transactions;
CREATE TRIGGER trg_finance_guard BEFORE INSERT ON wallet_transactions FOR EACH ROW EXECUTE FUNCTION finance_guard();
DROP TRIGGER IF EXISTS trg_finance_guard ON usd_transactions;
CREATE TRIGGER trg_finance_guard BEFORE INSERT ON usd_transactions FOR EACH ROW EXECUTE FUNCTION finance_guard();
DROP TRIGGER IF EXISTS trg_finance_guard ON dealer_transactions;
CREATE TRIGGER trg_finance_guard BEFORE INSERT ON dealer_transactions FOR EACH ROW EXECUTE FUNCTION finance_guard();
DROP TRIGGER IF EXISTS trg_finance_guard ON payment_orders;
CREATE TRIGGER trg_finance_guard BEFORE UPDATE ON payment_orders FOR EACH ROW EXECUTE FUNCTION finance_guard();
DROP TRIGGER IF EXISTS trg_finance_guard ON coin_packages;
CREATE TRIGGER trg_finance_guard BEFORE INSERT OR UPDATE OR DELETE ON coin_packages FOR EACH ROW EXECUTE FUNCTION finance_guard();
DROP TRIGGER IF EXISTS trg_finance_guard ON host_pay_levels;
CREATE TRIGGER trg_finance_guard BEFORE INSERT OR UPDATE OR DELETE ON host_pay_levels FOR EACH ROW EXECUTE FUNCTION finance_guard();
DROP TRIGGER IF EXISTS trg_finance_guard ON host_pay_levels_video;
CREATE TRIGGER trg_finance_guard BEFORE INSERT OR UPDATE OR DELETE ON host_pay_levels_video FOR EACH ROW EXECUTE FUNCTION finance_guard();
DROP TRIGGER IF EXISTS trg_finance_guard ON app_config;
CREATE TRIGGER trg_finance_guard BEFORE INSERT OR UPDATE OR DELETE ON app_config FOR EACH ROW EXECUTE FUNCTION finance_guard();
-- TRUNCATE satır tetikleyicisini atlar: uygulama rolünün TRUNCATE yetkisi zaten yok (db_roles.sql).
