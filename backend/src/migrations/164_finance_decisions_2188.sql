-- Owner finans kararları (2.188.0, 21.12.2026):
--   1) Maaş tablosu Plan B (sesli %45→%60, görüntülü = sesli × 1,5, tavan %70, ajans %10). Uygulama henüz canlı kullanıcıya
--      açılmadığı için geçiş BEKLEMESİZ: güncelleme kurulduktan sonra sunucu ilk açılışta tabloyu bir kez değiştirir
--      (finance_rollouts satırı; kod: backend/src/modules/finance/finance_rollouts.service.js). Kotalar ve şartlar korunur.
--   2) Bayi toptan fiyatı = web fiyatı × 0,92 (%8 indirim, 50 TL'ye yuvarlı). Kademe (hacim) bonusları DEĞİŞMEZ.
--   3) Fiyat kuru 6 ay sabit: 1 $ = 52 TL (22.06.2027 00:00 TSİ'ye kadar). TCMB kurları kayda yazılmaya devam eder (rapor);
--      geçerli kur olarak sabit kur kullanılır, bayatlık / bant kuralına takılmaz (fx.service.js currentRate).
--   4) Google Play ve App Store fiyatı web fiyatından yüksek: storePlayMarkupBps / storeAppleMarkupBps (owner + 2FA).
--   5) Maaş / prim ödemesindeki stopaj ve dağıtım payını aracı kurum ödemeyi yaparken kendisi keser; uygulamada ek kesinti yok.
-- Geri alma: tools/sql/geri_al_164_finance_decisions.sql (depo kökünde)

-- ---------------------------------------------------------------- 1) tek seferlik finans geçişleri
CREATE TABLE IF NOT EXISTS finance_rollouts (
  key         VARCHAR(60) PRIMARY KEY,
  note        TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  applied_at  TIMESTAMPTZ,
  applied_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  result      JSONB
);
INSERT INTO finance_rollouts(key, note) VALUES
  ('pay_plan_b', 'Maaş tablosu Plan B (sesli + görüntülü), owner kararı 21.12.2026')
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------- 2) bayi paketleri: web fiyatının %8 altı
-- Web fiyatı: 7.000 Coin = 42,99 TL. list_try = paketin web karşılığı (gösterim), price_try = bayinin ödediği toptan bedel.
-- Eski fiyatlar geri alma için kayda yazılır (finance_rollouts.result).
INSERT INTO finance_rollouts(key, note, applied_at, result)
SELECT 'dealer_discount_8', 'Bayi toptan fiyatı web fiyatının %8 altı (eski fiyatlar result içinde)', NOW(),
       jsonb_build_object('before', COALESCE(jsonb_agg(jsonb_build_object('code', code, 'priceTry', price_try, 'listTry', list_try)), '[]'::jsonb))
  FROM dealer_packages
ON CONFLICT (key) DO NOTHING;
UPDATE dealer_packages
   SET list_try = ROUND(coins * 42.99 / 7000),
       price_try = ROUND(coins * 42.99 / 7000 * 0.92 / 50) * 50
 WHERE coins > 0;

-- ---------------------------------------------------------------- 3) 6 ay sabit fiyat kuru
ALTER TABLE fx_rates DROP CONSTRAINT IF EXISTS fx_rates_source_check;
ALTER TABLE fx_rates ADD CONSTRAINT fx_rates_source_check CHECK (source IN ('tcmb', 'cba', 'manual', 'fixed'));
INSERT INTO fx_rates(quote, rate_micro, source, source_ref, version, status, approved_at, note)
SELECT 'TRY', 52000000, 'fixed', '{"validUntil": "2027-06-21T21:00:00Z", "decision": "owner 21.12.2026"}'::jsonb,
       COALESCE((SELECT MAX(version) FROM fx_rates WHERE quote = 'TRY'), 0) + 1, 'active', NOW(),
       'Sabit fiyat kuru: 1 $ = 52 TL, 6 ay (owner kararı)'
 WHERE NOT EXISTS (SELECT 1 FROM fx_rates WHERE quote = 'TRY' AND source = 'fixed');

-- ---------------------------------------------------------------- 4) yeni ayarlar yalnız işletme sahibine (finance_guard)
CREATE OR REPLACE FUNCTION finance_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  need boolean := false;
  k text;
  owner_keys text[] := ARRAY['luckyEnabled', 'luckyRtpBps', 'luckyJackpotShareBps', 'luckyReceiverBps', 'luckyMaxWin',
    'checkinEnabled', 'checkinCoins', 'flyTextCoins',
    'usdEnabled', 'usdAutoCredit', 'usdWithdrawMinCents', 'usdDealerMinCents', 'usdDealerCoinsPerUsd', 'usdCoinsPerUsd',
    'usdCoinsPerUsdOthers', 'usdExchangeMinCents', 'usdDailyOutCents',
    'payPaytrEnabled', 'payUsdtEnabled', 'payBankEnabled', 'payWebTopupEnabled', 'payUsdtRateKurus', 'payOrderTtlMin', 'payBankInfo',
    'altBillingEnabled', 'altBillingCountries', 'storePlayMarkupBps', 'storeAppleMarkupBps'];
BEGIN
  IF TG_TABLE_NAME = 'wallet_transactions' THEN
    need := NEW.transaction_type = 'admin_adjustment' OR EXISTS (SELECT 1 FROM coin_budgets WHERE key = NEW.transaction_type);
  ELSIF TG_TABLE_NAME = 'usd_transactions' THEN
    need := NEW.type = 'admin_adjust';
  ELSIF TG_TABLE_NAME = 'dealer_transactions' THEN
    need := NEW.type IN ('credit', 'promo', 'admin_topup');
  ELSIF TG_TABLE_NAME = 'payment_orders' THEN
    need := NEW.status = 'paid' AND OLD.status IS DISTINCT FROM 'paid' AND NEW.decided_by IS NOT NULL;
  ELSIF TG_TABLE_NAME IN ('coin_packages', 'host_pay_levels', 'host_pay_levels_video') THEN
    need := true;
  ELSIF TG_TABLE_NAME = 'app_config' THEN
    k := CASE WHEN TG_OP = 'DELETE' THEN OLD.key ELSE NEW.key END;
    need := k = ANY(owner_keys) AND (TG_OP <> 'UPDATE' OR OLD.value IS DISTINCT FROM NEW.value);
  END IF;

  IF need THEN
    -- 1) İşletme sahibi işareti (eski sürüm/geri dönüşe karşı + owner kimliği).
    IF NOT finance_actor_ok() THEN
      RAISE EXCEPTION 'finance_guard: bu mali işlem yalnızca işletme sahibinin 2FA''lı oturumuyla yapılabilir (%)', TG_TABLE_NAME
        USING ERRCODE = '42501';
    END IF;
    -- 2) Yazan bağlantı minter yetkili olmalı (trlive_finance / sunucu paneli / migration). trlive_app taklit etse bile yazamaz.
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trlive_minter')
       AND NOT pg_has_role(current_user, 'trlive_minter', 'USAGE') THEN
      RAISE EXCEPTION 'finance_guard: mali kayıt yalnızca ayrı finans bağlantısından (trlive_finance) ya da sunucu panelinden yazılabilir; uygulamanın normal rolü bu işlemi yapamaz (%)', TG_TABLE_NAME
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
