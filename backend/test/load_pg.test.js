// Yoğunlukta sunucu — gerçek PostgreSQL + gerçek HTTP uçları, kendi geçici veritabanında (havuz: 5 bağlantı).
//  Y1 bir istekte oturum denetimi en çok bir kez sorgulanır (yetki denetimi sürer)
//  Y2 oda listesi: aynı anda isteyenler tek sorguyu paylaşır; gizli oda yalnız sahibine ve içindekilere görünür
//  Y3 yeni açılan oda hemen listede, kapanan ve gizlenen oda hemen listeden çıkar
//  Y4 aynı yayıncıya hediye yağmurunda sırasını bekleyen hediye bağlantı tutmaz; Coin ve Elmas toplamı kuruşu kuruşuna tutar
//  Y5 uzun kesintiden sonra açılan sunucu kimseyi odadan atmaz; bekleme süresi dolunca sinyali kesilen yine çıkarılır
//  Y6 finans denetimi sunucu her açıldığında çalışır, aynı uyarıyı gün içinde tekrar yazmaz
//  Y7 günlük görevi biten kişinin mesajları işlem açmaz, kullanıcı satırını beklemez; puanlar bir kez ve tam verilir
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import { skipPg, startPgApp, rnd } from './pg_app.js';

describe('Yoğunluk (PostgreSQL + HTTP)', { skip: skipPg, timeout: 120000 }, () => {
  let app; let dbm;
  const seen = [];
  before(async () => {
    app = await startPgApp('yogunluk');
    dbm = await import('../src/infrastructure/database/database.js');
    const pool = dbm.db(); const raw = pool.query.bind(pool);
    pool.query = (...a) => { seen.push(String(a[0]?.text ?? a[0])); return raw(...a); };
  });
  after(async () => { await app?.stop(); });
  const count = (re) => seen.filter((s) => re.test(s)).length;
  const mkRoom = async (owner, extra = {}) => {
    const id = (await app.one(`INSERT INTO rooms(name, owner_id, is_hidden) VALUES($1,$2,$3) RETURNING id`, [`Oda ${rnd()}`, owner, extra.hidden === true])).id;
    await app.q(`INSERT INTO room_members(room_id, user_id, role) VALUES($1,$2,'owner')`, [id, owner]);
    return id;
  };
  const AUTH = /FROM users u JOIN user_sessions s ON s\.id = \$2|SELECT \* FROM users WHERE id = \$1/;
  const LIST = /AS room_hidden/;

  test('Y1 oturum denetimi', async () => {
    const owner = await app.mkUser(); const token = await app.tokenFor(owner); const room = await mkRoom(owner);
    for (const path of [`/api/rooms/${room}/pk`, `/api/rooms/${room}/game`, `/api/rooms/${room}/rocket`, `/api/rooms/${room}/lucky-bags`]) {
      seen.length = 0;
      const r = await app.call('GET', path, { token });
      assert.ok(r.status < 500, `${path}: ${r.status}`);
      assert.equal(count(AUTH), 1, `${path}: ${count(AUTH)} kez`);
    }
    assert.equal((await app.call('GET', `/api/rooms/${room}/pk`)).status, 401);
    assert.equal((await app.call('GET', `/api/rooms/${room}/pk`, { token: `${token}x` })).status, 401);
    assert.equal((await app.call('GET', '/api/admin/users', { token })).status, 403, 'yetki denetimi aynen');
    // Başka anahtarla, başka yöntemle ya da imzasız yazılmış oturum anahtarı geçmez.
    const body = jwt.decode(token);
    for (const forged of [jwt.sign(body, 'baska-anahtar'), jwt.sign(body, process.env.JWT_SECRET, { algorithm: 'HS512' }), jwt.sign(body, null, { algorithm: 'none' })]) {
      assert.equal((await app.call('GET', `/api/rooms/${room}/pk`, { token: forged })).status, 401);
    }
    // Oturum kapatılınca bir sonraki istek reddedilir (doğrulama yalnız istek içinde hatırlanır).
    await app.q(`UPDATE users SET token_version = token_version + 1 WHERE id = $1`, [owner]);
    assert.equal((await app.call('GET', `/api/rooms/${room}/pk`, { token })).status, 401);
  });

  test('Y2 oda listesi ortak, gizli oda kişiye göre', async () => {
    const owner = await app.mkUser(); const member = await app.mkUser(); const stranger = await app.mkUser();
    const [to, tm, ts] = [await app.tokenFor(owner), await app.tokenFor(member), await app.tokenFor(stranger)];
    const open = await mkRoom(await app.mkUser()); const hidden = await mkRoom(owner, { hidden: true });
    await app.q(`INSERT INTO room_members(room_id, user_id, role) VALUES($1,$2,'user')`, [hidden, member]);
    const { roomList } = await import('../src/modules/rooms/room_list.js');
    roomList.clear(); seen.length = 0;
    const lists = await Promise.all([to, tm, ts, undefined, ts, undefined].map((token) => app.call('GET', '/api/rooms', { token })));
    assert.equal(count(LIST), 1, 'altı istek tek sorgu');
    const ids = lists.map((r) => { assert.equal(r.status, 200); return r.body.rooms.map((x) => x.id); });
    assert.ok(ids.every((x) => x.includes(open)));
    assert.deepEqual(ids.map((x) => x.includes(hidden)), [true, true, false, false, false, false]);
    assert.ok(!lists.some((r) => /room_?hidden/i.test(JSON.stringify(r.body))), 'gizlilik bilgisi yanıta sızmaz');
    // Gizli odaya giren ve çıkan için liste aynı anda değişir (önbellek dolu olsa da).
    const sees = async () => (await app.call('GET', '/api/rooms', { token: ts })).body.rooms.some((x) => x.id === hidden);
    await app.q(`INSERT INTO room_members(room_id, user_id, role) VALUES($1,$2,'user')`, [hidden, stranger]);
    assert.equal(await sees(), true);
    await app.q(`DELETE FROM room_members WHERE room_id = $1 AND user_id = $2`, [hidden, stranger]);
    assert.equal(await sees(), false);
    assert.equal(count(LIST), 1, 'liste yeniden hesaplanmadı');
    // Süzgeçler ayrı tutulur; arama kişiye özeldir ve gizli odayı yabancıya göstermez.
    assert.ok(!(await app.call('GET', '/api/rooms?type=video', { token: ts })).body.rooms.some((x) => x.id === open));
    const name = (await app.one(`SELECT name FROM rooms WHERE id = $1`, [hidden])).name;
    const find = async (token) => (await app.call('GET', `/api/rooms?q=${encodeURIComponent(name)}`, { token })).body.rooms.length;
    assert.deepEqual([await find(to), await find(tm), await find(ts)], [1, 1, 0]);
  });

  test('Y3 açılan, gizlenen ve kapanan oda; gizlenen kişi', async () => {
    const owner = await app.mkUser(); const token = await app.tokenFor(owner);
    await app.q(`INSERT INTO user_wip(user_id, level, starts_at, expires_at, is_active) VALUES($1,6,NOW(),NOW() + INTERVAL '5 days',TRUE)`, [owner]);
    const has = async (id) => (await app.call('GET', '/api/rooms')).body.rooms.some((x) => x.id === id);
    await app.call('GET', '/api/rooms');
    const made = await app.call('POST', '/api/rooms', { token, body: { roomType: 'audio', name: 'Yeni oda', setup: true } });
    const id = made.body.room.id;
    assert.equal(await has(id), true, 'açılan oda hemen listede');
    const patched = await app.call('PATCH', `/api/rooms/${id}`, { token, body: { name: 'Adı değişti' } });
    assert.equal(patched.status, 200, JSON.stringify(patched.body));
    assert.ok((await app.call('GET', '/api/rooms')).body.rooms.some((x) => x.name === 'Adı değişti'));
    // Oda gizlenince hemen çıkar, açılınca geri gelir.
    const hide = async (hidden) => assert.equal((await app.call('PATCH', `/api/rooms/${id}`, { token, body: { hidden } })).status, 200);
    await hide(true); assert.equal(await has(id), false);
    await hide(false); assert.equal(await has(id), true);
    // Kişinin görünürlüğü değişince karttaki avatar aynı anda değişir (refreshGhost her değişiklikte çağrılır).
    await app.q(`UPDATE users SET avatar_url = '/media/00000000-0000-4000-8000-00000000000a.png' WHERE id = $1`, [owner]);
    const { refreshGhost } = await import('../src/modules/rooms/ghost.service.js');
    const faces = async () => (await app.call('GET', '/api/rooms')).body.rooms.find((x) => x.id === id).avatars.length;
    await refreshGhost(owner); assert.equal(await faces(), 1);
    await app.q(`UPDATE users SET is_hidden = TRUE WHERE id = $1`, [owner]);
    await refreshGhost(owner); assert.equal(await faces(), 0);
    await app.q(`UPDATE users SET is_hidden = FALSE WHERE id = $1`, [owner]);
    const { closeRoom } = await import('../src/modules/rooms/rooms.service.js');
    await closeRoom(id);
    assert.equal(await has(id), false, 'kapanan oda hemen çıkar');
  });

  test('Y4 hediye yağmuru', async () => {
    const host = await app.mkUser(); const room = await mkRoom(host);
    const gift = (await app.one(`INSERT INTO gifts(name, coin_price) VALUES($1, 10) RETURNING id`, [`h_${rnd()}`])).id;
    const senders = [];
    for (let i = 0; i < 24; i += 1) {
      const id = await app.mkUser();
      await app.q(`UPDATE users SET coins = 1000 WHERE id = $1`, [id]);
      await app.q(`INSERT INTO room_members(room_id, user_id, role) VALUES($1,$2,'user')`, [room, id]);
      senders.push({ id, token: await app.tokenFor(id) });
    }
    const other = await app.tokenFor(await app.mkUser());
    // Yayıncının satır kilidini bekleyen hediye işlemleri, sunucunun bağlantılarından ayrı bir bağlantıyla sayılır.
    const probe = new pg.Client({ connectionString: app.url }); await probe.connect();
    let stuck = 0; let watching = true;
    const watch = (async () => {
      while (watching) {
        const r = await probe.query(`SELECT COUNT(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE 'SELECT id, coins FROM users WHERE id = ANY%FOR UPDATE'`);
        stuck = Math.max(stuck, r.rows[0].n);
      }
    })();
    const send = (s, n) => app.call('POST', `/api/rooms/${room}/gifts/send`, { token: s.token, body: { giftId: gift, recipientId: host, quantity: 1 }, headers: { 'Idempotency-Key': `yagmur-${s.id}-${n}` } });
    const burst = Promise.all(senders.flatMap((s) => [send(s, 1), send(s, 2)]));
    for (let i = 0; i < 5; i += 1) assert.equal((await app.call('GET', '/api/me/notifications', { token: other })).status, 200);
    const out = await burst;
    watching = false; await watch; await probe.end();
    assert.deepEqual([...new Set(out.map((r) => r.status))], [200], JSON.stringify(out.find((r) => r.status !== 200)?.body));
    assert.equal(Number((await app.one(`SELECT diamonds FROM users WHERE id = $1`, [host])).diamonds), 480);
    assert.equal(Number((await app.one(`SELECT SUM(coins)::int AS c FROM users WHERE id = ANY($1::uuid[])`, [senders.map((s) => s.id)])).c), 24 * 1000 - 480);
    assert.equal((await app.one(`SELECT COUNT(*)::int AS n FROM gift_transactions WHERE receiver_id = $1`, [host])).n, 48);
    // Aynı anahtarla tekrar: ikinci kez ödenmez.
    const again = await send(senders[0], 1);
    assert.equal(again.status, 200);
    assert.equal(Number((await app.one(`SELECT coins FROM users WHERE id = $1`, [senders[0].id])).coins), 980);
    // 5 bağlantılık havuzda bir odaya tek yer düşer; eskiden kilit bekleyen hediyeler geri kalan 4 bağlantının hepsini tutuyordu.
    assert.ok(stuck <= 1, `${stuck} hediye işlemi sıra beklerken bağlantı tuttu`);
  });

  test('Y5 sunucu uzun kesintiden sonra açılınca odalar boşalmaz', async () => {
    const { silentMembers } = await import('../src/modules/rooms/rooms.service.js');
    const owner = await app.mkUser(); const guest = await app.mkUser(); const room = await mkRoom(owner);
    await app.q(`INSERT INTO room_members(room_id, user_id, role) VALUES($1,$2,'user')`, [room, guest]);
    await app.q(`UPDATE room_members SET joined_at = NOW() - INTERVAL '1 hour', last_seen_at = NOW() - INTERVAL '10 minutes' WHERE room_id = $1`, [room]);
    const silent = async (up) => (await silentMembers(up)).rows.filter((x) => x.room_id === room).map((x) => x.user_id).sort();
    assert.deepEqual(await silent(30), [], 'açılıştan 30 sn sonra kimse çıkarılmaz');
    assert.deepEqual(await silent(179), []);
    assert.deepEqual(await silent(200), [owner, guest].sort(), 'süre dolunca sinyali kesilen çıkarılır');
    await app.q(`UPDATE room_members SET last_seen_at = NOW() WHERE room_id = $1 AND user_id = $2`, [room, guest]);
    assert.deepEqual(await silent(200), [owner], 'sinyal gönderen kalır');
  });

  test('Y6 finans denetimi açılıştan sonra çalışır', async () => {
    const { startFinanceChecksTicker } = await import('../src/modules/finance/finance_checks.service.js');
    const warnings = async () => (await app.one(`SELECT COUNT(*)::int AS n FROM financial_audit_logs WHERE action = 'finance_checks_mismatch'`)).n;
    const boot = async () => {
      let done; const ran = new Promise((r) => { done = r; });
      const t = startFinanceChecksTicker((fn) => async () => { await fn(); done(); }, { firstMs: 5 });
      const keep = setTimeout(() => {}, 20000); await ran; clearTimeout(keep); clearInterval(t);
    };
    await boot();
    assert.equal(await warnings(), 0, 'fark yokken uyarı yazılmaz');
    // Cüzdan hareketi olmayan çekim talebi: denetimin yakalaması gereken fark.
    await app.q(`INSERT INTO usd_withdrawals(user_id, amount_cents, method, account) VALUES($1, 500, 'Papara', 'deneme')`, [await app.mkUser()]);
    await boot();
    assert.equal(await warnings(), 1, 'fark ilk açılışta yazılır');
    await boot();
    assert.equal(await warnings(), 1, 'yeniden başlatma aynı uyarıyı tekrarlamaz');
  });

  test('Y7 günlük görev', async (t) => {
    const { noteTask } = await import('../src/modules/events/daily.service.js');
    const u = await app.mkUser();
    const xp = async () => Number((await app.one(`SELECT xp FROM users WHERE id = $1`, [u])).xp);
    const start = await xp();
    const later = (ms, v) => new Promise((ok) => { setTimeout(ok, ms, v); });
    await Promise.all(Array.from({ length: 5 }, () => noteTask(u, 'chat')));
    assert.deepEqual(await app.one(`SELECT count, done FROM daily_progress WHERE user_id = $1 AND task_key = 'chat'`, [u]), { count: 5, done: true });
    assert.equal(await xp(), start + 10);
    const c = await dbm.db().connect(); // ör. o sırada süren bir hediye işlemi
    let asked;
    try {
      await c.query('BEGIN');
      await c.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [u]);
      assert.equal(await Promise.race([noteTask(u, 'chat').then(() => 'beklemedi'), later(1500, 'bekledi')]), 'beklemedi');
      // Ertesi gün aynı görev yeniden sayılır: hatırlanan "bitti" yalnız o güne aittir.
      t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 26 * 3600e3 });
      asked = noteTask(u, 'chat');
      assert.equal(await Promise.race([asked.then(() => 'sormadı'), later(400, 'veritabanına soruyor')]), 'veritabanına soruyor');
    } finally {
      t.mock.timers.reset();
      await c.query('ROLLBACK'); c.release();
    }
    await asked;
    // Son üç görev aynı anda biterse her birinin puanı ve gün ödülü bir kez verilir.
    await Promise.all(['join_room', 'mic', 'gift', 'gift'].map((k) => noteTask(u, k)));
    assert.equal(await xp(), start + 4 * 10 + 50);
    assert.equal((await app.one(`SELECT streak FROM daily_streak WHERE user_id = $1`, [u])).streak, 1);
  });
});
