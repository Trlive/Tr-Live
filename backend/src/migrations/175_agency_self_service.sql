-- 2.199.0 — Ajans, yayıncı ve sözleşme düzeni (sahibin gönderdiği örnek ekranlar).
--
--  1) Kullanıcı ajansını uygulamadan kendisi kurar (ad, e-posta, ülke, davet kodu). Panelden "otomatik / onaylı / kapalı" seçilir.
--  2) Her ajansın 6 karakterlik davet kodu vardır (Davet Merkezi). 8 haneli ajans kodu aynen durur.
--  3) Yayıncı daveti 7 gün geçerlidir; süresi dolan davet 'expired' olur (davet geçmişinde görünür).
--  4) Sözleşme metinleri uygulamayla birlikte gelir (Türkçe + İngilizce) ve sunucu açılışında yayımlanır. Yayımlanmış metinler ve
--     kabul kayıtları yine değiştirilemez (migration 119 tetikleyicileri). Yeni tür: Davet Merkezi sözleşmesi ('invite').
--  5) Yeni ajansa süreli eşyalardan oluşan hoş geldin paketleri (Coin içermez).
--  5b) "Yeni Yayıncı Alımı" görevi: ayda bir, yeni yayıncı getiren ajans sahibine süreli çerçeve ve giriş efekti (Coin içermez).
--  5c) Asistan payı üst sınırı %50 → %75 (davet ekranındaki seçenekler %0 / %25 / %50 / %75 / diğer). Pay ajans sahibinin kendi
--      priminden çıkar: TR Live'ın ödediği toplam ve var olan asistanların oranı değişmez. Sınır panelden değiştirilir.
--  6) Web yükleme: kullanıcı ID'sini yazar, 6 haneli kod uygulamadaki TR Live Ekibi sohbetine düşer (kod yalnız özet olarak saklanır).
--
-- Mevcut hiçbir satır silinmez; hiçbir bakiye, maaş ve prim oranı değişmez. Geri alma: tools/sql/geri_al_175_agency_self_service.sql

-- ---------------------------------------------------------------- 1) + 2) Ajans
ALTER TABLE agencies ADD COLUMN IF NOT EXISTS contact_email VARCHAR(120);
ALTER TABLE agencies ADD COLUMN IF NOT EXISTS country_code VARCHAR(2);
ALTER TABLE agencies ADD COLUMN IF NOT EXISTS invite_code VARCHAR(6);
ALTER TABLE agencies ADD COLUMN IF NOT EXISTS created_via VARCHAR(10) NOT NULL DEFAULT 'admin';
ALTER TABLE agencies DROP CONSTRAINT IF EXISTS agencies_country_code_check;
ALTER TABLE agencies ADD CONSTRAINT agencies_country_code_check CHECK (country_code IS NULL OR country_code ~ '^[A-Z]{2}$');
ALTER TABLE agencies DROP CONSTRAINT IF EXISTS agencies_invite_code_check;
ALTER TABLE agencies ADD CONSTRAINT agencies_invite_code_check CHECK (invite_code IS NULL OR invite_code ~ '^[A-Z0-9]{6}$');
ALTER TABLE agencies DROP CONSTRAINT IF EXISTS agencies_created_via_check;
ALTER TABLE agencies ADD CONSTRAINT agencies_created_via_check CHECK (created_via IN ('admin', 'self', 'referral'));
CREATE UNIQUE INDEX IF NOT EXISTS idx_agencies_invite_code ON agencies(invite_code) WHERE invite_code IS NOT NULL;

ALTER TABLE agency_settings ADD COLUMN IF NOT EXISTS self_create_mode VARCHAR(10) NOT NULL DEFAULT 'auto';
ALTER TABLE agency_settings ADD COLUMN IF NOT EXISTS invite_other_agency BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE agency_settings ADD COLUMN IF NOT EXISTS welcome_pack_count INTEGER NOT NULL DEFAULT 20;
ALTER TABLE agency_settings ADD COLUMN IF NOT EXISTS welcome_pack_days INTEGER NOT NULL DEFAULT 7;
ALTER TABLE agency_settings DROP CONSTRAINT IF EXISTS agency_settings_self_create_mode_check;
ALTER TABLE agency_settings ADD CONSTRAINT agency_settings_self_create_mode_check CHECK (self_create_mode IN ('auto', 'review', 'off'));
ALTER TABLE agency_settings DROP CONSTRAINT IF EXISTS agency_settings_welcome_pack_check;
ALTER TABLE agency_settings ADD CONSTRAINT agency_settings_welcome_pack_check
  CHECK (welcome_pack_count BETWEEN 0 AND 200 AND welcome_pack_days BETWEEN 1 AND 30);

-- Onaylı kurulumda (self_create_mode = 'review') kullanıcının yazdığı bilgiler başvuruda durur.
ALTER TABLE agency_applications ADD COLUMN IF NOT EXISTS email VARCHAR(120);
ALTER TABLE agency_applications ADD COLUMN IF NOT EXISTS country_code VARCHAR(2);
ALTER TABLE agency_applications ADD COLUMN IF NOT EXISTS source VARCHAR(10) NOT NULL DEFAULT 'referral';
ALTER TABLE agency_applications DROP CONSTRAINT IF EXISTS agency_applications_source_check;
ALTER TABLE agency_applications ADD CONSTRAINT agency_applications_source_check CHECK (source IN ('referral', 'self'));

-- ---------------------------------------------------------------- 3) Yayıncı daveti
ALTER TABLE agency_requests DROP CONSTRAINT IF EXISTS agency_requests_status_check;
ALTER TABLE agency_requests ADD CONSTRAINT agency_requests_status_check
  CHECK (status IN ('pending', 'accepted', 'rejected', 'cancelled', 'expired'));
CREATE INDEX IF NOT EXISTS idx_agency_requests_agency ON agency_requests(agency_id, created_at DESC);

-- ---------------------------------------------------------------- 4) Sözleşme metinleri
ALTER TABLE contract_templates ADD COLUMN IF NOT EXISTS title_en TEXT;
ALTER TABLE contract_templates ADD COLUMN IF NOT EXISTS body_en TEXT;
ALTER TABLE contract_templates ADD COLUMN IF NOT EXISTS builtin BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE contract_templates DROP CONSTRAINT IF EXISTS contract_templates_kind_check;
ALTER TABLE contract_templates ADD CONSTRAINT contract_templates_kind_check
  CHECK (kind IN ('broadcaster', 'agency', 'dealer', 'general', 'invite'));
-- Davet Merkezi sözleşmesinin okunabilir numarası: DVT-000001.
CREATE SEQUENCE IF NOT EXISTS contract_no_invite;

-- ---------------------------------------------------------------- 5) Hoş geldin paketleri
CREATE TABLE IF NOT EXISTS agency_welcome_packs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id UUID NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sent_by UUID REFERENCES users(id) ON DELETE SET NULL,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,   -- verilen mağaza eşyaları (ad, kategori); yalnız süreli süs eşyası
  days INTEGER NOT NULL CHECK (days BETWEEN 1 AND 30),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (agency_id, user_id)                 -- aynı kişiye aynı ajanstan bir kez
);
CREATE INDEX IF NOT EXISTS idx_agency_welcome_packs_user ON agency_welcome_packs(user_id);

CREATE TABLE IF NOT EXISTS agency_task_rewards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id UUID NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
  period_key VARCHAR(20) NOT NULL,
  task VARCHAR(20) NOT NULL,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,   -- verilen mağaza eşyaları; yalnız süreli süs eşyası
  days INTEGER NOT NULL CHECK (days BETWEEN 1 AND 30),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (agency_id, period_key, task)        -- dönemde bir kez
);

ALTER TABLE agency_settings ALTER COLUMN max_assistant_bps SET DEFAULT 7500;
UPDATE agency_settings SET max_assistant_bps = 7500 WHERE max_assistant_bps = 5000;

-- ---------------------------------------------------------------- 6) Web yükleme girişi
CREATE TABLE IF NOT EXISTS web_pay_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,                    -- kodun kendisi saklanmaz
  attempts INTEGER NOT NULL DEFAULT 0,
  ip TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_web_pay_codes_user ON web_pay_codes(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS web_pay_sessions (
  token_hash TEXT PRIMARY KEY,                -- oturum anahtarının özeti (anahtar yalnız tarayıcıda)
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ip TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_web_pay_sessions_user ON web_pay_sessions(user_id);
