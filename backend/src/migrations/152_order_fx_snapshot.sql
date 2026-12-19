-- F2: Sipariş anı finans anlık görüntüsü (USD referans + gerçek tahsilat ayrı). Yalnız EKLEME.
--
-- Geçmiş siparişler DEĞİŞTİRİLMEZ: yeni sütunlar eski satırlarda NULL kalır ("bilinmiyor / eski kayıt"). market_code
-- varsayılanı yalnız YENİ satırlara uygulanır (sütun önce varsayılansız eklenir). NULL hiçbir yerde "Türkiye" sayılmaz.
--
--   market_code             : ticari pazar (ilk aşamada uygulama her zaman 'TR' yazar; G1 — tek merkezli ekonomi)
--   user_declared_country   : kullanıcının profilde beyan ettiği ülke (users.country_code) — tek başına pazar belirlemez
--   payment_country         : ödeme sağlayıcısının bildirdiği ülke (Play regionCode; PayTR bildirmez → NULL)
--   usd_ref_cents           : TRY fiyatın sipariş anındaki USD referans karşılığı (fx_rate_id sürümüyle). Kur yoksa NULL.
--   fx_rate_id/_micro/quote : kullanılan kur sürümü ve değeri (kanıt; fx_rates satırı silinemez)
--   provider_fee_minor/...  : sağlayıcı komisyonu ve gerçek tahsilat kuru (mutabakat dosyasından sonradan bir kez yazılır)
--
-- Değiştirilemezlik (tetik): sipariş tutarı/paket/Coin ve anlık görüntü sütunları yazıldıktan sonra değişmez; sonradan
-- dolan alanlar (payment_country, provider_fee_*, settle_*) yalnız NULL → değer geçişi yapabilir.
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS market_code CHAR(2);
ALTER TABLE payment_orders ALTER COLUMN market_code SET DEFAULT 'TR';
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS user_declared_country CHAR(2);
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS payment_country CHAR(2);
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS usd_ref_cents BIGINT CHECK (usd_ref_cents IS NULL OR usd_ref_cents >= 0);
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS fx_rate_id BIGINT REFERENCES fx_rates(id);
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS fx_rate_micro BIGINT CHECK (fx_rate_micro IS NULL OR fx_rate_micro > 0);
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS fx_quote CHAR(3);
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS provider_fee_minor BIGINT CHECK (provider_fee_minor IS NULL OR provider_fee_minor >= 0);
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS provider_fee_currency VARCHAR(8);
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS settle_amount_minor BIGINT;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS settle_currency VARCHAR(8);
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS settle_rate_micro BIGINT;
DO $$ BEGIN
  ALTER TABLE payment_orders ADD CONSTRAINT payment_orders_market_code_chk CHECK (market_code IS NULL OR market_code ~ '^[A-Z]{2}$');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE payment_orders ADD CONSTRAINT payment_orders_fx_snapshot_chk
    CHECK ((fx_rate_id IS NULL) = (fx_rate_micro IS NULL) AND (fx_rate_id IS NULL) = (usd_ref_cents IS NULL));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE play_purchases ADD COLUMN IF NOT EXISTS market_code CHAR(2);
ALTER TABLE play_purchases ALTER COLUMN market_code SET DEFAULT 'TR';
ALTER TABLE play_purchases ADD COLUMN IF NOT EXISTS user_declared_country CHAR(2);
ALTER TABLE play_purchases ADD COLUMN IF NOT EXISTS payment_country CHAR(2);           -- Google regionCode
ALTER TABLE play_purchases ADD COLUMN IF NOT EXISTS list_price_minor BIGINT;           -- panelde kayıtlı TRY liste fiyatı × adet
ALTER TABLE play_purchases ADD COLUMN IF NOT EXISTS list_currency CHAR(3);             -- (Google'ın gerçek tahsilatı DEĞİL; R-17)
ALTER TABLE play_purchases ADD COLUMN IF NOT EXISTS usd_ref_cents BIGINT;
ALTER TABLE play_purchases ADD COLUMN IF NOT EXISTS fx_rate_id BIGINT REFERENCES fx_rates(id);
ALTER TABLE play_purchases ADD COLUMN IF NOT EXISTS fx_rate_micro BIGINT;

CREATE OR REPLACE FUNCTION fin_snapshot_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  locked text[] := TG_ARGV[0]::text[];   -- yazıldıktan sonra hiç değişmez
  once   text[] := TG_ARGV[1]::text[];   -- yalnız NULL -> değer
  col text; o jsonb := to_jsonb(OLD); n jsonb := to_jsonb(NEW);
BEGIN
  FOREACH col IN ARRAY locked LOOP
    IF (o -> col) IS DISTINCT FROM (n -> col) THEN
      RAISE EXCEPTION '%.% değiştirilemez (sipariş anı kaydı)', TG_TABLE_NAME, col;
    END IF;
  END LOOP;
  FOREACH col IN ARRAY once LOOP
    IF (o ->> col) IS NOT NULL AND (o -> col) IS DISTINCT FROM (n -> col) THEN
      RAISE EXCEPTION '%.% bir kez yazılır; değiştirilemez', TG_TABLE_NAME, col;
    END IF;
  END LOOP;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_payment_orders_snapshot ON payment_orders;
CREATE TRIGGER trg_payment_orders_snapshot BEFORE UPDATE ON payment_orders FOR EACH ROW EXECUTE FUNCTION fin_snapshot_guard(
  '{order_no,kind,user_id,dealer_id,package_code,coins,bonus_coins,price_try,amount_minor,currency,provider,market_code,user_declared_country,usd_ref_cents,fx_rate_id,fx_rate_micro,fx_quote,created_at}',
  '{payment_country,provider_fee_minor,provider_fee_currency,settle_amount_minor,settle_currency,settle_rate_micro}');

DROP TRIGGER IF EXISTS trg_play_purchases_snapshot ON play_purchases;
CREATE TRIGGER trg_play_purchases_snapshot BEFORE UPDATE ON play_purchases FOR EACH ROW EXECUTE FUNCTION fin_snapshot_guard(
  '{purchase_token,user_id,product_id,quantity,coins,market_code,user_declared_country,payment_country,list_price_minor,list_currency,usd_ref_cents,fx_rate_id,fx_rate_micro,created_at}',
  '{}');
