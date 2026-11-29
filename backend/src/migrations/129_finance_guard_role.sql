-- Paket 1 — finance_guard güçlendirmesi: owner→kullanıcı Coin üretimi (owner_adjust, admin_adjustment) ARTIK yalnızca
-- OWNER YETKİLİ bir veritabanı rolü (trlive_owner üyesi ya da süper kullanıcı = sunucu paneli) tarafından yazılabilir.
--
-- NEDEN: finance_actor oturum değişkeni (trlive.finance_actor), uygulama rolü (trlive_app) tarafından doğrudan SQL ile
-- ayarlanabiliyordu; yani ele geçirilmiş / enjeksiyonlu bir uygulama bağlantısı owner kimliğini TAKLİT edip Coin basabilirdi
-- (doğrudan PostgreSQL testiyle doğrulandı). Değişken tabanlı doğrulama tek başına yeterli değildir. Bu yüzden owner→kullanıcı
-- Coin üretimi rol düzeyinde uygulama rolünden alınır: uygulama bu iki türü HİÇBİR değişkenle yazamaz. Owner bu işlemi sunucu
-- panelinden (süper kullanıcı bağlantısı) yapar.
--
-- Rol ayrımı (trlive_owner) YOKSA: kontrol yalnızca finance_actor değişkenine düşer (eski sürüme/geri dönüşe karşı korur);
-- rol ayrımı olmadan uygulama zaten süper kullanıcıdır ve bu korumanın ötesindedir (rol ayrımı bu korumanın ön koşuludur).
--
-- Diğer mali türler (bayi stok/ödül/talep onayı, Fasulye, ödeme onayı, ekonomi ayarı) bu sürümde uygulama tarafında kalır ve
-- yalnızca finance_actor + requireOwner (API) ile korunur (eski sürüm + yetkisiz personel). Bunların da rol düzeyine alınması
-- işleyişlerini sunucu paneline taşımayı gerektirir; ayrı kararla yapılacaktır.

CREATE OR REPLACE FUNCTION finance_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  need boolean := false;
  owner_role_needed boolean := false;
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
    -- owner→kullanıcı Coin üretimi: owner'ın gizli kanalı (owner_adjust) ve eski admin_adjustment. Bunlar OWNER ROLÜ ister.
    owner_role_needed := NEW.transaction_type IN ('owner_adjust', 'admin_adjustment');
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

  IF need AND NOT finance_actor_ok() THEN
    RAISE EXCEPTION 'finance_guard: bu mali işlem yalnızca işletme sahibinin 2FA''lı oturumuyla yapılabilir (%)', TG_TABLE_NAME
      USING ERRCODE = '42501';
  END IF;

  -- owner→kullanıcı Coin üretimi: değişken yetmez; yazan rol owner yetkili olmalı (uygulama rolü taklit edemez).
  IF owner_role_needed
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trlive_owner')
     AND NOT pg_has_role(current_user, 'trlive_owner', 'USAGE') THEN
    RAISE EXCEPTION 'finance_guard: owner Coin üretimi yalnızca sunucu panelinden (owner yetkili bağlantı) yapılabilir; uygulama rolü bu işlemi yapamaz'
      USING ERRCODE = '42501';
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
