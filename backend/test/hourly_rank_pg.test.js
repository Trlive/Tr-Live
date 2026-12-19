// Saatlik sıralama ve ödülleri — gerçek PostgreSQL. Yalnız izole test veritabanında.
//  H1 kapanış sonucu gift_transactions toplamıyla birebir; kendine hediye ve banlı hesap sayılmaz; eşitlikte önce ulaşan önde
//  H2 aynı saat iki kez / iki sunucuda aynı anda kapatılsa da sonuç ve ödül BİR kez yazılır
//  H3 kademeler: 1. → 24 sa, 2-3 → 12 sa, 4-10 → 6 sa rozet; eşya süreli verilir, tekrarında süresi uzar; profilde rozet görünür
//  H4 saat sınırı UTC: hh:59:59.999 o saate, (hh+1):00:00 sonraki saate sayılır
//  H5 ödüller kapalıyken sonuç kaydedilir ama rozet/eşya verilmez
//  H7 HTTP: canlı liste (bitiş zamanı, kendi sıram), geçmiş saat, ödül geçmişi; panel ayarı yalnız yöneticiye, Coin ödülü reddedilir
//  H6 Coin / Elmas bakiyeleri kapanıştan etkilenmez; Coin/Elmas ödülü ve boşluklu kademe reddedilir
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

const skip = !process.env.DATABASE_URL && 'DATABASE_URL yok';
process.env.NODE_ENV ||= 'test';
const rnd = () => Math.random().toString(36).slice(2, 10);

describe('Saatlik sıralama (PostgreSQL)', { skip, timeout: 60000 }, () => {
  let db; let hr; let users; let views; let frameId; let origCfg;
  const U = {};
  const H = new Date('2020-03-04T10:00:00.000Z');
  const H2 = new Date('2020-03-04T11:00:00.000Z');
  const H3 = new Date('2020-03-04T12:00:00.000Z');
  const gift = (s, r, amount, at, diamond = null) => db.query(
    `INSERT INTO gift_transactions(sender_id, receiver_id, quantity, coin_amount, diamond_amount, created_at) VALUES($1,$2,1,$3,$4,$5)`,
    [U[s].id, U[r].id, String(amount), diamond == null ? null : String(diamond), at],
  );
  const at = (h, min, ms = 0) => new Date(h.getTime() + min * 60e3 + ms);
  const results = async (h, kind) => (await db.query(
    `SELECT rank, user_id, total::text, badge_until FROM hourly_rank_results WHERE hour = $1 AND kind = $2 ORDER BY rank`, [h, kind])).rows;
  const clean = () => db.query(`DELETE FROM hourly_rank_settlements WHERE hour = ANY($1::timestamptz[])`, [[H, H2, H3]]);

  before(async () => {
    db = await import('../src/infrastructure/database/database.js');
    hr = await import('../src/modules/analytics/hourly_rank.service.js');
    users = await import('../src/modules/users/users.service.js');
    views = await import('../src/shared/utils/views.js');
    for (const k of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'ban', 'host']) {
      U[k] = (await db.query(`INSERT INTO users(username, display_name, coins, diamonds) VALUES($1,$1,1000,1000) RETURNING id`, ['hr_' + k + '_' + rnd()])).rows[0];
    }
    await db.query(`UPDATE users SET account_status = 'banned' WHERE id = $1`, [U.ban.id]);
    frameId = (await db.query(`INSERT INTO frames(name, image_url) VALUES($1, '/x.webp') RETURNING id`, ['hr_frame_' + rnd()])).rows[0].id;
    origCfg = (await db.query(`SELECT enabled, min_total, tiers FROM hourly_rank_config WHERE id = TRUE`)).rows[0];
    await clean();
  });

  after(async () => {
    if (!db) return;
    await clean().catch(() => {});
    if (origCfg) await db.query(`UPDATE hourly_rank_config SET enabled = $1, min_total = $2, tiers = $3 WHERE id = TRUE`, [origCfg.enabled, origCfg.min_total, JSON.stringify(origCfg.tiers)]).catch(() => {});
    const ids = Object.values(U).map((u) => u.id);
    await db.query(`DELETE FROM gift_transactions WHERE sender_id = ANY($1::uuid[]) OR receiver_id = ANY($1::uuid[])`, [ids]).catch(() => {});
    await db.query(`DELETE FROM inventory_items WHERE user_id = ANY($1::uuid[])`, [ids]).catch(() => {});
    await db.query(`DELETE FROM financial_audit_logs WHERE admin_id = ANY($1::uuid[])`, [ids]).catch(() => {});
    await db.query(`DELETE FROM user_sessions WHERE user_id = ANY($1::uuid[])`, [ids]).catch(() => {});
    await db.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [ids]).catch(() => {});
    await db.query(`DELETE FROM frames WHERE id = $1`, [frameId]).catch(() => {});
    await new Promise((r) => (server ? server.close(r) : r()));
    await db.pool?.end?.().catch?.(() => {});
  });

  test('H1 + H2 + H3 + H6: doğru sıra, bir kez, kademe rozetleri, bakiyeler değişmez', async () => {
    const tiers = await hr.validateTiers([
      { from: 1, to: 1, badgeHours: 24, items: [{ category: 'frame', itemKey: frameId, hours: 24 }] },
      { from: 2, to: 3, badgeHours: 12, items: [] },
      { from: 4, to: 10, badgeHours: 6, items: [] },
    ]);
    await db.query(`UPDATE hourly_rank_config SET enabled = TRUE, min_total = 1, tiers = $1 WHERE id = TRUE`, [JSON.stringify(tiers)]);

    // Alan (yayıncı) tarafı: host 500 + şanslı hediyede alıcı payı 40 (coin 400) → 540; b 300; c ve d 200'de eşit (c önce ulaştı).
    await gift('a', 'host', 500, at(H, 1));
    await gift('a', 'host', 400, at(H, 2), 40);
    await gift('e', 'b', 300, at(H, 3));
    await gift('f', 'c', 200, at(H, 4));
    await gift('g', 'd', 200, at(H, 5));
    await gift('host', 'host', 99999, at(H, 6)); // kendine hediye: sayılmaz
    await gift('a', 'ban', 99999, at(H, 7)); // banlı hesap ödül almaz
    for (const [i, k] of ['h', 'i', 'j', 'k', 'l', 'e', 'f', 'g'].entries()) await gift('a', k, 10 + i, at(H, 10 + i));

    const before = (await db.query(`SELECT id, coins::text, diamonds::text FROM users WHERE id = ANY($1::uuid[]) ORDER BY id`, [Object.values(U).map((u) => u.id)])).rows;

    // İki sunucu aynı anda kapatır: biri sonuç yazar, diğeri null döner.
    const [w1, w2] = await Promise.all([hr.settleHour(H, { notify: false }), hr.settleHour(H, { notify: false })]);
    assert.equal([w1, w2].filter(Boolean).length, 1, 'yalnız bir kapanış');
    assert.equal(await hr.settleHour(H, { notify: false }), null, 'tekrar kapatma yok sayılır');

    const rec = await results(H, 'receivers');
    assert.equal(rec.length, 10, 'ilk 10');
    assert.deepEqual(rec.slice(0, 4).map((r) => [r.user_id, r.total]), [[U.host.id, '540'], [U.b.id, '300'], [U.c.id, '200'], [U.d.id, '200']]);
    assert.ok(!rec.some((r) => r.user_id === U.ban.id), 'banlı hesap listede yok');
    // Finans kaydıyla birebir: her satır gift_transactions'tan bağımsız hesaplanan toplamla aynı.
    for (const r of rec) {
      const t = (await db.query(`SELECT SUM(COALESCE(diamond_amount, coin_amount))::text AS t FROM gift_transactions
        WHERE receiver_id = $1 AND sender_id <> receiver_id AND created_at >= $2 AND created_at < $3`, [r.user_id, H, H2])).rows[0].t;
      assert.equal(r.total, t);
    }
    const snd = await results(H, 'senders');
    assert.equal(snd[0].user_id, U.a.id);
    assert.ok(!snd.some((r) => r.user_id === U.host.id && r.total === '99999'), 'kendine hediye gönderen tarafında da sayılmaz');

    // Kademe süreleri (NOW() + saat; 1 dk tolerans).
    const hoursLeft = (r) => (new Date(r.badge_until) - Date.now()) / 3600e3;
    assert.ok(Math.abs(hoursLeft(rec[0]) - 24) < 0.05);
    assert.ok(Math.abs(hoursLeft(rec[1]) - 12) < 0.05 && Math.abs(hoursLeft(rec[2]) - 12) < 0.05);
    assert.ok(Math.abs(hoursLeft(rec[3]) - 6) < 0.05 && Math.abs(hoursLeft(rec[9]) - 6) < 0.05);

    // 1.'ye (alan ve gönderen tarafı) süreli çerçeve verildi, takıldı; ödül bir kez.
    const inv = (await db.query(`SELECT user_id, expires_at, metadata FROM inventory_items WHERE item_type = 'frame' AND item_key = $1`, [frameId])).rows;
    assert.deepEqual(inv.map((x) => x.user_id).sort(), [U.host.id, U.a.id].sort());
    assert.ok(inv.every((x) => x.metadata.equipped === true));

    // Profilde rozet: en iyi sırası.
    const pu = views.publicUser(await users.loadPublicRow(U.host.id), null);
    assert.equal(pu.hourlyBadge.rank, 1);
    assert.equal(pu.hourlyBadge.kind, 'receivers');
    assert.equal(views.publicUser(await users.loadPublicRow(U.ban.id), null).hourlyBadge, null);

    // Bir sonraki saat de 1. olursa aynı çerçevenin süresi uzar (yeni satır açılmaz).
    await gift('a', 'host', 50, at(H2, 1));
    await hr.settleHour(H2, { notify: false });
    const inv2 = (await db.query(`SELECT expires_at FROM inventory_items WHERE item_type = 'frame' AND item_key = $1 AND user_id = $2`, [frameId, U.host.id])).rows;
    assert.equal(inv2.length, 1);
    assert.ok(new Date(inv2[0].expires_at) - new Date(inv.find((x) => x.user_id === U.host.id).expires_at) > 23.9 * 3600e3);

    // H6: Coin / Elmas hiç değişmedi.
    const after = (await db.query(`SELECT id, coins::text, diamonds::text FROM users WHERE id = ANY($1::uuid[]) ORDER BY id`, [Object.values(U).map((u) => u.id)])).rows;
    assert.deepEqual(after, before);

    const mine = await hr.myHourlyRewards(U.host.id);
    assert.equal(mine.length, 2);
    assert.equal(mine[0].rank, 1);
    assert.equal(mine[1].items[0].category, 'frame');
  });

  test('H4 saat sınırı UTC', async () => {
    await gift('k', 'l', 7, at(H3, 0, -1)); // H2'nin son milisaniyesi — H2 zaten kapalı, bu yüzden H3'e girmemeli
    await gift('k', 'l', 11, at(H3, 0));
    await gift('k', 'l', 13, at(H3, 59, 59999));
    await gift('k', 'l', 1000, new Date(H3.getTime() + 3600e3)); // sonraki saat
    const top = await hr.hourlyRanking('receivers', H3, new Date(H3.getTime() + 3600e3));
    assert.equal(top.find((r) => r.user_id === U.l.id).total, '24');
  });

  test('H5 ödüller kapalıyken sonuç var, rozet yok', async () => {
    await db.query(`UPDATE hourly_rank_config SET enabled = FALSE WHERE id = TRUE`);
    const w = await hr.settleHour(H3, { notify: false });
    assert.deepEqual(w, []);
    const r = await results(H3, 'receivers');
    assert.equal(r[0].user_id, U.l.id);
    assert.equal(r[0].badge_until, null);
  });

  test('H6 doğrulayıcı: Coin/Elmas ödülü, boşluklu kademe ve 10. sıradan ötesi reddedilir', async () => {
    await assert.rejects(hr.validateTiers([{ from: 1, to: 1, badgeHours: 24, items: [{ type: 'coins', amount: 100 }] }]), /Coin\/Elmas/);
    await assert.rejects(hr.validateTiers([{ from: 1, to: 1, badgeHours: 24 }, { from: 3, to: 5, badgeHours: 6 }]), /boşluksuz/);
    await assert.rejects(hr.validateTiers([{ from: 1, to: 11, badgeHours: 24 }]), /Bitiş sırası/);
    await assert.rejects(hr.validateTiers([{ from: 1, to: 1, badgeHours: 24, items: [{ category: 'frame', itemKey: '00000000-0000-0000-0000-000000000000', hours: 5 }] }]), /bulunamadı/);
  });
  let server; let base;
  const call = async (method, path, token, body) => {
    const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };

  test('H7 HTTP uçları', async () => {
    const { signToken } = await import('../src/middleware/authentication/auth.js');
    const { signAccess } = await import('../src/modules/users/sessions.service.js');
    const { app } = await import('../src/app.js');
    await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
    base = `http://127.0.0.1:${server.address().port}`;
    const userRow = (await db.query(`SELECT * FROM users WHERE id = $1`, [U.host.id])).rows[0];
    const ut = signToken(userRow);
    const adm = (await db.query(`INSERT INTO users(username, display_name, system_role, totp_enabled_at) VALUES($1,$1,'admin',NOW()) RETURNING *`, ['hr_adm_' + rnd()])).rows[0];
    U.adm = adm;
    const sid = (await db.query(`INSERT INTO user_sessions(user_id, refresh_hash, expires_at, mfa_at) VALUES($1,$2,NOW() + INTERVAL '1 hour',NOW()) RETURNING id`, [adm.id, rnd().padEnd(64, '0')])).rows[0].id;
    const at = signAccess(adm, sid);

    const live = await call('GET', '/api/leaderboards/hourly?kind=receivers', ut);
    assert.equal(live.status, 200);
    assert.ok(new Date(live.body.endsAt) - new Date(live.body.hourStart) === 3600e3);
    assert.ok(live.body.me && Array.isArray(live.body.entries) && Array.isArray(live.body.tiers));
    assert.equal((await call('GET', '/api/leaderboards/hourly?kind=hepsi', ut)).status, 400);

    const past = await call('GET', `/api/leaderboards/hourly/results?kind=receivers&hour=${H.toISOString()}`, ut);
    assert.equal(past.status, 200);
    assert.equal(past.body.entries[0].user.id, U.host.id);
    assert.equal(past.body.entries[0].total, '540');
    assert.equal((await call('GET', '/api/leaderboards/hourly/results?hour=dun', ut)).status, 400);

    const mine = await call('GET', '/api/leaderboards/hourly/my-rewards', ut);
    assert.equal(mine.status, 200);
    assert.ok(mine.body.rewards.length >= 1);

    assert.equal((await call('GET', '/api/admin/hourly-ranking', ut)).status, 403, 'normal kullanıcı panel ayarını göremez');
    assert.equal((await call('PUT', '/api/admin/hourly-ranking', ut, { enabled: false })).status, 403);
    const cfg = await call('GET', '/api/admin/hourly-ranking', at);
    assert.equal(cfg.status, 200);
    const bad = await call('PUT', '/api/admin/hourly-ranking', at, { tiers: [{ from: 1, to: 1, badgeHours: 24, items: [{ type: 'coins', amount: 5 }] }] });
    assert.equal(bad.status, 400);
    const ok = await call('PUT', '/api/admin/hourly-ranking', at, { minTotal: 50, tiers: [{ from: 1, to: 3, badgeHours: 8 }] });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.config.minTotal, 50);
    assert.equal(ok.body.config.tiers[0].badgeHours, 8);
    const audit = (await db.query(`SELECT 1 FROM financial_audit_logs WHERE admin_id = $1 AND action = 'hourly_ranking_config'`, [adm.id])).rowCount;
    assert.equal(audit, 1, 'ayar değişikliği denetim kaydına yazılır');
  });

});
