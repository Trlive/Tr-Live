-- Migration 175'i geri alır (ajans kurma, 7 günlük yayıncı daveti, yerleşik sözleşme metinleri, hoş geldin paketi, web yükleme kodu).
--
-- Silinmeyenler: kurulan ajanslar, katılan yayıncılar, verilen süreli eşyalar ve sözleşme KABUL KAYITLARI.
-- Davet Merkezi sözleşmesi (kind = 'invite') kabul edildiyse kaydı durur: kanıt niteliğindeki kayıtlar silinmez; bu yüzden tür denetimi
-- yalnız böyle bir kayıt hiç yoksa eski hâline döner. Yayımlanmış yerleşik metinler de (değiştirilemez) yerinde kalır.
-- Süresi dolmuş davetler eski sürümün bildiği 'cancelled' durumuna çevrilir.
BEGIN;
UPDATE agency_requests SET status = 'cancelled' WHERE status = 'expired';
ALTER TABLE agency_requests DROP CONSTRAINT IF EXISTS agency_requests_status_check;
ALTER TABLE agency_requests ADD CONSTRAINT agency_requests_status_check CHECK (status IN ('pending', 'accepted', 'rejected', 'cancelled'));
DROP INDEX IF EXISTS idx_agency_requests_agency;

DROP TABLE IF EXISTS web_pay_sessions;
DROP TABLE IF EXISTS web_pay_codes;
DROP TABLE IF EXISTS agency_welcome_packs;
DROP TABLE IF EXISTS agency_task_rewards;
ALTER TABLE agency_settings ALTER COLUMN max_assistant_bps SET DEFAULT 5000;
UPDATE agency_settings SET max_assistant_bps = 5000 WHERE max_assistant_bps = 7500; -- verilmiş asistan oranları yerinde kalır

ALTER TABLE agency_applications DROP COLUMN IF EXISTS source;
ALTER TABLE agency_applications DROP COLUMN IF EXISTS country_code;
ALTER TABLE agency_applications DROP COLUMN IF EXISTS email;
ALTER TABLE agency_settings DROP COLUMN IF EXISTS welcome_pack_days;
ALTER TABLE agency_settings DROP COLUMN IF EXISTS welcome_pack_count;
ALTER TABLE agency_settings DROP COLUMN IF EXISTS invite_other_agency;
ALTER TABLE agency_settings DROP COLUMN IF EXISTS self_create_mode;
DROP INDEX IF EXISTS idx_agencies_invite_code;
ALTER TABLE agencies DROP COLUMN IF EXISTS created_via;
ALTER TABLE agencies DROP COLUMN IF EXISTS invite_code;
ALTER TABLE agencies DROP COLUMN IF EXISTS country_code;
ALTER TABLE agencies DROP COLUMN IF EXISTS contact_email;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM contract_templates WHERE kind = 'invite') THEN
    ALTER TABLE contract_templates DROP CONSTRAINT IF EXISTS contract_templates_kind_check;
    ALTER TABLE contract_templates ADD CONSTRAINT contract_templates_kind_check
      CHECK (kind IN ('broadcaster', 'agency', 'dealer', 'general'));
    DROP SEQUENCE IF EXISTS contract_no_invite;
  END IF;
  -- İngilizce metin yalnız yerleşik sürüm hiç yayımlanmadıysa kaldırılır (yayımlanmış metin değiştirilemez).
  IF NOT EXISTS (SELECT 1 FROM contract_templates WHERE builtin) THEN
    ALTER TABLE contract_templates DROP COLUMN IF EXISTS builtin;
    ALTER TABLE contract_templates DROP COLUMN IF EXISTS body_en;
    ALTER TABLE contract_templates DROP COLUMN IF EXISTS title_en;
  END IF;
END $$;
DELETE FROM schema_migrations WHERE version = '175';
COMMIT;
