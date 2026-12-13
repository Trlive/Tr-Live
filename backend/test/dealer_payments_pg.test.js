// Bayi / web yükleme ödeme doğrulaması — gerçek PostgreSQL + gerçek PayTR bildirim ucu (uygulamanın express örneği).
// Gerçek ödeme YOK: PayTR bildirimi test anahtarlarıyla imzalanır, USDT zinciri sahte fetch ile verilir (sandbox yerine).
// Yalnız izole test veritabanında çalışır (DATABASE_URL).
//
// Kanıtlanan:
//  P1  aynı geçerli PayTR bildirimi eşzamanlı 6 kez gelir: Coin bir kez, tek cüzdan hareketi, tek "credited" olayı
//  P2  imzanın kapsamadığı payment_amount büyütülüp imzalı total_amount küçük bırakılırsa Coin yazılmaz (amount_mismatch)
//  P3  imzasız / yanlış imzalı bildirim 400; başarısız (failed) bildirim siparişi kapatır, Coin yok
//  P4  iptal edilmiş siparişe gelen başarılı bildirim Coin yazmaz ("OK" döner ki PayTR boşuna tekrar etmesin)
//  P5  bayi stok siparişi: stok + bonus + maliyet bir kez; eşzamanlı iki teyitte ikincisi "already"; denetim kaydı
//  P6  USDT izleyici (sahte zincir): tutarı tutan işlem bir kez yazılır; aynı işlem tekrar gelince sayılmaz;
//      tutarı tutmayan işlem Coin yazmaz ve yönetime "unmatched" olarak düşer; başka adrese / başka tokene giden yok sayılır
//  P7  para birimi uyuşmazlığı (USDT siparişine TRY bildirimi) reddedilir
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const skip = !process.env.DATABASE_URL && 'DATABASE_URL yok';
process.env.JWT_SECRET ||= 'dealer-payments-pg-test-secret-0123456789';
process.env.FIREWALL_ENABLED = 'false';
process.env.NODE_ENV ||= 'test';
process.env.PAYTR_MERCHANT_ID = '100';
process.env.PAYTR_MERCHANT_KEY = 'pg-test-paytr-key';
process.env.PAYTR_MERCHANT_SALT = 'pg-test-paytr-salt';
process.env.PAYTR_TEST_MODE = '1';
const ADDR = 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE';
process.env.USDT_TRC20_ADDRESS = ADDR;
const USDT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
const rnd = () => Math.random().toString(36).slice(2, 10);

describe('Bayi ve web yükleme ödemeleri (PostgreSQL + HTTP)', { skip, timeout: 120000 }, () => {
  let db; let pay; let server; let base;
  const users = []; const orders = []; const dealers = [];

  const mkUser = async () => {
    const n = 'dp_' + rnd();
    const id = (await db.query(`INSERT INTO users(username, display_name) VALUES($1,$1) RETURNING id`, [n])).rows[0].id;
    users.push(id);
    return id;
  };
  const coins = async (id) => BigInt((await db.query(`SELECT coins FROM users WHERE id = $1`, [id])).rows[0].coins);
  const orderNo = () => `TR${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
  const mkOrder = async ({ kind = 'user', userId = null, dealerId = null, provider = 'paytr', amount = 4299n, currency = 'TRY', coins: c = 7000n, bonus = 0n, status = 'created' }) => {
    const no = orderNo();
    await db.query(
      `INSERT INTO payment_orders(order_no, kind, user_id, dealer_id, package_code, coins, bonus_coins, price_try, amount_minor, currency, provider, status, expires_at)
       VALUES($1,$2,$3,$4,'x',$5,$6,42.99,$7,$8,$9,$10,NOW() + INTERVAL '30 minutes')`,
      [no, kind, userId, dealerId, String(c), String(bonus), String(amount), currency, provider, status],
    );
    orders.push(no);
    return no;
  };
  const sign = (oid, st, total) => crypto.createHmac('sha256', process.env.PAYTR_MERCHANT_KEY)
    .update(`${oid}${process.env.PAYTR_MERCHANT_SALT}${st}${total}`).digest('base64');
  const callback = (body) => fetch(`${base}/pay/callback/paytr`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body),
  });
  const events = async (no, kind) => (await db.query(
    `SELECT COUNT(*)::int AS n FROM payment_events e JOIN payment_orders o ON o.id = e.order_id WHERE o.order_no = $1 AND e.kind = $2`, [no, kind],
  )).rows[0].n;
  const status = async (no) => (await db.query(`SELECT status FROM payment_orders WHERE order_no = $1`, [no])).rows[0].status;

  before(async () => {
    db = await import('../src/infrastructure/database/database.js');
    pay = await import('../src/modules/payments/payments.service.js');
    const { app } = await import('../src/app.js');
    await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    if (!db) return;
    await db.query(`DELETE FROM payment_events WHERE order_id IN (SELECT id FROM payment_orders WHERE order_no = ANY($1::text[]))`, [orders]);
    await db.query(`DELETE FROM payment_events WHERE order_id IS NULL AND provider = 'usdt_trc20' AND data->>'txid' LIKE 'e%'`).catch(() => {});
    await db.query(`DELETE FROM dealer_transactions WHERE dealer_id = ANY($1::uuid[])`, [dealers]).catch(() => {});
    await db.query(`DELETE FROM financial_audit_logs WHERE user_id = ANY($1::uuid[])`, [users]).catch(() => {});
    await db.query(`DELETE FROM wallet_transactions WHERE user_id = ANY($1::uuid[])`, [users]).catch(() => {});
    await db.query(`DELETE FROM payment_orders WHERE order_no = ANY($1::text[])`, [orders]);
    await db.query(`DELETE FROM dealer_accounts WHERE id = ANY($1::uuid[])`, [dealers]);
    await db.query(`DELETE FROM notifications WHERE user_id = ANY($1::uuid[])`, [users]).catch(() => {});
    await db.query(`DELETE FROM family_contributions WHERE user_id = ANY($1::uuid[])`, [users]).catch(() => {});
    await db.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [users]).catch(() => {});
    await db.closeDb();
  });

  test('P1: aynı geçerli PayTR bildirimi eşzamanlı 6 kez → Coin bir kez', async () => {
    const u = await mkUser();
    const no = await mkOrder({ userId: u });
    const body = { merchant_oid: no, status: 'success', total_amount: '4299', payment_amount: '4299', hash: sign(no, 'success', '4299') };
    const c0 = await coins(u);
    const rs = await Promise.all(Array.from({ length: 6 }, () => callback(body)));
    for (const r of rs) assert.equal(await r.text(), 'OK');
    assert.equal(await coins(u), c0 + 7000n, 'tek yazım');
    const wt = (await db.query(`SELECT COUNT(*)::int AS n FROM wallet_transactions WHERE user_id = $1 AND reference_id = $2`, [u, no])).rows[0].n;
    assert.equal(wt, 1);
    assert.equal(await events(no, 'credited'), 1);
    assert.equal(await status(no), 'paid');
  });

  test('P2: imzasız payment_amount ile tutar şişirme → Coin yok', async () => {
    const u = await mkUser();
    const no = await mkOrder({ userId: u, amount: 4299n });
    // Gerçekte 1,00 TL ödenmiş (imzalı toplam 100); saldırgan imzasız payment_amount'u sipariş tutarına çekiyor.
    const r = await callback({ merchant_oid: no, status: 'success', total_amount: '100', payment_amount: '4299', hash: sign(no, 'success', '100') });
    assert.equal(await r.text(), 'OK', 'yeniden denemenin faydası yok');
    assert.equal(await coins(u), 0n);
    assert.equal(await status(no), 'created');
    assert.equal(await events(no, 'amount_mismatch'), 1);
    // payment_amount hiç gelmezse imzalı toplam esas alınır; sipariş tutarıyla tutarsa yazılır (taksitsiz kart).
    const no2 = await mkOrder({ userId: u, amount: 4299n });
    await callback({ merchant_oid: no2, status: 'success', total_amount: '4299', hash: sign(no2, 'success', '4299') });
    assert.equal(await coins(u), 7000n);
  });

  test('P3: yanlış imza 400; başarısız bildirim siparişi kapatır', async () => {
    const u = await mkUser();
    const no = await mkOrder({ userId: u });
    const bad = await callback({ merchant_oid: no, status: 'success', total_amount: '4299', payment_amount: '4299', hash: sign(no, 'success', '9999') });
    assert.equal(bad.status, 400);
    const nohash = await callback({ merchant_oid: no, status: 'success', total_amount: '4299', payment_amount: '4299' });
    assert.equal(nohash.status, 400);
    assert.equal(await coins(u), 0n);
    const f = await callback({ merchant_oid: no, status: 'failed', total_amount: '4299', failed_reason_msg: 'Yetersiz bakiye', hash: sign(no, 'failed', '4299') });
    assert.equal(await f.text(), 'OK');
    assert.equal(await status(no), 'failed');
    assert.equal(await coins(u), 0n);
  });

  test('P4: iptal edilmiş siparişe başarılı bildirim Coin yazmaz', async () => {
    const u = await mkUser();
    const no = await mkOrder({ userId: u, status: 'cancelled' });
    const r = await callback({ merchant_oid: no, status: 'success', total_amount: '4299', payment_amount: '4299', hash: sign(no, 'success', '4299') });
    assert.equal(await r.text(), 'OK');
    assert.equal(await coins(u), 0n);
    assert.equal(await status(no), 'cancelled');
  });

  test('P5: bayi stok siparişi eşzamanlı iki teyitte bir kez yüklenir', async () => {
    const owner = await mkUser();
    const d = (await db.query(`INSERT INTO dealer_accounts(name, owner_user_id) VALUES($1,$2) RETURNING id`, ['Bayi ' + rnd(), owner])).rows[0].id;
    dealers.push(d);
    const no = await mkOrder({ kind: 'dealer', userId: owner, dealerId: d, provider: 'bank', amount: 250000n, coins: 480000n, bonus: 48400n });
    const out = await Promise.allSettled([
      pay.settle({ orderNo: no, provider: 'bank', providerRef: `DEKONT-${rnd()}`, source: 'admin' }),
      pay.settle({ orderNo: no, provider: 'bank', providerRef: `DEKONT-${rnd()}`, source: 'admin' }),
    ]);
    assert.ok(out.every((x) => x.status === 'fulfilled'), JSON.stringify(out.map((x) => x.reason?.message)));
    assert.deepEqual(out.map((x) => x.value.already).sort(), [false, true]);
    const acc = (await db.query(`SELECT coin_balance::text AS b, stock_cost_try::text AS c FROM dealer_accounts WHERE id = $1`, [d])).rows[0];
    assert.equal(acc.b, '528400');
    assert.equal(Number(acc.c), 42.99);
    const tx = (await db.query(`SELECT type, coin_amount::text AS c FROM dealer_transactions WHERE dealer_id = $1 ORDER BY type`, [d])).rows;
    assert.deepEqual(tx.map((x) => `${x.type}:${x.c}`), ['bonus:48400', 'stock_purchase:480000']);
    const audit = (await db.query(`SELECT COUNT(*)::int AS n FROM financial_audit_logs WHERE action = 'dealer_order_paid' AND user_id = $1`, [owner])).rows[0].n;
    assert.equal(audit, 1);
    // Yanlış sağlayıcıyla teyit reddedilir.
    const no2 = await mkOrder({ kind: 'dealer', userId: owner, dealerId: d, provider: 'bank', amount: 100n, coins: 10n });
    await assert.rejects(pay.settle({ orderNo: no2, provider: 'paytr', providerRef: no2 }), /başka bir ödeme yöntemine/);
  });

  test('P6–P7: USDT izleyici (sahte zincir) ve para birimi uyuşmazlığı', async () => {
    const u = await mkUser();
    const no = await mkOrder({ userId: u, provider: 'usdt_trc20', currency: 'USDT', amount: 1234567n, coins: 5000n });
    const now = Date.now();
    const tx = (id, value, over = {}) => ({
      transaction_id: id, to: ADDR, from: 'TFrom1111111111111111111111111111', value: String(value), block_timestamp: now,
      token_info: { address: USDT, decimals: 6 }, ...over,
    });
    const good = 'e' + 'a'.repeat(63);
    const wrongAmt = 'e' + 'b'.repeat(63);
    const otherAddr = 'e' + 'c'.repeat(63);
    const otherToken = 'e' + 'd'.repeat(63);
    const feed = {
      data: [
        tx(good, 1234567),
        tx(wrongAmt, 1234000),
        tx(otherAddr, 1234567, { to: 'TOther111111111111111111111111111' }),
        tx(otherToken, 1234567, { token_info: { address: 'TFakeToken11111111111111111111111', decimals: 6 } }),
      ],
    };
    const fetchImpl = async () => ({ ok: true, json: async () => feed });
    const w1 = await pay.runUsdtWatcher({ fetchImpl });
    assert.equal(w1.credited, 1, JSON.stringify(w1));
    assert.equal(await coins(u), 5000n);
    const w2 = await pay.runUsdtWatcher({ fetchImpl });
    assert.equal(w2.credited, 0, 'aynı işlem iki kez sayılmaz');
    assert.equal(await coins(u), 5000n);
    const um = (await db.query(`SELECT COUNT(*)::int AS n FROM payment_events WHERE kind = 'unmatched' AND data->>'txid' = $1`, [wrongAmt])).rows[0].n;
    assert.ok(um >= 1, 'tutarı tutmayan işlem yönetime düşer');
    const stray = (await db.query(`SELECT COUNT(*)::int AS n FROM payment_events WHERE data->>'txid' = ANY($1::text[])`, [[otherAddr, otherToken]])).rows[0].n;
    assert.equal(stray, 0, 'başka adres / token hiç işlenmez');
    // P7: USDT siparişine TRY bildirimi.
    const no2 = await mkOrder({ userId: u, provider: 'usdt_trc20', currency: 'USDT', amount: 7654321n, coins: 100n });
    await assert.rejects(pay.settle({ orderNo: no2, provider: 'usdt_trc20', providerRef: 'x', amountMinor: 7654321n, currency: 'TRY' }), /para birimi/);
    assert.equal(await coins(u), 5000n);
    assert.equal(await events(no2, 'currency_mismatch'), 1);
    assert.equal(await status(no), 'paid');
  });
});
