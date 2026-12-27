// Haftalık etkinlik sayfaları: banner özeti, sıralama, ödüller, kurallar, geçen haftanın kazananları.
import { Router } from 'express';
import { query } from '../../infrastructure/database/database.js';
import { requireAuth } from '../../middleware/authentication/auth.js';
import { fail } from '../../shared/errors/http.js';
import {
  EVENT_KINDS, EVENT_TITLES, isStar, weekBounds, liveRanking, myRank, decorate, rewardsView, defaultRules,
} from './weekly_events.service.js';

export const router = Router();
router.use(requireAuth);

const giftJson = (g) => (g ? { id: g.id, name: g.name, iconUrl: g.icon_url, coinPrice: String(g.coin_price) } : null);

async function configs() {
  const r = await query(
    `SELECT c.*, g.name AS g_name, g.icon_url AS g_icon, g.coin_price AS g_price
     FROM weekly_event_config c LEFT JOIN gifts g ON g.id = c.gift_id ORDER BY c.kind`,
  );
  return new Map(r.rows.map((c) => [c.kind, {
    ...c, gift: c.gift_id ? giftJson({ id: c.gift_id, name: c.g_name, icon_url: c.g_icon, coin_price: c.g_price }) : null,
  }]));
}

/** Geçen haftanın Kralı ve Kraliçesi (ana sayfadaki çift kart; yalnız görünüm). Etkinlik kapalıysa ya da kazanan yoksa null. */
async function crowned(cfg, viewerId) {
  const out = { king: null, queen: null };
  const kinds = Object.keys(out).filter((k) => cfg.get(k)?.enabled);
  if (!kinds.length) return out;
  const { start } = await weekBounds(-1);
  const rows = (await query(
    `SELECT w.kind, w.rank, w.user_id, NULL AS partner_id, w.score FROM weekly_event_results w
       JOIN users u ON u.id = w.user_id AND u.account_status = 'active'
      WHERE w.week_start = $1 AND w.rank = 1 AND w.kind = ANY($2::text[])`,
    [start, kinds],
  )).rows;
  const views = await decorate(rows, viewerId);
  rows.forEach((r, i) => { out[r.kind] = views[i].user; });
  return out;
}

// Banner'lar ve sayfa başlığı için özet: hangi etkinlik açık, her birinin şimdiki lideri.
router.get('/', async (req, res) => {
  const { start, end } = await weekBounds(0);
  const cfg = await configs();
  const events = [];
  for (const kind of EVENT_KINDS) {
    const c = cfg.get(kind);
    if (!c?.enabled || (isStar(kind) && !c.gift_id)) continue;
    const top = await decorate((await liveRanking(kind, start, end, { giftId: c.gift_id })).slice(0, 1), req.user.id);
    events.push({ kind, title: EVENT_TITLES[kind], gift: c.gift, leader: top[0] ?? null });
  }
  res.json({ weekStart: start, weekEnd: end, events, crowned: await crowned(cfg, req.user.id) });
});

router.get('/:kind', async (req, res) => {
  const kind = String(req.params.kind);
  if (!EVENT_KINDS.includes(kind)) throw fail('Etkinlik bulunamadı.', 404);
  const c = (await configs()).get(kind);
  if (!c) throw fail('Etkinlik bulunamadı.', 404);
  // ?week=-1: geçen haftanın sıralaması; ?side=receiver: yıldızda Yayıncı (en çok alan) sıralaması.
  const week = String(req.query.week ?? '0') === '-1' ? -1 : 0;
  const side = isStar(kind) && req.query.side === 'receiver' ? 'receiver' : 'sender';
  const { start, end } = await weekBounds(week);
  const rows = c.enabled ? (await liveRanking(kind, start, end, { giftId: c.gift_id, side })).slice(0, 50) : [];
  const me = c.enabled ? await myRank(kind, start, end, req.user.id, c.gift_id, side) : null;
  // Geçen haftanın kazananları (dağıtılmışsa).
  const prev = await weekBounds(-1);
  const last = (await query(
    `SELECT rank, user_id, partner_id, score FROM weekly_event_results WHERE week_start = $1 AND kind = $2 ORDER BY rank`,
    [prev.start, kind],
  )).rows;
  res.json({
    kind, title: EVENT_TITLES[kind], enabled: c.enabled, weekStart: start, weekEnd: end, gift: c.gift, week, side,
    // Yıldız: puan hediye adedi; diğerleri Coin değeri.
    scoreUnit: isStar(kind) ? 'adet' : 'Coin',
    leaderboard: await decorate(rows, req.user.id),
    me,
    rewards: rewardsView(c.rewards),
    rules: (c.rules ?? '').trim() || defaultRules(kind),
    lastWinners: await decorate(last, req.user.id),
  });
});
