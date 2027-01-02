-- Arkadaş olmayana ücretli mesaj (2.200.0): gönderen, arkadaş olmadığı kişiye toplam en çok 3 mesaj gönderebilir; her biri
-- 1.000 Coin. Sayaç burada durur: mesaj geçmişi temizlense de, sohbet silinse de hak geri gelmez.
CREATE TABLE IF NOT EXISTS dm_stranger_sends(
  sender_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  receiver_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sent SMALLINT NOT NULL CHECK (sent BETWEEN 1 AND 3),
  coins_spent BIGINT NOT NULL DEFAULT 0 CHECK (coins_spent >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (sender_id, receiver_id),
  CHECK (sender_id <> receiver_id)
);
CREATE INDEX IF NOT EXISTS idx_dm_stranger_receiver ON dm_stranger_sends(receiver_id);
