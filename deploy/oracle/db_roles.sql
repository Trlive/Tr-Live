-- Paket 1: PostgreSQL rol ayrımı. Tekrar çalıştırılabilir (her çalıştırmada aynı sonuç). Süper kullanıcıyla çalıştırılır.
-- Değişkenler (psql): :'app_pw', :'mig_pw', :'ro_pw'. db_roles.sh bunları standart girdiden verir (komut satırına yazılmaz).
--
--   trlive        : mevcut süper kullanıcı (Docker'ın ilk kullanıcısı). Yalnızca elle yönetim, yedek ve sunucu paneli.
--   trlive_owner  : NOLOGIN. Tabloların, dizilerin, fonksiyonların sahibi.
--   trlive_migrator: LOGIN. Yalnızca migration; oturum başında SET ROLE trlive_owner.
--   trlive_app    : LOGIN. Uygulama: tablolarda okuma/yazma, dizileri kullanma. DDL yok, süper değil.
--   trlive_ro     : LOGIN. Yalnızca okuma (rapor).
--
-- Veriye DOKUNMAZ: yalnızca sahiplik ve yetki değişir. Hiçbir satır eklenmez, silinmez, güncellenmez.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trlive_owner') THEN CREATE ROLE trlive_owner NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trlive_migrator') THEN CREATE ROLE trlive_migrator LOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trlive_app') THEN CREATE ROLE trlive_app LOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trlive_ro') THEN CREATE ROLE trlive_ro LOGIN; END IF;
END $$;

ALTER ROLE trlive_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE trlive_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT PASSWORD :'mig_pw';
ALTER ROLE trlive_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT PASSWORD :'app_pw';
ALTER ROLE trlive_ro LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT PASSWORD :'ro_pw';
GRANT trlive_owner TO trlive_migrator;

DO $$
BEGIN
  EXECUTE format('GRANT CONNECT, TEMPORARY ON DATABASE %I TO trlive_app, trlive_migrator', current_database());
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

-- Mali denetim kaydı uygulama için yalnızca eklenebilir (değiştirilemez, silinemez).
REVOKE UPDATE, DELETE, TRUNCATE ON financial_audit_logs FROM trlive_app;
