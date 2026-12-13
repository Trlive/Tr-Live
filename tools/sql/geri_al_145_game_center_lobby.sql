-- Migration 145 (Game Center ortak lobi) geri alma. Yalnız 145'in eklediği nesneleri kaldırır; oturum, oyuncu,
-- Coin ve defter kayıtlarına dokunmaz. Davet geçmişi (gc_invites) silinir.
--
-- ÖNCE uygulamayı 145 öncesi sürüme döndürün: 145 kodu bu sütunları okur ve yazar; kod aynı kalırsa sunucu açılışta
-- migration 145'i yeniden uygular (schema_migrations satırı aşağıda silinir).
-- Tek işlemde çalışır; bir adım başarısız olursa hiçbir şey değişmez.
-- 146 (ortak Coin geçidi) 145'ten sonra gelir: önce o geri alınmalı (sıra: 146 → 145 → 139 → 138).

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.gc_wallet_tx') IS NOT NULL THEN
    RAISE EXCEPTION 'Önce tools/sql/geri_al_146_game_wallet_gateway.sql çalıştırın (sıra: 146, 145, 139, 138). Geri alma yapılmadı.';
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_gc_sessions_rev ON gc_sessions;
DROP FUNCTION IF EXISTS gc_sessions_bump_rev();
DROP INDEX IF EXISTS idx_gc_sessions_countdown;
ALTER TABLE gc_sessions DROP COLUMN IF EXISTS starts_at;
ALTER TABLE gc_sessions DROP COLUMN IF EXISTS rev;

ALTER TABLE gc_session_players DROP COLUMN IF EXISTS kicked_at;
ALTER TABLE gc_session_players DROP COLUMN IF EXISTS ready_at;

DROP TABLE IF EXISTS gc_invites;

DROP INDEX IF EXISTS uq_gc_games_external;
ALTER TABLE gc_games DROP CONSTRAINT IF EXISTS gc_games_external_id_check;
ALTER TABLE gc_games DROP COLUMN IF EXISTS external_id;
ALTER TABLE gc_games DROP COLUMN IF EXISTS maintenance_note;
ALTER TABLE gc_games DROP COLUMN IF EXISTS maintenance;

ALTER TABLE gc_providers DROP CONSTRAINT IF EXISTS gc_providers_api_version_check;
ALTER TABLE gc_providers DROP CONSTRAINT IF EXISTS gc_providers_health_status_check;
ALTER TABLE gc_providers DROP CONSTRAINT IF EXISTS gc_providers_health_url_check;
ALTER TABLE gc_providers DROP COLUMN IF EXISTS health_detail;
ALTER TABLE gc_providers DROP COLUMN IF EXISTS health_checked_at;
ALTER TABLE gc_providers DROP COLUMN IF EXISTS health_status;
ALTER TABLE gc_providers DROP COLUMN IF EXISTS api_version;
ALTER TABLE gc_providers DROP COLUMN IF EXISTS health_url;

DELETE FROM schema_migrations WHERE version = '145';

COMMIT;
