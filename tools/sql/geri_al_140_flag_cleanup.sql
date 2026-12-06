-- Migration 140'ı geri alır: silinen dört bayrak satırını 096/134'teki varsayılanlarıyla (kapalı, %0) yeniden ekler,
-- sdui_home'u (dokunulmamış açık varsayılansa) kapalıya döndürür ve migration'ın yazdığı denetim satırlarını siler.
-- NOT: silinen satırlar yönetici tarafından değiştirilmişse eski değerleri feature_flag_audit'teki 'delete' kaydındadır
-- (before); bu betik varsayılanları yazar. Eski uygulama sürümleri bu bayrakları okuduğu için geri alma yalnız bu
-- durumda anlamlıdır. Önce 140, sonra gerekirse 134.
BEGIN;
INSERT INTO feature_flags(key, description, enabled, rollout_percent) VALUES
  ('webview_games', 'Oyunların WebView ile açılması', false, 0),
  ('asset_bundles', 'Görsellerin paket halinde CDN''den indirilmesi', false, 0),
  ('game_sdk_v2', 'Yeni oyun SDK oturum yönetimi', false, 0),
  ('music_media_path', 'Oda müziğini görüşme yolu yerine medya yolundan (stereo) çal — yalnız cihaz testi için', false, 0)
ON CONFLICT (key) DO NOTHING;
DO $$
DECLARE
  n INT;
BEGIN
  UPDATE feature_flags
     SET enabled = FALSE, rollout_percent = 0, updated_at = NOW(),
         description = 'Ana ekranın sunucudan gelen düzenle çizilmesi (SDUI)'
   WHERE key = 'sdui_home' AND enabled = TRUE AND rollout_percent = 100
     AND COALESCE(array_length(allow_user_ids, 1), 0) = 0 AND COALESCE(array_length(deny_user_ids, 1), 0) = 0
     AND min_app_version = '' AND COALESCE(array_length(platforms, 1), 0) = 0;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN
    DELETE FROM feature_flag_audit WHERE key = 'sdui_home' AND admin_id IS NULL AND action = 'update'
      AND after->>'description' LIKE 'Sunucudan gelen ekran düzenleri (SDUI): açık.%';
  END IF;
END $$;
DELETE FROM feature_flag_audit WHERE admin_id IS NULL AND action = 'delete'
  AND key IN ('webview_games', 'game_sdk_v2', 'asset_bundles', 'music_media_path');
DELETE FROM schema_migrations WHERE version = '140';
COMMIT;
