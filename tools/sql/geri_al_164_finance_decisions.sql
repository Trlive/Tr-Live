-- Migration 164'ü geri alır (2.188.0 finans kararları).
-- Maaş tablosu: Plan B'den önceki tablo denetim kaydındadır; panelde Ayarlar → Ajans ve maaş → "Önceki tabloyu yükle" ile
-- (owner + 2FA) geri kaydedilir. Bu betik maaş tablosuna dokunmaz (finance_guard owner işareti ister).
BEGIN;
-- Bayi fiyatları eski hâline
UPDATE dealer_packages d SET price_try = (b->>'priceTry')::numeric, list_try = (b->>'listTry')::numeric
  FROM finance_rollouts r, jsonb_array_elements(r.result->'before') b
 WHERE r.key = 'dealer_discount_8' AND d.code = b->>'code';
-- Sabit kur: kur satırları silinemez (geçmiş siparişlerin kanıtı); TCMB kuru yeniden geçerli olsun diye yeni bir elle kur
-- girilir (panel → Kur ve finans güvenliği). Kod geri alınınca 'fixed' satırı zaten öncelik almaz.
DROP TABLE IF EXISTS finance_rollouts;
DELETE FROM schema_migrations WHERE version = '164';
COMMIT;
