-- Migration 138'i geri alır (Game Center tabloları).
--
-- Coin gerçeği bu tablolarda DEĞİL, activity_ledger'dadır (activity = 'game_center'); geri alma o defteri silmez,
-- kullanıcı bakiyelerine dokunmaz. Ancak AÇIK oturum varken geri alınırsa bekleyen iadelerin kaydı kaybolur: bu yüzden
-- açık oturum (waiting / playing / settling) varsa betik HATA verip hiçbir şey yapmadan durur. Önce panelden
-- (Game Center → Oturumlar → owner iptali) açık oturumlar kapatılmalı ya da 'game_center' bayrağı kapatılıp
-- zamanlayıcının oturumları süre aşımıyla kapatması beklenmelidir.
BEGIN;
DO $$
BEGIN
  IF to_regclass('public.gc_sessions') IS NOT NULL
     AND EXISTS (SELECT 1 FROM gc_sessions WHERE status IN ('waiting', 'playing', 'settling')) THEN
    RAISE EXCEPTION 'Açık Game Center oturumu var; önce kapatın (iade kuralı). Geri alma yapılmadı.';
  END IF;
  -- 145 (ortak lobi), 146 (ortak Coin geçidi) ve 147 (erişim politikası) 138'in tablolarına bağlıdır: önce onlar geri
  -- alınmalı (sıra: 147 → 146 → 145 → 139 → 138).
  IF to_regclass('public.gc_game_access') IS NOT NULL THEN
    RAISE EXCEPTION 'Önce tools/sql/geri_al_147_game_center_access.sql çalıştırın (sıra: 147, 146, 145, 139, 138). Geri alma yapılmadı.';
  END IF;
  IF to_regclass('public.gc_wallet_tx') IS NOT NULL THEN
    RAISE EXCEPTION 'Önce tools/sql/geri_al_146_game_wallet_gateway.sql çalıştırın (sıra: 146, 145, 139, 138). Geri alma yapılmadı.';
  END IF;
  IF to_regclass('public.gc_invites') IS NOT NULL THEN
    RAISE EXCEPTION 'Önce tools/sql/geri_al_145_game_center_lobby.sql çalıştırın (sıra: 146, 145, 139, 138). Geri alma yapılmadı.';
  END IF;
END $$;
DROP TABLE IF EXISTS gc_favorites;
DROP TABLE IF EXISTS gc_events;
DROP TABLE IF EXISTS gc_launch_tickets;
DROP TABLE IF EXISTS gc_session_players;
DROP TABLE IF EXISTS gc_sessions;
DROP TABLE IF EXISTS gc_game_versions;
DROP TABLE IF EXISTS gc_games;
DROP TABLE IF EXISTS gc_categories;
DROP TABLE IF EXISTS gc_providers;
DELETE FROM feature_flags WHERE key = 'game_center' AND enabled = FALSE AND rollout_percent = 0
  AND COALESCE(array_length(allow_user_ids, 1), 0) = 0;
DELETE FROM schema_migrations WHERE version = '138';
COMMIT;
