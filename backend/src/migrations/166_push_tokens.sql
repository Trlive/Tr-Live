-- Uygulama kapalıyken telefon bildirimi (FCM) jetonları (2.190.0).
-- Jeton cihaz oturumuna bağlıdır: oturum kapanınca (çıkış, uzaktan kapatma) gönderim durur; hesap ya da oturum silinirse satır da silinir.
-- Geri alma: tools/sql/geri_al_166_push_tokens.sql
CREATE TABLE IF NOT EXISTS push_tokens (
  token      TEXT PRIMARY KEY CHECK (length(token) BETWEEN 20 AND 4096),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id UUID NOT NULL REFERENCES user_sessions(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_push_tokens_user ON push_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_push_tokens_session ON push_tokens(session_id);
