-- 2.201.0: yönetim hesaplarının oda kartı.
--
-- 1) "Yönetim Oda Kartı" yalnız yönetim hesabına (admin ve yardımcı admin) verilir; satılmaz, ödül listelerine konmaz.
--    Başka birinin bu kartı takıp kendini yönetim gibi göstermesini veritabanı da engeller (hangi yoldan gelirse gelsin).
-- 2) Yönetim yetkisi kalkan hesabın kartı aynı anda düşer.
--
-- Bakiye ve mali kayıtlara dokunmaz. Geri alma: tools/sql/geri_al_179_staff_room_card.sql
INSERT INTO store_items(category, name, image_url, price_coins, duration_days, is_active, for_sale, sort_order)
SELECT 'room_card', 'Yönetim Oda Kartı', 'style:room_staff', 0, 365, TRUE, FALSE, 901
 WHERE NOT EXISTS (SELECT 1 FROM store_items WHERE image_url = 'style:room_staff');

ALTER TABLE store_items DROP CONSTRAINT IF EXISTS store_items_staff_only;
ALTER TABLE store_items ADD CONSTRAINT store_items_staff_only CHECK (NOT (for_sale AND image_url = 'style:room_staff'));

CREATE OR REPLACE FUNCTION staff_room_card_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.user_id AND system_role IN ('admin', 'support')) THEN
    RAISE EXCEPTION 'Yönetim oda kartı yalnız yönetim hesaplarına verilir.' USING ERRCODE = 'check_violation', CONSTRAINT = 'staff_room_card_only';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS inventory_staff_room_card ON inventory_items;
CREATE TRIGGER inventory_staff_room_card BEFORE INSERT OR UPDATE OF user_id ON inventory_items
  FOR EACH ROW WHEN (NEW.metadata->>'assetUrl' = 'style:room_staff') EXECUTE FUNCTION staff_room_card_guard();

CREATE OR REPLACE FUNCTION staff_room_card_drop() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE inventory_items SET is_active = FALSE, metadata = metadata || '{"equipped": false}'::jsonb
   WHERE user_id = NEW.id AND item_type = 'room_card' AND is_active = TRUE AND metadata->>'assetUrl' = 'style:room_staff';
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS users_staff_room_card ON users;
CREATE TRIGGER users_staff_room_card AFTER UPDATE OF system_role ON users
  FOR EACH ROW WHEN (OLD.system_role IN ('admin', 'support') AND NEW.system_role NOT IN ('admin', 'support')) EXECUTE FUNCTION staff_room_card_drop();
