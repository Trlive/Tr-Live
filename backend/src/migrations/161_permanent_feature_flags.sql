-- Kalıcı özelliklerin anahtarları kaldırılır (2.184.0). Üçü de yıllardır %100 açıktı; kod artık bayrağa bakmıyor:
--  * game_center : Oyun Merkezi her zaman açık. Tek tek oyun kapatma (oyun durumu) ve görünürlük politikası aynen kalır.
--  * room_rocket : Oda roketi her zaman açık (seviye hedefleri / ödüller panelden ayarlanmaya devam eder).
--  * sdui_home   : Sunucudan gelen ekranlar ekran başına yayınla / geri al ile yönetilir; ayrı genel düğme yok.
-- room_rocket_self_fuel (iş kuralı ayarı) ve module_* (modül kapatma; varsayılan satırsız) dokunulmaz.
-- Silinen satırların önceki hâli feature_flag_audit'e 'delete' olarak yazılır.
-- Geri alma: tools/sql/geri_al_161_permanent_feature_flags.sql

INSERT INTO feature_flag_audit(key, admin_id, action, before, after)
  SELECT f.key, NULL, 'delete', to_jsonb(f), NULL FROM feature_flags f
   WHERE f.key IN ('game_center', 'room_rocket', 'sdui_home');
DELETE FROM feature_flags WHERE key IN ('game_center', 'room_rocket', 'sdui_home');
