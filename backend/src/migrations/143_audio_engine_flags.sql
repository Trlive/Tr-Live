-- Ses motoru (v2.171.0) için iki sunucu bayrağı. İkisi de KAPALI ve %0 başlar: canlı kullanıcılarda yeni davranış
-- kendiliğinden AÇILMAZ. Gerçek cihazda ölçüldükten sonra panelden önce izinli test hesaplarına, sonra kademeli açılır.
--   trlive_smart_music_preservation: yapay zekâ gürültü engelleme AÇIK iken müzik/karma sahnede RNNoise bant
--     kazancına alt sınır (müzik daha az bastırılır). Otomatik kısma (ducking) YOK, oyuncu ses düzeyine dokunulmaz.
--   trlive_spatial_audio: uzak katılımcıların sesini koltuk konumuna göre yalnız BU cihazda 3D (kulaklıkta binaural)
--     çalar. İşlenmiş ses yukarı (SFU'ya) gönderilmez; kullanıcı ayrıca kendi anahtarından açmalıdır.
-- Geri alma: bayrağı kapatmak yeter (yeni APK gerekmez). Satırları silmek için tools/sql/geri_al_143_audio_engine_flags.sql.
-- Satır varsa (panelden önceden açılmışsa) dokunulmaz.
INSERT INTO feature_flags(key, description, enabled, rollout_percent) VALUES
  ('trlive_smart_music_preservation', 'Akıllı müzik koruma: gürültü engelleme açıkken müzik sahnesinde bastırmayı sınırla (ducking yok)', false, 0),
  ('trlive_spatial_audio', '3D uzamsal ses: uzak sesleri koltuk konumuna göre yalnız bu cihazda konumlandır (kulaklık)', false, 0)
ON CONFLICT (key) DO NOTHING;
