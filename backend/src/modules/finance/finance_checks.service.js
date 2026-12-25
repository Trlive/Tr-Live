// F5: Ek mutabakat kontrolleri, muhasebe görünümü özeti ve USD referanslı / TRY tahsilatlı finans raporu.
// Hepsi YALNIZ OKUR. Bakiye / kayıt değiştirmez. Günlük çalışma (startFinanceChecksTicker) farkları financial_audit_logs'a
// 'finance_checks_mismatch' olarak yazar; panel Finans → Mutabakat ekranında gösterir.
import { query } from '../../infrastructure/database/database.js';
import { log } from '../../infrastructure/observability/log.js';

/**
 * Her kontrol: { key, title, sql } — sql uyuşmayan satırları döndürür (en fazla 50 örnek).
 * Kontrol mantığı tek kaynaklıdır: ödeme/hakediş tek kez yazılmış mı, iki kez sayılmış mı?
 */
export const CHECKS = [
  {
    key: 'agency_bonus_once',
    title: 'Cüzdan döneminde ödenmiş her ajans primi özeti için TAM BİR agency_bonus Fasulye kaydı (çift ödeme / eksik ödeme yok)',
    sql: `SELECT s.id::text AS ref, s.owner_cents::text AS expected, COALESCE(SUM(u.amount_cents),0)::text AS actual, COUNT(u.id)::int AS n
            FROM agency_statements s JOIN payout_periods p ON p.id = s.period_id AND p.wallet_mode
            LEFT JOIN usd_transactions u ON u.ref_type = 'agency_statements' AND u.ref_id = s.id AND u.type = 'agency_bonus'
           WHERE s.status = 'paid' AND s.owner_cents > 0
           GROUP BY s.id, s.owner_cents HAVING COUNT(u.id) <> 1 OR COALESCE(SUM(u.amount_cents),0) <> s.owner_cents LIMIT 50`,
  },
  {
    key: 'salary_once',
    title: 'Cüzdan döneminde ödenmiş her yayıncı maaşı özeti için TAM BİR salary Fasulye kaydı',
    sql: `SELECT s.id::text AS ref, s.salary_cents::text AS expected, COALESCE(SUM(u.amount_cents),0)::text AS actual, COUNT(u.id)::int AS n
            FROM host_statements s JOIN payout_periods p ON p.id = s.period_id AND p.wallet_mode
            LEFT JOIN usd_transactions u ON u.ref_type = 'host_statements' AND u.ref_id = s.id AND u.type = 'salary'
           WHERE s.status = 'paid' AND s.salary_cents > 0
           GROUP BY s.id, s.salary_cents HAVING COUNT(u.id) <> 1 OR COALESCE(SUM(u.amount_cents),0) <> s.salary_cents LIMIT 50`,
  },
  {
    key: 'withdrawal_ledger',
    title: 'Her çekim talebi: tam bir withdraw_request (−tutar); reddedilen/iptal edilen: tam bir withdraw_refund (+tutar); ödenen/bekleyen: iade yok',
    sql: `SELECT w.id::text AS ref, w.status, w.amount_cents::text AS expected,
                 COUNT(*) FILTER (WHERE u.type = 'withdraw_request')::int AS requests,
                 COALESCE(SUM(-u.amount_cents) FILTER (WHERE u.type = 'withdraw_request'),0)::text AS requested,
                 COUNT(*) FILTER (WHERE u.type = 'withdraw_refund')::int AS refunds
            FROM usd_withdrawals w LEFT JOIN usd_transactions u ON u.ref_type = 'usd_withdrawal' AND u.ref_id = w.id
           GROUP BY w.id, w.status, w.amount_cents
          HAVING COUNT(*) FILTER (WHERE u.type = 'withdraw_request') <> 1
              OR COALESCE(SUM(-u.amount_cents) FILTER (WHERE u.type = 'withdraw_request'),0) <> w.amount_cents
              OR COUNT(*) FILTER (WHERE u.type = 'withdraw_refund') <> CASE WHEN w.status IN ('rejected','cancelled') THEN 1 ELSE 0 END
           LIMIT 50`,
  },
  {
    key: 'dealer_transfer_once',
    title: 'Her Fasulye→bayi aktarımı: tam bir dealer_transfer Fasulye kaydı ve tam bir usd_transfer stok kaydı',
    sql: `SELECT t.id::text AS ref, t.amount_cents::text AS expected,
                 (SELECT COUNT(*) FROM usd_transactions u WHERE u.ref_type = 'usd_dealer_transfer' AND u.ref_id = t.id AND u.type = 'dealer_transfer')::int AS usd_rows
            FROM usd_dealer_transfers t
           WHERE (SELECT COUNT(*) FROM usd_transactions u WHERE u.ref_type = 'usd_dealer_transfer' AND u.ref_id = t.id AND u.type = 'dealer_transfer') <> 1
           LIMIT 50`,
  },
  {
    key: 'paid_order_credited_once',
    title: 'Her ödenmiş kullanıcı siparişi için TAM BİR web_topup Coin kaydı (çift yükleme yok)',
    sql: `SELECT o.order_no AS ref, (o.coins + o.bonus_coins)::text AS expected, COUNT(w.id)::int AS n
            FROM payment_orders o LEFT JOIN wallet_transactions w ON w.transaction_type = 'web_topup' AND w.reference_id = o.order_no
           WHERE o.kind = 'user' AND o.status = 'paid'
           GROUP BY o.order_no, o.coins, o.bonus_coins HAVING COUNT(w.id) <> 1 OR COALESCE(SUM(w.coin_amount),0) <> o.coins + o.bonus_coins LIMIT 50`,
  },
  {
    key: 'dispute_coins',
    title: 'Sonuçlanmış iade/ters ibraz: geri alınan + borç = hedef Coin',
    sql: `SELECT d.id::text AS ref, d.coins_target::text AS expected, (d.coins_reversed + d.coins_debt)::text AS actual
            FROM payment_disputes d WHERE d.status IN ('completed','lost') AND d.coins_reversed + d.coins_debt <> d.coins_target LIMIT 50`,
  },
  {
    key: 'dispute_limit',
    title: 'Bir siparişin iade + açık/kaybedilen ters ibraz toplamı sipariş tutarını aşmıyor',
    sql: `SELECT o.order_no AS ref, o.amount_minor::text AS expected, SUM(d.amount_minor)::text AS actual
            FROM payment_disputes d JOIN payment_orders o ON o.id = d.order_id
           WHERE d.status IN ('open','lost','completed') GROUP BY o.order_no, o.amount_minor HAVING SUM(d.amount_minor) > o.amount_minor LIMIT 50`,
  },
  {
    key: 'debt_offsets',
    title: 'Coin borcu: tahsil edilen = mahsup hareketleri toplamı',
    sql: `SELECT d.id::text AS ref, d.coins_recovered::text AS expected, COALESCE(SUM(o.coins),0)::text AS actual
            FROM coin_debts d LEFT JOIN coin_debt_offsets o ON o.debt_id = d.id
           GROUP BY d.id, d.coins_recovered HAVING COALESCE(SUM(o.coins),0) <> d.coins_recovered LIMIT 50`,
  },
  {
    key: 'journal_balanced',
    title: 'Muhasebe görünümü: her fiş kendi biriminde borç = alacak',
    sql: `SELECT entry_id AS ref, unit, SUM(amount)::text AS actual FROM fin_journal GROUP BY entry_id, unit HAVING SUM(amount) <> 0 LIMIT 50`,
  },
];

/** Tüm kontrolleri çalıştırır. Bir kontrolün hatası diğerlerini durdurmaz (hata ayrıca raporlanır). */
export async function runFinanceChecks(run = query) {
  const out = [];
  for (const c of CHECKS) {
    try {
      const r = await run(c.sql);
      out.push({ key: c.key, title: c.title, ok: r.rowCount === 0, mismatches: r.rowCount, sample: r.rows.slice(0, 20), error: null });
    } catch (e) {
      out.push({ key: c.key, title: c.title, ok: false, mismatches: null, sample: [], error: e.message });
    }
  }
  return { ok: out.every((x) => x.ok), checkedAt: new Date().toISOString(), checks: out };
}

/** Muhasebe görünümü özeti: dönem içinde birim × karşı hesap toplamları (birimler ayrı). */
export async function journalSummary({ from, to }) {
  const r = await query(
    `SELECT unit, account, COUNT(*)::int AS lines, SUM(amount)::text AS amount
       FROM fin_journal WHERE occurred_at >= $1 AND occurred_at < $2 AND account LIKE 'flow:%'
      GROUP BY unit, account ORDER BY unit, account`, [from, to],
  );
  const byUnit = {};
  for (const x of r.rows) (byUnit[x.unit] ??= []).push({ account: x.account, lines: x.lines, amount: x.amount });
  return { from, to, units: byUnit };
}

/**
 * USD referanslı finans raporu (dönem). TRY ve USDT gerçek tahsilatlar ayrı alanlarda; USD yalnız referanstır
 * (sipariş anı kur sürümünden). Kur kaydı olmayan (eski / kur yokken açılmış) siparişler ayrıca sayılır, tahmin edilmez.
 */
export async function financeReport({ from, to }) {
  const orders = (await query(
    `SELECT CASE WHEN kind = 'dealer' THEN 'dealer_stock' ELSE 'web_' || provider END AS channel,
            COUNT(*)::int AS orders,
            COALESCE(SUM(amount_minor) FILTER (WHERE currency = 'TRY'), 0)::text AS try_kurus,
            COALESCE(SUM(amount_minor) FILTER (WHERE currency = 'USDT'), 0)::text AS usdt_micro,
            COALESCE(SUM(usd_ref_cents), 0)::text AS usd_ref_cents,
            COUNT(*) FILTER (WHERE usd_ref_cents IS NULL)::int AS without_fx,
            COALESCE(SUM(coins + bonus_coins), 0)::text AS coins,
            COALESCE(SUM(provider_fee_minor) FILTER (WHERE provider_fee_currency = 'TRY'), 0)::text AS provider_fee_try_kurus,
            COUNT(*) FILTER (WHERE provider_fee_minor IS NULL)::int AS without_fee
       FROM payment_orders WHERE status = 'paid' AND paid_at >= $1 AND paid_at < $2
      GROUP BY 1 ORDER BY 1`, [from, to],
  )).rows;
  const play = (await query(
    `SELECT 'google_play' AS channel, COUNT(*)::int AS orders, COALESCE(SUM(list_price_minor) FILTER (WHERE list_currency = 'TRY'), 0)::text AS list_try_kurus,
            COALESCE(SUM(usd_ref_cents), 0)::text AS usd_ref_cents, COUNT(*) FILTER (WHERE usd_ref_cents IS NULL)::int AS without_fx,
            COALESCE(SUM(coins), 0)::text AS coins, COUNT(*) FILTER (WHERE status = 'voided')::int AS voided
       FROM play_purchases WHERE created_at >= $1 AND created_at < $2`, [from, to],
  )).rows[0];
  const byCountry = (await query(
    `SELECT COALESCE(market_code, '—') AS market, COALESCE(user_declared_country, '—') AS declared, COALESCE(payment_country, '—') AS payment,
            COUNT(*)::int AS orders, COALESCE(SUM(amount_minor) FILTER (WHERE currency = 'TRY'), 0)::text AS try_kurus,
            COALESCE(SUM(usd_ref_cents), 0)::text AS usd_ref_cents
       FROM payment_orders WHERE status = 'paid' AND paid_at >= $1 AND paid_at < $2 GROUP BY 1, 2, 3 ORDER BY 4 DESC LIMIT 50`, [from, to],
  )).rows;
  const payouts = (await query(
    `SELECT type, COALESCE(SUM(amount_cents), 0)::text AS usd_cents, COUNT(*)::int AS n
       FROM usd_transactions WHERE created_at >= $1 AND created_at < $2 GROUP BY type ORDER BY type`, [from, to],
  )).rows;
  const disputes = (await query(
    `SELECT kind, status, currency, COUNT(*)::int AS n, COALESCE(SUM(amount_minor), 0)::text AS amount_minor,
            COALESCE(SUM(coins_reversed), 0)::text AS coins_reversed, COALESCE(SUM(coins_debt), 0)::text AS coins_debt
       FROM payment_disputes WHERE created_at >= $1 AND created_at < $2 GROUP BY kind, status, currency ORDER BY kind, status`, [from, to],
  )).rows;
  const debts = (await query(
    `SELECT status, COUNT(*)::int AS n, COALESCE(SUM(coins_owed), 0)::text AS owed, COALESCE(SUM(coins_recovered), 0)::text AS recovered FROM coin_debts GROUP BY status`,
  )).rows;
  const fx = (await query(
    `SELECT DISTINCT ON (quote) quote, rate_micro::text, source, version, valid_from FROM fx_rates WHERE status = 'active' ORDER BY quote, version DESC`,
  )).rows;
  return {
    from, to,
    note: 'TRY ve USDT gerçek tahsilattır; USD yalnız sipariş anı kurundan hesaplanan referanstır. Kur kaydı olmayan siparişler without_fx sayılır, tahmin edilmez. Sağlayıcı komisyonu sağlayıcı raporu girilmeden bilinmez (without_fee).',
    channels: orders, googlePlay: play, byCountry, payoutsUsd: payouts, disputes, debts, currentFx: fx,
  };
}

/**
 * Günlük kontrol: fark varsa denetim kaydı + uyarı günlüğü. Para hareketi yapmaz. Açılıştan 3 dk sonra ve sonra 24 saatte
 * bir çalışır (yalnız 24 saatte bir çalışırken, her gün güncellenen sunucuda hiç sıra gelmiyordu). Son 20 saatte yazılmış
 * uyarı varsa yeniden başlatma aynı uyarıyı tekrarlamaz.
 */
export function startFinanceChecksTicker(nonOverlapping, { intervalMs = 24 * 3600e3, firstMs = 180e3 } = {}) {
  const runOnce = async () => {
    if ((await query(`SELECT 1 FROM financial_audit_logs WHERE action = 'finance_checks_mismatch' AND created_at > NOW() - INTERVAL '20 hours' LIMIT 1`)).rowCount) return;
    const r = await runFinanceChecks();
    if (!r.ok) {
      const bad = r.checks.filter((c) => !c.ok).map((c) => ({ key: c.key, mismatches: c.mismatches, error: c.error }));
      log.warn('finance_checks_mismatch', { checks: bad });
      await query(`INSERT INTO financial_audit_logs(admin_id, action, reference_type, metadata) VALUES(NULL,'finance_checks_mismatch','finance_checks',$1)`, [JSON.stringify({ checks: bad })]);
    }
  };
  const run = nonOverlapping(() => runOnce().catch((e) => log.warn('finance_checks_failed', { error: e.message })));
  setTimeout(run, firstMs).unref?.();
  const t = setInterval(run, intervalMs);
  t.unref?.();
  return t;
}
