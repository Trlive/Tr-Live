-- Uygulama özgünlük denetimi (2.194.0): değiştirilip yeniden imzalanmış kopyayı tanımak için.
-- app_signers: gerçek uygulamanın Google Play imzası. Elle yazılmaz; Google'ın kendisi ya da işletme sahibinin Play'den kurduğu
--   uygulama bildirir (modules/system/app_check.service.js). Boşken hiçbir uygulama "değiştirilmiş" sayılmaz.
-- user_sessions.app_check: o cihazdaki uygulamanın son denetim sonucu (ok: özgün, modified: değiştirilmiş, unknown: belirsiz).
-- Geri alma: tools/sql/geri_al_169_app_check.sql
CREATE TABLE IF NOT EXISTS app_signers (
  sha256     CHAR(64) PRIMARY KEY CHECK (sha256 ~ '^[0-9A-F]{64}$'),
  source     VARCHAR(10) NOT NULL CHECK (source IN ('google', 'owner')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE user_sessions
  ADD COLUMN IF NOT EXISTS app_check VARCHAR(10),
  ADD COLUMN IF NOT EXISTS app_check_note VARCHAR(60),
  ADD COLUMN IF NOT EXISTS app_check_at TIMESTAMPTZ;
