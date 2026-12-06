// Yönetici paneli — ETKİNLİK İŞLEMLERİ (normal Mali Kayıtlar'dan AYRI bölüm).
//
// Etkinlik (oyun) turlarının harcama/kazanç/iade kayıtları ayrı `activity_ledger` defterindedir; Mali Kayıtlar ekranı
// bunları göstermez. Bu uçlar etkinlik defterini gösterir: etkinlik bazında katılım/harcama/kazanç, kullanıcı bakiyeleri,
// sağlayıcılar, tur geçmişi, hatalı/iade işlemler ve günlük/aylık mutabakat. Hepsi YALNIZCA okur; defter değiştirilemez.
// Ortak yardımcılar ve import'lar: admin.shared.js
import { Router } from 'express';
import { fail, oneOf, query, requireSuperAdmin, uuid } from './admin.shared.js';

export const router = Router();

const PAGE = 50;
const pageNo = (v) => Math.max(1, Math.min(Math.floor(Number(v)) || 1, 10000));
// Satırın hangi güne/aya yazıldığı (Türkiye saati) — Mali Kayıtlar'daki dönem kuralıyla aynı.
const MONTH_SQL = `to_char(created_at AT TIME ZONE 'Europe/Istanbul', 'YYYY-MM')`;

/** Etkinlik bazında özet: katılım, harcanan/kazandırılan Coin, iade, net (negatif = oyuncudan platforma). */
router.get('/activity/summary', requireSuperAdmin, async (req, res) => {
  const period = /^\d{4}-\d{2}$/.test(String(req.query.period ?? '')) ? String(req.query.period) : null;
  const r = await query(
    `SELECT activity,
            MAX(provider) AS provider,
            COUNT(DISTINCT user_id)::int AS players,
            COUNT(*) FILTER (WHERE type = 'spend')::int AS spend_rounds,
            COUNT(*) FILTER (WHERE type = 'win')::int AS win_rounds,
            COUNT(*) FILTER (WHERE type IN ('refund', 'cancel'))::int AS reversal_rounds,
            COUNT(*) FILTER (WHERE status <> 'ok')::int AS errored,
            COALESCE(-SUM(amount) FILTER (WHERE type = 'spend'), 0)::text AS spent,
            COALESCE(SUM(amount) FILTER (WHERE type = 'win'), 0)::text AS won,
            COALESCE(SUM(amount) FILTER (WHERE type = 'refund'), 0)::text AS refunded,
            COALESCE(SUM(amount), 0)::text AS net,
            MAX(created_at) AS last_at
       FROM activity_ledger
      WHERE ($1::text IS NULL OR ${MONTH_SQL} = $1)
      GROUP BY activity
      ORDER BY MAX(created_at) DESC`, [period],
  );
  res.json({ period, items: r.rows });
});

/** Günlük ve aylık mutabakat toplamları (Türkiye saati): toplam harcama, kazanç, iade, net, tur, oyuncu. */
router.get('/activity/reconcile', requireSuperAdmin, async (_req, res) => {
  const totals = (scope) => `
    SELECT COUNT(*)::int AS rounds, COUNT(DISTINCT user_id)::int AS players,
           COALESCE(-SUM(amount) FILTER (WHERE type = 'spend'), 0)::text AS spent,
           COALESCE(SUM(amount) FILTER (WHERE type = 'win'), 0)::text AS won,
           COALESCE(SUM(amount) FILTER (WHERE type IN ('refund','cancel')), 0)::text AS reversed,
           COALESCE(SUM(amount), 0)::text AS net
      FROM activity_ledger WHERE ${scope}`;
  const day = (await query(totals(`created_at AT TIME ZONE 'Europe/Istanbul' >= date_trunc('day', NOW() AT TIME ZONE 'Europe/Istanbul')`))).rows[0];
  const month = (await query(totals(`${MONTH_SQL} = to_char(NOW() AT TIME ZONE 'Europe/Istanbul', 'YYYY-MM')`))).rows[0];
  const all = (await query(totals('TRUE'))).rows[0];
  // Bütünlük: defter satır sayısı ve toplam net (bu tutar users.coins'un etkinlik kaynaklı kısmıdır; genel mutabakat
  // (reconcile.service.js) bunu wallet_transactions ile birlikte bakiyeye karşı doğrular).
  res.json({ day, month, all });
});

/** Etkinlik tur geçmişi (filtre: etkinlik / kullanıcı / tür / yalnızca hatalı). Yalnızca okur. */
router.get('/activity/ledger', requireSuperAdmin, async (req, res) => {
  const activity = req.query.activity ? String(req.query.activity).slice(0, 80) : null;
  const userId = req.query.userId ? uuid(String(req.query.userId), 'Kullanıcı') : null;
  const type = req.query.type ? oneOf(String(req.query.type), ['spend', 'win', 'refund', 'cancel'], 'Tür') : null;
  const onlyErrored = req.query.errored === '1';
  const page = pageNo(req.query.page);
  const r = await query(
    `SELECT l.id, l.user_id, l.activity, l.provider, l.type, l.amount::text, l.balance_after::text, l.tx_id, l.round_id,
            l.status, l.metadata, l.created_at, u.username, u.display_name, u.public_id
       FROM activity_ledger l LEFT JOIN users u ON u.id = l.user_id
      WHERE ($1::text IS NULL OR l.activity = $1)
        AND ($2::uuid IS NULL OR l.user_id = $2)
        AND ($3::text IS NULL OR l.type = $3)
        AND ($4 = FALSE OR l.status <> 'ok')
      ORDER BY l.id DESC LIMIT ${PAGE + 1} OFFSET $5`,
    [activity, userId, type, onlyErrored, (page - 1) * PAGE],
  );
  const hasMore = r.rows.length > PAGE;
  res.json({
    page, hasMore,
    items: r.rows.slice(0, PAGE).map((x) => ({
      id: String(x.id), type: x.type, activity: x.activity, provider: x.provider, amount: x.amount,
      balanceAfter: x.balance_after, txId: x.tx_id, roundId: x.round_id, status: x.status, metadata: x.metadata,
      createdAt: x.created_at,
      user: x.user_id ? { id: x.user_id, username: x.username, displayName: x.display_name, publicId: x.public_id } : null,
    })),
  });
});

/** Etkinliklerde en etkin kullanıcılar: net etkinlik etkisi + güncel (tek) Coin bakiyesi. */
router.get('/activity/users', requireSuperAdmin, async (req, res) => {
  const page = pageNo(req.query.page);
  const r = await query(
    `SELECT l.user_id, u.username, u.display_name, u.public_id, u.coins::text AS balance,
            COUNT(*)::int AS rounds,
            COALESCE(-SUM(l.amount) FILTER (WHERE l.type = 'spend'), 0)::text AS spent,
            COALESCE(SUM(l.amount) FILTER (WHERE l.type = 'win'), 0)::text AS won,
            COALESCE(SUM(l.amount), 0)::text AS net
       FROM activity_ledger l JOIN users u ON u.id = l.user_id
      GROUP BY l.user_id, u.username, u.display_name, u.public_id, u.coins
      ORDER BY COUNT(*) DESC LIMIT ${PAGE + 1} OFFSET $1`, [(page - 1) * PAGE],
  );
  const hasMore = r.rows.length > PAGE;
  res.json({
    page, hasMore,
    items: r.rows.slice(0, PAGE).map((x) => ({
      user: { id: x.user_id, username: x.username, displayName: x.display_name, publicId: x.public_id },
      balance: x.balance, rounds: x.rounds, spent: x.spent, won: x.won, net: x.net,
    })),
  });
});
