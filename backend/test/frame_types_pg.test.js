// Çerçeve türleri (migration 170) — gerçek PostgreSQL + gerçek HTTP uçları, kendi geçici veritabanında.
//  Ç1 dört tür ayrı eşyadır: profil çerçevesi, yayın çerçevesi ve oda kartı birbirini değiştirmez, birbirinden türetilmez
//  Ç2 oda kartı seçimi hemen odanın kartına yansır; çıkarınca kalkar; başka kart seçince o geçerli olur
//  Ç3 haftalık Kral / Kraliçe / Yıldız: yalnız 1. ödül alır: panelin listesi (yayın çerçevesi) + sistemin 3 günlük oda kartı (2.200.0);
//     kendiliğinden takılır, kendi çerçevesi silinmez; yeni Kral kazanınca kart eskisinden kalkar
//  Ç4 ödülün süresi bitince kişinin kendi çerçevesi geri gelir; ödül takılıyken başkasını seçerse o geçerlidir
//  Ç5 gizli kullanıcının kartı ve yayın çerçevesi kimseye gönderilmez
//  Ç6 WIP yayın çerçevesi ayrı eşyadır: kapatmak profil çerçevesini etkilemez
//  Ç7 panel: yayın çerçevesi süreli verilir, satışa açma / fiyat panelden; yeni eşyalar satışta DEĞİL; Kral / Kraliçe kartı elle verilemez
//  Ç9 Yönetim oda kartı (179): yalnız yönetim hesabına verilir, satılmaz, ödül listesine konmaz, yetki kalkınca düşer
//  Ç8 geri alma betikleri (179, 178, 176, 174, 170) + yeniden uygulama; geçen haftanın birincisine kart verilir, kart takmış olanın seçimine dokunulmaz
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
    for (const k of ['king', 'queen', 'star', 'plain', 'viewer', 'payer', 'wip', 'heir']) {
      U[k] = (await app.one(`INSERT INTO users(username, display_name) VALUES($1,$1) RETURNING id`, [`ct_${k}_${rnd()}`])).id;
      T[k] = await app.tokenFor(U[k]);
    }
    for (const [i, k] of ['king', 'queen', 'star', 'plain', 'wip', 'heir'].entries()) {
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

  test('Ç3 haftalık birincilere panelin ödülü + sistemin 3 günlük oda kartı', async () => {
    const own = await give('king', 'style:live_blue', 30);
    await equip('king', own);
    const cfg = (await app.q(`SELECT kind, rewards FROM weekly_event_config`)).rows;
    for (const c of cfg) {
      if (c.kind === 'couple') { assert.ok(c.rewards['1'].length && c.rewards['2'].length && c.rewards['3'].length, 'çift ödülleri değişmedi'); continue; }
      const url = { king: 'style:live_king', queen: 'style:live_queen' }[c.kind] ?? 'style:live_star';
      assert.deepEqual(c.rewards['1'].map((x) => [x.type, x.category, x.assetUrl, x.days, x.itemKey]), [['item', 'live_frame', url, 7, items[url].id]], c.kind);
      assert.deepEqual([c.rewards['2'], c.rewards['3']], [[], []], `${c.kind}: 2. ve 3. ödül almaz`);
    }
    const { start, end } = await ev.weekBounds(-1);
    const at = new Date(start.getTime() + 3600e3);
    const star = await app.one(`SELECT id FROM gifts ORDER BY coin_price LIMIT 1`);
    await app.q(`UPDATE weekly_event_config SET enabled = FALSE WHERE kind NOT IN ('king','queen','star1')`);
    await app.q(`UPDATE weekly_event_config SET enabled = TRUE, gift_id = CASE WHEN kind = 'star1' THEN $1::uuid ELSE gift_id END WHERE kind IN ('king','queen','star1')`, [star.id]);
    const gift = (from, to, gid, n) => app.q(
      `INSERT INTO gift_transactions(sender_id, receiver_id, gift_id, quantity, coin_amount, created_at) VALUES($1,$2,$3,$6,$4,$5)`, [U[from], U[to], gid, n, at, gid ? n : 1]); // yıldız sıralaması adede bakar: eşitlik olmasın
    await app.q(`UPDATE users SET gender = CASE id WHEN $1::uuid THEN 'male' ELSE 'female' END WHERE id = ANY(ARRAY[$1, $2]::uuid[])`, [U.king, U.queen]);
    await gift('payer', 'king', null, 900); // en çok hediye alan erkek = Kral, kadın = Kraliçe
    await gift('payer', 'queen', null, 800);
    await gift('star', 'payer', star.id, 50);
    await gift('plain', 'payer', star.id, 20); // 2. yıldız: listede, ödülsüz
    await app.q(`DELETE FROM weekly_event_settlements WHERE week_start = $1`, [start]); // migration 038 geçen haftayı kapanmış sayar
    await ev.settleWeek(start, end);
    const res = (await app.q(`SELECT kind, rank, user_id FROM weekly_event_results WHERE rank = 1 ORDER BY kind`)).rows;
    assert.deepEqual(res.map((x) => [x.kind, Object.keys(U).find((k) => U[k] === x.user_id)]), [['king', 'king'], ['queen', 'queen'], ['star1', 'star']]);
    assert.equal((await card('king')).owner.liveFrameUrl, 'style:live_king', 'kendi çerçevesi takılıyken de ödül çerçevesi görünür');
    assert.equal((await card('queen')).owner.liveFrameUrl, 'style:live_queen');
    assert.equal((await card('star')).owner.liveFrameUrl, 'style:live_star');
    // Panelin listesinde yazmayan oda kartı 1.lere kendiliğinden verilir ve takılır; süresi 3 gündür.
    for (const [k, url] of [['king', 'style:room_king'], ['queen', 'style:room_queen'], ['star', 'style:room_star']]) {
      assert.equal((await card(k)).owner.roomCardUrl, url, `${k}: oda kartı takılı`);
      const left = (new Date((await bagOf(k, url)).expiresAt) - Date.now()) / 86400e3;
      assert.ok(left > 2.99 && left <= 3, `${k}: 3 gün (${left})`);
    }
    assert.equal((await app.q(`SELECT 1 FROM inventory_items WHERE metadata->>'assetUrl' LIKE 'style:room_%' AND metadata ? 'eventReward' AND user_id <> ALL($1::uuid[])`, [[U.king, U.queen, U.star]])).rowCount, 0, 'başka kimseye verilmedi');
    assert.equal(await ev.settleWeek(start, end), null, 'aynı hafta ikinci kez kapanmaz, kart iki kez verilmez');
    assert.equal((await app.q(`SELECT 1 FROM user_wip WHERE user_id = ANY($1::uuid[])`, [[U.king, U.queen, U.star, U.plain]])).rowCount, 0, 'üyelik ödülü yok');
    assert.equal((await app.q(`SELECT 1 FROM inventory_items WHERE user_id = $1 AND metadata ? 'eventReward'`, [U.plain])).rowCount, 0, '2. ödül almaz');
    const worn = (await bag('king')).filter((x) => x.itemType === 'live_frame' && x.equipped).map((x) => x.assetUrl);
    assert.deepEqual(worn, ['style:live_king'], 'çantada tek çerçeve "takılı" görünür');
    // Sonraki hafta başkası kazanır: kart ona geçer, önceki Kral'da (süresi bir sebeple sürse bile) kalmaz.
    const next = { start: new Date(start.getTime() - 7 * 86400e3), end: start };
    await app.q(`DELETE FROM weekly_event_settlements WHERE week_start = $1`, [next.start]);
    await app.q(`UPDATE users SET gender = 'male' WHERE id = $1`, [U.heir]);
    await app.q(`INSERT INTO gift_transactions(sender_id, receiver_id, quantity, coin_amount, created_at) VALUES($1,$2,1,5000,$3)`, [U.payer, U.heir, new Date(next.start.getTime() + 3600e3)]);
    await app.q(`UPDATE weekly_event_config SET enabled = (kind = 'king')`);
    await ev.settleWeek(next.start, next.end);
    assert.equal((await card('heir')).owner.roomCardUrl, 'style:room_king', 'yeni Kral');
    assert.equal((await card('king')).owner.roomCardUrl, null, 'eski Kral kartı bırakır');
    assert.equal((await card('star')).owner.roomCardUrl, 'style:room_star', 'yıldız kartı etkilenmez');
    await app.q(`UPDATE weekly_event_config SET enabled = (kind IN ('king','queen','star1'))`);
    // Etkinlik sayfası ödülü yazar; panel yalnız bilgi olarak gösterir.
    const page = (await app.call('GET', '/api/events/king', { token: T.viewer })).body;
    assert.deepEqual(page.rewards['1'].map((x) => [x.category, x.days]), [['room_card', 3], ['live_frame', 7]]);
    assert.deepEqual([page.rewards['2'], page.rewards['3']], [[], []]);
    assert.ok(await bagOf('king', 'style:live_blue'), 'kendi çerçevesi çantada duruyor');
    const { loadProfile } = await import('../src/modules/users/profile.service.js');
    const eq = (await loadProfile(U.viewer, U.king)).equipped.filter((x) => x.itemType === 'live_frame').map((x) => x.assetUrl);
    assert.deepEqual(eq, ['style:live_king'], 'profilde tür başına tek eşya');
  });

  test('Ç4 süre bitince kendi çerçevesi geri gelir; seçim her zaman geçerli', async () => {
    const prize = await bagOf('king', 'style:live_king');
    const own = await bagOf('king', 'style:live_blue');
    await equip('king', own.id);
    let c = await card('king');
    assert.equal(c.owner.liveFrameUrl, 'style:live_blue');
    await equip('king', prize.id);
    assert.equal((await card('king')).owner.liveFrameUrl, 'style:live_king');
    // Ödül otomatik takılmış hâlde süresi biterse: kendi çerçevesi kendiliğinden döner.
    const { wearPrize } = await import('../src/modules/users/users.service.js');
    await equip('king', own.id);
    await wearPrize(app.q, U.king, 'live_frame', prize.id);
    assert.equal((await card('king')).owner.liveFrameUrl, 'style:live_king');
    await app.q(`UPDATE inventory_items SET expires_at = NOW() - INTERVAL '1 second' WHERE id = $1`, [prize.id]);
    c = await card('king');
    assert.equal(c.owner.liveFrameUrl, 'style:live_blue');
    assert.equal((await bagOf('king', 'style:live_blue')).equipped, true);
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

  test('Ç7 panel: süreli verme, satış ve fiyat; koleksiyonlar 20–100 bin Coinle satışta, ödüller satışta değil', async () => {
    const sets = ['frame', 'bubble', 'entry', 'card', 'wave', 'ride', 'room', 'live'].flatMap((k) => [`${k}_sapphire`, `${k}_crescent`]);
    const added = ['live_king', 'live_queen', 'live_star', 'live_gold', 'live_blue', 'live_pink', 'live_violet', 'room_king', 'room_queen', 'room_star', 'room_hourly'].map((k) => items[`style:${k}`]);
    assert.ok(added.every((x) => x && x.for_sale === false && x.price === '0'), 'ödül eşyaları satılmaz');
    const PRICE = { chat_bubble: 20000, mic_wave: 30000, frame: 40000, mini_card: 50000, room_card: 60000, live_frame: 70000, entrance_effect: 85000, vehicle: 100000 };
    for (const k of sets) { const x = items[`style:${k}`]; assert.deepEqual([x.for_sale, x.price], [true, String(PRICE[x.category])], k); }
    // Çizimi tanımayan eski uygulama bu eşyaları ne görür ne satın alır; yeni uygulama fiyatı öder, eşya çantaya girer.
    const listFor = async (v) => (await app.call('GET', '/api/store/items', { token: T.plain, headers: { 'X-App-Version': v } })).body.items.map((x) => x.imageUrl);
    assert.deepEqual(await listFor('2.197.1'), []);
    assert.deepEqual((await listFor('2.198.0')).sort(), sets.map((k) => `style:${k}`).sort());
    const rich = (await app.one(`INSERT INTO users(username, display_name, coins) VALUES($1,$1,125000) RETURNING id`, [`ct_alan_${rnd()}`])).id;
    const buy = async (url, v) => app.call('POST', '/api/store/buy', { token: await app.tokenFor(rich), body: { itemId: items[url].id }, headers: { 'X-App-Version': v, 'Idempotency-Key': `alim-${rnd()}-${rnd()}` } });
    const coins = async () => (await app.one(`SELECT coins::text AS c FROM users WHERE id = $1`, [rich])).c;
    assert.equal((await buy('style:frame_sapphire', '2.197.1')).status, 404);
    assert.equal(await coins(), '125000', 'eski sürümden Coin düşmez');
    for (const [url, left] of [['style:frame_sapphire', '85000'], ['style:entry_crescent', '0']]) {
      const r = await buy(url, '2.198.0');
      assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(await coins(), left);
    }
    assert.equal((await buy('style:bubble_sapphire', '2.198.0')).status, 400, 'Coin yetmeyince alınmaz');
    assert.deepEqual((await app.q(`SELECT item_type, ROUND(EXTRACT(EPOCH FROM expires_at - NOW()) / 86400)::int AS d FROM inventory_items WHERE user_id = $1 ORDER BY 1`, [rich])).rows, [{ item_type: 'entrance_effect', d: 30 }, { item_type: 'frame', d: 30 }]);
    const { buildManifest } = await import('../src/modules/assets/manifest.service.js');
    assert.equal((await buildManifest()).assets.some((x) => x.url.startsWith('style:')), false, 'kodla çizilen giriş, indirilecek dosya listesine girmez');
    const shop = async () => (await app.call('GET', '/api/store/items?category=live_frame', { token: T.plain })).body.items ?? [];
    assert.equal((await shop()).length, 2, 'mağazada yalnız koleksiyonların yayın çerçevesi');
    const owner = await app.mkOwner();
    const tok = await app.tokenFor(owner);
    const g = await app.call('POST', `/api/admin/users/${U.viewer}/grant`, { token: tok, body: { category: 'live_frame', itemKey: items['style:live_blue'].id, days: 3 } });
    assert.ok(g.status < 300, JSON.stringify(g.body));
    // Kral ve Kraliçe oda kartı yalnız birinciye, sistemden: panel listesinde çıkmaz, hiçbir yoldan verilmez, satışa açılmaz.
    const only = ['style:room_king', 'style:room_queen'];
    const listed = (await app.call('GET', '/api/admin/grantables?category=room_card', { token: tok })).body.items.map((x) => x.imageUrl);
    assert.ok(listed.includes('style:room_star') && !listed.some((x) => only.includes(x)), listed.join());
    for (const url of only) {
      const it = items[url].id;
      const tries = [
        ['POST', `/api/admin/users/${U.viewer}/grant`, { category: 'room_card', itemKey: it, days: 3 }],
        ['POST', `/api/admin/store/items/${it}/edit`, { forSale: true, priceCoins: '100' }],
        ['PUT', '/api/admin/weekly-events/star1', { rewards: { 1: [{ type: 'item', category: 'room_card', itemKey: it, days: 3 }], 2: [], 3: [] } }],
        ['PUT', '/api/admin/hourly-ranking', { tiers: [{ from: 1, to: 10, items: [{ category: 'room_card', itemKey: it, hours: 1 }] }] }],
      ];
      for (const [m, path, body] of tries) {
        const no = await app.call(m, path, { token: tok, body });
        assert.equal(no.status, 400, `${path} ${JSON.stringify(no.body)}`);
        assert.match(no.body.error ?? no.body.message, /yalnız o haftanın birincisine/);
      }
      await assert.rejects(app.q(`UPDATE store_items SET for_sale = TRUE, price_coins = 10 WHERE id = $1`, [it]), /store_items_winner_only/);
    }
    assert.equal(await bagOf('viewer', 'style:room_king'), undefined);
    const wk = (await app.call('GET', '/api/admin/weekly-events', { token: tok })).body.events;
    assert.equal(wk.find((x) => x.kind === 'king').autoReward, 'Haftalık Kral Oda Kartı · 3 gün');
    assert.equal(wk.find((x) => x.kind === 'couple').autoReward, null);
    const got = await bagOf('viewer', 'style:live_blue');
    assert.ok(got, 'panelden verilen çantada');
    const left = new Date(got.expiresAt) - Date.now();
    assert.ok(left > 2.9 * 864e5 && left <= 3 * 864e5 + 5e3, '3 gün');
    const put = await app.call('POST', `/api/admin/store/items/${items['style:live_blue'].id}/edit`, { token: tok, body: { priceCoins: 500, forSale: true, durationDays: 7 } });
    assert.ok(put.status < 300, JSON.stringify(put.body));
    assert.deepEqual((await shop()).filter((x) => x.imageUrl === 'style:live_blue').map((x) => String(x.priceCoins)), ['500']);
  });

  test('Ç9 Yönetim oda kartı: yalnız yönetim hesabına, satılmaz, ödül olmaz, yetki kalkınca düşer', async () => {
    const url = 'style:room_staff', msg = /yalnız yönetim hesaplarına verilir/;
    const item = await app.one(`SELECT id, price_coins::int AS price, for_sale FROM store_items WHERE image_url = $1`, [url]);
    assert.deepEqual([item.price, item.for_sale], [0, false]);
    const owner = await app.mkOwner();
    const tok = await app.tokenFor(owner);
    const helper = (await app.one(`INSERT INTO users(username, display_name, system_role) VALUES($1,$1,'support') RETURNING id`, [`yrd_${rnd()}`])).id;
    const lists = async (q) => (await app.call('GET', `/api/admin/grantables?category=room_card${q}`, { token: tok })).body.items.some((x) => x.imageUrl === url);
    assert.deepEqual([await lists(''), await lists(`&userId=${U.viewer}`), await lists(`&userId=${helper}`)], [false, false, true], 'panelde yalnız yönetim hesabına ödül verirken çıkar');
    const give = (to) => app.call('POST', `/api/admin/users/${to}/grant`, { token: tok, body: { category: 'room_card', itemKey: item.id, days: null } });
    const no = [
      await give(U.viewer),
      await app.call('POST', `/api/admin/store/items/${item.id}/edit`, { token: tok, body: { forSale: true, priceCoins: '100' } }),
      await app.call('PUT', '/api/admin/weekly-events/star1', { token: tok, body: { rewards: { 1: [{ type: 'item', category: 'room_card', itemKey: item.id, days: 3 }], 2: [], 3: [] } } }),
      await app.call('PUT', '/api/admin/hourly-ranking', { token: tok, body: { tiers: [{ from: 1, to: 10, items: [{ category: 'room_card', itemKey: item.id, hours: 1 }] }] } }),
    ];
    for (const r of no) { assert.equal(r.status, 400, JSON.stringify(r.body)); assert.match(r.body.error ?? r.body.message, msg); }
    // Başka bir yoldan da olmaz: veritabanı reddeder.
    const raw = (to) => app.q(`INSERT INTO inventory_items(user_id, item_type, item_key, item_name, metadata) VALUES($1,'room_card','x','x',$2)`, [to, { assetUrl: url, equipped: true }]);
    await assert.rejects(raw(U.viewer), msg);
    await assert.rejects(app.q(`UPDATE store_items SET for_sale = TRUE, price_coins = 10 WHERE id = $1`, [item.id]), /store_items_staff_only/);
    const ok = await give(helper);
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    const worn = () => app.one(`SELECT COUNT(*) FILTER (WHERE is_active AND metadata->>'equipped' = 'true')::int AS n FROM inventory_items WHERE user_id = $1 AND metadata->>'assetUrl' = $2`, [helper, url]);
    assert.equal((await worn()).n, 1, 'verilince takılı');
    await assert.rejects(app.q(`UPDATE inventory_items SET user_id = $2 WHERE user_id = $1 AND metadata->>'assetUrl' = $3`, [helper, U.viewer, url]), msg);
    const role = await app.call('POST', `/api/admin/users/${helper}/staff-role`, { token: tok, body: { role: 'user' } });
    assert.ok(role.status < 300, JSON.stringify(role.body));
    assert.equal((await worn()).n, 0, 'yetkisi kalkan hesapta kart kalmaz');
  });

  test('Ç8 geri alma + yeniden uygulama, geçen haftanın birincileri', async () => {
    const down = fs.readFileSync(new URL('../../tools/sql/geri_al_170_frame_types.sql', import.meta.url), 'utf8');
    const money0 = (await app.one(`SELECT SUM(coins)::text AS c FROM users`)).c;
    const sale = await app.one(`UPDATE store_items SET for_sale = TRUE, price_coins = 10 WHERE image_url = 'style:frame_sapphire' RETURNING ref_id`);
    await app.q(`INSERT INTO inventory_items(user_id, item_type, item_key, item_name, metadata) VALUES($1,'frame',$2,'Safir','{}')`, [U.viewer, sale.ref_id]);
    const sql = (f) => fs.readFileSync(new URL(`../../tools/sql/${f}.sql`, import.meta.url), 'utf8');
    await app.q(sql('geri_al_179_staff_room_card')); // geri alma en yeniden eskiye gider
    assert.equal((await app.q(`SELECT 1 FROM store_items WHERE image_url = 'style:room_staff' UNION ALL SELECT 1 FROM pg_proc WHERE proname LIKE 'staff_room_card%'`)).rowCount, 0);
    await app.q(sql('geri_al_178_animated_room_cover'));
    await app.q(sql('geri_al_176_weekly_room_cards'));
    assert.equal((await app.one(`SELECT duration_days AS d FROM store_items WHERE image_url = 'style:room_king'`)).d, 7);
    await app.q(sql('geri_al_174_store_collections'));
    assert.deepEqual((await app.q(`SELECT image_url, is_active, for_sale FROM store_items WHERE image_url ~ '_(sapphire|crescent)$' ORDER BY 1`)).rows,
      ['style:entry_crescent', 'style:frame_sapphire'].map((image_url) => ({ image_url, is_active: false, for_sale: false })), 'yalnız kullanıcıda olan eşya kalır, satışı kapanır');
    assert.equal((await app.one(`SELECT rewards->'1'->0->>'type' AS t FROM weekly_event_config WHERE kind = 'king'`)).t, 'wip', 'eski ödül listesi döndü');
    assert.equal((await app.one(`SELECT SUM(coins)::text AS c FROM users`)).c, money0);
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
    assert.deepEqual((await app.q(`SELECT DISTINCT duration_days AS d, for_sale FROM store_items WHERE image_url IN ('style:room_king','style:room_queen','style:room_star')`)).rows, [{ d: 3, for_sale: false }]);
  });
});
