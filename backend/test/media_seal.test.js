// Şifreli dosya biçimi: sunucunun ürettiği dosyayı uygulama ve Android oynatıcısı aynı örneklerle açar
// (mobile/test/fixtures/media_seal.json). Burada açma işlemi biçimin yazılı tarifinden, sunucu koduna bakmadan yapılır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { EventEmitter } from 'node:events';

const V = JSON.parse(fs.readFileSync(new URL('../../mobile/test/fixtures/media_seal.json', import.meta.url), 'utf8'));
process.env.JWT_SECRET = V.secret;
const seal = await import('../src/modules/media/media_seal.service.js');
const APP_PART = 'f76064e0dda5e2655eae5c635026832b984502556a549c1872c1bcc0bba9347d';

const mac = (k, ...p) => { const h = crypto.createHmac('sha256', k); p.forEach((x) => h.update(x)); return h.digest(); };
/** Yazılı tarife göre açar. */
export function open(sealed, rootB64) {
  const root = Buffer.from(rootB64, 'base64');
  assert.equal(sealed.subarray(0, 4).toString(), 'TRLB');
  assert.equal(sealed[4], 1);
  assert.deepEqual(sealed.subarray(8, 12), crypto.createHash('sha256').update(root).digest().subarray(0, 4), 'anahtar kimliği');
  const key = mac(root, Buffer.from(APP_PART, 'hex'), sealed.subarray(12, 28));
  assert.deepEqual(sealed.subarray(28, 32), mac(key, 'check').subarray(0, 4), 'anahtar denetimi');
  const iv = Buffer.alloc(16); iv.writeUInt32LE(1, 0);
  const body = crypto.createDecipheriv('chacha20', key, iv).update(sealed.subarray(32));
  return sealed[5] & 1 ? zlib.gunzipSync(body) : body;
}

function fakeRes({ slow = false, closeAfter = Infinity } = {}) {
  const res = Object.assign(new EventEmitter(), { headers: {}, out: [], destroyed: false, ended: false, waits: 0 });
  res.set = (h) => { Object.assign(res.headers, h); return res; };
  res.write = (b) => {
    res.out.push(Buffer.from(b));
    if (res.out.length >= closeAfter) { res.destroyed = true; setImmediate(() => res.emit('close')); return false; }
    if (!slow) return true;
    res.waits++;
    setImmediate(() => res.emit('drain'));
    return false;
  };
  res.end = () => { res.ended = true; return res; };
  return res;
}

test('sunucu, uygulamanın test örnekleriyle aynı dosyayı üretir ve anahtar aynıdır', async () => {
  assert.deepEqual(seal.appSealKey(), { v: 1, id: V.keyId, key: V.key });
  for (const f of V.files) {
    const plain = Buffer.from(f.plain, 'base64');
    const res = fakeRes();
    await seal.sendSealed({ method: 'GET' }, res, f.id, { mime: f.mime, data: plain }, {});
    const got = Buffer.concat(res.out);
    assert.equal(Number(res.headers['Content-Length']), got.length);
    assert.deepEqual(open(got, V.key), plain, f.ad);
    assert.deepEqual(open(Buffer.from(f.sealed, 'base64'), V.key), plain, `${f.ad} (kayıtlı örnek)`);
    if (!(got[5] & 1)) assert.equal(got.toString('base64'), f.sealed); // sıkıştırılan dosyada zlib sürümü baytı değiştirebilir
  }
});

test('her dosyanın anahtarı ayrıdır; aynı içerik farklı dosyada farklı görünür', async () => {
  const data = Buffer.alloc(4096, 7);
  const one = fakeRes(); const two = fakeRes();
  await seal.sendSealed({ method: 'GET' }, one, crypto.randomUUID(), { mime: 'image/webp', data }, {});
  await seal.sendSealed({ method: 'GET' }, two, crypto.randomUUID(), { mime: 'image/webp', data }, {});
  assert.notDeepEqual(one.out[1], two.out[1]);
  assert.notDeepEqual(one.out[0].subarray(12), two.out[0].subarray(12));
});

test('büyük dosya parça parça gider: yavaş telefon beklenir, içerik eksiksizdir', async () => {
  const data = crypto.randomBytes(3 * 1024 * 1024 + 17);
  const res = fakeRes({ slow: true });
  await seal.sendSealed({ method: 'GET' }, res, crypto.randomUUID(), { mime: 'video/mp4', data }, {});
  assert.ok(res.ended && res.waits >= 13);
  assert.ok(Math.max(...res.out.map((b) => b.length)) <= 256 * 1024);
  assert.deepEqual(open(Buffer.concat(res.out), V.key), data);
});

test('bağlantı yarıda koparsa gönderme biter, beklemede kalmaz', { timeout: 5000 }, async () => {
  const res = fakeRes({ closeAfter: 3 });
  await seal.sendSealed({ method: 'GET' }, res, crypto.randomUUID(), { mime: 'video/mp4', data: Buffer.alloc(2 * 1024 * 1024) }, {});
  assert.equal(res.out.length, 3);
  assert.equal(res.ended, false);
});

test('kime şifreli: başlığı gönderen uygulamaya her zaman; koruma kapalıysa kimseye; eski uygulamaya en düşük sürüm yükselince', async () => {
  const app = { headers: { 'x-media-seal': '1' } };
  const old = { headers: {} };
  assert.equal(await seal.wantsSeal(app, {}, 'u'), true);
  assert.equal(await seal.wantsSeal(app, { protectAssets: false }, 'u'), false);
  assert.equal(await seal.wantsSeal(old, { minAppVersion: '2.194.9' }, 'u'), false);
  assert.equal(await seal.wantsSeal(old, { minAppVersion: '2.195.0' }, null), true);
  assert.equal(await seal.wantsSeal(old, { minAppVersion: '2.195.0', protectAssets: false }, null), false);
});
