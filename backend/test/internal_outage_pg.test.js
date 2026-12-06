// İki sunucu: karşı sunucu KESİLİRSE finans çağrısı ne olur? Gerçek PostgreSQL + gerçek mTLS/HMAC, yalnız izole test
// veritabanında (DATABASE_URL). Coin yazan uç burada TEST İÇİN kurulur (gerçek `credit` ucu henüz yazılmadı; finans
// taşıması onay bekliyor), ama gerçek `users.coins` ve `wallet_transactions` tablolarına yazar.
//
// Kanıtlanan:
//   1. Karşı sunucu kapalıyken çağrı kuyrukta BEKLER (pending), kaybolmaz; Coin yazılmaz; her denemede bekleme uzar.
//   2. Sunucu açılınca çağrı bir kez teslim edilir, Coin bir kez yazılır, defterde tek satır olur.
//   3. Aynı çağrı aynı anahtarla 5 kez (eşzamanlı) tekrar gelirse Coin yine bir kez yazılır; tekrarlar ilk yanıtı alır.
//   4. Coin yazımı veritabanı hatasıyla yarıda kalırsa anahtar da kaydedilmez: yeniden deneme işi bir kez yapar.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { hasOpenssl, makeCerts } from './helpers/internal_certs.js';

const skip = (!process.env.DATABASE_URL && 'DATABASE_URL yok') || (!hasOpenssl() && 'openssl yok');
const K = 'o'.repeat(40);
const uid = (p = 'out') => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });

describe('karşı sunucu kesintisi: bekleme, tek Coin, idempotency', { skip, timeout: 60000 }, () => {
  let db; let ob; let srv; let client; let nonce; let certs; let userId; let failNext = false;
  const target = `o${Math.random().toString(36).slice(2, 8)}`;
  const coins = async () => Number((await db.query('SELECT coins FROM users WHERE id = $1', [userId])).rows[0].coins);
  const ledger = async (ref) => (await db.query(
    `SELECT coin_amount FROM wallet_transactions WHERE user_id = $1 AND reference_id = $2`, [userId, ref])).rows;

  before(async () => {
    db = await import('../src/infrastructure/database/database.js');
    ob = await import('../src/infrastructure/internal_auth/outbox.js');
    srv = await import('../src/infrastructure/internal_auth/internal_app.js');
    ({ internalRequest: client } = await import('../src/infrastructure/internal_auth/client.js'));
    ({ pgNonceStore: nonce } = await import('../src/infrastructure/internal_auth/pg_nonce_store.js'));
    certs = makeCerts();
    userId = (await db.query(`INSERT INTO users(username, display_name) VALUES($1,$1) RETURNING id`, [uid('ou').slice(0, 24)])).rows[0].id;
  });
  after(async () => {
    certs?.cleanup();
    await db.query(`DELETE FROM internal_outbox WHERE target = $1`, [target]);
    await db.query(`DELETE FROM internal_idempotency WHERE idem_key LIKE 'sale:out-%'`);
  });

  // A'nın Coin yazan ucu (test sürümü): bakiye ve defter aynı işlemde.
  const creditRoute = () => srv.idempotentRoute({
    path: '/internal/test/credit', tx: db.tx,
    run: async (c, req) => {
      const { userId: u, amount, saleId } = req.body;
      await c.query('UPDATE users SET coins = coins + $2 WHERE id = $1', [u, amount]);
      if (failNext) { failNext = false; throw new Error('veritabanı hatası (deneme)'); }
      await c.query(
        `INSERT INTO wallet_transactions(user_id, transaction_type, coin_amount, reference_id, description) VALUES($1,'dealer_credit',$2,$3,'test')`,
        [u, amount, saleId],
      );
      return { status: 200, body: { credited: amount } };
    },
  });
  const startA = async (port) => {
    const app = srv.createInternalApp({ inKeys: [K], store: nonce(db.query), peerCn: 'trlive-b', routes: [creditRoute()], log: { error() {}, warn() {} } });
    const s = srv.createInternalServer(app, certs.a);
    await new Promise((r) => s.listen(port, '127.0.0.1', r));
    return s;
  };
  const sendTo = (port) => (row) => client({
    baseUrl: `https://127.0.0.1:${port}`, path: row.path, body: row.body, idemKey: row.idem_key,
    outKey: K, tls: certs.b, peerCn: 'trlive-a', timeoutMs: 3000,
  });
  const due = (key) => db.query(`UPDATE internal_outbox SET next_attempt_at = NOW() WHERE idem_key = $1`, [key]);
  const row = async (key) => (await db.query(`SELECT status, attempts, EXTRACT(EPOCH FROM next_attempt_at - NOW()) AS wait FROM internal_outbox WHERE idem_key = $1`, [key])).rows[0];

  test('kapalı sunucu: çağrı bekler, Coin yazılmaz; açılınca bir kez yazılır; 5 eşzamanlı tekrar etkisiz', async () => {
    const port = await freePort();
    const saleId = uid('sale');
    const key = `sale:${saleId}`; // anahtar satış kimliğinden türetilir: aynı satış asla iki anahtar almaz
    const before0 = await coins();
    await db.tx((c) => ob.enqueue(c, { target, path: '/internal/test/credit', idemKey: key, body: { userId, amount: 100, saleId } }));

    // 1) Karşı sunucu KAPALI: üç deneme, hepsi yeniden denenecek; bekleme her seferinde uzar.
    const waits = [];
    for (let i = 0; i < 3; i += 1) {
      await due(key);
      assert.deepEqual(await ob.drainOnce({ query: db.query, send: sendTo(port), target, rand: () => 0.5, log: { error() {} } }), { sent: 0, retry: 1, dead: 0 });
      const r = await row(key);
      assert.equal(r.status, 'pending');
      assert.equal(r.attempts, i + 1);
      waits.push(Number(r.wait));
    }
    assert.ok(waits[0] < waits[1] && waits[1] < waits[2], `bekleme uzamalı: ${waits.map((w) => w.toFixed(1)).join(' < ')}`);
    assert.equal(await coins(), before0, 'sunucu kapalıyken Coin yazılmamalı');
    assert.equal((await ledger(saleId)).length, 0);

    // 2) Sunucu AÇILDI: kuyruk teslim eder, Coin bir kez yazılır.
    const a = await startA(port);
    try {
      await due(key);
      assert.deepEqual(await ob.drainOnce({ query: db.query, send: sendTo(port), target }), { sent: 1, retry: 0, dead: 0 });
      assert.equal((await row(key)).status, 'sent');
      assert.equal(await coins(), before0 + 100);
      assert.equal((await ledger(saleId)).length, 1);

      // 3) Aynı çağrı aynı anahtarla 5 kez, eşzamanlı (ör. gönderen yanıtı alamadığını sanıp tekrar etti).
      const again = await Promise.all(Array.from({ length: 5 }, () => sendTo(port)({ path: '/internal/test/credit', body: { userId, amount: 100, saleId }, idem_key: key })));
      assert.ok(again.every((r) => r.status === 200 && r.replay === true && r.body?.credited === 100), JSON.stringify(again.map((r) => [r.status, r.replay])));
      assert.equal(await coins(), before0 + 100, 'tekrarlar Coin yazmamalı');
      assert.equal((await ledger(saleId)).length, 1, 'defterde tek satır');
    } finally { await new Promise((r) => a.close(r)); }
  });

  test('Coin yazımı yarıda kalırsa: bakiye de anahtar da geri alınır; yeniden deneme bir kez yazar', async () => {
    const port = await freePort();
    const a = await startA(port);
    try {
      const saleId = uid('sale');
      const key = `sale:${saleId}`;
      const before0 = await coins();
      await db.tx((c) => ob.enqueue(c, { target, path: '/internal/test/credit', idemKey: key, body: { userId, amount: 40, saleId } }));
      failNext = true;
      assert.deepEqual(await ob.drainOnce({ query: db.query, send: sendTo(port), target, log: { error() {} } }), { sent: 0, retry: 1, dead: 0 });
      assert.equal(await coins(), before0, 'yarım kalan işlemde bakiye değişmemeli');
      assert.equal((await db.query(`SELECT 1 FROM internal_idempotency WHERE idem_key = $1`, [key])).rowCount, 0, 'anahtar kaydedilmemeli');
      await due(key);
      assert.deepEqual(await ob.drainOnce({ query: db.query, send: sendTo(port), target }), { sent: 1, retry: 0, dead: 0 });
      assert.equal(await coins(), before0 + 40);
      assert.equal((await ledger(saleId)).length, 1);
    } finally { await new Promise((r) => a.close(r)); }
  });
});
