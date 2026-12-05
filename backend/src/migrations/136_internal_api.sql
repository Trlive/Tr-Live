-- İki sunuculu mimari (docs/IKI_SUNUCU_NIHAI_MIMARI.md §2): sunucular arası iç API'nin veritabanı altyapısı.
-- FINANCE_MODE=local (varsayılan, bugünkü tek sunucu) iken bu tablolar BOŞ kalır; hiçbir mevcut akış onlara yazmaz.
-- Mali tablo, bakiye ya da mevcut veri değişmez. Geri alma: tools/sql/geri_al_136_internal_api.sql (üç tabloyu siler).

-- Giden çağrı kuyruğu (outbox): işlem ve kuyruk satırı AYNI veritabanı işleminde yazılır, gönderim sonra yapılır.
-- Karşı sunucu kapalıysa üstel gecikmeyle yeniden denenir; 7 gün sonra 'dead' olur ve uyarı verilir.
CREATE TABLE IF NOT EXISTS internal_outbox (
  id              bigserial PRIMARY KEY,
  target          text NOT NULL CHECK (target ~ '^[a-z][a-z0-9_]{0,31}$'),
  path            text NOT NULL CHECK (path ~ '^/internal/[a-z0-9_/-]{1,120}$'),
  idem_key        text NOT NULL UNIQUE CHECK (length(idem_key) BETWEEN 8 AND 200),
  body            jsonb NOT NULL DEFAULT '{}'::jsonb,
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'dead')),
  attempts        integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT NOW(),
  last_error      text,
  created_at      timestamptz NOT NULL DEFAULT NOW(),
  sent_at         timestamptz
);
CREATE INDEX IF NOT EXISTS internal_outbox_due_idx ON internal_outbox(next_attempt_at) WHERE status = 'pending';

-- Gelen isteklerin tekrar koruması (HMAC nonce, 10 dk). Çok süreçli kurulumda bellek yerine burada tutulur.
CREATE TABLE IF NOT EXISTS internal_nonces (
  nonce   text PRIMARY KEY CHECK (nonce ~ '^[0-9a-f]{32}$'),
  seen_at timestamptz NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS internal_nonces_seen_idx ON internal_nonces(seen_at);

-- Gelen iç çağrıların idempotency kaydı (30 gün): aynı anahtarla gelen ikinci çağrı işi TEKRAR YAPMAZ, ilk yanıtı döner.
-- Kayıt, işin kendisiyle aynı veritabanı işleminde yazılır (ya ikisi birden ya hiçbiri).
CREATE TABLE IF NOT EXISTS internal_idempotency (
  idem_key   text PRIMARY KEY CHECK (length(idem_key) BETWEEN 8 AND 200),
  route      text NOT NULL,
  status     integer,
  response   jsonb,
  created_at timestamptz NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS internal_idempotency_created_idx ON internal_idempotency(created_at);
