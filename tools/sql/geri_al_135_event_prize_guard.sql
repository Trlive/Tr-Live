-- Migration 135'i geri alır (etkinlik Coin ödülü DB koruması). Veri DEĞİŞMEZ; yalnız tetikleyici ve fonksiyonlar kalkar.
-- Uygulama katmanındaki owner kontrolü (admin_security.routes.js) geri alınmadıkça yöneticiler yine Coin ödülü değiştiremez.
-- Çalıştırma: sunucu panelinden ya da süper kullanıcıyla, bakım sırasında. Ardından:
--   DELETE FROM schema_migrations WHERE version = '135';  -- yeniden uygulanabilsin diye
BEGIN;
DROP TRIGGER IF EXISTS trg_event_prize_guard ON weekly_event_config;
DROP FUNCTION IF EXISTS event_prize_guard();
DROP FUNCTION IF EXISTS event_coin_rewards(jsonb);
COMMIT;
