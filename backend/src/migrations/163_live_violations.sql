-- Canlı yayın ihlalleri ve kademeli yayın yasağı (2.186.0).
-- Kaynaklar: yapay zekâ (yayından alınan karelerde çıplaklık), izleyici şikâyeti (moderatör kararı) ve moderatör.
-- Ceza merdiveni kodda: backend/src/modules/moderation/live_moderation.rules.js (son 30 gündeki puana göre
-- uyarı → 1 saat → 24 saat → 7 gün → 30 gün). Kareler saklanmaz; yalnız puanlar yazılır.
-- users.live_banned_until: bu tarihe kadar mikrofon/kamera açamaz ve oda açamaz (dinleyebilir).
-- Geri alma: tools/sql/geri_al_163_live_violations.sql
ALTER TABLE users ADD COLUMN IF NOT EXISTS live_banned_until TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS live_violations (
  id          BIGSERIAL PRIMARY KEY,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  room_id     UUID REFERENCES rooms(id) ON DELETE SET NULL,
  category    TEXT NOT NULL CHECK (category IN ('nudity', 'sexual', 'underage', 'drugs', 'weapon', 'violence',
                                                'smoking', 'alcohol', 'suggestive', 'other')),
  source      TEXT NOT NULL CHECK (source IN ('ai', 'report', 'moderator')),
  points      SMALLINT NOT NULL DEFAULT 0,
  action      TEXT NOT NULL CHECK (action IN ('warning', 'ban')),
  ban_minutes INTEGER,
  ban_until   TIMESTAMPTZ,
  scores      JSONB,
  report_id   UUID,
  note        TEXT,
  created_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  revoked_at  TIMESTAMPTZ,
  revoked_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_live_violations_user ON live_violations(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_live_violations_created ON live_violations(created_at DESC);
