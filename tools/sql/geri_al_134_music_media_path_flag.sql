-- Migration 134'ü geri alır: music_media_path bayrağını siler.
-- Veri etkisi: yalnız feature_flags'teki bu satır (ve onu bekleyen hiçbir mali kayıt yok). Bayrak yokken uygulama
-- müziği varsayılan yoldan çalar (bayrak "kapalı" ile aynı davranış). Değişiklik geçmişi (feature_flag_audit) korunur.
BEGIN;
DELETE FROM feature_flags WHERE key = 'music_media_path';
DELETE FROM schema_migrations WHERE version = '134';
COMMIT;
