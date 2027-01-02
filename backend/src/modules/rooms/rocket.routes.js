// Roket Patlaması uçları: oda görünümü (kullanıcı) + ayarlar (yönetici: hedefler ve ödül eşyaları).
import { reservedCardError } from '../../shared/utils/winner_cards.js';
import { Router } from 'express';
import { query, tx } from '../../infrastructure/database/database.js';
import { requireAuth, requireSuperAdmin } from '../../middleware/authentication/auth.js';
import { fail, uuid } from '../../shared/errors/http.js';
import { auditStaff } from '../users/staff_audit.service.js';
import { auditDenied, OWNER_ONLY_MESSAGE } from '../../middleware/authentication/privilege.js';
import { LEVELS, rocketRules } from './rocket.rules.js';
import { rocketView, levelTargets, rewardsByLevel, selfFuelOn, DEFAULT_TARGETS } from './rocket.service.js';
import { upsertFlag } from '../system/feature_flags.service.js';

export const router = Router();
export const adminRouter = Router();

router.get('/rooms/:roomId/rocket', requireAuth, async (req, res) => {
  const roomId = uuid(req.params.roomId, 'Oda');
  const room = (await query(`SELECT id FROM rooms WHERE id = $1 AND is_active = TRUE`, [roomId])).rows[0];
  if (!room) throw fail('Oda bulunamadı.', 404);
  res.json({ rocket: await rocketView(roomId, req.user.id), rules: rocketRules(await selfFuelOn()) });
});

const MAX_TARGET = 1000000000000n;

adminRouter.get('/rocket/config', requireSuperAdmin, async (_req, res) => {
  const [targets, rewards] = await Promise.all([levelTargets(), rewardsByLevel()]);
  res.json({
    selfFuel: await selfFuelOn(),
    levels: LEVELS.map((l) => ({ level: l, target: String(targets[l]), defaultTarget: String(DEFAULT_TARGETS[l]), rewards: rewards[l] })),
    rules: rocketRules(await selfFuelOn()),
  });
});

/**
 * Gövde: { levels: [{ level, target, mvp: [Ödül], pool: [Ödül] }] } — gönderilen seviyeler ezilir.
 * Ödül: { storeItemId, days } (eşya) ya da { kind: 'coin', coins } (küçük Coin ödülü) ya da { kind: 'wip', wipLevel: 5-10, days } (VIP günü). Coin ödülü yeni Coin üretimidir:
 * yalnız işletme sahibi (owner) ekler/değiştirir; owner olmayan yönetici mevcut Coin ödüllerini aynen gönderdiği sürece reddedilmez.
 * Coin ödüllü seviyenin hedefi de owner'a aittir: hedef düşürülürse aynı ödül çok ucuza ve sınırsız kez alınabilir.
 */
adminRouter.put('/rocket/config', requireSuperAdmin, async (req, res) => {
  const list = Array.isArray(req.body?.levels) ? req.body.levels : null;
  if (!list || !list.length || list.length > 5) throw fail('levels geçersiz.');
  const seen = new Set();
  const parsed = [];
  for (const l of list) {
    const level = Number(l?.level);
    if (!LEVELS.includes(level) || seen.has(level)) throw fail('Seviye geçersiz.');
    seen.add(level);
    let target;
    try { target = BigInt(String(l.target)); } catch (_) { throw fail('Hedef geçersiz.'); }
    if (target <= 0n || target > MAX_TARGET) throw fail('Hedef geçersiz.');
    const rows = [];
    for (const slot of ['mvp', 'pool']) {
      const arr = l[slot] ?? [];
      if (!Array.isArray(arr) || arr.length > 12) throw fail('Ödül listesi geçersiz.');
      arr.forEach((x, i) => {
        if (x?.kind === 'coin') {
          const coins = Number(x?.coins);
          if (!Number.isInteger(coins) || coins < 1 || coins > 100000) throw fail('Coin ödülü 1-100000 olmalı.');
          rows.push({ slot, kind: 'coin', coins, sort: i });
          return;
        }
        if (x?.kind === 'wip') {
          const wipLevel = Number(x?.wipLevel); const wd = Number(x?.days);
          if (!Number.isInteger(wipLevel) || wipLevel < 5 || wipLevel > 10) throw fail('WIP seviyesi 5-10 olmalı.');
          if (!Number.isInteger(wd) || wd < 1 || wd > 365) throw fail('Gün 1-365 olmalı.');
          rows.push({ slot, kind: 'wip', wipLevel, days: wd, sort: i });
          return;
        }
        const days = Number(x?.days);
        if (!Number.isInteger(days) || days < 1 || days > 365) throw fail('Gün 1-365 olmalı.');
        rows.push({ slot, kind: 'item', storeItemId: uuid(x?.storeItemId, 'Eşya'), days, sort: i });
      });
    }
    parsed.push({ level, target, rows });
  }
  // Coin ödülü değişiyor mu? (seviye + bölüm + miktar çoklu kümesi karşılaştırılır)
  const coinSig = (rewards) => JSON.stringify(LEVELS.flatMap((l) => ['mvp', 'pool'].flatMap((slot) => (rewards[l]?.[slot] ?? [])
    .filter((r) => r.kind === 'coin').map((r) => `${l}|${slot}|${r.coins}`))).sort());
  const [curRewards, curTargets] = await Promise.all([rewardsByLevel(), levelTargets()]);
  const nextRewards = Object.fromEntries(LEVELS.map((l) => {
    const p = parsed.find((x) => x.level === l);
    if (!p) return [l, curRewards[l]];
    return [l, { mvp: p.rows.filter((r) => r.slot === 'mvp'), pool: p.rows.filter((r) => r.slot === 'pool') }];
  }));
  const hasCoin = (r) => ['mvp', 'pool'].some((slot) => (r?.[slot] ?? []).some((x) => x.kind === 'coin'));
  const coinTarget = parsed.some((p) => p.target !== BigInt(curTargets[p.level]) && (hasCoin(curRewards[p.level]) || hasCoin(nextRewards[p.level])));
  if ((coinTarget || coinSig(curRewards) !== coinSig(nextRewards)) && !req.user.is_owner) {
    await auditDenied(req, 'owner_rocket_coins_denied', {});
    throw fail(OWNER_ONLY_MESSAGE, 403);
  }
  await tx(async (c) => {
    const ids = [...new Set(parsed.flatMap((p) => p.rows.filter((r) => r.kind === 'item').map((r) => r.storeItemId)))];
    if (ids.length) {
      const found = (await c.query(`SELECT id, image_url FROM store_items WHERE id = ANY($1::uuid[])`, [ids])).rows;
      if (found.length !== ids.length) throw fail('Eşya bulunamadı.', 404);
      const reserved = found.map((x) => reservedCardError(x.image_url)).find(Boolean);
      if (reserved) throw reserved;
    }
    for (const p of parsed) {
      await c.query(
        `INSERT INTO rocket_levels(level, target) VALUES($1,$2) ON CONFLICT (level) DO UPDATE SET target = EXCLUDED.target, updated_at = NOW()`,
        [p.level, p.target.toString()],
      );
      await c.query(`DELETE FROM rocket_rewards WHERE level = $1`, [p.level]);
      for (const r of p.rows) {
        await c.query(
          `INSERT INTO rocket_rewards(level, slot, kind, store_item_id, days, coins, wip_level, sort_order) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
          [p.level, r.slot, r.kind, r.storeItemId ?? null, r.days ?? null, r.coins ?? null, r.wipLevel ?? null, r.sort],
        );
      }
    }
    await auditStaff(c, req.user.id, null, 'rocket_config', { levels: parsed.map((p) => ({ level: p.level, target: p.target.toString(), rewards: p.rows.length })) });
  });
  const [targets, rewards] = await Promise.all([levelTargets(), rewardsByLevel()]);
  res.json({ levels: LEVELS.map((l) => ({ level: l, target: String(targets[l]), rewards: rewards[l] })) });
});

/** Kendine gönderilen hediye yakıt sayılsın mı (room_rocket_self_fuel bayrağı; denetim kaydına yazılır). */
adminRouter.put('/rocket/self-fuel', requireSuperAdmin, async (req, res) => {
  if (typeof req.body?.selfFuel !== 'boolean') throw fail('selfFuel true/false olmalı.');
  await upsertFlag('room_rocket_self_fuel', { enabled: req.body.selfFuel, rollout_percent: 100 }, req.user.id);
  res.json({ selfFuel: await selfFuelOn() });
});

/** Son patlamalar ve otomatik verilen ödüller (denetim). */
adminRouter.get('/rocket/explosions', requireSuperAdmin, async (_req, res) => {
  const rows = (await query(
    `SELECT e.id, e.room_id, r.name AS room_name, e.level, e.total_fuel::text AS total_fuel, e.grants, e.created_at,
            m.display_name AS mvp_name, x.display_name AS exploder_name
       FROM rocket_explosions e
       LEFT JOIN rooms r ON r.id = e.room_id
       LEFT JOIN users m ON m.id = e.mvp_user_id
       LEFT JOIN users x ON x.id = e.exploded_by
      ORDER BY e.created_at DESC LIMIT 50`,
  )).rows;
  res.json({
    items: rows.map((e) => ({
      id: String(e.id), roomId: e.room_id, roomName: e.room_name, level: e.level, totalFuel: e.total_fuel, createdAt: e.created_at,
      mvpName: e.mvp_name, exploderName: e.exploder_name, grantCount: (e.grants ?? []).length, grants: e.grants ?? [],
    })),
  });
});
