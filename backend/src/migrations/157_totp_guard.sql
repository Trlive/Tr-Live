-- İki adımlı doğrulama (TOTP) koruması — güvenlik denetimi bulgusu SEC-03.
--
-- Önceki durum: 6 haneli kodun hatalı deneme sınırı yalnız "IP + kullanıcı adı" başına ve sunucu belleğindeydi.
-- Şifresi ele geçirilmiş bir hesapta saldırgan çok sayıda IP'den kod deneyebiliyordu (ve iki sunuculu kurulumda
-- sayaçlar paylaşılmıyordu). Ayrıca aynı kod geçerlilik penceresinde (~90 sn) tekrar kullanılabiliyordu.
--
-- Bu tablo hesap başına kalıcı sayaç tutar: art arda 10 hatalı kodda kod doğrulaması 15 dakika kapanır (şifre girişi
-- değil, yalnız 2FA kodu). Son kabul edilen zaman adımı saklanır; aynı veya daha eski adımın kodu reddedilir.
-- Yalnız EKLEME; users tablosuna dokunmaz. Geri alma: DROP TABLE totp_guard; (kod tablo yoksa çalışmaz, birlikte geri alınmalı).
CREATE TABLE IF NOT EXISTS totp_guard (
  user_id       UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  fails         INTEGER NOT NULL DEFAULT 0 CHECK (fails >= 0),
  locked_until  TIMESTAMPTZ,
  last_step     BIGINT,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
