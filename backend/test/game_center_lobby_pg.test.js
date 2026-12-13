// Game Center ortak lobi motoru — gerçek PostgreSQL doğrulaması (migration 145). Yalnız izole test veritabanında koşar.
//
// Kanıtlanan: hazır durumu ve "herkes hazır" kapısı; durum sürümü (rev) her değişiklikte artar; sunucu geri sayımı
// (katılım/davet kapanır, masa sahibi durdurur, oyuncu düşünce durur, süreç zamanlayıcısı kaçarsa toparlama döngüsü
// başlatır); masa sahibinin oyuncu çıkarması (giriş iadesi, yeniden oturamaz, davet edilemez); kalıcı davetler (oda
// üyeleri / arkadaşlar, engel, tekrar yok, ret, kabul = aynı katılım kuralları, süre dolumu); son koltuğa eşzamanlı iki
// kabulden yalnız biri oturur ve Coin yalnız ondan düşer; bakım modu (yeni oturum/katılım/başlatma kapalı, süren oyun
// sürer, geri sayım bakımda iptal + iade); sağlayıcı sözleşmesi (sağlık yoklaması imzası, katalog doğrulaması, harici
// kimlik tekilliği).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

const skip = !process.env.DATABASE_URL && 'DATABASE_URL yok';
process.env.JWT_SECRET ||= 'game-center-pg-test-secret-0123456789abcdef';
process.env.GC_LOBBY_TEST_PROVIDER_KEY = 'gc-lobby-provider-secret';
const rnd = () => Math.random().toString(36).slice(2, 10);

describe('Game Center lobi motoru (PostgreSQL)', { skip, timeout: 120000 }, () => {
  let db; let cat; let ses; let games; let contract; let kit; let acc;
  const users = [];
  const rooms = [];
  const gameIds = [];
  let owner;

  const mkUser = async (coins = 0) => {
    const id = (await db.query(`INSERT INTO users(username, display_name, coins) VALUES($1,$1,$2) RETURNING id`, ['gl_' + rnd(), String(coins)])).rows[0].id;
    users.push(id);
    return { id };
  };
  const coins = async (u) => Number((await db.query(`SELECT coins FROM users WHERE id = $1`, [u.id ?? u])).rows[0].coins);
  const mkGame = async (body) => {
    const id = await cat.createGame({ slug: 'glt-' + rnd(), categoryId: 'casual', title: 'Lobi Test', ...body }, owner.id);
    gameIds.push(id);
    await everyone(id);
    return id;
  };
  // v2.177: yeni oyun güvenli varsayılanla gizli başlar (selected_users). Bu dosyanın senaryoları herkese açık
  // oyun varsayar; bu yüzden görünürlük gerçek owner işlemiyle (access.setPolicy) açıkça 'all_users' yapılır.
  const everyone = (gid) => db.tx((c) => acc.setPolicy(c, gid, { visibilityMode: 'all_users' }, owner.id));
  const html5 = (over = {}) => ({
    providerId: 'trlive_html5', engine: 'html5', playModes: ['lobby', 'solo'], minPlayers: 1, maxPlayers: 3,
    entryUrl: 'https://games.test.example/x/index.html', allowedOrigins: ['https://games.test.example'], ...over,
  });
  const expectFail = async (p, status, code) => {
    try { await p; } catch (e) {
      assert.equal(e.status, status, e.message);
      if (code) assert.equal(e.appCode, code, e.message);
      return e;
    }
    assert.fail(`beklenen hata ${status} gelmedi`);
  };
  async function mkRoom(ownerUser, members) {
    const r = (await db.query(`INSERT INTO rooms(name, owner_id) VALUES('gl test', $1) RETURNING id`, [ownerUser.id])).rows[0].id;
    rooms.push(r);
    await db.query(`INSERT INTO room_members(room_id, user_id, role) VALUES($1,$2,'owner')`, [r, ownerUser.id]);
    for (const m of members) await db.query(`INSERT INTO room_members(room_id, user_id, role) VALUES($1,$2,'user')`, [r, m.id]);
    return r;
  }
  const ludoGame = async (entry = 100) => {
    const gid = await mkGame({ providerId: 'trlive_room', engine: 'ludo', playModes: ['room'], minPlayers: 2, maxPlayers: 4, economy: 'pool',
      mechanic: 'mixed', entryOptions: [entry], resultSource: 'engine', houseFeeBps: 1000, categoryId: 'board' });
    await cat.setCompliance(gid, { approved: true, legalRef: 'r', storeNote: 'n' }, owner.id);
    await cat.publish(gid, owner.id);
    return gid;
  };
  const rev = async (sid) => Number((await db.query(`SELECT rev FROM gc_sessions WHERE id = $1`, [sid])).rows[0].rev);
  const inviteRows = async (sid) => (await db.query(`SELECT to_user_id, status FROM gc_invites WHERE session_id = $1 ORDER BY created_at, to_user_id`, [sid])).rows;
  const eventsOf = async (sid) => (await db.query(`SELECT type FROM gc_events WHERE session_id = $1 ORDER BY id`, [sid])).rows.map((r) => r.type);

  before(async () => {
    db = await import('../src/infrastructure/database/database.js');
    cat = await import('../src/modules/game_center/catalog.service.js');
    acc = await import('../src/modules/game_center/access.js');
    ses = await import('../src/modules/game_center/sessions.service.js');
    games = await import('../src/modules/games/games.service.js');
    contract = await import('../src/modules/game_center/provider_contract.js');
    kit = await import('../game_host/provider_kit.js');
    ses.installEngineHooks();
    owner = await mkUser(0);
    await db.query(
      `INSERT INTO gc_providers(id, name, kind, secret_env) VALUES('glt_ext', 'Lobi test sağlayıcı', 'external', 'GC_LOBBY_TEST_PROVIDER_KEY')
       ON CONFLICT (id) DO NOTHING`,
    );
  });

  after(async () => {
    const ids = users;
    await db.query(`DELETE FROM gc_invites WHERE from_user_id = ANY($1::uuid[]) OR to_user_id = ANY($1::uuid[])`, [ids]);
    await db.query(`DELETE FROM gc_launch_tickets WHERE user_id = ANY($1::uuid[])`, [ids]);
    await db.query(`DELETE FROM gc_events WHERE game_id = ANY($1::uuid[]) OR user_id = ANY($2::uuid[])`, [gameIds, ids]);
    await db.query(`DELETE FROM gc_session_players WHERE user_id = ANY($1::uuid[])`, [ids]);
    await db.query(`DELETE FROM gc_sessions WHERE game_id = ANY($1::uuid[])`, [gameIds]);
    await db.query(`DELETE FROM gc_favorites WHERE game_id = ANY($1::uuid[])`, [gameIds]);
    await db.query(`DELETE FROM gc_game_versions WHERE game_id = ANY($1::uuid[])`, [gameIds]);
    await db.query(`DELETE FROM gc_games WHERE id = ANY($1::uuid[])`, [gameIds]);
    await db.query(`DELETE FROM gc_providers WHERE id = 'glt_ext'`);
    await db.query(`DELETE FROM room_game_players WHERE game_id IN (SELECT id FROM room_games WHERE room_id = ANY($1::uuid[]))`, [rooms]);
    await db.query(`DELETE FROM room_games WHERE room_id = ANY($1::uuid[])`, [rooms]);
    await db.query(`DELETE FROM room_members WHERE room_id = ANY($1::uuid[])`, [rooms]);
    await db.query(`DELETE FROM rooms WHERE id = ANY($1::uuid[])`, [rooms]);
    await db.query(`DELETE FROM friend_requests WHERE requester_id = ANY($1::uuid[]) OR target_id = ANY($1::uuid[])`, [ids]);
    await db.query(`DELETE FROM user_blocks WHERE blocker_id = ANY($1::uuid[]) OR blocked_id = ANY($1::uuid[])`, [ids]);
    for (const t of ['financial_audit_logs', 'activity_ledger', 'wallet_recon_items', 'wallet_recon_baseline']) {
      await db.query(`DELETE FROM ${t} WHERE user_id = ANY($1::uuid[])`, [ids]).catch(() => {});
    }
    await db.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [ids]).catch(() => {});
  });

  test('hazır durumu: masa sahibi hep hazır; "herkes hazır" kapısı 409 not_ready; yine de başlat; her değişiklik rev artırır', async () => {
    const gid = await ludoGame();
    const host = await mkUser(500); const p2 = await mkUser(500); const p3 = await mkUser(500); const outsider = await mkUser(500);
    const room = await mkRoom(host, [p2, p3, outsider]);
    const s = await ses.createSession(host, { gameId: gid, mode: 'room', roomId: room, entry: '100' });
    assert.equal(s.capabilities.ready, true);
    assert.equal(s.capabilities.countdown, true);
    assert.equal(s.capabilities.kick, true);
    assert.equal(s.me.ready, true, 'masa sahibi hazır sayılır');
    const r0 = await rev(s.id);
    await ses.joinSession(p2, s.id);
    await ses.joinSession(p3, s.id);
    const r1 = await rev(s.id);
    assert.ok(r1 > r0, 'katılım rev artırır');
    let v = await ses.sessionView(s.id, p2.id);
    assert.equal(v.readyCount, 1);
    assert.equal(v.allReady, false);
    assert.equal(v.me.ready, false);
    assert.deepEqual(v.players.map((p) => [p.host, p.ready]), [[true, true], [false, false], [false, false]]);

    await expectFail(ses.startSession(host.id, s.id, { requireReady: true }), 409, 'not_ready');
    await ses.setReady(p2.id, s.id, true);
    await ses.setReady(p2.id, s.id, true); // tekrar zararsız
    await ses.setReady(p3.id, s.id, true);
    v = await ses.sessionView(s.id);
    assert.equal(v.allReady, true);
    assert.equal(v.readyCount, 3);
    const r2 = await rev(s.id);
    assert.ok(r2 > r1, 'hazır durumu rev artırır');
    await ses.setReady(p3.id, s.id, false);
    assert.equal((await ses.sessionView(s.id)).readyCount, 2);
    await ses.setReady(host.id, s.id, false); // masa sahibi için etkisiz
    assert.equal((await ses.sessionView(s.id, host.id)).me.ready, true);
    await expectFail(ses.setReady(outsider.id, s.id, true), 403);

    // Yeniden oturan oyuncunun eski "hazır" işareti taşınmaz.
    await ses.leaveSession(p2.id, s.id);
    await ses.joinSession(p2, s.id);
    assert.equal((await ses.sessionView(s.id, p2.id)).me.ready, false);

    // Masa sahibi "yine de başlat": requireReady = false.
    await ses.startSession(host.id, s.id, { requireReady: false });
    v = await ses.sessionView(s.id);
    assert.equal(v.status, 'playing');
    await expectFail(ses.setReady(p3.id, s.id, true), 409);
    const ev = await eventsOf(s.id);
    assert.ok(ev.includes('player.ready') && ev.includes('player.unready') && ev.includes('session.started'));
  });

  test('geri sayım: sunucu başlatır; katılım/davet/hazır kapanır; çift dokunuş zararsız; masa sahibi durdurur; zamanlayıcı kaçarsa toparlama başlatır', async () => {
    const gid = await ludoGame();
    const host = await mkUser(500); const p2 = await mkUser(500); const late = await mkUser(500);
    const room = await mkRoom(host, [p2, late]);
    const s = await ses.createSession(host, { gameId: gid, mode: 'room', roomId: room, entry: '100' });
    await ses.joinSession(p2, s.id);
    await expectFail(ses.startSession(p2.id, s.id, { countdownSec: 5 }), 403);
    assert.deepEqual(await ses.startSession(host.id, s.id, { countdownSec: 10 }), { countdown: true });
    let v = await ses.sessionView(s.id);
    assert.equal(v.status, 'waiting');
    assert.ok(v.startsAt, 'geri sayım bitiş anı yayınlanır');
    const left = new Date(v.startsAt) - new Date(v.serverTime);
    assert.ok(left > 8000 && left <= 10500, `kalan süre ${left} ms`);
    await expectFail(ses.joinSession(late, s.id), 409);
    await expectFail(ses.invite(host.id, s.id, [late.id]), 409);
    await expectFail(ses.setReady(p2.id, s.id, true), 409);
    const before = v.startsAt;
    assert.deepEqual(await ses.startSession(host.id, s.id, { countdownSec: 3 }), { countdown: true });
    assert.equal(String((await ses.sessionView(s.id)).startsAt), String(before), 'ikinci dokunuş geri sayımı değiştirmez');
    await expectFail(ses.cancelCountdown(p2.id, s.id), 403);
    await ses.cancelCountdown(host.id, s.id);
    v = await ses.sessionView(s.id);
    assert.equal(v.startsAt, null);
    assert.equal(v.status, 'waiting');

    // Süreç yeniden başlamış gibi: geri sayım süresi geçmiş ama zamanlayıcı yok → toparlama döngüsü başlatır.
    await ses.startSession(host.id, s.id, { countdownSec: 10 });
    await db.query(`UPDATE gc_sessions SET starts_at = NOW() - INTERVAL '1 second' WHERE id = $1`, [s.id]);
    await ses.sweep();
    v = await ses.sessionView(s.id);
    assert.equal(v.status, 'playing');
    assert.equal(v.startsAt, null);
    assert.ok(v.engineRef, 'Ludo motor oyunu kuruldu');
    assert.equal(await ses.startDue(s.id), false, 'ikinci kez başlatılmaz');
    const ev = await eventsOf(s.id);
    assert.equal(ev.filter((t) => t === 'session.started').length, 1);
    assert.ok(ev.includes('session.countdown') && ev.includes('countdown.cancelled'));
  });

  test('geri sayım: oyuncu çıkıp sayı en azın altına düşünce durur (iade); kısa geri sayımda süreç zamanlayıcısı başlatır', async () => {
    const gid = await ludoGame();
    const host = await mkUser(500); const p2 = await mkUser(500);
    const room = await mkRoom(host, [p2]);
    const s = await ses.createSession(host, { gameId: gid, mode: 'room', roomId: room, entry: '100' });
    await ses.joinSession(p2, s.id);
    await ses.startSession(host.id, s.id, { countdownSec: 10 });
    await ses.leaveSession(p2.id, s.id);
    assert.equal(await coins(p2), 500, 'bekleyen masadan çıkışta iade');
    let v = await ses.sessionView(s.id);
    assert.equal(v.startsAt, null);
    assert.equal(v.status, 'waiting');

    await ses.joinSession(p2, s.id);
    await ses.startSession(host.id, s.id, { countdownSec: 1 });
    await new Promise((r) => setTimeout(r, 1600));
    v = await ses.sessionView(s.id);
    assert.equal(v.status, 'playing', 'süreç içi zamanlayıcı başlattı');
    assert.equal(await coins(p2), 400);
  });

  test('oyuncu çıkarma: yalnız masa sahibi; giriş iade; yeniden oturamaz ve davet edilemez; başladıktan sonra çıkarılamaz', async () => {
    const gid = await ludoGame();
    const host = await mkUser(500); const p2 = await mkUser(500); const p3 = await mkUser(500);
    const room = await mkRoom(host, [p2, p3]);
    const s = await ses.createSession(host, { gameId: gid, mode: 'room', roomId: room, entry: '100' });
    await ses.joinSession(p2, s.id);
    await ses.joinSession(p3, s.id);
    assert.equal(await coins(p2), 400);
    await expectFail(ses.kickPlayer(p3.id, s.id, p2.id), 403);
    await expectFail(ses.kickPlayer(host.id, s.id, host.id), 400);
    const r0 = await rev(s.id);
    const v = await ses.kickPlayer(host.id, s.id, p2.id);
    assert.equal(await coins(p2), 500, 'çıkarılan oyuncunun girişi aynı işlemde iade');
    assert.equal(v.players.length, 2);
    assert.ok(await rev(s.id) > r0);
    await expectFail(ses.kickPlayer(host.id, s.id, p2.id), 404);
    await expectFail(ses.joinSession(p2, s.id), 403);
    assert.equal(await ses.invite(host.id, s.id, [p2.id]), 0, 'çıkarılan oyuncuya davet gitmez');
    const me = await ses.sessionView(s.id, p2.id);
    assert.equal(me.me.kicked, true);
    const led = (await db.query(
      `SELECT type, amount::int AS amount FROM activity_ledger WHERE activity = 'game_center' AND round_id = $1 AND user_id = $2 ORDER BY id`, [s.id, p2.id],
    )).rows;
    assert.deepEqual(led.map((x) => [x.type, x.amount]), [['spend', -100], ['refund', 100]]);
    await ses.startSession(host.id, s.id);
    await expectFail(ses.kickPlayer(host.id, s.id, p3.id), 409);
  });

  test('davetler (oda masası): yalnız oda üyeleri; engel; tekrar yok; ret; kabul = aynı katılım kuralları; süre; başlayınca kapanır', async () => {
    const gid = await ludoGame();
    const host = await mkUser(500); const m1 = await mkUser(500); const m2 = await mkUser(500); const m3 = await mkUser(500);
    const blocked = await mkUser(500); const poor = await mkUser(10); const outsider = await mkUser(500);
    const room = await mkRoom(host, [m1, m2, m3, blocked, poor]);
    await db.query(`INSERT INTO user_blocks(blocker_id, blocked_id) VALUES($1,$2)`, [blocked.id, host.id]);
    const s = await ses.createSession(host, { gameId: gid, mode: 'room', roomId: room, entry: '100' });
    await expectFail(ses.invite(m1.id, s.id, [m2.id]), 403); // masada olmayan davet edemez
    assert.equal(await ses.invite(host.id, s.id, [m1.id, m2.id, outsider.id, blocked.id, host.id, m1.id]), 2);
    assert.equal(await ses.invite(host.id, s.id, [m1.id, m2.id]), 0, 'bekleyen davet varken yenisi yazılmaz');
    assert.equal((await ses.sessionView(s.id)).pendingInvites, 2);
    const mine = await ses.myInvites(m1.id);
    assert.equal(mine.length, 1);
    assert.equal(mine[0].session.id, s.id);
    assert.ok(new Date(mine[0].expiresAt) - Date.now() <= ses.INVITE_TTL_MIN * 60_000 + 1000);
    assert.deepEqual(await ses.myInvites(outsider.id), []);

    // Görme yetkisi: oyuncu, oda üyesi ya da davetli görür; dışarıdaki göremez.
    assert.equal((await ses.sessionRev(s.id, m1.id)).visible, true);
    assert.equal((await ses.sessionRev(s.id, outsider.id)).visible, false);
    assert.equal((await ses.sessionRev(s.id, host.id)).rev, await rev(s.id));

    const inv2 = (await ses.myInvites(m2.id))[0];
    await expectFail(ses.respondInvite(m1, inv2.id, true), 404); // başkasının daveti
    assert.equal(await ses.respondInvite(m2, inv2.id, false), null);
    await expectFail(ses.respondInvite(m2, inv2.id, true), 410);
    const accepted = await ses.respondInvite(m1, mine[0].id, true);
    assert.equal(accepted.me.joined, true);
    assert.equal(await coins(m1), 400, 'davet kabulü de giriş Coin\'ini oturmayla aynı işlemde düşer');

    // Yetersiz bakiye: davet kabulü katılım kurallarını atlatmaz; davet bekler durumda kalır.
    assert.equal(await ses.invite(host.id, s.id, [poor.id, m3.id]), 2);
    const pInv = (await ses.myInvites(poor.id))[0];
    await expectFail(ses.respondInvite(poor, pInv.id, true), 402);
    assert.equal(await coins(poor), 10);
    // Süresi dolan davet.
    await db.query(`UPDATE gc_invites SET expires_at = NOW() - INTERVAL '1 second' WHERE id = $1`, [pInv.id]);
    await expectFail(ses.respondInvite(poor, pInv.id, true), 410);
    await ses.sweep();
    const rows = Object.fromEntries((await inviteRows(s.id)).map((r) => [r.to_user_id, r.status]));
    assert.deepEqual([rows[m1.id], rows[m2.id], rows[poor.id], rows[m3.id]], ['accepted', 'declined', 'expired', 'pending']);
    // Masa başlayınca bekleyen davetler kapanır.
    await ses.startSession(host.id, s.id);
    const after = Object.fromEntries((await inviteRows(s.id)).map((r) => [r.to_user_id, r.status]));
    assert.equal(after[m3.id], 'expired');
    assert.deepEqual(await ses.myInvites(m3.id), []);
    const ev = await eventsOf(s.id);
    assert.ok(ev.includes('invite.sent') && ev.includes('invite.declined'));
  });

  test('davetler (eşleştirme lobisi): yalnız onaylı arkadaşlar', async () => {
    const gid = await mkGame(html5({ playModes: ['lobby'], minPlayers: 2, maxPlayers: 3 }));
    await cat.publish(gid, owner.id);
    const u1 = await mkUser(); const friend = await mkUser(); const pending = await mkUser(); const stranger = await mkUser();
    await db.query(`INSERT INTO friend_requests(requester_id, target_id, status) VALUES($1,$2,'accepted'), ($1,$3,'pending')`, [u1.id, friend.id, pending.id]);
    const s = await ses.quickMatch(u1, { gameId: gid });
    assert.equal(s.status, 'waiting');
    assert.equal(s.capabilities.invite, true);
    assert.equal(s.capabilities.ready, false, 'eşleştirme lobisinde hazır durumu yok (dolunca başlar)');
    await expectFail(ses.kickPlayer(u1.id, s.id, friend.id), 400);
    assert.equal(await ses.invite(u1.id, s.id, [friend.id, pending.id, stranger.id]), 1);
    const inv = (await ses.myInvites(friend.id))[0];
    const v = await ses.respondInvite(friend, inv.id, true);
    assert.equal(v.players.length, 2);
  });

  test('eşzamanlılık: son koltuğa iki davet kabulü → biri oturur, diğeri 409 ve Coin düşmez', async () => {
    const gid = await ludoGame();
    const host = await mkUser(500); const p2 = await mkUser(500); const p3 = await mkUser(500); const a = await mkUser(500); const b = await mkUser(500);
    const room = await mkRoom(host, [p2, p3, a, b]);
    const s = await ses.createSession(host, { gameId: gid, mode: 'room', roomId: room, entry: '100' });
    await ses.joinSession(p2, s.id);
    await ses.joinSession(p3, s.id);
    assert.equal(await ses.invite(host.id, s.id, [a.id, b.id]), 2);
    const ia = (await ses.myInvites(a.id))[0].id; const ib = (await ses.myInvites(b.id))[0].id;
    const res = await Promise.allSettled([ses.respondInvite(a, ia, true), ses.respondInvite(b, ib, true)]);
    const ok = res.filter((r) => r.status === 'fulfilled');
    const bad = res.filter((r) => r.status === 'rejected');
    assert.equal(ok.length, 1);
    assert.equal(bad.length, 1);
    assert.equal(bad[0].reason.status, 409);
    assert.match(bad[0].reason.message, /dolu/);
    assert.equal((await ses.sessionView(s.id)).players.length, 4);
    assert.deepEqual([await coins(a), await coins(b)].sort(), [400, 500]);
  });

  test('bakım modu: yeni oturum/eşleşme/katılım/başlatma kapalı (code maintenance); süren oyun sürer; bakımda geri sayım iptal + iade', async () => {
    const h = await mkGame(html5({ playModes: ['lobby', 'solo'], minPlayers: 1, maxPlayers: 2 }));
    await cat.publish(h, owner.id);
    const u = await mkUser();
    const running = await ses.createSession(u, { gameId: h, mode: 'solo' });
    assert.equal(running.status, 'playing');
    await cat.setMaintenance(h, true, 'sürüm güncellemesi', owner.id);
    const card = (await cat.catalogFor(u.id)).body.games.find((g) => g.id === h);
    assert.equal(card.maintenance, true);
    assert.equal(card.maintenanceNote, 'sürüm güncellemesi');
    const e = await expectFail(ses.createSession(u, { gameId: h, mode: 'solo' }), 409, 'maintenance');
    assert.match(e.message, /sürüm güncellemesi/);
    await expectFail(ses.quickMatch(u, { gameId: h }), 409, 'maintenance');
    assert.equal((await ses.sessionView(running.id)).status, 'playing', 'süren oyun kesilmez');
    await cat.setMaintenance(h, false, 'x', owner.id);
    assert.equal((await cat.catalogFor(u.id)).body.games.find((g) => g.id === h).maintenance, undefined);
    assert.equal((await db.query(`SELECT maintenance_note FROM gc_games WHERE id = $1`, [h])).rows[0].maintenance_note, '');
    await ses.leaveSession(u.id, running.id);

    const gid = await ludoGame();
    const host = await mkUser(500); const p2 = await mkUser(500); const p3 = await mkUser(500);
    const room = await mkRoom(host, [p2, p3]);
    const s = await ses.createSession(host, { gameId: gid, mode: 'room', roomId: room, entry: '100' });
    await ses.joinSession(p2, s.id);
    await cat.setMaintenance(gid, true, '', owner.id);
    await expectFail(ses.joinSession(p3, s.id), 409, 'maintenance');
    await expectFail(ses.startSession(host.id, s.id), 409, 'maintenance');
    await cat.setMaintenance(gid, false, '', owner.id);
    await ses.startSession(host.id, s.id, { countdownSec: 10 });
    await cat.setMaintenance(gid, true, '', owner.id);
    await db.query(`UPDATE gc_sessions SET starts_at = NOW() - INTERVAL '1 second' WHERE id = $1`, [s.id]);
    await ses.sweep();
    const v = await ses.sessionView(s.id);
    assert.equal(v.status, 'cancelled');
    assert.equal(v.cancelReason, 'maintenance');
    assert.equal(await coins(host), 500);
    assert.equal(await coins(p2), 500);
    const audit = (await db.query(`SELECT COUNT(*)::int n FROM gc_events WHERE game_id = $1 AND type = 'admin.maintenance'`, [gid])).rows[0].n;
    assert.equal(audit, 3);
  });

  test('sağlayıcı sözleşmesi: sağlık yoklaması imzası sağlayıcı kitiyle doğrulanır; sonuç kaydedilir; katalog yalnız doğrulanır; harici kimlik tekil', async () => {
    // judgeHealth (saf)
    assert.equal(contract.judgeHealth({ httpStatus: 200, body: { ok: true, apiVersion: '1' } }).status, 'ok');
    assert.equal(contract.judgeHealth({ httpStatus: 200, body: { ok: false } }).status, 'degraded');
    assert.equal(contract.judgeHealth({ httpStatus: 200, body: { ok: true, apiVersion: '2' } }).status, 'degraded');
    assert.equal(contract.judgeHealth({ httpStatus: 302, body: null }).status, 'down');
    assert.equal(contract.judgeHealth({ error: 'x' }).status, 'down');
    assert.equal(contract.tsFresh(1000, 1200), true);
    assert.equal(contract.tsFresh(1000, 1301), false);

    // Sağlık adresi yokken yoklama yapılmaz.
    const p0 = (await db.query(`SELECT * FROM gc_providers WHERE id = 'glt_ext'`)).rows[0];
    assert.equal((await contract.checkHealth(p0)).status, 'unknown');
    await db.query(`UPDATE gc_providers SET health_url = 'https://provider.test.example/health' WHERE id = 'glt_ext'`);
    const p = (await db.query(`SELECT * FROM gc_providers WHERE id = 'glt_ext'`)).rows[0];
    let seen = null;
    const nowMs = 1_800_000_000_000;
    const okFetch = async (url, init) => {
      seen = { url, init };
      return { status: 200, json: async () => ({ ok: true, apiVersion: '1' }) };
    };
    assert.deepEqual(await contract.checkHealth(p, { fetchImpl: okFetch, now: () => nowMs }), { status: 'ok', detail: '' });
    assert.equal(seen.url, 'https://provider.test.example/health');
    assert.equal(seen.init.redirect, 'manual', 'yönlendirme izlenmez');
    assert.equal(seen.init.headers['x-trlive-provider'], 'glt_ext');
    assert.ok(!JSON.stringify(seen.init.headers).includes('gc-lobby-provider-secret'), 'anahtar istekte gitmez');
    assert.equal(kit.verifyHealthRequest('gc-lobby-provider-secret', seen.init.headers, nowMs), true, 'sağlayıcı kiti imzayı doğrular');
    assert.equal(kit.verifyHealthRequest('yanlis-anahtar', seen.init.headers, nowMs), false);
    assert.equal(kit.verifyHealthRequest('gc-lobby-provider-secret', seen.init.headers, nowMs + 301_000), false, 'eski imza reddedilir');
    let row = (await db.query(`SELECT health_status, health_checked_at FROM gc_providers WHERE id = 'glt_ext'`)).rows[0];
    assert.equal(row.health_status, 'ok');
    assert.ok(row.health_checked_at);

    const slow = async (_u, init) => new Promise((_r, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
    const t0 = Date.now();
    assert.equal((await contract.checkHealth(p, { fetchImpl: slow })).status, 'down');
    assert.ok(Date.now() - t0 < contract.HEALTH_TIMEOUT_MS + 1500, 'zaman aşımı sınırlı');
    row = (await db.query(`SELECT health_status, health_detail FROM gc_providers WHERE id = 'glt_ext'`)).rows[0];
    assert.equal(row.health_status, 'down');
    assert.match(row.health_detail, /Zaman aşımı/);
    const saved = process.env.GC_LOBBY_TEST_PROVIDER_KEY;
    delete process.env.GC_LOBBY_TEST_PROVIDER_KEY;
    let called = false;
    assert.equal((await contract.checkHealth(p, { fetchImpl: async () => { called = true; } })).status, 'down');
    assert.equal(called, false, 'anahtar yoksa istek gönderilmez');
    process.env.GC_LOBBY_TEST_PROVIDER_KEY = saved;

    // Katalog doğrulaması: veritabanına hiçbir şey yazılmaz; ekonomi alanları sağlayıcıdan alınmaz.
    const n0 = (await db.query(`SELECT COUNT(*)::int n FROM gc_games`)).rows[0].n;
    const res = contract.validateCatalog('glt_ext', {
      apiVersion: '1',
      games: [
        { externalId: 'g-1', title: 'Bir', entryUrl: 'https://cdn.test.example/g1/', allowedOrigins: ['https://cdn.test.example'], economy: 'pool', entryOptions: [999] },
        { externalId: 'g-1', title: 'Yinelenen', entryUrl: 'https://cdn.test.example/g1/', allowedOrigins: ['https://cdn.test.example'] },
        { externalId: 'bad id!', title: 'Kötü' },
      ],
    });
    assert.equal(res.ok, false);
    assert.equal(res.items[0].draft.economy, 'free');
    assert.equal(res.items[0].draft.external_id, 'g-1');
    assert.match(res.items[1].error, /tekrar/);
    assert.match(res.items[2].error, /externalId/);
    assert.equal(contract.validateCatalog('glt_ext', { apiVersion: '9', games: [] }).ok, false);
    assert.equal(contract.validateCatalog('glt_ext', null).ok, false);
    assert.equal((await db.query(`SELECT COUNT(*)::int n FROM gc_games`)).rows[0].n, n0, 'doğrulama hiçbir oyun yazmaz');

    // Harici oyun kimliği aynı sağlayıcıda tekil.
    const ext = { providerId: 'glt_ext', engine: 'gltext', playModes: ['solo'], entryUrl: 'https://cdn.test.example/a/', allowedOrigins: ['https://cdn.test.example'], externalId: 'same-1' };
    await mkGame(html5(ext));
    await expectFail(mkGame(html5(ext)), 409);
  });

  test('zamanlayıcı yalıtımı: askıya alınan oyuncunun masası diğer masaların iadesini DURDURMAZ; askıdaki hesaba kendi girişi iade edilir', async () => {
    const gid = await mkGame({ ...html5({ providerId: 'glt_ext', playModes: ['lobby'], minPlayers: 2, maxPlayers: 4 }), economy: 'pool',
      entryOptions: [100], resultSource: 'provider_signed' });
    await cat.setCompliance(gid, { approved: true, legalRef: 'r', storeNote: 'n' }, owner.id);
    await cat.publish(gid, owner.id);
    const a = await mkUser(300); const c = await mkUser(300);
    const sa = await ses.quickMatch(a, { gameId: gid, entry: '100' });
    await db.query(`UPDATE gc_sessions SET status = 'cancelled' WHERE id = $1`, [sa.id]); // c ayrı masaya otursun diye geçici
    const sc = await ses.quickMatch(c, { gameId: gid, entry: '100' });
    await db.query(`UPDATE gc_sessions SET status = 'waiting' WHERE id = $1`, [sa.id]);
    assert.notEqual(sa.id, sc.id, 'iki ayrı masa');
    await db.query(`UPDATE gc_sessions SET expires_at = NOW() - interval '1 minute' WHERE id = ANY($1::uuid[])`, [[sa.id, sc.id]]);
    await db.query(`UPDATE users SET account_status = 'banned' WHERE id = $1`, [a.id]);
    assert.equal(await coins(a), 200); assert.equal(await coins(c), 200);
    await ses.sweep(); // eskiden: "Hesap etkin değil." (403) fırlatıyor, iki masa da açık kalıyordu
    const st = Object.fromEntries((await db.query(`SELECT id, status FROM gc_sessions WHERE id = ANY($1::uuid[])`, [[sa.id, sc.id]])).rows.map((r) => [r.id, r.status]));
    assert.equal(st[sc.id], 'cancelled', 'normal oyuncunun masası iptal edildi');
    assert.equal(await coins(c), 300, 'normal oyuncunun girişi iade edildi');
    assert.equal(st[sa.id], 'cancelled', 'askıdaki oyuncunun masası da kapandı');
    assert.equal(await coins(a), 300, 'askıdaki hesaba kendi girişi iade edildi (bakiye dondurulmuş kalır)');
    const audit = (await db.query(`SELECT metadata FROM financial_audit_logs WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`, [a.id])).rows[0];
    assert.equal(audit.metadata.accountStatus, 'banned');
    await db.query(`UPDATE users SET account_status = 'active' WHERE id = $1`, [a.id]);
  });

  test('zamanlayıcı yalıtımı: bir kaydın beklenmeyen hatası yazılır, sıradakiler işlenir (sweep.error olayı)', async () => {
    let calls = 0;
    const boom = async function boomSweep() { calls++; throw new Error('deneme hatası'); };
    ses.onSweep(boom);
    const n0 = Number((await db.query(`SELECT COUNT(*) n FROM gc_events WHERE type = 'sweep.error' AND payload->>'key' = 'boomSweep'`)).rows[0].n);
    await ses.sweep(); // fırlatmaz
    await ses.sweep(); // aynı hata 10 dk içinde ikinci kez olay yazmaz
    assert.equal(calls, 2);
    const n1 = Number((await db.query(`SELECT COUNT(*) n FROM gc_events WHERE type = 'sweep.error' AND payload->>'key' = 'boomSweep'`)).rows[0].n);
    assert.equal(n1 - n0, 1);
    ses.offSweep(boom);
    await db.query(`DELETE FROM gc_events WHERE type = 'sweep.error' AND payload->>'key' = 'boomSweep'`);
  });
});
