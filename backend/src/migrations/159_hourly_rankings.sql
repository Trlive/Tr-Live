-- Saatlik sıralama (yayıncı = hediye alan, destekçi = hediye gönderen). Varsayılan: YALNIZ GÖRÜNTÜ (ödül kapalı);
-- yönetim panelinden açılırsa kozmetik ödül verilir.
-- Yalnız ekleme; mevcut tablolara ve Coin/Elmas kayıtlarına dokunmaz. Ödül Coin/Elmas DEĞİLDİR: rozet süresi ve
-- (yönetim seçerse) katalogdaki çerçeve/giriş efekti/araç gibi süreli eşyalar.
-- Geri alma: DROP TABLE hourly_rank_results, hourly_rank_settlements, hourly_rank_config; (veri yalnız bu tablolarda).
CREATE TABLE IF NOT EXISTS hourly_rank_config (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  enabled BOOLEAN NOT NULL DEFAULT FALSE, -- ödül dağıtımı (kapalıyken sıralama ve sonuçlar yine çalışır)
  -- Bir saatte ödül için gereken en düşük toplam (hediye değeri). 1 = herhangi bir hediye.
  min_total BIGINT NOT NULL DEFAULT 1 CHECK (min_total >= 1),
  -- Kademeler: [{ "from":1, "to":1, "badgeHours":24, "items":[...] }, ...]
  tiers JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO hourly_rank_config(id, enabled, tiers) VALUES (TRUE, FALSE,
  '[{"from":1,"to":1,"badgeHours":24,"items":[]},{"from":2,"to":3,"badgeHours":12,"items":[]},{"from":4,"to":10,"badgeHours":6,"items":[]}]'::jsonb)
ON CONFLICT (id) DO NOTHING;

-- Kapanan saat başına bir satır: iki sunucu aynı anda kapatmaya çalışsa da ödül bir kez verilir.
CREATE TABLE IF NOT EXISTS hourly_rank_settlements (
  hour TIMESTAMPTZ PRIMARY KEY,
  settled_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hourly_rank_results (
  hour TIMESTAMPTZ NOT NULL REFERENCES hourly_rank_settlements(hour) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('receivers', 'senders')),
  rank SMALLINT NOT NULL CHECK (rank BETWEEN 1 AND 10),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  total BIGINT NOT NULL CHECK (total > 0),
  badge_until TIMESTAMPTZ,
  rewards JSONB NOT NULL DEFAULT '[]'::jsonb,
  PRIMARY KEY (hour, kind, rank),
  UNIQUE (hour, kind, user_id)
);
CREATE INDEX IF NOT EXISTS idx_hourly_rank_results_user ON hourly_rank_results(user_id, badge_until);
