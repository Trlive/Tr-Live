-- Oda müziği ses yolu denemesi (2.163.7 denetimi). Bayrak açıkken müzik, oda açıkken de medya yolundan
-- (usage media / contentType music, stereo, Bluetooth'ta A2DP) çalar; konuşma ve hediye sesleri görüşme yolunda kalır.
-- KAPALI başlar. Gerçek cihazda ölçülmeden herkese açılmamalı: panelde "izinli kullanıcılar" listesiyle yalnız test
-- hesabına açılır. Geri alma: bayrağı kapatmak yeter (yeni APK gerekmez); satırı silmek de güvenlidir.
INSERT INTO feature_flags(key, description, enabled, rollout_percent) VALUES
  ('music_media_path', 'Oda müziğini görüşme yolu yerine medya yolundan (stereo) çal — yalnız cihaz testi için', false, 0)
ON CONFLICT (key) DO NOTHING;
