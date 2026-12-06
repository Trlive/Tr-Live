-- Bayi satışları: son 90 gün özeti (karar 11.3 limitleri için). YALNIZ OKUR.
--
-- Ne yapar: `dealer_transactions` içindeki kullanıcıya satışları (type = 'sale', iade edilenler hariç) özetler.
-- Ne yapmaz: hiçbir satırı yazmaz, değiştirmez, silmez. İşlem READ ONLY açılır ve sonunda ROLLBACK edilir; yazmaya
-- çalışan bir komut olsaydı PostgreSQL reddederdi.
-- Kişisel veri: kullanıcı adı, kimlik, bayi adı ya da tutar dışı bilgi ÇIKMAZ. Bayiler yalnız sıra numarasıyla görünür.
--
-- Çalıştırma (salt okunur hesapla, ör. trlive_ro):
--   psql "$RO_DATABASE_URL" -X -A -F ' | ' -f tools/sql/rapor_bayi_satis_90gun.sql > bayi_rapor.txt
-- Çıktıyı (bayi_rapor.txt) iletmeniz yeterli.
--
-- Günler Türkiye saatine göre (Europe/Istanbul) gruplanır.

BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '120s';
SET LOCAL TIME ZONE 'Europe/Istanbul';

-- Ortak süzgeç (her sorgunun başına eklenir; READ ONLY işlemde geçici görünüm bile oluşturulamaz).
\set S 'WITH s AS (SELECT t.dealer_id, t.user_id, t.coin_amount::numeric AS coins, t.created_at FROM dealer_transactions t WHERE t.type = ''sale'' AND t.status <> ''refunded'' AND t.user_id IS NOT NULL AND t.created_at >= NOW() - INTERVAL ''90 days'')'

\echo '== 1. Genel'
:S
SELECT COUNT(*) AS satis_sayisi, COALESCE(SUM(coins), 0) AS toplam_coin, COUNT(DISTINCT dealer_id) AS bayi_sayisi,
       COUNT(DISTINCT user_id) AS alici_sayisi, MIN(created_at)::date AS ilk_gun, MAX(created_at)::date AS son_gun
  FROM s;

\echo '== 2. Tek satış tutarı (Coin)'
:S
SELECT MAX(coins) AS en_buyuk,
       percentile_disc(0.99) WITHIN GROUP (ORDER BY coins) AS p99,
       percentile_disc(0.95) WITHIN GROUP (ORDER BY coins) AS p95,
       percentile_disc(0.50) WITHIN GROUP (ORDER BY coins) AS ortanca
  FROM s;

\echo '== 3. Bayi başına günlük satış toplamı (Coin)'
:S, d AS (SELECT dealer_id, created_at::date AS gun, SUM(coins) AS c FROM s GROUP BY 1, 2)
SELECT MAX(c) AS en_buyuk_gun,
       percentile_disc(0.99) WITHIN GROUP (ORDER BY c) AS p99,
       percentile_disc(0.95) WITHIN GROUP (ORDER BY c) AS p95,
       COUNT(*) AS bayi_gun_sayisi
  FROM d;

\echo '== 4. Kullanıcı başına bayilerden günlük alınan Coin'
:S, d AS (SELECT user_id, created_at::date AS gun, SUM(coins) AS c FROM s GROUP BY 1, 2)
SELECT MAX(c) AS en_buyuk_gun,
       percentile_disc(0.99) WITHIN GROUP (ORDER BY c) AS p99,
       percentile_disc(0.95) WITHIN GROUP (ORDER BY c) AS p95,
       COUNT(*) AS kullanici_gun_sayisi
  FROM d;

\echo '== 5. Tüm bayiler: saatlik toplam (donma eşiği için)'
:S, h AS (SELECT date_trunc('hour', created_at) AS saat, SUM(coins) AS c FROM s GROUP BY 1),
     son30 AS (SELECT SUM(coins) / (30 * 24.0) AS ort FROM s WHERE created_at >= NOW() - INTERVAL '30 days')
SELECT (SELECT MAX(c) FROM h) AS en_yogun_saat,
       ROUND((SELECT ort FROM son30), 0) AS son30_saatlik_ortalama,
       ROUND((SELECT MAX(c) FROM h WHERE saat >= NOW() - INTERVAL '30 days') / NULLIF((SELECT ort FROM son30), 0), 1) AS son30_en_yogun_kat;

\echo '== 6. En büyük 10 tek satış (kimlik yok)'
:S
SELECT created_at::date AS gun, coins AS coin, 'bayi#' || DENSE_RANK() OVER (ORDER BY dealer_id) AS bayi_sira
  FROM s ORDER BY coins DESC LIMIT 10;

\echo '== 7. Bayi başına en büyük gün (kimlik yok)'
:S, d AS (SELECT dealer_id, created_at::date AS gun, SUM(coins) AS c FROM s GROUP BY 1, 2)
SELECT 'bayi#' || ROW_NUMBER() OVER (ORDER BY MAX(c) DESC) AS bayi_sira, MAX(c) AS en_buyuk_gun, COUNT(*) AS satis_yapilan_gun
  FROM d GROUP BY dealer_id ORDER BY 2 DESC LIMIT 20;

ROLLBACK;
