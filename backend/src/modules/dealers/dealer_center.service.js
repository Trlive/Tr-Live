// Bayi Merkezi ana sayfasının salt okunur verileri: bağlı ajans, yöneticiler ve işletme verileri.
import { query } from '../../infrastructure/database/database.js';
import { agencyGiftRows, loadPayConfig } from '../payroll/agency_metrics.service.js';
import { periodBounds } from '../payroll/settlement.service.js';
import { currentRate } from '../finance/fx.service.js';

const person = (u) => (u?.uid ? { id: u.uid, username: u.username, displayName: u.display_name || u.username, publicId: u.public_id, avatarUrl: u.avatar_url } : null);

/** Bayinin bağlı ajansı: sahibi, yoksa asistanı, yoksa yayıncısı olduğu ajans. Aylık ekip elmasını yalnız sahip / asistan görür. */
export async function linkedAgency(userId) {
  const a = (await query(
    `SELECT a.id, a.name, a.logo_url, a.agency_code, m.role FROM (
       SELECT id AS agency_id, 'owner' AS role, 1 AS ord FROM agencies WHERE owner_id = $1
       UNION ALL SELECT agency_id, 'assistant', 2 FROM agency_assistants WHERE user_id = $1 AND status = 'active'
       UNION ALL SELECT agency_id, 'broadcaster', 3 FROM broadcasters WHERE user_id = $1 AND status = 'approved' AND agency_id IS NOT NULL
     ) m JOIN agencies a ON a.id = m.agency_id AND a.status = 'active' ORDER BY m.ord LIMIT 1`, [userId],
  )).rows[0];
  if (!a) return null;
  let monthDiamonds = null;
  if (a.role !== 'broadcaster') {
    const b = periodBounds((await loadPayConfig()).settings.cycle);
    const users = (await agencyGiftRows([a.id], b.start, b.end)).get(a.id) ?? new Map();
    monthDiamonds = String([...users.values()].reduce((t, u) => t + u.total, 0n));
  }
  return { id: a.id, name: a.name, logoUrl: a.logo_url, agencyCode: a.agency_code ?? null, role: a.role, monthDiamonds };
}

/** Yöneticilerim: bayinin bağlı olduğu ana bayi (alt bayiyse). */
export async function parentDealer(dealer) {
  if (!dealer.parent_dealer_id) return null;
  const p = (await query(
    `SELECT d.name, u.id AS uid, u.username, u.display_name, u.public_id, u.avatar_url
     FROM dealer_accounts d LEFT JOIN users u ON u.id = d.owner_user_id AND u.account_status = 'active' WHERE d.id = $1`, [dealer.parent_dealer_id],
  )).rows[0];
  return p ? { name: p.name, user: person(p) } : null;
}

/**
 * Tüm zamanlar: nakit yükleme (TL ve USD) ve alınan Coin. USD, siparişte saklanan referans tutardır; o günkü referansı
 * olmayan eski kayıtlar bugünkü fiyat kuruyla çevrilir. Çevrilecek tutar varken geçerli kur yoksa USD null döner.
 */
export async function dealerCash(dealerId) {
  const r = (await query(
    `SELECT COALESCE(SUM(price_try), 0)::text AS total, COALESCE(SUM(usd), 0)::text AS usd,
            COALESCE(SUM(price_try) FILTER (WHERE usd IS NULL), 0)::text AS rest
     FROM (
       SELECT price_try, usd_ref_cents AS usd FROM payment_orders WHERE dealer_id = $1 AND status = 'paid'
       UNION ALL SELECT price_try, NULL FROM dealer_topup_requests WHERE dealer_id = $1 AND status = 'approved'
       -- TR Live'ın bedel yazarak yüklediği ve ana bayiden bedelle alınan stok: sipariş ya da talep kaydı yoktur, yalnız burada durur.
       UNION ALL SELECT price_try, NULL FROM dealer_transactions
        WHERE dealer_id = $1 AND type IN ('credit', 'sub_transfer_in') AND price_try IS NOT NULL
     ) x`, [dealerId],
  )).rows[0];
  const bought = (await query(
    `SELECT COALESCE(SUM(coin_amount), 0)::text AS n FROM dealer_transactions
     WHERE dealer_id = $1 AND type IN ('stock_purchase', 'admin_topup', 'sub_transfer_in', 'bonus', 'credit', 'usd_transfer')`, [dealerId],
  )).rows[0].n;
  const rest = Number(r.rest);
  let usdCents = Number(r.usd);
  if (rest > 0) {
    const rate = await currentRate('TRY');
    usdCents = rate ? usdCents + Math.round((rest * 100 * 1e6) / Number(rate.rate_micro)) : null;
  }
  return { cashTry: Number(r.total).toFixed(2), cashUsdCents: usdCents, boughtCoins: bought };
}
