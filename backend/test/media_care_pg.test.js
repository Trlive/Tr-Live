// Kayıtlı hediye videolarının bakımı ve panelden yükleme — gerçek PostgreSQL + HTTP + ffmpeg, kendi geçici veritabanında.
//  B1 daha önce fazla küçültülmüş hediye yedekteki orijinalinden yenilenir; sahibinin eşyası da yeni dosyaya geçer
//  B2 cam gibi görünen maske onarılır, videodan çıkarılmış simge yenilenir, elle seçilmiş simgeye dokunulmaz
//  B3 geri alma orijinale döner; geri alınan ve sınır dışı tutulan dosyanın görüntüsüne bir daha dokunulmaz
//  B4 iki sunucu aynı anda çalışsa da her dosya BİR kez işlenir
//  B5 bozuk dosya sırayı kilitlemez; yarıda kalan iş süresi dolunca yeniden denenir, 3 denemeden sonra bırakılır
//  B6 yedek temizliği: satın alınmış eşyanın ya da ödül ayarının kullandığı dosya silinmez
//  B7 panelden yükleme: alfalı WebM şeffaf videoya çevrilir, simge ve yer bilgisi gelir; sıradan yönetici yükleyemez
//  B8 migration 168: eski varsayılan sınırlar kalkar, elle değiştirilmiş sınır kalır; geri alma eski sınırı yazar
//  B9 panelden dosya değiştirme: ad, fiyat ve sahipler aynı kalır, biçim değişir; bakım eskisine dönmez, "Geri al" döner
//  B10 resim / svga yalnız ölçülür; depodan okunamayan dosya panelde adıyla görünür, deneme hakkı yanmaz
//  B11 ön izleme baytları yalnız üst yöneticiye; kullanıcı yüklemesi bu yoldan verilmez
//  B12 sunucu diskinde yer azken onarım bekler (yeni dosya yazılmaz, deneme hakkı yanmaz), yer açılınca sürer
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { skipPg, startPgApp, rnd } from './pg_app.js';
import { brightnessMask, effect, encode } from './helpers/gift_video.js';
import { ffmpegAvailable, run, withTemp } from '../src/modules/media/media_tools.service.js';
import { clearConfigCache } from '../src/modules/system/app_config.service.js';
import { ensureVapc, vapcJson } from '../src/modules/media/media.service.js';

const skip = skipPg || ((await ffmpegAvailable()) ? false : 'ffmpeg yok');
const md5 = (b) => withTemp(b, 'mp4', async (f) => (await run('ffmpeg', ['-v', 'error', '-i', f, '-map', '0:v', '-f', 'md5', '-'])).toString());

describe('Hediye videolarının bakımı (PostgreSQL)', { skip, timeout: 120000 }, () => {
  let app; let A; let B; let user; const gifts = []; let real; let keyed;
  const q = async (sql, p) => (await app.q(sql, p)).rows;
  const addFile = async (buf, meta = {}, ext = 'mp4') => {
    return (await q(`INSERT INTO media_files(kind, mime, ext, size_bytes, data, meta) VALUES($1::text,$2,$1::text,$3,$4,$5) RETURNING id`, [ext, ext === 'mp4' ? 'video/mp4' : 'image/png', buf.length, buf, JSON.stringify(meta)]))[0].id;
  };
  const addGift = async (video, { icon = null, exempt = false } = {}) => {
    const g = (await q(`INSERT INTO gifts(name, coin_price, animation_url, icon_url, animation_format, budget_exempt) VALUES($1, 10, $2, $3, 'mp4', $4) RETURNING id`,
      ['bakim_' + rnd(), `/media/${video}.mp4`, icon && `/media/${icon}.png`, exempt]))[0].id;
    gifts.push(g); return g;
  };
  const giftOf = async (id) => (await q(`SELECT animation_url, icon_url FROM gifts WHERE id = $1`, [id]))[0];
  const idOf = (url) => /\/media\/([0-9a-f-]{36})/.exec(url)[1];
  const fileOf = async (id) => (await q(`SELECT id, data, size_bytes, meta FROM media_files WHERE id = $1`, [id]))[0];
  /** Sırada iş kalmayana kadar bakım; işlenen videolar döner. */
  const drain = async (svc = A) => { const out = []; for (let i = 0; i < 40; i++) { const r = await svc.careNext(); if (!r) break; if (!r.light) out.push(r.result); } return out; };
  const only = (...ids) => app.q(`UPDATE gifts SET animation_url = NULL WHERE id = ANY($1::uuid[]) AND NOT id = ANY($2::uuid[])`, [gifts, ids]);

  before(async () => {
    app = await startPgApp('hediye');
    A = await import('../src/modules/media/media_budget.service.js');
    B = await import('../src/modules/media/media_budget.service.js?sunucu=b'); // ikinci sunucu: aynı veritabanı, ayrı bellek
    user = await app.mkUser();
    real = ensureVapc(await encode(160, 240, 'left', { crf: 14 }), 'left').buf;
    keyed = await brightnessMask(160, 240, { dark: true });
  });
  after(() => app?.stop());

  test('B1 fazla küçültülmüş hediye yedekteki orijinalinden yenilenir; sahibinin eşyası da yeni dosyaya geçer', async () => {
    const orig = await addFile(real, { purpose: 'asset_pack', key: 'g_test' });
    const small = await addFile(ensureVapc(await encode(80, 120, 'left', { crf: 30 }), 'left').buf, { purpose: 'asset_pack', key: 'g_test', budget: { hash: 'eski', over: [], from: orig, beforeBytes: real.length } });
    await app.q(`UPDATE media_files SET meta = meta || jsonb_build_object('supersededBy', $2::text) WHERE id = $1`, [orig, small]);
    const g = await addGift(small);
    const item = (await q(`INSERT INTO inventory_items(user_id, item_type, item_key, item_name, metadata) VALUES($1, 'vehicle', $2, 'Araç', $3) RETURNING id`, [user, 'bakim_' + rnd(), JSON.stringify({ assetUrl: `/media/${small}.mp4`, equipped: true })]))[0].id;
    const st = await A.status();
    assert.equal(st.careLeft, 1);
    const [r] = await drain();
    assert.equal(r.restored, true, r.note);
    const now = await fileOf(idOf((await giftOf(g)).animation_url));
    assert.deepEqual([vapcJson(now.data).info.w, vapcJson(now.data).info.h], [160, 240], 'görüntü orijinal boyuna döner');
    assert.equal(await md5(now.data), await md5(real), 'orijinalin görüntüsü birebir');
    assert.equal(now.meta.key, 'g_test'); assert.equal(now.meta.budget.from, orig); assert.ok(now.meta.fx.b);
    const inv = (await q(`SELECT metadata FROM inventory_items WHERE id = $1`, [item]))[0].metadata;
    assert.deepEqual(inv, { assetUrl: `/media/${now.id}.mp4`, equipped: true });
    assert.equal((await fileOf(small)).meta.supersededBy, now.id);
    assert.equal((await A.status()).careLeft, 0);
    assert.equal(await A.careNext(), null, 'iş bitince yeniden başlamaz');
  });

  test('B2 cam gibi görünen maske onarılır; otomatik simge yenilenir, elle seçilmiş simgeye dokunulmaz', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const auto = await addFile(png, { purpose: 'auto_icon' }, 'png'); const hand = await addFile(png, {}, 'png');
    const video = await addFile(keyed);
    const g1 = await addGift(video, { icon: auto }); const g2 = await addGift(video, { icon: hand });
    await only(g1, g2);
    const done = await drain();
    assert.equal(done.length, 1, 'aynı dosyayı kullanan iki hediye tek iş');
    assert.equal(done[0].action, 'mask');
    const [a, b] = [await giftOf(g1), await giftOf(g2)];
    assert.equal(a.animation_url, b.animation_url); assert.notEqual(idOf(a.animation_url), video);
    assert.notEqual(idOf(a.icon_url), auto);
    assert.equal((await fileOf(idOf(a.icon_url))).meta.purpose, 'auto_icon');
    assert.equal(idOf(b.icon_url), hand);
    assert.ok((await fileOf(video)).data.equals(keyed), 'orijinal yedekte aynen durur');
  });

  test('B3 geri alma orijinale döner; geri alınan ve sınır dışı tutulan dosyanın görüntüsü değişmez', async () => {
    const video = await addFile(keyed); const g = await addGift(video);
    const outside = await addFile(keyed); const ex = await addGift(outside, { exempt: true });
    await only(g, ex);
    await drain();
    const fixed = idOf((await giftOf(g)).animation_url); assert.notEqual(fixed, video);
    const kept = await fileOf(idOf((await giftOf(ex)).animation_url));
    assert.equal(await md5(kept.data), await md5(keyed), 'sınır dışı dosyanın pikselleri aynı');
    await A.revert(fixed);
    assert.equal(idOf((await giftOf(g)).animation_url), video);
    // Ayar değişince (özet değişir) bütün dosyalara yeniden bakılır: geri alınan dosya yine onarılmaz.
    await app.q(`UPDATE media_files SET meta = jsonb_set(meta, '{budget,hash}', '"eski"') WHERE id = $1`, [video]);
    await drain();
    const after = await fileOf(idOf((await giftOf(g)).animation_url));
    assert.equal(await md5(after.data), await md5(keyed)); assert.equal(after.meta.budget.kept, true);
  });

  test('B4 iki sunucu aynı anda çalışsa da her dosya bir kez işlenir', async () => {
    const ids = []; for (let i = 0; i < 3; i++) ids.push(await addGift(await addFile(ensureVapc(await encode(160, 240, 'left', { crf: 16 + i }), 'left').buf)));
    await only(...ids);
    const [a, b] = await Promise.all([drain(A), drain(B)]);
    const seen = [...a, ...b].map((x) => x.id);
    assert.equal(seen.length, 3); assert.equal(new Set(seen).size, 3);
    assert.ok(a.length && b.length, 'iş iki sunucuya dağılır');
    for (const g of ids) assert.ok(seen.includes((await fileOf(idOf((await giftOf(g)).animation_url))).meta.budget.from));
  });

  test('B5 bozuk dosya sırayı kilitlemez; yarıda kalan iş süresi dolunca denenir, 3 denemeden sonra bırakılır', async () => {
    const broken = Buffer.from(real); broken.fill(0x55, broken.indexOf('mdat') + 4); // başlığı sağlam, görüntüsü çöp
    const bad = await addGift(await addFile(broken)); const badId = idOf((await giftOf(bad)).animation_url);
    const good = await addGift(await addFile(real));
    await only(bad, good);
    const r = await drain();
    assert.equal(r.length, 2); assert.equal(r.filter((x) => x.failed).length, 1);
    assert.equal(idOf((await giftOf(bad)).animation_url), badId, 'bozuk dosyanın yerine hiçbir şey yazılmaz');
    assert.equal((await fileOf(badId)).meta.budget.failed, true);
    // Sunucu iş ortasında kapanmış gibi: iş alınmış, sonucu yok.
    const stuck = await addGift(await addFile(real)); const sid = idOf((await giftOf(stuck)).animation_url);
    await only(stuck);
    const hash = (await A.status()).hash;
    const claim = (tries, ago) => app.q(`UPDATE media_files SET meta = jsonb_build_object('care', jsonb_build_object('hash', $2::text, 'tries', $3::int, 'at', extract(epoch FROM NOW())::bigint - $4::int)) WHERE id = $1`, [sid, hash, tries, ago]);
    await claim(1, 60); assert.equal(await A.careNext(), null, 'öbür sunucu üzerinde çalışıyor olabilir');
    await claim(3, 5000); assert.equal(await A.careNext(), null, 'üç kez yarıda kalan dosya bırakılır');
    await claim(1, 5000); assert.equal((await drain()).length, 1, 'süresi dolan iş yeniden alınır');
  });

  test('B6 yedek temizliği: eşyanın ya da ödül ayarının kullandığı dosya silinmez', async () => {
    const mark = { supersededBy: '00000000-0000-0000-0000-000000000000' };
    const [owned, prize, free] = [await addFile(real, mark), await addFile(real, mark), await addFile(real, mark)];
    await app.q(`INSERT INTO inventory_items(user_id, item_type, item_key, item_name, metadata) VALUES($1, 'frame', $2, 'Çerçeve', $3)`, [user, 'bakim_' + rnd(), JSON.stringify({ note: `x /media/${prize}.mp4 y`, assetUrl: `/media/${owned}.s205.mp4` })]);
    const r = await A.cleanup();
    assert.ok(r.deleted >= 1 && r.kept >= 2);
    assert.ok(await fileOf(owned), 'satın alınmış eşyanın dosyası'); assert.ok(await fileOf(prize), 'json içindeki ikinci adres');
    assert.equal(await fileOf(free), undefined);
  });

  const post = async (token, body, qs = '') => { const r = await fetch(`${app.base}/api/admin/media${qs}`, { method: 'POST', headers: { 'X-App-Version': '9.9.9', Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' }, body }); return { status: r.status, body: await r.json() }; };

  test('B7 panelden yükleme: alfalı WebM şeffaf videoya çevrilir; simge ve yer bilgisi gelir', async () => {
    const rgba = Buffer.concat(Array.from({ length: 16 }, (_, k) => effect(120, 160, k / 16)));
    const webm = await withTemp(rgba, 'rgba', async (f, dir) => { await run('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '120x160', '-r', '16', '-i', f, '-c:v', 'libvpx', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0', '-b:v', '1M', `${dir}/o.webm`]); return fs.readFile(`${dir}/o.webm`); });
    const owner = await app.tokenFor(await app.mkOwner());
    const up = await post(owner, webm);
    assert.equal(up.status, 201, JSON.stringify(up.body));
    assert.equal(up.body.format, 'mp4'); assert.match(up.body.url, /\.mp4$/); assert.match(up.body.iconUrl, /\.png$/);
    assert.deepEqual([up.body.fx.w, up.body.fx.h, up.body.fx.b.length], [120, 160, 4]);
    const saved = await fileOf(idOf(up.body.url));
    assert.ok(vapcJson(saved.data).tr); assert.equal(saved.meta.fx.kind, 'alpha'); assert.deepEqual(saved.meta.budget.over, []);
    assert.equal((await post(await app.tokenFor(user), webm)).status, 403);
    const text = await post(owner, Buffer.from('bu bir video değil, düz yazı'));
    assert.ok(text.status >= 400 && text.status < 500, `bozuk dosya: ${text.status}`);
  });

  test('B8 migration 168: eski varsayılan sınır kalkar, elle değiştirilen kalır; geri alma eski sınırı yazar', async () => {
    const read = async () => Object.fromEntries((await q(`SELECT key, value FROM app_config WHERE key LIKE 'mediaMp4Max%' ORDER BY key`)).map((r) => [r.key, r.value]));
    const up = await fs.readFile('src/migrations/168_gift_video_quality.sql', 'utf8'); const down = await fs.readFile('../tools/sql/geri_al_168_gift_video_quality.sql', 'utf8');
    const before = await q(`SELECT key, value FROM app_config WHERE key LIKE 'mediaMp4Max%'`);
    await app.q(`INSERT INTO app_config(key, value) VALUES('mediaMp4MaxWidth','540'),('mediaMp4MaxHeight','1280'),('mediaMp4MaxFps','24'),('mediaMp4MaxKb','4096') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
    await app.q(up);
    assert.deepEqual(await read(), { mediaMp4MaxHeight: 1280, mediaMp4MaxKb: 4096 });
    const applied = () => q(`SELECT 1 FROM schema_migrations WHERE version = '168'`).then((r) => r.length);
    assert.equal(await applied(), 1);
    await app.q(down);
    assert.deepEqual(await read(), { mediaMp4MaxFps: 24, mediaMp4MaxHeight: 960, mediaMp4MaxKb: 4096, mediaMp4MaxWidth: 540 });
    assert.equal(await applied(), 0);
    // Sınırlar eski hâline döner: ayarlar 30 sn bellekte durur, süre sonraki testin ortasında dolarsa bütün dosyalar yeniden sıraya girerdi.
    await app.q(`DELETE FROM app_config WHERE key LIKE 'mediaMp4Max%'`);
    for (const r of before) await app.q(`INSERT INTO app_config(key, value) VALUES($1, $2)`, [r.key, JSON.stringify(r.value)]);
    clearConfigCache();
  });

  const call = async (token, path, body) => {
    const r = await fetch(`${app.base}${path}`, { method: body ? 'POST' : 'GET', headers: { 'X-App-Version': '9.9.9', Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
    return r;
  };
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

  test('B9 panelden dosya değiştirme: ad, fiyat, sahipler aynı; biçim yeni dosyanınki; bakım eskisine dönmez, geri alma döner', async () => {
    const old = await addFile(Buffer.from('eski svga'), {}, 'svga'); const auto = await addFile(png, { purpose: 'auto_icon' }, 'png');
    const g = await addGift(old, { icon: auto });
    await app.q(`UPDATE gifts SET animation_url = $2, animation_format = 'svga' WHERE id = $1`, [g, `/media/${old}.svga`]);
    const item = (await q(`INSERT INTO inventory_items(user_id, item_type, item_key, item_name, metadata) VALUES($1, 'frame', $2, 'Çerçeve', $3) RETURNING id`, [user, 'bakim_' + rnd(), JSON.stringify({ assetUrl: `/media/${old}.s120.svga` })]))[0].id;
    const state = async () => ({ ...(await q(`SELECT name, coin_price, animation_url, animation_format, icon_url FROM gifts WHERE id = $1`, [g]))[0], item: (await q(`SELECT metadata->>'assetUrl' AS u FROM inventory_items WHERE id = $1`, [item]))[0].u });
    const first = await state();
    const owner = await app.tokenFor(await app.mkOwner());
    const { url } = (await post(owner, real)).body; const fresh = idOf(url);
    assert.equal((await call(await app.tokenFor(user), `/api/admin/media-budget/replace/${old}`, { url })).status, 403);
    const missing = await call(owner, `/api/admin/media-budget/replace/${old}`, { url: '/media/00000000-0000-4000-8000-000000000000.mp4' });
    assert.equal(missing.status, 404); assert.deepEqual(await state(), first);
    assert.equal((await call(owner, `/api/admin/media-budget/replace/${old}`, { url })).status, 200);
    const now = await state();
    assert.deepEqual([now.name, now.coin_price, now.animation_url, now.animation_format, now.item], [first.name, first.coin_price, url, 'mp4', `/media/${fresh}.s120.mp4`]);
    assert.notEqual(now.icon_url, first.icon_url, 'videodan çıkarılmış simge yenilenir');
    assert.equal((await call(owner, `/api/admin/media-budget/replace/${old}`, { url })).status, 409, 'eski dosya artık yedek');
    // Ayarlar değişince dosyaya yeniden bakılır: bakım, değiştirilen dosyanın eskisine dönmez.
    await only(g); await app.q(`UPDATE media_files SET meta = jsonb_set(meta, '{budget,hash}', '"eski"') WHERE id = $1`, [fresh]);
    assert.equal((await drain()).length, 1); assert.equal((await state()).animation_url, url);
    assert.equal(await md5((await fileOf(fresh)).data), await md5(real));
    await A.revert(fresh);
    const back = await state();
    assert.deepEqual([back.animation_url, back.animation_format, back.item], [first.animation_url, 'svga', first.item]);
  });

  test('B10 resim yalnız ölçülür; depodan okunamayan dosya panelde adıyla görünür, deneme hakkı yanmaz', async () => {
    const icon = await addFile(png, {}, 'png'); const lost = await addFile(real);
    const g = await addGift(lost, { icon }); await only(g);
    await app.q(`UPDATE media_files SET data = ''::bytea, storage_key = 'yok/boyle/dosya' WHERE id = $1`, [lost]);
    for (let i = 0; i < 4; i++) {
      await app.q(`UPDATE media_files SET meta = jsonb_set(meta, '{care,at}', '0') WHERE id = $1 AND meta ? 'care'`, [lost]);
      await drain();
    }
    const st = await A.status(); const name = (await q(`SELECT name FROM gifts WHERE id = $1`, [g]))[0].name;
    const row = st.items.find((x) => x.id === lost);
    assert.equal(row.failed, true); assert.deepEqual(row.names, [name]); assert.match(row.note, /okunamadı/); assert.ok(st.summary.failed >= 1);
    assert.equal((await fileOf(lost)).meta.care.tries, 0);
    const small = st.items.find((x) => x.id === icon);
    assert.equal(small.state, 'ok'); assert.equal((await fileOf(icon)).size_bytes, png.length);
    // Depo geri gelince dosya kendiliğinden işlenir.
    await app.q(`UPDATE media_files SET data = $2, storage_key = NULL, meta = jsonb_set(meta, '{care,at}', '0') WHERE id = $1`, [lost, real]);
    assert.equal((await drain()).length, 1); assert.equal((await A.status()).items.find((x) => x.names[0] === name && x.kind === 'mp4').failed, false);
  });

  test('B11 ön izleme baytları yalnız üst yöneticiye; kullanıcı yüklemesi bu yoldan verilmez', async () => {
    const id = await addFile(real); const owner = await app.tokenFor(await app.mkOwner());
    const r = await call(owner, `/api/admin/media/${id}/raw`);
    assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'video/mp4'); assert.ok(Buffer.from(await r.arrayBuffer()).equals(real));
    assert.equal((await call(await app.tokenFor(user), `/api/admin/media/${id}/raw`)).status, 403);
    const photo = (await q(`INSERT INTO media_files(kind, mime, ext, size_bytes, data, meta) VALUES('upload','image/png','png',$1,$2,'{"purpose":"avatar"}') RETURNING id`, [png.length, png]))[0].id;
    assert.equal((await call(owner, `/api/admin/media/${photo}/raw`)).status, 404);
  });

  test('B12 disk azken onarım bekler, yer açılınca sürer', async (t) => {
    const id = await addFile(real); await only(await addGift(id));
    const { freeBytes } = A.careDeps; t.after(() => { A.careDeps.freeBytes = freeBytes; });
    const files = async () => (await q(`SELECT COUNT(*)::int AS n FROM media_files`))[0].n; const n = await files();
    A.careDeps.freeBytes = () => 4.9 * 1024 ** 3;
    assert.equal(await A.careNext(), null); assert.equal(await files(), n); assert.equal((await fileOf(id)).meta.care, undefined);
    A.careDeps.freeBytes = () => 5.1 * 1024 ** 3;
    assert.deepEqual((await drain()).map((x) => x.id), [id]);
  });
});
