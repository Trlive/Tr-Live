-- Paket 1: PostgreSQL rol ayrımı. Tekrar çalıştırılabilir (her çalıştırmada aynı sonuç). Süper kullanıcıyla çalıştırılır.
-- Değişkenler (psql): :'app_pw', :'mig_pw', :'ro_pw', :'fin_pw'. db_roles.sh bunları standart girdiden verir (komut satırına yazılmaz).
--
--   trlive        : mevcut süper kullanıcı (Docker'ın ilk kullanıcısı). Yalnızca elle yönetim, yedek ve sunucu paneli.
--   trlive_owner  : NOLOGIN. Tabloların, dizilerin, fonksiyonların sahibi.
--   trlive_migrator: LOGIN. Yalnızca migration; oturum başında SET ROLE trlive_owner.
--   trlive_app    : LOGIN. Uygulama: tablolarda okuma/yazma, dizileri kullanma. DDL yok, süper değil.
--   trlive_ro     : LOGIN. Yalnızca okuma (rapor).
--   trlive_minter : NOLOGIN işaret rolü. "Mali kayıt (Coin/Fasulye/bayi mint, onay) yazabilir" izni. Guard bunu arar.
--   trlive_finance: LOGIN. Uygulamanın yalnızca İŞLETME SAHİBİ (requireOwner) mali uçlarının kullandığı AYRI bağlantı.
--                   trlive_app yetkilerini miras alır + trlive_minter'dır. trlive_app bu bağlantıya DÖNÜŞEMEZ (ayrı şifre).
--
-- Veriye DOKUNMAZ: yalnızca sahiplik ve yetki değişir. Hiçbir satır eklenmez, silinmez, güncellenmez.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trlive_owner') THEN CREATE ROLE trlive_owner NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trlive_migrator') THEN CREATE ROLE trlive_migrator LOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trlive_app') THEN CREATE ROLE trlive_app LOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trlive_ro') THEN CREATE ROLE trlive_ro LOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trlive_minter') THEN CREATE ROLE trlive_minter NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trlive_finance') THEN CREATE ROLE trlive_finance LOGIN; END IF;
END $$;

ALTER ROLE trlive_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE trlive_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT PASSWORD :'mig_pw';
ALTER ROLE trlive_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT PASSWORD :'app_pw';
ALTER ROLE trlive_ro LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT PASSWORD :'ro_pw';
ALTER ROLE trlive_minter NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
-- trlive_finance: ayrı şifre, trlive_app yetkilerini MİRAS ALIR (INHERIT) + minter işareti. Yalnızca mali uçlar kullanır.
ALTER ROLE trlive_finance LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT PASSWORD :'fin_pw';
GRANT trlive_owner TO trlive_migrator;
-- Mint işareti: migration (şema sahibi), ayrı finans bağlantısı. trlive_app'e VERİLMEZ (ele geçirilse de mint yapamaz).
GRANT trlive_minter TO trlive_owner, trlive_finance;
-- trlive_finance, uygulamanın veri yetkilerini (okuma/yazma) trlive_app üzerinden miras alır; ama ek olarak minter'dır.
GRANT trlive_app TO trlive_finance;

DO $$
BEGIN
  EXECUTE format('GRANT CONNECT, TEMPORARY ON DATABASE %I TO trlive_app, trlive_migrator, trlive_finance', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO trlive_ro', current_database());
END $$;
GRANT USAGE, CREATE ON SCHEMA public TO trlive_owner;
GRANT USAGE ON SCHEMA public TO trlive_app, trlive_ro, trlive_migrator;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- Sahiplik: public şemasındaki tablolar, görünümler, diziler, fonksiyonlar ve türler. Eklentiye ait nesneler (pgcrypto)
-- atlanır. Tabloya bağlı (SERIAL) diziler tabloyla birlikte geçer.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.oid::regclass AS obj, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('ALTER %s %s OWNER TO trlive_owner',
      CASE r.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' WHEN 'f' THEN 'FOREIGN TABLE' ELSE 'TABLE' END, r.obj);
  END LOOP;
  FOR r IN
    SELECT c.oid::regclass AS obj FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'S' AND pg_get_userbyid(c.relowner) <> 'trlive_owner'
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype IN ('a', 'i', 'e'))
  LOOP
    EXECUTE format('ALTER SEQUENCE %s OWNER TO trlive_owner', r.obj);
  END LOOP;
  FOR r IN
    SELECT p.oid::regprocedure AS obj FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prokind IN ('f', 'p')
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('ALTER ROUTINE %s OWNER TO trlive_owner', r.obj);
  END LOOP;
  FOR r IN
    SELECT t.oid::regtype AS obj FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typtype IN ('e', 'd') -- enum, domain
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_type'::regclass AND d.objid = t.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('ALTER TYPE %s OWNER TO trlive_owner', r.obj);
  END LOOP;
END $$;

-- Yetkiler: uygulama okuma/yazma; salt okunur rol yalnızca okuma.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO trlive_app;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO trlive_app;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO trlive_ro;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO trlive_ro;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO trlive_app, trlive_ro;

-- Gelecekte migration'ın (trlive_owner olarak) oluşturacağı nesneler de aynı yetkileri alsın.
ALTER DEFAULT PRIVILEGES FOR ROLE trlive_owner IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO trlive_app;
ALTER DEFAULT PRIVILEGES FOR ROLE trlive_owner IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO trlive_app;
ALTER DEFAULT PRIVILEGES FOR ROLE trlive_owner IN SCHEMA public GRANT SELECT ON TABLES TO trlive_ro;
ALTER DEFAULT PRIVILEGES FOR ROLE trlive_owner IN SCHEMA public GRANT SELECT ON SEQUENCES TO trlive_ro;

-- ---- Finansal tablolar: en az yetki (koda göre; denetim: backend/test/db_roles_grants.test.js) ----
-- Aşağıdaki @ satırları testin okuduğu POLİTİKADIR; SQL bu listelerle aynı olmalıdır. Yeni bir migration bu tablolara
-- sütun eklerse ya da kod yeni bir sütunu güncellemeye başlarsa liste ve test birlikte güncellenir; sonra bu dosya
-- panelden tekrar çalıştırılır (tekrar çalıştırılabilir).
--
-- 1) Yalnızca eklenebilir defterler: uygulama okur ve ekler; geçmiş satırları DEĞİŞTİREMEZ, SİLEMEZ, BOŞALTAMAZ.
-- @append-only: wallet_transactions, gift_transactions, usd_transactions, usd_coin_exchanges, usd_dealer_transfers, period_diamond_conversions, agency_commissions, payment_events, game_wallet_tx, activity_ledger, financial_audit_logs, gc_wallet_tx, coin_debt_offsets
-- 2) Durum alanları güncellenen kayıtlar: yalnızca listelenen sütunlar güncellenebilir (tutar / kişi / tarih sütunları
--    değiştirilemez); silme yok.
-- @update usd_withdrawals: status, admin_note, decided_by, decided_at
-- @update host_statements: converted_diamonds, converted_coins, advance_cents, status, paid_at, paid_by, pay_note
-- @update agency_statements: status, paid_at, paid_by, pay_note
-- @update assistant_statements: status, paid_at, paid_by, pay_note
-- @update referral_statements: status, paid_at, paid_by, pay_note
-- @update salary_advances: applied_period_id
-- @update salary_transfer_runs: finished_at, paid_count, paid_cents, skipped_count
-- @update payout_periods: wallet_mode
-- @update agency_transfers: status, decided_at, decided_by, note
-- @update dealer_transactions: status
-- @update dealer_topup_requests: status, reviewed_by, reviewed_at, review_note
-- @update dealer_api_orders: transaction_id
-- @update payment_orders: pay_data, status, note, paid_at, provider_ref, decided_by
-- @update play_purchases: consumed, status, voided_at, clawback_coins
-- @update fx_rates: status, approved_by, approved_at
-- @update finance_switches: value, updated_by, updated_at
-- @update kyc_profiles: legal_name_enc, legal_name_hash, key_id, id_country, document_type, document_ref, status, verified_by, verified_at, note
-- @update payout_accounts: method_label, status, evidence_ref, decided_by, decided_at, decision_note
-- @update payment_disputes: status, decided_by, decided_at, note, evidence_ref, coins_reversed, coins_debt
-- @update coin_debts: coins_recovered, status, closed_by, closed_at, note
-- @update finance_restrictions: lifted_at, lifted_by, lift_note
-- @update device_review_queue: status, decided_by, decided_at, note
-- 3) Bakiye tabloları: bakiye sütunları her işlemde güncellendiği için tablo düzeyinde UPDATE gerekir (risk ve önlem:
--    teslim raporu). Silme yok. agencies: maaş kayıtları ona ON DELETE CASCADE ile bağlı; silinirse geçmiş de silinirdi.
-- @no-delete: users, dealer_accounts, agencies
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY string_to_array('wallet_transactions,gift_transactions,usd_transactions,usd_coin_exchanges,usd_dealer_transfers,period_diamond_conversions,agency_commissions,payment_events,game_wallet_tx,activity_ledger,financial_audit_logs,gc_wallet_tx,coin_debt_offsets', ',') LOOP
    IF to_regclass(t) IS NOT NULL THEN
      EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON %I FROM trlive_app', t);
      EXECUTE format('GRANT SELECT, INSERT ON %I TO trlive_app', t);
    END IF;
  END LOOP;
  FOREACH t IN ARRAY string_to_array('users,dealer_accounts,agencies', ',') LOOP
    IF to_regclass(t) IS NOT NULL THEN EXECUTE format('REVOKE DELETE, TRUNCATE ON %I FROM trlive_app', t); END IF;
  END LOOP;
END $$;
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('usd_withdrawals', 'status, admin_note, decided_by, decided_at'),
    ('host_statements', 'converted_diamonds, converted_coins, advance_cents, status, paid_at, paid_by, pay_note'),
    ('agency_statements', 'status, paid_at, paid_by, pay_note'),
    ('assistant_statements', 'status, paid_at, paid_by, pay_note'),
    ('referral_statements', 'status, paid_at, paid_by, pay_note'),
    ('salary_advances', 'applied_period_id'),
    ('salary_transfer_runs', 'finished_at, paid_count, paid_cents, skipped_count'),
    ('payout_periods', 'wallet_mode'),
    ('agency_transfers', 'status, decided_at, decided_by, note'),
    ('dealer_transactions', 'status'),
    ('dealer_topup_requests', 'status, reviewed_by, reviewed_at, review_note'),
    ('dealer_api_orders', 'transaction_id'),
    ('payment_orders', 'pay_data, status, note, paid_at, provider_ref, decided_by'),
    ('play_purchases', 'consumed, status, voided_at, clawback_coins'),
    ('fx_rates', 'status, approved_by, approved_at'),
    ('finance_switches', 'value, updated_by, updated_at'),
    ('kyc_profiles', 'legal_name_enc, legal_name_hash, key_id, id_country, document_type, document_ref, status, verified_by, verified_at, note'),
    ('payout_accounts', 'method_label, status, evidence_ref, decided_by, decided_at, decision_note'),
    ('payment_disputes', 'status, decided_by, decided_at, note, evidence_ref, coins_reversed, coins_debt'),
    ('coin_debts', 'coins_recovered, status, closed_by, closed_at, note'),
    ('finance_restrictions', 'lifted_at, lifted_by, lift_note'),
    ('device_review_queue', 'status, decided_by, decided_at, note')
  ) v(tbl, cols) LOOP
    IF to_regclass(r.tbl) IS NOT NULL THEN
      -- Tablo düzeyindeki UPDATE kaldırılınca sütun düzeyindekiler de kalkar; sonra yalnızca izinli sütunlar verilir.
      EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON %I FROM trlive_app', r.tbl);
      EXECUTE format('GRANT UPDATE (%s) ON %I TO trlive_app', r.cols, r.tbl);
    END IF;
  END LOOP;
END $$;

-- 4) Mali işlem sahipleri (migration 128): uygulama yalnızca OKUR. Listeyi sunucu (kurulum / sunucu paneli) yazar;
--    uygulama ele geçirilse bile kendini owner listesine ekleyemez.
-- @read-only: finance_owners
DO $$
BEGIN
  IF to_regclass('finance_owners') IS NOT NULL THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON finance_owners FROM trlive_app;
    GRANT SELECT ON finance_owners TO trlive_app;
  END IF;
END $$;
