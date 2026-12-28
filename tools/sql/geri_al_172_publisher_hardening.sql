-- Migration 172'yi geri alır (Yayıncı Güvenliği sertleştirmesi). Yayıncı, telefon, kişi ve olay kayıtları DURUR; hak ve bakiye değişmez.
-- Sunucu kodu da 2.197.0'a dönmelidir (yeni kod bu sütunları okur). Yalnız denetimi durdurmak için bu betik GEREKMEZ: panel → Kapalı.
BEGIN;
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['publisher_accounts', 'publisher_devices', 'publisher_identity_claims', 'publisher_requests'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_publisher_no_truncate ON %I', t);
  END LOOP;
END $$;
DROP TRIGGER IF EXISTS trg_publisher_keep ON publisher_identity_claims;
DROP TRIGGER IF EXISTS trg_publisher_keep ON publisher_requests;
DROP TRIGGER IF EXISTS trg_publisher_devices_fixed ON publisher_devices;
CREATE OR REPLACE FUNCTION broadcasters_publisher_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'approved' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'approved')
     AND EXISTS (SELECT 1 FROM publisher_guard_settings WHERE id = 1 AND mode = 'enforce')
     AND NOT EXISTS (SELECT 1 FROM publisher_accounts WHERE user_id = NEW.user_id AND status = 'active') THEN
    RAISE EXCEPTION 'publisher_guard: sahiplik kaydı olmayan hesap yayıncı yapılamaz' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_broadcasters_publisher_guard ON broadcasters;
CREATE TRIGGER trg_broadcasters_publisher_guard BEFORE INSERT OR UPDATE OF status ON broadcasters FOR EACH ROW EXECUTE FUNCTION broadcasters_publisher_guard();
ALTER TABLE publisher_challenges DROP COLUMN IF EXISTS purpose;
ALTER TABLE publisher_guard_settings DROP COLUMN IF EXISTS pilot_user_ids;
DELETE FROM schema_migrations WHERE version = '172';
COMMIT;
