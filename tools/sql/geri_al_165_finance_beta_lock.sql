-- Migration 165 geri alma (finans beta kilidi). Bakiye / işlem kaydına dokunmaz.
-- Kilit kalkar: uygulama eski (kilitsiz) davranışa döner. Kod da geri alınmadıysa anahtar satırı yokken varsayılan
-- değerler (kilit kapalı) geçerlidir.
BEGIN;
DELETE FROM finance_switches WHERE key IN ('financial_lock', 'beta_test_mode', 'finance_live_since',
  'fin_purchase', 'fin_coin_sale', 'fin_withdraw', 'fin_payroll', 'fin_agency_payout', 'fin_dealer_payout', 'fin_bean_convert');
ALTER TABLE finance_switches DROP CONSTRAINT IF EXISTS finance_switches_key_check;
ALTER TABLE finance_switches ADD CONSTRAINT finance_switches_key_check CHECK (key IN (
  'fx_required_for_orders', 'fx_max_age_hours', 'fx_band_bps', 'fx_auto_fetch',
  'withdraw_kyc_required', 'dealer_transfer_kyc_required'));
DELETE FROM schema_migrations WHERE version = '165';
COMMIT;
