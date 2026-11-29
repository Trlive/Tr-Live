// Şifreli yedek biçimleri (backup.sh yazar; sunucu paneli geri yükleme provasında okur; işletme sahibi elle açabilir).
//
// TRLB2 (v2.163.0+, YENİ YEDEKLER) — doğrulanmış şifreleme:
//   "TRLB2\n" + base64( RSA-OAEP-SHA256( 32 baytlık veri anahtarı ) ) + "\n" + gövde
//   gövde = nonce öneki (8 bayt, rastgele) + kayıtlar
//   kayıt = başlık (4 bayt, big-endian: üst bit = son kayıt, alt 31 bit = düz metin uzunluğu ≤ 1 MiB)
//           + AES-256-GCM şifreli metin + 16 bayt etiket
//   nonce (12 bayt) = önek (8) + kayıt sırası (4, big-endian) → her yedekte yeni anahtar, her kayıtta farklı nonce.
//   AAD = "TRLB2" + önek + sıra + kayıt başlığı → kayıtların yeri değiştirilemez, kesilemez, sonuna ekleme yapılamaz.
//   Her kayıt etiketi doğrulanmadan dışarı TEK BAYT verilmez; son kayıt yoksa (kesilmiş dosya) hata.
//
// TRLB1 (yalnızca ESKİ yedekleri okumak için; artık üretilmez):
//   "TRLB1\n" + base64(RSA-OAEP(parola)) + "\n" + sha256(gövde) + "\n" + openssl enc -aes-256-cbc -pbkdf2 -iter 200000 gövdesi
//
// Komut satırı (backup.sh, panel konteynerinde çalıştırır; anahtar standart girdinin ilk 32 baytıdır, diske yazılmaz):
//   node backup_crypto.mjs encrypt   < anahtar+veri   > gövde
//   node backup_crypto.mjs decrypt   < anahtar+gövde  > veri       (doğrulama başarısızsa çıkış kodu ≠ 0)
//   node backup_crypto.mjs open <yedek> <ozel-anahtar.pem> > yedek.sql.gz   (işletme sahibi, elle geri yükleme için)
import crypto from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { Transform, pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';

export const ITER = 200000;
export const CHUNK = 1 << 20;
const MAGIC2 = Buffer.from('TRLB2');
const FINAL = 0x80000000;

/** Dosya başlığını okur: { version: 1|2, wrapped, sha?, bodyOffset }. */
export function readHeader(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(4096);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    const text = buf.subarray(0, n).toString('latin1');
    const lines = text.split('\n');
    if (lines[0] === 'TRLB2' && lines.length >= 3 && /^[A-Za-z0-9+/=]+$/.test(lines[1])) {
      return { version: 2, wrapped: Buffer.from(lines[1], 'base64'), bodyOffset: lines[0].length + lines[1].length + 2 };
    }
    if (lines[0] === 'TRLB1' && lines.length >= 4) {
      return { version: 1, wrapped: Buffer.from(lines[1], 'base64'), sha: lines[2].trim(), bodyOffset: lines[0].length + lines[1].length + lines[2].length + 3 };
    }
    throw new Error('Şifreli yedek biçimi tanınmadı.');
  } finally { fs.closeSync(fd); }
}

/** Özel anahtarla veri anahtarını (TRLB2) ya da parolayı (TRLB1) açar. Yanlış anahtar → hata. */
export function unwrapKey(privatePem, wrapped) {
  return crypto.privateDecrypt({ key: privatePem, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, wrapped);
}
export const unwrapPassphrase = unwrapKey;

/** TRLB1: gövdenin özetini denetler. */
export async function verifyBody(file, bodyOffset, sha) {
  const h = crypto.createHash('sha256');
  await new Promise((resolve, reject) => {
    fs.createReadStream(file, { start: bodyOffset }).on('data', (d) => h.update(d)).on('end', resolve).on('error', reject);
  });
  return h.digest('hex') === sha;
}

const nonceFor = (prefix, i) => { const n = Buffer.alloc(12); prefix.copy(n, 0); n.writeUInt32BE(i, 8); return n; };
const aadFor = (prefix, i, head) => { const s = Buffer.alloc(4); s.writeUInt32BE(i, 0); return Buffer.concat([MAGIC2, prefix, s, head]); };

/** TRLB2 şifreleyici: düz veri → gövde (önek + kayıtlar). Son kayıt bir sonraki parça görülene kadar bekletilir. */
export function gcmEncryptor(key) {
  if (key.length !== 32) throw new Error('Veri anahtarı 32 bayt olmalı.');
  const prefix = crypto.randomBytes(8);
  let i = 0; let pend = Buffer.alloc(0); let started = false;
  const seal = (pt, last) => {
    if (i >= 0xffffffff) throw new Error('Yedek çok büyük.');
    const head = Buffer.alloc(4); head.writeUInt32BE((last ? FINAL : 0) + pt.length, 0);
    const c = crypto.createCipheriv('aes-256-gcm', key, nonceFor(prefix, i));
    c.setAAD(aadFor(prefix, i, head));
    const out = Buffer.concat([head, c.update(pt), c.final(), c.getAuthTag()]);
    i += 1;
    return out;
  };
  return new Transform({
    transform(chunk, _e, cb) {
      try {
        const out = [];
        if (!started) { out.push(prefix); started = true; }
        pend = Buffer.concat([pend, chunk]);
        // CHUNK'tan büyük kısım varsa (son olmadığı kesin) mühürle.
        while (pend.length > CHUNK) { out.push(seal(pend.subarray(0, CHUNK), false)); pend = pend.subarray(CHUNK); }
        cb(null, out.length ? Buffer.concat(out) : undefined);
      } catch (e) { cb(e); }
    },
    flush(cb) {
      try { cb(null, Buffer.concat([started ? Buffer.alloc(0) : prefix, seal(pend, true)])); } catch (e) { cb(e); }
    },
  });
}

/** TRLB2 çözücü: gövde → düz veri. Her kayıt etiketiyle doğrulanır; doğrulanmayan veri dışarı verilmez. */
export function gcmDecryptor(key) {
  if (key.length !== 32) throw new Error('Veri anahtarı 32 bayt olmalı.');
  let prefix = null; let i = 0; let buf = Buffer.alloc(0); let done = false;
  return new Transform({
    transform(chunk, _e, cb) {
      try {
        buf = Buffer.concat([buf, chunk]);
        if (!prefix) { if (buf.length < 8) return cb(); prefix = buf.subarray(0, 8); buf = buf.subarray(8); }
        const out = [];
        while (buf.length >= 4) {
          if (done) throw new Error('Yedek doğrulanamadı: son kayıttan sonra fazladan veri var.');
          const head = buf.subarray(0, 4);
          const v = head.readUInt32BE(0);
          const last = (v & FINAL) !== 0; const len = v & 0x7fffffff;
          if (len > CHUNK) throw new Error('Yedek doğrulanamadı: kayıt boyu geçersiz.');
          if (buf.length < 4 + len + 16) break;
          const d = crypto.createDecipheriv('aes-256-gcm', key, nonceFor(prefix, i));
          d.setAAD(aadFor(prefix, i, head));
          d.setAuthTag(buf.subarray(4 + len, 4 + len + 16));
          const pt = d.update(buf.subarray(4, 4 + len));
          try { d.final(); } catch { throw new Error('Yedek doğrulanamadı: veri değiştirilmiş ya da anahtar yanlış.'); }
          out.push(pt);
          buf = buf.subarray(4 + len + 16);
          i += 1;
          if (last) done = true;
        }
        cb(null, out.length ? Buffer.concat(out) : undefined);
      } catch (e) { cb(e); }
    },
    flush(cb) {
      if (!done || buf.length) return cb(new Error('Yedek doğrulanamadı: dosya eksik (kesilmiş) ya da bozuk.'));
      cb();
    },
  });
}

/** TRLB1: "Salted__" başlığını okuyup openssl enc ile aynı anahtarı türeten çözücü (yalnızca eski yedekler). */
function opensslDecipher(passphrase) {
  let head = Buffer.alloc(0);
  let decipher = null;
  return new Transform({
    transform(chunk, _enc, cb) {
      try {
        if (!decipher) {
          head = Buffer.concat([head, chunk]);
          if (head.length < 16) return cb();
          if (head.subarray(0, 8).toString('latin1') !== 'Salted__') return cb(new Error('Şifreli gövde başlığı geçersiz.'));
          const salt = head.subarray(8, 16);
          const km = crypto.pbkdf2Sync(passphrase, salt, ITER, 48, 'sha256');
          decipher = crypto.createDecipheriv('aes-256-cbc', km.subarray(0, 32), km.subarray(32, 48));
          const rest = head.subarray(16);
          head = null;
          return cb(null, rest.length ? decipher.update(rest) : Buffer.alloc(0));
        }
        cb(null, decipher.update(chunk));
      } catch (e) { cb(e); }
    },
    flush(cb) {
      try { cb(null, decipher ? decipher.final() : Buffer.alloc(0)); } catch (e) { cb(e); }
    },
  });
}

/** Şifreli yedeği düz SQL akışına çevirir (gunzip dahil). TRLB1 için önce verifyBody çağrılmalıdır. */
export function decryptStream(file, header, secret) {
  const src = fs.createReadStream(file, { start: header.bodyOffset });
  const dec = header.version === 2 ? gcmDecryptor(secret) : opensslDecipher(secret);
  const gz = zlib.createGunzip();
  src.on('error', (e) => gz.destroy(e));
  dec.on('error', (e) => gz.destroy(e));
  return src.pipe(dec).pipe(gz);
}

/** İmaj derlenirken çalışır (Dockerfile): bu Node sürümünde TRLB2 doğru çalışmıyorsa imaj DERLENMEZ, eski panel çalışmaya devam
 *  eder. Denetlenen: RSA-OAEP-SHA256 sarma/açma, çok parçalı GCM gidiş-dönüş, tek bayt değişikliği, kesilme, yanlış ve sıfır anahtar. */
async function selfTest() {
  const run = (t, input) => new Promise((resolve, reject) => {
    const parts = []; t.on('data', (d) => parts.push(d)); t.on('end', () => resolve(Buffer.concat(parts))); t.on('error', reject);
    t.end(input);
  });
  const ok = (c, m) => { if (!c) throw new Error(`öz-test: ${m}`); };
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 3072 });
  const key = crypto.randomBytes(32);
  const wrapped = crypto.publicEncrypt({ key: publicKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, key);
  ok(unwrapKey(privateKey.export({ type: 'pkcs8', format: 'pem' }), wrapped).equals(key), 'RSA-OAEP anahtar açma');
  const data = Buffer.concat([crypto.randomBytes(CHUNK + 12345), Buffer.alloc(CHUNK, 7)]);
  const body = await run(gcmEncryptor(key), data);
  ok((await run(gcmDecryptor(key), body)).equals(data), 'gidiş-dönüş');
  const fails = async (b, k = key) => { try { await run(gcmDecryptor(k), b); return false; } catch { return true; } };
  const flip = Buffer.from(body); flip[Math.floor(body.length / 2)] ^= 1;
  ok(await fails(flip), 'tek bayt değişikliği reddedilmeli');
  ok(await fails(body.subarray(0, body.length - 20)), 'kesilmiş dosya reddedilmeli');
  ok(await fails(body, crypto.randomBytes(32)), 'yanlış anahtar reddedilmeli');
  ok(await fails(body, Buffer.alloc(32)), 'sıfır anahtar reddedilmeli');
  // backup.sh'nin kullandığı komut satırı yolu (anahtar standart girdiden): üretilen gövde gerçek anahtarla açılmalı.
  const { spawnSync } = await import('node:child_process');
  const self = fileURLToPath(import.meta.url);
  const enc = spawnSync(process.execPath, [self, 'encrypt'], { input: Buffer.concat([key, data]), maxBuffer: 1 << 26 });
  ok(enc.status === 0, 'komut satırı şifreleme');
  ok((await run(gcmDecryptor(key), enc.stdout)).equals(data), 'komut satırı gövdesi gerçek anahtarla açılmalı');
  ok(await fails(enc.stdout, Buffer.alloc(32)), 'komut satırı gövdesi sıfır anahtarla açılmamalı');
  const dec = spawnSync(process.execPath, [self, 'decrypt'], { input: Buffer.concat([key, enc.stdout]), maxBuffer: 1 << 26 });
  ok(dec.status === 0 && dec.stdout.equals(data), 'komut satırı çözme');
}

/** Standart girdinin ilk 32 baytını anahtar olarak ayırır, kalanını dönüştürücüye verir. */
function keyedStdin(make) {
  return new Promise((resolve, reject) => {
    let kb = Buffer.alloc(0); let t = null;
    process.stdin.on('data', (d) => {
      if (t) { if (!t.write(d)) { process.stdin.pause(); t.once('drain', () => process.stdin.resume()); } return; }
      kb = Buffer.concat([kb, d]);
      if (kb.length < 32) return;
      // Anahtar AYRI bir tampona kopyalanır; giriş tamponundaki kopya hemen sıfırlanır.
      t = make(Buffer.from(kb.subarray(0, 32)));
      kb.fill(0, 0, 32);
      t.on('error', reject);
      t.pipe(process.stdout);
      t.on('end', resolve);
      if (kb.length > 32) t.write(kb.subarray(32));
    });
    process.stdin.on('end', () => (t ? t.end() : reject(new Error('Anahtar okunamadı.'))));
    process.stdin.on('error', reject);
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  const [cmd, a, b] = process.argv.slice(2);
  const die = (e) => { process.stderr.write(`HATA: ${e.message}\n`); process.exit(2); };
  if (cmd === 'encrypt') keyedStdin(gcmEncryptor).catch(die);
  else if (cmd === 'decrypt') keyedStdin(gcmDecryptor).catch(die);
  else if (cmd === 'open' && a && b) {
    (async () => {
      const h = readHeader(a);
      if (h.version === 1 && !(await verifyBody(a, h.bodyOffset, h.sha))) throw new Error('Yedek bozuk (özet tutmuyor).');
      let secret;
      try { secret = unwrapKey(fs.readFileSync(b, 'utf8'), h.wrapped); } catch { throw new Error('Bu anahtar bu yedeği açamıyor.'); }
      const src = fs.createReadStream(a, { start: h.bodyOffset });
      // Çıktı gzip'lidir (yedek.sql.gz). Çıkış kodu 0 değilse çıktıyı KULLANMAYIN.
      pipeline(src, h.version === 2 ? gcmDecryptor(secret) : opensslDecipher(secret), process.stdout, (e) => (e ? die(e) : null));
    })().catch(die);
  } else if (cmd === 'selftest') {
    selfTest().then(() => process.stdout.write(`TRLB2 öz-test tamam (Node ${process.version})\n`)).catch(die);
  } else {
    process.stderr.write('Kullanım: encrypt | decrypt | open <yedek> <ozel-anahtar.pem> | selftest\n');
    process.exit(64);
  }
}
