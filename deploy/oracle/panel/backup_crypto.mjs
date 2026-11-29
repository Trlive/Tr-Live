// Paket 1: şifreli yedek biçimi (backup.sh yazar, sunucu paneli geri yükleme provasında okur).
//
//   TRLB1\n
//   base64( RSA-OAEP-SHA256( yedek parolası ) )\n   ← açık anahtarla kilitlenir; yalnızca işletme sahibinin özel anahtarı açar
//   sha256( gövde )\n                               ← kazara bozulmayı yakalar (gizli değil)
//   gövde = openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 -salt   ("Salted__" + 8 bayt tuz + şifreli veri)
//
// Özel anahtar hiçbir zaman diske yazılmaz: çağıran bellekte tutar ve iş bitince bırakır.
import crypto from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { Transform } from 'node:stream';

export const ITER = 200000;

/** Dosya başlığını okur: { wrapped, sha, bodyOffset }. */
export function readHeader(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(4096);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    const text = buf.subarray(0, n).toString('latin1');
    const lines = text.split('\n');
    if (lines[0] !== 'TRLB1' || lines.length < 4) throw new Error('Şifreli yedek biçimi tanınmadı.');
    const bodyOffset = lines[0].length + lines[1].length + lines[2].length + 3;
    return { wrapped: Buffer.from(lines[1], 'base64'), sha: lines[2].trim(), bodyOffset };
  } finally { fs.closeSync(fd); }
}

/** Özel anahtarla yedek parolasını açar. */
export function unwrapPassphrase(privatePem, wrapped) {
  return crypto.privateDecrypt({ key: privatePem, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, wrapped);
}

/** Gövdenin özetini denetler. */
export async function verifyBody(file, bodyOffset, sha) {
  const h = crypto.createHash('sha256');
  await new Promise((resolve, reject) => {
    fs.createReadStream(file, { start: bodyOffset }).on('data', (d) => h.update(d)).on('end', resolve).on('error', reject);
  });
  return h.digest('hex') === sha;
}

/** "Salted__" başlığını okuyup openssl enc ile aynı anahtarı türeten çözücü akış. */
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

/** Şifreli yedeği düz SQL akışına çevirir (gunzip dahil). */
export function decryptStream(file, bodyOffset, passphrase) {
  return fs.createReadStream(file, { start: bodyOffset }).pipe(opensslDecipher(passphrase)).pipe(zlib.createGunzip());
}
