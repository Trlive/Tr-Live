-- Migration 171'i geri alır (Yayıncı Güvenliği). Yayıncıların hakkı, bakiyesi ve ajansı etkilenmez.
-- DİKKAT: sahiplik, cihaz ve olay geçmişi SİLİNİR. Yalnız denetimi durdurmak için bu betik GEREKMEZ:
--   UPDATE publisher_guard_settings SET mode = 'off';   (ya da panel → Yayıncı Güvenliği → Kapalı)
-- Önce yedek alın.
BEGIN;
DROP TRIGGER IF EXISTS trg_broadcasters_publisher_guard ON broadcasters;
DROP FUNCTION IF EXISTS broadcasters_publisher_guard();
DROP TABLE IF EXISTS publisher_challenges, publisher_security_events, publisher_requests, publisher_identity_claims, publisher_devices, publisher_accounts, publisher_guard_settings;
DROP FUNCTION IF EXISTS publisher_history_guard();
ALTER TABLE users DROP COLUMN IF EXISTS publisher_restricted_until;
ALTER TABLE user_sessions DROP COLUMN IF EXISTS device_ref;
DELETE FROM email_codes WHERE purpose = 'device';
ALTER TABLE email_codes DROP CONSTRAINT IF EXISTS email_codes_purpose_check;
ALTER TABLE email_codes ADD CONSTRAINT email_codes_purpose_check CHECK (purpose IN ('verify', 'reset'));
DELETE FROM schema_migrations WHERE version = '171';
COMMIT;
