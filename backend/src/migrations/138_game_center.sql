-- 138: Game Center — merkezi oyun kataloğu, sürümler, oturumlar (lobi / oda), tek kullanımlık açılış biletleri,
-- olay ve güvenlik kayıtları, favoriler.
--
-- YALNIZ YENİ TABLO EKLER. Mevcut hiçbir tablo, satır ya da mali kayıt değiştirilmez/silinmez.
-- Coin hareketi bu tablolarda TUTULMAZ: giriş ücreti, iade ve ödül mevcut tek yetkili etkinlik Coin servisi
-- (activity_coins.applyOn → users.coins + activity_ledger + financial_audit_logs) üzerinden yazılır; burada yalnız o
-- işlemlerin oturuma bağlanması (gc_session_players.paid / payout) durur. Mutabakat activity_ledger'ı zaten kapsar.
-- Sağlayıcı gizli anahtarı veritabanında TUTULMAZ: yalnız anahtarı taşıyan ortam değişkeninin ADI saklanır.

CREATE TABLE IF NOT EXISTS gc_providers (
  id          TEXT PRIMARY KEY CHECK (id ~ '^[a-z0-9_-]{2,40}$'),
  name        VARCHAR(80) NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('internal_room', 'internal_html5', 'external')),
  secret_env  TEXT CHECK (secret_env IS NULL OR secret_env ~ '^GC_[A-Z0-9_]{2,60}$'),
  enabled     BOOLEAN NOT NULL DEFAULT TRUE,
  note        TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO gc_providers(id, name, kind) VALUES
  ('trlive_room', 'TR Live oda oyunları (Ludo, TEK)', 'internal_room'),
  ('trlive_html5', 'TR Live HTML5 oyunları', 'internal_html5')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS gc_categories (
  id          TEXT PRIMARY KEY CHECK (id ~ '^[a-z0-9_-]{2,30}$'),
  name        VARCHAR(40) NOT NULL,
  sort_order  INT NOT NULL DEFAULT 0,
  enabled     BOOLEAN NOT NULL DEFAULT TRUE
);
INSERT INTO gc_categories(id, name, sort_order) VALUES
  ('board', 'Masa oyunları', 10), ('card', 'Kart oyunları', 20), ('social', 'Oda içi sosyal', 30),
  ('skill', 'Beceri', 40), ('casual', 'Gündelik', 50), ('multiplayer', 'Çok oyunculu', 60)
ON CONFLICT (id) DO NOTHING;

-- Katalog satırı = DÜZENLENEN taslak. Kullanıcıya her zaman YAYINLANMIŞ sürümün anlık görüntüsü (gc_game_versions)
-- gösterilir; taslaktaki değişiklik yeniden yayınlanana kadar canlıya çıkmaz.
CREATE TABLE IF NOT EXISTS gc_games (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug              TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{2,40}$'),
  provider_id       TEXT NOT NULL REFERENCES gc_providers(id),
  engine            TEXT NOT NULL CHECK (engine ~ '^[a-z0-9_-]{2,30}$'),   -- ludo | tek | html5 | sağlayıcının adı
  title             VARCHAR(60) NOT NULL,
  subtitle          VARCHAR(120) NOT NULL DEFAULT '',
  description       TEXT NOT NULL DEFAULT '',
  icon_url          TEXT NOT NULL DEFAULT '',
  cover_url         TEXT NOT NULL DEFAULT '',
  category_id       TEXT NOT NULL REFERENCES gc_categories(id),
  tags              TEXT[] NOT NULL DEFAULT '{}',                       -- new | popular | recommended
  entry_url         TEXT NOT NULL DEFAULT '',                           -- HTML5 / sağlayıcı açılış adresi (https)
  allowed_origins   TEXT[] NOT NULL DEFAULT '{}',                       -- WebView'in bu oyun için gidebileceği kökenler
  open_mode         TEXT NOT NULL DEFAULT 'overlay' CHECK (open_mode IN ('overlay', 'full')),
  orientation       TEXT NOT NULL DEFAULT 'portrait' CHECK (orientation IN ('portrait', 'landscape', 'any')),
  play_modes        TEXT[] NOT NULL DEFAULT '{room}',                   -- room | lobby | solo
  min_players       INT NOT NULL DEFAULT 1 CHECK (min_players BETWEEN 1 AND 50),
  max_players       INT NOT NULL DEFAULT 1 CHECK (max_players BETWEEN 1 AND 50),
  mechanic          TEXT NOT NULL DEFAULT 'skill' CHECK (mechanic IN ('skill', 'mixed', 'chance')),
  economy           TEXT NOT NULL DEFAULT 'free' CHECK (economy IN ('free', 'fee', 'pool')),
  entry_options     BIGINT[] NOT NULL DEFAULT '{}',                     -- izin verilen giriş Coin tutarları
  house_fee_bps     INT NOT NULL DEFAULT 0 CHECK (house_fee_bps BETWEEN 0 AND 3000),
  payout_bps        INT[] NOT NULL DEFAULT '{10000}',                   -- sıraya göre havuz payı (toplam 10000)
  result_source     TEXT NOT NULL DEFAULT 'none' CHECK (result_source IN ('engine', 'provider_signed', 'none')),
  max_minutes       INT NOT NULL DEFAULT 30 CHECK (max_minutes BETWEEN 1 AND 240),
  min_app_version   TEXT NOT NULL DEFAULT '',
  countries         TEXT[] NOT NULL DEFAULT '{}',                       -- boş = her ülke
  langs             TEXT[] NOT NULL DEFAULT '{}',
  platforms         TEXT[] NOT NULL DEFAULT '{}',                       -- android | ios ; boş = hepsi
  sort_order        INT NOT NULL DEFAULT 0,
  featured          BOOLEAN NOT NULL DEFAULT FALSE,
  status            TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'test', 'published', 'disabled')),
  test_user_ids     UUID[] NOT NULL DEFAULT '{}',
  compliance        JSONB NOT NULL DEFAULT '{}'::jsonb,                 -- owner'ın hukuk/mağaza uygunluk kaydı
  revision          INT NOT NULL DEFAULT 1,
  published_version INT,
  created_by        UUID REFERENCES users(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (max_players >= min_players)
);
CREATE INDEX IF NOT EXISTS idx_gc_games_status ON gc_games(status, sort_order);

CREATE TABLE IF NOT EXISTS gc_game_versions (
  game_id       UUID NOT NULL REFERENCES gc_games(id) ON DELETE RESTRICT,
  version       INT NOT NULL,
  snapshot      JSONB NOT NULL,
  published_by  UUID REFERENCES users(id),
  published_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (game_id, version)
);

-- Oturum: oda içi masa, lobi eşleşmesi ya da tek kişilik oyun. Coin tutarları bilgi amaçlıdır; asıl hareket
-- activity_ledger'dadır (activity = 'game_center', tx_id = <oturum>:<tür>:<kullanıcı>:<deneme>).
CREATE TABLE IF NOT EXISTS gc_sessions (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id        UUID NOT NULL REFERENCES gc_games(id) ON DELETE RESTRICT,
  game_version   INT NOT NULL,
  mode           TEXT NOT NULL CHECK (mode IN ('room', 'lobby', 'solo')),
  room_id        UUID REFERENCES rooms(id) ON DELETE SET NULL,
  host_id        UUID NOT NULL REFERENCES users(id),
  status         TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'playing', 'settling', 'finished', 'cancelled')),
  entry_coins    BIGINT NOT NULL DEFAULT 0 CHECK (entry_coins >= 0),
  economy        TEXT NOT NULL CHECK (economy IN ('free', 'fee', 'pool')),
  house_fee_bps  INT NOT NULL DEFAULT 0,
  payout_bps     INT[] NOT NULL DEFAULT '{10000}',
  result_source  TEXT NOT NULL,
  min_players    INT NOT NULL,
  max_players    INT NOT NULL,
  engine_ref     UUID,                                                   -- room_games.id (Ludo/TEK motoru)
  result         JSONB,
  cancel_reason  TEXT,
  expires_at     TIMESTAMPTZ NOT NULL,                                   -- bekleme / oynama üst süresi
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at     TIMESTAMPTZ,
  ended_at       TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_gc_sessions_open ON gc_sessions(status, expires_at) WHERE status IN ('waiting', 'playing', 'settling');
CREATE INDEX IF NOT EXISTS idx_gc_sessions_room ON gc_sessions(room_id) WHERE status IN ('waiting', 'playing');
CREATE INDEX IF NOT EXISTS idx_gc_sessions_game ON gc_sessions(game_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gc_sessions_engine ON gc_sessions(engine_ref) WHERE engine_ref IS NOT NULL;
-- Odada aynı anda tek açık Game Center masası.
CREATE UNIQUE INDEX IF NOT EXISTS uq_gc_sessions_room_open ON gc_sessions(room_id) WHERE room_id IS NOT NULL AND status IN ('waiting', 'playing', 'settling');

CREATE TABLE IF NOT EXISTS gc_session_players (
  session_id   UUID NOT NULL REFERENCES gc_sessions(id) ON DELETE RESTRICT,
  user_id      UUID NOT NULL REFERENCES users(id),
  seat         INT NOT NULL,
  pid          TEXT NOT NULL,                                            -- sağlayıcıya giden takma kimlik
  attempt      INT NOT NULL DEFAULT 1,                                   -- çıkıp yeniden katılma sayacı (işlem kimliğinde)
  paid         BIGINT NOT NULL DEFAULT 0,
  refunded     BIGINT NOT NULL DEFAULT 0,
  payout       BIGINT NOT NULL DEFAULT 0,
  rank         INT,
  joined_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  left_at      TIMESTAMPTZ,
  PRIMARY KEY (session_id, user_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gc_session_players_pid ON gc_session_players(session_id, pid);
CREATE INDEX IF NOT EXISTS idx_gc_session_players_user ON gc_session_players(user_id, joined_at DESC);

-- Tek kullanımlık açılış kodu: yalnız ÖZETİ saklanır; 60 sn geçerli; used_at dolunca bir daha kullanılamaz.
CREATE TABLE IF NOT EXISTS gc_launch_tickets (
  code_hash   TEXT PRIMARY KEY,
  session_id  UUID NOT NULL REFERENCES gc_sessions(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES users(id),
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_gc_launch_tickets_exp ON gc_launch_tickets(expires_at);

-- Olay, hata ve güvenlik kayıtları. event_key doluysa (sağlayıcı olay kimliği) aynı olay iki kez yazılmaz.
CREATE TABLE IF NOT EXISTS gc_events (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  game_id     UUID REFERENCES gc_games(id) ON DELETE SET NULL,
  session_id  UUID REFERENCES gc_sessions(id) ON DELETE SET NULL,
  user_id     UUID REFERENCES users(id) ON DELETE SET NULL,
  source      TEXT NOT NULL CHECK (source IN ('client', 'provider', 'server', 'security')),
  type        TEXT NOT NULL CHECK (type ~ '^[a-z0-9_.-]{2,40}$'),
  event_key   TEXT,
  payload     JSONB,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gc_events_key ON gc_events(game_id, source, event_key) WHERE event_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_gc_events_game ON gc_events(game_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_gc_events_source ON gc_events(source, created_at DESC);

CREATE TABLE IF NOT EXISTS gc_favorites (
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_id     UUID NOT NULL REFERENCES gc_games(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, game_id)
);

COMMENT ON TABLE gc_sessions IS 'Game Center oturumları. Coin hareketi burada değil, activity_ledger''da (activity=game_center).';

-- Uygulamadaki Game Center girişi bu bayrağa bağlıdır; KAPALI eklenir (kimseye görünmez). Açmak panelden yapılır
-- (önce test kullanıcıları listesiyle). Bayrak kapalıyken /api/game-center uçları 404 döner.
INSERT INTO feature_flags(key, description, enabled, rollout_percent) VALUES
  ('game_center', 'Game Center (oyun merkezi) girişi ve uçları — önce test kullanıcılarıyla açın', false, 0)
ON CONFLICT (key) DO NOTHING;
