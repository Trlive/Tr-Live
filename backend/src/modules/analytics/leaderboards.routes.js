import { Router } from 'express';
import { query } from '../../infrastructure/database/database.js';
import { requireAuth } from '../../middleware/authentication/auth.js';
import { fail, oneOf, uuid } from '../../shared/errors/http.js';
import { periodStartIso } from '../../shared/utils/periods.js';
import { loadPublicRows } from '../users/users.service.js';
import { publicUser } from '../../shared/utils/views.js';
import { cpLevelFor } from '../users/levels.rules.js';
import { weeklyTitles } from '../events/weekly_titles.service.js';
import { HOURLY_KINDS, HOURLY_ITEM_KINDS, KIND_TITLES, getHourlyConfig, hourlyRanking, hourResults, hourStart, liveHostRanks, myHourlyRewards, recentHours, tierForKind } from './hourly_rank.service.js';

export const router = Router();
router.use(requireAuth);

const cache = new Map(); // anahtar -> { at, data }
const TTL_MS = 30_000;
const HOURLY_TTL_MS = 10_000;

// ---------------------------------------------------------------- saatlik sıralama
// Canlı liste kapanışla AYNI sorguyu kullanır (banlı hesap yok, eşitlikte önce ulaşan önde): ekranda gördüğün ilk 10,
// saat bitince ödül alan ilk 10'dur.
router.get('/hourly', async (req, res) => {
  const kind = oneOf(String(req.query.kind ?? 'receivers'), HOURLY_KINDS, 'Tür');
  const start = hourStart();
  const end = new Date(start.getTime() + 3600e3);
  const key = `hourly:${kind}:${start.getTime()}`;
  const hit = cache.get(key);
  let rows;
  if (hit && Date.now() - hit.at < HOURLY_TTL_MS) rows = hit.data;
  else {
    rows = await hourlyRanking(kind, start, end, { limit: 50 });
    cache.set(key, { at: Date.now(), data: rows });
    // Eski saatlerin önbelleği birikmesin.
    for (const k of cache.keys()) if (k.startsWith('hourly:') && !k.endsWith(`:${start.getTime()}`)) cache.delete(k);
  }
  const users = new Map((await loadPublicRows(rows.map((x) => x.user_id))).map((u) => [u.id, u]));
  const entries = rows.filter((x) => users.has(x.user_id)).map((x, i) => ({ rank: i + 1, user: publicUser(users.get(x.user_id), req.user.id), total: String(x.total) }));
  const mineIn = entries.find((e) => e.user.id === req.user.id);
  let me;
  if (mineIn) me = { rank: mineIn.rank, total: mineIn.total };
  else {
    const col = kind === 'senders' ? 'sender_id' : 'receiver_id';
    const t = (await query(
      `SELECT COALESCE(SUM(COALESCE(diamond_amount, coin_amount)), 0) AS total FROM gift_transactions
        WHERE ${col} = $1 AND sender_id <> receiver_id AND created_at >= $2 AND created_at < $3`,
      [req.user.id, start, end],
    )).rows[0].total;
    me = { rank: null, total: String(t) };
  }
  const cfg = await getHourlyConfig();
  res.json({
    kind, title: KIND_TITLES[kind], hourStart: start.toISOString(), endsAt: end.toISOString(), serverTime: new Date().toISOString(),
    entries, me,
    rewardsEnabled: cfg.enabled,
    tiers: cfg.tiers.map((x) => tierForKind(kind, x, cfg.champion)).map((t) => ({ from: t.from, to: t.to, badgeHours: t.badgeHours, items: (t.items ?? []).map((it) => ({ kindLabel: HOURLY_ITEM_KINDS[it.category], name: it.name, imageUrl: it.assetUrl, hours: it.hours })) })),
  });
});

// Odaya girince: oda sahibinin süren saatteki sırası (ilk 10'da değilse null) ve geçen haftadan gelen unvanı. Sıranın sonraki
// değişiklikleri odaya 'room_host_rank' ile gelir.
router.get('/hourly/host/:userId', async (req, res) => {
  const id = uuid(req.params.userId, 'Yayıncı');
  const now = new Date();
  const [ranks, titles] = await Promise.all([liveHostRanks(now), weeklyTitles()]);
  let title = titles.get(id) ?? null;
  // Gizli yayıncının unvanı verilmez (kim olduğu anlaşılmasın); sırası zaten haritada yoktur.
  if (title && (await query(`SELECT 1 FROM users WHERE id = $1 AND is_hidden = TRUE`, [id])).rowCount) title = null;
  res.json({ rank: ranks.get(id) ?? null, title, endsAt: new Date(hourStart(now).getTime() + 3600e3).toISOString() });
});

// Kapanmış saatlerin sonuçları (varsayılan: son kapanan saat) + seçilebilir son 24 saat.
router.get('/hourly/results', async (req, res) => {
  const kind = oneOf(String(req.query.kind ?? 'receivers'), HOURLY_KINDS, 'Tür');
  let hour = null;
  if (req.query.hour != null) {
    const d = new Date(String(req.query.hour));
    if (Number.isNaN(d.getTime())) throw fail('Saat geçersiz.');
    hour = d;
  }
  const out = await hourResults(kind, hour, req.user.id);
  res.json({ kind, title: KIND_TITLES[kind], ...out, hours: await recentHours(24) });
});

// Benim saatlik ödül geçmişim.
router.get('/hourly/my-rewards', async (req, res) => {
  res.json({ rewards: await myHourlyRewards(req.user.id) });
});

// Kendine gönderilen hediyeler sıralamaya dahil edilmez (kendi kendine puan basmayı önlemek için).
router.get('/', async (req, res) => {
  const type = oneOf(String(req.query.type ?? 'senders'), ['senders', 'receivers', 'topups', 'families', 'agencies', 'rooms', 'cp'], 'Tür');
  const period = oneOf(String(req.query.period ?? 'weekly'), ['daily', 'weekly', 'monthly', 'all'], 'Dönem');
  const key = `${type}:${period}`;
  const hit = cache.get(key);
  let rows;
  if (hit && Date.now() - hit.at < TTL_MS) rows = hit.data;
  else {
    const start = periodStartIso(period);
    if (type === 'agencies') {
      rows = (await query(
        `SELECT a.id, a.name, a.logo_url, SUM(COALESCE(gt.diamond_amount, gt.coin_amount)) AS total
         FROM gift_transactions gt
         JOIN broadcasters b ON b.user_id = gt.receiver_id AND b.status = 'approved'
         JOIN agencies a ON a.id = b.agency_id AND a.status = 'active'
         WHERE gt.sender_id <> gt.receiver_id AND ($1::timestamptz IS NULL OR gt.created_at >= $1::timestamptz)
         GROUP BY a.id ORDER BY total DESC LIMIT 50`,
        [start],
      )).rows;
    } else if (type === 'rooms') {
      // Oda kapanınca silindiği için yalnızca şu an açık (gizli olmayan) odalar sıralanır.
      rows = (await query(
        `SELECT r.id, r.name, r.room_type, SUM(COALESCE(gt.diamond_amount, gt.coin_amount)) AS total,
                (SELECT COUNT(*)::int FROM room_members rm WHERE rm.room_id = r.id AND (rm.microphone OR rm.user_id NOT IN (SELECT id FROM active_ghosts))) AS member_count
         FROM gift_transactions gt JOIN rooms r ON r.id = gt.room_id AND r.is_active = TRUE AND r.is_hidden = FALSE
         WHERE gt.sender_id <> gt.receiver_id AND ($1::timestamptz IS NULL OR gt.created_at >= $1::timestamptz)
         GROUP BY r.id ORDER BY total DESC LIMIT 50`,
        [start],
      )).rows;
    } else if (type === 'cp') {
      // CP: onaylı CP çiftleri, toplam yakınlık puanına (exp) göre. Puan birikimli olduğu için dönemden bağımsızdır.
      rows = (await query(
        `SELECT user_a, user_b, exp AS total FROM cp_pairs WHERE relation = 'cp' ORDER BY exp DESC LIMIT 50`,
      )).rows;
    } else if (type === 'topups') {
      // Yükleme: bayi Coin yüklemeleri (dönem içinde).
      rows = (await query(
        `SELECT wt.user_id, SUM(wt.coin_amount) AS total FROM wallet_transactions wt
         WHERE wt.transaction_type IN ('dealer_credit', 'web_topup', 'play_topup') AND wt.coin_amount > 0 AND ($1::timestamptz IS NULL OR wt.created_at >= $1::timestamptz)
         GROUP BY wt.user_id ORDER BY total DESC LIMIT 50`,
        [start],
      )).rows;
    } else if (type === 'families') {
      rows = (await query(
        `SELECT f.id, f.name, f.logo_url, f.level, SUM(COALESCE(gt.diamond_amount, gt.coin_amount)) AS total
         FROM gift_transactions gt JOIN family_members fm ON fm.user_id = gt.receiver_id JOIN families f ON f.id = fm.family_id AND f.is_active = TRUE
         WHERE gt.sender_id <> gt.receiver_id AND ($1::timestamptz IS NULL OR gt.created_at >= $1::timestamptz)
         GROUP BY f.id ORDER BY total DESC LIMIT 50`,
        [start],
      )).rows;
    } else {
      const col = type === 'senders' ? 'sender_id' : 'receiver_id';
      // Sıralama hediye değerine göre: normal hediyede tam fiyat, şanslı hediyede alıcı payı (diamond_amount) — gönderen
      // ve alan sıralamasında aynı (Yoho / Bigo): geri kazanılan Coin'le tekrar gönderilen şanslı hediye sıralamayı kasmaz.
      const amount = 'COALESCE(gt.diamond_amount, gt.coin_amount)';
      rows = (await query(
        `SELECT gt.${col} AS user_id, SUM(${amount}) AS total FROM gift_transactions gt
         WHERE gt.sender_id <> gt.receiver_id AND ($1::timestamptz IS NULL OR gt.created_at >= $1::timestamptz)
         GROUP BY gt.${col} ORDER BY total DESC LIMIT 50`,
        [start],
      )).rows;
    }
    cache.set(key, { at: Date.now(), data: rows });
  }

  if (type === 'agencies') {
    return res.json({ type, period, entries: rows.map((x, i) => ({ rank: i + 1, agency: { id: x.id, name: x.name, logoUrl: x.logo_url }, total: String(x.total) })) });
  }
  if (type === 'rooms') {
    return res.json({ type, period, entries: rows.map((x, i) => ({ rank: i + 1, room: { id: x.id, name: x.name, roomType: x.room_type, memberCount: x.member_count }, total: String(x.total) })) });
  }
  if (type === 'cp') {
    const ids = [...new Set(rows.flatMap((x) => [x.user_a, x.user_b]))];
    const people = new Map((await loadPublicRows(ids)).map((u) => [u.id, u]));
    return res.json({
      type, period,
      entries: rows.filter((x) => people.has(x.user_a) && people.has(x.user_b))
        .map((x, i) => ({ rank: i + 1, user: publicUser(people.get(x.user_a), req.user.id), partner: publicUser(people.get(x.user_b), req.user.id), total: String(x.total), level: cpLevelFor(x.total) })),
    });
  }
  if (type === 'families') {
    return res.json({ type, period, entries: rows.map((x, i) => ({ rank: i + 1, family: { id: x.id, name: x.name, logoUrl: x.logo_url, level: x.level }, total: String(x.total) })) });
  }
  const users = new Map((await loadPublicRows(rows.map((x) => x.user_id))).map((u) => [u.id, u]));
  const entries = rows.filter((x) => users.has(x.user_id)).map((x, i) => ({ rank: i + 1, user: publicUser(users.get(x.user_id), req.user.id), total: String(x.total) }));
  // Benim sıram (listede yoksa "50+") ve dönem toplamım.
  const mineIn = entries.find((e) => e.user.id === req.user.id);
  let me = null;
  if (mineIn) me = { rank: mineIn.rank, total: mineIn.total };
  else {
    const start = periodStartIso(period);
    let t;
    if (type === 'topups') {
      t = (await query(
        `SELECT COALESCE(SUM(coin_amount), 0) AS total FROM wallet_transactions WHERE user_id = $1 AND transaction_type IN ('dealer_credit', 'web_topup', 'play_topup') AND coin_amount > 0
           AND ($2::timestamptz IS NULL OR created_at >= $2::timestamptz)`,
        [req.user.id, start],
      )).rows[0].total;
    } else {
      const col = type === 'senders' ? 'sender_id' : 'receiver_id';
      const amount = 'COALESCE(diamond_amount, coin_amount)';
      t = (await query(
        `SELECT COALESCE(SUM(${amount}), 0) AS total FROM gift_transactions WHERE ${col} = $1 AND sender_id <> receiver_id
           AND ($2::timestamptz IS NULL OR created_at >= $2::timestamptz)`,
        [req.user.id, start],
      )).rows[0].total;
    }
    me = { rank: null, total: String(t) };
  }
  res.json({ type, period, entries, me });
});
