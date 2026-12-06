-- Migration 139'u geri alır: Ludo/TEK katalog kayıtlarını siler, bayrağı eski (kapalı, %0) hâline döndürür.
--
-- Önce 139, sonra gerekirse 138 geri alınır (tools/sql/geri_al_138_game_center.sql).
-- Bu iki oyunun oturumu varsa (geçmiş dahil) betik HATA verip hiçbir şey yapmaz: oturum kaydı silinmesin. Böyle bir
-- durumda geri almak yerine oyunu panelden kapatın (Game Center → Oyunlar → Kapat) ya da bayrağı kapatın.
-- Bayrak, owner/admin tarafından elle değiştirildiyse (enabled=false, rollout<100, izinli liste vb.) DEĞİŞTİRİLMEZ.
BEGIN;
DO $$
BEGIN
  IF to_regclass('public.gc_sessions') IS NOT NULL AND EXISTS (
    SELECT 1 FROM gc_sessions s JOIN gc_games g ON g.id = s.game_id WHERE g.slug IN ('ludo', 'tek')
  ) THEN
    RAISE EXCEPTION 'Ludo/TEK için Game Center oturumu kaydı var; geri alma yapılmadı. Oyunu panelden kapatın.';
  END IF;
END $$;
DELETE FROM gc_events WHERE source = 'server' AND type = 'system.seed' AND payload->>'by' = 'migration_139';
DELETE FROM gc_game_versions WHERE game_id IN (SELECT id FROM gc_games WHERE slug IN ('ludo', 'tek'));
DELETE FROM gc_games WHERE slug IN ('ludo', 'tek');
DO $$
DECLARE
  n INT;
BEGIN
  UPDATE feature_flags
     SET enabled = FALSE, rollout_percent = 0, updated_at = NOW(),
         description = 'Game Center (oyun merkezi) girişi ve uçları — önce test kullanıcılarıyla açın'
   WHERE key = 'game_center' AND enabled = TRUE AND rollout_percent = 100
     AND COALESCE(array_length(allow_user_ids, 1), 0) = 0 AND COALESCE(array_length(deny_user_ids, 1), 0) = 0
     AND min_app_version = '' AND COALESCE(array_length(platforms, 1), 0) = 0;
  GET DIAGNOSTICS n = ROW_COUNT;
  -- Yalnız bu migration'ın yazdığı (yönetici kimliksiz) denetim satırı geri alınır; panelden yapılan değişikliklere dokunulmaz.
  IF n > 0 THEN
    DELETE FROM feature_flag_audit WHERE key = 'game_center' AND admin_id IS NULL AND action = 'update'
      AND after->>'description' LIKE 'Game Center (oyun merkezi): açık.%';
  END IF;
END $$;
DELETE FROM schema_migrations WHERE version = '139';
COMMIT;
