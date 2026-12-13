-- Migration 146 (ortak oyun Coin geçidi) geri alma. Yalnız 146'nın eklediği nesneleri kaldırır.
--
-- GÜVENLİK KİLİDİ: geçit üzerinden en az bir işlem kaydedildiyse (gc_wallet_tx boş değilse) ya da 'outcome' ekonomili bir oyun
-- veya oturum varsa betik HİÇBİR ŞEY DEĞİŞTİRMEDEN durur. Neden: gc_wallet_tx, sağlayıcı işlem kimliği ile Coin defteri
-- (activity_ledger) arasındaki tek eşlemedir; silinirse tekrar koruması, geri alma, durum sorgusu ve mutabakat kaybolur.
-- Coin hareketleri activity_ledger'da kalır (bu betik oraya dokunmaz). Böyle bir durumda geri alma yerine geçidi sağlayıcı
-- başına kapatın (panel: Sağlayıcılar → Coin geçidi KAPALI) ve uygulamayı önceki sürüme döndürün; tablo zararsız kalır.
--
-- ÖNCE uygulamayı 146 öncesi sürüme döndürün: kod aynı kalırsa sunucu açılışta migration 146'yı yeniden uygular
-- (schema_migrations satırı aşağıda silinir). Tek işlemde çalışır; bir adım başarısız olursa hiçbir şey değişmez.
-- Daha geriye gidilecekse sıra: 146 → 145 → 139 → 138 (145 ve 138 betikleri 146 geri alınmadan çalışmaz).

BEGIN;

DO $$
BEGIN
  IF to_regclass('gc_wallet_tx') IS NOT NULL AND EXISTS (SELECT 1 FROM gc_wallet_tx) THEN
    RAISE EXCEPTION 'geri_al_146: gc_wallet_tx boş değil; geri alma durduruldu (hiçbir şey değişmedi).';
  END IF;
  IF EXISTS (SELECT 1 FROM gc_games WHERE economy = 'outcome') OR EXISTS (SELECT 1 FROM gc_sessions WHERE economy = 'outcome') THEN
    RAISE EXCEPTION 'geri_al_146: outcome ekonomili oyun/oturum var; geri alma durduruldu (hiçbir şey değişmedi).';
  END IF;
END
$$;

DROP TABLE IF EXISTS gc_wallet_tx;

ALTER TABLE gc_providers DROP CONSTRAINT IF EXISTS gc_providers_secret_env_next_check;
ALTER TABLE gc_providers DROP CONSTRAINT IF EXISTS gc_providers_adapter_check;
ALTER TABLE gc_providers DROP COLUMN IF EXISTS wallet_enabled;
ALTER TABLE gc_providers DROP COLUMN IF EXISTS limits;
ALTER TABLE gc_providers DROP COLUMN IF EXISTS secret_env_next;
ALTER TABLE gc_providers DROP COLUMN IF EXISTS adapter;

ALTER TABLE gc_games DROP COLUMN IF EXISTS outcome_limits;

ALTER TABLE gc_sessions DROP CONSTRAINT IF EXISTS gc_sessions_economy_check;
ALTER TABLE gc_sessions ADD CONSTRAINT gc_sessions_economy_check CHECK (economy IN ('free', 'fee', 'pool'));
ALTER TABLE gc_games DROP CONSTRAINT IF EXISTS gc_games_economy_check;
ALTER TABLE gc_games ADD CONSTRAINT gc_games_economy_check CHECK (economy IN ('free', 'fee', 'pool'));

DELETE FROM schema_migrations WHERE version = '146';

COMMIT;
