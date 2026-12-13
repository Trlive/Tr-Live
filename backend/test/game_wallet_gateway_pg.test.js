// Ortak Coin geçidi (Seamless Wallet, migration 146) — gerçek PostgreSQL doğrulaması. Yalnız izole test veritabanında koşar.
//
// Kanıtlanan: Coin yalnız activity_coins.applyOn ile hareket eder (her işlem activity_ledger + financial_audit_logs'ta);
// aynı txId tekrarında Coin ikinci kez işlenmez, farklı içerikte 409 + güvenlik olayı; eşzamanlı harcamada bakiye eksiye
// düşmez; harcamadan önce gelen geri alma (mezar taşı) sonradan gelen harcamayı engeller; aynı harcama iki kez iade edilmez
// (geri alma, tur iadesi, owner telafisi aynı defter kimliğini kullanır); sınırlar sunucuda; askıdaki hesap harcayamaz ama
// açık turun kazancı/iadesi yazılır; iki sağlayıcı birbirinin oturumuna dokunamaz; havuzlu oyunda sağlayıcı tutar bildiremez;
// iç mutabakat + sağlayıcı raporu karşılaştırması; geçit kapalıyken yeni harcama yok ama açık tur kapanır; HTTP imza/zaman.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const skip = !process.env.DATABASE_URL && 'DATABASE_URL yok';
process.env.JWT_SECRET ||= 'game-wallet-gateway-test-secret-0123456789';
process.env.GC_TEST_GW_KEY = 'gw-test-secret-current';
process.env.GC_TEST_GW_KEY_NEXT = 'gw-test-secret-next';
process.env.GC_TEST_GW2_KEY = 'gw-test-secret-two';
const rnd = () => Math.random().toString(36).slice(2, 10);
const LIMITS = { minSpend: 10, maxSpend: 500, maxWinPerRound: 5000, maxMultiplier: 20, maxSessionDebit: 2000, maxDailyDebitPerUser: 3000 };

describe('Ortak Coin geçidi PostgreSQL', { skip, timeout: 180000 }, () => {
  let db; let cat; let ses; let tickets; let direct; let core; let recon; let native; let acc;
  const users = [];
  const gameIds = [];
  const PROVIDERS = ['gwt_ext', 'gwt_ext2'];
  let owner;
  let gA; let gB;

  const mkUser = async (coins) => {
    const id = (await db.query(`INSERT INTO users(username, display_name, coins) VALUES($1,$1,$2) RETURNING id`, ['gw_' + rnd(), String(coins)])).rows[0].id;
    users.push(id);
    return { id };
  };
  const coins = async (u) => Number((await db.query(`SELECT coins FROM users WHERE id = $1`, [u.id ?? u])).rows[0].coins);
  const prov = async (id) => (await db.query(`SELECT * FROM gc_providers WHERE id = $1`, [id])).rows[0];
  const mkOutcome = async (providerId, over = {}) => {
    const id = await cat.createGame({
      slug: 'gwt-' + rnd(), categoryId: 'casual', title: 'Geçit test oyunu', providerId, engine: 'html5', playModes: ['direct'],
      minPlayers: 1, maxPlayers: 1, entryUrl: 'https://games.test.example/w/index.html', allowedOrigins: ['https://games.test.example'],
      economy: 'outcome', mechanic: 'chance', resultSource: 'provider_signed', outcomeLimits: LIMITS, ...over,
    }, owner.id);
    gameIds.push(id);
    await everyone(id);
    return id;
  };
  // v2.177: yeni oyun güvenli varsayılanla gizli başlar (selected_users). Bu dosyanın senaryoları herkese açık
  // oyun varsayar; bu yüzden görünürlük gerçek owner işlemiyle (access.setPolicy) açıkça 'all_users' yapılır.
  const everyone = (gid) => db.tx((c) => acc.setPolicy(c, gid, { visibilityMode: 'all_users' }, owner.id));
  const approve = (gid, outcomeAck = true) => cat.setCompliance(gid, {
    approved: true, legalRef: 'test görüşü', storeNote: 'test', ...(outcomeAck ? { outcomeAck: true, outcomeNote: 'test değerlendirmesi' } : {}),
  }, owner.id);
  const open = async (u, gid) => {
    const o = await direct.openDirect(u, { gameId: gid });
    const ex = await ses.exchange(decodeURIComponent(o.launch.url.split('#c=')[1]));
    return { sid: o.session.id, pid: tickets.readGameToken(ex.token).pid };
  };
  let seq = 0;
  const tid = (p = 't') => `${p}-${Date.now().toString(36)}-${++seq}`;
  // Sağlayıcı satırı her çağrıda yeniden okunur (wallet_enabled / limits değişiklikleri görülsün).
  const ex = async (providerId, req) => core.execute(await prov(providerId), req);
  const ledgerOf = async (txId) => (await db.query(
    `SELECT user_id, type, amount::int AS amount, metadata FROM activity_ledger WHERE activity = 'game_center' AND tx_id = $1`, [txId],
  )).rows;

  before(async () => {
    db = await import('../src/infrastructure/database/database.js');
    cat = await import('../src/modules/game_center/catalog.service.js');
    acc = await import('../src/modules/game_center/access.js');
    ses = await import('../src/modules/game_center/sessions.service.js');
    tickets = await import('../src/modules/game_center/tickets.js');
    direct = await import('../src/modules/game_center/direct.service.js');
    core = await import('../src/modules/game_center/wallet_gateway/core.js');
    recon = await import('../src/modules/game_center/wallet_gateway/reconcile.js');
    native = await import('../src/modules/game_center/wallet_gateway/adapters/native.js');
    owner = await mkUser(0);
    await db.query(
      `INSERT INTO gc_providers(id, name, kind, secret_env, secret_env_next, adapter, wallet_enabled, limits)
       VALUES('gwt_ext', 'Geçit test 1', 'external', 'GC_TEST_GW_KEY', 'GC_TEST_GW_KEY_NEXT', 'native', TRUE, '{"maxDailyDebitPerUser": 100000}'),
             ('gwt_ext2', 'Geçit test 2', 'external', 'GC_TEST_GW2_KEY', NULL, 'native', TRUE, '{}')
       ON CONFLICT (id) DO NOTHING`,
    );
    gA = await mkOutcome('gwt_ext');
    await approve(gA);
    await cat.publish(gA, owner.id);
    gB = await mkOutcome('gwt_ext2');
    await approve(gB);
    await cat.publish(gB, owner.id);
  });

  after(async () => {
    const ids = users;
    await db.query(`DELETE FROM gc_wallet_tx WHERE provider_id = ANY($1::text[])`, [PROVIDERS]);
    await db.query(`DELETE FROM gc_launch_tickets WHERE user_id = ANY($1::uuid[])`, [ids]);
    await db.query(`DELETE FROM gc_events WHERE game_id = ANY($1::uuid[]) OR user_id = ANY($2::uuid[]) OR payload->>'providerId' = ANY($3::text[])`, [gameIds, ids, PROVIDERS]);
    await db.query(`DELETE FROM gc_session_players WHERE user_id = ANY($1::uuid[])`, [ids]);
    await db.query(`DELETE FROM gc_sessions WHERE game_id = ANY($1::uuid[])`, [gameIds]);
    await db.query(`DELETE FROM gc_favorites WHERE game_id = ANY($1::uuid[])`, [gameIds]);
    await db.query(`DELETE FROM gc_game_versions WHERE game_id = ANY($1::uuid[])`, [gameIds]);
    await db.query(`DELETE FROM gc_games WHERE id = ANY($1::uuid[])`, [gameIds]);
    await db.query(`DELETE FROM gc_providers WHERE id = ANY($1::text[])`, [PROVIDERS]);
    for (const t of ['financial_audit_logs', 'activity_ledger', 'wallet_recon_items', 'wallet_recon_baseline']) {
      await db.query(`DELETE FROM ${t} WHERE user_id = ANY($1::uuid[])`, [ids]).catch(() => {});
    }
    await db.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [ids]).catch(() => {});
  });

  test('yayın kapısı: ayrı onay (outcomeAck) ve eksiksiz sınırlar olmadan sağlayıcı sonuçlu oyun yayınlanmaz; geçit kapalıysa oyun açılmaz', async () => {
    const noAck = await mkOutcome('gwt_ext');
    await approve(noAck, false);
    const e1 = await cat.publish(noAck, owner.id).then(() => null, (e) => e);
    assert.equal(e1?.status, 409);
    assert.ok(e1.errors.some((x) => /ayrı değerlendirme onayı/.test(x)), e1.errors.join(' | '));
    const noLimits = await mkOutcome('gwt_ext', { outcomeLimits: { minSpend: 10 } });
    await approve(noLimits);
    const e2 = await cat.publish(noLimits, owner.id).then(() => null, (e) => e);
    assert.ok(e2?.errors.some((x) => /Tur sınırları eksik/.test(x)));
    const lobby = await mkOutcome('gwt_ext', { playModes: ['lobby'], minPlayers: 2, maxPlayers: 2 });
    await approve(lobby);
    const e3 = await cat.publish(lobby, owner.id).then(() => null, (e) => e);
    assert.ok(e3?.errors.some((x) => /yalnız masasız/.test(x)));
    const card = (await cat.adminGame(gA));
    assert.equal(card.economy, 'outcome');

    await db.query(`UPDATE gc_providers SET wallet_enabled = FALSE WHERE id = 'gwt_ext2'`);
    const u = await mkUser(100);
    const e4 = await direct.openDirect(u, { gameId: gB }).then(() => null, (e) => e);
    assert.equal(e4?.status, 409);
    assert.equal(e4.appCode, 'wallet_disabled');
    await db.query(`UPDATE gc_providers SET wallet_enabled = TRUE WHERE id = 'gwt_ext2'`);
    assert.equal(await coins(u), 100);
  });

  test('harcama + kazanç: tek Coin yolu (defter + denetim kaydı), bakiye, durum sorgusu, tekrar ve çakışan tekrar', async () => {
    const u = await mkUser(1000);
    const A = await open(u, gA);
    assert.equal(await coins(u), 1000, 'açılışta Coin hareketi yok');
    const bal = await core.balance(await prov('gwt_ext'), { sessionId: A.sid, pid: A.pid });
    assert.equal(bal.balance, '1000'); assert.equal(bal.economy, 'outcome'); assert.equal(bal.active, true);

    const t1 = tid('d');
    const d1 = await ex('gwt_ext', { op: 'debit', txId: t1, sessionId: A.sid, pid: A.pid, round: 'R1', amount: '100' });
    assert.equal(d1.status, 200, JSON.stringify(d1.body));
    assert.equal(d1.body.balance, '900');
    assert.equal(await coins(u), 900);
    const l1 = await ledgerOf(`gw:gwt_ext:${t1}`);
    assert.equal(l1.length, 1); assert.equal(l1[0].amount, -100); assert.equal(l1[0].type, 'spend'); assert.equal(l1[0].metadata.kind, 'outcome_debit');
    const audit = (await db.query(`SELECT action FROM financial_audit_logs WHERE user_id = $1 ORDER BY created_at`, [u.id])).rows.map((r) => r.action);
    assert.deepEqual(audit, ['activity_spend']);

    // Aynı istek tekrar: ilk yanıt + duplicate, Coin yeniden işlenmez.
    const dup = await ex('gwt_ext', { op: 'debit', txId: t1, sessionId: A.sid, pid: A.pid, round: 'R1', amount: '100' });
    assert.equal(dup.status, 200); assert.equal(dup.body.duplicate, true); assert.equal(dup.body.balance, '900');
    assert.equal(await coins(u), 900);
    // Aynı txId farklı tutarla: sessiz tekrar değil → 409 + güvenlik olayı, Coin yok.
    const cf = await ex('gwt_ext', { op: 'debit', txId: t1, sessionId: A.sid, pid: A.pid, round: 'R1', amount: '200' });
    assert.equal(cf.status, 409); assert.equal(cf.body.error, 'TX_CONFLICT');
    assert.equal(await coins(u), 900);
    const sec = (await db.query(`SELECT COUNT(*)::int n FROM gc_events WHERE source = 'security' AND type = 'wallet.tx_conflict' AND payload->>'txId' = $1`, [t1])).rows[0].n;
    assert.equal(sec, 1);

    const c1 = tid('c');
    const cr = await ex('gwt_ext', { op: 'credit', txId: c1, sessionId: A.sid, pid: A.pid, round: 'R1', amount: '300', final: true });
    assert.equal(cr.status, 200, JSON.stringify(cr.body)); assert.equal(cr.body.closed, true);
    assert.equal(await coins(u), 1200);
    // Kapanmış tura harcama ve kazanç yazılamaz; ret kaydedilir, aynı txId aynı reddi alır.
    const late = tid('d');
    const r1 = await ex('gwt_ext', { op: 'debit', txId: late, sessionId: A.sid, pid: A.pid, round: 'R1', amount: '50' });
    assert.equal(r1.status, 409); assert.equal(r1.body.error, 'ROUND_CLOSED');
    const r1b = await ex('gwt_ext', { op: 'debit', txId: late, sessionId: A.sid, pid: A.pid, round: 'R1', amount: '50' });
    assert.equal(r1b.status, 409); assert.equal(r1b.body.duplicate, true);
    const r2 = await ex('gwt_ext', { op: 'credit', txId: tid('c'), sessionId: A.sid, pid: A.pid, round: 'R1', amount: '10' });
    assert.equal(r2.body.error, 'ROUND_CLOSED');
    assert.equal(await coins(u), 1200);

    const st = await core.status(await prov('gwt_ext'), { txId: t1 });
    assert.equal(st.found, true); assert.equal(st.applied, true); assert.equal(st.op, 'debit'); assert.equal(st.amount, '-100');
    const st2 = await core.status(await prov('gwt_ext'), { txId: late });
    assert.equal(st2.applied, false); assert.equal(st2.httpStatus, 409);
    assert.equal((await core.status(await prov('gwt_ext'), { txId: 'yok-boyle-bir-islem' })).found, false);
    // Başka sağlayıcının aynı txId'si ayrı işlemdir; ama bu sağlayıcının oturumuna dokunamaz.
    const foreign = await ex('gwt_ext2', { op: 'debit', txId: t1, sessionId: A.sid, pid: A.pid, round: 'R9', amount: '100' });
    assert.equal(foreign.status, 403); assert.equal(foreign.body.error, 'FORBIDDEN');
    assert.equal(await coins(u), 1200);
  });

  test('eşzamanlı: farklı txId\'li harcamalar bakiyeyi eksiye düşürmez; aynı txId eşzamanlı 5 kez → tek harcama', async () => {
    const u = await mkUser(250);
    const A = await open(u, gA);
    const r = await Promise.all([1, 2, 3, 4, 5].map((i) => ex('gwt_ext', { op: 'debit', txId: tid('par'), sessionId: A.sid, pid: A.pid, round: `P${i}`, amount: '100' })));
    assert.equal(r.filter((x) => x.status === 200).length, 2, JSON.stringify(r.map((x) => x.body.error ?? 'ok')));
    assert.ok(r.filter((x) => x.status !== 200).every((x) => x.status === 402 && x.body.error === 'INSUFFICIENT_FUNDS'));
    assert.equal(await coins(u), 50);

    const v = await mkUser(500);
    const V = await open(v, gA);
    const same = tid('same');
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => ex('gwt_ext', { op: 'debit', txId: same, sessionId: V.sid, pid: V.pid, round: 'S1', amount: '100' })));
    assert.ok(rs.every((x) => x.status === 200));
    assert.equal(rs.filter((x) => x.body.duplicate).length, 4);
    assert.equal(await coins(v), 400);
    assert.equal((await ledgerOf(`gw:gwt_ext:${same}`)).length, 1);
  });

  test('geri alma: harcamadan önce gelen geri alma harcamayı engeller; aynı harcama iki kez iade edilmez; kazançlı tur geri alınamaz', async () => {
    const u = await mkUser(1000);
    const A = await open(u, gA);
    // Mezar taşı: rollback önce geldi.
    const early = tid('d');
    const rb0 = await ex('gwt_ext', { op: 'rollback', txId: tid('rb'), refTxId: early, sessionId: A.sid, round: 'G1' });
    assert.equal(rb0.status, 200); assert.equal(rb0.body.tombstone, true);
    const d0 = await ex('gwt_ext', { op: 'debit', txId: early, sessionId: A.sid, pid: A.pid, round: 'G1', amount: '100' });
    assert.equal(d0.status, 409); assert.equal(d0.body.error, 'ROLLED_BACK');
    assert.equal(await coins(u), 1000);

    const d1 = tid('d');
    await ex('gwt_ext', { op: 'debit', txId: d1, sessionId: A.sid, pid: A.pid, round: 'G2', amount: '200' });
    assert.equal(await coins(u), 800);
    const rb1 = await ex('gwt_ext', { op: 'rollback', txId: tid('rb'), refTxId: d1 });
    assert.equal(rb1.status, 200, JSON.stringify(rb1.body)); assert.equal(rb1.body.refunded, '200');
    assert.equal(await coins(u), 1000);
    const rb2 = await ex('gwt_ext', { op: 'rollback', txId: tid('rb'), refTxId: d1 });
    assert.equal(rb2.status, 200); assert.equal(rb2.body.already, true);
    assert.equal(await coins(u), 1000, 'ikinci geri alma Coin yazmaz');
    // Tur iadesi de aynı harcamayı ikinci kez iade etmez.
    const rf = await ex('gwt_ext', { op: 'refund', txId: tid('rf'), sessionId: A.sid, round: 'G2' });
    assert.equal(rf.status, 200); assert.equal(rf.body.refunded, '0');
    assert.equal(await coins(u), 1000);
    assert.equal((await ledgerOf(`gw:gwt_ext:${d1}:refund`)).length, 1);
    // Başvurulan işlem kimliğinin oturumu/turu uyuşmuyor.
    const d2 = tid('d');
    await ex('gwt_ext', { op: 'debit', txId: d2, sessionId: A.sid, pid: A.pid, round: 'G3', amount: '100' });
    const mm = await ex('gwt_ext', { op: 'rollback', txId: tid('rb'), refTxId: d2, round: 'G9' });
    assert.equal(mm.status, 409); assert.equal(mm.body.error, 'REF_MISMATCH');
    // Kazanç yazılmış (kapanmamış) turun harcaması geri alınamaz.
    await ex('gwt_ext', { op: 'credit', txId: tid('c'), sessionId: A.sid, pid: A.pid, round: 'G3', amount: '150', final: false });
    assert.equal(await coins(u), 1050);
    const rb3 = await ex('gwt_ext', { op: 'rollback', txId: tid('rb'), refTxId: d2 });
    assert.equal(rb3.status, 409); assert.equal(rb3.body.error, 'ROUND_HAS_WIN');
    const rf3 = await ex('gwt_ext', { op: 'refund', txId: tid('rf'), sessionId: A.sid, round: 'G3' });
    assert.equal(rf3.body.error, 'ROUND_HAS_WIN');
    const dx = await ex('gwt_ext', { op: 'debit', txId: tid('d'), sessionId: A.sid, pid: A.pid, round: 'G3', amount: '100' });
    assert.equal(dx.body.error, 'ROUND_HAS_WIN', 'kazançlı tura yeni harcama eklenemez');
    // Yalnız harcama geri alınır.
    const cTx = tid('c');
    await ex('gwt_ext', { op: 'debit', txId: tid('d'), sessionId: A.sid, pid: A.pid, round: 'G4', amount: '100' });
    await ex('gwt_ext', { op: 'credit', txId: cTx, sessionId: A.sid, pid: A.pid, round: 'G4', amount: '50', final: false });
    const nr = await ex('gwt_ext', { op: 'rollback', txId: tid('rb'), refTxId: cTx });
    assert.equal(nr.body.error, 'NOT_REVERSIBLE');
    // Uygulanmamış (reddedilmiş) harcamanın geri alınması Coin yazmaz.
    const rej = tid('d');
    await ex('gwt_ext', { op: 'debit', txId: rej, sessionId: A.sid, pid: A.pid, round: 'G5', amount: '5' }); // SPEND_TOO_LOW
    const nr2 = await ex('gwt_ext', { op: 'rollback', txId: tid('rb'), refTxId: rej });
    assert.equal(nr2.status, 200); assert.equal(nr2.body.noop, true);
    assert.equal(await coins(u), 1000 - 100 + 150 - 100 + 50);
  });

  test('sınırlar sunucuda: tek harcama alt/üst, oturum, günlük, sağlayıcı günlük, tur kazancı ve katı, harcamasız kazanç', async () => {
    const u = await mkUser(10000);
    const A = await open(u, gA);
    const d = (round, amount) => ex('gwt_ext', { op: 'debit', txId: tid('d'), sessionId: A.sid, pid: A.pid, round, amount: String(amount) });
    assert.equal((await d('L1', 5)).body.error, 'SPEND_TOO_LOW');
    assert.equal((await d('L1', 501)).body.error, 'SPEND_TOO_HIGH');
    assert.equal((await d('L1', 500)).status, 200);
    // Kazanç: tur kazancı ≤ min(harcama × 20, 5000).
    const w = await ex('gwt_ext', { op: 'credit', txId: tid('c'), sessionId: A.sid, pid: A.pid, round: 'L1', amount: '5001', final: false });
    assert.equal(w.status, 422); assert.equal(w.body.error, 'WIN_LIMIT');
    assert.equal((await ex('gwt_ext', { op: 'credit', txId: tid('c'), sessionId: A.sid, pid: A.pid, round: 'L1', amount: '3000', final: false })).status, 200);
    assert.equal((await ex('gwt_ext', { op: 'credit', txId: tid('c'), sessionId: A.sid, pid: A.pid, round: 'L1', amount: '2001', final: false })).body.error, 'WIN_LIMIT', 'turdaki toplam kazanç');
    assert.equal((await ex('gwt_ext', { op: 'credit', txId: tid('c'), sessionId: A.sid, pid: A.pid, round: 'L1', amount: '2000', final: true })).status, 200);
    const small = await d('L2', 10);
    assert.equal(small.status, 200);
    assert.equal((await ex('gwt_ext', { op: 'credit', txId: tid('c'), sessionId: A.sid, pid: A.pid, round: 'L2', amount: '201' })).body.error, 'WIN_LIMIT', '10 × 20 = 200');
    assert.equal((await ex('gwt_ext', { op: 'credit', txId: tid('c'), sessionId: A.sid, pid: A.pid, round: 'L-yok', amount: '10' })).body.error, 'NO_SPEND');
    // Oturum sınırı 2000: 500 + 10 harcandı → 1490 daha.
    for (const r of ['L3', 'L4']) assert.equal((await d(r, 500)).status, 200);
    assert.equal((await d('L5', 491)).body.error, 'SESSION_LIMIT');
    assert.equal((await d('L5', 490)).status, 200);
    // Yeni ziyaret oturumu (eski oturum kapandı) → günlük sınır 3000 sürer.
    await ses.leaveSession(u.id, A.sid);
    const B = await open(u, gA);
    assert.notEqual(B.sid, A.sid);
    assert.equal((await ex('gwt_ext', { op: 'debit', txId: tid('d'), sessionId: B.sid, pid: B.pid, round: 'L6', amount: '500' })).status, 200);
    assert.equal((await ex('gwt_ext', { op: 'debit', txId: tid('d'), sessionId: B.sid, pid: B.pid, round: 'L7', amount: '500' })).status, 200);
    assert.equal((await ex('gwt_ext', { op: 'debit', txId: tid('d'), sessionId: B.sid, pid: B.pid, round: 'L8', amount: '1' })).body.error, 'SPEND_TOO_LOW');
    assert.equal((await ex('gwt_ext', { op: 'debit', txId: tid('d'), sessionId: B.sid, pid: B.pid, round: 'L8', amount: '10' })).body.error, 'DAILY_LIMIT');
    // Sağlayıcı günlük sınırı (bütün oyunlar): 100000 → 2500'e düşür.
    await db.query(`UPDATE gc_providers SET limits = '{"maxDailyDebitPerUser": 3500}' WHERE id = 'gwt_ext'`);
    const v = await mkUser(10000);
    const V = await open(v, gA);
    const gA2 = await mkOutcome('gwt_ext');
    await approve(gA2);
    await cat.publish(gA2, owner.id);
    const V2 = await open(v, gA2);
    for (let i = 0; i < 4; i++) assert.equal((await ex('gwt_ext', { op: 'debit', txId: tid('d'), sessionId: V.sid, pid: V.pid, round: `Q${i}`, amount: '500' })).status, 200);
    for (let i = 0; i < 3; i++) assert.equal((await ex('gwt_ext', { op: 'debit', txId: tid('d'), sessionId: V2.sid, pid: V2.pid, round: `Q${i}`, amount: '500' })).status, 200);
    const pd = await ex('gwt_ext', { op: 'debit', txId: tid('d'), sessionId: V2.sid, pid: V2.pid, round: 'Q9', amount: '10' });
    assert.equal(pd.body.error, 'PROVIDER_DAILY_LIMIT');
    await db.query(`UPDATE gc_providers SET limits = '{"maxDailyDebitPerUser": 100000}' WHERE id = 'gwt_ext'`);
    // Bakımdaki oyun yeni harcama almaz.
    await db.query(`UPDATE gc_games SET maintenance = TRUE WHERE id = $1`, [gA2]);
    const mt = await ex('gwt_ext', { op: 'debit', txId: tid('d'), sessionId: V2.sid, pid: V2.pid, round: 'Q8', amount: '10' });
    assert.equal(mt.body.error, 'GAME_MAINTENANCE');
    await db.query(`UPDATE gc_games SET maintenance = FALSE WHERE id = $1`, [gA2]);
  });

  test('askıdaki hesap ve kapanmış oturum: yeni harcama yok; açık turun kazancı ve iadesi yazılır (denetim kaydında hesap durumu)', async () => {
    const u = await mkUser(1000);
    const A = await open(u, gA);
    await ex('gwt_ext', { op: 'debit', txId: tid('d'), sessionId: A.sid, pid: A.pid, round: 'B1', amount: '100' });
    await ex('gwt_ext', { op: 'debit', txId: tid('d'), sessionId: A.sid, pid: A.pid, round: 'B2', amount: '100' });
    await db.query(`UPDATE users SET account_status = 'banned' WHERE id = $1`, [u.id]);
    const d = await ex('gwt_ext', { op: 'debit', txId: tid('d'), sessionId: A.sid, pid: A.pid, round: 'B3', amount: '100' });
    assert.equal(d.status, 403); assert.equal(d.body.error, 'ACCOUNT_INACTIVE');
    const c = await ex('gwt_ext', { op: 'credit', txId: tid('c'), sessionId: A.sid, pid: A.pid, round: 'B1', amount: '250' });
    assert.equal(c.status, 200, JSON.stringify(c.body));
    const rf = await ex('gwt_ext', { op: 'refund', txId: tid('rf'), sessionId: A.sid, round: 'B2' });
    assert.equal(rf.status, 200); assert.equal(rf.body.refunded, '100');
    assert.equal(await coins(u), 1000 - 200 + 250 + 100);
    const st = (await db.query(
      `SELECT action, metadata->>'accountStatus' AS s FROM financial_audit_logs WHERE user_id = $1 AND action <> 'activity_spend' ORDER BY created_at`, [u.id],
    )).rows;
    assert.ok(st.length === 2 && st.every((r) => r.s === 'banned'), JSON.stringify(st));
    assert.equal((await core.balance(await prov('gwt_ext'), { sessionId: A.sid, pid: A.pid })).active, false);
    await db.query(`UPDATE users SET account_status = 'active' WHERE id = $1`, [u.id]);

    // Süresi dolmuş oturum: yeni harcama yok, açık turun kazancı yazılır.
    await ex('gwt_ext', { op: 'debit', txId: tid('d'), sessionId: A.sid, pid: A.pid, round: 'B4', amount: '100' });
    await db.query(`UPDATE gc_sessions SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`, [A.sid]);
    assert.equal((await ex('gwt_ext', { op: 'debit', txId: tid('d'), sessionId: A.sid, pid: A.pid, round: 'B5', amount: '100' })).body.error, 'SESSION_CLOSED');
    assert.equal((await ex('gwt_ext', { op: 'credit', txId: tid('c'), sessionId: A.sid, pid: A.pid, round: 'B4', amount: '120' })).status, 200);
    // Turu başka oturum (başka oyuncu) kullanamaz.
    const v = await mkUser(1000);
    const V = await open(v, gA);
    await ex('gwt_ext', { op: 'debit', txId: tid('d'), sessionId: V.sid, pid: V.pid, round: 'B6', amount: '100' });
    const B = await open(await mkUser(1000), gA);
    assert.equal((await ex('gwt_ext', { op: 'debit', txId: tid('d'), sessionId: B.sid, pid: B.pid, round: 'B6', amount: '100' })).body.error, 'ROUND_MISMATCH');
    assert.equal((await ex('gwt_ext', { op: 'credit', txId: tid('c'), sessionId: B.sid, pid: B.pid, round: 'B6', amount: '100' })).body.error, 'ROUND_MISMATCH');
    // Başka oturumun pid'i.
    assert.equal((await ex('gwt_ext', { op: 'debit', txId: tid('d'), sessionId: B.sid, pid: V.pid, round: 'B7', amount: '100' })).body.error, 'PLAYER_NOT_FOUND');
  });

  test('iki sağlayıcı aynı oyuncuyla eşzamanlı: her harcama tek kez, bakiye tutarlı, sağlayıcılar birbirinin turuna karışmaz', async () => {
    const u = await mkUser(1000);
    const A = await open(u, gA);
    const B = await open(u, gB);
    const jobs = [];
    for (let i = 0; i < 6; i++) {
      jobs.push(ex('gwt_ext', { op: 'debit', txId: `x-${i}-${rnd()}`, sessionId: A.sid, pid: A.pid, round: `M${i}`, amount: '100' }));
      jobs.push(ex('gwt_ext2', { op: 'debit', txId: `x-${i}-${rnd()}`, sessionId: B.sid, pid: B.pid, round: `M${i}`, amount: '100' }));
    }
    const r = await Promise.all(jobs);
    const ok = r.filter((x) => x.status === 200).length;
    assert.equal(ok, 10, JSON.stringify(r.map((x) => x.body.error ?? 'ok')));
    assert.ok(r.filter((x) => x.status !== 200).every((x) => x.body.error === 'INSUFFICIENT_FUNDS'));
    assert.equal(await coins(u), 0);
    const led = (await db.query(
      `SELECT COALESCE(SUM(amount), 0)::int s FROM activity_ledger WHERE activity = 'game_center' AND user_id = $1`, [u.id],
    )).rows[0].s;
    assert.equal(led, -1000);
    // gwt_ext2, gwt_ext'in açık turunu kapatamaz / iade edemez.
    assert.equal((await ex('gwt_ext2', { op: 'refund', txId: tid('rf'), sessionId: A.sid, round: 'M0' })).body.error, 'FORBIDDEN');
    // Aynı tur adı iki sağlayıcıda ayrı turdur: gwt_ext2'nin M0 kazancı gwt_ext'in M0 turuna yazılmaz.
    const won = r.findIndex((x, i) => i % 2 === 1 && x.status === 200);
    const round = `M${Math.floor(won / 2)}`;
    assert.equal((await ex('gwt_ext2', { op: 'credit', txId: tid('c'), sessionId: B.sid, pid: B.pid, round, amount: '150' })).status, 200);
    assert.equal(await coins(u), 150);
  });

  test('havuzlu masasız oyun (model A) geçitten: giriş = TR Live kuralı, sağlayıcı kazanç tutarı bildiremez, dağıtımı TR Live yapar', async () => {
    const gid = await cat.createGame({
      slug: 'gwp-' + rnd(), categoryId: 'casual', title: 'Geçit havuz', providerId: 'gwt_ext', engine: 'html5', playModes: ['direct'],
      minPlayers: 2, maxPlayers: 3, entryUrl: 'https://games.test.example/p/index.html', allowedOrigins: ['https://games.test.example'],
      economy: 'pool', entryOptions: [100], resultSource: 'provider_signed', houseFeeBps: 1000, payoutBps: [10000],
    }, owner.id);
    gameIds.push(gid);
    await everyone(gid);
    await cat.setCompliance(gid, { approved: true, legalRef: 'r', storeNote: 'n' }, owner.id);
    await cat.publish(gid, owner.id);
    const a = await mkUser(1000); const b = await mkUser(1000);
    const A = await open(a, gid); const B = await open(b, gid);
    const ea = tid('e');
    assert.equal((await ex('gwt_ext', { op: 'debit', txId: ea, sessionId: A.sid, pid: A.pid, round: 'H1', amount: '100' })).status, 200);
    assert.equal((await ex('gwt_ext', { op: 'debit', txId: tid('e'), sessionId: B.sid, pid: B.pid, round: 'H1', amount: '100' })).status, 200);
    assert.equal((await ex('gwt_ext', { op: 'debit', txId: tid('e'), sessionId: B.sid, pid: B.pid, round: 'H2', amount: '7' })).status, 400, 'listede olmayan tutar');
    assert.equal(await coins(a), 900); assert.equal(await coins(b), 900);
    const cr = await ex('gwt_ext', { op: 'credit', txId: tid('c'), sessionId: A.sid, pid: A.pid, round: 'H1', amount: '200' });
    assert.equal(cr.status, 403); assert.equal(cr.body.error, 'POOL_CREDIT_FORBIDDEN');
    assert.equal((await ex('gwt_ext', { op: 'settle', txId: tid('s'), sessionId: A.sid, round: 'H1' })).status, 400, 'sıralama zorunlu');
    const st = await ex('gwt_ext', { op: 'settle', txId: tid('s'), sessionId: A.sid, round: 'H1', ranking: [A.pid, B.pid] });
    assert.equal(st.status, 200, JSON.stringify(st.body));
    assert.equal(await coins(a), 900 + 180, '200 havuz, %10 pay');
    assert.equal(await coins(b), 900);
    // Kapanmış turun girişi geri alınamaz; geri alma kaydı ret olarak saklanır.
    const rb = await ex('gwt_ext', { op: 'rollback', txId: tid('rb'), refTxId: ea });
    assert.equal(rb.status, 409);
    assert.equal(await coins(a), 1080);
    // Ücretsiz oyunun oturumu Coin almaz.
    const free = await cat.createGame({
      slug: 'gwf-' + rnd(), categoryId: 'casual', title: 'Geçit ücretsiz', providerId: 'gwt_ext', engine: 'html5', playModes: ['direct'],
      minPlayers: 1, maxPlayers: 1, entryUrl: 'https://games.test.example/f/index.html', allowedOrigins: ['https://games.test.example'],
    }, owner.id);
    gameIds.push(free);
    await everyone(free);
    await cat.publish(free, owner.id);
    const F = await open(a, free);
    assert.equal((await ex('gwt_ext', { op: 'debit', txId: tid('d'), sessionId: F.sid, pid: F.pid, round: 'F1', amount: '100' })).body.error, 'NO_COIN');
    assert.equal(await coins(a), 1080);
  });

  test('geçit kapalı: yeni harcama ve bakiye yok; açık turun kazancı, iadesi ve kapanışı sürer', async () => {
    const u = await mkUser(1000);
    const A = await open(u, gA);
    await ex('gwt_ext', { op: 'debit', txId: tid('d'), sessionId: A.sid, pid: A.pid, round: 'K1', amount: '100' });
    await ex('gwt_ext', { op: 'debit', txId: tid('d'), sessionId: A.sid, pid: A.pid, round: 'K2', amount: '100' });
    await db.query(`UPDATE gc_providers SET wallet_enabled = FALSE WHERE id = 'gwt_ext'`);
    try {
      const d = await ex('gwt_ext', { op: 'debit', txId: tid('d'), sessionId: A.sid, pid: A.pid, round: 'K3', amount: '100' });
      assert.equal(d.status, 403); assert.equal(d.body.error, 'WALLET_DISABLED');
      assert.equal((await ex('gwt_ext', { op: 'credit', txId: tid('c'), sessionId: A.sid, pid: A.pid, round: 'K1', amount: '300' })).status, 200);
      assert.equal((await ex('gwt_ext', { op: 'refund', txId: tid('rf'), sessionId: A.sid, round: 'K2' })).status, 200);
      assert.equal(await coins(u), 1000 - 200 + 300 + 100);
    } finally {
      await db.query(`UPDATE gc_providers SET wallet_enabled = TRUE WHERE id = 'gwt_ext'`);
    }
  });

  test('owner telafisi + mutabakat: iade tek seferlik; kazanç geri alma; iç mutabakat temiz; tutarsızlık ve sağlayıcı raporu farkı yakalanır', async () => {
    const u = await mkUser(1000);
    const A = await open(u, gA);
    const d1 = tid('d');
    await ex('gwt_ext', { op: 'debit', txId: d1, sessionId: A.sid, pid: A.pid, round: 'J1', amount: '200' });
    const bad = await recon.adjust({ providerId: 'gwt_ext', txId: d1, action: 'refund', reason: 'kısa' }, owner.id).then(() => null, (e) => e);
    assert.equal(bad?.status, 400);
    const adj = await recon.adjust({ providerId: 'gwt_ext', txId: d1, action: 'refund', reason: 'sağlayıcı turu düşürdü, rapora göre' }, owner.id);
    assert.equal(adj.amount, '200');
    assert.equal(await coins(u), 1000);
    const again = await recon.adjust({ providerId: 'gwt_ext', txId: d1, action: 'refund', reason: 'ikinci deneme yapılıyor' }, owner.id).then(() => null, (e) => e);
    assert.equal(again?.status, 409);
    // Telafiden sonra sağlayıcı aynı harcamayı geri almak isterse Coin ikinci kez yazılmaz (tur kapandı).
    const rb = await ex('gwt_ext', { op: 'rollback', txId: tid('rb'), refTxId: d1 });
    assert.equal(rb.status, 409); assert.equal(rb.body.error, 'ROUND_CLOSED');
    assert.equal(await coins(u), 1000);
    // Kazanç geri alma (hatalı kazanç).
    const c1 = tid('c');
    await ex('gwt_ext', { op: 'debit', txId: tid('d'), sessionId: A.sid, pid: A.pid, round: 'J2', amount: '100' });
    await ex('gwt_ext', { op: 'credit', txId: c1, sessionId: A.sid, pid: A.pid, round: 'J2', amount: '500' });
    assert.equal(await coins(u), 1400);
    const cancel = await recon.adjust({ providerId: 'gwt_ext', txId: c1, action: 'cancel', reason: 'sağlayıcı raporunda kazanç yok' }, owner.id);
    assert.equal(cancel.amount, '500');
    assert.equal(await coins(u), 900);
    const nope = await recon.adjust({ providerId: 'gwt_ext', txId: c1, action: 'refund', reason: 'yanlış işlem türü' }, owner.id).then(() => null, (e) => e);
    assert.equal(nope?.status, 409);
    const ev = (await db.query(`SELECT COUNT(*)::int n FROM gc_events WHERE type = 'owner.wallet_adjust' AND user_id = $1`, [owner.id])).rows[0].n;
    assert.equal(ev, 2);

    const clean = await recon.internalReconcile({ days: 1, providerId: 'gwt_ext' });
    assert.equal(clean.ok, true, JSON.stringify({ m: clean.mismatches, o: clean.orphans }));
    assert.ok(clean.checked > 10);
    // Tutarsızlık: geçit kaydının tutarı defterle uyuşmuyor (test veritabanında kasıtlı bozma, sonra geri al).
    await db.query(`UPDATE gc_wallet_tx SET amount = amount - 1 WHERE provider_id = 'gwt_ext' AND provider_tx_id = $1`, [d1]);
    try {
      const dirty = await recon.internalReconcile({ days: 1, providerId: 'gwt_ext' });
      assert.equal(dirty.ok, false);
      assert.ok(dirty.mismatches.some((m) => m.txId === d1 && m.kind === 'amount'));
      assert.ok(dirty.orphans.some((o) => o.tx_id === `gw:gwt_ext:${d1}`), 'defter satırı eşleşen geçit kaydı olmadan kaldı');
    } finally {
      await db.query(`UPDATE gc_wallet_tx SET amount = amount + 1 WHERE provider_id = 'gwt_ext' AND provider_tx_id = $1`, [d1]);
    }
    // Sağlayıcı raporu: biri eksik (TR Live'da yok), biri farklı tutar, biri TR Live'da reddedilmiş.
    const rejected = tid('d');
    await ex('gwt_ext', { op: 'debit', txId: rejected, sessionId: A.sid, pid: A.pid, round: 'J3', amount: '1' });
    const from = new Date(Date.now() - 3600e3).toISOString();
    const to = new Date(Date.now() + 60e3).toISOString();
    const rep = await recon.providerReconcile({
      providerId: 'gwt_ext', from, to,
      items: [{ txId: 'hayalet-1', op: 'debit', amount: '50' }, { txId: c1, op: 'credit', amount: '499' }, { txId: rejected, op: 'debit', amount: '1' }],
    }, owner.id);
    assert.equal(rep.ok, false);
    assert.deepEqual(rep.missingAtTrlive, ['hayalet-1']);
    assert.ok(rep.mismatched.some((m) => m.txId === c1));
    assert.ok(rep.rejectedAtTrlive.some((m) => m.txId === rejected));
    assert.ok(rep.missingAtProvider.includes(d1));
    const ra = await recon.alerts({ days: 1, staleMinutes: 5 });
    assert.ok(ra.events.some((e) => e.type === 'owner.wallet_adjust'));
    assert.ok(ra.rejections.some((r) => r.provider_id === 'gwt_ext' && r.code === 'SPEND_TOO_LOW'));
    const list = await recon.listTx({ providerId: 'gwt_ext', txId: d1 });
    assert.equal(list.length, 1); assert.equal(list[0].op, 'debit');
    // Sağlayıcı turu kapatmadan sustu: açık kalan tur panel uyarısına düşer; kapanınca uyarıdan çıkar.
    const d4 = tid('d');
    await ex('gwt_ext', { op: 'debit', txId: d4, sessionId: A.sid, pid: A.pid, round: 'J4', amount: '20' });
    await db.query(`UPDATE gc_wallet_tx SET created_at = NOW() - INTERVAL '10 minutes' WHERE provider_id = 'gwt_ext' AND provider_tx_id = $1`, [d4]);
    const stale = (await recon.alerts({ days: 1, staleMinutes: 5 })).staleRounds.find((r) => r.provider_id === 'gwt_ext' && r.round_id === 'J4');
    assert.ok(stale, 'açık kalan tur uyarıda yok');
    assert.equal(stale.spent, '20'); assert.equal(stale.credited, '0');
    assert.equal((await ex('gwt_ext', { op: 'settle', txId: tid('s'), sessionId: A.sid, round: 'J4' })).status, 200);
    assert.ok(!(await recon.alerts({ days: 1, staleMinutes: 5 })).staleRounds.some((r) => r.round_id === 'J4'), 'kapanan tur hâlâ uyarıda');
  });

  test('HTTP: imza (geçerli, yanlış, eski zaman, ikinci anahtar), bilinmeyen sağlayıcı, biçim hatası, geçit kapalı', async () => {
    const { app } = await import('../src/app.js');
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}/api/game-center/wallet`;
    const call = async (providerId, op, body, { secret = process.env.GC_TEST_GW_KEY, ts = Math.floor(Date.now() / 1000), sign } = {}) => {
      const raw = JSON.stringify(body);
      const sig = sign ?? native.sign(secret, { providerId, op, ts: String(ts), body: raw });
      const r = await fetch(`${base}/${providerId}/v2/${op}`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-trlive-ts': String(ts), 'x-trlive-sign': sig }, body: raw,
      });
      return { status: r.status, body: await r.json() };
    };
    try {
      const u = await mkUser(1000);
      const A = await open(u, gA);
      const b = await call('gwt_ext', 'balance', { sessionId: A.sid, pid: A.pid });
      assert.equal(b.status, 200, JSON.stringify(b.body)); assert.equal(b.body.balance, '1000');
      const bad = await call('gwt_ext', 'balance', { sessionId: A.sid, pid: A.pid }, { secret: 'yanlis-anahtar' });
      assert.equal(bad.status, 401); assert.equal(bad.body.error, 'BAD_SIGNATURE');
      const stale = await call('gwt_ext', 'balance', { sessionId: A.sid, pid: A.pid }, { ts: Math.floor(Date.now() / 1000) - 900 });
      assert.equal(stale.status, 401); assert.equal(stale.body.error, 'STALE_REQUEST');
      // İmza başka işlem türü için üretilmişse geçmez (op imzaya dahil).
      const ts = Math.floor(Date.now() / 1000);
      const body = { txId: tid('h'), sessionId: A.sid, pid: A.pid, round: 'W1', amount: '100' };
      const wrongOp = native.sign(process.env.GC_TEST_GW_KEY, { providerId: 'gwt_ext', op: 'credit', ts: String(ts), body: JSON.stringify(body) });
      assert.equal((await call('gwt_ext', 'debit', body, { ts, sign: wrongOp })).status, 401);
      assert.equal(await coins(u), 1000);
      // İkinci anahtarla (anahtar değişimi) imzalı işlem kabul edilir; hangi anahtar kullanıldığı kayda geçer.
      const d = await call('gwt_ext', 'debit', body, { secret: process.env.GC_TEST_GW_KEY_NEXT });
      assert.equal(d.status, 200, JSON.stringify(d.body));
      assert.equal((await db.query(`SELECT key_slot FROM gc_wallet_tx WHERE provider_id = 'gwt_ext' AND provider_tx_id = $1`, [body.txId])).rows[0].key_slot, 'next');
      assert.equal(await coins(u), 900);
      // gwt_ext2'nin ikinci anahtarı yok: gwt_ext'in anahtarıyla imzalanmış istek reddedilir.
      assert.equal((await call('gwt_ext2', 'status', { txId: 'x' })).status, 401);
      assert.equal((await call('olmayan_saglayici', 'status', { txId: 'x' })).status, 404);
      const fmt = await call('gwt_ext', 'debit', { txId: 'kötü kimlik', sessionId: A.sid, pid: A.pid, round: 'W2', amount: '100' });
      assert.equal(fmt.status, 400); assert.equal(fmt.body.error, 'BAD_REQUEST');
      const neg = await call('gwt_ext', 'debit', { txId: tid('h'), sessionId: A.sid, pid: A.pid, round: 'W2', amount: '-100' });
      assert.equal(neg.status, 400);
      await db.query(`UPDATE gc_providers SET wallet_enabled = FALSE WHERE id = 'gwt_ext'`);
      try {
        assert.equal((await call('gwt_ext', 'balance', { sessionId: A.sid, pid: A.pid })).body.error, 'WALLET_DISABLED');
        const st = await call('gwt_ext', 'status', { txId: body.txId });
        assert.equal(st.status, 200); assert.equal(st.body.applied, true);
      } finally {
        await db.query(`UPDATE gc_providers SET wallet_enabled = TRUE WHERE id = 'gwt_ext'`);
      }
      const sec = (await db.query(
        `SELECT type, COUNT(*)::int n FROM gc_events WHERE source = 'security' AND payload->>'providerId' = ANY($1::text[]) GROUP BY 1`, [[...PROVIDERS, 'olmayan_saglayici']],
      )).rows;
      const n = (t) => sec.find((r) => r.type === t)?.n ?? 0;
      assert.ok(n('wallet.bad_signature') >= 3); assert.ok(n('wallet.stale') >= 1); assert.ok(n('wallet.unknown_provider') >= 1);
      await db.query(`DELETE FROM gc_events WHERE source = 'security' AND payload->>'providerId' = 'olmayan_saglayici'`);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});
