-- G8 / PR-8 ön koşulu: agency_commissions tablosunun CANLI durumunu SALT OKUNUR olarak doğrular.
-- Hiçbir satırı, istatistiği ya da ayarı değiştirmez: oturum READ ONLY açılır ve sonda ROLLBACK edilir.
-- İstatistikler SIFIRLANMAZ (pg_stat_reset çağrılmaz); yalnız okunur.
--
-- Terminal gerekmez: sunucu paneli → "Mutabakat kanıtı" → "Taban al" aynı sayıyı (bekleyen/ödenmiş/toplam/ilk/son)
-- salt okunur oturumda yazar. Bu dosya, veritabanı yöneticisinin ayrıntılı kontrolü içindir:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f tools/sql/salt_okunur_agency_commissions.sql
--
-- Beklenen (PR-8'e geçiş koşulu): 1) satır sayısı 0; 2) tabloya bağlanan yabancı anahtar, görünüm, tetikleyici yok;
-- 3) pg_stat_user_tables'ta n_tup_ins = 0 (istatistik son sıfırlamadan beri sayar; "stats_reset" ile birlikte okunur).
-- Satır varsa: PR-8 YAPILMAZ; satırlar ve dönemleri owner ile birlikte incelenir (geçmiş hakediş kaybı olmamalı).

BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '2s';

\echo '1) Tablo var mı?'
SELECT to_regclass('public.agency_commissions') AS tablo;

\echo '2) Satır sayısı, durum ve tutar (diamond_amount), ilk/son kayıt'
SELECT status, count(*) AS satir, coalesce(sum(diamond_amount), 0) AS diamond, min(created_at) AS ilk, max(created_at) AS son
FROM agency_commissions GROUP BY status
UNION ALL
SELECT 'TOPLAM', count(*), coalesce(sum(diamond_amount), 0), min(created_at), max(created_at) FROM agency_commissions;

\echo '3) Dönem bazında (varsa)'
SELECT period, status, count(*) AS satir, sum(diamond_amount) AS diamond FROM agency_commissions GROUP BY period, status ORDER BY period;

\echo '4) Bu tabloya bağlanan yabancı anahtarlar (başka tablo agency_commissions''a referans veriyor mu?)'
SELECT conname, conrelid::regclass AS baglanan_tablo FROM pg_constraint WHERE confrelid = 'public.agency_commissions'::regclass;

\echo '5) Bu tabloyu kullanan görünümler / kurallar'
SELECT DISTINCT v.oid::regclass AS gorunum
FROM pg_depend d JOIN pg_rewrite r ON r.oid = d.objid JOIN pg_class v ON v.oid = r.ev_class
WHERE d.refobjid = 'public.agency_commissions'::regclass AND v.oid <> 'public.agency_commissions'::regclass;

\echo '6) Tetikleyiciler (iç tetikleyiciler hariç)'
SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.agency_commissions'::regclass AND NOT tgisinternal;

\echo '7) Yazım istatistiği (son sıfırlamadan beri; sıfırlanmaz)'
SELECT s.n_tup_ins, s.n_tup_upd, s.n_tup_del, s.n_live_tup, s.last_autoanalyze, d.stats_reset
FROM pg_stat_user_tables s CROSS JOIN pg_stat_database d
WHERE s.relid = 'public.agency_commissions'::regclass AND d.datname = current_database();

\echo '8) Uygulama rolünün yetkisi (beklenen: SELECT, INSERT; UPDATE/DELETE yok)'
SELECT grantee, string_agg(privilege_type, ', ' ORDER BY privilege_type) AS yetkiler
FROM information_schema.role_table_grants WHERE table_name = 'agency_commissions' GROUP BY grantee;

ROLLBACK;
