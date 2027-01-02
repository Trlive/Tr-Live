-- 2.200.0: hareketli oda profili (oda kapak fotoğrafı).
--
-- 1) VIP 10 ve 11: oda sahibi kapağa hareketli gif / webp koyabilir (wip_tiers.features.animatedRoomCover; panelden değişir).
-- 2) 'room_cover' eşya türü ("Hareketli Oda Profili"): yönetim süreli ödül olarak verir, mağazada satılmaz.
-- 3) room_cover_now: odada şu an görünen kapak. Sıra: takılı ödül, sahibin hareketli fotoğrafı (VIP hakkı sürerken), sabit fotoğraf.
--    Süre bitince kimse bir şey yapmadan sabit fotoğraf geri gelir; sabit fotoğraf hiç silinmez.
--
-- Bakiye ve mali kayıtlara dokunmaz. Geri alma: tools/sql/geri_al_178_animated_room_cover.sql
ALTER TABLE room_profiles ADD COLUMN IF NOT EXISTS cover_anim_url TEXT;

UPDATE wip_tiers SET features = features || jsonb_build_object('animatedRoomCover', level >= 10);

ALTER TABLE store_items DROP CONSTRAINT IF EXISTS store_items_category_check;
ALTER TABLE store_items ADD CONSTRAINT store_items_category_check
  CHECK (category IN ('frame','chat_bubble','entrance_effect','mini_card','mic_wave','vehicle','badge','room_card','live_frame','room_cover'));
ALTER TABLE store_items DROP CONSTRAINT IF EXISTS store_items_room_cover_grant_only;
ALTER TABLE store_items ADD CONSTRAINT store_items_room_cover_grant_only CHECK (NOT (for_sale AND category = 'room_cover'));

CREATE OR REPLACE FUNCTION room_cover_now(p_owner UUID, p_type TEXT, p_still TEXT) RETURNS TEXT LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
    (SELECT i.metadata->>'assetUrl' FROM inventory_items i
      WHERE i.user_id = p_owner AND i.item_type = 'room_cover' AND i.is_active = TRUE AND (i.expires_at IS NULL OR i.expires_at > NOW())
        AND COALESCE(i.metadata->>'equipped' = 'true', FALSE) AND i.metadata->>'assetUrl' IS NOT NULL
      ORDER BY i.created_at DESC, i.id DESC LIMIT 1),
    (SELECT p.cover_anim_url FROM room_profiles p
       JOIN user_wip uw ON uw.user_id = p.owner_id AND uw.is_active = TRUE AND uw.expires_at > NOW()
       JOIN wip_tiers wt ON wt.level = uw.level AND COALESCE((wt.features->>'animatedRoomCover')::boolean, FALSE)
      WHERE p.owner_id = p_owner AND p.room_type = p_type),
    p_still)
$$;
