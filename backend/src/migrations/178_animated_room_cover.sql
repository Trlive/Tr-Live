-- 2.200.0: hareketli oda profili (oda kapak fotoğrafı). Oda sahibi kapağa KENDİ gif / webp dosyasını koyar.
--
-- 1) room_gif_right: bu hak kimde var? WIP 10 ve 11 (wip_tiers.features.animatedRoomCover; panelden değişir) ya da süresi süren
--    'room_cover' eşyası ("Hareketli Oda Profili"). Eşya yalnız haktır, içinde görsel yoktur: yönetim süreli ödül olarak verir, satılmaz.
-- 2) room_cover_now: odada şu an görünen kapak. Hak sürerken sahibin gif'i, yoksa sabit fotoğraf. Süre bitince kimse bir şey
--    yapmadan sabit fotoğraf geri gelir; gif saklanır, hak yenilenince yeniden görünür.
--
-- Bakiye ve mali kayıtlara dokunmaz. Geri alma: tools/sql/geri_al_178_animated_room_cover.sql
ALTER TABLE room_profiles ADD COLUMN IF NOT EXISTS cover_anim_url TEXT;

UPDATE wip_tiers SET features = features || jsonb_build_object('animatedRoomCover', level >= 10);

ALTER TABLE store_items DROP CONSTRAINT IF EXISTS store_items_category_check;
ALTER TABLE store_items ADD CONSTRAINT store_items_category_check
  CHECK (category IN ('frame','chat_bubble','entrance_effect','mini_card','mic_wave','vehicle','badge','room_card','live_frame','room_cover'));
ALTER TABLE store_items DROP CONSTRAINT IF EXISTS store_items_room_cover_grant_only;
ALTER TABLE store_items ADD CONSTRAINT store_items_room_cover_grant_only CHECK (NOT (for_sale AND category = 'room_cover'));

INSERT INTO store_items(category, name, image_url, price_coins, duration_days, for_sale)
SELECT 'room_cover', 'Hareketli Oda Profili', 'style:gif_cover', 0, 7, FALSE
 WHERE NOT EXISTS (SELECT 1 FROM store_items WHERE category = 'room_cover');

CREATE OR REPLACE FUNCTION room_gif_right(p_owner UUID) RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM inventory_items i
                  WHERE i.user_id = p_owner AND i.item_type = 'room_cover' AND i.is_active = TRUE AND (i.expires_at IS NULL OR i.expires_at > NOW()))
      OR EXISTS (SELECT 1 FROM user_wip uw JOIN wip_tiers wt ON wt.level = uw.level
                  WHERE uw.user_id = p_owner AND uw.is_active = TRUE AND uw.expires_at > NOW()
                    AND COALESCE((wt.features->>'animatedRoomCover')::boolean, FALSE))
$$;

CREATE OR REPLACE FUNCTION room_cover_now(p_owner UUID, p_type TEXT, p_still TEXT) RETURNS TEXT LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
    (SELECT CASE WHEN room_gif_right(p_owner) THEN p.cover_anim_url END FROM room_profiles p
      WHERE p.owner_id = p_owner AND p.room_type = p_type AND p.cover_anim_url IS NOT NULL),
    p_still)
$$;
