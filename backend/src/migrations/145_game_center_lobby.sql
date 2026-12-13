-- 145: Game Center ortak lobi ve yönetim alanları.
--
--   * Oyuncu hazır durumu (gc_session_players.ready_at) ve masa sahibinin çıkardığı oyuncu (kicked_at).
--   * Sunucu geri sayımı (gc_sessions.starts_at) ve durum sürümü (gc_sessions.rev): her oturum güncellemesinde
--     tetikleyici rev'i bir artırır. İstemci eski sürümlü bir görünümü yenisinin üzerine yazmaz; değişmemiş oturumu
--     yeniden indirmez.
--   * Kalıcı davetler (gc_invites): bekleyen / kabul / ret / süresi doldu / geri alındı.
--   * Oyun bakım modu (gc_games.maintenance): yayındaki oyun katalogda kalır ama yeni oturum açılmaz.
--   * Sağlayıcı sözleşmesi alanları: sağlık adresi ve durumu, sözleşme sürümü, oyunun sağlayıcıdaki kimliği.
--
-- YALNIZ EKLEME YAPAR: mevcut hiçbir satır, mali kayıt ya da Coin hareketi değiştirilmez/silinmez. Sabit varsayılanlı
-- sütun eklemek (PostgreSQL 11+) tabloyu yeniden yazmaz. Geri alma: tools/sql/geri_al_145_game_center_lobby.sql

ALTER TABLE gc_session_players ADD COLUMN IF NOT EXISTS ready_at TIMESTAMPTZ;
ALTER TABLE gc_session_players ADD COLUMN IF NOT EXISTS kicked_at TIMESTAMPTZ;

ALTER TABLE gc_sessions ADD COLUMN IF NOT EXISTS rev BIGINT NOT NULL DEFAULT 0;
ALTER TABLE gc_sessions ADD COLUMN IF NOT EXISTS starts_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_gc_sessions_countdown ON gc_sessions(starts_at) WHERE starts_at IS NOT NULL AND status = 'waiting';

-- Yalnız AYNI satırı değiştirir (başka satır ya da tablo kilitlemez).
CREATE OR REPLACE FUNCTION gc_sessions_bump_rev() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.rev := OLD.rev + 1;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS trg_gc_sessions_rev ON gc_sessions;
CREATE TRIGGER trg_gc_sessions_rev BEFORE UPDATE ON gc_sessions FOR EACH ROW EXECUTE FUNCTION gc_sessions_bump_rev();

-- Davetler. Kullanıcı sütunlarında bilerek yabancı anahtar YOK: users'a yabancı anahtar, davet yazılırken kullanıcı
-- satırına KEY SHARE kilidi koyar; katılma işlemi aynı satırı FOR UPDATE ile kilitlediği için (sessions.service.js
-- lockActor) eşzamanlı davet + katılma birbirini kilitleyebilirdi. Kullanıcı kimliği sunucuda doğrulanmış olarak yazılır.
CREATE TABLE IF NOT EXISTS gc_invites (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id    UUID NOT NULL REFERENCES gc_sessions(id) ON DELETE CASCADE,
  from_user_id  UUID NOT NULL,
  to_user_id    UUID NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'expired', 'cancelled')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at    TIMESTAMPTZ NOT NULL,
  responded_at  TIMESTAMPTZ,
  CHECK (from_user_id <> to_user_id)
);
-- Aynı masaya aynı kişiye aynı anda tek bekleyen davet (tekrar davet bildirim seli üretmez).
CREATE UNIQUE INDEX IF NOT EXISTS uq_gc_invites_pending ON gc_invites(session_id, to_user_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_gc_invites_to ON gc_invites(to_user_id, created_at DESC) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_gc_invites_session ON gc_invites(session_id);

ALTER TABLE gc_games ADD COLUMN IF NOT EXISTS maintenance BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE gc_games ADD COLUMN IF NOT EXISTS maintenance_note VARCHAR(160) NOT NULL DEFAULT '';
ALTER TABLE gc_games ADD COLUMN IF NOT EXISTS external_id TEXT;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gc_games_external_id_check') THEN
    ALTER TABLE gc_games ADD CONSTRAINT gc_games_external_id_check CHECK (external_id IS NULL OR external_id ~ '^[A-Za-z0-9_.:-]{1,80}$');
  END IF;
END
$$;
CREATE UNIQUE INDEX IF NOT EXISTS uq_gc_games_external ON gc_games(provider_id, external_id) WHERE external_id IS NOT NULL;

ALTER TABLE gc_providers ADD COLUMN IF NOT EXISTS health_url TEXT;
ALTER TABLE gc_providers ADD COLUMN IF NOT EXISTS api_version TEXT NOT NULL DEFAULT '1';
ALTER TABLE gc_providers ADD COLUMN IF NOT EXISTS health_status TEXT NOT NULL DEFAULT 'unknown';
ALTER TABLE gc_providers ADD COLUMN IF NOT EXISTS health_checked_at TIMESTAMPTZ;
ALTER TABLE gc_providers ADD COLUMN IF NOT EXISTS health_detail VARCHAR(200) NOT NULL DEFAULT '';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gc_providers_health_url_check') THEN
    ALTER TABLE gc_providers ADD CONSTRAINT gc_providers_health_url_check CHECK (health_url IS NULL OR (health_url ~ '^https://\S{4,}$' AND length(health_url) <= 300));
    -- Not: PostgreSQL düzenli ifadesinde tekrar sayısı en çok 255 olabilir ({4,300} geçersiz); uzunluk ayrıca denetlenir.
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gc_providers_health_status_check') THEN
    ALTER TABLE gc_providers ADD CONSTRAINT gc_providers_health_status_check CHECK (health_status IN ('unknown', 'ok', 'degraded', 'down'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gc_providers_api_version_check') THEN
    ALTER TABLE gc_providers ADD CONSTRAINT gc_providers_api_version_check CHECK (api_version ~ '^[0-9]{1,3}$');
  END IF;
END
$$;

COMMENT ON COLUMN gc_sessions.rev IS 'Durum sürümü: her UPDATE''te tetikleyiciyle +1 (istemci sıralaması ve değişmedi yanıtı için).';
COMMENT ON COLUMN gc_sessions.starts_at IS 'Sunucu geri sayımı: bu andan sonra oturum başlatılır (bekleyen masada).';
COMMENT ON TABLE gc_invites IS 'Game Center masa davetleri. Kabul, sunucudaki katılma kurallarıyla (oda üyeliği, kapasite, Coin onayı) yapılır.';
