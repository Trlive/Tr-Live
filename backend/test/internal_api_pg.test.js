// İç API (iki sunucu) — gerçek PostgreSQL testleri (migration 136). Yalnız izole test veritabanında (DATABASE_URL) koşar.
// Kanıtlanan: nonce bir kez tüketilir; aynı Idempotency-Key ile iş BİR KEZ yapılır (sıralı ve eşzamanlı); outbox
// işle aynı işlemde yazılır, kopmada yeniden dener, kalıcı hatada ve 7 gün sonra dead olur; uçtan uca (outbox → mTLS →
// idempotent uç) yanıtı kaybolan çağrı yeniden gönderilince karşı tarafta etki tek kalır (P12).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { hasOpenssl, makeCerts } from './helpers/internal_certs.js';

const skip = !process.env.DATABASE_URL && 'DATABASE_URL yok';
const K = 'k'.repeat(40);
const uid = () => `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

describe('iç API PostgreSQL', { skip, timeout: 60000 }, () => {
  let db; let ia; let ob; let srv;
  before(async () => {
    db = await import('../src/infrastructure/database/database.js');
    ia = await import('../src/infrastructure/internal_auth/idempotency.js');
    ob = await import('../src/infrastructure/internal_auth/outbox.js');
    srv = await import('../src/infrastructure/internal_auth/internal_app.js');
    await db.query(`CREATE TABLE IF NOT EXISTS zz_internal_test_effects (k text PRIMARY KEY, n integer NOT NULL DEFAULT 0)`);
  });
  after(async () => {
    await db.query(`DROP TABLE IF EXISTS zz_internal_test_effects`);
    await db.query(`DELETE FROM internal_outbox WHERE idem_key LIKE 't-%'`);
    await db.query(`DELETE FROM internal_idempotency WHERE idem_key LIKE 't-%'`);
  });

  test('nonce deposu: ilk kez true, tekrar false; eşzamanlı iki kopyadan yalnız biri kazanır', async () => {
    const { pgNonceStore } = await import('../src/infrastructure/internal_auth/pg_nonce_store.js');
    const s = pgNonceStore(db.query);
    const n = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    const r = await Promise.all([s.claim(n), s.claim(n), s.claim(n)]);
    assert.deepEqual(r.filter(Boolean).length, 1);
    assert.equal(await s.claim(n), false);
  });

  test('idempotency: aynı anahtar ikinci kez işi yapmaz, ilk yanıtı döner; başka uçta kullanılan anahtar 409', async () => {
    const key = uid();
    let runs = 0;
    const work = (c) => ia.withIdempotency(c, { key, route: 'POST /internal/x' }, async (cc) => {
      runs += 1;
      await cc.query(`INSERT INTO zz_internal_test_effects(k, n) VALUES ($1, 1) ON CONFLICT (k) DO UPDATE SET n = zz_internal_test_effects.n + 1`, [key]);
      return { status: 201, body: { ok: true, runs } };
    });
    const a = await db.tx(work);
    const b = await db.tx(work);
    assert.deepEqual([a.status, a.replay, b.status, b.replay], [201, false, 201, true]);
    assert.deepEqual(b.body, { ok: true, runs: 1 });
    assert.equal(runs, 1);
    const other = await db.tx((c) => ia.withIdempotency(c, { key, route: 'POST /internal/y' }, async () => ({ status: 200 })));
    assert.equal(other.status, 409);
    assert.equal((await db.query(`SELECT n FROM zz_internal_test_effects WHERE k = $1`, [key])).rows[0].n, 1);
  });

  test('idempotency: aynı anda 5 kopya → iş bir kez; iş hata verirse kayıt da geri alınır (yeniden denenebilir)', async () => {
    const key = uid();
    const work = (c) => ia.withIdempotency(c, { key, route: 'POST /internal/x' }, async (cc) => {
      await cc.query(`SELECT pg_sleep(0.2)`);
      await cc.query(`INSERT INTO zz_internal_test_effects(k, n) VALUES ($1, 1) ON CONFLICT (k) DO UPDATE SET n = zz_internal_test_effects.n + 1`, [key]);
      return { status: 200, body: { ok: 1 } };
    });
    const res = await Promise.all(Array.from({ length: 5 }, () => db.tx(work)));
    assert.equal(res.filter((r) => !r.replay).length, 1);
    assert.equal((await db.query(`SELECT n FROM zz_internal_test_effects WHERE k = $1`, [key])).rows[0].n, 1);

    const k2 = uid();
    await assert.rejects(db.tx((c) => ia.withIdempotency(c, { key: k2, route: 'r' }, async () => { throw new Error('geçici'); })), /geçici/);
    assert.equal((await db.query(`SELECT count(*)::int c FROM internal_idempotency WHERE idem_key = $1`, [k2])).rows[0].c, 0);
    const again = await db.tx((c) => ia.withIdempotency(c, { key: k2, route: 'r' }, async () => ({ status: 200, body: 'tamam' })));
    assert.equal(again.replay, false);
  });

  test('outbox: işle aynı işlemde yazılır (iş geri alınırsa çağrı da yok); aynı anahtar ikinci kez eklenmez', async () => {
    const key = uid();
    await assert.rejects(db.tx(async (c) => { await ob.enqueue(c, { target: 'finance', path: '/internal/x', idemKey: key }); throw new Error('iş başarısız'); }));
    assert.equal((await db.query(`SELECT count(*)::int c FROM internal_outbox WHERE idem_key = $1`, [key])).rows[0].c, 0);
    const a = await db.tx((c) => ob.enqueue(c, { target: 'finance', path: '/internal/x', idemKey: key, body: { v: 1 } }));
    const b = await db.tx((c) => ob.enqueue(c, { target: 'finance', path: '/internal/x', idemKey: key, body: { v: 2 } }));
    assert.equal(a.duplicate, false);
    assert.equal(b.duplicate, true);
    await db.query(`DELETE FROM internal_outbox WHERE idem_key = $1`, [key]);
  });

  test('outbox: kopma → yeniden dene (gecikmeli), kalıcı hata → dead, 7 günü aşan → dead', async () => {
    const target = `t${Math.random().toString(36).slice(2, 8)}`;
    const [k1, k2, k3] = [uid(), uid(), uid()];
    await db.tx(async (c) => {
      for (const k of [k1, k2, k3]) await ob.enqueue(c, { target, path: '/internal/x', idemKey: k });
    });
    await db.query(`UPDATE internal_outbox SET created_at = NOW() - INTERVAL '8 days' WHERE idem_key = $1`, [k3]);
    const log = { errors: [], error: (m) => log.errors.push(m) };
    const send = async (row) => {
      if (row.idem_key === k1) throw new Error('ECONNRESET');
      if (row.idem_key === k2) return { status: 422, body: {} };
      throw new Error('ETIMEDOUT');
    };
    const r = await ob.drainOnce({ query: db.query, send, target, rand: () => 0.5, log });
    assert.deepEqual(r, { sent: 0, retry: 1, dead: 2 });
    const rows = Object.fromEntries((await db.query(
      `SELECT idem_key, status, attempts, last_error, EXTRACT(EPOCH FROM next_attempt_at - NOW()) AS wait FROM internal_outbox WHERE target = $1`, [target],
    )).rows.map((x) => [x.idem_key, x]));
    assert.equal(rows[k1].status, 'pending');
    assert.equal(rows[k1].attempts, 1);
    assert.match(rows[k1].last_error, /ECONNRESET/);
    assert.ok(Number(rows[k1].wait) > 3 && Number(rows[k1].wait) <= 6, `ilk gecikme ~5 sn olmalı: ${rows[k1].wait}`);
    assert.equal(rows[k2].status, 'dead');
    assert.equal(rows[k3].status, 'dead');
    assert.equal(log.errors.length, 2);
    // Vadesi gelmeyen satır yeniden alınmaz; vadesi gelince başarılı gönderim → sent.
    assert.deepEqual(await ob.drainOnce({ query: db.query, send: async () => ({ status: 200 }), target }), { sent: 0, retry: 0, dead: 0 });
    await db.query(`UPDATE internal_outbox SET next_attempt_at = NOW() WHERE idem_key = $1`, [k1]);
    assert.deepEqual(await ob.drainOnce({ query: db.query, send: async () => ({ status: 200 }), target }), { sent: 1, retry: 0, dead: 0 });
    await db.query(`DELETE FROM internal_outbox WHERE target = $1`, [target]);
  });

  test('outbox: iki işçi aynı anda → her satır yalnız bir kez gönderilir (SKIP LOCKED)', async () => {
    const target = `t${Math.random().toString(36).slice(2, 8)}`;
    await db.tx(async (c) => { for (let i = 0; i < 10; i += 1) await ob.enqueue(c, { target, path: '/internal/x', idemKey: uid() }); });
    const seen = [];
    const send = async (row) => { seen.push(row.idem_key); await new Promise((r) => setTimeout(r, 20)); return { status: 200 }; };
    await Promise.all([ob.drainOnce({ query: db.query, send, target, limit: 10 }), ob.drainOnce({ query: db.query, send, target, limit: 10 })]);
    assert.equal(seen.length, 10);
    assert.equal(new Set(seen).size, 10);
    await db.query(`DELETE FROM internal_outbox WHERE target = $1`, [target]);
  });

  test('uçtan uca P12: outbox → mTLS + HMAC → idempotent uç; yanıt kaybolup yeniden gönderilince etki tek', { skip: !hasOpenssl() && 'openssl yok' }, async () => {
    const { pgNonceStore } = await import('../src/infrastructure/internal_auth/pg_nonce_store.js');
    const { internalRequest } = await import('../src/infrastructure/internal_auth/client.js');
    const certs = makeCerts();
    let runs = 0;
    const route = srv.idempotentRoute({
      path: '/internal/test/credit', tx: db.tx,
      run: async (c, req) => {
        runs += 1;
        await c.query(`INSERT INTO zz_internal_test_effects(k, n) VALUES ($1, $2) ON CONFLICT (k) DO UPDATE SET n = zz_internal_test_effects.n + $2`, [req.body.k, req.body.amount]);
        return { status: 200, body: { credited: req.body.amount } };
      },
    });
    const app = srv.createInternalApp({ inKeys: [K], store: pgNonceStore(db.query), peerCn: 'trlive-b', routes: [route], log: {} });
    const server = srv.createInternalServer(app, certs.a); // A: Coin yazan taraf; B gönderir
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const target = `t${Math.random().toString(36).slice(2, 8)}`;
    const effect = uid();
    try {
      const key = uid();
      await db.tx((c) => ob.enqueue(c, { target, path: '/internal/test/credit', idemKey: key, body: { k: effect, amount: 50 } }));
      const real = (row) => internalRequest({
        baseUrl: `https://127.0.0.1:${server.address().port}`, path: row.path, body: row.body, idemKey: row.idem_key,
        outKey: K, tls: certs.b, peerCn: 'trlive-a', timeoutMs: 5000,
      });
      // 1. tur: istek KARŞIYA ULAŞIR ve işlenir ama yanıt kaybolur (gönderen için ağ hatası).
      const lost = async (row) => { await real(row); throw new Error('yanıt alınamadı (bağlantı koptu)'); };
      assert.deepEqual(await ob.drainOnce({ query: db.query, send: lost, target }), { sent: 0, retry: 1, dead: 0 });
      // 2. tur: outbox aynı anahtarla yeniden gönderir → karşı taraf işi tekrar yapmaz, ilk yanıtı döner.
      await db.query(`UPDATE internal_outbox SET next_attempt_at = NOW() WHERE idem_key = $1`, [key]);
      let replay;
      const send = async (row) => { const r = await real(row); replay = r.replay; return r; };
      assert.deepEqual(await ob.drainOnce({ query: db.query, send, target }), { sent: 1, retry: 0, dead: 0 });
      assert.equal(replay, true);
      assert.equal(runs, 1);
      assert.equal((await db.query(`SELECT n FROM zz_internal_test_effects WHERE k = $1`, [effect])).rows[0].n, 50);
      // Idempotency-Key'siz para çağrısı reddedilir.
      const noKey = await internalRequest({
        baseUrl: `https://127.0.0.1:${server.address().port}`, path: '/internal/test/credit', body: { k: effect, amount: 1 },
        outKey: K, tls: certs.b, peerCn: 'trlive-a',
      });
      assert.equal(noKey.status, 400);
      assert.equal(runs, 1);
    } finally {
      await new Promise((r) => server.close(r));
      certs.cleanup();
      await db.query(`DELETE FROM internal_outbox WHERE target = $1`, [target]);
    }
  });

  test('bakım: eski nonce / idempotency / gönderilmiş outbox silinir, bekleyen satır silinmez', async () => {
    const key = uid();
    await db.tx((c) => ob.enqueue(c, { target: 'finance', path: '/internal/x', idemKey: key }));
    await db.query(`UPDATE internal_outbox SET created_at = NOW() - INTERVAL '30 days' WHERE idem_key = $1`, [key]);
    await db.query(`INSERT INTO internal_nonces(nonce, seen_at) VALUES ($1, NOW() - INTERVAL '11 minutes')`, ['f'.repeat(32)]);
    const r = await ob.cleanupInternal(db.query);
    assert.ok(r.nonces >= 1);
    assert.equal((await db.query(`SELECT status FROM internal_outbox WHERE idem_key = $1`, [key])).rows[0].status, 'pending');
    await db.query(`DELETE FROM internal_outbox WHERE idem_key = $1`, [key]);
  });
});
