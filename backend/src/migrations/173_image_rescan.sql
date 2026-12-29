-- Taranamadığı için incelemeye düşen fotoğraflar kendiliğinden yeniden taranır (2.198.0).
--   scan_error  son tarama hatası (panelde görünür)
--   scan_tries  kaç kez yeniden denendi
--   scan_next   bir sonraki deneme zamanı ('infinity' = tarandı, yetkili kararı bekliyor)
-- Bekleyen kayıtlar hemen sıraya girer: temiz çıkanlar onaylanır, çıplaklık şüphesi olanlar yetkiliyi bekler.
-- Bakiye ve mali kayıtlara dokunmaz. Geri alma: tools/sql/geri_al_173_image_rescan.sql
ALTER TABLE image_moderation
  ADD COLUMN IF NOT EXISTS scan_error TEXT,
  ADD COLUMN IF NOT EXISTS scan_tries INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS scan_next TIMESTAMPTZ NOT NULL DEFAULT NOW();
