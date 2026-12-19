-- Ses bayraklarının kaldırılması (2.180.0). Uygulama artık bu üç bayrağı OKUMUYOR:
--  * trlive_ai_noise_suppression     : "Gürültü engelleme" anahtarı yapay zekâyı doğrudan açar/kapatır (varsayılan
--                                      KAPALI, kullanıcı tercihi). WebRTC gürültü bastırması her zaman açık.
--  * trlive_smart_music_preservation : müzik koruma yapay zekâ açıkken kendiliğinden çalışır.
--  * trlive_spatial_audio            : 3D ses kablolu/USB kulaklıkta kendiliğinden çalışır.
-- Acil kapatma derleme anahtarlarıyla kalır (TRLIVE_AI_NOISE_SUPPRESSION / _SMART_MUSIC_PRESERVATION / _SPATIAL_AUDIO).
-- Silinen satırların önceki hâli feature_flag_audit'e 'delete' olarak yazılır (geri dönülebilir kayıt).
-- Geri alma: tools/sql/geri_al_156_ses_bayraklari.sql

INSERT INTO feature_flag_audit(key, admin_id, action, before, after)
  SELECT f.key, NULL, 'delete', to_jsonb(f), NULL FROM feature_flags f
   WHERE f.key IN ('trlive_ai_noise_suppression', 'trlive_smart_music_preservation', 'trlive_spatial_audio');
DELETE FROM feature_flags WHERE key IN ('trlive_ai_noise_suppression', 'trlive_smart_music_preservation', 'trlive_spatial_audio');
