// Sosyal listeler ve şifreli oda — gerçek PostgreSQL + gerçek HTTP uçları, kendi geçici veritabanında.
//  L1 takipçi listesi sınır gönderilmeden 30 kişide kesilmez; sınır gönderilince sayfalama eskisi gibi
//  L2 sohbet listesi 50 kişide kesilmez; çok eski ama okunmamış sohbet de görünür; engelli kişi görünmez
//  L3 şifreli oda: şifresiz istek "room_password" koduyla döner ve deneme sayılmaz; yanlış şifre 5 denemede kilitlenir
//  L4 şans kesesi: gönderen ve açan yeni bakiyeyi hem yanıtta hem anlık bildirimde alır; bitmeyen kese iadesi de bildirilir
//  L5 özel mesaj: yanıtı kaybolup aynı anahtarla yeniden gönderilen mesaj bir kez yazılır, karşıya bir kez bildirilir
//  L6 takip: tekrar istek ikinci kayıt açmaz, yalnız o iki kişinin ilişkisi değişir, akıştaki bütün gönderileri doğru işaretlenir
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skipPg, startPgApp } from './pg_app.js';

describe('Sosyal listeler ve şifreli oda (PostgreSQL + HTTP)', { skip: skipPg, timeout: 120000 }, () => {
  let app; let hub; let hashPassword; let expireBags;
  const sent = [];
  before(async () => {
    app = await startPgApp('sosyal');
    ({ hub } = await import('../src/infrastructure/websocket/realtime.js'));
    ({ hashPassword } = await import('../src/middleware/authentication/auth.js'));
    ({ expireBags } = await import('../src/modules/gifts/luckybag.routes.js'));
    const orig = hub.sendToUser.bind(hub);
    hub.sendToUser = (id, p) => { sent.push([id, p]); return orig(id, p); };
  });
  after(() => app?.stop());

  const people = async (n, prefix) => (await app.q(
    `INSERT INTO users(username, display_name) SELECT $1 || i, $1 || i FROM generate_series(1, $2::int) i RETURNING id`, [prefix, n],
  )).rows.map((x) => x.id);
  const wallets = (id) => sent.filter(([u, p]) => u === id && p.type === 'wallet').map(([, p]) => p.coins);

  test('L1 takipçi listesi', async () => {
    const me = await app.mkUser();
    const token = await app.tokenFor(me);
    const fans = await people(75, 'fan_');
    await app.q(`INSERT INTO follows(follower_id, followed_id) SELECT unnest($1::uuid[]), $2`, [fans, me]);
    const all = await app.call('GET', `/api/users/${me}/followers`, { token });
    assert.equal(all.status, 200, JSON.stringify(all.body).slice(0, 200));
    assert.equal(all.body.users.length, 75);
    const page = await app.call('GET', `/api/users/${me}/followers?limit=10&offset=70`, { token });
    assert.equal(page.body.users.length, 5);
  });

  test('L2 sohbet listesi', async () => {
    const me = await app.mkUser();
    const token = await app.tokenFor(me);
    const peers = await people(230, 'dost_');
    // 1. kişi en eski (okunmamış), 230. kişi en yeni; 2. kişi de çok eski ama okunmuş.
    await app.q(
      `INSERT INTO direct_messages(sender_id, receiver_id, body, created_at, read_at)
       SELECT p, $2, 'merhaba', NOW() - make_interval(hours => (231 - n)::int), CASE WHEN n = 1 THEN NULL ELSE NOW() END
       FROM unnest($1::uuid[]) WITH ORDINALITY AS t(p, n)`, [peers, me],
    );
    const get = async () => (await app.call('GET', '/api/messages/conversations', { token })).body.conversations;
    let list = await get();
    assert.equal(list.length, 201, 'son 200 sohbet + okunmamışı olan eski sohbet');
    assert.equal(list[0].peer.id, peers[229]);
    assert.deepEqual([list[200].peer.id, list[200].unread], [peers[0], 1]);
    assert.ok(!list.some((x) => x.peer.id === peers[1]));
    await app.q(`INSERT INTO user_blocks(blocker_id, blocked_id) VALUES($1,$2)`, [me, peers[229]]);
    list = await get();
    assert.ok(!list.some((x) => x.peer.id === peers[229]), 'engelli kişinin sohbeti görünmez');
  });

  test('L3 şifreli oda', async () => {
    const owner = await app.mkUser(); const guest = await app.mkUser(); const stranger = await app.mkUser();
    const room = (await app.one(`INSERT INTO rooms(name, owner_id, password_hash) VALUES('Kilitli', $1, $2) RETURNING id`, [owner, await hashPassword('gizli12')])).id;
    const token = await app.tokenFor(guest);
    const join = (body, t = token) => app.call('POST', `/api/rooms/${room}/join`, { token: t, body });
    for (let i = 0; i < 8; i++) {
      const r = await join({});
      assert.deepEqual([r.status, r.body.code], [403, 'room_password'], `şifresiz ${i + 1}. istek`);
    }
    const wrong = await join({ password: 'yanlis1' });
    assert.deepEqual([wrong.status, wrong.body.message, wrong.body.code], [403, 'Oda şifresi hatalı.', undefined]);
    assert.equal((await join({ password: 'gizli12' })).status, 200);
    const t2 = await app.tokenFor(stranger);
    for (let i = 0; i < 5; i++) assert.equal((await join({ password: `deneme${i}` }, t2)).status, 403);
    assert.equal((await join({ password: 'gizli12' }, t2)).status, 429, '5 yanlış denemeden sonra doğru şifre de beklemeli');
  });

  test('L4 şans kesesi bakiyesi', async () => {
    const a = await app.mkUser(); const b = await app.mkUser();
    await app.q(`UPDATE users SET coins = 1000000 WHERE id = ANY($1::uuid[])`, [[a, b]]);
    const room = (await app.one(`INSERT INTO rooms(name, owner_id) VALUES('Kese', $1) RETURNING id`, [a])).id;
    await app.q(`INSERT INTO room_members(room_id, user_id) VALUES($1,$2),($1,$3)`, [room, a, b]);
    const cfg = (await app.call('GET', '/api/lucky-bags/config', { token: await app.tokenFor(a) })).body.tiers.find((x) => x.kind === 'normal');
    const coins = async (id) => String((await app.one(`SELECT coins FROM users WHERE id = $1`, [id])).coins);

    const s = await app.call('POST', `/api/rooms/${room}/lucky-bags`, { token: await app.tokenFor(a), body: { tier: cfg.id } });
    assert.equal(s.status, 201, JSON.stringify(s.body));
    assert.equal(s.body.balance, String(1000000 - cfg.totalCoins));
    assert.deepEqual([s.body.balance, wallets(a).at(-1)], [await coins(a), await coins(a)]);
    await app.q(`UPDATE lucky_bags SET opens_at = NOW() - INTERVAL '1 second' WHERE id = $1`, [s.body.bag.id]);
    const c = await app.call('POST', `/api/lucky-bags/${s.body.bag.id}/claim`, { token: await app.tokenFor(b) });
    assert.equal(c.status, 200, JSON.stringify(c.body));
    assert.equal(c.body.balance, String(1000000 + Number(c.body.amount)));
    assert.deepEqual([c.body.balance, wallets(b).at(-1)], [await coins(b), await coins(b)]);
    // Süresi dolan kesenin kalanı gönderene döner; toplam Coin değişmez.
    await app.q(`UPDATE lucky_bags SET expires_at = NOW() - INTERVAL '1 second' WHERE id = $1`, [s.body.bag.id]);
    await expireBags();
    assert.equal(wallets(a).at(-1), await coins(a));
    assert.equal(BigInt(await coins(a)) + BigInt(await coins(b)), 2000000n);
    const n = wallets(a).length;
    await expireBags();
    assert.equal(wallets(a).length, n, 'iade bir kez yapılır');
  });

  test('L5 yanıtı kaybolan özel mesaj iki kez yazılmaz', async () => {
    const a = await app.mkUser(); const b = await app.mkUser();
    await app.q(`INSERT INTO friend_requests(requester_id, target_id, status) VALUES($1,$2,'accepted')`, [a, b]);
    const token = await app.tokenFor(a);
    const send = (body, key) => fetch(`${app.base}/api/messages/with/${b}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(key ? { 'Idempotency-Key': key } : {}) },
      body: JSON.stringify(body),
    }).then(async (r) => ({ status: r.status, body: await r.json() }));
    const rows = async () => Number((await app.one(`SELECT COUNT(*) n FROM direct_messages WHERE sender_id = $1`, [a])).n);
    const key = 'mesaj-anahtari-0001';
    const first = await send({ text: 'selam' }, key);
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const again = await send({ text: 'selam' }, key);
    assert.deepEqual([again.status, again.body.message.id], [201, first.body.message.id]);
    assert.equal(await rows(), 1);
    assert.equal(sent.filter(([u, p]) => u === b && p.type === 'dm').length, 1, 'karşıya bir kez bildirilir');
    // Yeni anahtar = yeni mesaj; anahtarsız (eski uygulama) da eskisi gibi.
    assert.notEqual((await send({ text: 'selam' }, 'mesaj-anahtari-0002')).body.message.id, first.body.message.id);
    assert.equal((await send({ text: 'selam' })).status, 201);
    assert.equal(await rows(), 3);
  });

  test('L6 takip et / bırak başka ilişkilere dokunmaz', async () => {
    const [me, a, b, other] = [await app.mkUser(), await app.mkUser(), await app.mkUser(), await app.mkUser()];
    const token = await app.tokenFor(me);
    await app.q(`INSERT INTO follows(follower_id, followed_id) VALUES($1,$2),($3,$2),($3,$1),($2,$1)`, [me, b, other]);
    await app.q(`INSERT INTO posts(user_id, body) VALUES($1,'a1'),($1,'a2'),($2,'b1'),($3,'o1')`, [a, b, other]);
    const pairs = async () => (await app.q(
      `SELECT follower_id || '>' || followed_id p FROM follows WHERE follower_id = ANY($1::uuid[]) ORDER BY 1`, [[me, a, b, other]])).rows.map((x) => x.p);
    const feed = async (scope = 'all') => Object.fromEntries((await app.call('GET', `/api/posts?scope=${scope}`, { token })).body.posts.map((x) => [x.text, x.following]));
    const start = await pairs();
    assert.equal(start.length, 4);
    assert.deepEqual(await feed(), { a1: false, a2: false, b1: true, o1: false });

    for (let i = 0; i < 2; i++) assert.equal((await app.call('POST', `/api/users/${a}/follow`, { token })).status, 200);
    assert.deepEqual(await pairs(), [...start, `${me}>${a}`].sort(), 'tek yeni kayıt; eskiler aynı');
    assert.deepEqual(await feed(), { a1: true, a2: true, b1: true, o1: false }, 'kişinin bütün gönderileri takipte görünür');
    assert.deepEqual(Object.keys(await feed('following')).sort(), ['a1', 'a2', 'b1']);
    assert.equal((await app.call('GET', `/api/users/${a}`, { token })).body.profile.isFollowing, true);

    assert.equal((await app.call('DELETE', `/api/users/${a}/follow`, { token })).status, 200);
    assert.deepEqual(await pairs(), start, 'bırakınca yalnız o kayıt gider');
    await app.q(`INSERT INTO user_blocks(blocker_id, blocked_id) VALUES($1,$2)`, [a, me]);
    assert.equal((await app.call('POST', `/api/users/${a}/follow`, { token })).status, 403, 'engelleyen kişi takip edilemez');
    assert.deepEqual(await pairs(), start);
  });
});
