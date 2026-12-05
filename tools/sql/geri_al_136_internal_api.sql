-- Migration 136'yı geri alır (iç API tabloları). FINANCE_MODE=local iken tablolar boştur; mali veri içermez.
-- Önce FINANCE_MODE=local olduğundan ve internal_outbox'ta 'pending' satır kalmadığından emin olun:
--   SELECT status, count(*) FROM internal_outbox GROUP BY status;
BEGIN;
DROP TABLE IF EXISTS internal_outbox;
DROP TABLE IF EXISTS internal_nonces;
DROP TABLE IF EXISTS internal_idempotency;
DELETE FROM schema_migrations WHERE version = '136';
COMMIT;
