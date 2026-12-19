-- Migration 151–155'i geri alır (kur, sipariş anlık görüntüsü, KYC / ödeme hesabı, iade-ters ibraz-borç, muhasebe görünümü).
--
-- SIRA: önce eski sürüm KODU devreye alınır (yeni sütun/tabloları okumaz), sonra bu betik migration sahibi rolüyle çalışır.
-- Bakiyelere ve mevcut defter satırlarına dokunmaz. Ancak bu tablolarda VERİ varsa (kur geçmişi, ters ibraz, borç, kimlik,
-- şifreli IBAN) silinmesi geri dönüşü olmayan bilgi kaybıdır: betik o durumda DURUR. Önce dışa aktarın
-- (pg_dump -t fx_rates -t payment_disputes -t coin_debts -t coin_debt_offsets -t kyc_profiles -t payout_accounts ...),
-- sonra bilerek devam etmek için aynı oturumda:  SET trlive.rollback_force = 'evet';
--
-- ŞİFRELİ ÖDEME BİLGİSİ: usd_withdrawals.account_enc dolu satır varsa account sütununda yalnız maskeli değer vardır;
-- 153 geri alınırsa tam IBAN kaybolur. Betik bu durumda zorlamayla bile DURUR: önce backend/tools/encrypt_withdrawal_accounts.mjs
-- --decrypt ile düz metne geri yazın (anahtar gerekir).
BEGIN;
DO $$
DECLARE n bigint;
BEGIN
  IF to_regclass('usd_withdrawals') IS NOT NULL AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'usd_withdrawals' AND column_name = 'account_enc') THEN
    SELECT COUNT(*) INTO n FROM usd_withdrawals WHERE account_enc IS NOT NULL;
    IF n > 0 THEN RAISE EXCEPTION 'Şifreli ödeme bilgisi olan % çekim talebi var; önce --decrypt ile geri yazın.', n; END IF;
  END IF;
  SELECT COALESCE((SELECT COUNT(*) FROM payment_disputes), 0) + COALESCE((SELECT COUNT(*) FROM coin_debts), 0)
       + COALESCE((SELECT COUNT(*) FROM kyc_profiles), 0) + COALESCE((SELECT COUNT(*) FROM payout_accounts), 0)
       + COALESCE((SELECT COUNT(*) FROM fx_rates), 0) INTO n;
  IF n > 0 AND current_setting('trlive.rollback_force', true) IS DISTINCT FROM 'evet' THEN
    RAISE EXCEPTION '151–155 tablolarında % satır var. Dışa aktarın; bilerek devam için SET trlive.rollback_force = ''evet''.', n;
  END IF;
END $$;

-- 155
DROP VIEW IF EXISTS fin_journal;
-- 154 (borç mahsubu wallet_transactions'a 'debt_offset' olarak yazılmıştır; o satırlar defterde KALIR, bakiye tutarlıdır)
DROP TABLE IF EXISTS device_review_queue;
DROP TABLE IF EXISTS finance_restrictions;
DROP TABLE IF EXISTS coin_debt_offsets;
DROP TABLE IF EXISTS coin_debts;
DROP TABLE IF EXISTS payment_disputes;
DROP FUNCTION IF EXISTS payment_disputes_guard();
-- 153
ALTER TABLE usd_withdrawals DROP COLUMN IF EXISTS payout_account_id, DROP COLUMN IF EXISTS account_enc,
  DROP COLUMN IF EXISTS account_key_id, DROP COLUMN IF EXISTS account_hash, DROP COLUMN IF EXISTS kyc_checked;
DROP TABLE IF EXISTS payout_accounts;
DROP TABLE IF EXISTS kyc_profiles;
-- 152
DROP TRIGGER IF EXISTS trg_payment_orders_snapshot ON payment_orders;
DROP TRIGGER IF EXISTS trg_play_purchases_snapshot ON play_purchases;
DROP FUNCTION IF EXISTS fin_snapshot_guard();
ALTER TABLE payment_orders
  DROP CONSTRAINT IF EXISTS payment_orders_market_code_chk, DROP CONSTRAINT IF EXISTS payment_orders_fx_snapshot_chk,
  DROP COLUMN IF EXISTS market_code, DROP COLUMN IF EXISTS user_declared_country, DROP COLUMN IF EXISTS payment_country,
  DROP COLUMN IF EXISTS usd_ref_cents, DROP COLUMN IF EXISTS fx_rate_id, DROP COLUMN IF EXISTS fx_rate_micro, DROP COLUMN IF EXISTS fx_quote,
  DROP COLUMN IF EXISTS provider_fee_minor, DROP COLUMN IF EXISTS provider_fee_currency, DROP COLUMN IF EXISTS settle_amount_minor,
  DROP COLUMN IF EXISTS settle_currency, DROP COLUMN IF EXISTS settle_rate_micro;
ALTER TABLE play_purchases
  DROP COLUMN IF EXISTS market_code, DROP COLUMN IF EXISTS user_declared_country, DROP COLUMN IF EXISTS payment_country,
  DROP COLUMN IF EXISTS list_price_minor, DROP COLUMN IF EXISTS list_currency, DROP COLUMN IF EXISTS usd_ref_cents,
  DROP COLUMN IF EXISTS fx_rate_id, DROP COLUMN IF EXISTS fx_rate_micro;
-- 151
DROP TABLE IF EXISTS finance_switches;
DROP TABLE IF EXISTS fx_rates;
DROP FUNCTION IF EXISTS fx_rates_immutable();
DELETE FROM schema_migrations WHERE version IN ('151', '152', '153', '154', '155');
COMMIT;
