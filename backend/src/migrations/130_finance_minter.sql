-- Paket 1 — finance_guard'ı AYRI finans rolüne bağla: korunan TÜM mali yazmalar (Coin/Fasulye/bayi mint ve onaylar, ekonomi
-- ayarları) artık yalnızca "trlive_minter" yetkili bir bağlantıdan yapılabilir. Uygulamanın normal rolü (trlive_app)
-- minter DEĞİLDİR; ele geçirilse (şifre sızması ya da SQL enjeksiyonu) bile bu kayıtları yazamaz/onaylayamaz.
--
-- Mimari (migration 130 + db_roles.sql):
--   trlive_app     : uygulamanın normal bağlantısı. Mali mint/onay YAZAMAZ (guard reddeder).
--   trlive_finance : AYRI şifreli bağlantı; yalnızca uygulamanın requireOwner (owner + 2FA) mali uçları kullanır. minter'dır.
--   trlive_owner   : şema sahibi (migration). minter'dır (seed/DDL).
--   süper kullanıcı: sunucu paneli. minter'dır.
-- trlive_app, trlive_finance'e DÖNÜŞEMEZ (ayrı login + şifre); SET ROLE ile de geçemez (üyesi değil). Bu, "uygulama rolünün
-- erişebildiği bir SECURITY DEFINER fonksiyonu" değildir: ayrı, sınırlı yetkili bir bağlantıdır.
--
-- finance_actor (oturum değişkeni) hâlâ gerekir (eski sürüm/geri dönüş + owner kimliği). minter kontrolü ONA EK güvenliktir:
-- değişken taklit edilse bile minter olmayan rol yazamaz. Rol ayrımı yoksa (trlive_minter yok) yalnızca değişkene düşülür
-- (rol ayrımı bu korumanın ön koşuludur; onsuz uygulama zaten süper kullanıcıdır).

CREATE OR REPLACE FUNCTION finance_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  need boolean := false;
  k text;
  owner_keys text[] := ARRAY['luckyEnabled', 'luckyRtpBps', 'luckyJackpotShareBps', 'luckyReceiverBps', 'luckyMaxWin',
    'checkinEnabled', 'checkinCoins', 'flyTextCoins',
    'usdEnabled', 'usdAutoCredit', 'usdWithdrawMinCents', 'usdDealerMinCents', 'usdDealerCoinsPerUsd', 'usdCoinsPerUsd',
    'usdCoinsPerUsdOthers', 'usdExchangeMinCents', 'usdDailyOutCents',
    'payPaytrEnabled', 'payUsdtEnabled', 'payBankEnabled', 'payWebTopupEnabled', 'payUsdtRateKurus', 'payOrderTtlMin', 'payBankInfo',
    'altBillingEnabled', 'altBillingCountries'];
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
