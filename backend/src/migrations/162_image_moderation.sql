-- Görsel müstehcenlik denetimi kayıtları (2.185.0). Yalnız reddedilen denemeler ve incelemeye düşen görseller yazılır;
-- normal yüklemeler kaydedilmez. Reddedilen görselin kendisi hiçbir yerde saklanmaz (media_id/url boş).
-- İncelemedeki görsel media_files'ta meta.mod = 'pending' ile durur; onaylanınca bu işaret kalkar.
-- Geri alma: tools/sql/geri_al_162_image_moderation.sql
CREATE TABLE IF NOT EXISTS image_moderation (
  id          BIGSERIAL PRIMARY KEY,
  user_id     UUID REFERENCES users(id) ON DELETE CASCADE,
  purpose     TEXT NOT NULL,
  verdict     TEXT NOT NULL CHECK (verdict IN ('rejected', 'pending', 'approved', 'removed')),
  media_id    UUID,
  url         TEXT,
  scores      JSONB,
  reason      TEXT,
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_image_moderation_pending ON image_moderation(created_at) WHERE verdict = 'pending';
CREATE INDEX IF NOT EXISTS idx_image_moderation_user ON image_moderation(user_id, created_at DESC);
