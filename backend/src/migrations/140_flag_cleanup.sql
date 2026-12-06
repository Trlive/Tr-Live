-- Bayrak temizliği (2.164.3). Her bayrağın kod bağımlılığı tek tek denetlendi:
--  * webview_games, game_sdk_v2 : hiçbir kod okumuyor (yalnız 096'daki satır). Silinir.
--  * asset_bundles              : uygulama artık varlık listesini her zaman kullanır; geri dönüş (liste alınamazsa / boşsa /
--                                 inmezse eski yol) kodun kendisinde. Bayrak anlamsız kaldı. Silinir.
--  * music_media_path           : müzik her zaman medya yolundan çalar (karar: bayrak kaldırıldı). Silinir.
--  * sdui_home                  : TEK DÜĞMEYLE KAPATMA olarak KALIR (SDUI hatası tüm ana ekranı etkileyebilir). Kapalı
--                                 olduğu için panelden yayınlanan ekran hiç görünmüyordu; dokunulmamış varsayılansa AÇILIR.
--                                 Panelde ekran yayınlanmadıkça hiçbir şey değişmez (yayın ekran başına ayrıca kapılı).
--  * game_center, module_*      : operasyon kapatma düğmeleri; dokunulmaz.
-- Silinen satırların önceki hâli feature_flag_audit'e 'delete' olarak yazılır (geri dönülebilir kayıt).
-- Geri alma: tools/sql/geri_al_140_flag_cleanup.sql

INSERT INTO feature_flag_audit(key, admin_id, action, before, after)
  SELECT f.key, NULL, 'delete', to_jsonb(f), NULL FROM feature_flags f
   WHERE f.key IN ('webview_games', 'game_sdk_v2', 'asset_bundles', 'music_media_path');
DELETE FROM feature_flags WHERE key IN ('webview_games', 'game_sdk_v2', 'asset_bundles', 'music_media_path');

DO $$
DECLARE
  before_row JSONB;
  after_row  JSONB;
BEGIN
  SELECT to_jsonb(f) INTO before_row FROM feature_flags f
   WHERE f.key = 'sdui_home' AND f.enabled = FALSE AND f.rollout_percent = 0
     AND COALESCE(array_length(f.allow_user_ids, 1), 0) = 0 AND COALESCE(array_length(f.deny_user_ids, 1), 0) = 0
     AND f.min_app_version = '' AND COALESCE(array_length(f.platforms, 1), 0) = 0;
  IF before_row IS NOT NULL THEN
    UPDATE feature_flags
       SET enabled = TRUE, rollout_percent = 100, updated_at = NOW(),
           description = 'Sunucudan gelen ekran düzenleri (SDUI): açık. Acil durumda kapatmak için enabled=false yapın.'
     WHERE key = 'sdui_home';
    SELECT to_jsonb(f) INTO after_row FROM feature_flags f WHERE f.key = 'sdui_home';
    INSERT INTO feature_flag_audit(key, admin_id, action, before, after) VALUES ('sdui_home', NULL, 'update', before_row, after_row);
  END IF;
END $$;
