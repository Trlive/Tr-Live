-- 2.201.0: hoş geldin paketinde WIP 10, ajans seviyeleri kapalı.
--
-- 1) Hoş geldin paketi süs eşyalarının yanında WIP 10 üyeliği de verir (varsayılan 7 gün; panelden değişir, 0 = verilmez).
-- 2) Kişinin kendi aldığı daha düşük WIP üyeliği hediye yüzünden silinmez: kalan süresi user_wip_paused'da bekler, hediye bitince
--    kaldığı yerden devam eder.
-- 3) Ajans seviyeleri (D … S) uygulamada gösterilmez; panelden açılınca yeniden görünür. Seviye sınırları silinmez.
--
-- Bakiye, maaş, prim ve mali kayıtlara dokunmaz. Geri alma: tools/sql/geri_al_180_welcome_wip_and_levels.sql
ALTER TABLE agency_settings ADD COLUMN IF NOT EXISTS welcome_pack_wip_days INTEGER NOT NULL DEFAULT 7;
ALTER TABLE agency_settings ADD COLUMN IF NOT EXISTS agency_levels_visible BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE agency_settings DROP CONSTRAINT IF EXISTS agency_settings_welcome_wip_check;
ALTER TABLE agency_settings ADD CONSTRAINT agency_settings_welcome_wip_check CHECK (welcome_pack_wip_days BETWEEN 0 AND 30);

CREATE TABLE IF NOT EXISTS user_wip_paused (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  level INTEGER NOT NULL CHECK (level BETWEEN 1 AND 11),
  seconds_left BIGINT NOT NULL CHECK (seconds_left > 0),
  paused_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
