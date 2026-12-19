-- F3 / PR-7a: Kimlik doğrulama kaydı, ödeme alıcısı hesapları ve şifreli ödeme bilgisi. Yalnız EKLEME.
--
-- Şifreleme uygulamada yapılır (AES-256-GCM, anahtar sunucu ortamında FIN_DATA_KEYS; veritabanında ve depoda ANAHTAR YOK).
-- Veritabanında yalnız şifreli metin, anahtar kimliği, HMAC özeti ve maskeli gösterim durur.
--   *_hash: HMAC-SHA256(normalize(değer)) — aynı IBAN'ı / adı şifre çözmeden karşılaştırmak için.
--
-- kyc_profiles: kullanıcının yönetimce doğrulanan yasal adı (şifreli) ve durum. Belge görüntüsü / kimlik numarası TUTULMAZ;
--   yalnız dış doğrulama referansı (document_ref) yazılabilir.
-- payout_accounts: kullanıcının ödeme hesapları. Kendi adına (ownership 'self') ve adı yasal adla eşleşen geçerli IBAN
--   'verified' olur; üçüncü kişi hesabı ya da IBAN dışı yöntem 'review' kalır, owner belgeyle onaylamadan ödeme yapılmaz.
-- usd_withdrawals: anahtar tanımlıysa yeni taleplerde ödeme bilgisi şifreli yazılır; account sütununda maskeli değer kalır.
--   Eski talepler değiştirilmez; isteğe bağlı şifreleme betiği: tools/finance/encrypt_withdrawal_accounts.mjs.
CREATE TABLE IF NOT EXISTS kyc_profiles (
  user_id          UUID PRIMARY KEY REFERENCES users(id),
  legal_name_enc   BYTEA NOT NULL,
  legal_name_hash  CHAR(64) NOT NULL,
  key_id           VARCHAR(16) NOT NULL,
  id_country       CHAR(2),
  document_type    VARCHAR(20) CHECK (document_type IS NULL OR document_type IN ('national_id', 'passport', 'residence', 'other')),
  document_ref     VARCHAR(80),                          -- dış doğrulama hizmetinin referansı (belge numarası DEĞİL)
  status           VARCHAR(10) NOT NULL CHECK (status IN ('approved', 'rejected', 'revoked')),
  verified_by      UUID REFERENCES users(id),
  verified_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  note             TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payout_accounts (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            UUID NOT NULL REFERENCES users(id),
  method             VARCHAR(20) NOT NULL CHECK (method IN ('iban', 'other')),
  method_label       VARCHAR(60) NOT NULL,
  account_enc        BYTEA NOT NULL,
  account_hash       CHAR(64) NOT NULL,
  key_id             VARCHAR(16) NOT NULL,
  account_masked     VARCHAR(120) NOT NULL,
  iban_country       CHAR(2),
  holder_name_hash   CHAR(64),
  ownership          VARCHAR(12) NOT NULL CHECK (ownership IN ('self', 'third_party', 'unknown')),
  status             VARCHAR(10) NOT NULL CHECK (status IN ('verified', 'review', 'rejected', 'revoked')),
  evidence_ref       VARCHAR(200),                       -- üçüncü kişi / manuel doğrulama belgesi referansı
  decided_by         UUID REFERENCES users(id),
  decided_at         TIMESTAMPTZ,
  decision_note      TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, account_hash)
);
CREATE INDEX IF NOT EXISTS idx_payout_accounts_hash ON payout_accounts(account_hash);
CREATE INDEX IF NOT EXISTS idx_payout_accounts_review ON payout_accounts(created_at) WHERE status = 'review';

ALTER TABLE usd_withdrawals ADD COLUMN IF NOT EXISTS payout_account_id UUID REFERENCES payout_accounts(id);
ALTER TABLE usd_withdrawals ADD COLUMN IF NOT EXISTS account_enc BYTEA;
ALTER TABLE usd_withdrawals ADD COLUMN IF NOT EXISTS account_key_id VARCHAR(16);
ALTER TABLE usd_withdrawals ADD COLUMN IF NOT EXISTS account_hash CHAR(64);
ALTER TABLE usd_withdrawals ADD COLUMN IF NOT EXISTS kyc_checked BOOLEAN NOT NULL DEFAULT FALSE;
