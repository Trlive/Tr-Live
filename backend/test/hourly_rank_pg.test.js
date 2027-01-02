// Saatlik sıralama ve ödülleri — gerçek PostgreSQL. Yalnız izole test veritabanında.
//  H1 kapanış sonucu gift_transactions toplamıyla birebir (yayıncıda yalnız görüntülü oda hediyeleri); kendine hediye ve banlı hesap sayılmaz; eşitlikte önce ulaşan önde
//  H2 aynı saat iki kez / iki sunucuda aynı anda kapatılsa da sonuç ve ödül BİR kez yazılır
//  H3 kademeler: destekçide 1. seçilen süre, yayıncıda hepsi 1 sa; eşya süreli verilir, tekrarında süresi uzar; profil rozeti YOK (2.198.0)
//  H4 saat sınırı UTC: hh:59:59.999 o saate, (hh+1):00:00 sonraki saate sayılır
//  H5 ödüller kapalıyken sonuç kaydedilir ama eşya verilmez
//  H7 HTTP: canlı liste (bitiş zamanı, kendi sıram), geçmiş saat, ödül geçmişi; panel ayarı yalnız yöneticiye, Coin ödülü reddedilir
//  H6 Coin / Elmas bakiyeleri kapanıştan etkilenmez; Coin/Elmas ödülü ve boşluklu kademe reddedilir
//  H8 şampiyon: 1. yayıncıya cinsiyet rengine göre set + özel oda/profil kartı; ilk 3 destekçiye set; 1M ve üzerinde 1. yayıncı ve
//     1. destekçiye 10.000 Coin (bir kez, 'event_reward'); 1M altı Coin yok; odası listenin en üstünde "Saatlik 1";
//     Coin ayarını owner olmayan yönetici değiştiremez, veritabanı tetikleyicisi doğrudan yazımı da reddeder
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

const skip = !process.env.DATABASE_URL && 'DATABASE_URL yok';
process.env.NODE_ENV ||= 'test';
const rnd = () => Math.random().toString(36).slice(2, 10);

describe('Saatlik sıralama (PostgreSQL)', { skip, timeout: 60000 }, () => {
  let db; let hr; let pinSvc; let users; let views; let frameId; let origCfg;
  const U = {};
  const H = new Date('2020-03-04T10:00:00.000Z');
  const H2 = new Date('2020-03-04T11:00:00.000Z');
  const H3 = new Date('2020-03-04T12:00:00.000Z');
  const rooms = {};
  const gift = (s, r, amount, at, diamond = null, room = 'video') => db.query(
    `INSERT INTO gift_transactions(sender_id, receiver_id, quantity, coin_amount, diamond_amount, created_at, room_id) VALUES($1,$2,1,$3,$4,$5,$6)`,
    [U[s].id, U[r].id, String(amount), diamond == null ? null : String(diamond), at, rooms[room] ?? null],
  );
  const mkRoom = async (owner, type) => (await db.query(
    `INSERT INTO rooms(name, room_type, seat_count, owner_id, tags, theme, room_number) VALUES($1,$2,8,$3,'{}','default',$4) RETURNING id`,
    [`hr ${type}`, type, U[owner].id, 800000000 + Math.floor(Math.random() * 99999999)])).rows[0].id;
  const at = (h, min, ms = 0) => new Date(h.getTime() + min * 60e3 + ms);
  const results = async (h, kind) => (await db.query(
    `SELECT rank, user_id, total::text, badge_until, rewards FROM hourly_rank_results WHERE hour = $1 AND kind = $2 ORDER BY rank`, [h, kind])).rows;
  const H8 = new Date('2020-03-05T10:00:00.000Z');
  const clean = () => db.query(`DELETE FROM hourly_rank_settlements WHERE hour = ANY($1::timestamptz[])`, [[H, H2, H3, H8]]);

  before(async () => {
    db = await import('../src/infrastructure/database/database.js');
    hr = await import('../src/modules/analytics/hourly_rank.service.js');
    pinSvc = await import('../src/modules/rooms/hourly_pin.service.js');
    users = await import('../src/modules/users/users.service.js');
    views = await import('../src/shared/utils/views.js');
    for (const k of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'ban', 'host']) {
      U[k] = (await db.query(`INSERT INTO users(username, display_name, coins, diamonds) VALUES($1,$1,1000,1000) RETURNING id`, ['hr_' + k + '_' + rnd()])).rows[0];
    }
    await db.query(`UPDATE users SET account_status = 'banned' WHERE id = $1`, [U.ban.id]);
    rooms.video = await mkRoom('a', 'video');
    rooms.audio = await mkRoom('a', 'audio');
    frameId = (await db.query(`INSERT INTO frames(name, image_url) VALUES($1, '/x.webp') RETURNING id`, ['hr_frame_' + rnd()])).rows[0].id;
    origCfg = (await db.query(`SELECT enabled, min_total, tiers, champion FROM hourly_rank_config WHERE id = TRUE`)).rows[0];
    await clean();
  });

  after(async () => {
    if (!db) return;
    await clean().catch(() => {});
    if (origCfg) await db.query(`UPDATE hourly_rank_config SET enabled = $1, min_total = $2, tiers = $3, champion = champion || $4::jsonb WHERE id = TRUE`, [origCfg.enabled, origCfg.min_total, JSON.stringify(origCfg.tiers), JSON.stringify({ pinMinutes: origCfg.champion.pinMinutes })]).catch(() => {});
    const ids = Object.values(U).map((u) => u.id);
    await db.query(`DELETE FROM wallet_transactions WHERE user_id = ANY($1::uuid[])`, [ids]).catch(() => {});
    await db.query(`DELETE FROM gift_transactions WHERE sender_id = ANY($1::uuid[]) OR receiver_id = ANY($1::uuid[])`, [ids]).catch(() => {});
    await db.query(`DELETE FROM rooms WHERE owner_id = ANY($1::uuid[])`, [ids]).catch(() => {});
    await db.query(`DELETE FROM inventory_items WHERE user_id = ANY($1::uuid[])`, [ids]).catch(() => {});
    await db.query(`DELETE FROM financial_audit_logs WHERE admin_id = ANY($1::uuid[])`, [ids]).catch(() => {});
    await db.query(`DELETE FROM user_sessions WHERE user_id = ANY($1::uuid[])`, [ids]).catch(() => {});
    await db.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [ids]).catch(() => {});
    await db.query(`DELETE FROM frames WHERE id = $1`, [frameId]).catch(() => {});
    await new Promise((r) => (server ? server.close(r) : r()));
    await db.pool?.end?.().catch?.(() => {});
  });

  test('H1 + H2 + H3 + H6: doğru sıra, bir kez, kademe eşyası, bakiyeler değişmez', async () => {
    const tiers = await hr.validateTiers([
      { from: 1, to: 1, items: [{ category: 'frame', itemKey: frameId, hours: 24 }] },
      { from: 2, to: 3, items: [] },
      { from: 4, to: 10, items: [] },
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
    // Sesli oda ve odasız hediye yayıncı sıralamasına girmez, gönderenin sırasına girer.
    await gift('b', 'd', 60000, at(H, 8), null, 'audio');
    await gift('b', 'd', 60000, at(H, 9), null, 'none');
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
      const t = (await db.query(`SELECT SUM(COALESCE(diamond_amount, coin_amount))::text AS t FROM gift_transactions g JOIN rooms r ON r.id = g.room_id AND r.room_type = 'video'
        WHERE receiver_id = $1 AND sender_id <> receiver_id AND g.created_at >= $2 AND g.created_at < $3`, [r.user_id, H, H2])).rows[0].t;
      assert.equal(r.total, t);
    }
    const snd = await results(H, 'senders');
    assert.deepEqual([snd[0].user_id, snd[0].total], [U.b.id, '120000'], 'destekçide sesli oda hediyesi de sayılır');
    assert.equal(snd[1].user_id, U.a.id);
    assert.ok(!snd.some((r) => r.user_id === U.host.id && r.total === '99999'), 'kendine hediye gönderen tarafında da sayılmaz');

    assert.ok([...rec, ...snd].every((r) => r.badge_until === null), 'saatlik rozet verilmez');

    // 1.'ye (alan ve gönderen tarafı) süreli çerçeve verildi, takıldı; ödül bir kez.
    const inv = (await db.query(`SELECT user_id, expires_at, metadata FROM inventory_items WHERE item_type = 'frame' AND item_key = $1`, [frameId])).rows;
    assert.deepEqual(inv.map((x) => x.user_id).sort(), [U.host.id, U.b.id].sort());
    assert.ok(inv.every((x) => x.metadata.equipped === true));
    const frameLeft = (id) => Math.round((new Date(inv.find((x) => x.user_id === id).expires_at) - Date.now()) / 3600e3);
    assert.deepEqual([frameLeft(U.host.id), frameLeft(U.b.id)], [1, 24], 'kademe eşyası: yayıncıda 1 saat, destekçide seçilen süre');

    assert.equal('hourlyBadge' in views.publicUser(await users.loadPublicRow(U.host.id), null), false, 'profilde saatlik rozet yok');

    // Bir sonraki saat de 1. olursa aynı çerçevenin süresi uzar (yeni satır açılmaz).
    await gift('a', 'host', 50, at(H2, 1));
    await hr.settleHour(H2, { notify: false });
    const inv2 = (await db.query(`SELECT expires_at FROM inventory_items WHERE item_type = 'frame' AND item_key = $1 AND user_id = $2`, [frameId, U.host.id])).rows;
    assert.equal(inv2.length, 1);
    const added = new Date(inv2[0].expires_at) - new Date(inv.find((x) => x.user_id === U.host.id).expires_at);
    assert.ok(Math.abs(added - 3600e3) < 5e3, 'süre 1 saat uzar');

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

  test('H5 ödüller kapalıyken sonuç var, ödül yok', async () => {
    await db.query(`UPDATE hourly_rank_config SET enabled = FALSE WHERE id = TRUE`);
    const w = await hr.settleHour(H3, { notify: false });
    assert.deepEqual(w, []);
    const r = await results(H3, 'receivers');
    assert.equal(r[0].user_id, U.l.id);
    assert.deepEqual(r[0].rewards, []);
  });

  test('H6 doğrulayıcı: Coin/Elmas ödülü, boşluklu kademe ve 10. sıradan ötesi reddedilir', async () => {
    await assert.rejects(hr.validateTiers([{ from: 1, to: 1, items: [{ type: 'coins', amount: 100 }] }]), /Coin\/Elmas/);
    await assert.rejects(hr.validateTiers([{ from: 1, to: 1 }, { from: 3, to: 5 }]), /boşluksuz/);
    await assert.rejects(hr.validateTiers([{ from: 1, to: 11 }]), /Bitiş sırası/);
    await assert.rejects(hr.validateTiers([{ from: 1, to: 1, items: [{ category: 'frame', itemKey: '00000000-0000-0000-0000-000000000000', hours: 5 }] }]), /bulunamadı/);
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
    const bad = await call('PUT', '/api/admin/hourly-ranking', at, { tiers: [{ from: 1, to: 1, items: [{ type: 'coins', amount: 5 }] }] });
    assert.equal(bad.status, 400);
    const ok = await call('PUT', '/api/admin/hourly-ranking', at, { minTotal: 50, tiers: [{ from: 1, to: 3, items: [{ category: 'frame', itemKey: frameId, hours: 8 }] }] });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.config.minTotal, 50);
    assert.equal(ok.body.config.tiers[0].items[0].hours, 8);
    const audit = (await db.query(`SELECT 1 FROM financial_audit_logs WHERE admin_id = $1 AND action = 'hourly_ranking_config'`, [adm.id])).rowCount;
    assert.equal(audit, 1, 'ayar değişikliği denetim kaydına yazılır');
  });


  test('H8 şampiyon ödülleri, Coin eşiği, oda sabitleme, Coin ayar koruması', async () => {
    const cfg0 = (await db.query(`SELECT champion FROM hourly_rank_config WHERE id = TRUE`)).rows[0].champion;
    assert.equal(cfg0.coinAmount, 10000, 'migration 160: sahibin kararı 10.000 Coin');
    assert.equal(cfg0.coinMinTotal, 1000000);
    await db.query(`UPDATE hourly_rank_config SET enabled = TRUE, min_total = 1, tiers = $1 WHERE id = TRUE`, [JSON.stringify(hr.DEFAULT_TIERS)]);
    await db.query(`UPDATE users SET gender = 'female' WHERE id = $1`, [U.host.id]);
    await db.query(`UPDATE users SET gender = 'male' WHERE id = $1`, [U.a.id]);
    // Yayıncı: host 1.200.000 (1M üstü). Destekçi: a 1.200.000, e 300, f 200, g 100 (4. destekçi set almaz).
    await gift('a', 'host', 1200000, at(H8, 1));
    await gift('e', 'b', 300, at(H8, 2));
    await gift('f', 'c', 200, at(H8, 3));
    await gift('g', 'd', 100, at(H8, 4));
    const coins = async (k) => BigInt((await db.query(`SELECT coins FROM users WHERE id = $1`, [U[k].id])).rows[0].coins);
    const before = { host: await coins('host'), a: await coins('a'), b: await coins('b'), e: await coins('e') };
    const voice = await mkRoom('host', 'audio');
    const room = { id: await mkRoom('host', 'video') };

    const [w1, w2] = await Promise.all([hr.settleHour(H8, { notify: false }), hr.settleHour(H8, { notify: false })]);
    assert.ok((w1 === null) !== (w2 === null), 'tek kapanış');
    assert.equal(await coins('host'), before.host + 10000n, '1. yayıncı 10.000 Coin');
    assert.equal(await coins('a'), before.a + 10000n, '1. destekçi 10.000 Coin');
    assert.equal(await coins('b'), before.b, '2. yayıncı Coin almaz');
    assert.equal(await coins('e'), before.e, '2. destekçi Coin almaz');
    const wt = (await db.query(`SELECT user_id, coin_amount::text FROM wallet_transactions WHERE transaction_type = 'event_reward' AND user_id = ANY($1::uuid[])`, [[U.host.id, U.a.id]])).rows;
    assert.equal(wt.length, 2);
    assert.ok(wt.every((r) => r.coin_amount === '10000'));
    assert.equal(await hr.settleHour(H8, { notify: false }), null, 'tekrar kapatılamaz, Coin ikinci kez yazılmaz');
    assert.equal(await coins('host'), before.host + 10000n);

    // Aynı eşya hâlâ duruyorsa süresi uzar (yeni satır açılmaz); yeni verilenler o saatin notunu taşır.
    const inv = async (k, onlyThisHour = false) => (await db.query(
      `SELECT ii.item_type, COALESCE(fr.image_url, ii.metadata->>'assetUrl') AS url, ii.expires_at FROM inventory_items ii
         LEFT JOIN frames fr ON ii.item_type = 'frame' AND fr.id::text = ii.item_key
        WHERE ii.user_id = $1 AND COALESCE(fr.image_url, ii.metadata->>'assetUrl') LIKE 'style:%'
          AND ($2::text IS NULL OR ii.metadata->>'hourlyReward' LIKE $2) ORDER BY ii.item_type`, [U[k].id, onlyThisHour ? `%${H8.toISOString()}%` : null])).rows;
    const hostInv = await inv('host', true);
    assert.deepEqual(hostInv.map((r) => r.url).sort(), ['style:bubble_champ_pink', 'style:card_aurora', 'style:frame_champ_pink', 'style:live_pink']);
    // Saatlik oda kartı kadın / erkek için aynıdır: önceki saati de kazanan yayıncıda yeni satır açılmaz, süresi uzar.
    const hourlyCard = (await inv('host')).filter((r) => r.url === 'style:room_hourly');
    assert.equal(hourlyCard.length, 1);
    assert.ok(new Date(hourlyCard[0].expires_at) - Date.now() > 3600e3 + 5e3);
    const left = new Date(hostInv[0].expires_at) - Date.now();
    assert.ok(left > 0.98 * 3600e3 && left <= 3600e3 + 5e3, 'yayıncı seti 1 saatlik');
    // e önceki saatlerde de ilk 3 destekçideydi: süresi her kazançta 24 saat uzar.
    const supporterHours = Math.round((new Date((await inv('e'))[0].expires_at) - Date.now()) / 3600e3);
    assert.ok(supporterHours >= 24 && supporterHours % 24 === 0, `destekçi seti günlük (${supporterHours} sa)`);
    assert.deepEqual((await inv('a')).map((r) => r.url).sort(), ['style:bubble_champ_blue', 'style:frame_champ_blue', 'style:live_blue'], 'erkek destekçi mavi set');
    assert.equal((await inv('e')).length, 3, '2. destekçi set alır');
    assert.equal((await inv('f')).length, 3, '3. destekçi set alır');
    assert.equal((await inv('g')).length, 0, '4. destekçi set almaz');
    assert.equal((await inv('b', true)).length, 0, '2. yayıncı şampiyon seti almaz');
    const res = (await db.query(`SELECT coins::text FROM hourly_rank_results WHERE hour = $1 AND kind = 'receivers' AND rank = 1`, [H8])).rows[0];
    assert.equal(res.coins, '10000');

    // Oda listesi: kapanan saat 2020'de, sabitleme süresi geçmiş → sabitleme yok. Saati "şimdi"ye çekince sabitlenir.
    // Aynı veritabanında daha önce koşan testler son saati gerçekten kapatmış olabilir (ilk 15 dakikada sabitleme sürer): ayıklanır.
    await db.query(`DELETE FROM hourly_rank_settlements WHERE hour > $1`, [H8]);
    assert.equal((await pinSvc.hourlyTopHosts()).size, 0);
    const recent = new Date(Math.floor(Date.now() / 3600e3) * 3600e3 - 3600e3);
    await db.query(`DELETE FROM hourly_rank_settlements WHERE hour = $1`, [recent]);
    await db.query(`INSERT INTO hourly_rank_settlements(hour) VALUES($1)`, [recent]);
    await db.query(`INSERT INTO hourly_rank_results(hour, kind, rank, user_id, total) VALUES($1,'receivers',1,$2,5), ($1,'receivers',2,$3,4), ($1,'receivers',3,$4,3), ($1,'receivers',4,$5,2)`, [recent, U.host.id, U.i.id, U.j.id, U.k.id]);
    const no2 = await mkRoom('i', 'video'); const no2voice = await mkRoom('i', 'audio'); const no3 = await mkRoom('j', 'video'); const no4 = await mkRoom('k', 'video');

    // Süresi biten ödül bir kez duyurulur (odadakiler çıkıp girmeden kalkar); süren ödül duyurulmaz.
    const t0 = Date.now();
    assert.ok(!(await hr.announceEndedPrizes(new Date(t0))).includes(U.host.id), 'ödül sürüyor');
    assert.ok((await hr.announceEndedPrizes(new Date(t0 + 2 * 3600e3))).includes(U.host.id), 'yayıncı seti bitti');
    assert.ok(!(await hr.announceEndedPrizes(new Date(t0 + 2 * 3600e3 + 30e3))).includes(U.host.id), 'ikinci kez duyurulmaz');
    // Saatin hangi dakikasında koşulduğundan bağımsız: süre önce saatin sonuna uzatılır, sonra sıfırlanır.
    const pinFor = (m) => db.query(`UPDATE hourly_rank_config SET champion = champion || jsonb_build_object('pinMinutes', $1::int) WHERE id = TRUE`, [m]);
    assert.equal(cfg0.pinMinutes, 15, 'varsayılan 15 dk');
    await pinFor(60);
    const nextHour = new Date(recent.getTime() + 2 * 3600e3).toISOString();
    assert.deepEqual([...await pinSvc.hourlyTopHosts()].sort((a, b) => a[1].rank - b[1].rank),
      [[U.host.id, { rank: 1, until: nextHour }], [U.i.id, { rank: 2, until: nextHour }], [U.j.id, { rank: 3, until: nextHour }]]);
    const r = await fetch(`${base}/api/rooms`);
    const list = (await r.json()).rooms;
    assert.equal(list[0].id, room.id, 'şampiyonun görüntülü odası en üstte');
    assert.ok(list.some((x) => x.id === voice), 'sesli odası da listede, ama sabitlenmez');
    assert.ok(list[0].hourlyTopUntil);
    assert.ok(!list.slice(1).some((x) => x.hourlyTopUntil));
    const label = (rows) => Object.fromEntries([['1', room.id], ['2', no2], ['2s', no2voice], ['3', no3], ['4', no4]].map(([k, id]) => [k, rows.find((x) => x.id === id).hourlyRank]));
    assert.deepEqual(label(list), { 1: undefined, 2: 2, '2s': undefined, 3: 3, 4: undefined }, '2. ve 3.nün yalnız görüntülü odasında etiket');
    await pinFor(0);
    assert.deepEqual([...(await pinSvc.hourlyTopHosts()).values()].map((x) => x.rank).sort(), [2, 3], 'süre geçince sabitleme biter, etiketler sonraki sonuca kadar kalır');
    await db.query(`UPDATE users SET is_hidden = TRUE WHERE id = $1`, [U.i.id]);
    (await import('../src/modules/rooms/room_list.js')).roomList.clear();
    assert.deepEqual(label((await (await fetch(`${base}/api/rooms`)).json()).rooms), { 1: undefined, 2: undefined, '2s': undefined, 3: 3, 4: undefined }, 'gizli yayıncının odası sıralamayla eşleşmez');
    await db.query(`UPDATE users SET is_hidden = FALSE WHERE id = $1`, [U.i.id]);
    await pinFor(15);
    await db.query(`DELETE FROM hourly_rank_settlements WHERE hour = $1`, [recent]);

    // Coin ayarı: owner olmayan yönetici 403; doğrudan veritabanı yazımı tetikleyiciye takılır; Coin dışı alan serbest.
    const adm = (await db.query(`SELECT * FROM users WHERE id = $1`, [U.adm.id])).rows[0];
    const sid = (await db.query(`INSERT INTO user_sessions(user_id, refresh_hash, expires_at, mfa_at) VALUES($1,$2,NOW() + INTERVAL '1 hour',NOW()) RETURNING id`, [adm.id, rnd().padEnd(64, '0')])).rows[0].id;
    const { signAccess } = await import('../src/modules/users/sessions.service.js');
    const at2 = signAccess(adm, sid);
    const denied = await call('PUT', '/api/admin/hourly-ranking', at2, { champion: { coinAmount: 50000 } });
    assert.equal(denied.status, 403);
    const pinOk = await call('PUT', '/api/admin/hourly-ranking', at2, { champion: { pinMinutes: 20 } });
    assert.equal(pinOk.status, 200);
    assert.equal(pinOk.body.config.champion.pinMinutes, 20);
    assert.equal(pinOk.body.config.champion.coinAmount, 10000);
    await assert.rejects(
      db.query(`UPDATE hourly_rank_config SET champion = champion || '{"coinAmount":99999}'::jsonb WHERE id = TRUE`),
      /hourly_coin_guard/,
    );
    assert.equal((await call('PUT', '/api/admin/hourly-ranking', at2, { champion: { coinAmount: 100001 } })).status, 400);
  });
});
