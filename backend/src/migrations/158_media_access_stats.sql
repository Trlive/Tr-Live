-- Korumalı medya (hediye / çerçeve / giriş efekti) indirme sayaçları: hesap × saat başına bir satır.
-- Her istek ayrı satır yazmaz (bellekte toplanır, dakikada bir eklenir). Yalnız ekleme; mevcut veriye dokunmaz.
CREATE TABLE IF NOT EXISTS media_access_stats (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  hour TIMESTAMPTZ NOT NULL,
  hits INTEGER NOT NULL DEFAULT 0 CHECK (hits >= 0),
  denied INTEGER NOT NULL DEFAULT 0 CHECK (denied >= 0),
  PRIMARY KEY (user_id, hour)
);
CREATE INDEX IF NOT EXISTS idx_media_access_stats_hour ON media_access_stats(hour);
