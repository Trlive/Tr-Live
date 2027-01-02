// BOLA / IDOR sondası — gerçek PostgreSQL + gerçek HTTP. Yalnız izole test veritabanında çalışır (DATABASE_URL).
//
// Senaryo: A kullanıcısı bir ajansın ve bir ailenin sahibi; B kullanıcısı KENDİ ajansının sahibi (yani "ajans sahibi" rolüne sahip
// ama A'nın ajansıyla ilgisi yok). B'nin token'ıyla A'ya ait ajans ve aile kimlikleri üzerindeki bütün yönetim / özel okuma
// uçları çağrılır. Beklenen: her çağrı 403 ya da 404; A'nın ajans, yayıncı, aile ve üyelik satırları değişmez.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

const skip = !process.env.DATABASE_URL && 'DATABASE_URL yok';
process.env.JWT_SECRET ||= 'idor-probe-pg-test-secret-0123456789abcdef';
process.env.FIREWALL_ENABLED = 'false';
process.env.NODE_ENV ||= 'test';
const rnd = () => Math.random().toString(36).slice(2, 10);

describe('IDOR / BOLA: ajans ve aile kaynakları (PostgreSQL + HTTP)', { skip, timeout: 120000 }, () => {
  let db; let server; let base; let signToken;
  const users = []; let agencyA; let agencyB; let familyA; let A; let B; let H;

  const mkUser = async () => {
    const name = 'idor_' + rnd();
    const u = (await db.query(`INSERT INTO users(username, display_name) VALUES($1,$1) RETURNING *`, [name])).rows[0];
    users.push(u.id);
    return { ...u, token: signToken(u) };
  };
  const call = async (method, p, who, body) => {
    const r = await fetch(base + p, {
      method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${who.token}`, 'Idempotency-Key': rnd() + rnd() },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let j = null; try { j = await r.json(); } catch { /* boş */ }
    return { status: r.status, body: j };
  };
  const snapshot = async () => JSON.stringify([
    (await db.query(`SELECT * FROM agencies WHERE id = $1`, [agencyA.id])).rows,
    (await db.query(`SELECT user_id, agency_id, status FROM broadcasters WHERE agency_id = $1 ORDER BY user_id`, [agencyA.id])).rows,
    (await db.query(`SELECT id, name, owner_id, description, is_active, join_min_level, logo_url FROM families WHERE id = $1`, [familyA.id])).rows,
    (await db.query(`SELECT user_id, role FROM family_members WHERE family_id = $1 ORDER BY user_id`, [familyA.id])).rows,
    (await db.query(`SELECT COUNT(*)::int AS n FROM agency_requests WHERE agency_id = $1`, [agencyA.id])).rows,
  ]);

  before(async () => {
    db = await import('../src/infrastructure/database/database.js');
    ({ signToken } = await import('../src/middleware/authentication/auth.js'));
    const { app } = await import('../src/app.js');
    await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
    base = `http://127.0.0.1:${server.address().port}`;
    A = await mkUser(); B = await mkUser(); H = await mkUser();
    agencyA = (await db.query(`INSERT INTO agencies(name, owner_id, status, approved_at) VALUES($1,$2,'active',NOW()) RETURNING *`, ['AjA ' + rnd(), A.id])).rows[0];
    agencyB = (await db.query(`INSERT INTO agencies(name, owner_id, status, approved_at) VALUES($1,$2,'active',NOW()) RETURNING *`, ['AjB ' + rnd(), B.id])).rows[0];
    await db.query(`INSERT INTO broadcasters(user_id, agency_id, status, approved_at, joined_agency_at) VALUES($1,$2,'approved',NOW(),NOW())`, [H.id, agencyA.id]);
    familyA = (await db.query(`INSERT INTO families(name, owner_id) VALUES($1,$2) RETURNING *`, ['AilA ' + rnd().slice(0, 4), A.id])).rows[0];
    await db.query(`INSERT INTO family_members(family_id, user_id, role) VALUES($1,$2,'owner'),($1,$3,'member')`, [familyA.id, A.id, H.id]);
  });
  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    if (!db) return;
    await db.query(`DELETE FROM family_members WHERE family_id = $1`, [familyA?.id]).catch(() => {});
    await db.query(`DELETE FROM families WHERE id = $1`, [familyA?.id]).catch(() => {});
    await db.query(`DELETE FROM broadcasters WHERE user_id = ANY($1::uuid[])`, [users]).catch(() => {});
    await db.query(`DELETE FROM agencies WHERE id = ANY($1::uuid[])`, [[agencyA?.id, agencyB?.id].filter(Boolean)]).catch(() => {});
    await db.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [users]).catch(() => {});
    await db.closeDb();
  });

  test('yabancı ajans sahibi, başka ajansın yönetim uçlarına erişemez', async () => {
    const a = agencyA.id; const h = H.id; const fake = '00000000-0000-4000-8000-000000000001';
    const routes = [
      ['GET', `/api/agencies/${a}/dashboard`], ['GET', `/api/agencies/${a}/requests`], ['GET', `/api/agencies/${a}/statements`],
      ['PATCH', `/api/agencies/${a}`, { name: 'ele geçirildi', description: 'x' }],
      ['POST', `/api/agencies/${a}/broadcasters/${h}/remove`, {}], ['POST', `/api/agencies/${a}/invite`, { userId: B.id }],
      ['GET', `/api/agency-center/${a}/assistants`], ['GET', `/api/agency-center/${a}/earnings`], ['GET', `/api/agency-center/${a}/home`],
      ['GET', `/api/agency-center/${a}/hosts`], ['GET', `/api/agency-center/${a}/invite-center`], ['GET', `/api/agency-center/${a}/transfers`],
      ['POST', `/api/agency-center/${a}/announcement`, { text: 'x' }], ['POST', `/api/agency-center/${a}/assistants/invite`, { userId: B.id }],
      ['POST', `/api/agency-center/${a}/assistants/${fake}/remove`, {}], ['POST', `/api/agency-center/${a}/assistants/${fake}/share`, { percent: 10 }],
      ['POST', `/api/agency-center/${a}/invite`, { userId: B.id }], ['POST', `/api/agency-center/${a}/invites/${fake}/cancel`, {}],
      ['GET', `/api/agency-center/${a}/invites`], ['POST', `/api/agency-center/${a}/invites`, { ids: '12345678' }],
      ['GET', `/api/agency-center/${a}/welcome-packs`], ['POST', `/api/agency-center/${a}/welcome-packs`, { userId: B.id }],
      ['GET', `/api/agency-center/${a}/earnings?period=2026-12`],
      ['POST', `/api/agency-center/${a}/referrals`, { userId: B.id }], ['POST', `/api/agency-center/${a}/referrals/${fake}/cancel`, {}],
      ['POST', `/api/agency-center/${a}/settings`, { autoAccept: true }],
    ];
    const before = await snapshot();
    const leaks = [];
    for (const [m, p, body] of routes) {
      const r = await call(m, p, B, body);
      if (![403, 404].includes(r.status)) leaks.push(`${m} ${p} → ${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);
    }
    assert.deepEqual(leaks, [], 'sızıntı');
    assert.equal(await snapshot(), before, 'A\'nın verisi değişmedi');
  });

  test('aile dışı kullanıcı, ailenin yönetim ve özel uçlarına erişemez', async () => {
    const f = familyA.id; const h = H.id;
    const routes = [
      ['GET', `/api/families/${f}/chat`], ['GET', `/api/families/${f}/requests`],
      ['POST', `/api/families/${f}/chat`, { text: 'x' }], ['POST', `/api/families/${f}/notice`, { notice: 'x' }],
      ['PATCH', `/api/families/${f}`, { name: 'ele', description: 'x' }], ['PUT', `/api/families/${f}/settings`, { joinMinLevel: 1 }],
      ['POST', `/api/families/${f}/members/${h}/kick`, {}], ['POST', `/api/families/${f}/members/${h}/role`, { role: 'admin' }],
      ['POST', `/api/families/${f}/requests/${h}/accept`, {}], ['POST', `/api/families/${f}/transfer`, { userId: B.id }],
      ['POST', `/api/families/${f}/cashback/claim`, {}], ['POST', `/api/families/${f}/rewards/1/claim`, {}],
      ['DELETE', `/api/families/${f}`],
    ];
    const before = await snapshot();
    const leaks = [];
    for (const [m, p, body] of routes) {
      const r = await call(m, p, B, body);
      if (![403, 404].includes(r.status)) leaks.push(`${m} ${p} → ${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);
    }
    assert.deepEqual(leaks, [], 'sızıntı');
    // Okunmamış sayısı üyeliğe JOIN'li sorgudur: üye olmayana 403 yerine her zaman 0 döner (veri sızmaz). Aileye mesaj varken de 0.
    await db.query(`INSERT INTO family_messages(family_id, user_id, body) VALUES($1,$2,'gizli')`, [f, A.id]);
    const u = await call('GET', `/api/families/${f}/chat/unread`, B);
    assert.ok([200, 403, 404].includes(u.status));
    if (u.status === 200) assert.equal(u.body.unread, 0, 'üye olmayan okunmamış sayısı göremez');
    await db.query(`DELETE FROM family_messages WHERE family_id = $1`, [f]);
    assert.equal(await snapshot(), before);
  });

  test('sıradan aile üyesi lider işlemlerini yapamaz', async () => {
    const f = familyA.id;
    const before = await snapshot();
    const leaks = [];
    for (const [m, p, body] of [
      ['POST', `/api/families/${f}/members/${A.id}/kick`, {}], ['POST', `/api/families/${f}/members/${H.id}/role`, { role: 'admin' }],
      ['POST', `/api/families/${f}/transfer`, { userId: H.id }], ['PATCH', `/api/families/${f}`, { name: 'ele' }], ['DELETE', `/api/families/${f}`],
    ]) {
      const r = await call(m, p, H, body);
      if (![403, 404].includes(r.status)) leaks.push(`${m} ${p} → ${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);
    }
    assert.deepEqual(leaks, []);
    assert.equal(await snapshot(), before);
  });
});
