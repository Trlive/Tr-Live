// Unvan ve canlı sıra (yalnız görünüm) — gerçek PostgreSQL + gerçek HTTP uçları, kendi geçici veritabanında.
//  U1 geçen haftanın 1.leri: Kral / Kraliçe / Yıldız; 2. sıra, çift ve başka haftalar unvan vermez; Kral + Yıldız olan "king" görünür
//  U2 GET /api/events Kral / Kraliçe çiftini GÖNDERMEZ: çerçeve yalnız kazananın oda kartı ödülüdür, ana sayfanın üstünde gösterilmez
//  U3 GET /api/rooms: unvan tek başına karta çerçeve KOYMAZ (kart = sahibin taktığı oda kartı, bkz. frame_types_pg)
//  U4 süren saatin sırası (yalnız görüntülü odadaki hediyeler, yalnız görüntülü odaya bildirilir): ilk 10; gizli kullanıcının sırası gönderilmez ama yeri korunur
//  U5 odaya yalnız değişince bildirilir; listeden düşünce / saat değişince null gider; yeni saatte aynı sıra yeniden bildirilir
//  U6 hiçbiri Coin, Elmas ya da ödül yazmaz
//  U7 onur unvanları: oda listesi, profil ve kart aynı listeyi verir; saatlik yalnız görüntülü odada; CP ilişki bitince, saat geçince ve gizli kişide yok
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rnd, skipPg, startPgApp } from './pg_app.js';

describe('Unvan ve canlı sıra (PostgreSQL)', { skip: skipPg, timeout: 120000 }, () => {
  let app; let titles; let hr; let hub; let token; let week; let ids;
  const U = {}; const R = {};
  const sent = [];
  const get = (path) => app.call('GET', path, { token });
  const win = (kind, rank, who, partner = null, start = week) => app.q(
    `INSERT INTO weekly_event_results(week_start, kind, rank, user_id, partner_id, score, rewards) VALUES($1,$2,$3,$4,$5,100,'[]')`,
    [start, kind, rank, U[who], partner ? U[partner] : null]);
  const V = {}; // aynı kişilerin görüntülü odaları
  const gift = (to, amount, at, room = V[to]) => app.q(
    `INSERT INTO gift_transactions(sender_id, receiver_id, quantity, coin_amount, created_at, room_id) VALUES($1,$2,1,$3,$4,$5)`, [U.payer, U[to], amount, at, room]);

  before(async () => {
    app = await startPgApp('unvan');
    titles = await import('../src/modules/events/weekly_titles.service.js');
    hr = await import('../src/modules/analytics/hourly_rank.service.js');
    ({ hub } = await import('../src/infrastructure/websocket/realtime.js'));
    hub.broadcastRoom = (roomId, p) => { sent.push({ roomId, ...p }); };
    for (const k of ['king', 'queen', 'star', 'second', 'old', 'mate', 'payer', 'ghosty']) {
      U[k] = (await app.one(`INSERT INTO users(username, display_name, coins, diamonds) VALUES($1,$1,500,500) RETURNING id`, [`tv_${k}_${rnd()}`])).id;
    }
    ids = Object.values(U);
    for (const [i, k] of ['king', 'star', 'second', 'ghosty'].entries()) {
      R[k] = (await app.one(
        `INSERT INTO rooms(name, room_type, seat_count, owner_id, tags, theme, room_number) VALUES($1,'audio',8,$2,'{}','default',$3) RETURNING id`,
        [`tv ${k}`, U[k], 810000001 + i])).id;
      V[k] = (await app.one(
        `INSERT INTO rooms(name, room_type, seat_count, owner_id, tags, theme, room_number) VALUES($1,'video',8,$2,'{}','default',$3) RETURNING id`,
        [`tv v ${k}`, U[k], 811000001 + i])).id;
    }
    const { weekBounds } = await import('../src/modules/events/weekly_events.service.js');
    week = (await weekBounds(-1)).start;
    await app.q(`UPDATE weekly_event_config SET enabled = TRUE WHERE kind IN ('king','queen')`);
    await app.q(`INSERT INTO weekly_event_settlements(week_start) VALUES($1) ON CONFLICT DO NOTHING`, [week]);
    token = await app.tokenFor(U.payer);
  });
  after(() => app?.stop());

  test('U1 geçen haftanın birincileri', async () => {
    await win('king', 1, 'king'); await win('king', 2, 'second');
    await win('queen', 1, 'queen');
    await win('star1', 1, 'star'); await win('star2', 1, 'king'); await win('star1', 2, 'second');
    await win('couple', 1, 'mate', 'payer');
    const older = new Date(week.getTime() - 7 * 86400e3);
    await app.q(`INSERT INTO weekly_event_settlements(week_start) VALUES($1) ON CONFLICT DO NOTHING`, [older]);
    await win('star3', 1, 'old', null, older);
    titles.clearWeeklyTitles();
    const t = await titles.weeklyTitles();
    assert.deepEqual(Object.fromEntries(['king', 'queen', 'star', 'second', 'old', 'mate'].map((k) => [k, t.get(U[k]) ?? null])),
      { king: 'king', queen: 'queen', star: 'star', second: null, old: null, mate: null });
  });

  test('U2 ana sayfanın üstünde Kral / Kraliçe çifti yok', async () => {
    const r = await get('/api/events');
    assert.equal(r.status, 200);
    assert.ok(r.body.events.some((e) => e.kind === 'king'), 'etkinlik bannerı duruyor');
    assert.equal('crowned' in r.body, false, 'yüklü 2.193-2.195 uygulamalarda da çift kart görünmez');
  });

  test('U3 oda listesi: unvan kart çerçevesi değildir', async () => {
    await win('star4', 1, 'ghosty');
    await app.q(`UPDATE users SET is_hidden = TRUE WHERE id = $1`, [U.ghosty]);
    titles.clearWeeklyTitles();
    (await import('../src/modules/rooms/room_list.js')).roomList.clear();
    const list = (await get('/api/rooms?type=audio')).body.rooms;
    const of = (k) => list.find((x) => x.id === R[k]);
    for (const k of ['king', 'star', 'second', 'ghosty']) {
      assert.ok(of(k), `${k} odası listede`);
      assert.equal(of(k).ownerTitle, undefined, `${k}: ödül kartı takılı değilken çerçeve gönderilmez`);
      assert.equal(of(k).owner.roomCardUrl, null);
    }
  });

  test('U4 + U5 + U6 süren saatin sırası ve odaya bildirim', async () => {
    const now = new Date('2020-04-02T10:20:00.000Z');
    const m = (n) => new Date('2020-04-02T10:00:00.000Z').getTime() + n * 60e3;
    await gift('king', 900, new Date(m(1))); await gift('ghosty', 800, new Date(m(2))); await gift('star', 700, new Date(m(3)));
    await gift('second', 5000, new Date(m(4)), R.second); // sesli odadaki hediye yayıncıyı sıraya sokmaz
    const money = async () => (await app.q(`SELECT SUM(coins)::text AS c, SUM(diamonds)::text AS d FROM users WHERE id = ANY($1::uuid[])`, [ids])).rows[0];
    const before = await money();
    hr.clearLiveHostRanks();
    const ranks = await hr.liveHostRanks(now);
    assert.equal(ranks.get(U.king), 1);
    assert.equal(ranks.get(U.ghosty), undefined, 'gizli kullanıcının sırası verilmez');
    assert.equal(ranks.get(U.second), undefined, 'sesli oda sayılmaz');
    assert.equal(ranks.get(U.star), 3, 'gizli kullanıcı 2. sıradaki yerini korur');

    sent.length = 0;
    await hr.announceHostRanks(now);
    const mine = () => sent.filter((e) => e.type === 'room_host_rank').map((e) => [Object.keys(V).find((k) => V[k] === e.roomId) ?? 'sesli', e.type, e.rank]);
    assert.deepEqual(mine().sort(), [['king', 'room_host_rank', 1], ['star', 'room_host_rank', 3]]);
    assert.equal(sent[0].endsAt, '2020-04-02T11:00:00.000Z');
    sent.length = 0;
    await hr.announceHostRanks(now);
    assert.deepEqual(mine(), [], 'değişmeyen sıra tekrar gönderilmez');
    await gift('star', 500, new Date(m(10)));
    hr.clearLiveHostRanks();
    await hr.announceHostRanks(now);
    assert.deepEqual(mine().sort(), [['king', 'room_host_rank', 2], ['star', 'room_host_rank', 1]]);
    sent.length = 0;
    await hr.announceHostRanks(new Date('2020-04-02T11:00:05.000Z'));
    assert.deepEqual(mine().sort(), [['king', 'room_host_rank', null], ['star', 'room_host_rank', null]], 'yeni saatte sıra silinir');

    // Telefon saat bitince sırayı kendisi kaldırır: yeni saatte AYNI sırayı alan oda yine bildirilir.
    for (const [at, end] of [['2020-04-02T11:05:00.000Z', '2020-04-02T12:00:00.000Z'], ['2020-04-02T12:01:00.000Z', '2020-04-02T13:00:00.000Z']]) {
      sent.length = 0;
      await gift('king', 300, new Date(at));
      hr.clearLiveHostRanks();
      await hr.announceHostRanks(new Date(new Date(at).getTime() + 30e3));
      assert.deepEqual(mine(), [['king', 'room_host_rank', 1]], at);
      assert.equal(sent.find((e) => e.roomId === V.king).endsAt, end);
    }

    // Uç: sırası olmayan yayıncıda null; unvan görünür, gizli yayıncınınki görünmez; geçersiz kimlikte 400.
    const r = await get(`/api/leaderboards/hourly/host/${U.second}`);
    assert.equal(r.status, 200);
    assert.deepEqual([r.body.rank, r.body.title], [null, null]);
    assert.ok(new Date(r.body.endsAt) > new Date());
    assert.equal((await get(`/api/leaderboards/hourly/host/${U.king}`)).body.title, 'king');
    assert.equal((await get(`/api/leaderboards/hourly/host/${U.ghosty}`)).body.title, null, 'gizli yayıncının unvanı verilmez');
    assert.equal((await get('/api/leaderboards/hourly/host/abc')).status, 400);
    assert.deepEqual(await money(), before, 'bakiye değişmez');
    assert.equal((await app.q(`SELECT 1 FROM wallet_transactions WHERE user_id = ANY($1::uuid[])`, [ids])).rowCount, 0);
  });

  test('U7 onur unvanları: kapak, profil ve profil kartı', async () => {
    const honor = await import('../src/modules/events/honor_titles.service.js');
    const { roomList } = await import('../src/modules/rooms/room_list.js');
    const fresh = () => { honor.clearHonorTitles(); roomList.clear(); };
    const codes = (list) => (list ?? []).map((t) => t.code);
    const pair = (a, b, relation) => app.q(
      `INSERT INTO cp_pairs(user_a, user_b, relation, relation_since) VALUES(LEAST($1::uuid,$2::uuid), GREATEST($1::uuid,$2::uuid), $3, NOW())
       ON CONFLICT (user_a, user_b) DO UPDATE SET relation = $3`, [U[a], U[b], relation]);
    const money = async () => (await app.one(`SELECT SUM(coins)::text AS c, SUM(diamonds)::text AS d FROM users WHERE id = ANY($1::uuid[])`, [ids]));
    const before = await money();
    await pair('mate', 'payer', 'cp'); await win('couple', 2, 'king', 'second'); await pair('king', 'second', 'cp');
    const hour = (await app.one(`SELECT date_trunc('hour', NOW()) - INTERVAL '1 hour' AS h`)).h; // az önce kapanan saat
    await app.q(`INSERT INTO hourly_rank_settlements(hour) VALUES($1) ON CONFLICT DO NOTHING`, [hour]);
    for (const [rank, who] of [[1, 'king'], [2, 'star'], [3, 'ghosty'], [4, 'second']]) {
      await app.q(`INSERT INTO hourly_rank_results(hour, kind, rank, user_id, total) VALUES($1,'receivers',$2,$3,10)`, [hour, rank, U[who]]);
    }
    fresh();
    assert.deepEqual(codes(await honor.honorTitlesOf(U.king)), ['hourly1', 'king', 'star', 'cp2'], 'önem sırasıyla');
    assert.deepEqual(codes(await honor.honorTitlesOf(U.queen)), ['queen']);
    assert.deepEqual([codes(await honor.honorTitlesOf(U.mate)), codes(await honor.honorTitlesOf(U.payer))], [['cp1'], ['cp1']], 'iki eş de alır');
    assert.deepEqual(codes(await honor.honorTitlesOf(U.second)), ['cp2'], 'saatte 4., haftada 2. olan o unvanları almaz');
    assert.deepEqual(codes(await honor.honorTitlesOf(U.old)), [], 'daha eski hafta sayılmaz');

    const one = async (type, k) => (await get(`/api/rooms?type=${type}`)).body.rooms.find((x) => x.ownerId === U[k]);
    assert.deepEqual(codes((await one('video', 'king')).honors), ['hourly1', 'king', 'star', 'cp2']);
    assert.deepEqual(codes((await one('audio', 'king')).honors), ['king', 'star', 'cp2'], 'saatlik unvan sesli odaya yazılmaz');
    assert.deepEqual(codes((await one('video', 'star')).honors), ['hourly2', 'star']);
    assert.equal((await one('video', 'ghosty')).honors, undefined, 'gizli sahibin unvanı kapakta yok');

    for (const path of [`/api/users/${U.king}/card`, `/api/users/${U.king}`]) {
      const b = (await get(path)).body;
      const list = (b.profile ?? b).honors;
      assert.deepEqual(codes(list), ['hourly1', 'king', 'star', 'cp2'], path);
      assert.equal(new Date(list[0].until).getTime(), new Date(hour).getTime() + 2 * 3600e3, 'saatlik unvan sonraki sonuca kadar');
      assert.ok(new Date(list[1].until).getTime() === week.getTime() + 14 * 86400e3, 'haftalık unvan bu hafta bitene kadar');
    }
    assert.deepEqual(codes((await get(`/api/users/${U.ghosty}/card`)).body.honors), []);
    assert.equal((await get(`/api/users/${U.ghosty}`)).body.profile.honors, undefined, 'gizli profil unvan vermez');
    const self = await app.call('GET', '/api/me', { token: await app.tokenFor(U.ghosty) });
    assert.deepEqual(codes(self.body.user.honors), ['hourly3', 'star'], 'kişi kendi unvanını görür');

    // İlişki bitince CP unvanı, saat eskiyince saatlik unvan kalkar.
    await pair('king', 'second', 'none');
    fresh();
    assert.deepEqual(codes(await honor.honorTitlesOf(U.second)), []);
    await app.q(`DELETE FROM hourly_rank_settlements WHERE hour = $1`, [hour]);
    const stale = new Date(new Date(hour).getTime() - 3600e3);
    await app.q(`INSERT INTO hourly_rank_settlements(hour) VALUES($1) ON CONFLICT DO NOTHING`, [stale]);
    await app.q(`INSERT INTO hourly_rank_results(hour, kind, rank, user_id, total) VALUES($1,'receivers',1,$2,10)`, [stale, U.queen]);
    fresh();
    assert.deepEqual(codes(await honor.honorTitlesOf(U.queen)), ['queen'], 'süresi geçen saatlik unvan gösterilmez');
    assert.deepEqual(await money(), before, 'bakiye değişmez');
  });
});
