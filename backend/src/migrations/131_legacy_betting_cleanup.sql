-- Eski bahis modülü kalıntılarının SİLMEDEN temizliği (ürün kararı: eski Bet/Bahis/King Bahsi/Wild King adları kalmayacak) ve
-- mali kayıtların korunması. Bu migration HİÇBİR defter, denetim, sipariş ya da tur satırını silmez ya da değiştirmez.
--
-- Arka plan: `activity_orders` (sağlayıcı Coin siparişleri) ve `activity_rounds` (eski tur geçmişi) `activity_items`'a ON DELETE CASCADE ile
-- bağlıydı: panelden bir etkinliği ya da oyun paketini silmek, o etkinliğin TÜM mali geçmişini kalıcı olarak silerdi.

-- 1) Arşiv: mali kaydı olduğu için silinemeyen etkinlikler kapatılıp panel listesinden gizlenir (satır durur).
ALTER TABLE activity_items ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
COMMENT ON COLUMN activity_items.archived_at IS 'Arşivlendi: etkinliğin mali kaydı (activity_orders / activity_rounds) olduğu için SİLİNMEDİ; kapalıdır ve yönetici listesinde gizlidir.';

-- 2) Mali geçmiş tabloları etkinlik silinince artık SİLİNMEZ: CASCADE → RESTRICT. Mevcut satırlar zaten geçerlidir (bağ aynı sütunda kalır).
DO $$
DECLARE
  r RECORD;
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['activity_orders', 'activity_rounds'] LOOP
    FOR r IN SELECT conname FROM pg_constraint
             WHERE conrelid = t::regclass AND confrelid = 'activity_items'::regclass AND contype = 'f' LOOP
      EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', t, r.conname);
    END LOOP;
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (activity_id) REFERENCES activity_items(id) ON DELETE RESTRICT', t, t || '_activity_id_fkey');
  END LOOP;
END
$$;

-- 3) Eski adlı katalog kayıtları: KAPAT + ARŞİVLE (silme yok). Kalıp: eski terimler; "bahsi geçen" gibi sıradan Türkçe ifadeler kayıt adı olmaz.
UPDATE activity_items
   SET enabled = FALSE, archived_at = COALESCE(archived_at, NOW()), updated_at = NOW()
 WHERE archived_at IS NULL
   AND (title ~* '(bahis|\mbahsi\M|\mbahse\M|\mbets?\M|\mbetting\M|\mwager|wild[ _-]*king|king[ _-]*(bah|bet))'
        OR subtitle ~* '(bahis|\mbahsi\M|\mbahse\M|\mbets?\M|\mbetting\M|\mwager|wild[ _-]*king|king[ _-]*(bah|bet))');

-- 4) Eski adlı oyun paketleri: kapat (kod çalışmaz, Coin hareketi yapamaz). Paket kaydı ve dosyaları silinmez.
UPDATE game_plugins
   SET enabled = FALSE
 WHERE enabled
   AND (id ~* '(bahis|bahsi|bahse|\mbets?\M|\mbetting\M|\mwager|wild[ _-]*king|king[ _-]*(bah|bet))'
        OR name ~* '(bahis|\mbahsi\M|\mbahse\M|\mbets?\M|\mbetting\M|\mwager|wild[ _-]*king|king[ _-]*(bah|bet))'
        OR COALESCE(manifest->>'name', '') ~* '(bahis|\mbahsi\M|\mbahse\M|\mbets?\M|\mbetting\M|\mwager|wild[ _-]*king|king[ _-]*(bah|bet))'
        OR COALESCE(manifest->'activity'->>'title', '') ~* '(bahis|\mbahsi\M|\mbahse\M|\mbets?\M|\mbetting\M|\mwager|wild[ _-]*king|king[ _-]*(bah|bet))');

-- 5) Eski tur tablosu: yalnızca okunur denetim geçmişi (v2.131.0'dan beri yeni satır yazılmaz; istemci bildirimli tur uçları kaldırıldı).
COMMENT ON TABLE activity_rounds IS 'ESKİ: v2.131.0 öncesi istemci bildirimli Coin turlarının mali geçmişi. Yeni satır yazılmaz; denetim için SİLİNMEZ ve değiştirilmez (migration 131: etkinlik silinse de korunur).';
