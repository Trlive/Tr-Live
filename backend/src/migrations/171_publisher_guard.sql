-- Yayıncı Güvenliği (Publisher Guard): bir cihazda ve bir kişide tek yayıncı hesabı. Yalnız EKLEME; hiçbir yayıncının hakkı,
-- bakiyesi, ajansı ya da geçmişi değişmez. Ayar 'observe' (yalnız izle ve kaydet) ile başlar: kimse engellenmez. Engellemeyi
-- işletme sahibi panelden açar (Yayıncı Güvenliği → Uygula); önce mevcut yayıncıların kaydı (ön izlemeli) istenir.
--
-- publisher_accounts     : yayıncı sahipliği. Bir kez yazılır, SİLİNMEZ (hesap silinse, ajans değişse de kalır).
-- publisher_devices      : yayıncının cihazları. Bir cihaz en çok bir yayıncıya 'bound' olur (benzersiz indeks).
--                          device_ref, cihazın kendisi değil özetidir: uygulama kurulum kimliği ya da Android'in uygulamaya özel
--                          kimliği (ANDROID_ID). IMEI, seri no, MAC, reklam kimliği okunmaz ve tutulmaz.
-- publisher_identity_claims : doğrulanmış kişi. Kimlik numarası TUTULMAZ; yalnız anahtarlı özeti (HMAC, FIN_HASH_KEY).
-- publisher_requests     : inceleme kuyruğu (başvuru, cihaz değişikliği, itiraz, çakışma).
-- publisher_security_events : olay günlüğü. Değiştirilemez, silinemez (yönetici dahil).
-- publisher_challenges   : Google belgesini tek bir isteğe bağlayan, bir kez kullanılan değer.
CREATE TABLE IF NOT EXISTS publisher_guard_settings (
  id              SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  mode            VARCHAR(10) NOT NULL DEFAULT 'observe' CHECK (mode IN ('off', 'observe', 'enforce')),
  attestation     VARCHAR(10) NOT NULL DEFAULT 'review' CHECK (attestation IN ('off', 'review', 'required')),
  person_enabled  BOOLEAN NOT NULL DEFAULT FALSE,
  person_required BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by      UUID REFERENCES users(id),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (person_enabled OR NOT person_required)
);
INSERT INTO publisher_guard_settings(id) VALUES(1) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS publisher_accounts (
  user_id              UUID PRIMARY KEY REFERENCES users(id),
  status               VARCHAR(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  source               VARCHAR(20) NOT NULL,
  identity_fingerprint CHAR(64),
  contact_hashes       TEXT[] NOT NULL DEFAULT '{}',
  reverify_reason      VARCHAR(20),
  claimed_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at            TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_publisher_accounts_person ON publisher_accounts(identity_fingerprint) WHERE identity_fingerprint IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_publisher_accounts_contact ON publisher_accounts USING GIN (contact_hashes);

CREATE TABLE IF NOT EXISTS publisher_devices (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            UUID NOT NULL REFERENCES publisher_accounts(user_id),
  device_ref         CHAR(64) NOT NULL,
  ref_kind           VARCHAR(10) NOT NULL CHECK (ref_kind IN ('install', 'android')),
  platform           VARCHAR(10),
  label              VARCHAR(80),
  status             VARCHAR(10) NOT NULL DEFAULT 'bound' CHECK (status IN ('bound', 'conflict', 'released')),
  attestation_status VARCHAR(12) NOT NULL DEFAULT 'none' CHECK (attestation_status IN ('none', 'ok', 'unknown', 'bad')),
  source             VARCHAR(20) NOT NULL,
  first_claimed_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_verified_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  released_by        UUID REFERENCES users(id),
  released_at        TIMESTAMPTZ,
  release_reason     TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_publisher_devices_owner ON publisher_devices(device_ref) WHERE status = 'bound';
CREATE UNIQUE INDEX IF NOT EXISTS uq_publisher_devices_conflict ON publisher_devices(device_ref, user_id) WHERE status = 'conflict';
CREATE INDEX IF NOT EXISTS idx_publisher_devices_user ON publisher_devices(user_id);

CREATE TABLE IF NOT EXISTS publisher_identity_claims (
  user_id               UUID PRIMARY KEY REFERENCES users(id),
  identity_fingerprint  CHAR(64) NOT NULL,
  verification_provider VARCHAR(40) NOT NULL,
  provider_reference    VARCHAR(120),
  verification_status   VARCHAR(10) NOT NULL CHECK (verification_status IN ('verified', 'revoked')),
  verified_by           UUID REFERENCES users(id),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_publisher_identity_fp ON publisher_identity_claims(identity_fingerprint);

CREATE TABLE IF NOT EXISTS publisher_requests (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id),
  kind            VARCHAR(16) NOT NULL CHECK (kind IN ('application', 'device_transfer', 'appeal', 'conflict')),
  status          VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  risk_level      VARCHAR(10) NOT NULL DEFAULT 'high' CHECK (risk_level IN ('low', 'medium', 'high', 'confirmed')),
  reasons         TEXT[] NOT NULL DEFAULT '{}',
  old_device_refs TEXT[] NOT NULL DEFAULT '{}',
  new_device_refs TEXT[] NOT NULL DEFAULT '{}',
  device          JSONB NOT NULL DEFAULT '{}'::jsonb,
  message         TEXT,
  decided_by      UUID REFERENCES users(id),
  decision_note   TEXT,
  used_at         TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at      TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_publisher_requests_open ON publisher_requests(user_id, kind) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_publisher_requests_list ON publisher_requests(status, created_at DESC);

CREATE TABLE IF NOT EXISTS publisher_security_events (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     UUID REFERENCES users(id),
  actor_id    UUID REFERENCES users(id),
  event_type  VARCHAR(40) NOT NULL,
  risk_level  VARCHAR(10) NOT NULL DEFAULT 'low',
  device_ref  CHAR(64),
  details     JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_publisher_events_user ON publisher_security_events(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_publisher_events_time ON publisher_security_events(created_at DESC);

CREATE TABLE IF NOT EXISTS publisher_challenges (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id),
  secret      VARCHAR(64) NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_publisher_challenges_expiry ON publisher_challenges(expires_at);

ALTER TABLE users ADD COLUMN IF NOT EXISTS publisher_restricted_until TIMESTAMPTZ;
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS device_ref CHAR(64);

ALTER TABLE email_codes DROP CONSTRAINT IF EXISTS email_codes_purpose_check;
ALTER TABLE email_codes ADD CONSTRAINT email_codes_purpose_check CHECK (purpose IN ('verify', 'reset', 'device'));

-- Geçmiş silinemez: sahiplik ve cihaz satırı silinmez, olay günlüğü hiç değişmez.
CREATE OR REPLACE FUNCTION publisher_history_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'publisher_history: % üzerinde % yapılamaz', TG_TABLE_NAME, TG_OP USING ERRCODE = 'P0001';
END $$;
DROP TRIGGER IF EXISTS trg_publisher_events_immutable ON publisher_security_events;
CREATE TRIGGER trg_publisher_events_immutable BEFORE UPDATE OR DELETE ON publisher_security_events FOR EACH ROW EXECUTE FUNCTION publisher_history_guard();
DROP TRIGGER IF EXISTS trg_publisher_events_truncate ON publisher_security_events;
CREATE TRIGGER trg_publisher_events_truncate BEFORE TRUNCATE ON publisher_security_events FOR EACH STATEMENT EXECUTE FUNCTION publisher_history_guard();
DROP TRIGGER IF EXISTS trg_publisher_accounts_keep ON publisher_accounts;
CREATE TRIGGER trg_publisher_accounts_keep BEFORE DELETE ON publisher_accounts FOR EACH ROW EXECUTE FUNCTION publisher_history_guard();
DROP TRIGGER IF EXISTS trg_publisher_devices_keep ON publisher_devices;
CREATE TRIGGER trg_publisher_devices_keep BEFORE DELETE ON publisher_devices FOR EACH ROW EXECUTE FUNCTION publisher_history_guard();

-- Son kapı: hangi koddan ya da elle SQL'den gelirse gelsin, 'enforce' açıkken sahiplik kaydı olmayan hesap yayıncı OLAMAZ.
-- Zaten onaylı olan yayıncının satırı (ajans değişikliği, sözleşme kademesi) bu denetime girmez.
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
