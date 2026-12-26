-- Şeffaf hediye videolarının üst sınırı 540x960 @24'ten 750x1624 @30'a çıktı (varsayılan: app_config.service.js). Eski sınır panelden
-- hiç değiştirilmeden kaydedilmişse satırı silinir, yeni varsayılan geçerli olur. Elle değiştirilmiş değerlere dokunulmaz.
-- Geri alma: tools/sql/geri_al_168_gift_video_quality.sql
DELETE FROM app_config
 WHERE (key = 'mediaMp4MaxWidth' AND value = '540'::jsonb)
    OR (key = 'mediaMp4MaxHeight' AND value = '960'::jsonb)
    OR (key = 'mediaMp4MaxFps' AND value = '24'::jsonb);
