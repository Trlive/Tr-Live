-- Oda içi Roket Patlaması: odaya gönderilen hediyeler roketin yakıtını doldurur; hedefe ulaşan roket patlar,
-- katkı verenlere ÖDÜL (mağaza eşyası, süreli) verilir. Roket Coin üretmez ve bakiye değiştirmez: ödüller yalnız
-- mağaza eşyasıdır (Coin ödülü bilerek yoktur; Coin üretimi yalnız owner'a aittir).
-- Rozet sistemi bu sürümde YOK (ayrı karar).
-- Geri alma: tools/sql/geri_al_141_room_rocket.sql

-- Seviye hedefleri (yakıt = hediyenin kredi değeri). Panelden değiştirilebilir.
CREATE TABLE IF NOT EXISTS rocket_levels(
  level SMALLINT PRIMARY KEY CHECK (level BETWEEN 1 AND 5),
  target BIGINT NOT NULL CHECK (target > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO rocket_levels(level, target) VALUES (1, 1000000), (2, 1500000), (3, 4000000), (4, 9000000), (5, 10000000)
ON CONFLICT (level) DO NOTHING;

-- Ödüller: mağaza eşyası + gün. slot 'mvp' = en çok katkı veren, 'pool' = havuz (ilk 3'e kesin, diğerlerine rastgele).
-- Panel boş bırakılırsa roket yine patlar ve duyurulur, yalnız ödül verilmez.
CREATE TABLE IF NOT EXISTS rocket_rewards(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  level SMALLINT NOT NULL CHECK (level BETWEEN 1 AND 5),
  slot VARCHAR(8) NOT NULL CHECK (slot IN ('mvp', 'pool')),
  store_item_id UUID NOT NULL REFERENCES store_items(id) ON DELETE CASCADE,
  days INT NOT NULL CHECK (days BETWEEN 1 AND 365),
  sort_order INT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_rocket_rewards_level ON rocket_rewards(level, slot, sort_order);

-- Oda başına güncel tur durumu. round_start: 12 saatlik turun başı (01:00 / 13:00 GMT+0).
CREATE TABLE IF NOT EXISTS rocket_state(
  room_id UUID PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE,
  round_start TIMESTAMPTZ NOT NULL,
  level SMALLINT NOT NULL DEFAULT 1 CHECK (level BETWEEN 1 AND 6), -- 6 = tur tamamlandı (5 seviye de patladı)
  fuel BIGINT NOT NULL DEFAULT 0 CHECK (fuel >= 0),
  buff_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Seviye başına kullanıcı katkısı (MVP ve ödül sırası bundan çıkar).
CREATE TABLE IF NOT EXISTS rocket_contrib(
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  round_start TIMESTAMPTZ NOT NULL,
  level SMALLINT NOT NULL,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  fuel BIGINT NOT NULL DEFAULT 0 CHECK (fuel >= 0),
  PRIMARY KEY (room_id, round_start, level, user_id)
);

-- Her hediye işlemi bir kez sayılır (tekrar gönderim / yeniden deneme çift yakıt eklemez).
CREATE TABLE IF NOT EXISTS rocket_fuel_log(
  tx_id UUID PRIMARY KEY,
  room_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_rocket_fuel_log_created ON rocket_fuel_log(created_at);

-- Patlama kaydı ve verilen ödüller (denetim).
CREATE TABLE IF NOT EXISTS rocket_explosions(
  id BIGSERIAL PRIMARY KEY,
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  round_start TIMESTAMPTZ NOT NULL,
  level SMALLINT NOT NULL,
  exploded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  mvp_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  total_fuel BIGINT NOT NULL,
  grants JSONB NOT NULL DEFAULT '[]',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (room_id, round_start, level)
);
CREATE INDEX IF NOT EXISTS idx_rocket_explosions_created ON rocket_explosions(created_at DESC);

-- ACİL KAPATMA düğmesi (yalnız sunucu okur): Panel → Özellik Bayrakları → room_rocket kapatılınca hediyeler yakıt
-- eklemez, uçlar "kapalı" döner. Varsayılan AÇIK. Satır varsa dokunulmaz.
INSERT INTO feature_flags(key, description, enabled, rollout_percent)
VALUES ('room_rocket', 'Oda içi Roket Patlaması: açık. Acil durumda kapatmak için enabled=false yapın.', TRUE, 100)
ON CONFLICT (key) DO NOTHING;
