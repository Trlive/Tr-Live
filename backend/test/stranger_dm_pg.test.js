// Arkadaş olmayana ücretli mesaj (migration 177): kişi başına en çok 3 mesaj, mesaj başına 1.000 Coin; arkadaşlara ücretsiz.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { skipPg, startPgApp } from './pg_app.js';

let app;
const key = () => ({ 'Idempotency-Key': crypto.randomBytes(16).toString('hex') });
const coins = async (id) => Number((await app.one(`SELECT coins FROM users WHERE id = $1`, [id])).coins);
const person = async (balance = 0) => {
  const id = await app.mkUser();
  if (balance) await app.q(`UPDATE users SET coins = $2 WHERE id = $1`, [id, balance]);
  return { id, token: await app.tokenFor(id) };
};
const send = (from, to, body, headers = key()) => app.call('POST', `/api/messages/with/${to.id}`, { token: from.token, body, headers });
const open = async (me, peer) => (await app.call('GET', `/api/messages/with/${peer.id}`, { token: me.token })).body.access;
const count = async (from, to) => Number((await app.one(`SELECT COUNT(*) AS n FROM direct_messages WHERE sender_id = $1 AND receiver_id = $2`, [from.id, to.id])).n);
const paid = async (id) => (await app.q(`SELECT coin_amount::int AS c FROM wallet_transactions WHERE user_id = $1 AND transaction_type = 'dm_message'`, [id])).rows.map((x) => x.c);

test('arkadaş olmayana mesaj', { skip: skipPg, timeout: 180000 }, async (t) => {
  app = await startPgApp('dm');
  try {
    await t.test('üç mesaj 3.000 Coin; dördüncü gönderilmez ve ücret alınmaz', async () => {
      const a = await person(10000); const b = await person();
      assert.deepEqual(await open(a, b), { friends: false, cost: 1000, max: 3, left: 3, closed: false, request: 'none' });
      for (let i = 1; i <= 3; i++) {
        const r = await send(a, b, { text: `selam ${i}`, payCoins: 1000 });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        assert.equal(r.body.balance, String(10000 - i * 1000));
        assert.equal(r.body.access.left, 3 - i);
      }
      const four = await send(a, b, { text: 'dört', payCoins: 1000 });
      assert.equal(four.status, 403);
      assert.equal(four.body.code, 'dm_limit');
      assert.equal(await coins(a.id), 7000);
      assert.equal(await count(a, b), 3);
      assert.deepEqual(await paid(a.id), [-1000, -1000, -1000]);
      // Sohbeti silmek hakkı geri getirmez.
      await app.call('DELETE', `/api/messages/with/${b.id}`, { token: a.token });
      await app.q(`DELETE FROM direct_messages WHERE sender_id = $1`, [a.id]);
      assert.equal((await send(a, b, { text: 'yine', payCoins: 1000 })).status, 403);
      assert.equal(await coins(a.id), 7000);
    });

    await t.test('ücret ekranda onaylanmadıysa (eski uygulama) ya da değişmişse Coin düşülmez', async () => {
      const a = await person(5000); const b = await person();
      for (const body of [{ text: 'x' }, { text: 'x', payCoins: 500 }, { text: 'x', payCoins: '1000' }, { text: 'x', payCoins: true }]) {
        const r = await send(a, b, body);
        assert.equal(r.status, 403); assert.equal(r.body.code, 'dm_not_friends');
      }
      assert.equal(await coins(a.id), 5000);
      assert.equal(await count(a, b), 0);
    });

    await t.test('Coin yetmezse mesaj da hak da yazılmaz', async () => {
      const a = await person(999); const b = await person();
      const r = await send(a, b, { text: 'x', payCoins: 1000 });
      assert.equal(r.status, 402); assert.equal(r.body.code, 'dm_coins');
      assert.equal(await coins(a.id), 999);
      assert.equal(await count(a, b), 0);
      assert.equal((await open(a, b)).left, 3);
    });

    await t.test('aynı anda gelen 6 istekte en çok 3 mesaj ve 3.000 Coin', async () => {
      const a = await person(20000); const b = await person();
      const rs = await Promise.all(Array.from({ length: 6 }, (_, i) => send(a, b, { text: `m${i}`, payCoins: 1000 })));
      assert.equal(rs.filter((r) => r.status === 201).length, 3, rs.map((r) => r.status).join());
      assert.equal(await coins(a.id), 17000);
      assert.equal(await count(a, b), 3);
    });

    await t.test('yanıtı kaybolan mesajın tekrarı ikinci kez ücret almaz', async () => {
      const a = await person(5000); const b = await person(); const h = key();
      const one = await send(a, b, { text: 'tek', payCoins: 1000 }, h);
      const two = await send(a, b, { text: 'tek', payCoins: 1000 }, h);
      assert.equal(two.status, 201); assert.equal(two.body.message.id, one.body.message.id);
      assert.equal(await coins(a.id), 4000);
      assert.equal(await count(a, b), 1);
    });

    await t.test('hak kişi başınadır; karşı taraf da yanıt için aynı kurala bağlıdır', async () => {
      const a = await person(9000); const b = await person(2000); const c = await person();
      for (let i = 0; i < 3; i++) await send(a, b, { text: `b${i}`, payCoins: 1000 });
      assert.equal((await send(a, c, { text: 'c', payCoins: 1000 })).status, 201);
      assert.equal((await send(b, a, { text: 'yanıt' })).body.code, 'dm_not_friends');
      assert.equal((await send(b, a, { text: 'yanıt', payCoins: 1000 })).status, 201);
      assert.equal(await coins(b.id), 1000);
    });

    await t.test('istek kabul edilince ücretsiz ve sınırsız; arkadaşlık bitince eski hak sıfırlanmaz', async () => {
      const a = await person(3000); const b = await person();
      for (let i = 0; i < 3; i++) await send(a, b, { text: `${i}`, payCoins: 1000 });
      await app.call('POST', `/api/friends/request/${b.id}`, { token: a.token });
      assert.equal((await open(a, b)).request, 'sent');
      assert.equal((await open(b, a)).request, 'received');
      assert.equal((await send(a, b, { text: 'istek bekliyor', payCoins: 1000 })).status, 403);
      await app.call('POST', `/api/friends/accept/${a.id}`, { token: b.token });
      assert.deepEqual(await open(a, b), { friends: true });
      for (let i = 0; i < 4; i++) {
        const r = await send(a, b, { text: `arkadaş ${i}`, payCoins: 1000 });
        assert.equal(r.status, 201); assert.equal(r.body.balance, undefined);
      }
      assert.equal(await coins(a.id), 0);
      await app.call('DELETE', `/api/friends/${b.id}`, { token: a.token });
      assert.equal((await open(a, b)).left, 0);
    });

    await t.test('alıcının mesaj izni ve engel ücretten önce gelir', async () => {
      const a = await person(9000); const b = await person();
      await app.q(`UPDATE users SET who_can_dm = 'nobody' WHERE id = $1`, [b.id]);
      assert.equal((await send(a, b, { text: 'x', payCoins: 1000 })).status, 403);
      assert.equal((await open(a, b)).closed, true);
      await app.q(`UPDATE users SET who_can_dm = 'following' WHERE id = $1`, [b.id]);
      assert.equal((await send(a, b, { text: 'x', payCoins: 1000 })).body.code, 'dm_closed');
      await app.q(`INSERT INTO follows(follower_id, followed_id) VALUES($1,$2)`, [b.id, a.id]);
      assert.equal((await send(a, b, { text: 'x', payCoins: 1000 })).status, 201);
      await app.q(`INSERT INTO user_blocks(blocker_id, blocked_id) VALUES($1,$2)`, [b.id, a.id]);
      assert.equal((await send(a, b, { text: 'x', payCoins: 1000 })).status, 403);
      assert.equal(await coins(a.id), 8000);
    });

    await t.test('fotoğraf yalnız arkadaşlara', async () => {
      const a = await person(5000); const b = await person();
      const url = `/uploads/${crypto.randomUUID()}.png`;
      await app.q(`INSERT INTO upload_owners(url, owner_id) VALUES($1,$2)`, [url, a.id]);
      const r = await send(a, b, { imageUrl: url, payCoins: 1000 });
      assert.equal(r.status, 403, JSON.stringify(r.body));
      assert.match(r.body.error ?? r.body.message, /Fotoğraf göndermek/);
      assert.equal(await coins(a.id), 5000);
    });

    await t.test('CP yakınlığı ücretli mesajla artmaz; geri alma betiği mesajları ve Coin kaydını bırakır', async () => {
      const a = await person(5000); const b = await person();
      await send(a, b, { text: 'x', payCoins: 1000 });
      await app.q((await readFile('../tools/sql/geri_al_177_stranger_messages.sql', 'utf8')));
      assert.equal((await app.one(`SELECT to_regclass('dm_stranger_sends') AS t`)).t, null);
      assert.equal(await count(a, b), 1);
      assert.deepEqual(await paid(a.id), [-1000]);
      assert.equal((await app.q(`SELECT 1 FROM schema_migrations WHERE version = '177'`)).rowCount, 0);
    });
  } finally { await app.stop(); }
});
