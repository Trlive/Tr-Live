// Ajanslar arası yayıncı transferi ve ajans ↔ yayıncı uyuşmazlık kaydı (migration 148) — gerçek PostgreSQL + gerçek HTTP
// uçları (uygulamanın kendi express örneği, rastgele port). Yalnız izole test veritabanında çalışır (DATABASE_URL).
//
// Kanıtlanan:
//  T1  davet kabulü kaynak ajans onayı bekleyen transfer açar; yayıncı henüz kaynak ajansta
//  T2  transferi yalnız KAYNAK ajansın sahibi yanıtlar (hedef ajans sahibi, yayıncı, yabancı: 403)
//  T3  ret → yayıncı platforma taşır; ikinci taşıma 409; destek rolü listeleyemez ve karar veremez (403)
//  T4  yönetici onayı transferi uygular, denetim kaydı yazılır; aynı transfere ikinci karar 404
//  T5  eşzamanlı iki davet kabulünden yalnız biri transfer açar (diğeri 409; açık transfer tek)
//  T6  kaynak ajans süresinde yanıt vermezse zamanlayıcı transferi bir kez uygular
//  D1  yayıncı şu anki ajansı hakkında bildirir; aynı konuda ikinci açık kayıt 409; istemcinin gönderdiği durum/taraf yok sayılır
//  D2  ilişki şartı: ilişkisi olmayan yabancı 403; eski ajans (son 90 günde transfer) için bildirim kabul
//  D3  ajans tarafı: yalnız sahip, yalnız ilişkili yayıncı hakkında; sahip kendi ajansına "yayıncı" olarak bildiremez
//  D4  bildiren başına en çok 5 açık kayıt (6. → 429); doğrulama (kısa metin, geçersiz konu → 400)
//  D5  "benim kayıtlarım": yayıncı ve ajans sahibi kendi taraf oldukları kayıtları görür, yabancı görmez
//  D6  yönetim: destek rolü ajans yönetimine hiç giremez (liste ve karar 403); incelemeye al → çözüldü; kapanan yeniden açılmaz; sonuç yazısız kapanmaz;
//      geçmiş (3 olay) ve denetim kaydı; hiçbir Coin / bakiye / ajans üyeliği değişmez
//  M1  maaş geri dönüş önizlemesi: yalnız yönetici; kayıtlı + düzenlenen tablo + özel senaryo; tablo, kayıt ve denetim değişmez
//  M2  hazır maaş tarifesi (Plan A / B): yalnız yönetici; kota, şart, ödül aynen kalır; önizlemeden geçer; tablo ve denetim değişmez
//  M3  owner Plan A'yı kaydeder; kayıttan önceki tablo denetim kaydında saklanır, okunup aynı uçla geri kaydedilince tablo birebir döner
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

const skip = !process.env.DATABASE_URL && 'DATABASE_URL yok';
process.env.JWT_SECRET ||= 'agency-transfer-dispute-pg-test-secret-0123456789';
process.env.FIREWALL_ENABLED = 'false';
process.env.NODE_ENV ||= 'test';
const rnd = () => Math.random().toString(36).slice(2, 10);

describe('Ajans transferi ve uyuşmazlık kaydı (PostgreSQL + HTTP)', { skip, timeout: 120000 }, () => {
  let db; let server; let base; let signToken; let signAccess; let ops;
  const users = []; const agencies = [];
  const U = {};

  const mkUser = async (role = 'user') => {
    const name = 'atd_' + rnd();
    const u = (await db.query(
      `INSERT INTO users(username, display_name, system_role) VALUES($1,$1,$2) RETURNING *`, [name, role],
    )).rows[0];
    users.push(u.id);
    if (role === 'user') return { ...u, token: signToken(u) };
    // Personel: gerçek iki adımlı doğrulamalı cihaz oturumu (zorunlu 2FA kapısı gevşetilmez).
    await db.query(`UPDATE users SET totp_enabled_at = NOW() WHERE id = $1`, [u.id]);
    const sid = (await db.query(
      `INSERT INTO user_sessions(user_id, refresh_hash, expires_at, mfa_at) VALUES($1,$2,NOW() + INTERVAL '1 hour',NOW()) RETURNING id`,
      [u.id, rnd().padEnd(64, '0')],
    )).rows[0].id;
    return { ...u, token: signAccess(u, sid) };
  };
  const mkAgency = async (owner) => {
    const a = (await db.query(
      `INSERT INTO agencies(name, owner_id, status, approved_at) VALUES($1,$2,'active',NOW()) RETURNING *`, ['Ajans ' + rnd(), owner.id],
    )).rows[0];
    agencies.push(a.id);
    return a;
  };
  const join = (u, a) => db.query(
    `INSERT INTO broadcasters(user_id, agency_id, status, approved_at, joined_agency_at) VALUES($1,$2,'approved',NOW(),NOW())
     ON CONFLICT (user_id) DO UPDATE SET agency_id = $2, status = 'approved', joined_agency_at = NOW()`, [u.id, a.id],
  );
  const invite = async (a, u) => (await db.query(
    `INSERT INTO agency_requests(agency_id, user_id, direction, invited_by) VALUES($1,$2,'invite',$3) RETURNING id`, [a.id, u.id, a.owner_id],
  )).rows[0].id;
  const agencyOf = async (u) => (await db.query(`SELECT agency_id FROM broadcasters WHERE user_id = $1`, [u.id])).rows[0]?.agency_id ?? null;
  const call = async (method, p, who, body) => {
    const r = await fetch(base + p, {
      method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${who.token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let j = null;
    try { j = await r.json(); } catch { /* boş gövde */ }
    return { status: r.status, body: j };
  };
  const expect = async (pr, status, msg) => {
    const r = await pr;
    assert.equal(r.status, status, `${msg ?? ''} → ${JSON.stringify(r.body)}`);
    return r.body;
  };
  const snapshot = async () => (await db.query(
    `SELECT id, coins::text, diamonds::text FROM users WHERE id = ANY($1::uuid[]) ORDER BY id`, [users],
  )).rows;

  before(async () => {
    db = await import('../src/infrastructure/database/database.js');
    ({ signToken } = await import('../src/middleware/authentication/auth.js'));
    ({ signAccess } = await import('../src/modules/users/sessions.service.js'));
    ops = await import('../src/modules/agencies/agency_ops.service.js');
    const { app } = await import('../src/app.js');
    await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
    base = `http://127.0.0.1:${server.address().port}`;
    U.ownerA = await mkUser(); U.ownerB = await mkUser(); U.ownerC = await mkUser();
    U.host = await mkUser(); U.host2 = await mkUser(); U.stranger = await mkUser();
    U.admin = await mkUser('admin'); U.support = await mkUser('support');
    U.A = await mkAgency(U.ownerA); U.B = await mkAgency(U.ownerB); U.C = await mkAgency(U.ownerC);
    await join(U.host, U.A);
    await join(U.host2, U.A);
  });

  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    if (!db) return;
    await db.query(`DELETE FROM agency_dispute_events WHERE dispute_id IN (SELECT id FROM agency_disputes WHERE agency_id = ANY($1::uuid[]))`, [agencies]);
    await db.query(`DELETE FROM agency_disputes WHERE agency_id = ANY($1::uuid[])`, [agencies]);
    await db.query(`DELETE FROM notifications WHERE user_id = ANY($1::uuid[])`, [users]).catch(() => {});
    await db.query(`DELETE FROM financial_audit_logs WHERE user_id = ANY($1::uuid[]) OR admin_id = ANY($1::uuid[])`, [users]).catch(() => {});
    await db.query(`DELETE FROM agency_transfers WHERE user_id = ANY($1::uuid[])`, [users]);
    await db.query(`DELETE FROM agency_requests WHERE user_id = ANY($1::uuid[])`, [users]);
    await db.query(`DELETE FROM contract_acceptances WHERE user_id = ANY($1::uuid[])`, [users]).catch(() => {});
    await db.query(`DELETE FROM broadcasters WHERE user_id = ANY($1::uuid[])`, [users]);
    await db.query(`DELETE FROM user_sessions WHERE user_id = ANY($1::uuid[])`, [users]);
    await db.query(`DELETE FROM agencies WHERE id = ANY($1::uuid[])`, [agencies]);
    await db.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [users]).catch(() => {});
    await db.closeDb();
  });

  let money0;
  test('T1–T4: transfer → kaynak ret → platform → yönetici onayı; yetkiler ve denetim kaydı', async () => {
    money0 = await snapshot();
    const rq = await invite(U.B, U.host);
    const acc = await expect(call('POST', `/api/agency-requests/${rq}/respond`, U.host, { accept: true }), 200, 'davet kabulü');
    assert.equal(acc.transfer, 'pending');
    const tid = acc.transferId;
    assert.equal(await agencyOf(U.host), U.A.id, 'onaydan önce yayıncı kaynak ajansta kalır');

    // T2: yalnız kaynak ajans sahibi yanıtlar.
    await expect(call('POST', `/api/agency-transfers/${tid}/respond`, U.ownerB, { approve: true }), 403, 'hedef ajans sahibi');
    await expect(call('POST', `/api/agency-transfers/${tid}/respond`, U.host, { approve: true }), 403, 'yayıncının kendisi');
    await expect(call('POST', `/api/agency-transfers/${tid}/respond`, U.stranger, { approve: true }), 403, 'yabancı');
    assert.equal(await agencyOf(U.host), U.A.id);

    // T3: ret → platforma taşı; ikinci taşıma reddedilir.
    await expect(call('POST', `/api/agency-transfers/${tid}/respond`, U.ownerA, { approve: false, note: 'sözleşme sürüyor' }), 200, 'ret');
    await expect(call('POST', `/api/agency-transfers/${tid}/escalate`, U.stranger), 409, 'başkasının transferi taşınamaz');
    await expect(call('POST', `/api/agency-transfers/${tid}/escalate`, U.host), 200, 'platforma taşı');
    await expect(call('POST', `/api/agency-transfers/${tid}/escalate`, U.host), 409, 'ikinci taşıma');
    await expect(call('GET', '/api/admin/agency-transfers?status=pending', U.support), 403, 'destek (yardımcı) ajans yönetimine giremez');
    const list = await expect(call('GET', '/api/admin/agency-transfers?status=pending', U.admin), 200, 'yönetici listeyi görür');
    assert.ok(list.transfers.some((x) => x.id === tid && x.status === 'pending_platform'));
    await expect(call('POST', `/api/admin/agency-transfers/${tid}/decide`, U.support, { approve: true }), 403, 'destek karar veremez');
    await expect(call('POST', `/api/admin/agency-transfers/${tid}/decide`, U.host, { approve: true }), 403, 'kullanıcı yönetim ucuna giremez');

    // T4: yönetici onayı.
    const dec = await expect(call('POST', `/api/admin/agency-transfers/${tid}/decide`, U.admin, { approve: true }), 200, 'yönetici onayı');
    assert.equal(dec.applied, true);
    assert.equal(await agencyOf(U.host), U.B.id, 'yayıncı hedef ajansa geçti');
    const t = (await db.query(`SELECT status, decided_by FROM agency_transfers WHERE id = $1`, [tid])).rows[0];
    assert.deepEqual([t.status, t.decided_by], ['approved', U.admin.id]);
    const audit = (await db.query(`SELECT COUNT(*)::int AS n FROM financial_audit_logs WHERE action = 'agency_transfer_decide' AND reference_id = $1`, [tid])).rows[0].n;
    assert.equal(audit, 1, 'denetim kaydı');
    await expect(call('POST', `/api/admin/agency-transfers/${tid}/decide`, U.admin, { approve: false }), 404, 'karar verilmiş transfere ikinci karar');
  });

  test('T5: eşzamanlı iki davet kabulünden yalnız biri transfer açar', async () => {
    const r1 = await invite(U.B, U.host2);
    const r2 = await invite(U.C, U.host2);
    const out = await Promise.all([
      call('POST', `/api/agency-requests/${r1}/respond`, U.host2, { accept: true }),
      call('POST', `/api/agency-requests/${r2}/respond`, U.host2, { accept: true }),
    ]);
    const codes = out.map((x) => x.status).sort();
    assert.deepEqual(codes, [200, 409], JSON.stringify(out.map((x) => x.body)));
    const open = (await db.query(`SELECT COUNT(*)::int AS n FROM agency_transfers WHERE user_id = $1 AND status IN ('pending_source','pending_platform')`, [U.host2.id])).rows[0].n;
    assert.equal(open, 1, 'tek açık transfer');
    assert.equal(await agencyOf(U.host2), U.A.id);
  });

  test('T6: süresi dolan transfer zamanlayıcıyla bir kez uygulanır', async () => {
    await db.query(`UPDATE agency_transfers SET auto_at = NOW() - INTERVAL '1 minute' WHERE user_id = $1 AND status = 'pending_source'`, [U.host2.id]);
    await Promise.all([ops.processDueTransfers(), ops.processDueTransfers()]);
    const t = (await db.query(`SELECT status, to_agency_id FROM agency_transfers WHERE user_id = $1 AND kind = 'transfer' ORDER BY created_at DESC LIMIT 1`, [U.host2.id])).rows[0];
    assert.equal(t.status, 'approved');
    assert.equal(await agencyOf(U.host2), t.to_agency_id);
  });

  let d1;
  test('D1–D3: bildirim yetkisi, ilişki şartı, tekil açık kayıt; istemci alanları yok sayılır', async () => {
    // host artık B'de; A'dan son 90 günde transferle ayrıldı.
    const r = await expect(call('POST', '/api/agency-disputes', U.host, {
      agencyId: U.B.id, topic: 'earnings', body: 'Geçen dönemin hak edişi eksik görünüyor.', status: 'resolved', openerSide: 'agency', userId: U.host.id,
    }), 201, 'yayıncı şu anki ajansı hakkında');
    d1 = r.id;
    const row = (await db.query(`SELECT status, opener_side, opened_by, user_id FROM agency_disputes WHERE id = $1`, [d1])).rows[0];
    assert.deepEqual([row.status, row.opener_side, row.opened_by, row.user_id], ['open', 'broadcaster', U.host.id, U.host.id], 'durum ve taraf sunucuda belirlenir');
    await expect(call('POST', '/api/agency-disputes', U.host, { agencyId: U.B.id, topic: 'earnings', body: 'Aynı konu ikinci kez açılıyor.' }), 409, 'aynı konuda ikinci açık kayıt');
    // D2
    await expect(call('POST', '/api/agency-disputes', U.stranger, { agencyId: U.A.id, topic: 'conduct', body: 'İlişkim olmayan bir ajans hakkında.' }), 403, 'ilişkisiz yabancı');
    await expect(call('POST', '/api/agency-disputes', U.host, { agencyId: U.A.id, topic: 'transfer', body: 'Eski ajansım transferimi geciktirdi.' }), 201, 'eski ajans (yakın tarihli transfer)');
    // Transfer kimliği verilirse kayıt o ajans + yayıncıya ait olmalı.
    const tOther = (await db.query(`SELECT id FROM agency_transfers WHERE user_id = $1 LIMIT 1`, [U.host2.id])).rows[0].id;
    await expect(call('POST', '/api/agency-disputes', U.host, { agencyId: U.B.id, topic: 'contract', transferId: tOther, body: 'Başkasının transferine dayanarak.' }), 403, 'başkasının transferi');
    // D3
    await expect(call('POST', '/api/agency-disputes', U.ownerA, { agencyId: U.A.id, userId: U.host.id, topic: 'contract', body: 'Yayıncı sözleşme süresini doldurmadan ayrıldı.' }), 201, 'eski ajans sahibi, eski yayıncısı hakkında');
    await expect(call('POST', '/api/agency-disputes', U.ownerA, { agencyId: U.A.id, userId: U.stranger.id, topic: 'conduct', body: 'Hiç üyemiz olmamış biri hakkında.' }), 403, 'ilişkisiz kullanıcı hakkında');
    await expect(call('POST', '/api/agency-disputes', U.ownerB, { agencyId: U.A.id, userId: U.host.id, topic: 'conduct', body: 'Başka ajans adına bildirim denemesi.' }), 403, 'başka ajans adına');
    await expect(call('POST', '/api/agency-disputes', U.ownerA, { agencyId: U.A.id, topic: 'other', body: 'Kendi ajansım hakkında yayıncı gibi.' }), 400, 'sahip kendi ajansına yayıncı olarak bildiremez');
  });

  test('D4: bildiren başına açık kayıt sınırı ve doğrulama', async () => {
    await expect(call('POST', '/api/agency-disputes', U.host, { agencyId: U.B.id, topic: 'other', body: 'kısa' }), 400, 'kısa metin');
    await expect(call('POST', '/api/agency-disputes', U.host, { agencyId: U.B.id, topic: 'para', body: 'Geçersiz konu ile bildirim.' }), 400, 'geçersiz konu');
    // host'un 2 açık kaydı var; 3 tane daha açılabilir, 6.'sı 429.
    for (const topic of ['contract', 'conduct', 'other']) {
      await expect(call('POST', '/api/agency-disputes', U.host, { agencyId: U.B.id, topic, body: `Konu ${topic} hakkında bildirim metni.` }), 201, topic);
    }
    await expect(call('POST', '/api/agency-disputes', U.host, { agencyId: U.B.id, topic: 'transfer', body: 'Altıncı açık bildirim denemesi.' }), 429, 'sınır');
  });

  test('D5: herkes yalnız taraf olduğu kayıtları görür', async () => {
    const mine = await expect(call('GET', '/api/agency-disputes/mine', U.host), 200);
    assert.equal(mine.disputes.length, 6);
    assert.ok(mine.disputes.every((d) => d.user.id === U.host.id));
    assert.ok(mine.disputes.every((d) => d.openedBy === undefined), 'personel alanı kullanıcıya dönmez');
    const a = await expect(call('GET', '/api/agency-disputes/mine', U.ownerA), 200);
    assert.deepEqual(new Set(a.disputes.map((d) => d.agency.id)), new Set([U.A.id]));
    const s = await expect(call('GET', '/api/agency-disputes/mine', U.stranger), 200);
    assert.equal(s.disputes.length, 0);
  });

  test('D6: yönetim akışı, geçmiş, denetim kaydı; para ve üyelik değişmez', async () => {
    await expect(call('GET', '/api/admin/agency-disputes', U.support), 403, 'destek (yardımcı) ajans yönetimine giremez');
    const lst = await expect(call('GET', '/api/admin/agency-disputes', U.admin), 200, 'yönetici listeler');
    assert.ok(lst.disputes.some((d) => d.id === d1 && d.openedBy?.id === U.host.id));
    await expect(call('GET', '/api/admin/agency-disputes', U.host), 403, 'kullanıcı yönetim listesini göremez');
    await expect(call('POST', `/api/admin/agency-disputes/${d1}/decide`, U.support, { status: 'in_review' }), 403, 'destek karar veremez');
    await expect(call('POST', `/api/admin/agency-disputes/${d1}/decide`, U.admin, { status: 'resolved' }), 400, 'sonuç yazısız kapanmaz');
    await expect(call('POST', `/api/admin/agency-disputes/${d1}/decide`, U.admin, { status: 'open' }), 400, 'geçersiz hedef durum');
    await expect(call('POST', `/api/admin/agency-disputes/${d1}/decide`, U.admin, { status: 'in_review', resolution: 'Dönem kayıtları istendi.' }), 200);
    const agencyBefore = await agencyOf(U.host);
    await expect(call('POST', `/api/admin/agency-disputes/${d1}/decide`, U.admin, { status: 'resolved', resolution: 'Dönem kaydı doğru; eksik yok.' }), 200);
    await expect(call('POST', `/api/admin/agency-disputes/${d1}/decide`, U.admin, { status: 'in_review' }), 409, 'kapanan kayıt yeniden açılmaz');
    await expect(call('POST', `/api/admin/agency-disputes/${d1}/decide`, U.admin, { status: 'rejected', resolution: 'tekrar' }), 409, 'kapanan kayıt ikinci kez kapanmaz');
    const all = await expect(call('GET', '/api/admin/agency-disputes?status=resolved', U.admin), 200);
    const d = all.disputes.find((x) => x.id === d1);
    assert.equal(d.status, 'resolved');
    assert.equal(d.resolution, 'Dönem kaydı doğru; eksik yok.');
    assert.deepEqual(d.history.map((h) => h.action), ['opened', 'in_review', 'resolved']);
    const audit = (await db.query(`SELECT COUNT(*)::int AS n FROM financial_audit_logs WHERE action = 'agency_dispute_decide' AND reference_id = $1`, [d1])).rows[0].n;
    assert.equal(audit, 2, 'her karar denetim kaydında');
    // Aynı konu kapanınca yeniden bildirilebilir (benzersizlik yalnız açık kayıtlar için).
    const again = await call('POST', '/api/agency-disputes', U.host, { agencyId: U.B.id, topic: 'earnings', body: 'Kapanan konu için yeni bildirim.' });
    assert.equal(again.status, 201, JSON.stringify(again.body));
    assert.equal(await agencyOf(U.host), agencyBefore, 'karar ajans üyeliğini değiştirmez');
    assert.deepEqual(await snapshot(), money0, 'hiçbir Coin / elmas bakiyesi değişmedi');
    const pend = await expect(call('GET', '/api/admin/overview/pending', U.admin), 200);
    assert.equal(typeof pend.disputes, 'number', 'bekleyen işler sayacında uyuşmazlık');
  });

  test('M1: maaş geri dönüş önizlemesi yalnız okur', async () => {
    const table = async () => (await db.query(
      `SELECT md5(string_agg(level || ':' || diamonds || ':' || salary1_cents || ':' || salary2_cents || ':' || agency_cents, ',' ORDER BY level)) AS h
       FROM host_pay_levels`,
    )).rows[0].h;
    const audit = async () => (await db.query(`SELECT COUNT(*)::int AS n FROM financial_audit_logs WHERE admin_id = $1`, [U.admin.id])).rows[0].n;
    const h0 = await table(); const a0 = await audit();
    await expect(call('POST', '/api/admin/pay-levels/preview', U.support, {}), 403, 'destek rolü göremez');
    await expect(call('POST', '/api/admin/pay-levels/preview', U.host, {}), 403, 'kullanıcı göremez');
    // Varsayılan senaryolar kayıtlı paketlerden gelir (CI'da e2e verisiyle değişmiş olabilir): beklenti veritabanından.
    const saved = (await db.query(`SELECT * FROM host_pay_levels ORDER BY level`)).rows;
    const hasDealer = (await db.query(`SELECT COUNT(*)::int AS n FROM dealer_packages WHERE active AND price_try > 0`)).rows[0].n > 0;
    const hasWeb = (await db.query(`SELECT COUNT(*)::int AS n FROM coin_packages WHERE is_active AND price_cents > 0 AND currency = 'TRY'`)).rows[0].n > 0;
    const cur = await expect(call('POST', '/api/admin/pay-levels/preview', U.admin, { kind: 'audio' }), 200);
    assert.equal(cur.proposed, null);
    const keys = cur.current.map((s) => s.key);
    assert.equal(keys.includes('dealer_low') && keys.includes('dealer_high'), hasDealer, keys.join(','));
    assert.equal(keys.includes('web'), hasWeb, keys.join(','));
    for (const sc of cur.current) assert.equal(sc.rows.length, saved.length, `${sc.key}: her seviye hesaplanır`);
    if (hasDealer) {
      const low = cur.current.find((s) => s.key === 'dealer_low'); const high = cur.current.find((s) => s.key === 'dealer_high');
      assert.ok(high.summary.maxBps >= low.summary.maxBps, 'en cömert paket + kademe bonusu oranı düşürmez');
    }
    // Özel senaryo (1 $ = 10.000 Coin, %15 mağaza payı) ile hesap birebir: seviye 1 beklentisi kayıtlı satırdan.
    const sc = [{ label: 'Deneme 1$=10.000 Coin', coins: '10000', priceCents: 100, storeFeeBps: 1500 }];
    const one = await expect(call('POST', '/api/admin/pay-levels/preview', U.admin, { kind: 'audio', scenarios: sc }), 200);
    const custom = one.current.find((s) => s.key === 'custom1');
    assert.equal(custom.label, 'Deneme 1$=10.000 Coin');
    assert.equal(custom.storeFeeBps, 1500);
    assert.equal(custom.coinsPerUsd, 10000);
    const r1 = saved[0];
    const gross = (BigInt(r1.diamonds) * 100n) / 10000n; const net = (gross * 8500n) / 10000n;
    const s1 = BigInt(r1.salary1_cents); const s2 = BigInt(r1.salary2_cents); const ag = BigInt(r1.agency_cents);
    const pay = (s1 > s2 ? s1 : s2) + ag;
    assert.equal(custom.rows[0].grossCents, String(gross));
    assert.equal(custom.rows[0].netCents, String(net));
    assert.equal(custom.rows[0].payoutCents, String(pay));
    assert.equal(custom.rows[0].payoutBps, net > 0n ? Number((pay * 10000n) / net) : null);
    // Düzenlenen (kaydedilmemiş) tablo: her ödeme yarıya indirilir → oranlar da yaklaşık yarıya iner.
    const half = saved.map((r) => ({
      days: r.required_days, hours: r.required_hours, gameHours: r.game_hours, diamonds: String(r.diamonds),
      salary1Cents: String(BigInt(r.salary1_cents) / 2n), salary2Cents: String(BigInt(r.salary2_cents) / 2n), agencyCents: String(BigInt(r.agency_cents) / 2n),
      vipLevel: r.vip_level, vipDays: r.vip_days, badge: r.badge, specialIdDays: r.special_id_days, specialIdCount: r.special_id_count,
    }));
    const both = await expect(call('POST', '/api/admin/pay-levels/preview', U.admin, { kind: 'audio', levels: half, scenarios: sc }), 200);
    const pc = both.proposed.find((s) => s.key === 'custom1'); const cc = both.current.find((s) => s.key === 'custom1');
    assert.ok(Math.abs(pc.summary.maxBps * 2 - cc.summary.maxBps) <= 5, `${pc.summary.maxBps} ~ ${cc.summary.maxBps}/2`);
    await expect(call('POST', '/api/admin/pay-levels/preview', U.admin, { levels: [{ diamonds: '0' }, { diamonds: '0' }] }), 400, 'geçersiz tablo');
    await expect(call('POST', '/api/admin/pay-levels/preview', U.admin, { scenarios: [{ coins: 1000, priceCents: 100, storeFeeBps: 99999 }] }), 400, 'geçersiz senaryo');
    assert.equal(await table(), h0, 'kayıtlı maaş tablosu değişmedi');
    assert.equal(await audit(), a0, 'önizleme denetim kaydı / yazma üretmez');
  });

  test('M2: hazır tarife yalnız okur, kotaları ve şartları korur', async () => {
    const hash = async (t) => (await db.query(
      `SELECT md5(string_agg(level || ':' || diamonds || ':' || salary1_cents || ':' || salary2_cents || ':' || agency_cents, ',' ORDER BY level)) AS h FROM ${t}`,
    )).rows[0].h;
    const audit = async () => (await db.query(`SELECT COUNT(*)::int AS n FROM financial_audit_logs WHERE admin_id = $1`, [U.admin.id])).rows[0].n;
    const h0 = [await hash('host_pay_levels'), await hash('host_pay_levels_video')]; const a0 = await audit();
    await expect(call('GET', '/api/admin/pay-levels/presets', U.support), 403, 'destek rolü göremez');
    await expect(call('GET', '/api/admin/pay-levels/presets', U.host), 403, 'kullanıcı göremez');
    for (const [kind, t] of [['audio', 'host_pay_levels'], ['video', 'host_pay_levels_video']]) {
      const saved = (await db.query(`SELECT * FROM ${t} ORDER BY level`)).rows;
      const r = await expect(call('GET', `/api/admin/pay-levels/presets?kind=${kind}`, U.admin), 200);
      assert.equal(r.kind, kind);
      assert.deepEqual(r.plans.map((p) => p.key), ['A', 'B']);
      for (const p of r.plans) {
        assert.equal(p.levels.length, saved.length, `${kind}/${p.key}: her seviye`);
        p.levels.forEach((l, i) => {
          const b = saved[i];
          assert.deepEqual(
            [l.level, l.days, l.hours, l.gameHours, l.diamonds, l.vipLevel, l.vipDays, l.badge, l.specialIdDays, l.specialIdCount],
            [b.level, b.required_days, b.required_hours, b.game_hours, String(b.diamonds), b.vip_level, b.vip_days, b.badge, b.special_id_days, b.special_id_count],
            `${kind}/${p.key} L${b.level}: kota, şart ve ödül aynı`,
          );
          assert.equal(BigInt(l.salary2Cents) % 100n, 0n, 'tam dolar');
          assert.ok(l.shareBps > 0 && l.shareBps <= 7000, `pay ${l.shareBps}`);
        });
      }
      // Önerilen tablo, önizleme ucundan geçer (owner kaydetmeden önce bunu görür).
      const sc = [{ label: 'Deneme', coins: '10500', priceCents: 100, storeFeeBps: 0 }];
      const prev = await expect(call('POST', '/api/admin/pay-levels/preview', U.admin, { kind, levels: r.plans[0].levels, scenarios: sc }), 200);
      const pc = prev.proposed.find((x) => x.key === 'custom1');
      assert.equal(pc.rows.length, saved.length, 'önizleme her seviyeyi hesapladı');
      assert.ok(pc.summary.maxBps <= (kind === 'video' ? 7500 : 6500), `Plan A en yüksek geri dönüş ${pc.summary.maxBps}`);
    }
    assert.deepEqual([await hash('host_pay_levels'), await hash('host_pay_levels_video')], h0, 'kayıtlı tablolar değişmedi');
    assert.equal(await audit(), a0, 'hazır tarife denetim kaydı / yazma üretmez');
  });

  test('M3: owner tarifeyi kaydeder, önceki tablo denetim kaydından geri yüklenir', async () => {
    const hash = async () => (await db.query(
      `SELECT md5(string_agg(level || ':' || diamonds || ':' || salary1_cents || ':' || salary2_cents || ':' || agency_cents, ',' ORDER BY level)) AS h FROM host_pay_levels`,
    )).rows[0].h;
    const prevOwners = process.env.OWNER_USER_IDS;
    process.env.OWNER_USER_IDS = U.admin.id; // owner + 2FA'lı oturum (requireOwner gevşetilmez)
    // Veritabanı koruması (migration 128): maaş tablosunu yalnız finance_owners'taki hesap yazabilir. Canlıda bu satırı
    // yalnız sunucu (süper kullanıcı) ekler; test veritabanında test ekler ve sonunda siler.
    await db.query(`INSERT INTO finance_owners(user_id) VALUES($1) ON CONFLICT DO NOTHING`, [U.admin.id]);
    try {
      await expect(call('GET', '/api/admin/pay-levels/previous', U.support), 403, 'destek rolü göremez');
      // Görüntülü tablonun geçmişi (CI'da e2e aynı veritabanında görüntülü tabloyu kaydetmiş olabilir): sesli kayıtlar ona dokunmamalı.
      const videoBefore = await expect(call('GET', '/api/admin/pay-levels/previous?kind=video', U.admin), 200);
      const h0 = await hash();
      const l1 = async () => (await db.query(`SELECT salary2_cents::text AS s FROM host_pay_levels WHERE level = 1`)).rows[0].s;
      const s0 = await l1();
      const planA = (await expect(call('GET', '/api/admin/pay-levels/presets?kind=audio', U.admin), 200)).plans.find((p) => p.key === 'A');
      await expect(call('PUT', '/api/admin/pay-levels', U.admin, { kind: 'audio', levels: planA.levels }), 200, 'Plan A kaydı');
      assert.equal(await l1(), planA.levels[0].salary2Cents, 'tablo Plan A tutarlarına geçti');
      assert.notEqual(await hash(), h0);
      // Geri dönüş: önceki tablo denetim kaydından okunur (kaydetmez), owner aynı uçla geri kaydeder.
      const prev = await expect(call('GET', '/api/admin/pay-levels/previous?kind=audio', U.admin), 200);
      assert.ok(prev.savedAt, 'kayıt zamanı');
      assert.equal(prev.levels[0].salary2Cents, s0, 'önceki tablo eski tutarları taşır');
      assert.equal(await l1(), planA.levels[0].salary2Cents, 'önceki tabloyu okumak tabloyu değiştirmez');
      await expect(call('PUT', '/api/admin/pay-levels', U.admin, { kind: 'audio', levels: prev.levels }), 200, 'geri dönüş kaydı');
      assert.equal(await hash(), h0, 'tablo birebir eski hâline döndü');
      const again = await expect(call('GET', '/api/admin/pay-levels/previous?kind=audio', U.admin), 200);
      assert.equal(again.levels[0].salary2Cents, planA.levels[0].salary2Cents, 'zincir: son kayıttan önceki tablo artık Plan A');
      const videoAfter = await expect(call('GET', '/api/admin/pay-levels/previous?kind=video', U.admin), 200);
      assert.deepEqual(videoAfter, videoBefore, 'sesli tablo kayıtları görüntülü tablonun geçmişini değiştirmez');
      const rows = (await db.query(
        `SELECT jsonb_array_length(metadata->'before') AS n FROM financial_audit_logs WHERE admin_id = $1 AND action = 'pay_levels_update' ORDER BY created_at`, [U.admin.id],
      )).rows;
      assert.equal(rows.length, 2, 'iki kayıt, ikisi de denetimde');
      for (const r of rows) assert.equal(r.n, prev.levels.length, 'her kayıt önceki tablonun tamamını saklar');
    } finally {
      if (prevOwners === undefined) delete process.env.OWNER_USER_IDS; else process.env.OWNER_USER_IDS = prevOwners;
      await db.query(`DELETE FROM finance_owners WHERE user_id = $1`, [U.admin.id]);
    }
  });
});
