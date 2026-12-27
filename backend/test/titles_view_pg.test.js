// Unvan ve canlı sıra (yalnız görünüm) — gerçek PostgreSQL + gerçek HTTP uçları, kendi geçici veritabanında.
//  U1 geçen haftanın 1.leri: Kral / Kraliçe / Yıldız; 2. sıra, çift ve başka haftalar unvan vermez; Kral + Yıldız olan "king" görünür
//  U2 GET /api/events crowned: Kral ve Kraliçe; gizli kullanıcı maskeli, banlı kullanıcı ve kapalı etkinlik yok
//  U3 GET /api/rooms ownerTitle: sahibin unvanı; gizli sahibin unvanı HİÇ KİMSEYE (kendisine de) gönderilmez
//  U4 süren saatin sırası: ilk 10; gizli kullanıcının sırası gönderilmez ama yeri korunur
//  U5 odaya yalnız değişince bildirilir; listeden düşünce / saat değişince null gider; yeni saatte aynı sıra yeniden bildirilir
//  U6 hiçbiri Coin, Elmas ya da ödül yazmaz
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
  const gift = (to, amount, at) => app.q(
    `INSERT INTO gift_transactions(sender_id, receiver_id, quantity, coin_amount, created_at) VALUES($1,$2,1,$3,$4)`, [U.payer, U[to], amount, at]);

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

  test('U2 ana sayfa: Kral ve Kraliçe', async () => {
    let r = await get('/api/events');
    assert.equal(r.status, 200);
    assert.equal(r.body.crowned.king.id, U.king);
    assert.equal(r.body.crowned.queen.id, U.queen);
    assert.ok(Array.isArray(r.body.events), 'eski alanlar duruyor');
    await app.q(`UPDATE users SET is_hidden = TRUE WHERE id = $1`, [U.king]);
    await app.q(`UPDATE users SET account_status = 'banned' WHERE id = $1`, [U.queen]);
    r = await get('/api/events');
    assert.equal(r.body.crowned.king.isHidden, true);
    assert.equal(r.body.crowned.king.avatarUrl, null);
    assert.ok(!JSON.stringify(r.body.crowned).includes('tv_king'), 'gizli Kralın adı sızmaz');
    assert.equal(r.body.crowned.queen, null, 'banlı Kraliçe gösterilmez');
    await app.q(`UPDATE users SET is_hidden = FALSE, account_status = 'active' WHERE id = ANY($1::uuid[])`, [[U.king, U.queen]]);
    await app.q(`UPDATE weekly_event_config SET enabled = FALSE WHERE kind = 'king'`);
    r = await get('/api/events');
    assert.equal(r.body.crowned.king, null, 'kapalı etkinlik gösterilmez');
    await app.q(`UPDATE weekly_event_config SET enabled = TRUE WHERE kind = 'king'`);
  });

  test('U3 oda listesi: sahibin unvanı, gizli sahip hariç', async () => {
    await win('star4', 1, 'ghosty');
    await app.q(`UPDATE users SET is_hidden = TRUE WHERE id = $1`, [U.ghosty]);
    titles.clearWeeklyTitles();
    (await import('../src/modules/rooms/room_list.js')).roomList.clear();
    const list = (await get('/api/rooms?type=audio')).body.rooms;
    const of = (k) => list.find((x) => x.id === R[k]);
    assert.equal(of('king').ownerTitle, 'king');
    assert.equal(of('star').ownerTitle, 'star');
    assert.equal(of('second').ownerTitle, undefined);
    assert.ok(of('ghosty'), 'gizli sahibin odası listede');
    assert.equal(of('ghosty').ownerTitle, undefined, 'gizli sahibin unvanı gönderilmez');
  });

  test('U4 + U5 + U6 süren saatin sırası ve odaya bildirim', async () => {
    const now = new Date('2020-04-02T10:20:00.000Z');
    const m = (n) => new Date('2020-04-02T10:00:00.000Z').getTime() + n * 60e3;
    await gift('king', 900, new Date(m(1))); await gift('ghosty', 800, new Date(m(2))); await gift('star', 700, new Date(m(3)));
    const money = async () => (await app.q(`SELECT SUM(coins)::text AS c, SUM(diamonds)::text AS d FROM users WHERE id = ANY($1::uuid[])`, [ids])).rows[0];
    const before = await money();
    hr.clearLiveHostRanks();
    const ranks = await hr.liveHostRanks(now);
    assert.equal(ranks.get(U.king), 1);
    assert.equal(ranks.get(U.ghosty), undefined, 'gizli kullanıcının sırası verilmez');
    assert.equal(ranks.get(U.star), 3, 'gizli kullanıcı 2. sıradaki yerini korur');

    sent.length = 0;
    await hr.announceHostRanks(now);
    const mine = () => sent.filter((e) => e.type === 'room_host_rank').map((e) => [Object.keys(R).find((k) => R[k] === e.roomId), e.type, e.rank]);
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
      assert.equal(sent.find((e) => e.roomId === R.king).endsAt, end);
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
});
