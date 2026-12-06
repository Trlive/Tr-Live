-- Migration 135'i geri alır (etkinlik Coin ödülü DB koruması). Veri DEĞİŞMEZ; yalnız tetikleyici ve fonksiyonlar kalkar.
-- Uygulama katmanındaki owner kontrolü (admin_security.routes.js) geri alınmadıkça yöneticiler yine Coin ödülü değiştiremez.
-- Çalıştırma: süper kullanıcıyla, bakım sırasında. schema_migrations kaydı da silinir: sonraki migration çalıştırmasında
-- 135 yeniden uygulanır (diğer geri alma betikleriyle aynı davranış; tools/migration_rehearsal.mjs ile doğrulanır).
BEGIN;
DROP TRIGGER IF EXISTS trg_event_prize_guard ON weekly_event_config;
DROP FUNCTION IF EXISTS event_prize_guard();
DROP FUNCTION IF EXISTS event_coin_rewards(jsonb);
DELETE FROM schema_migrations WHERE version = '135';
COMMIT;
