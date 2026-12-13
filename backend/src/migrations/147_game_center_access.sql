-- 147: Game Center — oyun başına merkezi erişim (görünürlük) politikası.
--
-- YALNIZ EKLER. Mevcut oyun, sağlayıcı, sürüm, oturum ve Coin kayıtlarına dokunulmaz; hiçbir satır silinmez.
--
-- Yayın durumu için yeni sütun AÇILMAZ: mevcut gc_games.status (draft / test / published / disabled) zaten yayın durumudur
-- ("test" = taslağı yalnız test listesindekiler görür). Bu migration yalnız "yayındaki oyunu KİM görür" kuralını ekler:
--   visibility_mode  all_users       yayındaki oyunu tüm uygun hesaplar görür
--                    min_level       yalnız kullanıcı seviyesi ≥ min_level olanlar görür
--                    selected_users  yalnız gc_game_access listesindekiler görür
--   min_level        0–300 (kullanıcı seviyesi; gönderilen Coin'den hesaplanan "Seviye Merkezi" seviyesi)
--   access_version   her politika değişikliğinde +1 (iyimser kilit: eşzamanlı iki düzenleme birbirini ezmez)
--
-- Politika yayın anlık görüntüsünde (gc_game_versions) DEĞİL, canlı satırdadır: değişiklik yeniden yayın gerektirmeden
-- bir sonraki istekte (her iki sunucu sürecinde de) uygulanır. Karar sunucudadır (modules/game_center/access.js).
--
-- Varsayılanlar:
--   * Bu migration ÇALIŞTIĞI ANDA var olan oyunlar 'all_users' alır → bugün görünen oyun (Ludo, TEK) görünmeye devam eder.
--   * Sonradan eklenen oyunlar 'selected_users' + boş liste ile başlar → owner yayınlasa da açıkça görünürlük verilene kadar
--     kimse görmez (güvenli varsayılan). Yeni oyunun yayın durumu zaten 'draft'tır (138).
--
-- Geri alma: tools/sql/geri_al_147_game_center_access.sql

ALTER TABLE gc_games ADD COLUMN IF NOT EXISTS visibility_mode TEXT NOT NULL DEFAULT 'all_users';
ALTER TABLE gc_games ALTER COLUMN visibility_mode SET DEFAULT 'selected_users';
ALTER TABLE gc_games ADD COLUMN IF NOT EXISTS min_level INT NOT NULL DEFAULT 0;
ALTER TABLE gc_games ADD COLUMN IF NOT EXISTS access_version INT NOT NULL DEFAULT 1;
ALTER TABLE gc_games ADD COLUMN IF NOT EXISTS access_updated_by UUID REFERENCES users(id);
ALTER TABLE gc_games ADD COLUMN IF NOT EXISTS access_updated_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gc_games_visibility_mode_check') THEN
    ALTER TABLE gc_games ADD CONSTRAINT gc_games_visibility_mode_check CHECK (visibility_mode IN ('all_users', 'min_level', 'selected_users'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gc_games_min_level_check') THEN
    ALTER TABLE gc_games ADD CONSTRAINT gc_games_min_level_check CHECK (min_level BETWEEN 0 AND 300);
  END IF;
END $$;

-- Seçili kullanıcılar: gerçek hesap kimliği (users.id) ile ilişkisel liste. Kullanıcı adıyla eşleştirme yapılmaz.
CREATE TABLE IF NOT EXISTS gc_game_access (
  game_id   UUID NOT NULL REFERENCES gc_games(id) ON DELETE CASCADE,
  user_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  added_by  UUID REFERENCES users(id),
  added_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (game_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_gc_game_access_user ON gc_game_access(user_id);
