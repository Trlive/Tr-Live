// Personel sıradüzeni ve denetim kararları — gerçek PostgreSQL + gerçek HTTP uçları, kendi geçici veritabanında.
//  G1 yönetici, denetim kuyruğundan işletme sahibini / başka yöneticiyi askıya alamaz, susturamaz (kayda geçer)
//  G2 silinmiş hesap askıya alınıp geri diriltilemez; şikâyet edilen mesajı yine silinebilir
//  G3 "Odadan yasakla" çalışır: kişi odadan çıkar, geri giremez; oda sahibi kendi odasından yasaklanamaz
//  G4 yayın ihlali: işletme sahibi / personel korunur; yardımcı admin yönetimin kararını ve kendi ihlalini kaldıramaz
//  G5 bir şikâyetten yalnız bir ihlal çıkar (aynı anda 10 karar)
//  G6 iptal, yalnız iptal edilen ihlal yüzünden uzamış yasağı da kısaltır
//  G7 başka yöneticinin telefonu "elle doğrula" ile değiştirilemez
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skipPg, startPgApp, rnd } from './pg_app.js';

describe('Personel koruması ve denetim kararları (PostgreSQL + HTTP)', { skip: skipPg, timeout: 120000 }, () => {
  let app; let ownerId; let adminId; let admin2Id; let supId; let sup2Id; let adminT; let supT;
  const act = (id, body, token = adminT) => app.call('POST', `/api/admin/moderation/queue/${id}/act`, { token, body });
  const violate = (body, token = adminT) => app.call('POST', '/api/admin/live-violations', { token, body });
  const userRow = (id) => app.one(`SELECT account_status, banned_until, chat_restricted_until, live_banned_until, phone FROM users WHERE id = $1`, [id]);
  const report = (reporter, target, extra = {}) => app.one(
    `INSERT INTO reports(reporter_id, target_user_id, kind, reason, room_id, message_id) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
    [reporter, target, extra.kind ?? 'user', extra.reason ?? 'harassment', extra.roomId ?? null, extra.messageId ?? null],
  );
  const room = async (owner, type = 'audio') => {
    const id = (await app.one(`INSERT INTO rooms(name, owner_id, room_type) VALUES('Test odası', $1, $2) RETURNING id`, [owner, type])).id;
    await app.q(`INSERT INTO room_members(room_id, user_id, role, seat_index) VALUES($1,$2,'owner',0)`, [id, owner]);
    return id;
  };

  before(async () => {
    app = await startPgApp('guard');
    ownerId = await app.mkOwner();
    [adminId, admin2Id] = [await app.mkStaff(), await app.mkStaff()];
    [supId, sup2Id] = [await app.mkStaff('support'), await app.mkStaff('support')];
    [adminT, supT] = [await app.tokenFor(adminId), await app.tokenFor(supId)];
  });
  after(() => app?.stop());

  test('G1 işletme sahibi ve başka yönetici denetim kuyruğundan cezalandırılamaz', async () => {
    for (const target of [ownerId, admin2Id]) {
      for (const body of [{ action: 'suspend', days: 3650, reason: 'x' }, { action: 'mute', days: 60, reason: 'x' }, { action: 'warn', reason: 'x' }]) {
        const r = await act(target, body);
        assert.equal(r.status, 403, `${body.action}: ${JSON.stringify(r.body)}`);
      }
      const u = await userRow(target);
      assert.deepEqual([u.account_status, u.chat_restricted_until], ['active', null]);
    }
    assert.equal(Number((await app.one(`SELECT COUNT(*) AS n FROM financial_audit_logs WHERE admin_id = $1 AND action = 'owner_account_protected'`, [adminId])).n), 3);
    // Şikâyeti "sorun yok" diye kapatmak hesaba dokunmaz: serbest.
    await report(await app.mkUser(), admin2Id);
    const d = await act(admin2Id, { action: 'dismiss' });
    assert.equal(d.status, 200, JSON.stringify(d.body));
    assert.equal(d.body.reportsClosed, 1);
    // Normal kullanıcı askıya alınır.
    const u = await app.mkUser();
    assert.equal((await act(u, { action: 'suspend', days: 2, reason: 'küfür' })).status, 200);
    assert.equal((await userRow(u)).account_status, 'banned');
  });

  test('G2 silinmiş hesap askıya alınamaz; şikâyet edilen mesajı silinir', async () => {
    const [del, reporter] = [await app.mkUser(), await app.mkUser()];
    const r1 = await room(reporter);
    const msg = await app.one(`INSERT INTO room_messages(room_id, user_id, body) VALUES($1,$2,'kötü söz') RETURNING id`, [r1, del]);
    await report(reporter, del, { kind: 'room_message', roomId: r1, messageId: msg.id });
    await app.q(`UPDATE users SET account_status = 'deleted' WHERE id = $1`, [del]);
    assert.equal((await act(del, { action: 'suspend', days: 1, reason: 'x' })).status, 409);
    assert.equal((await userRow(del)).account_status, 'deleted');
    const r = await act(del, { action: 'delete_messages', reason: 'x' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await app.one(`SELECT deleted FROM room_messages WHERE id = $1`, [msg.id])).deleted, true);
  });

  test('G3 "Odadan yasakla": kişi çıkarılır, geri giremez; oda sahibine uygulanamaz', async () => {
    const [host, bad, reporter] = [await app.mkUser(), await app.mkUser(), await app.mkUser()];
    const id = await room(host);
    await app.q(`INSERT INTO room_members(room_id, user_id, role) VALUES($1,$2,'user')`, [id, bad]);
    await report(reporter, bad, { roomId: id });
    const r = await act(bad, { action: 'room_ban', roomId: id, reason: 'taciz' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.reportsClosed, 1);
    assert.equal(await app.one(`SELECT 1 FROM room_members WHERE room_id = $1 AND user_id = $2`, [id, bad]), undefined, 'odadan çıkarıldı');
    const join = await app.call('POST', `/api/rooms/${id}/join`, { token: await app.tokenFor(bad), body: {} });
    assert.equal(join.status, 403, JSON.stringify(join.body));
    assert.equal((await act(host, { action: 'room_ban', roomId: id, reason: 'x' })).status, 409, 'oda sahibi');
    assert.equal((await act(bad, { action: 'room_ban', reason: 'x' })).status, 400, 'oda seçilmedi');
  });

  test('G4 yayın ihlali: sahip ve personel korunur, yönetimin kararını yardımcı admin kaldıramaz', async () => {
    for (const [t, token] of [[ownerId, adminT], [admin2Id, adminT], [ownerId, supT], [sup2Id, supT], [adminId, supT]]) {
      assert.equal((await violate({ userId: t, category: 'nudity' }, token)).status, 403);
    }
    assert.equal((await userRow(ownerId)).live_banned_until, null);
    const u = await app.mkUser();
    const byAdmin = await violate({ userId: u, category: 'nudity' });
    assert.equal(byAdmin.status, 201, JSON.stringify(byAdmin.body));
    assert.equal((await app.call('POST', `/api/admin/live-violations/${byAdmin.body.id}/revoke`, { token: supT })).status, 403);
    const bySup = await violate({ userId: u, category: 'smoking' }, supT);
    assert.equal(bySup.status, 201);
    assert.equal((await app.call('POST', `/api/admin/live-violations/${bySup.body.id}/revoke`, { token: supT })).status, 200);
    // Yardımcı adminin kendi yayınındaki yapay zekâ ihlali: kendisi kaldıramaz, yönetim kaldırır.
    const own = await app.one(`INSERT INTO live_violations(user_id, category, source, points, action) VALUES($1,'nudity','ai',3,'ban') RETURNING id`, [supId]);
    assert.equal((await app.call('POST', `/api/admin/live-violations/${own.id}/revoke`, { token: supT })).status, 403);
    assert.equal((await app.call('POST', `/api/admin/live-violations/${own.id}/revoke`, { token: adminT })).status, 200);
  });

  test('G5 tek şikâyetten aynı anda 10 karar: yalnız biri işler', async () => {
    const [bad, reporter] = [await app.mkUser(), await app.mkUser()];
    const rep = await report(reporter, bad, { reason: 'nudity' });
    const all = await Promise.all(Array.from({ length: 10 }, () => violate({ reportId: rep.id, category: 'nudity' })));
    assert.deepEqual(all.map((x) => x.status).sort(), [201, ...Array(9).fill(409)]);
    const v = await app.one(`SELECT COUNT(*)::int AS n, SUM(points)::int AS p FROM live_violations WHERE user_id = $1`, [bad]);
    assert.deepEqual([v.n, v.p], [1, 3]);
    const hours = (new Date((await userRow(bad)).live_banned_until) - Date.now()) / 3600e3;
    assert.ok(hours > 23 && hours <= 24, `24 saat olmalı, ${hours}`);
    const row = await app.one(`SELECT status, resolved_by, resolved_note FROM reports WHERE id = $1`, [rep.id]);
    assert.deepEqual([row.status, row.resolved_by, row.resolved_note], ['resolved', adminId, 'Yayın ihlali: Çıplaklık (1 gün yasak)']);
  });

  test('G6 hatalı ilk ihlal iptal edilince ikincinin yüzünden uzayan yasak da kısalır', async () => {
    const u = await app.mkUser();
    const [a, b] = [await violate({ userId: u, category: 'nudity' }), await violate({ userId: u, category: 'nudity' })];
    assert.deepEqual([a.body.banMinutes, b.body.banMinutes], [1440, 10080]);
    const r = await app.call('POST', `/api/admin/live-violations/${a.body.id}/revoke`, { token: adminT });
    assert.equal(r.status, 200);
    const hours = (new Date((await userRow(u)).live_banned_until) - Date.now()) / 3600e3;
    assert.ok(hours > 23 && hours <= 24, `7 gün değil 24 saat olmalı, ${hours}`);
    await app.call('POST', `/api/admin/live-violations/${b.body.id}/revoke`, { token: adminT });
    assert.equal((await userRow(u)).live_banned_until, null);
  });

  test('G7 başka yöneticinin telefonu değiştirilemez', async () => {
    const phone = `+90555${String(Date.now()).slice(-7)}`;
    assert.equal((await app.call('POST', `/api/admin/users/${admin2Id}/phone-verify`, { token: adminT, body: { phone } })).status, 403);
    assert.equal((await userRow(admin2Id)).phone, null);
    const u = await app.mkUser();
    assert.equal((await app.call('POST', `/api/admin/users/${u}/phone-verify`, { token: adminT, body: { phone } })).status, 200, rnd());
  });
});
