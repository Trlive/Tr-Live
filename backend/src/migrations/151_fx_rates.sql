-- F1: Kur altyapısı (USD referanslı finans). Yalnız EKLEME: mevcut tablolara, fiyatlara, bakiyelere dokunmaz.
--
-- fx_rates: 1 USD = rate_micro / 1e6 <quote>. Kaynak (tcmb / cba / manual), alınma ve geçerlilik zamanı, sürüm.
--   * Satırlar silinmez ve değeri değişmez (tetik); yalnız durum alanları (status, approved_by, approved_at) güncellenir.
--   * Bir para birimi için "geçerli kur": status = 'active' olan en yüksek sürüm. Bayatsa (finance_switches.fx_max_age_hours)
--     KULLANILMAZ: sipariş anlık görüntüsü boş kalır ya da (fx_required_for_orders açıksa) sipariş durdurulur.
--   * Önceki geçerli kura göre bant dışı (fx_band_bps) yeni kur 'pending' yazılır; owner onaylamadan geçerli olmaz.
--   * Elle giriş yalnız owner (2FA'lı oturum) ve her zaman denetim kaydıyla.
-- finance_switches: finans geçiş anahtarları (owner değiştirir, denetim kaydı yazılır). Satır yoksa varsayılan geçerlidir;
--   varsayılanlar canlı davranışı DEĞİŞTİRMEZ (kur zorunlu değil, KYC kapısı kapalı).
CREATE TABLE IF NOT EXISTS fx_rates (
  id           BIGSERIAL PRIMARY KEY,
  base         CHAR(3) NOT NULL DEFAULT 'USD' CHECK (base = 'USD'),
  quote        CHAR(3) NOT NULL CHECK (quote IN ('TRY', 'AZN', 'EUR')),
  rate_micro   BIGINT  NOT NULL CHECK (rate_micro > 0),
  source       VARCHAR(10) NOT NULL CHECK (source IN ('tcmb', 'cba', 'manual')),
  source_ref   JSONB NOT NULL DEFAULT '{}'::jsonb,     -- ör. TCMB bülten tarihi, alış/satış değerleri
  fetched_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  valid_from   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  version      INT NOT NULL CHECK (version > 0),
  status       VARCHAR(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending', 'rejected')),
  created_by   UUID REFERENCES users(id),
  approved_by  UUID REFERENCES users(id),
  approved_at  TIMESTAMPTZ,
  note         TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (quote, version)
);
CREATE INDEX IF NOT EXISTS idx_fx_rates_current ON fx_rates(quote, version DESC) WHERE status = 'active';

-- Değer alanları yazıldıktan sonra değişmez; satır silinmez (geçmiş siparişlerin kur sürümü kanıttır).
CREATE OR REPLACE FUNCTION fx_rates_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'fx_rates satırı silinemez (id %)', OLD.id; END IF;
  IF NEW.quote <> OLD.quote OR NEW.rate_micro <> OLD.rate_micro OR NEW.source <> OLD.source OR NEW.version <> OLD.version
     OR NEW.valid_from <> OLD.valid_from OR NEW.fetched_at <> OLD.fetched_at OR NEW.source_ref <> OLD.source_ref
     OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'fx_rates değeri değiştirilemez (id %); yeni sürüm ekleyin', OLD.id;
  END IF;
  -- Durum geçişi: pending -> active | rejected. Geçerli (active) kur geri çekilemez; yeni sürümle aşılır.
  IF OLD.status <> NEW.status AND NOT (OLD.status = 'pending' AND NEW.status IN ('active', 'rejected')) THEN
    RAISE EXCEPTION 'fx_rates durum geçişi geçersiz: % -> %', OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_fx_rates_immutable ON fx_rates;
CREATE TRIGGER trg_fx_rates_immutable BEFORE UPDATE OR DELETE ON fx_rates FOR EACH ROW EXECUTE FUNCTION fx_rates_immutable();

CREATE TABLE IF NOT EXISTS finance_switches (
  key         VARCHAR(40) PRIMARY KEY CHECK (key IN (
                'fx_required_for_orders', 'fx_max_age_hours', 'fx_band_bps', 'fx_auto_fetch',
                'withdraw_kyc_required', 'dealer_transfer_kyc_required')),
  value       JSONB NOT NULL,
  updated_by  UUID REFERENCES users(id),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
