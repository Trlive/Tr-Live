// Roket Patlaması — gerçek PostgreSQL (migration 141): yakıt, tek sayım, taşma, patlama, ödül (envanter), tur sıfırlama,
// Coin'in DEĞİŞMEMESİ, acil kapatma. Yalnız izole test veritabanında (DATABASE_URL) koşar.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const skip = !process.env.DATABASE_URL && 'DATABASE_URL yok';
process.env.JWT_SECRET ||= 'rocket-pg-test-secret-0123456789abcdef';
const rnd = () => Math.random().toString(36).slice(2, 10);

describe('Roket PostgreSQL', { skip, timeout: 60000 }, () => {
  let db; let svc; let flags;
  const users = []; let roomId; let owner; let store1; let store2; let mvpStore;
  const mkUser = async () => {
    const id = (await db.query(`INSERT INTO users(username, display_name, coins) VALUES($1,$1,'1000') RETURNING id`, ['rk_' + rnd()])).rows[0].id;
    users.push(id);
    return id;
  };
  const fuel = (o) => svc.addRocketFuel({ roomId, txId: crypto.randomUUID(), ...o });

  before(async () => {
    db = await import('../src/infrastructure/database/database.js');
    svc = await import('../src/modules/rooms/rocket.service.js');
    flags = await import('../src/modules/system/feature_flags.service.js');
    owner = await mkUser();
    roomId = (await db.query(`INSERT INTO rooms(name, owner_id) VALUES('Roket odası', $1) RETURNING id`, [owner])).rows[0].id;
    const item = async (name) => (await db.query(
      `INSERT INTO store_items(category, name, image_url, price_coins, duration_days, is_active) VALUES('frame',$1,'/x.png',100,7,TRUE) RETURNING id`, [name + rnd()],
    )).rows[0].id;
    [store1, store2, mvpStore] = [await item('A'), await item('B'), await item('MVP')];
    await db.query(`UPDATE rocket_levels SET target = 1000 WHERE level = 1`);
    await db.query(`UPDATE rocket_levels SET target = 2000 WHERE level = 2`);
    await db.query(`DELETE FROM rocket_rewards`);
    await db.query(`INSERT INTO rocket_rewards(level, slot, store_item_id, days) VALUES(1,'mvp',$1,3),(1,'pool',$2,1),(1,'pool',$3,1)`, [mvpStore, store1, store2]);
  });

  after(async () => {
    await db.query(`DELETE FROM rocket_rewards`);
    await db.query(`UPDATE rocket_levels SET target = CASE level WHEN 1 THEN 1000000 WHEN 2 THEN 1500000 WHEN 3 THEN 4000000 WHEN 4 THEN 9000000 ELSE 10000000 END`);
    await db.query(`DELETE FROM rocket_explosions WHERE room_id = $1`, [roomId]);
    await db.query(`DELETE FROM rocket_contrib WHERE room_id = $1`, [roomId]);
    await db.query(`DELETE FROM rocket_state WHERE room_id = $1`, [roomId]);
    await db.query(`DELETE FROM rocket_fuel_log WHERE room_id = $1`, [roomId]);
    await db.query(`DELETE FROM inventory_items WHERE user_id = ANY($1::uuid[])`, [users]);
    await db.query(`DELETE FROM store_items WHERE id = ANY($1::uuid[])`, [[store1, store2, mvpStore]]);
    await db.query(`DELETE FROM rooms WHERE id = $1`, [roomId]);
    await db.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [users]).catch(() => {});
  });

  test('seed: 5 seviye hedefi ve acil kapatma bayrağı (açık)', async () => {
    const t = (await db.query(`SELECT level FROM rocket_levels ORDER BY level`)).rows.map((r) => r.level);
    assert.deepEqual(t, [1, 2, 3, 4, 5]);
    assert.equal(await svc.rocketOn(), true);
  });

  test('aynı işlem iki kez sayılmaz; yakıt birikir; patlamadan önce ödül yok', async () => {
    const a = await mkUser();
    const txId = crypto.randomUUID();
    const r1 = await svc.addRocketFuel({ roomId, txId, senderId: a, amount: 300n });
    const r2 = await svc.addRocketFuel({ roomId, txId, senderId: a, amount: 300n });
    assert.equal(r1.brief.fuel, '300');
    assert.equal(r2, null);
    assert.equal(r1.boomed.length, 0);
    const v = await svc.rocketView(roomId, a);
    assert.equal(v.fuel, '300');
    assert.equal(v.myFuel, '300');
    assert.equal(v.levels[0].state, 'active');
    assert.equal(v.levels[1].state, 'locked');
  });

  test('hedef aşılınca roket patlar: MVP ödülü, ilk 3 kesin havuz, taşan sonraki seviyeye, Coin değişmez', async () => {
    const [a, b, c] = [users[users.length - 1], await mkUser(), await mkUser()];
    const before = (await db.query(`SELECT SUM(coins)::text s FROM users WHERE id = ANY($1::uuid[])`, [[a, b, c]])).rows[0].s;
    await fuel({ senderId: b, amount: 100n });   // a=300 b=100
    await fuel({ senderId: c, amount: 50n });    // c=50 → toplam 450
    const boom = await fuel({ senderId: b, amount: 650n }); // 450+650=1100 → 1000'de patlar, 100 taşar
    assert.equal(boom.boomed.length, 1);
    assert.equal(boom.boomed[0].level, 1);
    assert.equal(boom.boomed[0].mvpUserId, b, 'b: 750 ile en çok veren');
    assert.equal(boom.brief.level, 2);
    assert.equal(boom.brief.fuel, '100');
    const inv = async (u) => (await db.query(`SELECT item_name, metadata FROM inventory_items WHERE user_id = $1`, [u])).rows;
    assert.equal((await inv(b)).length, 1, 'MVP ödülü (1 eşya)');
    assert.equal((await inv(a)).length, 1, '2. sıra: havuzdan kesin');
    assert.equal((await inv(c)).length, 1, '3. sıra: havuzdan kesin');
    const after = (await db.query(`SELECT SUM(coins)::text s FROM users WHERE id = ANY($1::uuid[])`, [[a, b, c]])).rows[0].s;
    assert.equal(after, before, 'roket Coin üretmez/değiştirmez');
    const ex = (await db.query(`SELECT level, total_fuel::text t, mvp_user_id FROM rocket_explosions WHERE room_id = $1`, [roomId])).rows;
    assert.equal(ex.length, 1);
    assert.equal(ex[0].t, '1000');
    const w = await db.query(`SELECT 1 FROM wallet_transactions WHERE user_id = ANY($1::uuid[]) AND created_at > NOW() - INTERVAL '1 minute'`, [[a, b, c]]);
    assert.equal(w.rowCount, 0, 'finans kaydı yazılmaz');
  });

  test('yeni tura geçilince roket sıfırlanır; BUFF combo ile 2 kat', async () => {
    const a = await mkUser();
    const later = Date.now() + 24 * 3600 * 1000; // bir sonraki tur (24 saat)
    const r = await fuel({ senderId: a, amount: 100n, combo: 5, nowMs: later });
    assert.equal(r.brief.level, 1);
    assert.equal(r.brief.fuel, '200', 'BUFF: 2 kat');
    assert.ok(r.brief.buffUntil > later);
    const v = await svc.rocketView(roomId, a, later);
    assert.equal(v.top[0].user.id, a);
  });

  test('acil kapatma: bayrak kapalıyken yakıt eklenmez', async () => {
    const a = await mkUser();
    await db.query(`UPDATE feature_flags SET enabled = FALSE WHERE key = 'room_rocket'`);
    flags.invalidate();
    try {
      assert.equal(await svc.rocketOn(), false);
      assert.equal(await fuel({ senderId: a, amount: 100n }), null);
    } finally {
      await db.query(`UPDATE feature_flags SET enabled = TRUE WHERE key = 'room_rocket'`);
      flags.invalidate();
    }
  });

  test('Coin ve WIP ödülü: Coin cüzdana + event_reward kaydı, WIP gün olarak verilir (yüksek üyelik düşmez)', async () => {
    const room2 = (await db.query(`INSERT INTO rooms(name, owner_id) VALUES('Roket 2', $1) RETURNING id`, [owner])).rows[0].id;
    const [a, hi] = [await mkUser(), await mkUser()];
    await db.query(`DELETE FROM rocket_rewards`);
    await db.query(
      `INSERT INTO rocket_rewards(level, slot, kind, coins, sort_order) VALUES(1,'mvp','coin',500,0)`,
    );
    await db.query(
      `INSERT INTO rocket_rewards(level, slot, kind, wip_level, days, sort_order) VALUES(1,'mvp','wip',6,3,1),(1,'pool','wip',5,1,1)`,
    );
    await db.query(`INSERT INTO user_wip(user_id, level, starts_at, expires_at, is_active) VALUES($1,9,NOW(),NOW() + INTERVAL '10 days',TRUE)`, [hi]);
    const send = (u, amt) => svc.addRocketFuel({ roomId: room2, txId: crypto.randomUUID(), senderId: u, amount: amt });
    await send(hi, 200n);
    const boom = await send(a, 800n); // a: 800 (MVP), hi: 200 (2. sıra → havuz)
    assert.equal(boom.boomed[0].mvpUserId, a);
    const coins = async (u) => (await db.query(`SELECT coins::text c FROM users WHERE id = $1`, [u])).rows[0].c;
    assert.equal(await coins(a), '1500', 'MVP: +500 Coin');
    assert.equal(await coins(hi), '1000', 'havuz yalnız WIP: Coin değişmez');
    const wt = (await db.query(`SELECT coin_amount::text c, transaction_type t FROM wallet_transactions WHERE user_id = $1`, [a])).rows;
    assert.deepEqual(wt, [{ c: '500', t: 'event_reward' }]);
    const wa = (await db.query(`SELECT level, expires_at > NOW() + INTERVAL '2 days 23 hours' ok FROM user_wip WHERE user_id = $1`, [a])).rows[0];
    assert.equal(wa.level, 6);
    assert.equal(wa.ok, true, '3 gün');
    const wh = (await db.query(`SELECT level FROM user_wip WHERE user_id = $1`, [hi])).rows[0];
    assert.equal(wh.level, 9, 'daha yüksek etkin WIP düşürülmez');
    const v = await svc.rewardsByLevel();
    assert.equal(v[1].mvp.find((x) => x.kind === 'coin').coins, '500');
    assert.equal(v[1].mvp.find((x) => x.kind === 'wip').wipLevel, 6);
    await db.query(`DELETE FROM wallet_transactions WHERE user_id = ANY($1::uuid[])`, [[a, hi]]);
    await db.query(`DELETE FROM rocket_explosions WHERE room_id = $1`, [room2]);
    await db.query(`DELETE FROM rocket_contrib WHERE room_id = $1`, [room2]);
    await db.query(`DELETE FROM rocket_state WHERE room_id = $1`, [room2]);
    await db.query(`DELETE FROM rocket_fuel_log WHERE room_id = $1`, [room2]);
    await db.query(`DELETE FROM user_wip WHERE user_id = ANY($1::uuid[])`, [[a, hi]]);
    await db.query(`DELETE FROM rooms WHERE id = $1`, [room2]);
  });

  test('oda kapatılıp yeniden açılınca roket kaldığı yerden devam eder; önceki günün roketi taşınmaz', async () => {
    const { openFromProfile } = await import('../src/modules/rooms/rooms.shared.js');
    const host = await mkUser();
    const a = await mkUser();
    const profile = { name: 'Taşıma odası', room_type: 'audio', seat_count: 8, tags: [], theme: 'default', room_number: 900000 + Math.floor(Math.random() * 90000) };
    const first = (await openFromProfile(host, profile, false)).room;
    await svc.addRocketFuel({ roomId: first.id, txId: crypto.randomUUID(), senderId: a, amount: 400n });
    await db.query(`UPDATE rooms SET is_active = FALSE, closed_at = NOW() WHERE id = $1`, [first.id]); // oda kapandı
    const second = (await openFromProfile(host, profile, false)).room;
    assert.notEqual(second.id, first.id, 'yeniden açılış yeni oda kaydıdır');
    const v = await svc.rocketView(second.id, a);
    assert.equal(v.fuel, '400', 'yakıt yeni odada devam eder');
    assert.equal(v.myFuel, '400', 'katkılar da taşınır (MVP sırası korunur)');
    // Taşınan roket yeni odada dolmaya devam eder ve patlar.
    const out = await svc.addRocketFuel({ roomId: second.id, txId: crypto.randomUUID(), senderId: a, amount: 700n });
    assert.equal(out.boomed.length, 1, '400 + 700 ≥ 1000 → LV1 patlar');

    // Önceki günün roketi: yeni güne geçince taşınmaz (gün dönümünde sıfırlanır).
    await db.query(`UPDATE rooms SET is_active = FALSE, closed_at = NOW() WHERE id = $1`, [second.id]);
    await db.query(`UPDATE rocket_state SET round_start = round_start - INTERVAL '1 day' WHERE room_id = $1`, [second.id]);
    const third = (await openFromProfile(host, profile, false)).room;
    const v3 = await svc.rocketView(third.id, a);
    assert.equal(v3.level, 1);
    assert.equal(v3.fuel, '0', 'dünkü roket bugüne taşınmaz');

    const ids = [first.id, second.id, third.id];
    for (const t of ['rocket_explosions', 'rocket_contrib', 'rocket_state', 'rocket_fuel_log', 'room_members', 'mic_sessions']) {
      await db.query(`DELETE FROM ${t} WHERE room_id = ANY($1::uuid[])`, [ids]).catch(() => {});
    }
    await db.query(`DELETE FROM inventory_items WHERE user_id = ANY($1::uuid[])`, [[host, a]]);
    await db.query(`DELETE FROM rooms WHERE id = ANY($1::uuid[])`, [ids]);
  });
});
