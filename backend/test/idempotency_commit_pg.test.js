// Para işlemi KAYDEDİLDİKTEN sonra gelen hata (denetim 2026-12, bulgu F-01) — gerçek PostgreSQL + gerçek HTTP uçları.
// Kendi geçici veritabanını kurar (finans kilidini açtığı için ortak test veritabanını etkilemez).
//
// Senaryo: kullanıcı işlem yapar, tutar düşer (COMMIT), hemen ardından yanıtı hazırlayan okuma sorgusu tek seferlik bir
// veritabanı hatası alır. Uygulama aynı Idempotency-Key ile tekrar dener. Beklenen: işlem İKİNCİ KEZ YAPILMAZ.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import pg from 'pg';
import { startPgApp, skipPg } from './pg_app.js';

const key = () => crypto.randomBytes(16).toString('hex');

// Tek seferlik veritabanı hatası: metni eşleşen ilk havuz sorgusu düşer (bağlantı koptu), sonrakiler çalışır.
let failOn = null;
const realQuery = pg.Pool.prototype.query;
pg.Pool.prototype.query = function patched(text, ...rest) {
  if (failOn && typeof text === 'string' && failOn.test(text)) {
    failOn = null;
    return Promise.reject(Object.assign(new Error('Connection terminated unexpectedly'), { code: 'ECONNRESET' }));
  }
  return realQuery.call(this, text, ...rest);
};

describe('Kayıttan sonraki hata ikinci kez ödetmez (PostgreSQL + HTTP)', { skip: skipPg, timeout: 240000 }, () => {
  let t;
  const U = {};
  const q = (s, p) => t.q(s, p);
  const one = (s, p) => t.one(s, p);
  const post = async (path, body, k, lang) => {
    const r = await t.call('POST', path, { token: U.token, body, headers: { 'Idempotency-Key': k, ...(lang ? { 'X-App-Lang': lang } : {}) } });
    return { ...r, replay: r.headers.get('idempotent-replay') === 'true' };
  };
  const wallet = () => one(`SELECT coins::text, usd_cents::text FROM users WHERE id = $1`, [U.user]);

  before(async () => {
    t = await startPgApp('idem', { unlockFinance: true });
    U.user = await t.mkUser();
    await q(`UPDATE users SET phone_verified_at = NOW() WHERE id = $1`, [U.user]);
    U.dealer = (await one(`INSERT INTO dealer_accounts(name, owner_user_id, coin_balance) VALUES('Bayi', $1, 1000) RETURNING id`, [await t.mkUser()])).id;
    U.token = await t.tokenFor(U.user);
  });

  after(async () => {
    pg.Pool.prototype.query = realQuery;
    await t?.stop();
  });

  beforeEach(async () => {
    failOn = null;
    await q(`UPDATE users SET usd_cents = 10000, coins = 1000000 WHERE id = $1`, [U.user]);
  });

  // ---- Gerçek uçlar: kayıttan sonraki okuma düşer; kullanıcı başarı görür, tekrar ikinci kez işlemez ----

  test('Fasulye → Coin: tek çevirme; yanıt başarı, tekrar saklanan yanıtı alır', async () => {
    const k = key();
    const body = { amountCents: 1000 };
    failOn = /SELECT usd_cents, kyc_status FROM users/;
    const first = await post('/api/usd/coin-exchanges', body, k);
    assert.equal(failOn, null, 'hata gerçekten üretildi');
    assert.equal(first.status, 201);
    assert.equal(first.body.wallet, null, 'cüzdan okunamadı, işlem yine başarılı');
    const afterFirst = await wallet();
    assert.equal(afterFirst.usd_cents, '9000');
    const second = await post('/api/usd/coin-exchanges', body, k);
    assert.equal(second.status, 201);
    assert.equal(second.replay, true);
    assert.deepEqual(await wallet(), afterFirst, 'ikinci istek bakiyeyi değiştirmedi');
    assert.equal((await one(`SELECT COUNT(*)::int AS n FROM usd_coin_exchanges WHERE user_id = $1`, [U.user])).n, 1);
  });

  test('Bayiye gönderim (geri alınamaz): tek gönderim', async () => {
    const k = key();
    const body = { dealerId: U.dealer, amountCents: 1000 };
    failOn = /SELECT usd_cents, kyc_status FROM users/;
    const first = await post('/api/usd/dealer-transfers', body, k);
    assert.equal(failOn, null);
    const second = await post('/api/usd/dealer-transfers', body, k);
    assert.deepEqual([first.status, second.status, second.replay], [201, 201, true]);
    assert.equal((await wallet()).usd_cents, '9000');
    assert.equal((await one(`SELECT COUNT(*)::int AS n FROM usd_dealer_transfers WHERE user_id = $1`, [U.user])).n, 1);
  });

  test('Çekim talebi: tek talep', async () => {
    const k = key();
    const body = { amountCents: 2000, method: 'IBAN', account: 'TR00 0000 0000 0000 0000 0000 00 Deneme Kisi' };
    failOn = /SELECT usd_cents, kyc_status FROM users/;
    const first = await post('/api/usd/withdrawals', body, k);
    assert.equal(failOn, null);
    const second = await post('/api/usd/withdrawals', body, k);
    assert.deepEqual([first.status, second.status, second.replay], [201, 201, true]);
    assert.equal((await wallet()).usd_cents, '8000');
    assert.equal((await one(`SELECT COUNT(*)::int AS n FROM usd_withdrawals WHERE user_id = $1`, [U.user])).n, 1);
  });

  test('Şanslı çanta: tek çanta; kayıttan sonra sorgu kalmadığı için gönderen bilgisiyle döner', async () => {
    const room = (await one(`INSERT INTO rooms(owner_id, name) VALUES($1,'Deneme') RETURNING id`, [U.user])).id;
    await q(`INSERT INTO room_members(room_id, user_id) VALUES($1,$2)`, [room, U.user]);
    const { BAG_TIERS } = await import('../src/modules/system/rewards_config.service.js');
    const [tier, t] = Object.entries(BAG_TIERS).find(([, x]) => x.kind !== 'super');
    const k = key();
    failOn = /FROM lucky_bag_claims/;
    const first = await post(`/api/rooms/${room}/lucky-bags`, { tier }, k);
    const second = await post(`/api/rooms/${room}/lucky-bags`, { tier }, k);
    assert.deepEqual([first.status, second.status, second.replay], [201, 201, true]);
    assert.equal(first.body.bag.sender.id, U.user);
    assert.deepEqual([first.body.bag.mine, first.body.bag.noteSaid, first.body.bag.claims], [null, false, []]);
    assert.equal((await one(`SELECT COUNT(*)::int AS n FROM lucky_bags WHERE sender_id = $1`, [U.user])).n, 1);
    assert.equal(1000000n - BigInt((await wallet()).coins), BigInt(t.total));
  });

  // Sınır tekrar korumasından önce duruyordu: 6. çantanın yanıtı yolda kaybolursa tekrarı 429 alıyor, 2.190 ve öncesi uygulama
  // anahtarı bırakıyor, sonraki dokunuşta ikinci çanta ödeniyordu.
  test('sınıra takılan tekrar kaydedilmiş işlemin yanıtını alır; yeni işlem yine sınırda kalır', async () => {
    const id = await t.mkUser();
    const token = await t.tokenFor(id);
    await q(`UPDATE users SET coins = 100000000 WHERE id = $1`, [id]);
    const room = (await one(`INSERT INTO rooms(owner_id, name) VALUES($1,'Sınır') RETURNING id`, [id])).id;
    await q(`INSERT INTO room_members(room_id, user_id) VALUES($1,$2)`, [room, id]);
    const { BAG_TIERS } = await import('../src/modules/system/rewards_config.service.js');
    const [tier, bag] = Object.entries(BAG_TIERS).find(([, x]) => x.kind !== 'super');
    const send = (k) => t.call('POST', `/api/rooms/${room}/lucky-bags`, { token, body: { tier }, headers: { 'Idempotency-Key': k } });
    const keys = Array.from({ length: 6 }, key);
    const seventh = key();
    const { config } = await import('../src/config.js');
    config.firewall.enabled = true;   // sıklık sınırı testlerde kapalıdır; yalnız burada açılır
    try {
      for (const k of keys) assert.equal((await send(k)).status, 201);
      const again = await send(keys[5]);
      assert.deepEqual([again.status, again.headers.get('idempotent-replay')], [201, 'true']);
      assert.equal((await send(seventh)).status, 429);
    } finally {
      config.firewall.enabled = false;
    }
    assert.equal((await one(`SELECT COUNT(*)::int AS n FROM lucky_bags WHERE sender_id = $1`, [id])).n, 6);
    assert.equal((await one(`SELECT coins::text FROM users WHERE id = $1`, [id])).coins, String(100000000n - 6n * BigInt(bag.total)));
    assert.equal((await one(`SELECT COUNT(*)::int AS n FROM idempotency_keys WHERE user_id = $1 AND key = $2`, [id, seventh])).n, 0, 'reddedilen anahtar kalmaz');
  });

  test('WIP satın alma: tek ödeme; üyelik yanıtta', async () => {
    const plan = await one(`SELECT id, level, price_coins::text AS price FROM wip_plans WHERE is_active ORDER BY price_coins LIMIT 1`);
    await q(`UPDATE users SET coins = 100000000 WHERE id = $1`, [U.user]);
    const k = key();
    failOn = /FROM user_wip uw JOIN wip_tiers/;
    const first = await post('/api/wip/purchase', { planId: plan.id }, k);
    assert.equal(failOn, null);
    const second = await post('/api/wip/purchase', { planId: plan.id }, k);
    assert.deepEqual([first.status, second.status, second.replay], [200, 200, true]);
    assert.equal(first.body.wip.level, plan.level);
    assert.equal(100000000n - BigInt((await wallet()).coins), BigInt(plan.price), 'paket bedeli bir kez düştü');
  });

  // Yanıtı kaybolan satıştan sonra bayi BAŞKA kişiye satarsa eski sunucu ilk satışın yanıtını döndürüyordu: ekranda
  // "gönderildi" yazıyor, ikinci kişiye hiçbir şey gitmiyordu.
  test('aynı anahtar başka alıcıyla: ilk işlemin yanıtı dönmez, Coin de gitmez; aynı satışın tekrarı ilk sonucu alır', async () => {
    const [seller, a, b] = [await t.mkUser(), await t.mkUser(), await t.mkUser()];
    await q(`INSERT INTO dealer_accounts(name, owner_user_id, coin_balance) VALUES('Satıcı', $1, 100000)`, [seller]);
    const token = await t.tokenFor(seller);
    const k = key();
    const sell = async (userId, amount, extra, kk = k) => {
      const r = await t.call('POST', '/api/dealer/sell', { token, body: { userId, amount, ...extra }, headers: { 'Idempotency-Key': kk } });
      return { status: r.status, body: r.body, replay: r.headers.get('idempotent-replay') === 'true' };
    };
    const state = async () => ({
      a: (await one('SELECT coins::text AS c FROM users WHERE id = $1', [a])).c,
      b: (await one('SELECT coins::text AS c FROM users WHERE id = $1', [b])).c,
      stok: (await one('SELECT coin_balance::text AS c FROM dealer_accounts WHERE owner_user_id = $1', [seller])).c,
    });
    const start = await state();
    assert.equal((await sell(a, '1000')).status, 200);
    const sold = { ...start, a: String(BigInt(start.a) + 1000n), stok: '99000' };
    assert.deepEqual(await state(), sold);

    const other = await sell(b, '5000');
    assert.deepEqual([other.status, other.body.code, other.replay], [409, 'idempotency_mismatch', false]);
    assert.equal((await sell(a, '2000')).body.code, 'idempotency_mismatch', 'tutar değişti: başka işlem');
    assert.deepEqual(await state(), sold, 'ne stok ne bakiye değişti');

    const again = await sell(a, '1000', { description: 'dekont 12', priceTry: '10' });
    assert.deepEqual([again.status, again.replay], [200, true], 'yalnız açıklama değişti: aynı satış');
    assert.deepEqual(await state(), sold);
    assert.equal((await sell(b, '5000', {}, key())).status, 200);
    assert.deepEqual(await state(), { ...sold, b: String(BigInt(start.b) + 5000n), stok: '94000' });
  });

  // ---- Merkezî koruma: uç kendini korumasa da anahtar kayıttan sonra silinmez ----

  describe('idempotent + tx', () => {
    let mini; let miniBase; let handler; let runs;
    const spend = async (c, amount = 100) => {
      await c.query(`UPDATE users SET coins = coins - $2 WHERE id = $1`, [U.user, amount]);
      await c.query(`INSERT INTO wallet_transactions(user_id, transaction_type, coin_amount, description) VALUES($1,'store_purchase',$2,'deneme')`, [U.user, -amount]);
    };
    const go = async (k, path = '/pay') => {
      const r = await fetch(`${miniBase}${path}`, { method: 'POST', headers: { 'Idempotency-Key': k } });
      return { status: r.status, body: await r.json(), replay: r.headers.get('idempotent-replay') === 'true' };
    };
    const stored = (k) => one(`SELECT status_code FROM idempotency_keys WHERE user_id = $1 AND key = $2`, [U.user, k]);
    let tx;

    before(async () => {
      const express = (await import('express')).default;
      const { idempotent } = await import('../src/middleware/validation/idempotency.js');
      ({ tx } = await import('../src/infrastructure/database/database.js'));
      const a = express();
      a.use((req, res, next) => { req.user = { id: U.user }; next(); });
      a.post(['/pay', '/pay/:who'], idempotent('deneme'), async (req, res) => { runs += 1; await handler(req, res); });
      // eslint-disable-next-line no-unused-vars
      a.use((e, req, res, next) => res.status(e.status ?? 500).json({ message: e.status ? e.message : 'Sunucu hatası.', ...(e.appCode ? { code: e.appCode } : {}) }));
      await new Promise((r) => { mini = a.listen(0, '127.0.0.1', r); });
      miniBase = `http://127.0.0.1:${mini.address().port}`;
    });
    beforeEach(() => { runs = 0; });
    after(() => new Promise((r) => mini.close(r)));

    test('kayıttan SONRA hata: 409 idempotency_committed, tekrar aynı yanıt, işlem bir kez', async () => {
      const k = key();
      handler = async () => { await tx((c) => spend(c)); throw new Error('kayıttan sonra'); };
      const first = await go(k);
      const second = await go(k);
      assert.deepEqual([first.status, first.body.code], [409, 'idempotency_committed']);
      assert.deepEqual([second.status, second.body.code, second.replay], [409, 'idempotency_committed', true]);
      assert.equal(runs, 1);
      assert.equal((await wallet()).coins, '999900');
    });

    test('alıcı adresin içindeyse de ayırt edilir; önceki sürümün yazdığı (özetsiz) anahtar geçerli kalır', async () => {
      const k = key();
      handler = async (req, res) => { await tx((c) => spend(c)); res.json({ who: req.params.who }); };
      assert.deepEqual((await go(k, '/pay/ayse')).body, { who: 'ayse' });
      assert.deepEqual([(await go(k, '/pay/veli')).body.code, runs], ['idempotency_mismatch', 1]);
      const old = key();
      await q(`INSERT INTO idempotency_keys(user_id, key, endpoint, status_code, response) VALUES($1,$2,'deneme',200,'{"eski":true}')`, [U.user, old]);
      const r = await go(old);
      assert.deepEqual([r.status, r.body, r.replay, runs], [200, { eski: true }, true, 1]);
      const foreign = key();
      await q(`INSERT INTO idempotency_keys(user_id, key, endpoint, status_code, response) VALUES($1,$2,'baska#0123456789abcdef',200,'{}')`, [U.user, foreign]);
      assert.equal((await go(foreign)).status, 422);
    });

    test('kayıttan ÖNCE hata: anahtar silinir, aynı anahtarla yeniden denenebilir', async () => {
      const k = key();
      handler = async () => { await tx(async (c) => { await spend(c); throw Object.assign(new Error('Yetersiz Coin.'), { status: 400 }); }); };
      const first = await go(k);
      assert.deepEqual([first.status, first.body.message], [400, 'Yetersiz Coin.']);
      assert.equal(await stored(k), undefined);
      handler = async (req, res) => { await tx((c) => spend(c)); res.json({ ok: true }); };
      const second = await go(k);
      assert.deepEqual([second.status, second.body.ok, second.replay], [200, true, false]);
      assert.equal((await wallet()).coins, '999900');
    });

    test('para defterine yazmayan işlem kaydedilip sonra hata olursa "kaydedildi" DENMEZ', async () => {
      const k = key();
      handler = async () => { await tx((c) => c.query(`UPDATE users SET updated_at = NOW() WHERE id = $1`, [U.user])); throw Object.assign(new Error('Yetersiz Coin.'), { status: 400 }); };
      const first = await go(k);
      assert.deepEqual([first.status, first.body.message], [400, 'Yetersiz Coin.']);
      assert.equal(await stored(k), undefined);
    });

    test('COMMIT gönderildi, yanıtı gelmeden bağlantı koptu: sonuç bilinmiyor → anahtar durur, ikinci kez işlenmez', async () => {
      const k = key();
      handler = async (req, res) => {
        await tx(async (c) => {
          await spend(c);
          const real = c.query; // tx() bu nesnenin query'sini çağırır: COMMIT çalışır ama yanıtı kaybolur
          c.query = async (sql, ...rest) => {
            const r = await real(sql, ...rest);
            if (sql === 'COMMIT') throw Object.assign(new Error('Connection terminated unexpectedly'), { code: 'ECONNRESET' });
            return r;
          };
        });
        res.json({ ok: true });
      };
      const first = await go(k);
      assert.deepEqual([first.status, first.body.code], [409, 'idempotency_unknown']);
      const second = await go(k);
      assert.deepEqual([second.status, second.body.code], [409, 'idempotency_running']);
      assert.equal(runs, 1);
      assert.equal((await wallet()).coins, '999900');
    });

    test('şanslı havuza Coin eklemek de sayılır: COMMIT yanıtı kaybolursa ikinci kez eklenmez', async () => {
      const k = key();
      const gift = (await one(`SELECT id FROM gifts WHERE category = 'lucky' LIMIT 1`)).id;
      const seeded = async () => (await one(`SELECT COALESCE(SUM(seeded), 0)::text AS n FROM lucky_pools WHERE gift_id = $1`, [gift])).n;
      const start = BigInt(await seeded());
      handler = async (req, res) => {
        await tx(async (c) => {
          await c.query(`INSERT INTO lucky_pools(gift_id, jackpot_balance, seeded) VALUES($1, 1000, 1000)
            ON CONFLICT (gift_id) DO UPDATE SET jackpot_balance = lucky_pools.jackpot_balance + 1000, seeded = lucky_pools.seeded + 1000`, [gift]);
          const real = c.query;
          c.query = async (sql, ...rest) => {
            const r = await real(sql, ...rest);
            if (sql === 'COMMIT') throw Object.assign(new Error('Connection terminated unexpectedly'), { code: 'ECONNRESET' });
            return r;
          };
        });
        res.json({ ok: true });
      };
      assert.equal((await go(k)).body.code, 'idempotency_unknown');
      assert.equal((await go(k)).body.code, 'idempotency_running');
      assert.equal(BigInt(await seeded()) - start, 1000n);
    });

    test('işlem içinde yutulan sorgu hatası başarı sayılmaz (COMMIT → ROLLBACK)', async () => {
      const k = key();
      handler = async (req, res) => {
        await tx(async (c) => { await spend(c); await c.query('SELECT olmayan_sutun FROM users').catch(() => {}); });
        res.json({ ok: true });
      };
      const first = await go(k);
      assert.equal(first.status, 500);
      assert.equal(await stored(k), undefined, 'hiçbir şey kaydedilmedi: yeniden denenebilir');
      assert.equal((await wallet()).coins, '1000000');
    });

    test('yanıttan SONRA oluşan hata verilmiş sonucu bozmaz', async () => {
      const k = key();
      handler = async (req, res) => { await tx((c) => spend(c)); res.status(201).json({ ok: true }); throw new Error('yanıttan sonra'); };
      const first = await go(k);
      const second = await go(k);
      assert.deepEqual([first.status, first.body], [201, { ok: true }]);
      assert.deepEqual([second.status, second.body, second.replay], [201, { ok: true }, true]);
      assert.equal(runs, 1);
    });

    test('aynı anahtarla eşzamanlı iki istek: biri işler, diğeri 409 idempotency_running', async () => {
      const k = key();
      handler = async (req, res) => { await tx((c) => spend(c)); await new Promise((r) => { setTimeout(r, 150); }); res.json({ ok: true }); };
      const both = await Promise.all([go(k), go(k)]);
      const codes = both.map((x) => x.body.code ?? 'ok').sort();
      assert.deepEqual(codes, ['idempotency_running', 'ok']);
      assert.equal((await wallet()).coins, '999900');
    });
  });

  test('kod alanı uygulama dilinden bağımsızdır, mesaj çevrilir', async () => {
    const k = key();
    await q(`INSERT INTO idempotency_keys(user_id, key, endpoint) VALUES($1,$2,'usd_exchange')`, [U.user, k]); // süren ilk istek
    const r = await post('/api/usd/coin-exchanges', { amountCents: 1000 }, k, 'en');
    assert.deepEqual([r.status, r.body.code], [409, 'idempotency_running']);
    assert.doesNotMatch(r.body.message, /sürüyor/);
  });
});
