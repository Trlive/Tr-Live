// Çerçeve türleri (migration 170) — gerçek PostgreSQL + gerçek HTTP uçları, kendi geçici veritabanında.
//  Ç1 dört tür ayrı eşyadır: profil çerçevesi, yayın çerçevesi ve oda kartı birbirini değiştirmez, birbirinden türetilmez
//  Ç2 oda kartı seçimi hemen odanın kartına yansır; çıkarınca kalkar; başka kart seçince o geçerli olur
//  Ç3 haftalık Kral / Kraliçe / Yıldız 1.si oda kartını ödül olarak alır, kendiliğinden takılır; kendi kartı silinmez
//  Ç4 ödülün süresi bitince kişinin kendi kartı geri gelir; ödül takılıyken başka kart seçerse o kart geçerlidir
//  Ç5 gizli kullanıcının kartı ve yayın çerçevesi kimseye gönderilmez
//  Ç6 WIP yayın çerçevesi ayrı eşyadır: kapatmak profil çerçevesini etkilemez
//  Ç7 panel: yayın çerçevesi süreli verilir, satışa açma / fiyat panelden; yeni eşyalar satışta DEĞİL
//  Ç8 geri alma betiği + yeniden uygulama; geçen haftanın birincisine kart verilir, kart takmış olanın seçimine dokunulmaz
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { rnd, skipPg, startPgApp } from './pg_app.js';

describe('Çerçeve türleri (PostgreSQL)', { skip: skipPg, timeout: 120000 }, () => {
  let app; let ev; let list; const U = {}; const R = {}; const T = {};
  const items = {};
  const bag = async (k) => (await app.call('GET', '/api/inventory', { token: T[k] })).body.items;
  const bagOf = async (k, url) => (await bag(k)).find((x) => x.assetUrl === url);
  /** Ana sayfadaki kart. cached: 2 sn'lik liste önbelleği boşaltılmadan (telefondaki gibi). */
  const card = async (k, { cached = false } = {}) => {
    if (!cached) list.clear();
    return (await app.call('GET', '/api/rooms?type=audio', { token: T.viewer })).body.rooms.find((x) => x.id === R[k]);
  };
  const give = async (k, url, days = 7) => {
    const s = items[url];
    return (await app.one(
      `INSERT INTO inventory_items(user_id, item_type, item_key, item_name, expires_at, metadata)
       VALUES($1,$2,$3,$4,NOW() + ($5::int * INTERVAL '1 day'),$6) RETURNING id`,
      [U[k], s.category, s.id, s.name, days, JSON.stringify({ assetUrl: url })])).id;
  };
  const equip = async (k, id, on = true) => {
    const r = await app.call('POST', `/api/inventory/${on ? 'equip' : 'unequip'}`, { token: T[k], body: { itemId: id } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  };

  before(async () => {
    app = await startPgApp('cerceve');
    ev = await import('../src/modules/events/weekly_events.service.js');
    ({ roomList: list } = await import('../src/modules/rooms/room_list.js'));
    for (const k of ['king', 'queen', 'star', 'plain', 'viewer', 'payer', 'wip']) {
      U[k] = (await app.one(`INSERT INTO users(username, display_name) VALUES($1,$1) RETURNING id`, [`ct_${k}_${rnd()}`])).id;
      T[k] = await app.tokenFor(U[k]);
    }
    for (const [i, k] of ['king', 'queen', 'star', 'plain', 'wip'].entries()) {
      R[k] = (await app.one(
        `INSERT INTO rooms(name, room_type, seat_count, owner_id, tags, theme, room_number) VALUES($1,'audio',8,$2,'{}','default',$3) RETURNING id`,
        [`ct ${k}`, U[k], 820000001 + i])).id;
    }
    for (const x of (await app.q(`SELECT id::text, category, name, image_url, price_coins::text AS price, for_sale FROM store_items WHERE image_url LIKE 'style:%'`)).rows) items[x.image_url] = x;
  });
  after(() => app?.stop());

  test('Ç1 üç tür ayrı: biri takılınca diğerleri değişmez', async () => {
    const live = await give('plain', 'style:live_gold');
    await equip('plain', live);
    let c = await card('plain');
    assert.deepEqual([c.owner.liveFrameUrl, c.owner.roomCardUrl, c.owner.frameUrl], ['style:live_gold', null, null], 'yayın çerçevesi tek başına');
    const room = await give('plain', 'style:room_gold');
    await equip('plain', room);
    c = await card('plain');
    assert.deepEqual([c.owner.liveFrameUrl, c.owner.roomCardUrl, c.owner.frameUrl], ['style:live_gold', 'style:room_gold', null]);
    await equip('plain', live, false);
    c = await card('plain');
    assert.deepEqual([c.owner.liveFrameUrl, c.owner.roomCardUrl], [null, 'style:room_gold'], 'yayın çerçevesini çıkarmak oda kartını çıkarmaz');
    // Profil çerçevesi takmak görüntülü kareye çerçeve koymaz.
    const f = await app.one(`INSERT INTO frames(name, image_url) VALUES('Deneme','/assets/cerceve.webp') RETURNING id`);
    const fid = (await app.one(`INSERT INTO inventory_items(user_id, item_type, item_key, item_name, metadata) VALUES($1,'frame',$2,'Deneme','{}') RETURNING id`, [U.plain, f.id])).id;
    await equip('plain', fid);
    const { loadPublicRow } = await import('../src/modules/users/users.service.js');
    const { publicUser } = await import('../src/shared/utils/views.js');
    const u = publicUser(await loadPublicRow(U.plain));
    assert.ok(u.frameUrl, 'profil çerçevesi görünür');
    assert.equal(u.liveFrameUrl, null);
  });

  test('Ç2 seçilen oda kartı hemen kartta: Altın → Neon → yok', async () => {
    const neon = await give('plain', 'style:room_neon');
    assert.equal((await card('plain')).owner.roomCardUrl, 'style:room_gold');
    await equip('plain', neon);
    assert.equal((await card('plain', { cached: true })).owner.roomCardUrl, 'style:room_neon', 'önbelleğin süresi beklenmeden');
    assert.equal((await bagOf('plain', 'style:room_gold')).equipped, false);
    await equip('plain', neon, false);
    assert.equal((await card('plain', { cached: true })).owner.roomCardUrl, null);
  });

  test('Ç3 haftalık birincilere oda kartı', async () => {
    const own = await give('king', 'style:room_neon', 30);
    await equip('king', own);
    const cfg = (await app.q(`SELECT kind, rewards FROM weekly_event_config`)).rows;
    for (const c of cfg) {
      const cards = (c.rewards['1'] ?? []).filter((x) => x.category === 'room_card').map((x) => x.assetUrl);
      const want = c.kind === 'couple' ? [] : [{ king: 'style:room_king', queen: 'style:room_queen' }[c.kind] ?? 'style:room_star'];
      assert.deepEqual(cards, want, c.kind);
      assert.equal((c.rewards['2'] ?? []).some((x) => x.category === 'room_card'), false);
    }
    const { start, end } = await ev.weekBounds(-1);
    const at = new Date(start.getTime() + 3600e3);
    const star = await app.one(`SELECT id FROM gifts ORDER BY coin_price LIMIT 1`);
    await app.q(`UPDATE weekly_event_config SET enabled = FALSE WHERE kind NOT IN ('king','queen','star1')`);
    await app.q(`UPDATE weekly_event_config SET enabled = TRUE, gift_id = CASE WHEN kind = 'star1' THEN $1::uuid ELSE gift_id END WHERE kind IN ('king','queen','star1')`, [star.id]);
    const gift = (from, to, gid, n) => app.q(
      `INSERT INTO gift_transactions(sender_id, receiver_id, gift_id, quantity, coin_amount, created_at) VALUES($1,$2,$3,1,$4,$5)`, [U[from], U[to], gid, n, at]);
    await app.q(`UPDATE users SET gender = CASE id WHEN $1::uuid THEN 'male' ELSE 'female' END WHERE id = ANY(ARRAY[$1, $2]::uuid[])`, [U.king, U.queen]);
    await gift('payer', 'king', null, 900); // en çok hediye alan erkek = Kral, kadın = Kraliçe
    await gift('payer', 'queen', null, 800);
    await gift('star', 'payer', star.id, 50);
    await app.q(`DELETE FROM weekly_event_settlements WHERE week_start = $1`, [start]); // migration 038 geçen haftayı kapanmış sayar
    await ev.settleWeek(start, end);
    const res = (await app.q(`SELECT kind, rank, user_id FROM weekly_event_results WHERE rank = 1 ORDER BY kind`)).rows;
    assert.deepEqual(res.map((x) => [x.kind, Object.keys(U).find((k) => U[k] === x.user_id)]), [['king', 'king'], ['queen', 'queen'], ['star1', 'star']]);
    assert.equal((await card('king')).owner.roomCardUrl, 'style:room_king', 'kendi kartı takılıyken de ödül kartı görünür');
    assert.equal((await card('queen')).owner.roomCardUrl, 'style:room_queen');
    assert.equal((await card('star')).owner.roomCardUrl, 'style:room_star');
    // Yüklü 2.193-2.195 uygulamaları çerçeveyi bu alandan çizer; yalnız kart takılıysa gider.
    assert.deepEqual([(await card('king')).ownerTitle, (await card('queen')).ownerTitle, (await card('star')).ownerTitle], ['king', 'queen', 'star']);
    const worn = (await bag('king')).filter((x) => x.itemType === 'room_card' && x.equipped).map((x) => x.assetUrl);
    assert.deepEqual(worn, ['style:room_king'], 'çantada tek kart "takılı" görünür');
    assert.ok(await bagOf('king', 'style:room_neon'), 'kendi kartı çantada duruyor');
    const { loadProfile } = await import('../src/modules/users/profile.service.js');
    const eq = (await loadProfile(U.viewer, U.king)).equipped.filter((x) => x.itemType === 'room_card').map((x) => x.assetUrl);
    assert.deepEqual(eq, ['style:room_king'], 'profilde tür başına tek eşya');
  });

  test('Ç4 süre bitince kendi kartı geri gelir; seçim her zaman geçerli', async () => {
    const prize = await bagOf('king', 'style:room_king');
    const own = await bagOf('king', 'style:room_neon');
    // Kendi kartını seçerse o görünür, eski uygulamaya da unvan gitmez.
    await equip('king', own.id);
    let c = await card('king');
    assert.deepEqual([c.owner.roomCardUrl, c.ownerTitle], ['style:room_neon', undefined]);
    await equip('king', prize.id);
    assert.equal((await card('king')).owner.roomCardUrl, 'style:room_king');
    // Ödül otomatik takılmış hâlde süresi biterse: kendi kartı kendiliğinden döner.
    const { wearPrize } = await import('../src/modules/users/users.service.js');
    await equip('king', own.id);
    await wearPrize(app.q, U.king, 'room_card', prize.id);
    assert.equal((await card('king')).owner.roomCardUrl, 'style:room_king');
    await app.q(`UPDATE inventory_items SET expires_at = NOW() - INTERVAL '1 second' WHERE id = $1`, [prize.id]);
    c = await card('king');
    assert.deepEqual([c.owner.roomCardUrl, c.ownerTitle], ['style:room_neon', undefined]);
    assert.equal((await bagOf('king', 'style:room_neon')).equipped, true);
  });

  test('Ç5 gizli kullanıcının kartı ve yayın çerçevesi gönderilmez', async () => {
    await equip('queen', await give('queen', 'style:live_pink'));
    assert.equal((await card('queen')).owner.liveFrameUrl, 'style:live_pink');
    await app.q(`UPDATE users SET is_hidden = TRUE WHERE id = $1`, [U.queen]);
    const c = await card('queen');
    assert.deepEqual([c.owner.roomCardUrl ?? null, c.owner.liveFrameUrl ?? null, c.ownerTitle ?? null], [null, null, null]);
    await app.q(`UPDATE users SET is_hidden = FALSE WHERE id = $1`, [U.queen]);
  });

  test('Ç6 WIP yayın çerçevesi profil çerçevesinden ayrı açılıp kapanır', async () => {
    await app.q(`INSERT INTO user_wip(user_id, level, starts_at, expires_at) VALUES($1,7,NOW(),NOW() + INTERVAL '9 days')`, [U.wip]);
    const live = (await bag('wip')).find((x) => x.id === 'wip-live_frame');
    assert.ok(live, 'WIP yayın çerçevesi çantada');
    assert.deepEqual([live.itemType, live.wipLevel, live.equipped], ['live_frame', 7, true]);
    let o = (await card('wip')).owner;
    assert.deepEqual([o.wipLevel, o.wipFrame, o.wipLiveFrame], [7, null, null], 'ikisi de üyelik seviyesinden');
    await equip('wip', 'wip-live_frame', false);
    o = (await card('wip')).owner;
    assert.deepEqual([o.wipFrame, o.wipLiveFrame], [null, 0], 'yalnız yayın çerçevesi kapandı');
    await equip('wip', 'wip-live_frame');
    await equip('wip', 'wip-frame', false);
    o = (await card('wip')).owner;
    assert.deepEqual([o.wipFrame, o.wipLiveFrame], [0, null], 'yalnız profil çerçevesi kapandı');
  });

  test('Ç7 panel: süreli verme, satış ve fiyat; varsayılan satışta değil', async () => {
    const added = ['live_gold', 'live_blue', 'live_pink', 'live_violet', 'room_king', 'room_queen', 'room_star', 'room_hourly'].map((k) => items[`style:${k}`]);
    assert.ok(added.every((x) => x && x.for_sale === false && x.price === '0'));
    const shop = async () => (await app.call('GET', '/api/store/items?category=live_frame', { token: T.plain })).body.items ?? [];
    assert.deepEqual(await shop(), [], 'mağazada satılık yayın çerçevesi yok');
    const owner = await app.mkOwner();
    const tok = await app.tokenFor(owner);
    const g = await app.call('POST', `/api/admin/users/${U.viewer}/grant`, { token: tok, body: { category: 'live_frame', itemKey: items['style:live_blue'].id, days: 3 } });
    assert.ok(g.status < 300, JSON.stringify(g.body));
    const got = await bagOf('viewer', 'style:live_blue');
    assert.ok(got, 'panelden verilen çantada');
    const left = new Date(got.expiresAt) - Date.now();
    assert.ok(left > 2.9 * 864e5 && left <= 3 * 864e5 + 5e3, '3 gün');
    const put = await app.call('POST', `/api/admin/store/items/${items['style:live_blue'].id}/edit`, { token: tok, body: { priceCoins: 500, forSale: true, durationDays: 7 } });
    assert.ok(put.status < 300, JSON.stringify(put.body));
    assert.deepEqual((await shop()).map((x) => [x.imageUrl, String(x.priceCoins)]), [['style:live_blue', '500']]);
  });

  test('Ç8 geri alma + yeniden uygulama, geçen haftanın birincileri', async () => {
    const down = fs.readFileSync(new URL('../../tools/sql/geri_al_170_frame_types.sql', import.meta.url), 'utf8');
    await app.q(down);
    assert.equal((await app.q(`SELECT 1 FROM store_items WHERE category = 'live_frame'`)).rowCount, 0);
    assert.equal((await app.q(`SELECT 1 FROM weekly_event_config WHERE rewards::text LIKE '%style:room_%'`)).rowCount, 0);
    await assert.rejects(app.q(`INSERT INTO store_items(category, name, image_url, price_coins) VALUES('live_frame','x','style:x',0)`), /store_items_category_check/);
    // Yarışmayı kazanmış, ödülsüz iki kişi: birinin takılı kendi kartı var.
    await app.q(`DELETE FROM inventory_items WHERE item_type = 'room_card' AND user_id = ANY($1::uuid[])`, [[U.king, U.queen, U.star]]);
    await app.q(
      `INSERT INTO inventory_items(user_id, item_type, item_key, item_name, metadata) VALUES($1,'room_card','kendi','Altın Oda Kartı','{"assetUrl":"style:room_gold","equipped":true}')`, [U.queen]);
    const before = (await app.one(`SELECT SUM(coins)::text AS c FROM users`)).c;
    const run = () => spawnSync(process.execPath, ['src/infrastructure/database/migration_runner.js'], { env: { ...process.env, MIGRATION_DATABASE_URL: '', MIGRATION_SET_ROLE: '' }, encoding: 'utf8' });
    for (let i = 0; i < 2; i++) { const m = run(); assert.equal(m.status, 0, m.stderr); }
    const cards = (await app.q(
      `SELECT user_id, metadata->>'assetUrl' AS url, metadata->>'equipped' AS eq, expires_at FROM inventory_items WHERE item_type = 'room_card' AND metadata ? 'eventReward' AND user_id = ANY($1::uuid[])`,
      [[U.king, U.queen, U.star]])).rows;
    const by = Object.fromEntries(cards.map((x) => [Object.keys(U).find((k) => U[k] === x.user_id), [x.url, x.eq]]));
    assert.deepEqual(by, { king: ['style:room_king', 'true'], queen: ['style:room_queen', 'false'], star: ['style:room_star', 'true'] });
    const { end } = await ev.weekBounds(0);
    assert.ok(cards.every((x) => new Date(x.expires_at).getTime() === new Date(end).getTime()), 'hafta sonuna kadar');
    assert.equal((await app.one(`SELECT SUM(coins)::text AS c FROM users`)).c, before, 'Coin değişmez');
    assert.equal((await card('queen')).owner.roomCardUrl, 'style:room_gold', 'takılı kendi kartına dokunulmaz');
  });
});
