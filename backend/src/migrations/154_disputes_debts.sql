-- F4 / G4: iade, ters ibraz (chargeback), harcanmış Coin borcu, gelecekteki yüklemelerden mahsup, geçici kısıtlama ve
-- manuel cihaz inceleme listesi. Yalnız EKLEME; mevcut bakiye / sipariş / hakediş kayıtlarına dokunmaz.
--
-- İlkeler (docs/COK_ULKELI_FINANS_DENETIMI.md G4, G4-a):
--  * Orijinal işlem silinmez/değişmez; ters kayıt wallet_transactions'a EKLENİR (refund_reversal, chargeback_reversal,
--    debt_offset, chargeback_restore).
--  * Coin bakiyesi eksiye düşmez: bakiye yetmeyen kısım coin_debts'e yazılır, sonraki yüklemelerden mahsup edilir.
--  * Bir siparişin iade + kaybedilen/açık ters ibraz toplamı sipariş tutarını aşamaz (servis, sipariş satırı kilitliyken).
--  * Aynı sağlayıcı bildirimi iki kez gelirse (provider + provider_ref tekil) ikinci kayıt/borç oluşmaz.
--  * Yayıncı Elmas'ı / hakedişi otomatik silinmez; gerekirse owner 'payout' kısıtlamasıyla bekletir (dönem ödemesi atlar,
--    özet 'pending' kalır, kısıtlama kalkınca sonraki çalışmada ödenir).
--  * Cihaz incelemesi YALNIZ listedir: user_sessions.device_id (365 gün) eşleşmesi; IP kullanılmaz, otomatik yasak yok.
CREATE TABLE IF NOT EXISTS payment_disputes (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source           VARCHAR(16) NOT NULL CHECK (source IN ('payment_order', 'play_purchase')),
  order_id         UUID REFERENCES payment_orders(id),
  play_token       TEXT REFERENCES play_purchases(purchase_token),
  user_id          UUID REFERENCES users(id),
  dealer_id        UUID REFERENCES dealer_accounts(id),
  kind             VARCHAR(16) NOT NULL CHECK (kind IN ('refund', 'partial_refund', 'chargeback')),
  status           VARCHAR(12) NOT NULL CHECK (status IN ('open', 'won', 'lost', 'completed', 'cancelled')),
  amount_minor     BIGINT NOT NULL CHECK (amount_minor >= 0),
  currency         VARCHAR(8),
  coins_target     BIGINT NOT NULL DEFAULT 0 CHECK (coins_target >= 0),   -- geri alınması gereken Coin
  coins_reversed   BIGINT NOT NULL DEFAULT 0 CHECK (coins_reversed >= 0), -- bakiyeden hemen geri alınan
  coins_debt       BIGINT NOT NULL DEFAULT 0 CHECK (coins_debt >= 0),     -- borca yazılan kalan
  provider         VARCHAR(20),
  provider_ref     VARCHAR(120),
  restrict_user    BOOLEAN NOT NULL DEFAULT FALSE,
  opened_by        UUID REFERENCES users(id),
  decided_by       UUID REFERENCES users(id),
  decided_at       TIMESTAMPTZ,
  evidence_ref     VARCHAR(200),
  note             TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((source = 'payment_order' AND order_id IS NOT NULL) OR (source = 'play_purchase' AND play_token IS NOT NULL)),
  CHECK (user_id IS NOT NULL OR dealer_id IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_disputes_provider_ref ON payment_disputes(provider, provider_ref) WHERE provider_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_payment_disputes_order ON payment_disputes(order_id) WHERE order_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_disputes_play ON payment_disputes(play_token) WHERE play_token IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_payment_disputes_open ON payment_disputes(created_at) WHERE status = 'open';

-- Durum makinesi veritabanında da: open → won | lost | cancelled ; lost → won (itiraz sonradan kazanıldı);
-- refund kayıtları doğrudan 'completed' doğar ve değişmez. Tutar / kaynak alanları değişmez.
CREATE OR REPLACE FUNCTION payment_disputes_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'payment_disputes silinemez'; END IF;
  IF NEW.source IS DISTINCT FROM OLD.source OR NEW.order_id IS DISTINCT FROM OLD.order_id OR NEW.play_token IS DISTINCT FROM OLD.play_token
     OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.dealer_id IS DISTINCT FROM OLD.dealer_id OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.amount_minor IS DISTINCT FROM OLD.amount_minor OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.coins_target IS DISTINCT FROM OLD.coins_target OR NEW.provider IS DISTINCT FROM OLD.provider
     OR NEW.provider_ref IS DISTINCT FROM OLD.provider_ref OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'payment_disputes: kaynak/tutar alanları değiştirilemez';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'open' AND NEW.status IN ('won', 'lost', 'cancelled')) OR (OLD.status = 'lost' AND NEW.status = 'won')) THEN
    RAISE EXCEPTION 'payment_disputes: % → % geçişi yok', OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS payment_disputes_guard ON payment_disputes;
CREATE TRIGGER payment_disputes_guard BEFORE UPDATE OR DELETE ON payment_disputes FOR EACH ROW EXECUTE FUNCTION payment_disputes_guard();

-- Harcanmış Coin borcu: her anlaşmazlık için en fazla BİR borç (tekrar eden bildirim ikinci borç doğurmaz).
CREATE TABLE IF NOT EXISTS coin_debts (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dispute_id       UUID NOT NULL UNIQUE REFERENCES payment_disputes(id),
  user_id          UUID REFERENCES users(id),
  dealer_id        UUID REFERENCES dealer_accounts(id),
  coins_owed       BIGINT NOT NULL CHECK (coins_owed > 0),
  coins_recovered  BIGINT NOT NULL DEFAULT 0 CHECK (coins_recovered >= 0 AND coins_recovered <= coins_owed),
  status           VARCHAR(10) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'settled', 'waived')),
  closed_by        UUID REFERENCES users(id),
  closed_at        TIMESTAMPTZ,
  note             TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((user_id IS NULL) <> (dealer_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_coin_debts_user_open ON coin_debts(user_id, created_at) WHERE status = 'open' AND user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_coin_debts_dealer_open ON coin_debts(dealer_id, created_at) WHERE status = 'open' AND dealer_id IS NOT NULL;

-- Mahsup hareketleri (append-only). Aynı yükleme aynı borçtan iki kez düşülemez.
CREATE TABLE IF NOT EXISTS coin_debt_offsets (
  id          BIGSERIAL PRIMARY KEY,
  debt_id     UUID NOT NULL REFERENCES coin_debts(id),
  coins       BIGINT NOT NULL CHECK (coins > 0),
  ref_type    VARCHAR(30) NOT NULL,
  ref_id      VARCHAR(120) NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (debt_id, ref_type, ref_id)
);

-- Geçici finansal kısıtlama: gift_send (hediye gönderme), purchase (yeni web siparişi), payout (hakediş ödemesi bekletme).
CREATE TABLE IF NOT EXISTS finance_restrictions (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id),
  kind        VARCHAR(12) NOT NULL CHECK (kind IN ('gift_send', 'purchase', 'payout')),
  dispute_id  UUID REFERENCES payment_disputes(id),
  reason      TEXT NOT NULL,
  created_by  UUID REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  lifted_by   UUID REFERENCES users(id),
  lifted_at   TIMESTAMPTZ,
  lift_note   TEXT
);
CREATE INDEX IF NOT EXISTS idx_finance_restrictions_active ON finance_restrictions(user_id, kind) WHERE lifted_at IS NULL;

-- 365 günlük cihaz incelemesi: kaybedilen ters ibrazda hesabın cihazları ve aynı cihazı kullanan diğer hesaplar.
-- YALNIZ manuel inceleme listesi; bu tablo hiçbir yasak uygulamaz.
CREATE TABLE IF NOT EXISTS device_review_queue (
  id               BIGSERIAL PRIMARY KEY,
  dispute_id       UUID NOT NULL REFERENCES payment_disputes(id),
  source_user_id   UUID NOT NULL REFERENCES users(id),
  device_id        VARCHAR(64) NOT NULL,
  related_user_id  UUID REFERENCES users(id),
  sessions         INT NOT NULL DEFAULT 0,
  first_seen       TIMESTAMPTZ,
  last_seen        TIMESTAMPTZ,
  status           VARCHAR(10) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed', 'actioned')),
  decided_by       UUID REFERENCES users(id),
  decided_at       TIMESTAMPTZ,
  note             TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_device_review ON device_review_queue(dispute_id, device_id, COALESCE(related_user_id, '00000000-0000-0000-0000-000000000000'::uuid));
CREATE INDEX IF NOT EXISTS idx_device_review_open ON device_review_queue(created_at) WHERE status = 'open';
