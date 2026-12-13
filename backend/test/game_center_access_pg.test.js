// Game Center merkezi görünürlük ve erişim (migration 147) — gerçek PostgreSQL doğrulaması. Yalnız izole test veritabanında.
//
// Kanıtlanan (görev listesindeki numaralarla):
//  1  herkese açık yayınlanmış oyun etkin her hesapta görünür
//  2  en düşük seviye: eşik altı göremez ve başlatamaz
//  3  eşik ve üstü erişir (seviye sunucuda Seviye Merkezi hesabıyla, users satırından)
//  4  seçili kullanıcı: listede olmayan erişemez (liste, ayrıntı, masa, katılma, davet)
//  5  listeye eklenen erişir; listeden çıkarılan yeni oturum / açılış bileti / başlatma alamaz
//  6  taslak / kapalı oyun kullanıcı listesinde yok ve kimliğiyle doğrudan başlatılamaz; yeni oyun gizli başlar
//  7  sağlayıcı sonuçlu oyunda (model B) görünürlük değişikliği sağlayıcının sonucunu bozmaz: açık turun kazancı yazılır,
//     yeni harcama ACCESS_DENIED; tutarı TR Live yeniden hesaplamaz
//  8  TR Live havuzlu oyunda (model A) sonuç ve havuz yalnız sunucuda: sağlayıcı ödül tutarı yazamaz, dağıtımı sunucu yapar
//  9  oyun gizlenince / kapatılınca açık tur finansal olarak yarım kalmaz (iade + sonuç sürer, yeni giriş yok)
// 10  iki ayrı Node süreci aynı anda aynı kararı verir (önbellek yok; değişiklikten hemen sonra ikisi de yeni kararı verir)
// 11  istemcinin gönderdiği seviye / kimlik / rol karar girdisi değildir
// 13  bütün Coin hareketleri tek yazma yolundan (activity_ledger); kullanıcı bakiyesi değişimi defter toplamına eşit
// Ayrıca: politika değişikliği owner işlemidir, sürüm kilidi (409), denetim kaydı, kullanıcı adıyla eşleştirme yok.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const skip = !process.env.DATABASE_URL && 'DATABASE_URL yok';
process.env.JWT_SECRET ||= 'game-center-access-pg-test-secret-0123456789';
process.env.GC_TEST_GCA_KEY = 'gca-test-secret';
const rnd = () => Math.random().toString(36).slice(2, 10);
const LIMITS = { minSpend: 10, maxSpend: 500, maxWinPerRound: 5000, maxMultiplier: 20, maxSessionDebit: 2000, maxDailyDebitPerUser: 3000 };
const HERE = path.dirname(fileURLToPath(import.meta.url));

describe('Game Center erişim politikası (PostgreSQL)', { skip, timeout: 180000 }, () => {
  let db; let cat; let ses; let acc; let direct; let tickets; let core; let lv;
  const users = [];
  const gameIds = [];
  let owner;
  const PROVIDER = 'gca_ext';

  const mkUser = async (coins = 0, exp = 0) => {
    const id = (await db.query(
      `INSERT INTO users(username, display_name, coins, total_sent_coins) VALUES($1,$1,$2,$3) RETURNING id`,
      ['gca_' + rnd(), String(coins), String(exp)],
    )).rows[0].id;
    users.push(id);
    return { id };
  };
  const coins = async (u) => Number((await db.query(`SELECT coins FROM users WHERE id = $1`, [u.id ?? u])).rows[0].coins);
  const policy = (gid, body) => db.tx((c) => acc.setPolicy(c, gid, body, owner.id));
  const mkGame = async (over = {}) => {
    const id = await cat.createGame({
      slug: 'gca-' + rnd(), categoryId: 'casual', title: 'Erişim testi', providerId: 'trlive_html5', engine: 'html5',
      playModes: ['lobby', 'solo'], minPlayers: 1, maxPlayers: 3, entryUrl: 'https://games.test.example/a/index.html',
      allowedOrigins: ['https://games.test.example'], ...over,
    }, owner.id);
    gameIds.push(id);
    return id;
  };
  const publishAll = async (over = {}) => {
    const id = await mkGame(over);
    await cat.publish(id, owner.id);
    await policy(id, { visibilityMode: 'all_users' });
    return id;
  };
  const sees = async (u, gid, ctx = {}) => (await cat.playableGames(u.id, ctx)).some((x) => x.snap.id === gid);
  const expectFail = async (p, status, code) => {
    try { await p; } catch (e) {
      assert.equal(e.status, status, e.message);
      if (code) assert.equal(e.appCode, code, e.message);
      return e;
    }
    assert.fail(`beklenen hata ${status} gelmedi`);
  };
  const ledgerSum = async (u) => Number((await db.query(
    `SELECT COALESCE(SUM(amount), 0)::bigint AS s FROM activity_ledger WHERE user_id = $1`, [u.id],
  )).rows[0].s);
  /** Ayrı bir Node sürecinde (ikinci sunucu süreci yerine) karar: kendi bağlantı havuzu, kendi modül örneği. */
  const decideInChild = (gid, uid) => new Promise((resolve, reject) => {
    const code = `
      const acc = await import(${JSON.stringify(new URL('../src/modules/game_center/access.js', import.meta.url).href)});
      const cat = await import(${JSON.stringify(new URL('../src/modules/game_center/catalog.service.js', import.meta.url).href)});
      const db = await import(${JSON.stringify(new URL('../src/infrastructure/database/database.js', import.meta.url).href)});
      const d = await acc.gameAccess(db.query, process.argv[1], process.argv[2]);
      const listed = (await cat.playableGames(process.argv[2])).some((x) => x.snap.id === process.argv[1]);
      process.stdout.write(JSON.stringify({ ok: d.ok, reason: d.reason ?? null, listed, pid: process.pid }));
      await db.closeDb();`;
    execFile(process.execPath, ['--input-type=module', '-e', code, gid, uid], { env: process.env, timeout: 30000 }, (err, out, errOut) => {
      if (err) reject(new Error(`${err.message}\n${errOut}`)); else resolve(JSON.parse(out));
    });
  });

  before(async () => {
    db = await import('../src/infrastructure/database/database.js');
    cat = await import('../src/modules/game_center/catalog.service.js');
    acc = await import('../src/modules/game_center/access.js');
    ses = await import('../src/modules/game_center/sessions.service.js');
    direct = await import('../src/modules/game_center/direct.service.js');
    tickets = await import('../src/modules/game_center/tickets.js');
    core = await import('../src/modules/game_center/wallet_gateway/core.js');
    lv = await import('../src/modules/users/levels.rules.js');
    owner = await mkUser(0);
    await db.query(
      `INSERT INTO gc_providers(id, name, kind, secret_env, adapter, wallet_enabled, limits)
       VALUES($1, 'Erişim test sağlayıcı', 'external', 'GC_TEST_GCA_KEY', 'native', TRUE, '{"maxDailyDebitPerUser": 100000}')
       ON CONFLICT (id) DO NOTHING`, [PROVIDER],
    );
  });

  after(async () => {
    const ids = users;
    await db.query(`DELETE FROM gc_wallet_tx WHERE provider_id = $1`, [PROVIDER]);
    await db.query(`DELETE FROM gc_invites WHERE session_id IN (SELECT id FROM gc_sessions WHERE game_id = ANY($1::uuid[]))`, [gameIds]);
    await db.query(`DELETE FROM gc_launch_tickets WHERE user_id = ANY($1::uuid[])`, [ids]);
    await db.query(`DELETE FROM gc_events WHERE game_id = ANY($1::uuid[]) OR user_id = ANY($2::uuid[]) OR payload->>'providerId' = $3`, [gameIds, ids, PROVIDER]);
    await db.query(`DELETE FROM gc_session_players WHERE user_id = ANY($1::uuid[])`, [ids]);
    await db.query(`DELETE FROM gc_sessions WHERE game_id = ANY($1::uuid[])`, [gameIds]);
    await db.query(`DELETE FROM gc_favorites WHERE game_id = ANY($1::uuid[])`, [gameIds]);
    await db.query(`DELETE FROM gc_game_access WHERE game_id = ANY($1::uuid[])`, [gameIds]);
    await db.query(`DELETE FROM gc_game_versions WHERE game_id = ANY($1::uuid[])`, [gameIds]);
    await db.query(`DELETE FROM gc_games WHERE id = ANY($1::uuid[])`, [gameIds]);
    await db.query(`DELETE FROM gc_providers WHERE id = $1`, [PROVIDER]);
    await db.query(`DELETE FROM friend_requests WHERE requester_id = ANY($1::uuid[]) OR target_id = ANY($1::uuid[])`, [ids]).catch(() => {});
    for (const t of ['financial_audit_logs', 'activity_ledger', 'wallet_recon_items', 'wallet_recon_baseline']) {
      await db.query(`DELETE FROM ${t} WHERE user_id = ANY($1::uuid[])`, [ids]).catch(() => {});
    }
    await db.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [ids]).catch(() => {});
  });

  test('6 + yeni oyun güvenli varsayılan: taslak gizli; yayınlanınca bile seçili kullanıcı (boş) → kimse görmez; kimlikle başlatılamaz', async () => {
    const u = await mkUser(500);
    const gid = await mkGame();
    const row = (await db.query(`SELECT status, visibility_mode, min_level, access_version FROM gc_games WHERE id = $1`, [gid])).rows[0];
    assert.deepEqual(row, { status: 'draft', visibility_mode: 'selected_users', min_level: 0, access_version: 1 });
    assert.equal(await sees(u, gid), false, 'taslak listede yok');
    await expectFail(ses.createSession(u, { gameId: gid, mode: 'solo' }), 404);
    await cat.publish(gid, owner.id);
    assert.equal(await sees(u, gid), false, 'yayınlandı ama kimse seçilmedi');
    await expectFail(ses.createSession(u, { gameId: gid, mode: 'solo' }), 404);
    await expectFail(ses.quickMatch(u, { gameId: gid }), 404);
    // Herkese açılsa da taslağa / kapalıya döndürülen oyun görünmez.
    await policy(gid, { visibilityMode: 'all_users' });
    assert.equal(await sees(u, gid), true);
    await cat.setStatus(gid, 'disabled', owner.id);
    assert.equal(await sees(u, gid), false, 'kapalı oyun listede yok');
    await expectFail(ses.createSession(u, { gameId: gid, mode: 'solo' }), 404);
    await cat.setStatus(gid, 'draft', owner.id);
    assert.equal(await sees(u, gid), false, 'taslağa dönen oyun listede yok');
    assert.equal((await acc.gameAccess(db.query, gid, u.id)).reason, 'unpublished');
    // Test durumu: yalnız test listesindeki kişi (taslak sürümü), diğerleri yayınlanmış sürümü politika ile görür.
    await db.query(`UPDATE gc_games SET status = 'test', test_user_ids = ARRAY[$2]::uuid[] WHERE id = $1`, [gid, owner.id]);
    assert.equal(await sees(owner, gid), true, 'testçi görür');
    assert.equal(await sees(u, gid), true, 'yayınlanmış sürüm herkese açık politikayla görünür');
    await policy(gid, { visibilityMode: 'selected_users' });
    assert.equal(await sees(u, gid), false);
    assert.equal(await sees(owner, gid), true, 'testçi politika dışında (adıyla seçilmiştir)');
    assert.equal(acc.decide({ status: 'test', test_user_ids: [owner.id], published_version: null }, { id: owner.id, level: 1, active: true }).tester, true);
  });

  test('1 + 2 + 3: herkese açık herkes görür; seviye kuralında eşik altı göremez ve başlatamaz, eşik ve üstü erişir', async () => {
    const gid = await publishAll();
    const low = await mkUser(500, 0);
    const exactExp = lv.expForLevel(5);
    const exact = await mkUser(500, exactExp.toString());
    const high = await mkUser(500, lv.expForLevel(40).toString());
    for (const u of [low, exact, high]) assert.equal(await sees(u, gid), true, '1: herkese açık');
    assert.equal(acc.levelOfRow({ total_sent_coins: exactExp.toString(), level_exp_bonus: 0 }), 5);
    assert.equal(acc.levelOfRow({ total_sent_coins: (exactExp - 1n).toString(), level_exp_bonus: 0 }), 4);

    const r = await policy(gid, { visibilityMode: 'min_level', minLevel: 5 });
    assert.equal(r.changed, true);
    assert.equal(await sees(low, gid), false, '2: eşik altı görmez');
    await expectFail(ses.createSession(low, { gameId: gid, mode: 'solo' }), 404);
    assert.equal((await acc.gameAccess(db.query, gid, low.id)).reason, 'level');
    assert.equal(await sees(exact, gid), true, '3: tam eşik');
    assert.equal(await sees(high, gid), true, '3: eşik üstü');
    const s = await ses.createSession(exact, { gameId: gid, mode: 'solo' });
    assert.ok(s.id);
    // Seviye yönetim farkıyla düşerse yeni oturum açılamaz (seviye her istekte veritabanından).
    await db.query(`UPDATE users SET level_exp_bonus = $2 WHERE id = $1`, [exact.id, (-1n).toString()]);
    assert.equal(await sees(exact, gid), false);
    await expectFail(ses.launch(exact.id, s.id), 403, 'game_access');
    await db.query(`UPDATE users SET level_exp_bonus = 0 WHERE id = $1`, [exact.id]);
    // Askıdaki hesap herkese açık oyunu da görmez.
    await policy(gid, { visibilityMode: 'all_users' });
    await db.query(`UPDATE users SET account_status = 'banned' WHERE id = $1`, [high.id]);
    assert.equal(await sees(high, gid), false);
    await db.query(`UPDATE users SET account_status = 'active' WHERE id = $1`, [high.id]);
  });

  test('4 + 5: seçili kullanıcı — liste dışı erişemez (liste, masa, katılma, davet); eklenen erişir; çıkarılan bilet/başlatma alamaz', async () => {
    const gid = await mkGame({ playModes: ['lobby'], minPlayers: 2, maxPlayers: 3 });
    await cat.publish(gid, owner.id);
    const host = await mkUser(500); const friend = await mkUser(500); const out = await mkUser(500);
    for (const f of [friend, out]) {
      await db.query(`INSERT INTO friend_requests(requester_id, target_id, status) VALUES($1,$2,'accepted')`, [host.id, f.id]);
    }
    assert.equal(await sees(host, gid), false);
    await expectFail(ses.quickMatch(host, { gameId: gid }), 404);
    // Kullanıcı adı ile ekleme yok; olmayan / etkin olmayan kimlik reddedilir.
    await expectFail(policy(gid, { visibilityMode: 'selected_users', addUserIds: ['gca_kullanici'] }), 400);
    const ghost = '00000000-0000-4000-8000-000000000000';
    const e = await expectFail(policy(gid, { visibilityMode: 'selected_users', addUserIds: [ghost] }), 400);
    assert.deepEqual(e.missing, [ghost]);
    const v1 = (await acc.policyView(gid)).version;
    const r = await policy(gid, { visibilityMode: 'selected_users', addUserIds: [host.id, friend.id], expectedVersion: v1 });
    assert.equal(r.added, 2);
    await expectFail(policy(gid, { visibilityMode: 'all_users', expectedVersion: v1 }), 409, 'access_version');
    assert.equal(await sees(host, gid), true, '5: listedeki görür');
    assert.equal(await sees(out, gid), false, '4: liste dışı görmez');
    const s = await ses.quickMatch(host, { gameId: gid });
    assert.equal(s.status, 'waiting');
    // Davet: liste dışına gitmez (gizli oyunun adı bildirimle sızmaz).
    assert.equal(await ses.invite(host.id, s.id, [friend.id, out.id]), 1, 'yalnız erişimi olana davet');
    await expectFail(ses.joinSession(out, s.id), 409); // mevcut katılma kuralı: "Bu oyun şu an açık değil."
    const joined = await ses.joinSession(friend, s.id);
    assert.ok(joined);
    // Listeden çıkarılan masa sahibi masayı başlatamaz.
    await policy(gid, { visibilityMode: 'selected_users', removeUserIds: [host.id] });
    assert.equal(await sees(host, gid), false);
    await expectFail(ses.startSession(host.id, s.id), 403, 'game_access');
    assert.equal((await ses.sessionView(s.id)).status, 'waiting');
    await policy(gid, { visibilityMode: 'selected_users', addUserIds: [host.id] });
    await ses.startSession(host.id, s.id);
    assert.equal((await ses.sessionView(s.id)).status, 'playing');
    assert.ok((await ses.launch(host.id, s.id)).url);
    // Oyun sürerken listeden çıkarılan: yeniden bağlanma / açılış bileti alamaz; listede kalan etkilenmez.
    await policy(gid, { visibilityMode: 'selected_users', removeUserIds: [host.id] });
    await expectFail(ses.launch(host.id, s.id), 403, 'game_access');
    assert.ok((await ses.launch(friend.id, s.id)).url, 'listede kalan oyuncu etkilenmez');
    // Denetim kaydı: kim, ne zaman, önce/sonra (en yeni önce).
    const hist = await acc.policyHistory(gid);
    assert.equal(hist.length, 4);
    assert.equal(hist[0].by, owner.id);
    assert.deepEqual(hist[0].removed, [host.id]);
    assert.deepEqual(hist[1].added, [host.id]);
    assert.ok(hist.every((h) => h.at && Number.isInteger(h.version)));
    assert.deepEqual(hist.map((h) => h.version), [5, 4, 3, 2]);
    // Değişmeyen istek yeni sürüm ve kayıt üretmez.
    const same = await policy(gid, { visibilityMode: 'selected_users' });
    assert.equal(same.changed, false);
    assert.equal((await acc.policyHistory(gid)).length, 4);
  });

  test('11: istemcinin gönderdiği seviye / kimlik / rol karara girmez', async () => {
    const gid = await publishAll();
    await policy(gid, { visibilityMode: 'min_level', minLevel: 50 });
    const u = await mkUser(500);
    const forged = { level: 300, userLevel: 300, userId: owner.id, isAdmin: true, role: 'owner', allowlisted: true, platform: 'android', lang: 'tr' };
    assert.equal(await sees(u, gid, forged), false);
    await expectFail(ses.createSession(u, { gameId: gid, mode: 'solo', ctx: forged }), 404);
    await expectFail(ses.quickMatch(u, { gameId: gid, ctx: forged }), 404);
    // Karar girdisi yalnız users satırıdır: veritabanında seviye yükselince açılır.
    await db.query(`UPDATE users SET total_sent_coins = $2 WHERE id = $1`, [u.id, lv.expForLevel(50).toString()]);
    assert.equal(await sees(u, gid, {}), true);
  });

  test('10: iki ayrı Node süreci aynı kararı verir; değişiklikten hemen sonra ikisi de yeni kararı verir (önbellek yok)', async () => {
    const gid = await publishAll();
    const u = await mkUser(500);
    const [a1, b1] = await Promise.all([decideInChild(gid, u.id), decideInChild(gid, u.id)]);
    assert.notEqual(a1.pid, b1.pid);
    assert.deepEqual([a1.ok, a1.listed], [true, true]);
    assert.deepEqual([b1.ok, b1.listed], [true, true]);
    await policy(gid, { visibilityMode: 'selected_users' });
    const [a2, b2] = await Promise.all([decideInChild(gid, u.id), decideInChild(gid, u.id)]);
    assert.deepEqual({ ok: a2.ok, reason: a2.reason, listed: a2.listed }, { ok: false, reason: 'not_selected', listed: false });
    assert.deepEqual({ ok: b2.ok, reason: b2.reason, listed: b2.listed }, { ok: false, reason: 'not_selected', listed: false });
    assert.equal((await acc.gameAccess(db.query, gid, u.id)).ok, false, 'bu süreç de aynı karar');
    await policy(gid, { visibilityMode: 'selected_users', addUserIds: [u.id] });
    const [a3, b3] = await Promise.all([decideInChild(gid, u.id), decideInChild(gid, u.id)]);
    assert.equal(a3.ok && b3.ok && a3.listed && b3.listed, true);
  });

  test('7 + 9 (model B): gizlenince yeni harcama ACCESS_DENIED; açık turun kazancı ve iadesi yazılır, tutarı sağlayıcı belirler', async () => {
    const gid = await mkGame({ providerId: PROVIDER, playModes: ['direct'], minPlayers: 1, maxPlayers: 1, economy: 'outcome', mechanic: 'chance',
      resultSource: 'provider_signed', outcomeLimits: LIMITS });
    await cat.setCompliance(gid, { approved: true, legalRef: 'test', storeNote: 'test', outcomeAck: true, outcomeNote: 'test değerlendirmesi' }, owner.id);
    await cat.publish(gid, owner.id);
    const u = await mkUser(1000);
    await policy(gid, { visibilityMode: 'selected_users', addUserIds: [u.id] });
    const o = await direct.openDirect(u, { gameId: gid });
    const ex0 = await ses.exchange(decodeURIComponent(o.launch.url.split('#c=')[1]));
    const sid = o.session.id; const pid = tickets.readGameToken(ex0.token).pid;
    const prov = (await db.query(`SELECT * FROM gc_providers WHERE id = $1`, [PROVIDER])).rows[0];
    const ex = (req) => core.execute(prov, req);
    let n = 0; const tid = (p) => `${p}-${rnd()}-${++n}`;
    assert.equal((await ex({ op: 'debit', txId: tid('d'), sessionId: sid, pid, round: 'R1', amount: '100' })).status, 200);
    assert.equal((await ex({ op: 'debit', txId: tid('d'), sessionId: sid, pid, round: 'R2', amount: '50' })).status, 200);
    assert.equal(await coins(u), 850);
    // Oyuncu listeden çıkarıldı (gizlendi): yeni harcama yok, açık turlar kapanır.
    await policy(gid, { visibilityMode: 'selected_users', removeUserIds: [u.id] });
    const d = await ex({ op: 'debit', txId: tid('d'), sessionId: sid, pid, round: 'R3', amount: '100' });
    assert.equal(d.status, 403); assert.equal(d.body.error, 'ACCESS_DENIED');
    const cr = await ex({ op: 'credit', txId: tid('c'), sessionId: sid, pid, round: 'R1', amount: '370', final: true });
    assert.equal(cr.status, 200, JSON.stringify(cr.body));
    assert.equal((await ex({ op: 'refund', txId: tid('rf'), sessionId: sid, round: 'R2' })).status, 200);
    assert.equal(await coins(u), 850 + 370 + 50, 'sağlayıcının bildirdiği kazanç (sınır içinde) aynen; iade tam');
    // Oyun tamamen kapatılınca da (status disabled) açık tur kapanır, yeni harcama yok.
    await policy(gid, { visibilityMode: 'all_users' });
    assert.equal((await ex({ op: 'debit', txId: tid('d'), sessionId: sid, pid, round: 'R4', amount: '20' })).status, 200);
    await cat.setStatus(gid, 'disabled', owner.id);
    const d2 = await ex({ op: 'debit', txId: tid('d'), sessionId: sid, pid, round: 'R5', amount: '20' });
    assert.equal(d2.status, 409); assert.equal(d2.body.error, 'GAME_UNAVAILABLE', 'kapalı oyun: mevcut kural (yayın durumu) erişimden önce reddeder');
    assert.equal((await ex({ op: 'credit', txId: tid('c'), sessionId: sid, pid, round: 'R4', amount: '0', final: true })).status, 200);
    assert.equal(await coins(u), 1270 - 20);
    assert.equal(await coins(u) - 1000, await ledgerSum(u), '13: bakiye değişimi = defter toplamı');
  });

  test('8 + 9 (model A, TR Live havuzu): gizlenince yeni giriş yok; iade ve sonuç sürer; ödül tutarını sağlayıcı yazamaz, havuzu sunucu dağıtır', async () => {
    const gid = await mkGame({ providerId: PROVIDER, playModes: ['direct'], minPlayers: 2, maxPlayers: 3, economy: 'pool', entryOptions: [100],
      resultSource: 'provider_signed', houseFeeBps: 1000, payoutBps: [10000] });
    await cat.setCompliance(gid, { approved: true, legalRef: 'r', storeNote: 'n' }, owner.id);
    await cat.publish(gid, owner.id);
    await policy(gid, { visibilityMode: 'all_users' });
    const a = await mkUser(1000); const b = await mkUser(1000); const c = await mkUser(1000); const late = await mkUser(1000);
    const open = async (u) => {
      const o = await direct.openDirect(u, { gameId: gid });
      const ex = await ses.exchange(decodeURIComponent(o.launch.url.split('#c=')[1]));
      return { sid: o.session.id, pid: tickets.readGameToken(ex.token).pid };
    };
    const A = await open(a); const B = await open(b); const C = await open(c); const L = await open(late);
    let n = 0;
    const op = (body) => direct.providerOp(PROVIDER, { eventId: `gca${rnd()}${++n}`, round: 'P1', ...body });
    await op({ op: 'entry', sessionId: A.sid, pid: A.pid, amount: '100' });
    await op({ op: 'entry', sessionId: B.sid, pid: B.pid, amount: '100' });
    await op({ op: 'entry', sessionId: C.sid, pid: C.pid, amount: '100' });
    // 8: sağlayıcı kazanç tutarı yazan bir işlem gönderemez; sıralama dışı oyuncu reddedilir.
    await expectFail(direct.providerOp(PROVIDER, { op: 'win', eventId: 'gcaw', round: 'P1', sessionId: A.sid, pid: A.pid, amount: '5000' }), 400);
    // Oyun gizlendi (seçili kullanıcı, kimse yok): yeni giriş 403; açık turun iadesi ve sonucu sürer.
    await policy(gid, { visibilityMode: 'selected_users' });
    await expectFail(op({ op: 'entry', sessionId: L.sid, pid: L.pid, amount: '100' }), 403, 'game_access');
    assert.equal(await coins(late), 1000);
    await op({ op: 'refund', sessionId: C.sid, pid: C.pid });
    assert.equal(await coins(c), 1000, 'gizlenen oyunda iade yazılır');
    const st = await op({ op: 'settle', sessionId: A.sid, ranking: [B.pid, A.pid] });
    assert.equal(st.pool, '200'); assert.equal(st.fee, '20');
    assert.equal(await coins(b), 900 + 180, 'havuzu sunucu kuralı dağıtır');
    assert.equal(await coins(a), 900);
    for (const u of [a, b, c, late]) assert.equal(await coins(u) - 1000, await ledgerSum(u), '13: bakiye değişimi = defter toplamı');
  });

  test('13: Game Center ve geçit kodunda kullanıcı bakiyesine doğrudan yazan SQL yok (tek yol activity_coins.applyOn)', () => {
    const root = path.join(HERE, '../src/modules/game_center');
    const files = [];
    const walk = (d) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p); else if (e.name.endsWith('.js')) files.push(p);
      }
    };
    walk(root);
    assert.ok(files.length > 10);
    const bad = files.filter((f) => /UPDATE\s+users\s+SET[^;`]*\bcoins\b/i.test(readFileSync(f, 'utf8')));
    assert.deepEqual(bad, []);
    const access = readFileSync(path.join(root, 'access.js'), 'utf8');
    assert.equal(/applyOn|activity_ledger|INSERT INTO users/.test(access), false, 'erişim modülü Coin ya da hesap yazmaz');
  });
});
