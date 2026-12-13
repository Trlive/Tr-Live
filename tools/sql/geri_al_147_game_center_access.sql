-- Migration 147 (Game Center erişim politikası) geri alma. Yalnız 147'nin eklediği nesneleri kaldırır.
--
-- ÖNEMLİ — GÖRÜNÜRLÜK RİSKİ: 147 öncesi kod (v2.176.0 ve öncesi) görünürlük politikasını BİLMEZ. Kod geri alınınca
-- 'min_level' ya da 'selected_users' ile kısıtlanmış, yayındaki ya da testteki bir oyun HERKESE görünür olur. Bu yüzden:
--   1. Önce panelde kısıtlı (Görünürlük ≠ Tüm kullanıcılar) ve yayında/testte olan her oyunu "Kapalı" durumuna alın.
--   2. Sonra uygulamayı 147 öncesi sürüme döndürün (kod aynı kalırsa sunucu açılışta 147'yi yeniden uygular; aşağıda
--      schema_migrations satırı silinir).
--   3. En son bu betiği çalıştırın.
--
-- GÜVENLİK KİLİDİ: yayında ya da testte olup görünürlüğü kısıtlı bir oyun varsa betik HİÇBİR ŞEY DEĞİŞTİRMEDEN durur.
-- Politika değişikliklerinin denetim kayıtları (gc_events, type = 'owner.access') silinmez; Coin kayıtlarına dokunulmaz.
-- Tek işlemde çalışır; bir adım başarısız olursa hiçbir şey değişmez.
-- Daha geriye gidilecekse sıra: 147 → 146 → 145 → 139 → 138.

BEGIN;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns WHERE table_name = 'gc_games' AND column_name = 'visibility_mode'
  ) AND EXISTS (
    SELECT 1 FROM gc_games WHERE status IN ('published', 'test') AND visibility_mode <> 'all_users'
  ) THEN
    RAISE EXCEPTION 'geri_al_147: görünürlüğü kısıtlı yayında/testte oyun var; önce bu oyunları Kapalı yapın (hiçbir şey değişmedi).';
  END IF;
END
$$;

DROP TABLE IF EXISTS gc_game_access;

ALTER TABLE gc_games DROP CONSTRAINT IF EXISTS gc_games_min_level_check;
ALTER TABLE gc_games DROP CONSTRAINT IF EXISTS gc_games_visibility_mode_check;
ALTER TABLE gc_games DROP COLUMN IF EXISTS access_updated_at;
ALTER TABLE gc_games DROP COLUMN IF EXISTS access_updated_by;
ALTER TABLE gc_games DROP COLUMN IF EXISTS access_version;
ALTER TABLE gc_games DROP COLUMN IF EXISTS min_level;
ALTER TABLE gc_games DROP COLUMN IF EXISTS visibility_mode;

DELETE FROM schema_migrations WHERE version = '147';

COMMIT;
