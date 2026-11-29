-- 126: Paket 1 — oturumda iki adımlı doğrulama bilgisi.
-- Oturum, iki adımlı doğrulama kodu girilerek açıldıysa (ya da 2FA bu oturumda kurulduysa) mfa_at dolu olur.
-- Ayrıcalıklı işlemler (owner, admin, support) yalnızca mfa_at dolu oturumla yapılabilir. Google / Facebook ile ya da
-- cihaz bilgisi olmadan açılan oturumlarda kod sorulmadığı için bu alan boş kalır ve bu oturumlar ayrıcalıklı işlem yapamaz.
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS mfa_at TIMESTAMPTZ;
