-- Migration 149'u geri alır: yapay zekâ gürültü engelleme bayrağını siler. Uygulama bilinmeyen bayrağı KAPALI sayar
-- (davranış: v2.163.6 ses zinciri, yapay zekâ yok).
BEGIN;
DELETE FROM feature_flag_audit WHERE key = 'trlive_ai_noise_suppression';
DELETE FROM feature_flags WHERE key = 'trlive_ai_noise_suppression';
DELETE FROM schema_migrations WHERE version = '149';
COMMIT;
