-- Migration 141'i geri alır: Roket tablolarını siler. Verilmiş ödüller (envanter eşyaları) silinmez; süreleri dolana kadar kalır.
-- Bu tablolar Coin/Elmas/finans kaydı içermez.
BEGIN;
DROP TABLE IF EXISTS rocket_explosions;
DROP TABLE IF EXISTS rocket_fuel_log;
DROP TABLE IF EXISTS rocket_contrib;
DROP TABLE IF EXISTS rocket_state;
DROP TABLE IF EXISTS rocket_rewards;
DROP TABLE IF EXISTS rocket_levels;
DELETE FROM feature_flag_audit WHERE key = 'room_rocket';
DELETE FROM feature_flags WHERE key = 'room_rocket';
DELETE FROM schema_migrations WHERE version = '141';
COMMIT;
