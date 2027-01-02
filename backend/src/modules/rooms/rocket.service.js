// Roket Patlaması: oda başına tur durumu, yakıt ekleme, patlama ve ödül dağıtımı.
// Ödül: mağaza eşyası (envanter, süreli) ve küçük Coin ödülü (sahibin kararı; haftalık etkinlik ödülü gibi 'event_reward' + denetim).
// WIP 5–10 (gün) de verilebilir. Elmas/Fasulye hareketi YOKTUR; roket bakiye düşmez. Coin ödülünü yalnız işletme sahibi (owner) ayarlar.
import { query, tx } from '../../infrastructure/database/database.js';
import { hub } from '../../infrastructure/websocket/realtime.js';
import { publicUser } from '../../shared/utils/views.js';
import { loadPublicRows, equipIfNone } from '../users/users.service.js';
import { allFlags, evaluate } from '../system/feature_flags.service.js';
import { notifyUser } from '../notifications/notify.service.js';
import { LEVELS, applyFuel, roundStartOf, roundEndOf, pickRewards } from './rocket.rules.js';

export const DEFAULT_TARGETS = { 1: 1000000n, 2: 1500000n, 3: 4000000n, 4: 9000000n, 5: 10000000n };

/** Kendine gönderilen hediye yakıt sayılsın mı (room_rocket_self_fuel; satır yoksa AÇIK). Panelden kapatılabilir. */
export async function selfFuelOn() {
  try {
    const flag = (await allFlags()).find((f) => f.key === 'room_rocket_self_fuel');
    return flag ? evaluate(flag, {}) : true;
  } catch (_) { return true; }
}

export async function levelTargets(run = query) {
  const t = { ...DEFAULT_TARGETS };
  for (const r of (await run(`SELECT level, target FROM rocket_levels`)).rows) t[r.level] = BigInt(r.target);
  return t;
}

const itemView = (r) => (r.kind === 'wip'
  ? { id: r.id, kind: 'wip', name: `WIP ${r.wip_level}`, imageUrl: null, category: 'wip', days: r.days, wipLevel: r.wip_level }
  : r.kind === 'coin'
  ? { id: r.id, kind: 'coin', name: 'Coin', imageUrl: null, category: 'coin', days: null, coins: String(r.coins) }
  : { id: r.id, kind: 'item', name: r.name, imageUrl: r.image_url, category: r.category, days: r.days });

/** Seviye başına ödül listesi: { 1: { mvp: [...], pool: [...] }, ... } */
export async function rewardsByLevel(run = query) {
  const rows = (await run(
    `SELECT w.id, w.level, w.slot, w.days, w.kind, w.coins, w.wip_level, w.store_item_id, s.name, s.image_url, s.category
       FROM rocket_rewards w LEFT JOIN store_items s ON s.id = w.store_item_id
      ORDER BY w.level, w.sort_order, w.id`,
  )).rows;
  const out = Object.fromEntries(LEVELS.map((l) => [l, { mvp: [], pool: [] }]));
  for (const r of rows) out[r.level]?.[r.slot]?.push({ ...itemView(r), storeItemId: r.store_item_id ?? null });
  return out;
}

function stateRow(row, nowMs) {
  const start = roundStartOf(nowMs);
  if (!row || new Date(row.round_start).getTime() !== start) return { start, level: 1, fuel: 0n, buffUntil: 0 };
  return { start, level: row.level, fuel: BigInt(row.fuel), buffUntil: row.buff_until ? new Date(row.buff_until).getTime() : 0 };
}

/**
 * Oda kapatılıp yeniden açılınca yeni oda kaydı (yeni id) oluşur. Roket oda kaydına değil SAHİBİN ODASINA aittir:
 * aynı sahibin aynı türdeki son (kapalı) odasının BU TURA ait roketi, katkıları ve patlama kayıtları yeni odaya taşınır.
 * Böylece roket yalnız gün dönümünde (00:00 Türkiye) sıfırlanır, oda kapanınca sıfırlanmaz. Oda açma işleminin içinde çağrılır.
 */
export async function carryRocketToRoom(run, newRoomId, ownerId, roomType, nowMs = Date.now()) {
  const start = new Date(roundStartOf(nowMs));
  const prev = (await run(
    `SELECT s.room_id FROM rocket_state s JOIN rooms r ON r.id = s.room_id
      WHERE r.owner_id = $1 AND r.room_type = $2 AND r.id <> $3 AND r.is_active = FALSE AND s.round_start = $4
      ORDER BY s.updated_at DESC LIMIT 1`,
    [ownerId, roomType, newRoomId, start],
  )).rows[0];
  if (!prev) return false;
  await run(`UPDATE rocket_state SET room_id = $2, updated_at = NOW() WHERE room_id = $1`, [prev.room_id, newRoomId]);
  await run(`UPDATE rocket_contrib SET room_id = $2 WHERE room_id = $1 AND round_start = $3`, [prev.room_id, newRoomId, start]);
  await run(`UPDATE rocket_explosions SET room_id = $2 WHERE room_id = $1 AND round_start = $3`, [prev.room_id, newRoomId, start]);
  return true;
}

/** Küçük (soket) görünüm: odadaki küçük roket simgesi için. */
function brief(roomId, st, targets, nowMs) {
  const done = st.level > 5;
  const level = done ? 5 : st.level;
  return {
    roomId, level, fuel: String(done ? targets[5] : st.fuel), target: String(targets[level]), done,
    buffUntil: st.buffUntil > nowMs ? st.buffUntil : null, roundEnd: roundEndOf(st.start),
  };
}

/** Tam görünüm (panel/sheet): seviyeler, ödüller, ilk 3, benim katkım. */
export async function rocketView(roomId, userId, nowMs = Date.now()) {
  const [targets, rewards, srow] = await Promise.all([
    levelTargets(), rewardsByLevel(),
    query(`SELECT * FROM rocket_state WHERE room_id = $1`, [roomId]).then((r) => r.rows[0]),
  ]);
  const st = stateRow(srow, nowMs);
  const cur = Math.min(st.level, 5);
  const contribs = (await query(
    `SELECT user_id, fuel FROM rocket_contrib WHERE room_id = $1 AND round_start = $2 AND level = $3 ORDER BY fuel DESC, user_id LIMIT 3`,
    [roomId, new Date(st.start), cur],
  )).rows;
  const mine = userId ? (await query(
    `SELECT fuel FROM rocket_contrib WHERE room_id = $1 AND round_start = $2 AND level = $3 AND user_id = $4`,
    [roomId, new Date(st.start), cur, userId],
  )).rows[0] : null;
  const users = new Map((await loadPublicRows(contribs.map((c) => c.user_id))).map((u) => [u.id, u]));
  return {
    enabled: true, // eski uygulamalar için (roket her zaman açık)
    ...brief(roomId, st, targets, nowMs),
    roundStart: st.start,
    levels: LEVELS.map((l) => ({
      level: l, target: String(targets[l]),
      state: l < st.level ? 'done' : (l === st.level ? 'active' : 'locked'),
      fuel: String(l < st.level ? targets[l] : (l === st.level ? st.fuel : 0n)),
      rewards: rewards[l],
    })),
    top: contribs.map((c, i) => ({ rank: i + 1, fuel: String(c.fuel), user: publicUser(users.get(c.user_id)) })),
    myFuel: String(mine?.fuel ?? 0),
  };
}

/** Mağaza eşyasını envantere verir (süre varsa uzatır); mağaza satın alma kuralıyla aynı anahtar düzeni. wear: takılı öğesi yoksa takılır. */
export async function grantStoreItem(run, userId, item, days, reason, { wear = true } = {}) {
  const linked = item.ref_id && (item.category === 'frame' || item.category === 'entrance_effect');
  const key = linked ? String(item.ref_id) : String(item.id);
  const existing = (await run(
    `SELECT id FROM inventory_items WHERE user_id = $1 AND item_type = $2 AND item_key = $3 AND is_active = TRUE
        AND expires_at IS NOT NULL AND expires_at > NOW() LIMIT 1`,
    [userId, item.category, key],
  )).rows[0];
  if (existing) {
    await run(`UPDATE inventory_items SET expires_at = expires_at + ($2::int * INTERVAL '1 day') WHERE id = $1`, [existing.id, days]);
    return;
  }
  const ins = await run(
    `INSERT INTO inventory_items(user_id, item_type, item_key, item_name, expires_at, metadata)
     VALUES($1,$2,$3,$4, NOW() + ($5::int * INTERVAL '1 day'), $6) RETURNING id`,
    [userId, item.category, key, item.name, days, JSON.stringify({ assetUrl: item.image_url, storeItemId: item.id, rocketReward: reason })],
  );
  if (wear) await equipIfNone(run, userId, item.category, ins.rows[0].id);
}

/** WIP günü: daha yüksek etkin üyelik düşürülmez; aynı seviyeyse süre uzar; değilse yeni seviye başlar (kampanya ödülüyle aynı kural). */
async function grantWipDays(run, userId, level, days) {
  const cur = (await run(`SELECT level, expires_at, is_active FROM user_wip WHERE user_id = $1 FOR UPDATE`, [userId])).rows[0];
  const active = cur && cur.is_active && new Date(cur.expires_at) > new Date();
  if (active && cur.level > level) return;
  if (active && cur.level === level) {
    await run(`UPDATE user_wip SET expires_at = expires_at + ($2::int * INTERVAL '1 day') WHERE user_id = $1`, [userId, days]);
    return;
  }
  await run(
    `INSERT INTO user_wip(user_id, level, starts_at, expires_at, is_active) VALUES($1,$2,NOW(),NOW() + ($3::int * INTERVAL '1 day'),TRUE)
     ON CONFLICT (user_id) DO UPDATE SET level = EXCLUDED.level, starts_at = EXCLUDED.starts_at, expires_at = EXCLUDED.expires_at, is_active = TRUE`,
    [userId, level, days],
  );
}

/**
 * Bir hediye işleminin yakıtını ekler. Aynı işlem (txId) ikinci kez sayılmaz.
 * Dönüş: null (kapalı / sayılmış / yakıt yok) ya da { brief, boomed: [...] } — yayınlar çağıran tarafından yapılır.
 *
 * Patlamada kazananların bakiye satırları kilitlenir. O anda aynı kişiler arasında hediye gönderiliyorsa PostgreSQL iki
 * işlemden birini iptal eder (40P01); iptal edilen yakıt işlemi ödülleriyle birlikte kaybolurdu. Geri alınan deneme kayıt
 * bırakmaz ve yakıt işlem kimliğiyle bir kez sayılır: yeniden denemek güvenlidir.
 */
export async function addRocketFuel(gift) {
  for (let attempt = 1; ; attempt++) {
    try { return await fuelOnce(gift); } catch (e) { if (e.code !== '40P01' || attempt >= 3) throw e; }
  }
}

async function fuelOnce({ roomId, txId, senderId, amount, combo = 1, nowMs = Date.now() }) {
  const fuel = BigInt(amount ?? 0);
  if (fuel <= 0n) return null;
  const targets = await levelTargets();
  const out = await tx(async (c) => {
    const run = (q, p) => c.query(q, p);
    const seen = await run(`INSERT INTO rocket_fuel_log(tx_id, room_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, [txId, roomId]);
    if (!seen.rowCount) return null;
    const start = roundStartOf(nowMs);
    await run(`INSERT INTO rocket_state(room_id, round_start) VALUES($1,$2) ON CONFLICT (room_id) DO NOTHING`, [roomId, new Date(start)]);
    const row = (await run(`SELECT * FROM rocket_state WHERE room_id = $1 FOR UPDATE`, [roomId])).rows[0];
    const cur = stateRow(row, nowMs); // başka tura geçildiyse sıfırlanmış görünür
    const res = applyFuel({ level: cur.level, fuel: cur.fuel, buffUntil: cur.buffUntil }, targets, fuel, nowMs, combo);
    await run(
      `UPDATE rocket_state SET round_start = $2, level = $3, fuel = $4, buff_until = $5, updated_at = NOW() WHERE room_id = $1`,
      [roomId, new Date(start), res.state.level, String(res.state.fuel), res.state.buffUntil ? new Date(res.state.buffUntil) : null],
    );
    const boomed = [];
    const rewardCfg = res.steps.some((s) => s.exploded) ? await rewardsByLevel(run) : null;
    for (const s of res.steps) {
      if (s.add > 0n) {
        await run(
          `INSERT INTO rocket_contrib(room_id, round_start, level, user_id, fuel) VALUES($1,$2,$3,$4,$5)
           ON CONFLICT (room_id, round_start, level, user_id) DO UPDATE SET fuel = rocket_contrib.fuel + EXCLUDED.fuel`,
          [roomId, new Date(start), s.level, senderId, String(s.add)],
        );
      }
      if (!s.exploded) continue;
      const contribs = (await run(
        `SELECT user_id, fuel FROM rocket_contrib WHERE room_id = $1 AND round_start = $2 AND level = $3 ORDER BY fuel DESC, user_id LIMIT 300`,
        [roomId, new Date(start), s.level],
      )).rows.map((r) => ({ userId: r.user_id, fuel: BigInt(r.fuel) }));
      const cfg = rewardCfg[s.level];
      const picks = pickRewards(contribs, targets[s.level], cfg.mvp, cfg.pool);
      // Ödüller derece sırasıyla yazılır; alıcı satırları önce, hediye gönderme işlemindeki gibi kimlik sırasıyla kilitlenir.
      if (picks.length) await run(`SELECT id FROM users WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [picks.map((p) => p.userId)]);
      const grants = [];
      for (const p of picks) {
        for (const it of p.items) {
          if (it.kind === 'wip') {
            // VIP (WIP) günü: daha yüksek etkin üyelik varsa dokunulmaz; aynı seviyeyse süre uzar (kampanya ödülüyle aynı yardımcı).
            await grantWipDays(run, p.userId, it.wipLevel, it.days);
            grants.push({ userId: p.userId, rank: p.rank, name: `WIP ${it.wipLevel}`, days: it.days, wipLevel: it.wipLevel });
            continue;
          }
          if (it.kind === 'coin') {
            // Küçük Coin ödülü: haftalık etkinlik ödülüyle aynı yol (yeni Coin + cüzdan kaydı); ödül metni denetime yazılır.
            const amt = BigInt(it.coins);
            if (amt <= 0n) continue;
            await run(`UPDATE users SET coins = coins + $2, updated_at = NOW() WHERE id = $1`, [p.userId, amt.toString()]);
            await run(
              `INSERT INTO wallet_transactions(user_id, transaction_type, coin_amount, description) VALUES($1,'event_reward',$2,$3)`,
              [p.userId, amt.toString(), `Roket LV${s.level} ödülü`],
            );
            grants.push({ userId: p.userId, rank: p.rank, name: 'Coin', coins: amt.toString(), days: null });
            continue;
          }
          const item = (await run(`SELECT * FROM store_items WHERE id = $1`, [it.storeItemId])).rows[0];
          if (!item) continue;
          await grantStoreItem(run, p.userId, item, it.days, `Roket LV${s.level}`);
          grants.push({ userId: p.userId, rank: p.rank, name: item.name, days: it.days });
        }
      }
      const total = contribs.reduce((a, x) => a + x.fuel, 0n);
      await run(
        `INSERT INTO rocket_explosions(room_id, round_start, level, exploded_by, mvp_user_id, total_fuel, grants)
         VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (room_id, round_start, level) DO NOTHING`,
        [roomId, new Date(start), s.level, senderId, contribs[0]?.userId ?? null, String(total), JSON.stringify(grants)],
      );
      boomed.push({ level: s.level, mvpUserId: contribs[0]?.userId ?? null, grants });
    }
    if (Math.random() < 0.01) { // eski kayıtlar (günlük, geçmiş tur katkıları) seyrek temizlenir
      await run(`DELETE FROM rocket_fuel_log WHERE created_at < NOW() - INTERVAL '2 days'`);
      await run(`DELETE FROM rocket_contrib WHERE round_start < NOW() - INTERVAL '3 days'`);
    }
    return { brief: brief(roomId, { ...res.state, start }, targets, nowMs), boomed, buffStarted: res.buffStarted };
  });
  return out;
}

/** Patlama sonrası yayınlar: odaya, tüm uygulamaya (oda sahibi + patlatan adıyla) ve ödül alanlara bildirim. */
export async function announceRocket(roomId, senderId, out) {
  if (!out) return;
  hub.broadcastRoom(roomId, { type: 'room_rocket', ...out.brief });
  if (!out.boomed.length) return;
  const room = (await query(`SELECT id, name, owner_id, is_hidden FROM rooms WHERE id = $1`, [roomId])).rows[0];
  const ids = [...new Set([senderId, room?.owner_id, ...out.boomed.flatMap((b) => [b.mvpUserId, ...b.grants.map((g) => g.userId)])].filter(Boolean))];
  const users = new Map((await loadPublicRows(ids)).map((u) => [u.id, u]));
  const nameOf = (id) => publicUser(users.get(id))?.displayName ?? 'Biri';
  for (const b of out.boomed) {
    const base = { roomId, level: b.level, mvp: b.mvpUserId ? publicUser(users.get(b.mvpUserId)) : null, exploder: publicUser(users.get(senderId)) };
    hub.broadcastRoom(roomId, { type: 'room_rocket_boom', ...base });
    // Gizli oda tüm uygulamaya duyurulmaz (global hediye şeridiyle aynı kural).
    if (room && !room.is_hidden) {
      hub.broadcastGlobal({
        type: 'rocket_boom_global', eventId: `rocket|${roomId}|${b.level}|${out.brief.roundEnd}`, roomId, level: b.level,
        ownerName: nameOf(room.owner_id), exploderName: nameOf(senderId),
      });
    }
    const seen = new Set();
    for (const g of b.grants) {
      if (seen.has(g.userId)) continue;
      seen.add(g.userId);
      const mine = b.grants.filter((x) => x.userId === g.userId).map((x) => (x.coins ? `${x.coins} Coin` : `${x.name} (${x.days} gün)`)).join(', ');
      notifyUser(g.userId, 'rocket_reward', 'Roket ödülü', `Roket LV${b.level} patladı! Ödülün: ${mine}`, { roomId, level: b.level }).catch(() => {});
    }
  }
}
