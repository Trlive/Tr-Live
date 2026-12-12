-- Migration 143'ü geri alır: ses motoru bayraklarını siler. Uygulama bilinmeyen bayrağı KAPALI sayar (davranış:
-- müzik koruma yok, 3D ses yok); yapay zekâ gürültü engellemenin kendisi bu bayraklara bağlı değildir.
BEGIN;
DELETE FROM feature_flag_audit WHERE key IN ('trlive_smart_music_preservation', 'trlive_spatial_audio');
DELETE FROM feature_flags WHERE key IN ('trlive_smart_music_preservation', 'trlive_spatial_audio');
DELETE FROM schema_migrations WHERE version = '143';
COMMIT;
