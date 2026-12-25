// Gizlilik, görsel adresi ve sunucuyu yoran istekler — gerçek PostgreSQL + gerçek HTTP uçları, kendi geçici veritabanında.
//  M1 oda arka planı: dış adres alınmaz, eskiden yazılmış dış adres gösterilmez; WIP hakkı olan kendi yüklediğini kullanır
//  M2 aile / ajans logosu: dış adres alınmaz, yalnız kişinin kendi yüklediği görsel
//  M3 gizliyken engellenen kişinin gerçek adı engellenenler listesinde çıkmaz; diğerleri eskisi gibi görünür
//  M4 gizli kişinin adı başkasının ilişki duvarından öğrenilemez; duvarın sahibi görür
//  M5 engellenen kişi gönderiyi beğenemez, yorum yazamaz; yorumu görünmez; kaldırılan gönderinin yorumları açılmaz
//  M6 bozuk tarih ve NUL karakteri 500 değil 400 / boş sonuç
//  M7 kimliksiz geçersiz oyun istekleri sınırsız kayıt yazdırmaz; eskiler silinir, Coin çakışması kayıtları kalır
//  M8 haftalık sıralama 30 sn bellekten gelir; ödül hesabı güncel veriden
//  M9 paket yükleme, küçük resim ve örnek ürün düğmeleri çalışır; hazır tema görselleri bulunur
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { skipPg, startPgApp, rnd } from './pg_app.js';

/** Düz renkli geçerli PNG (tarayıcı yerine sahte puan kullanıldığından ffmpeg gerekmez). */
function png(w = 32, h = 32) {
  const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xEDB88320 : c >>> 1; } return ~c >>> 0; };
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  const color = Math.floor(Math.random() * 255);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, color)]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), chunk('IHDR', head),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(h).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}

describe('Gizlilik ve görsel kuralları (PostgreSQL + HTTP)', { skip: skipPg, timeout: 120000 }, () => {
  let app; let mod;
  before(async () => {
    app = await startPgApp('gizlilik');
    mod = await import('../src/modules/media/image_moderation.service.js');
    mod.setScorerForTest(async () => [{ drawing: 0, hentai: 0, neutral: 1, porn: 0, sexy: 0 }]);
  });
  after(async () => { mod?.setScorerForTest(null); await app?.stop(); });

  const put = async (path, token, buf = png()) => {
    const r = await fetch(`${app.base}${path}`, { method: 'PUT', headers: { 'X-App-Version': '9.9.9', Authorization: `Bearer ${token}`, 'Content-Type': 'image/png' }, body: buf });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const errText = (r) => String(r.body?.message ?? r.body?.error ?? JSON.stringify(r.body));
  const giveWip = (id, level) => app.q(
    `INSERT INTO user_wip(user_id, level, starts_at, expires_at, is_active) VALUES($1,$2,NOW(),NOW() + INTERVAL '5 days',TRUE)`, [id, level]);
  const mkRoom = async (owner) => {
    const room = (await app.one(`INSERT INTO rooms(name, owner_id) VALUES('Oda', $1) RETURNING id`, [owner])).id;
    await app.q(`INSERT INTO room_members(room_id, user_id, role) VALUES($1,$2,'owner')`, [room, owner]);
    return room;
  };

  test('M1 oda arka planı', async () => {
    const owner = await app.mkUser(); const other = await app.mkUser();
    const [token, otherToken] = [await app.tokenFor(owner), await app.tokenFor(other)];
    const room = await mkRoom(owner);
    const patch = (themeImageUrl, t = token) => app.call('PATCH', `/api/rooms/${room}`, { token: t, body: { themeImageUrl } });
    assert.equal((await put(`/api/rooms/${room}/background`, token)).status, 403, 'WIP hakkı olmayan yükleyemez');
    await giveWip(owner, 6);
    await giveWip(other, 6);
    assert.equal((await patch('https://izleyen.example/x.png')).status, 400, 'dış adres');
    assert.equal((await put(`/api/rooms/${room}/background`, otherToken)).status, 403, 'odayı yönetmeyen yükleyemez');
    const up = await put(`/api/rooms/${room}/background`, token);
    assert.equal(up.status, 200, errText(up));
    assert.match(up.body.url, /^\/media\/[0-9a-f-]{36}\.png$/);
    const ok = await patch(up.body.url);
    assert.equal(ok.status, 200, errText(ok));
    assert.equal(ok.body.room.themeImageUrl, up.body.url);
    // Başkasının yüklediği görsel kullanılamaz.
    const otherRoom = await mkRoom(other);
    assert.equal((await app.call('PATCH', `/api/rooms/${otherRoom}`, { token: otherToken, body: { themeImageUrl: up.body.url } })).status, 403);
    // Yenisi seçilince eski dosya silinir, kaldırılınca alan boşalır.
    const second = (await put(`/api/rooms/${room}/background`, token)).body.url;
    assert.equal((await patch(second)).status, 200);
    const has = async (url) => (await app.q(`SELECT 1 FROM media_files WHERE id = $1`, [url.slice(7, 43)])).rowCount;
    assert.deepEqual([await has(up.body.url), await has(second)], [0, 1]);
    assert.equal((await patch(null)).body.room.themeImageUrl, null);
    assert.equal(await has(second), 0);
    // Eski sürümün yazdığı dış adres kimseye gönderilmez; ayar kaydı da hata vermez.
    await app.q(`UPDATE rooms SET theme_image_url = 'https://izleyen.example/x.png' WHERE id = $1`, [room]);
    assert.ok(!JSON.stringify((await app.call('GET', '/api/rooms', { token: otherToken })).body).includes('izleyen.example'));
    assert.ok(!JSON.stringify((await app.call('GET', `/api/rooms/${room}`, { token })).body).includes('izleyen.example'));
    const same = await app.call('PATCH', `/api/rooms/${room}`, { token, body: { chatEnabled: false, themeImageUrl: null } });
    assert.equal(same.status, 200, errText(same));
  });

  test('M2 aile ve ajans logosu', async () => {
    const owner = await app.mkUser();
    const token = await app.tokenFor(owner);
    await app.q(`UPDATE users SET coins = 100000000, coin_level = 99, gift_level = 99 WHERE id = $1`, [owner]);
    const bad = await app.call('POST', '/api/families', { token, body: { name: `A${rnd()}`, logoUrl: 'https://izleyen.example/l.png' } });
    assert.equal(bad.status, 400, errText(bad));
    assert.match(errText(bad), /Görsel adresi geçersiz/);
    assert.equal((await app.q(`SELECT 1 FROM families WHERE owner_id = $1`, [owner])).rowCount, 0);
    const agency = (await app.one(`INSERT INTO agencies(name, owner_id) VALUES($1,$2) RETURNING id`, [`Ajans ${rnd()}`, owner])).id;
    const r = await app.call('PATCH', `/api/agencies/${agency}`, { token, body: { logoUrl: 'https://izleyen.example/l.png' } });
    assert.equal(r.status, 400, errText(r));
    assert.equal((await app.one(`SELECT logo_url FROM agencies WHERE id = $1`, [agency])).logo_url, null);
  });

  test('M3 engellenenler listesi gizli kişiyi açığa çıkarmaz', async () => {
    const me = await app.mkUser(); const ghost = await app.mkUser(); const plain = await app.mkUser();
    const token = await app.tokenFor(me);
    await app.q(`UPDATE users SET is_hidden = TRUE, hidden_alias = 'GZ4821' WHERE id = $1`, [ghost]);
    const name = async (id) => (await app.one(`SELECT username FROM users WHERE id = $1`, [id])).username;
    for (const id of [ghost, plain]) assert.equal((await app.call('POST', `/api/blocks/${id}`, { token })).status, 200);
    const list = async () => (await app.call('GET', '/api/blocks', { token })).body.users;
    const check = async (what) => {
      const rows = await list();
      const g = rows.find((x) => x.id === ghost); const p = rows.find((x) => x.id === plain);
      const text = JSON.stringify(g);
      assert.ok(!text.includes(await name(ghost)) && !text.includes('GZ4821'), `${what}: ${text}`);
      assert.deepEqual([g.isHidden, p.username], [true, await name(plain)], what);
      assert.ok(g.blockedAt);
    };
    await check('engellendiği an');
    // Kişi sonradan gizlilikten çıksa da liste onu ele vermez; açıkken engellenen kişi sonradan gizlense de adıyla kalır.
    await app.q(`UPDATE users SET is_hidden = FALSE WHERE id = $1`, [ghost]);
    await app.q(`UPDATE users SET is_hidden = TRUE WHERE id = $1`, [plain]);
    await check('sonradan');
    assert.equal((await app.call('DELETE', `/api/blocks/${ghost}`, { token })).status, 200);
    assert.ok(!(await list()).some((x) => x.id === ghost));
  });

  test('M4 ilişki duvarı', async () => {
    const owner = await app.mkUser(); const partner = await app.mkUser(); const stranger = await app.mkUser();
    const [a, b] = [owner, partner].sort();
    await app.q(`INSERT INTO cp_pairs(user_a, user_b, relation, relation_since, exp) VALUES($1,$2,'friend',NOW(),500)`, [a, b]);
    await app.q(`UPDATE users SET is_hidden = TRUE, hidden_alias = 'GZ77' WHERE id = $1`, [partner]);
    const real = (await app.one(`SELECT username FROM users WHERE id = $1`, [partner])).username;
    for (const path of [`/api/cp/wall/${owner}`, `/api/cp/wall/${owner}/friend`]) {
      const seen = async (id) => JSON.stringify((await app.call('GET', path, { token: await app.tokenFor(id) })).body);
      const s = await seen(stranger);
      assert.ok(!s.includes(real) && s.includes('Gizli Kullanıcı'), `${path} yabancı: ${s}`);
      assert.ok((await seen(owner)).includes(real), `${path} duvarın sahibi`);
      assert.ok((await seen(partner)).includes(real), `${path} kişinin kendisi`);
    }
  });

  test('M5 engel gönderilerde de geçerli; yorum sırası', async () => {
    const author = await app.mkUser(); const blocked = await app.mkUser(); const third = await app.mkUser();
    const [ta, tb, tc] = [await app.tokenFor(author), await app.tokenFor(blocked), await app.tokenFor(third)];
    const post = (await app.one(`INSERT INTO posts(user_id, body) VALUES($1,'merhaba') RETURNING id`, [author])).id;
    const comment = (t, body) => app.call('POST', `/api/posts/${post}/comments`, { token: t, body: { text: body } });
    const comments = (t) => app.call('GET', `/api/posts/${post}/comments`, { token: t });
    assert.equal((await comment(tb, 'engelden önce')).status, 201);
    assert.equal((await app.call('POST', `/api/posts/${post}/like`, { token: tb })).status, 200);
    await app.q(`INSERT INTO user_blocks(blocker_id, blocked_id) VALUES($1,$2)`, [author, blocked]);
    assert.deepEqual([(await comment(tb, 'engelden sonra')).status, (await comments(tb)).status], [404, 404]);
    assert.equal((await app.call('POST', `/api/posts/${post}/like`, { token: tb })).status, 404);
    assert.equal((await app.call('DELETE', `/api/posts/${post}/like`, { token: tb })).status, 200, 'beğeni geri alınabilir');
    assert.equal((await comments(ta)).body.comments.length, 0, 'engellenenin eski yorumu görünmez');
    assert.equal((await comments(tc)).body.comments.length, 1, 'üçüncü kişi görür');
    assert.equal((await comments(undefined)).body.comments.length, 1, 'girişsiz okuma eskisi gibi');
    // 200'ü geçen gönderide en yeni yorum da görünür, sıra eskiden yeniye.
    await app.q(`INSERT INTO post_comments(post_id, user_id, body, created_at) SELECT $1, $2, 'y' || i, NOW() + make_interval(secs => i) FROM generate_series(1, 230) i`, [post, third]);
    const all = (await comments(ta)).body.comments;
    assert.deepEqual([all.length, all[0].text, all.at(-1).text], [200, 'y31', 'y230']);
    await app.q(`UPDATE posts SET is_removed = TRUE WHERE id = $1`, [post]);
    assert.equal((await comments(tc)).status, 404, 'kaldırılan gönderinin yorumları açılmaz');
  });

  test('M6 bozuk tarih ve NUL karakteri', async () => {
    const me = await app.mkUser(); const peer = await app.mkUser();
    const token = await app.tokenFor(me);
    for (const before of ['1', '2026', '-1', '2026-13-45']) {
      const r = await app.call('GET', `/api/messages/with/${peer}?before=${encodeURIComponent(before)}`, { token });
      assert.equal(r.status, 200, `before=${before}: ${r.status} ${errText(r)}`);
    }
    const nul = await app.call('POST', '/api/posts', { token, body: { text: 'a\u0000b' } });
    assert.ok([200, 201, 400].includes(nul.status), `NUL: ${nul.status}`);
    const nulName = await app.call('GET', `/api/users/search?q=${encodeURIComponent('ab\u0000c')}`, { token });
    assert.ok(nulName.status < 500, `arama: ${nulName.status}`);
  });

  test('M7 geçersiz oyun istekleri diski doldurmaz', async () => {
    const count = async (type) => (await app.one(`SELECT COUNT(*)::int AS n FROM gc_events WHERE type = $1`, [type])).n;
    const hit = async (n, path, body) => { for (let i = 0; i < n; i++) await app.call('POST', path, { body }); };
    await hit(25, '/api/game-center/play/exchange', { code: 'yok' });
    await hit(25, '/api/game-center/wallet/olmayan-saglayici/v2/bet', {});
    const [code, unknown] = [await count('code.rejected'), await count('wallet.unknown_provider')];
    assert.ok(code >= 1 && code <= 20, `code.rejected ${code}`); // dakika sınırına denk gelirse iki pencere
    assert.ok(unknown >= 1 && unknown <= 20, `wallet.unknown_provider ${unknown}`);
    const { purgeExpiredRecords } = await import('../src/modules/users/privacy.service.js');
    await app.q(`UPDATE gc_events SET created_at = NOW() - INTERVAL '31 days' WHERE source = 'security'`);
    await app.q(`INSERT INTO gc_events(source, type, created_at) VALUES('security','wallet.tx_conflict',NOW() - INTERVAL '31 days'),('server','system.seed',NOW() - INTERVAL '31 days'),('security','code.rejected',NOW())`);
    await purgeExpiredRecords();
    assert.deepEqual([await count('code.rejected'), await count('wallet.unknown_provider'), await count('wallet.tx_conflict')], [1, 0, 1]);
    assert.ok(await count('system.seed') >= 1);
  });

  test('M8 haftalık sıralama', async () => {
    const { ranking, liveRanking, myRank, weekBounds } = await import('../src/modules/events/weekly_events.service.js');
    const sender = await app.mkUser(); const x = await app.mkUser(); const y = await app.mkUser(); const z = await app.mkUser();
    await app.q(`UPDATE users SET gender = 'male' WHERE id = ANY($1::uuid[])`, [[x, y, z]]);
    const gift = (await app.one(`INSERT INTO gifts(name, coin_price) VALUES($1, 10) RETURNING id`, [`h_${rnd()}`])).id;
    const give = (to, coins) => app.q(
      `INSERT INTO gift_transactions(sender_id, receiver_id, gift_id, quantity, coin_amount, diamond_amount) VALUES($1,$2,$3,1,$4,$4)`, [sender, to, gift, coins]);
    await give(x, 100); await give(y, 300);
    const { start, end } = await weekBounds(0);
    const t0 = Date.now();
    const [p1, p2] = [liveRanking('king', start, end, {}, t0), liveRanking('king', start, end, {}, t0 + 1000)];
    assert.equal(p1, p2, 'aynı anda gelen istekler tek sorguyu paylaşır');
    assert.deepEqual((await p1).map((r) => r.user_id), [y, x]);
    assert.deepEqual([await myRank('king', start, end, x), await myRank('king', start, end, z)], [{ rank: 2, score: '100' }, null]);
    await give(x, 900);
    assert.deepEqual((await liveRanking('king', start, end, {}, t0 + 29e3)).map((r) => r.user_id), [y, x], 'süre dolmadan eski liste');
    assert.deepEqual((await ranking('king', start, end)).map((r) => r.user_id), [x, y], 'ödül hesabının kullandığı sorgu güncel');
    assert.deepEqual((await liveRanking('king', start, end, {}, t0 + 31e3)).map((r) => [r.user_id, String(r.score)]), [[x, '1000'], [y, '300']]);
    const page = await app.call('GET', '/api/events/king', { token: await app.tokenFor(y) });
    assert.equal(page.status, 200, errText(page));
    assert.deepEqual(page.body.me ?? page.body.myRank ?? null, { rank: 2, score: '300' });
  });

  test('M9 yönetim düğmeleri ve hazır görseller', async () => {
    const admin = await app.tokenFor(await app.mkStaff());
    for (const n of [1, 2]) {
      const pack = await fetch(`${app.base}/api/admin/asset-pack`, { method: 'POST', headers: { 'X-App-Version': '9.9.9', Authorization: `Bearer ${admin}`, 'Content-Type': 'application/zip' }, body: Buffer.from('zip değil') });
      assert.equal(pack.status, 400, `paket ${n}: ${pack.status} ${await pack.text()}`);
      const icons = await app.call('POST', '/api/admin/gifts/fill-icons', { token: admin, body: {} });
      assert.equal(icons.status, 200, `küçük resim ${n}: ${icons.status} ${errText(icons)}`);
    }
    const samples = await app.call('POST', '/api/admin/store/samples', { token: admin, body: {} });
    assert.ok(samples.status < 300, `örnek ürünler: ${samples.status} ${errText(samples)}`);
    const { seedThemeImages } = await import('../src/modules/rooms/room_themes.service.js');
    assert.ok(await seedThemeImages() > 5, 'hazır tema görselleri yüklenir');
    assert.equal(await seedThemeImages(), 0, 'ikinci açılışta yeniden yüklenmez');
  });
});
