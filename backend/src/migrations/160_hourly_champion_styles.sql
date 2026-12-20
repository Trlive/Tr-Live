-- Saatlik şampiyon ödülleri + kodla çizilen kozmetikler (sahibin kararı, 2.183.0).
--
-- 1) Kodla çizilen eşyalar: görsel dosyası YOKTUR (APK'ya ya da depoya resim eklenmez); image_url = 'style:<anahtar>'
--    uygulamaya hangi çizimin kullanılacağını söyler. Mağazada SATILMAZ (for_sale = FALSE); ödül ve yönetici hediyesidir.
--    mic_wave: mavi / pembe dalga · mini_card: Aurora / Kraliyet profil kartı · room_card: Neon / Altın oda kartı
--    frame + chat_bubble + badge: saatlik şampiyon seti (kadın: pembe, diğer: mavi).
-- 2) Saatlik ödüller AÇILIR (sahibin onayı): 1. yayıncı + ilk 3 destekçi 1 günlük şampiyon seti; 1. yayıncıya özel oda
--    ve profil kartı (1 gün); 1. yayıncı ve 1. destekçiye, saatlik toplamı 1.000.000 ve üzeriyse 10.000 Coin.
--    1. yayıncının odası saat kapandıktan sonra 15 dakika oda listesinin en üstünde "Saatlik 1" etiketiyle durur.
-- 3) Coin ödülü ayarları (coinAmount, coinMinTotal) veritabanında korunur: yalnız işletme sahibinin 2FA'lı oturumu değiştirir
--    (roket ve haftalık etkinlik Coin ödülüyle aynı kural). Coin, mevcut 'event_reward' cüzdan kaydıyla yazılır.
--
-- Yalnız ekleme; mevcut eşya, bakiye ve mali kayıtlara dokunmaz.
-- Geri alma: tools/sql/geri_al_160_hourly_champion_styles.sql

INSERT INTO store_items(category, name, image_url, price_coins, duration_days, is_active, for_sale, sort_order)
SELECT v.category, v.name, v.url, 0, 1, TRUE, FALSE, 900
  FROM (VALUES
    ('mic_wave', 'Mavi Dalga', 'style:wave_blue'),
    ('mic_wave', 'Pembe Dalga', 'style:wave_pink'),
    ('mini_card', 'Aurora Profil Kartı', 'style:card_aurora'),
    ('mini_card', 'Kraliyet Profil Kartı', 'style:card_royal'),
    ('room_card', 'Neon Oda Kartı', 'style:room_neon'),
    ('room_card', 'Altın Oda Kartı', 'style:room_gold'),
    ('chat_bubble', 'Saatlik Şampiyon Balonu (Mavi)', 'style:bubble_champ_blue'),
    ('chat_bubble', 'Saatlik Şampiyon Balonu (Pembe)', 'style:bubble_champ_pink'),
    ('badge', 'Saatlik Şampiyon Rozeti (Mavi)', 'style:badge_champ_blue'),
    ('badge', 'Saatlik Şampiyon Rozeti (Pembe)', 'style:badge_champ_pink')
  ) AS v(category, name, url)
 WHERE NOT EXISTS (SELECT 1 FROM store_items s WHERE s.image_url = v.url);

INSERT INTO frames(name, image_url, is_active)
SELECT v.name, v.url, TRUE
  FROM (VALUES ('Saatlik Şampiyon Çerçevesi (Mavi)', 'style:frame_champ_blue'),
               ('Saatlik Şampiyon Çerçevesi (Pembe)', 'style:frame_champ_pink')) AS v(name, url)
 WHERE NOT EXISTS (SELECT 1 FROM frames f WHERE f.image_url = v.url);

-- Şampiyon ayarı: { pinMinutes, rewardHours, supporterRanks, coinAmount, coinMinTotal }
ALTER TABLE hourly_rank_config ADD COLUMN IF NOT EXISTS champion JSONB NOT NULL
  DEFAULT '{"pinMinutes":15,"rewardHours":24,"supporterRanks":3,"coinAmount":0,"coinMinTotal":1000000}'::jsonb;
UPDATE hourly_rank_config
   SET enabled = TRUE,
       champion = '{"pinMinutes":15,"rewardHours":24,"supporterRanks":3,"coinAmount":10000,"coinMinTotal":1000000}'::jsonb,
       updated_at = NOW()
 WHERE id = TRUE;

-- Ödül kaydı: hangi şampiyon eşyası ve kaç Coin verildi (sonuç satırında; denetim ve "Ödüllerim" için).
ALTER TABLE hourly_rank_results ADD COLUMN IF NOT EXISTS coins BIGINT NOT NULL DEFAULT 0 CHECK (coins >= 0);

-- Coin ödülü ayarının veritabanı koruması (tetikleyici, seed'den SONRA kurulur).
CREATE OR REPLACE FUNCTION hourly_coin_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.champion->>'coinAmount') IS DISTINCT FROM (NEW.champion->>'coinAmount')
     OR (OLD.champion->>'coinMinTotal') IS DISTINCT FROM (NEW.champion->>'coinMinTotal') THEN
    IF NOT finance_actor_ok() THEN
      RAISE EXCEPTION 'hourly_coin_guard: saatlik Coin ödülü yalnızca işletme sahibinin 2FA''lı oturumuyla değiştirilebilir'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_hourly_coin_guard ON hourly_rank_config;
CREATE TRIGGER trg_hourly_coin_guard BEFORE UPDATE ON hourly_rank_config FOR EACH ROW EXECUTE FUNCTION hourly_coin_guard();
