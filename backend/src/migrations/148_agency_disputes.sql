-- 148: Ajans ↔ yayıncı uyuşmazlık kaydı (yönetim panelinden takip).
--
-- YALNIZ EKLER. Mevcut ajans, yayıncı, transfer, maaş ve Coin kayıtlarına dokunulmaz; hiçbir satır silinmez.
--
-- Amaç kayıt ve takip: yayıncı ya da ajans sahibi karşı tarafla ilgili bir uyuşmazlığı platforma bildirir, yönetim
-- incelemeye alır ve yazılı bir sonuçla kapatır. Bu tablo HİÇBİR ticari kural, oran ya da otomatik para hareketi
-- tanımlamaz: kapanış kararı yalnız metindir. Para ya da ajans değişikliği gerekiyorsa mevcut yetkili uçlarla
-- (transfer kararı, maaş düzeltmesi vb.) ayrıca ve kendi denetim kaydıyla yapılır.
--
-- Durumlar: open (yeni) → in_review (yönetim inceliyor) → resolved (çözüldü) | rejected (yersiz bulundu).
-- Kapanan kayıt yeniden açılmaz; aynı konu için yeni kayıt açılır.
-- Aynı ajans + yayıncı + konu için aynı anda yalnız bir açık kayıt olabilir (benzersiz kısmi indeks).
-- Her durum değişikliği agency_dispute_events'e eklenir (geçmiş); kararı veren personel ayrıca financial_audit_logs'a yazılır.
--
-- Geri alma: tools/sql/geri_al_148_agency_disputes.sql

CREATE TABLE IF NOT EXISTS agency_disputes(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id UUID NOT NULL REFERENCES agencies(id),
  user_id UUID NOT NULL REFERENCES users(id),             -- uyuşmazlığın taraf olan yayıncısı
  opened_by UUID NOT NULL REFERENCES users(id),
  opener_side TEXT NOT NULL CHECK (opener_side IN ('broadcaster', 'agency')),
  topic TEXT NOT NULL CHECK (topic IN ('transfer', 'earnings', 'contract', 'conduct', 'other')),
  transfer_id UUID REFERENCES agency_transfers(id),
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 10 AND 1000),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_review', 'resolved', 'rejected')),
  resolution TEXT CHECK (resolution IS NULL OR char_length(resolution) <= 1000),
  decided_by UUID REFERENCES users(id),
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((status IN ('resolved', 'rejected')) = (decided_at IS NOT NULL AND resolution IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_agency_dispute_open
  ON agency_disputes(agency_id, user_id, topic) WHERE status IN ('open', 'in_review');
CREATE INDEX IF NOT EXISTS idx_agency_dispute_status ON agency_disputes(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agency_dispute_agency ON agency_disputes(agency_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agency_dispute_user ON agency_disputes(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agency_dispute_opener ON agency_disputes(opened_by) WHERE status IN ('open', 'in_review');

CREATE TABLE IF NOT EXISTS agency_dispute_events(
  id BIGSERIAL PRIMARY KEY,
  dispute_id UUID NOT NULL REFERENCES agency_disputes(id),
  actor_id UUID REFERENCES users(id),
  action TEXT NOT NULL CHECK (action IN ('opened', 'in_review', 'resolved', 'rejected')),
  note TEXT CHECK (note IS NULL OR char_length(note) <= 1000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_agency_dispute_events ON agency_dispute_events(dispute_id, id);
