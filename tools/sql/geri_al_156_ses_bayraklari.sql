-- Migration 156'yı geri alır: silinen üç ses bayrağını 143/149'daki varsayılanlarıyla (kapalı, %0) yeniden ekler ve
-- migration'ın yazdığı denetim satırlarını siler. Silinen satırlar yönetici tarafından değiştirilmişse eski değerleri
-- feature_flag_audit'teki 'delete' kaydındadır (before); bu betik varsayılanları yazar. Yalnız eski uygulama sürümüne
-- dönülürse anlamlıdır (2.180.0 ve sonrası bu bayrakları okumaz).
BEGIN;
INSERT INTO feature_flags(key, description, enabled, rollout_percent) VALUES
  ('trlive_ai_noise_suppression', 'Yapay zekâ gürültü engelleme (RNNoise)', false, 0),
  ('trlive_smart_music_preservation', 'Akıllı müzik koruma (yapay zekâ gürültü engelleme açıkken)', false, 0),
  ('trlive_spatial_audio', '3D uzamsal ses (kablolu/USB kulaklık)', false, 0)
ON CONFLICT (key) DO NOTHING;
DELETE FROM feature_flag_audit WHERE admin_id IS NULL AND action = 'delete'
  AND key IN ('trlive_ai_noise_suppression', 'trlive_smart_music_preservation', 'trlive_spatial_audio');
DELETE FROM schema_migrations WHERE version = '156';
COMMIT;
