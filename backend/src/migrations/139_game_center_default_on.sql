-- Game Center varsayılan olarak AÇIK gelir: bayrak herkese açılır ve mevcut Ludo ile TEK katalogda yayınlanır.
--
-- Sınırlar (bilerek):
--  * Yalnız ÜCRETSİZ ('free') masa: Coin düşmez, Coin ödülü yoktur. Ludo/TEK'te zar/kart şansı vardır; ücretli ya da
--    havuzlu masa hukuk ve mağaza uygunluk kaydı (owner) gerektirir ve bu migration onu açmaz.
--  * Yeni HTML5 oyunu eklenmez (ayrı oyun sunucusu ve alan adı gerekir); yalnız mevcut iki oda oyunu görünür olur.
--  * Bayrak ACİL KAPATMA düğmesi olarak durur: Panel → Özellik Bayrakları → game_center kapatılınca uygulama girişi
--    gizlenir ve uçlar 404 döner.
--  * Bayrağı owner/admin zaten elle değiştirdiyse (açtı, kısıtladı, izinli liste verdi) ona DOKUNULMAZ.
--  * Idempotent: yeniden çalışırsa mevcut oyun satırlarını ve sürümleri ezmez.
-- Geri alma: tools/sql/geri_al_139_game_center_default_on.sql

DO $$
DECLARE
  before_row JSONB;
  after_row  JSONB;
BEGIN
  SELECT to_jsonb(f) INTO before_row FROM feature_flags f
   WHERE f.key = 'game_center' AND f.enabled = FALSE AND f.rollout_percent = 0
     AND COALESCE(array_length(f.allow_user_ids, 1), 0) = 0 AND COALESCE(array_length(f.deny_user_ids, 1), 0) = 0
     AND f.min_app_version = '' AND COALESCE(array_length(f.platforms, 1), 0) = 0;
  IF before_row IS NOT NULL THEN
    UPDATE feature_flags
       SET enabled = TRUE, rollout_percent = 100, updated_at = NOW(),
           description = 'Game Center (oyun merkezi): açık. Acil durumda kapatmak için enabled=false yapın.'
     WHERE key = 'game_center';
    SELECT to_jsonb(f) INTO after_row FROM feature_flags f WHERE f.key = 'game_center';
    INSERT INTO feature_flag_audit(key, admin_id, action, before, after) VALUES ('game_center', NULL, 'update', before_row, after_row);
  END IF;
END $$;

-- Ludo ve TEK: yayınlanmış (sürüm 1), ücretsiz masa, sonuç oyun motorundan.
INSERT INTO gc_games(slug, provider_id, engine, title, subtitle, description, category_id, tags, play_modes,
                     min_players, max_players, mechanic, economy, result_source, sort_order, featured, status)
VALUES
  ('ludo', 'trlive_room', 'ludo', 'Ludo', 'Zarı at, piyonlarını eve götür',
   'Odadaki arkadaşlarınla 2–4 kişilik Ludo. Masayı oda yetkilisi açar, oyun sürerken oda sesi devam eder.',
   'board', '{popular}', '{room}', 2, 4, 'mixed', 'free', 'engine', 10, TRUE, 'draft'),
  ('tek', 'trlive_room', 'tek', 'TEK', 'Kartlarını ilk bitiren kazanır',
   'Odadaki arkadaşlarınla 2–9 kişilik kart oyunu. Masayı oda yetkilisi açar, oyun sürerken oda sesi devam eder.',
   'card', '{popular}', '{room}', 2, 9, 'mixed', 'free', 'engine', 20, TRUE, 'draft')
ON CONFLICT (slug) DO NOTHING;

DO $$
DECLARE
  g RECORD;
BEGIN
  FOR g IN
    SELECT x.*, p.kind AS provider_kind FROM gc_games x JOIN gc_providers p ON p.id = x.provider_id
     WHERE x.slug IN ('ludo', 'tek') AND x.status = 'draft' AND x.published_version IS NULL
  LOOP
    INSERT INTO gc_game_versions(game_id, version, snapshot, published_by)
    VALUES (g.id, 1,
            (to_jsonb(g) - ARRAY['status', 'test_user_ids', 'compliance', 'published_version', 'created_by', 'created_at', 'updated_at'])
              || jsonb_build_object('provider_kind', g.provider_kind),
            NULL)
    ON CONFLICT (game_id, version) DO NOTHING;
    UPDATE gc_games SET status = 'published', published_version = 1, updated_at = NOW() WHERE id = g.id;
    INSERT INTO gc_events(game_id, source, type, payload) VALUES (g.id, 'server', 'system.seed', jsonb_build_object('version', 1, 'by', 'migration_139'));
  END LOOP;
END $$;
