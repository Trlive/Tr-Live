// Game Center — gerçek PostgreSQL doğrulaması (migration 138). Yalnız izole test veritabanında (DATABASE_URL) koşar.
//
// Kanıtlanan: giriş Coin'i oturuma oturmayla AYNI işlemde düşer (yetersiz bakiyede hiçbir şey yazılmaz); aynı istek iki
// kez gelse de / eşzamanlı gelse de tek düşme; bekleyen masadan çıkışta iade; yeniden katılımda yeni deneme; imzalı
// sağlayıcı sonucuyla havuz dağıtımı ve korunum; tekrarlı sonuç ikinci kez ödemez; açılış kodu tek kullanımlık (eşzamanlı);
// Ludo motor kancası (bitiş → dağıtım, iptal → iade, elle iptal engeli); süre aşımı zamanlayıcısı; mutabakat; owner yayın
// kapısı. Her Coin hareketi activity_ledger'da (activity = 'game_center') ve financial_audit_logs'ta.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

const skip = !process.env.DATABASE_URL && 'DATABASE_URL yok';
process.env.JWT_SECRET ||= 'game-center-pg-test-secret-0123456789abcdef';
process.env.GC_TEST_PROVIDER_KEY = 'gc-test-provider-secret';
const rnd = () => Math.random().toString(36).slice(2, 10);

describe('Game Center PostgreSQL', { skip, timeout: 120000 }, () => {
  let db; let cat; let ses; let games; let tickets; let acc;
  const users = [];
  const rooms = [];
  const gameIds = [];
  let owner;

  const mkUser = async (coins) => {
    const id = (await db.query(`INSERT INTO users(username, display_name, coins) VALUES($1,$1,$2) RETURNING id`, ['gc_' + rnd(), String(coins)])).rows[0].id;
    users.push(id);
    return { id };
  };
  const coins = async (u) => Number((await db.query(`SELECT coins FROM users WHERE id = $1`, [u.id ?? u])).rows[0].coins);
  const ledger = async (sid) => (await db.query(
    `SELECT user_id, type, amount::int AS amount, tx_id FROM activity_ledger WHERE activity = 'game_center' AND round_id = $1 ORDER BY id`, [sid],
  )).rows;
  const mkGame = async (body) => {
    const id = await cat.createGame({ slug: 'gct-' + rnd(), categoryId: 'casual', title: 'Test Oyunu', ...body }, owner.id);
    gameIds.push(id);
    await everyone(id);
    return id;
  };
  // v2.177: yeni oyun güvenli varsayılanla gizli başlar (selected_users). Bu dosyanın senaryoları herkese açık
  // oyun varsayar; bu yüzden görünürlük gerçek owner işlemiyle (access.setPolicy) açıkça 'all_users' yapılır.
  const everyone = (gid) => db.tx((c) => acc.setPolicy(c, gid, { visibilityMode: 'all_users' }, owner.id));
  const html5 = (over = {}) => ({
    providerId: 'trlive_html5', engine: 'html5', playModes: ['lobby', 'solo'], minPlayers: 1, maxPlayers: 2,
    entryUrl: 'https://games.test.example/x/index.html', allowedOrigins: ['https://games.test.example'], ...over,
  });
  const expectFail = async (p, status) => {
    try { await p; } catch (e) { assert.equal(e.status, status, e.message); return e; }
    assert.fail(`beklenen hata ${status} gelmedi`);
  };

  before(async () => {
    db = await import('../src/infrastructure/database/database.js');
    cat = await import('../src/modules/game_center/catalog.service.js');
    acc = await import('../src/modules/game_center/access.js');
    ses = await import('../src/modules/game_center/sessions.service.js');
    games = await import('../src/modules/games/games.service.js');
    tickets = await import('../src/modules/game_center/tickets.js');
    ses.installEngineHooks();
    owner = await mkUser(0);
    await db.query(
      `INSERT INTO gc_providers(id, name, kind, secret_env) VALUES('gct_ext', 'Test sağlayıcı', 'external', 'GC_TEST_PROVIDER_KEY')
       ON CONFLICT (id) DO NOTHING`,
    );
  });

  after(async () => {
    const ids = users;
    await db.query(`DELETE FROM gc_launch_tickets WHERE user_id = ANY($1::uuid[])`, [ids]);
    await db.query(`DELETE FROM gc_events WHERE game_id = ANY($1::uuid[]) OR user_id = ANY($2::uuid[])`, [gameIds, ids]);
    await db.query(`DELETE FROM gc_session_players WHERE user_id = ANY($1::uuid[])`, [ids]);
    await db.query(`DELETE FROM gc_sessions WHERE game_id = ANY($1::uuid[])`, [gameIds]);
    await db.query(`DELETE FROM gc_favorites WHERE game_id = ANY($1::uuid[])`, [gameIds]);
    await db.query(`DELETE FROM gc_game_versions WHERE game_id = ANY($1::uuid[])`, [gameIds]);
    await db.query(`DELETE FROM gc_games WHERE id = ANY($1::uuid[])`, [gameIds]);
    await db.query(`DELETE FROM gc_providers WHERE id = 'gct_ext'`);
    await db.query(`DELETE FROM room_game_players WHERE game_id IN (SELECT id FROM room_games WHERE room_id = ANY($1::uuid[]))`, [rooms]);
    await db.query(`DELETE FROM room_games WHERE room_id = ANY($1::uuid[])`, [rooms]);
    await db.query(`DELETE FROM room_members WHERE room_id = ANY($1::uuid[])`, [rooms]);
    await db.query(`DELETE FROM rooms WHERE id = ANY($1::uuid[])`, [rooms]);
    for (const t of ['financial_audit_logs', 'activity_ledger', 'wallet_recon_items', 'wallet_recon_baseline']) {
      await db.query(`DELETE FROM ${t} WHERE user_id = ANY($1::uuid[])`, [ids]).catch(() => {});
    }
    await db.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [ids]).catch(() => {});
  });

  test('yayın kapısı: hatalı oyun yayınlanmaz; uygunluk kaydı olmadan havuz yok; yayın sürüm ve denetim kaydı yazar', async () => {
    const bad = await mkGame(html5({ allowedOrigins: [] }));
    const e = await expectFail(cat.publish(bad, owner.id), 409);
    assert.ok(e.errors.some((x) => /boş olamaz/.test(x)));
    const pool = await mkGame(html5({ providerId: 'gct_ext', playModes: ['lobby'], minPlayers: 2, economy: 'pool', entryOptions: [100], resultSource: 'provider_signed', houseFeeBps: 1000 }));
    await expectFail(cat.publish(pool, owner.id), 409);
    await cat.setCompliance(pool, { approved: true, legalRef: 'test görüşü', storeNote: 'beceri oyunu, test' }, owner.id);
    assert.equal(await cat.publish(pool, owner.id), 1);
    const ev = (await db.query(`SELECT type FROM gc_events WHERE game_id = $1 ORDER BY id`, [pool])).rows.map((r) => r.type);
    // 'owner.access': test kurulumu (everyone) görünürlüğü owner işlemiyle herkese açar; o da denetim kaydına düşer.
    assert.deepEqual(ev, ['admin.create', 'owner.access', 'owner.compliance', 'owner.publish']);
    const chance = await mkGame(html5({ providerId: 'gct_ext', playModes: ['lobby'], minPlayers: 2, economy: 'pool', mechanic: 'chance', entryOptions: [100], resultSource: 'provider_signed' }));
    await cat.setCompliance(chance, { approved: true, legalRef: 'x', storeNote: 'y' }, owner.id);
    await expectFail(cat.publish(chance, owner.id), 409);
  });

  test('ücretli tek kişilik: yetersiz bakiyede hiçbir kayıt yok; yeterliyse tek işlemde düşer; bitince oturum kapanır', async () => {
    const gid = await mkGame(html5({ economy: 'fee', entryOptions: [50] }));
    await cat.publish(gid, owner.id);
    const poor = await mkUser(10);
    const before = (await db.query(`SELECT COUNT(*)::int n FROM gc_sessions WHERE game_id = $1`, [gid])).rows[0].n;
    await expectFail(ses.createSession(poor, { gameId: gid, mode: 'solo', entry: '50' }), 402);
    assert.equal((await db.query(`SELECT COUNT(*)::int n FROM gc_sessions WHERE game_id = $1`, [gid])).rows[0].n, before, 'oturum geri alınmalı');
    assert.equal(await coins(poor), 10);
    await expectFail(ses.createSession(poor, { gameId: gid, mode: 'solo', entry: '7' }), 400); // listede olmayan tutar

    const u = await mkUser(120);
    const s = await ses.createSession(u, { gameId: gid, mode: 'solo', entry: '50' });
    assert.equal(s.status, 'playing');
    assert.equal(await coins(u), 70);
    const audit = (await db.query(`SELECT action FROM financial_audit_logs WHERE user_id = $1`, [u.id])).rows.map((r) => r.action);
    assert.deepEqual(audit, ['activity_spend']);
    const l = await launchAndExchange(u, s.id);
    await ses.finishFromClient(s.id, l.pid);
    const v = await ses.sessionView(s.id, u.id);
    assert.equal(v.status, 'finished');
    assert.equal(await coins(u), 70, 'ücretli (havuzsuz) oyunda ödül yok');
  });

  async function launchAndExchange(u, sid) {
    const l = await ses.launch(u.id, sid);
    assert.equal(l.kind, 'webview');
    const code = decodeURIComponent(l.url.split('#c=')[1]);
    assert.ok(!l.url.includes(u.id), 'açılış adresinde kullanıcı kimliği yok');
    const out = await ses.exchange(code);
    assert.ok(out?.token);
    const tok = tickets.readGameToken(out.token);
    return { ...out, pid: tok.pid, code };
  }

  test('eşzamanlı: bakiye tek giriş için yeterliyken iki istek aynı anda → biri başarılı, biri 402; bakiye negatife düşmez', async () => {
    const gid = await mkGame(html5({ economy: 'fee', entryOptions: [100] }));
    await cat.publish(gid, owner.id);
    const u = await mkUser(150);
    const r = await Promise.allSettled([1, 2, 3].map(() => ses.createSession(u, { gameId: gid, mode: 'solo', entry: '100' })));
    assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
    assert.ok(r.filter((x) => x.status === 'rejected').every((x) => x.reason.status === 402));
    assert.equal(await coins(u), 50);
  });

  test('lobi + imzalı sağlayıcı: eşzamanlı eşleşme tek masa, çift istek tek düşme, kod tek kullanımlık, dağıtım korunur, tekrarlı sonuç ödemez', async () => {
    const gid = await mkGame(html5({ providerId: 'gct_ext', playModes: ['lobby'], minPlayers: 2, maxPlayers: 2, economy: 'pool', entryOptions: [100],
      resultSource: 'provider_signed', houseFeeBps: 1000 }));
    await cat.setCompliance(gid, { approved: true, legalRef: 'r', storeNote: 'n' }, owner.id);
    await cat.publish(gid, owner.id);
    const a = await mkUser(500); const b = await mkUser(500);
    const [sa, sa2, sb] = await Promise.all([
      ses.quickMatch(a, { gameId: gid, entry: '100' }), ses.quickMatch(a, { gameId: gid, entry: '100' }), ses.quickMatch(b, { gameId: gid, entry: '100' }),
    ]);
    assert.equal(sa.id, sb.id, 'iki oyuncu aynı masada');
    assert.equal(sa2.id, sa.id, 'aynı oyuncunun ikinci isteği aynı masa');
    const sid = sa.id;
    assert.equal((await ses.sessionView(sid)).status, 'playing', 'masa dolunca başlar');
    assert.equal(await coins(a), 400, 'çift istek tek düşme');
    assert.equal(await coins(b), 400);

    const la = await ses.launch(a.id, sid);
    const code = decodeURIComponent(la.url.split('#c=')[1]);
    const ex = await Promise.all([ses.exchange(code), ses.exchange(code), ses.exchange(code)]);
    assert.equal(ex.filter(Boolean).length, 1, 'açılış kodu bir kez kullanılır (eşzamanlı)');
    assert.equal(await ses.exchange(code), null);
    assert.equal(await ses.exchange('x'.repeat(32)), null);
    const pa = tickets.readGameToken(ex.find(Boolean).token).pid;
    // İstemci "bitti" diyerek havuzu kapatamaz.
    await expectFail(ses.finishFromClient(sid, pa), 403);

    const pb = (await db.query(`SELECT pid FROM gc_session_players WHERE session_id = $1 AND user_id = $2`, [sid, b.id])).rows[0].pid;
    await expectFail(ses.settleFromProvider(sid, 'gct_ext', [pb, 'yabanci-pid'], 'e0'), 422);
    await expectFail(ses.settleFromProvider(sid, 'trlive_html5', [pb], 'e0'), 403);
    assert.equal(await ses.settleFromProvider(sid, 'gct_ext', [pb, pa], 'e1'), 'settled');
    assert.equal(await coins(b), 400 + 180, 'havuz 200, %10 platform → 180 birinciye');
    assert.equal(await coins(a), 400);
    assert.equal(await ses.settleFromProvider(sid, 'gct_ext', [pa, pb], 'e2'), 'already_finished');
    assert.equal(await coins(a), 400, 'ikinci sonuç ödeme yapmaz');
    const l = await ledger(sid);
    assert.deepEqual(l.map((x) => x.type).sort(), ['spend', 'spend', 'win']);
    assert.equal(l.reduce((s, x) => s + x.amount, 0), -20, 'net defter = −platform payı');
    const v = await ses.sessionView(sid);
    assert.equal(v.result.fee, '20');
    assert.equal(v.players.find((p) => p.user.id === b.id).rank, 1);
  });

  test('lobi: bekleyen masadan çıkış iade eder; yeniden katılım yeni işlem kimliğiyle düşer; tekrar çıkış yine iade', async () => {
    const gid = await mkGame(html5({ providerId: 'gct_ext', playModes: ['lobby'], minPlayers: 2, maxPlayers: 4, economy: 'pool', entryOptions: [100],
      resultSource: 'provider_signed' }));
    await cat.setCompliance(gid, { approved: true, legalRef: 'r', storeNote: 'n' }, owner.id);
    await cat.publish(gid, owner.id);
    const a = await mkUser(300); const b = await mkUser(300);
    const s = await ses.quickMatch(a, { gameId: gid, entry: '100' });
    await ses.quickMatch(b, { gameId: gid, entry: '100' });
    assert.equal(await coins(a), 200);
    await ses.leaveSession(a.id, s.id);
    await ses.leaveSession(a.id, s.id); // çift çıkış
    assert.equal(await coins(a), 300, 'iade bir kez');
    await ses.joinSession(a, s.id);
    assert.equal(await coins(a), 200);
    await ses.leaveSession(a.id, s.id);
    assert.equal(await coins(a), 300);
    const tx = (await ledger(s.id)).filter((x) => x.user_id === a.id).map((x) => x.tx_id.split(':').slice(1).join(':').replace(a.id, 'U'));
    assert.deepEqual(tx, ['entry:U:1', 'refund:U:1', 'entry:U:2', 'refund:U:2']);
    // Son oyuncu çıkınca masa iptal, herkes iade.
    await ses.leaveSession(b.id, s.id);
    assert.equal((await ses.sessionView(s.id)).status, 'cancelled');
    assert.equal(await coins(b), 300);
    assert.equal((await ses.reconcile(1)).mismatches.filter((m) => m.id === s.id).length, 0);
  });

  test('zamanlayıcı: süresi dolan bekleyen lobi iptal + iade; imzalı sonucu gelmeyen oyun süre aşımında iade', async () => {
    const gid = await mkGame(html5({ providerId: 'gct_ext', playModes: ['lobby'], minPlayers: 2, maxPlayers: 2, economy: 'pool', entryOptions: [100],
      resultSource: 'provider_signed' }));
    await cat.setCompliance(gid, { approved: true, legalRef: 'r', storeNote: 'n' }, owner.id);
    await cat.publish(gid, owner.id);
    const a = await mkUser(100);
    const s = await ses.quickMatch(a, { gameId: gid, entry: '100' });
    assert.equal(await coins(a), 0);
    await db.query(`UPDATE gc_sessions SET expires_at = NOW() - INTERVAL '1 second' WHERE id = $1`, [s.id]);
    await ses.sweep();
    assert.equal((await ses.sessionView(s.id)).status, 'cancelled');
    assert.equal(await coins(a), 100);

    const b = await mkUser(100); const c = await mkUser(100);
    const s2 = await ses.quickMatch(b, { gameId: gid, entry: '100' });
    await ses.quickMatch(c, { gameId: gid, entry: '100' });
    assert.equal((await ses.sessionView(s2.id)).status, 'playing');
    await db.query(`UPDATE gc_sessions SET expires_at = NOW() - INTERVAL '1 second' WHERE id = $1`, [s2.id]);
    await ses.sweep();
    const v = await ses.sessionView(s2.id);
    assert.equal(v.status, 'cancelled');
    assert.equal(v.cancelReason, 'timeout');
    assert.equal(await coins(b), 100); assert.equal(await coins(c), 100);
  });

  test('kapatılan oyuna yeni oyuncu giremez; açık oturum kurala göre biter', async () => {
    const gid = await mkGame(html5({ playModes: ['lobby'], minPlayers: 2, maxPlayers: 3 }));
    await cat.publish(gid, owner.id);
    const a = await mkUser(0); const b = await mkUser(0);
    const s = await ses.quickMatch(a, { gameId: gid });
    await cat.setStatus(gid, 'disabled', owner.id);
    await expectFail(ses.joinSession(b, s.id), 409);
    await expectFail(ses.quickMatch(b, { gameId: gid }), 404);
    const card = (await cat.catalogFor(b.id)).body.games.find((g) => g.id === gid);
    assert.equal(card, undefined, 'kapalı oyun katalogda görünmez');
  });

  async function mkRoom(ownerUser, members) {
    const r = (await db.query(`INSERT INTO rooms(name, owner_id) VALUES('gc test', $1) RETURNING id`, [ownerUser.id])).rows[0].id;
    rooms.push(r);
    await db.query(`INSERT INTO room_members(room_id, user_id, role) VALUES($1,$2,'owner')`, [r, ownerUser.id]);
    for (const m of members) await db.query(`INSERT INTO room_members(room_id, user_id, role) VALUES($1,$2,'user')`, [r, m.id]);
    return r;
  }
  const ludoGame = async () => {
    const gid = await mkGame({ providerId: 'trlive_room', engine: 'ludo', playModes: ['room'], minPlayers: 2, maxPlayers: 4, economy: 'pool',
      mechanic: 'mixed', entryOptions: [100], resultSource: 'engine', houseFeeBps: 1000, categoryId: 'board' });
    await cat.setCompliance(gid, { approved: true, legalRef: 'r', storeNote: 'n' }, owner.id);
    await cat.publish(gid, owner.id);
    return gid;
  };

  test('oda + Ludo: yalnız oda yetkilisi masa açar; başlayınca motor oyunu oluşur; motor bitişi dağıtır; elle iptal engellenir', async () => {
    const gid = await ludoGame();
    const host = await mkUser(500); const p2 = await mkUser(500); const outsider = await mkUser(500);
    const room = await mkRoom(host, [p2]);
    await expectFail(ses.createSession(p2, { gameId: gid, mode: 'room', roomId: room, entry: '100' }), 403);
    const s = await ses.createSession(host, { gameId: gid, mode: 'room', roomId: room, entry: '100' });
    await expectFail(ses.createSession(host, { gameId: gid, mode: 'room', roomId: room, entry: '100' }), 409);
    await expectFail(ses.joinSession(outsider, s.id), 403);
    await ses.joinSession(p2, s.id);
    await expectFail(ses.startSession(p2.id, s.id), 403);
    await ses.startSession(host.id, s.id);
    const v = await ses.sessionView(s.id);
    assert.equal(v.status, 'playing');
    assert.ok(v.engineRef);
    const g = (await db.query(`SELECT status, game_type FROM room_games WHERE id = $1`, [v.engineRef])).rows[0];
    assert.deepEqual(g, { status: 'playing', game_type: 'ludo' });
    assert.deepEqual(await ses.launch(p2.id, s.id), { kind: 'room', engine: 'ludo', engineRef: v.engineRef, roomId: room });
    await expectFail(games.assertCancellable(v.engineRef), 409);

    // Mevcut motor: oyuncu çekilir → kalan oyuncu kazanır → 'finished' kancası → havuz dağıtımı.
    await games.mutateGame(v.engineRef, (state, row) => ({ state: games.engineOf(row).forfeit(state, p2.id) }));
    const done = await ses.sessionView(s.id);
    assert.equal(done.status, 'finished');
    assert.equal(done.result.source, 'engine');
    assert.equal(await coins(host), 400 + 180);
    assert.equal(await coins(p2), 400);
    assert.equal((await ledger(s.id)).reduce((a, x) => a + x.amount, 0), -20);
  });

  test('oda + Ludo: oda kapanınca (motor iptali) herkese iade; bekleyen masadan odadan çıkan oyuncuya iade', async () => {
    const gid = await ludoGame();
    const host = await mkUser(300); const p2 = await mkUser(300); const p3 = await mkUser(300);
    const room = await mkRoom(host, [p2, p3]);
    const s = await ses.createSession(host, { gameId: gid, mode: 'room', roomId: room, entry: '100' });
    await ses.joinSession(p2, s.id);
    await ses.joinSession(p3, s.id);
    await games.forfeitUserInRoom(p3.id, room); // odadan çıktı (bekleyen masa)
    assert.equal(await coins(p3), 300);
    await ses.startSession(host.id, s.id);
    assert.equal(await coins(host), 200);
    await games.cancelRoomGame(room); // oda kapandı
    const v = await ses.sessionView(s.id);
    assert.equal(v.status, 'cancelled');
    assert.equal(await coins(host), 300); assert.equal(await coins(p2), 300);
    assert.equal((await ledger(s.id)).reduce((a, x) => a + x.amount, 0), 0);
  });

  test('masasız oyun: açılışta Coin yok; imzalı tur talebiyle TR Live düşer, iade eder, havuzu kendisi dağıtır; kapalı tur işlenmez', async () => {
    const direct = await import('../src/modules/game_center/direct.service.js');
    const gid = await mkGame(html5({ providerId: 'gct_ext', playModes: ['direct'], minPlayers: 2, maxPlayers: 3, economy: 'pool', entryOptions: [100, 500],
      resultSource: 'provider_signed', houseFeeBps: 1000, payoutBps: [7000, 3000] }));
    await cat.setCompliance(gid, { approved: true, legalRef: 'r', storeNote: 'n' }, owner.id);
    await cat.publish(gid, owner.id);
    const a = await mkUser(1000); const b = await mkUser(1000); const c = await mkUser(1000); const poor = await mkUser(50);
    const open = async (u) => {
      const o = await direct.openDirect(u, { gameId: gid });
      assert.equal(o.launch.kind, 'webview');
      assert.ok(!o.launch.url.includes(u.id), 'açılış adresinde kullanıcı kimliği yok');
      const ex = await ses.exchange(decodeURIComponent(o.launch.url.split('#c=')[1]));
      return { sid: o.session.id, pid: tickets.readGameToken(ex.token).pid, view: o.session };
    };
    const A = await open(a); const B = await open(b); const C = await open(c); const P = await open(poor);
    assert.equal(A.view.direct, true);
    assert.equal(await coins(a), 1000, 'açılışta Coin hareketi yok');
    assert.equal((await open(a)).sid, A.sid, 'açık ziyaret yeniden kullanılır');
    await expectFail(ses.createSession(a, { gameId: gid, mode: 'solo' }), 400);

    let n = 0;
    const op = (body) => direct.providerOp('gct_ext', { eventId: `ev${++n}`, round: 'R1', ...body });
    await expectFail(op({ op: 'entry', sessionId: A.sid, pid: A.pid, amount: '7' }), 400); // listede olmayan tutar
    await expectFail(op({ op: 'entry', sessionId: A.sid, pid: B.pid, amount: '500' }), 404); // pid başka oturumun
    await expectFail(direct.providerOp('trlive_html5', { op: 'entry', eventId: 'x', round: 'R1', sessionId: A.sid, pid: A.pid, amount: '500' }), 403);
    const e1 = await op({ op: 'entry', sessionId: A.sid, pid: A.pid, amount: '500' });
    assert.equal(e1.players, 1);
    assert.deepEqual(await direct.providerOp('gct_ext', { op: 'entry', eventId: `ev${n}`, round: 'R1', sessionId: A.sid, pid: A.pid, amount: '500' }), { ok: true, duplicate: true });
    // Aynı işlem kimliği FARKLI içerikle (başka tutar / başka oyuncu) → sessiz tekrar DEĞİL: 409 + güvenlik olayı, Coin hareketi yok.
    await expectFail(direct.providerOp('gct_ext', { op: 'entry', eventId: `ev${n}`, round: 'R1', sessionId: A.sid, pid: A.pid, amount: '100' }), 409);
    await expectFail(direct.providerOp('gct_ext', { op: 'entry', eventId: `ev${n}`, round: 'R1', sessionId: B.sid, pid: B.pid, amount: '500' }), 409);
    assert.equal(await coins(a), 500); assert.equal(await coins(b), 1000);
    assert.equal(Number((await db.query(`SELECT COUNT(*) n FROM gc_events WHERE type = 'provider.tx_conflict' AND payload->>'eventId' = $1`, [`ev${n}`])).rows[0].n), 2);
    await expectFail(op({ op: 'entry', sessionId: A.sid, pid: A.pid, amount: '500' }), 409); // aynı tura ikinci giriş
    await expectFail(op({ op: 'entry', sessionId: B.sid, pid: B.pid, amount: '100' }), 409); // turda herkes aynı tutar
    await expectFail(op({ op: 'entry', sessionId: P.sid, pid: P.pid, amount: '500' }), 402); // bakiye yetmez
    assert.equal(await coins(poor), 50);
    await op({ op: 'entry', sessionId: B.sid, pid: B.pid, amount: '500' });
    await op({ op: 'entry', sessionId: C.sid, pid: C.pid, amount: '500' });
    assert.equal(await coins(a), 500); assert.equal(await coins(b), 500); assert.equal(await coins(c), 500);
    // C tur başlamadan ayrıldı → yalnız onun girişi iade.
    await op({ op: 'refund', sessionId: C.sid, pid: C.pid });
    assert.equal(await coins(c), 1000);
    await expectFail(op({ op: 'refund', sessionId: C.sid, pid: C.pid }), 404);
    await expectFail(op({ op: 'entry', sessionId: C.sid, pid: C.pid, amount: '500' }), 409); // iade edilen aynı tura dönemez
    // Oyuncunun oyunu kapatması Coin getirmez.
    await ses.leaveSession(a.id, A.sid);
    assert.equal((await ses.sessionView(A.sid)).status, 'finished');
    assert.equal(await coins(a), 500, 'ziyaret kapanınca iade yok');
    await expectFail(ses.settleFromProvider(B.sid, 'gct_ext', [B.pid], 'x'), 403);
    // Sonuç: sıralamada turun katılımcısı olmayan (iade edilen C) reddedilir; havuzu TR Live hesaplar.
    await expectFail(op({ op: 'settle', sessionId: B.sid, ranking: [B.pid, C.pid] }), 422);
    const st = await op({ op: 'settle', sessionId: B.sid, ranking: [B.pid, A.pid] });
    assert.equal(st.pool, '1000'); assert.equal(st.fee, '100');
    assert.equal(await coins(b), 500 + 630, '1000 havuz, %10 pay, %70 birinciye');
    assert.equal(await coins(a), 500 + 270, 'kapattığı ziyaretin turu sonuçlanınca ödülü yine gelir');
    const again = await op({ op: 'settle', sessionId: B.sid, ranking: [A.pid, B.pid] });
    assert.equal(again.already, 'settled');
    await expectFail(op({ op: 'refund', sessionId: B.sid }), 409);
    await expectFail(op({ op: 'entry', sessionId: B.sid, pid: B.pid, amount: '500' }), 409);
    assert.equal(await coins(b), 1130, 'kapalı tur ikinci kez ödemez');
    const all = (await db.query(
      `SELECT type, amount::int AS amount FROM activity_ledger WHERE activity = 'game_center' AND metadata->>'round' = $1`, [`${gid}:R1`],
    )).rows;
    assert.equal(all.reduce((x, r) => x + r.amount, 0), -100, 'net defter = −platform payı (Coin üretilmedi)');

    // Tur iptali: herkese iade. Sonuçlanmayan tur süre aşımında iade.
    await op({ op: 'entry', round: 'R2', sessionId: B.sid, pid: B.pid, amount: '100' });
    await op({ op: 'entry', round: 'R2', sessionId: C.sid, pid: C.pid, amount: '100' });
    const cx = await op({ op: 'refund', round: 'R2', sessionId: B.sid });
    assert.equal(cx.refunded, 2);
    assert.equal(await coins(b), 1130); assert.equal(await coins(c), 1000);
    await op({ op: 'entry', round: 'R3', sessionId: B.sid, pid: B.pid, amount: '100' });
    assert.equal(await direct.sweepRounds({ force: true }), 0, 'süresi dolmamış tur dokunulmaz');
    await db.query(`UPDATE gc_games SET max_minutes = 1 WHERE id = $1`, [gid]);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(await direct.sweepRounds({ force: true, graceMin: -1 }), 1);
    assert.equal(await coins(b), 1130, 'sonuçsuz tur iade edildi');
    await expectFail(op({ op: 'settle', round: 'R3', sessionId: B.sid, ranking: [B.pid] }).then((r) => { if (r.already) throw Object.assign(new Error('kapalı'), { status: 409 }); }), 409);
    // Eşzamanlı aynı tur: tur oyuncu sınırı aşılmaz.
    const us = await Promise.all([1, 2, 3, 4, 5].map(() => mkUser(100)));
    const vs = await Promise.all(us.map(open));
    const r = await Promise.allSettled(vs.map((v, i) => direct.providerOp('gct_ext', { op: 'entry', eventId: `par${i}`, round: 'R4', sessionId: v.sid, pid: v.pid, amount: '100' })));
    assert.equal(r.filter((x) => x.status === 'fulfilled').length, 3, 'en çok 3 oyuncu');
  });

  test('mutabakat: test oturumlarında defter ile oturum kayıtları birebir', async () => {
    const r = await ses.reconcile(1);
    const mine = (await db.query(`SELECT id::text FROM gc_sessions WHERE game_id = ANY($1::uuid[])`, [gameIds])).rows.map((x) => x.id);
    assert.deepEqual(r.mismatches.filter((m) => mine.includes(m.id)), []);
    const rep = await ses.report(1);
    assert.ok(rep.some((x) => gameIds.includes(x.gameId) && x.sessions > 0));
  });
});
