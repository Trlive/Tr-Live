-- F5: Çift taraflı muhasebe GÖRÜNÜMÜ (gölge mod). Yeni defter / cüzdan YOK: mevcut defterlerin her satırı iki bacaklı
-- fişe çevrilir — tutan hesap (kullanıcı / bayi) ve karşı hesap (hareket türü). Her fişte borç = alacak (toplam 0).
-- Birimler ASLA karıştırılmaz: COIN, DIAMOND, USD_CENT (Fasulye), DEALER_COIN ayrı ayrı denkleşir; TRY/USDT tahsilat
-- tutarları bu görünümde yoktur (sipariş tablolarında para birimiyle birlikte durur; rapor: finance_report).
--
-- Tutan hesapların toplamı bakiyeyi açıklar (bunu reconcile.service.js zaten günlük doğrular); bu görünüm denetçiye
-- "hangi tür hareket, hangi hesaptan, ne zaman, hangi işlem kimliğiyle" sorusunun tek sorguluk cevabını verir.
-- Yalnız okunur; uygulama rolü SELECT ile kullanır.
CREATE OR REPLACE VIEW fin_journal AS
  SELECT 'wt:' || w.id::text AS entry_id, 'COIN'::text AS unit, w.created_at AS occurred_at, w.transaction_type::text AS tx_type,
         w.reference_id::text AS ref, x.account, x.amount
    FROM wallet_transactions w
    CROSS JOIN LATERAL (VALUES ('user:' || w.user_id::text, w.coin_amount), ('flow:coin:' || w.transaction_type, -w.coin_amount)) x(account, amount)
   WHERE COALESCE(w.coin_amount, 0) <> 0
  UNION ALL
  SELECT 'wtd:' || w.id::text, 'DIAMOND', w.created_at, w.transaction_type::text, w.reference_id::text, x.account, x.amount
    FROM wallet_transactions w
    CROSS JOIN LATERAL (VALUES ('user:' || w.user_id::text, w.diamond_amount), ('flow:diamond:' || w.transaction_type, -w.diamond_amount)) x(account, amount)
   WHERE COALESCE(w.diamond_amount, 0) <> 0
  UNION ALL
  SELECT 'al:' || a.id::text, 'COIN', a.created_at, 'activity_' || a.type, a.tx_id, x.account, x.amount
    FROM activity_ledger a
    CROSS JOIN LATERAL (VALUES ('user:' || a.user_id::text, a.amount), ('flow:activity:' || a.type, -a.amount)) x(account, amount)
   WHERE a.amount <> 0
  UNION ALL
  SELECT 'usd:' || u.id::text, 'USD_CENT', u.created_at, u.type::text, u.ref_id::text, x.account, x.amount
    FROM usd_transactions u
    CROSS JOIN LATERAL (VALUES ('user:' || u.user_id::text, u.amount_cents), ('flow:usd:' || u.type, -u.amount_cents)) x(account, amount)
  UNION ALL
  -- Bayi stoğu: reconcile.service.js DEALER_NET ile AYNI işaret kuralı (satış / alt bayiye aktarım yalnız done|scheduled).
  SELECT 'dt:' || d.id::text, 'DEALER_COIN', d.created_at, d.type::text, d.order_id::text, x.account, x.amount
    FROM (SELECT t.*, CASE
                 WHEN t.type IN ('stock_purchase','bonus','credit','promo','admin_topup','usd_transfer','sub_transfer_in','reversal','debt_offset') THEN t.coin_amount
                 WHEN t.type IN ('sale','sub_transfer_out') AND t.status IN ('done','scheduled') THEN -t.coin_amount
                 ELSE 0 END AS signed
            FROM dealer_transactions t) d
    CROSS JOIN LATERAL (VALUES ('dealer:' || d.dealer_id::text, d.signed), ('flow:dealer:' || d.type, -d.signed)) x(account, amount)
   WHERE d.signed <> 0;
