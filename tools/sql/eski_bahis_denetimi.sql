-- ESKİ BAHİS / KING BAHSİ / WILD KING KALINTILARI — YALNIZCA OKUMA (SELECT) DENETİMİ
-- ---------------------------------------------------------------------------------------------------------------------------
-- Amaç: eski adların CANLI veritabanında TAM OLARAK hangi tabloda, kaç satırda durduğunu ve bu satırların mali kayıt mı katalog kaydı mı
-- olduğunu görmek. Bu dosya hiçbir şeyi değiştirmez (INSERT/UPDATE/DELETE/DDL yok; deploy_legacy.test.js bunu denetler).
-- Çalıştırma: psql ya da herhangi bir SQL istemcisi, salt okunur bir kullanıcıyla. Bölüm G büyük tablolarda yavaş olabilir; düşük trafikte çalıştırın.
-- Yorumlama: A, B ve H bölümleri KATALOG kayıtlarıdır (panelde görünenler; migration 131 bunları kapatır/arşivler). C-F ve G'deki mali tablolar
-- GERÇEK FİNANSAL/DENETİM KAYITLARIDIR: silinmez ve değiştirilmez; yalnızca gösterim katmanı (API) eski metni maskeler.
-- ---------------------------------------------------------------------------------------------------------------------------

-- Kalıp (PostgreSQL düzenli ifadesi, büyük/küçük harf duyarsız)
-- (bahis | bahsi | bahse | bet(s) | betting | wager | "wild king" | "king bahsi/bet")
-- Aşağıdaki sorguların her birinde aynı kalıp yinelenir; değiştirmek isterseniz hepsinde değiştirin.

-- A) KATALOG: etkinlikler (panel → Etkinlikler / Oda Etkinlikleri). enabled = çalışıyor mu, coin_api_acik = imza anahtarı girili mi (Coin hareketi yapabilir mi)
SELECT 'etkinlik' AS tur, id::text AS kimlik, title AS ad, subtitle AS aciklama, enabled, (to_jsonb(a) ->> 'archived_at') AS arsiv,
       (app_secret <> '') AS coin_api_acik, link_url
  FROM activity_items a
 WHERE title ~* '(bahis|\mbahsi\M|\mbahse\M|\mbets?\M|\mbetting\M|\mwager|wild[ _-]*king|king[ _-]*(bah|bet))'
    OR subtitle ~* '(bahis|\mbahsi\M|\mbahse\M|\mbets?\M|\mbetting\M|\mwager|wild[ _-]*king|king[ _-]*(bah|bet))';

-- B) KATALOG: oyun paketleri (panel → Oyun Paketleri). trusted = ham veritabanı erişimi var mı (güvenilir paket defter satırı yazabilir)
SELECT 'paket' AS tur, id AS kimlik, name AS ad, version, enabled, trusted, manifest->'activity'->>'title' AS etkinlik_basligi
  FROM game_plugins
 WHERE id ~* '(bahis|bahsi|bahse|\mbets?\M|\mbetting\M|\mwager|wild[ _-]*king|king[ _-]*(bah|bet))'
    OR name ~* '(bahis|\mbahsi\M|\mbahse\M|\mbets?\M|\mbetting\M|\mwager|wild[ _-]*king|king[ _-]*(bah|bet))'
    OR COALESCE(manifest->>'name', '') ~* '(bahis|\mbahsi\M|\mbahse\M|\mbets?\M|\mbetting\M|\mwager|wild[ _-]*king|king[ _-]*(bah|bet))';

-- C) MALİ KAYIT — cüzdan hareketleri (panel → Mali Kayıtlar → Cüzdan hareketleri; uygulama → Cüzdan ve Coin geçmişi altyazısı)
SELECT transaction_type AS tur, description AS aciklama, count(*) AS adet, sum(coin_amount) AS toplam_coin, min(created_at) AS ilk, max(created_at) AS son
  FROM wallet_transactions
 WHERE description ~* '(bahis|\mbahsi\M|\mbahse\M|\mbets?\M|\mbetting\M|\mwager|wild[ _-]*king|king[ _-]*(bah|bet))'
 GROUP BY 1, 2 ORDER BY adet DESC;

-- D) MALİ KAYIT — denetim kaydı (panel → Mali Kayıtlar → İşlem kaydı). 'activity_bet' = v2.152.7 öncesi sürümlerin yazdığı eylem adı
SELECT action AS eylem, metadata->>'game' AS oyun, count(*) AS adet, sum(amount_coins) AS toplam_coin, min(created_at) AS ilk, max(created_at) AS son
  FROM financial_audit_logs
 WHERE action = 'activity_bet'
    OR metadata::text ~* '(bahis|\mbahsi\M|\mbahse\M|\mbets?\M|\mbetting\M|\mwager|wild[ _-]*king|king[ _-]*(bah|bet))'
 GROUP BY 1, 2 ORDER BY adet DESC;

-- E) MALİ KAYIT — sağlayıcı (harici oyun) Coin siparişleri, etkinlik başına. KEDİ ÇARKI'NA AİT OLMAYANLARI burada ayırt edin: etkinlik adı Kedi Çarkı olmayan her satır başka bir oyundur.
-- amount: bakiye değişimi (eksi = oyuncudan düşen, artı = oyuncuya yatan). reason: SAĞLAYICININ gönderdiği serbest metin (ham hali burada durur).
SELECT i.title AS etkinlik, i.enabled, (to_jsonb(i) ->> 'archived_at') AS arsiv, count(*) AS siparis, sum(o.amount) AS net_coin,
       sum(o.amount) FILTER (WHERE o.amount < 0) AS dusen, sum(o.amount) FILTER (WHERE o.amount > 0) AS yatan,
       min(o.created_at) AS ilk, max(o.created_at) AS son,
       string_agg(DISTINCT o.reason, ' | ') FILTER (WHERE o.reason IS NOT NULL) AS gonderilen_metinler
  FROM activity_orders o JOIN activity_items i ON i.id = o.activity_id
 GROUP BY i.id, i.title, i.enabled, (to_jsonb(i) ->> 'archived_at')
 ORDER BY siparis DESC;

-- F) MALİ KAYIT — eski istemci bildirimli tur geçmişi (v2.131.0'da kaldırılan uçlar; salt okunur denetim geçmişi). bet = o turda yatırılan Coin
SELECT i.title AS etkinlik, count(*) AS tur, sum(r.bet) AS toplam_yatirilan, sum(r.payout) AS toplam_odenen, min(r.created_at) AS ilk, max(r.created_at) AS son
  FROM activity_rounds r JOIN activity_items i ON i.id = r.activity_id
 GROUP BY i.id, i.title ORDER BY tur DESC;

-- G) GENEL KEŞİF: eski ad, veritabanındaki HER metin/jsonb sütununda kaç satırda geçiyor? (medya ikili verisi hariç)
WITH p AS (SELECT '(bahis|\mbahsi\M|\mbahse\M|\mbets?\M|\mbetting\M|\mwager|wild[ _-]*king|king[ _-]*(bah|bet))'::text AS re),
r AS (
  SELECT c.table_name AS tablo, c.column_name AS sutun,
         (xpath('/row/n/text()', query_to_xml(
            format('SELECT count(*) AS n FROM %I.%I WHERE %I::text ~* %L', c.table_schema, c.table_name, c.column_name, (SELECT re FROM p)),
            false, true, '')))[1]::text::int AS adet
    FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
   WHERE c.table_schema = 'public' AND c.data_type IN ('text', 'character varying', 'character', 'jsonb', 'json')
)
SELECT * FROM r WHERE adet > 0 ORDER BY adet DESC, tablo, sutun;

-- H) MİGRATION 131 SONRASI DOĞRULAMA: eski adlı katalog kayıtları kapalı ve arşivli olmalı; mali geçmiş satır sayıları DEĞİŞMEMİŞ olmalı
SELECT 'acik_kalan_eski_adli_etkinlik' AS kontrol, count(*) AS adet FROM activity_items
 WHERE enabled AND (title ~* '(bahis|\mbahsi\M|\mbahse\M|\mbets?\M|\mbetting\M|\mwager|wild[ _-]*king|king[ _-]*(bah|bet))')
UNION ALL
SELECT 'acik_kalan_eski_adli_paket', count(*) FROM game_plugins
 WHERE enabled AND (name ~* '(bahis|\mbahsi\M|\mbahse\M|\mbets?\M|\mbetting\M|\mwager|wild[ _-]*king|king[ _-]*(bah|bet))' OR id ~* '(bahis|bahsi|bahse|wild[ _-]*king|king[ _-]*(bah|bet))')
UNION ALL SELECT 'activity_orders_satir', count(*) FROM activity_orders
UNION ALL SELECT 'activity_rounds_satir', count(*) FROM activity_rounds
UNION ALL SELECT 'wallet_transactions_etkinlik_satir', count(*) FROM wallet_transactions WHERE transaction_type IN ('activity_spend', 'activity_win');
