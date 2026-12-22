-- v2.189.0 — Google Play beta finansal kilidi (owner kararı, 21.12.2026).
--
-- finance_switches'e (migration 151) merkezi kilit, beta test modu, yedi işlem anahtarı ve "gerçek kazanç başlangıcı"
-- eklenir. Uygulama kuralları: src/modules/finance/finance_lock.service.js. Hiçbir bakiye, işlem kaydı veya ödeme
-- emri değiştirilmez; yalnız iki satır eklenir: kilit AÇIK ve beta test modu AÇIK (satır varsa dokunulmaz).
--
-- Geri alma: tools/sql/geri_al_165_finance_beta_lock.sql (satırları siler, CHECK'i 151 hâline döndürür).

ALTER TABLE finance_switches DROP CONSTRAINT IF EXISTS finance_switches_key_check;
ALTER TABLE finance_switches ADD CONSTRAINT finance_switches_key_check CHECK (key IN (
  'fx_required_for_orders', 'fx_max_age_hours', 'fx_band_bps', 'fx_auto_fetch',
  'withdraw_kyc_required', 'dealer_transfer_kyc_required',
  'financial_lock', 'beta_test_mode', 'finance_live_since',
  'fin_purchase', 'fin_coin_sale', 'fin_withdraw', 'fin_payroll', 'fin_agency_payout', 'fin_dealer_payout', 'fin_bean_convert'));

INSERT INTO finance_switches(key, value) VALUES ('financial_lock', 'true'::jsonb), ('beta_test_mode', 'true'::jsonb)
ON CONFLICT (key) DO NOTHING;
