// Hazır hediye paketi (hediyeler/hazir/packN) — gerçek PostgreSQL, kendi geçici veritabanında.
//  P1 açılışta kurulur: ad, fiyat, sekme ve kimlik aynı kalır; aynı dosyayı kullanan efekt ve satın alınmış eşya da yenisine geçer
//  P2 elle seçilmiş simge korunur; yöneticinin sildiği hediye geri gelmez; daha yeni sürüm ezilmez; bozuk dosya diğerlerini durdurmaz
//  P3 ikinci açılış hiçbir şeyi değiştirmez; bakım paket videosuna dokunmaz
//  P4 "Geri al" eski dosyaya döner ve sonraki açılış bunu bozmaz
//  P5 taraftar hediyeleri yeni hediye olarak 20.000 Coin'e kurulur; panelden değişen fiyat korunur
//  P6 hediye dosyaları depoda değildir; paket klasörü kalkınca kurulu hediyeler ve dosyaları aynen kalır
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { skipPg, startPgApp, rnd } from './pg_app.js';
import { brightnessMask, encode } from './helpers/gift_video.js';
import { ffmpegAvailable } from '../src/modules/media/media_tools.service.js';
import { ensureVapc, vapcJson, writeVapc } from '../src/modules/media/media.service.js';
import { careVap, CARE_VERSION, prepareVideo } from '../src/modules/media/media_vap.service.js';

const skip = skipPg || ((await ffmpegAvailable()) ? false : 'ffmpeg yok');

describe('Hazır hediye paketi (PostgreSQL)', { skip, timeout: 120000 }, () => {
  let app; let packs; let care; let dir; let old; let fresh; let marked; let keyed; let user; const id = {};
  const rows = async (sql, p) => (await app.q(sql, p)).rows;
  const one = async (sql, p) => (await rows(sql, p))[0];
  const addFile = async (buf, ext, meta) => (await one(
    `INSERT INTO media_files(kind, mime, ext, size_bytes, data, meta) VALUES($1::text,$2,$1::text,$3,$4,$5) RETURNING id`,
    [ext, ext === 'mp4' ? 'video/mp4' : 'image/png', buf.length, buf, JSON.stringify(meta)])).id;
  /** Önceki paketle kurulmuş hediye: yönetici adını, fiyatını ve sekmesini değiştirmiş. */
  const install = async (key, version, { icon = { purpose: 'asset_pack', key } } = {}) => {
    const video = await addFile(old, 'mp4', { purpose: 'asset_pack', key }); const png = await addFile(fresh.icon, 'png', icon);
    const g = (await one(`INSERT INTO gifts(name, coin_price, animation_url, icon_url, animation_format, category) VALUES($1, 777, $2, $3, 'mp4', 'vip') RETURNING id`,
      [`paket_${key}`, `/media/${video}.mp4`, `/media/${png}.png`])).id;
    await app.q(`INSERT INTO asset_items(key, kind, ref_id, version) VALUES($1, 'gift', $2, $3)`, [key, g, version]);
    id[key] = { g, video, png };
  };
  const gift = (key) => one(`SELECT id, name, coin_price::int AS price, category, animation_url, icon_url FROM gifts WHERE id = $1`, [id[key].g]);
  const fileId = (url) => /\/media\/([0-9a-f-]{36})/.exec(url)[1];
  const file = (url) => one(`SELECT id, data, meta FROM media_files WHERE id = $1`, [fileId(url)]);

  before(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'paket-'));
    process.env.GIFT_PACK_DIR = dir;
    app = await startPgApp('paket');
    packs = await import('../src/modules/assets/asset_packs.service.js');
    care = await import('../src/modules/media/media_budget.service.js');
    old = ensureVapc(await encode(80, 120, 'left', { crf: 30 }), 'left').buf;
    fresh = await prepareVideo(await encode(160, 240, 'right'), 'mp4', { alpha: 'right' });
    // Paketteki video "maskesi bu yöntemle çıkarıldı" işaretlidir. Burada bakımın normalde onaracağı bir maskeye konur: yine de dokunmamalı.
    keyed = (await prepareVideo(await brightnessMask(160, 240, { dark: true }), 'mp4')).buf; const json = vapcJson(keyed);
    marked = writeVapc(keyed, { ...json, tr: { ...json.tr, v: CARE_VERSION } });
    user = await app.mkUser();
    // Sahte kurulumda paketteki bütün hediyeler yok: yalnız klasöre konanlar işlenir.
    for (const [k, v] of [['g_rose', 20], ['g_bluecar', 20], ['g_crown', 31], ['g_mic', 20]]) await install(k, v, k === 'g_bluecar' ? { icon: { purpose: 'admin_upload' } } : {});
    await app.q(`INSERT INTO asset_items(key, kind, ref_id, version) VALUES('g_lion', 'gift', NULL, 20)`);
    await fs.mkdir(path.join(dir, 'pack30'));
    for (const k of ['g_rose', 'g_bluecar', 'g_crown', 'g_lion', 'g_mic']) {
      await fs.writeFile(path.join(dir, 'pack30', `${k}.mp4`), k === 'g_mic' ? Buffer.from('bozuk') : k === 'g_bluecar' ? marked : fresh.buf);
      await fs.writeFile(path.join(dir, 'pack30', `${k}_icon.png`), fresh.icon);
    }
    await fs.writeFile(path.join(dir, 'pack30', 'not.txt'), 'x');
  });
  after(async () => { await app?.stop(); if (dir) await fs.rm(dir, { recursive: true, force: true }); });

  test('P1 paket kurulur: ad, fiyat, sekme aynı; dosyayı kullanan her yer yenisine geçer', async () => {
    const was = await gift('g_rose'); const video = id.g_rose.video;
    const fx = (await one(`INSERT INTO entrance_effects(name, animation_url, duration_ms) VALUES($1, $2, 3000) RETURNING id`, [`efekt_${rnd()}`, `/media/${video}.mp4`])).id;
    const item = (await one(`INSERT INTO inventory_items(user_id, item_type, item_key, item_name, metadata) VALUES($1, 'vehicle', $2, 'Araç', $3) RETURNING id`,
      [user, `paket_${rnd()}`, JSON.stringify({ assetUrl: `/media/${video}.mp4`, equipped: true })])).id;
    assert.equal(await packs.seedAssetPacks(), 2, 'yalnız eski sürümdeki iki sağlam hediye yenilenir');
    const now = await gift('g_rose');
    assert.deepEqual([now.id, now.name, now.price, now.category], [was.id, 'paket_g_rose', 777, 'vip']);
    assert.notEqual(now.animation_url, was.animation_url); assert.notEqual(now.icon_url, was.icon_url);
    const f = await file(now.animation_url);
    assert.ok(f.data.equals(fresh.buf), 'paketteki dosya bayt bayt aynı kaydedilir');
    assert.equal(f.meta.budget.from, video); assert.equal((await file(was.animation_url)).meta.supersededBy, f.id, 'eskisi silinmez, yedek olur');
    assert.equal((await one(`SELECT animation_url AS u FROM entrance_effects WHERE id = $1`, [fx])).u, now.animation_url);
    assert.deepEqual((await one(`SELECT metadata AS m FROM inventory_items WHERE id = $1`, [item])).m, { assetUrl: now.animation_url, equipped: true });
    assert.equal((await one(`SELECT COUNT(*)::int AS n FROM media_files WHERE id = $1`, [id.g_rose.png])).n, 0, 'kullanılmayan eski paket simgesi kalmaz');
  });

  test('P2 elle seçilmiş simge, silinmiş hediye, daha yeni sürüm ve bozuk dosya', async () => {
    const car = await gift('g_bluecar');
    assert.equal(fileId(car.icon_url), id.g_bluecar.png, 'elle yüklenmiş simge kalır'); assert.notEqual(fileId(car.animation_url), id.g_bluecar.video);
    assert.equal(fileId((await gift('g_crown')).animation_url), id.g_crown.video, 'daha yeni sürüm ezilmez');
    assert.equal(fileId((await gift('g_mic')).animation_url), id.g_mic.video, 'bozuk dosya eski hediyeyi bozmaz');
    assert.equal((await one(`SELECT ref_id FROM asset_items WHERE key = 'g_lion'`)).ref_id, null);
    assert.equal((await one(`SELECT COUNT(*)::int AS n FROM gifts WHERE animation_url LIKE '/media/%'`)).n, 4, 'silinmiş hediye geri gelmez');
  });

  test('P3 ikinci açılış değiştirmez; bakım paket videosuna dokunmaz', async () => {
    const was = await gift('g_rose');
    assert.equal(await packs.seedAssetPacks(), 0);
    for (let i = 0; i < 20 && await care.careNext(); i++);
    const now = await gift('g_rose');
    assert.deepEqual(now, was);
    const f = await file(now.animation_url);
    assert.ok(f.data.equals(fresh.buf)); assert.equal(f.meta.budget.from, id.g_rose.video, 'geri alma bilgisi durur');
    const car = await file((await gift('g_bluecar')).animation_url);
    assert.equal(vapcJson(car.data).tr.v, CARE_VERSION); assert.equal(car.meta.budget.from, id.g_bluecar.video);
    assert.ok(car.data.equals(marked), 'dosya bayt bayt aynı kalır');
    const { action } = await careVap(keyed); assert.equal(action, 'mask', 'işareti olmayan aynı dosyayı bakım onarırdı');
    assert.equal((await care.status()).careLeft, 0);
  });

  test('P4 geri al: eski dosyaya döner, sonraki açılış bozmaz', async () => {
    const now = await gift('g_rose');
    await care.revert(fileId(now.animation_url));
    assert.equal(fileId((await gift('g_rose')).animation_url), id.g_rose.video);
    assert.equal(await packs.seedAssetPacks(), 0);
    assert.equal(fileId((await gift('g_rose')).animation_url), id.g_rose.video);
  });

  test('P5 taraftar hediyeleri yeni hediye olarak kurulur', async () => {
    const want = { g_fanlion: 'Aslan Kükremesi', g_fancanary: 'Kanarya Uçuşu', g_faneagle: 'Kara Kartal', g_fantwinhead: 'Çift Başlı Kartal' };
    for (const k of Object.keys(want)) { await fs.writeFile(path.join(dir, 'pack30', `${k}.mp4`), marked); await fs.writeFile(path.join(dir, 'pack30', `${k}_icon.png`), fresh.icon); }
    assert.equal(await packs.seedAssetPacks(), 4);
    const list = async () => rows(`SELECT a.key, g.name, g.coin_price::int AS price, g.category, g.is_active, g.has_alpha, g.play_mode, g.animation_url, g.icon_url
      FROM asset_items a JOIN gifts g ON g.id = a.ref_id WHERE a.key = ANY($1) ORDER BY a.key`, [Object.keys(want)]);
    const added = await list();
    assert.equal(added.length, 4);
    for (const g of added) {
      assert.deepEqual([g.name, g.price, g.category, g.is_active, g.has_alpha, g.play_mode], [want[g.key], 20000, 'popular', true, true, 'full']);
      const f = await file(g.animation_url);
      assert.ok(f.data.equals(marked), 'dosya bayt bayt aynı');
      assert.ok((await file(g.icon_url)).data.equals(fresh.icon));
    }
    await app.q(`UPDATE gifts SET coin_price = 25000 WHERE id = (SELECT ref_id FROM asset_items WHERE key = 'g_fanlion')`);
    assert.equal(await packs.seedAssetPacks(), 0, 'ikinci açılış yeniden eklemez');
    assert.equal((await list()).find((g) => g.key === 'g_fanlion').price, 25000, 'panelden değişen fiyat korunur');
  });

  test('P6 dosyalar depoda değil; klasör kalkınca kurulu hediyeler aynen kalır', async () => {
    await assert.rejects(fs.access(new URL('../../hediyeler/hazir', import.meta.url)), 'hediye dosyaları depoya konmaz');
    const snap = () => rows(`SELECT g.id, g.name, g.coin_price::int AS price, g.is_active, g.animation_url, g.icon_url,
        (SELECT md5(data) FROM media_files m WHERE g.animation_url LIKE '/media/' || m.id || '.%') AS video,
        (SELECT md5(data) FROM media_files m WHERE g.icon_url LIKE '/media/' || m.id || '.%') AS icon
      FROM gifts g JOIN asset_items a ON a.ref_id = g.id ORDER BY g.id`);
    const was = await snap();
    assert.ok(was.length >= 8 && was.every((g) => g.video && g.icon));
    await fs.rm(dir, { recursive: true, force: true });
    assert.equal(await packs.seedAssetPacks(), 0);
    assert.deepEqual(await snap(), was);
  });
});
