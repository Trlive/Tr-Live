-- v2.179.0: yapay zekâ gürültü engelleme (RNNoise) sunucu bayrağı. KAPALI ve %0 başlar: canlı kullanıcılarda ses zinciri
-- v2.163.6 ile aynı kalır (yapay zekâ motoru başlamaz, mikrofon kancası takılmaz). Ayrıntı: docs/SES_KALITESI_GERI_YUKLEME.md.
-- Yalnız cihazda dinlenerek karşılaştırma için panelden izinli test hesaplarına (allow_user_ids) açılır.
-- Geri alma: bayrağı kapatmak yeter. Satırı silmek için tools/sql/geri_al_149_ai_noise_flag.sql.
-- Satır varsa dokunulmaz.
INSERT INTO feature_flags(key, description, enabled, rollout_percent) VALUES
  ('trlive_ai_noise_suppression', 'Yapay zekâ gürültü engelleme (RNNoise): kapalıyken ses zinciri v2.163.6 ile aynı', false, 0)
ON CONFLICT (key) DO NOTHING;
