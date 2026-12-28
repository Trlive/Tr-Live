-- Yayıncı Güvenliği — sertleştirme. Yalnız EKLEME: hiçbir yayıncının hakkı, bakiyesi, ajansı, telefonu ya da kipi değişmez.
-- pilot_user_ids : 'observe' kipinde yalnız bu hesaplar için engelleme çalışır (gerçek telefon denemesi; başka kimse etkilenmez).
-- purpose        : Google belgesi hangi iş için istendi. Başka iş için alınmış belge geçmez.
ALTER TABLE publisher_guard_settings ADD COLUMN IF NOT EXISTS pilot_user_ids UUID[] NOT NULL DEFAULT '{}';
ALTER TABLE publisher_challenges ADD COLUMN IF NOT EXISTS purpose VARCHAR(20);

-- Satır tetikleyicisi TRUNCATE'te çalışmaz: geçmiş toplu da silinemez. Kişi kaydı ve kararlar da silinmez.
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['publisher_accounts', 'publisher_devices', 'publisher_identity_claims', 'publisher_requests'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_publisher_no_truncate ON %I', t);
    EXECUTE format('CREATE TRIGGER trg_publisher_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION publisher_history_guard()', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['publisher_identity_claims', 'publisher_requests'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_publisher_keep ON %I', t);
    EXECUTE format('CREATE TRIGGER trg_publisher_keep BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION publisher_history_guard()', t);
  END LOOP;
END $$;

-- Telefon satırının kimin ve hangi telefonun olduğu sonradan değişmez; bırakılan bağ yeniden canlandırılmaz (yeni satır yazılır).
DROP TRIGGER IF EXISTS trg_publisher_devices_fixed ON publisher_devices;
CREATE TRIGGER trg_publisher_devices_fixed BEFORE UPDATE ON publisher_devices FOR EACH ROW
  WHEN (NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.device_ref IS DISTINCT FROM OLD.device_ref
     OR NEW.first_claimed_at IS DISTINCT FROM OLD.first_claimed_at OR (OLD.status = 'released' AND NEW.status <> 'released'))
  EXECUTE FUNCTION publisher_history_guard();

-- Onaylı yayıncı satırı başka hesaba taşınarak da kapı atlanamaz.
CREATE OR REPLACE FUNCTION broadcasters_publisher_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'approved' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'approved' OR NEW.user_id IS DISTINCT FROM OLD.user_id)
     AND EXISTS (SELECT 1 FROM publisher_guard_settings WHERE id = 1 AND mode = 'enforce')
     AND NOT EXISTS (SELECT 1 FROM publisher_accounts WHERE user_id = NEW.user_id AND status = 'active') THEN
    RAISE EXCEPTION 'publisher_guard: sahiplik kaydı olmayan hesap yayıncı yapılamaz' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_broadcasters_publisher_guard ON broadcasters;
CREATE TRIGGER trg_broadcasters_publisher_guard BEFORE INSERT OR UPDATE OF status, user_id ON broadcasters FOR EACH ROW EXECUTE FUNCTION broadcasters_publisher_guard();
