// Korumalı dosyaların (hediye, çerçeve, giriş efekti, rozet) şifreli teslimi.
//
// Neden: oturumu olan biri dosyayı uygulamanın dışından, küçük bir programla düz olarak indirebiliyordu; telefonun
// önbelleğindeki kopya da düzdü. Şifreli teslimde uygulama dosyayı geldiği gibi saklar, yalnız oynatırken bellekte çözer.
//
// Kim ne alır:
//  - Şifreyi açabilen uygulama (2.195.0+) isteğe `X-Media-Seal: 1` ekler → şifreli.
//  - Eski uygulama başlığı göndermez → düz. "En düşük sürüm" 2.195.0 yapılınca başlıksız istek de şifreli cevap alır;
//    düz dosyayı yalnız yönetim hesapları (panel) görür.
//  - `protectAssets` kapalıysa herkese düz (sorun çıkarsa kapatma anahtarı).
//
// Sınır (dürüst): dosya telefonda oynayacağı için anahtar da telefona gider. Uygulamayı tersine mühendislikle inceleyen
// kararlı biri çözebilir; bu katman hazır programla / dosya yöneticisiyle toplu kopyalamayı bitirir.
//
// Biçim (32 bayt başlık + gövde): 'TRLB' | sürüm=1 | bayrak (1: gövde gzip) | 0 0 | anahtar kimliği (4) | tuz (16) | denetim (4)
//   kök    = HMAC-SHA256(oturum sırrı, 'trlive-media-seal-v1')      uygulamaya GET /api/media/key ile verilir
//   anahtar = HMAC-SHA256(kök, uygulama parçası || tuz)             her dosyada farklı
//   gövde  = ChaCha20 (RFC 8439; nonce 0, sayaç 1'den): istenen yerden okunabilir, video tamamı çözülmeden oynar
// Aynı biçim uygulamada: mobile/lib/services/media_vault.dart ve yerel/flutter_vap_kit SealedClip.kt.
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { jwtSecret } from '../../config.js';
import { query } from '../../infrastructure/database/database.js';
import { compareVersions } from '../system/app_config.service.js';

export const SEAL_SINCE = '2.195.0';
export const SEAL_HEADER_BYTES = 32;
const GZIP = 1;
const CHUNK = 256 * 1024;
const gzip = promisify(zlib.gzip);

// Uygulamanın içinde de duran parça: yalnız /api/media/key cevabını gören kişi dosyayı çözemez.
const APP_PART = Buffer.from('f76064e0dda5e2655eae5c635026832b984502556a549c1872c1bcc0bba9347d', 'hex');

const hmac = (key, ...parts) => {
  const h = crypto.createHmac('sha256', key);
  for (const p of parts) h.update(p);
  return h.digest();
};

let root = null;
function rootKey() {
  const secret = jwtSecret();
  if (root?.secret !== secret) {
    const key = hmac(secret, 'trlive-media-seal-v1');
    root = { secret, key, id: crypto.createHash('sha256').update(key).digest().subarray(0, 4) };
  }
  return root;
}

/** Kullanılan anahtarın kısa adı (dosya başlığında ve ETag'de; anahtarı ele vermez). */
export const sealId = () => rootKey().id.toString('hex');

/** Uygulamaya verilen anahtar. */
export const appSealKey = () => ({ v: 1, id: sealId(), key: rootKey().key.toString('base64') });

function sealer(id, flags) {
  const { key, id: kid } = rootKey();
  const salt = hmac(key, `salt:${id}:${flags}`).subarray(0, 16);
  const fileKey = hmac(key, APP_PART, salt);
  const head = Buffer.concat([
    Buffer.from('TRLB'), Buffer.from([1, flags, 0, 0]), kid, salt, hmac(fileKey, 'check').subarray(0, 4),
  ]);
  const iv = Buffer.alloc(16);
  iv.writeUInt32LE(1, 0);
  return { head, cipher: crypto.createCipheriv('chacha20', fileKey, iv) };
}

// Şifreli veri yolda sıkışmaz: metin dosyası (Lottie) önce sıkıştırılır.
async function packed({ mime, data }) {
  if (data.length < 1024 || !/json|xml|text/.test(mime)) return { body: data, flags: 0 };
  const z = await gzip(data);
  return z.length < data.length ? { body: z, flags: GZIP } : { body: data, flags: 0 };
}

const drained = (res) => new Promise((done) => {
  const end = () => { res.off('drain', end); res.off('close', end); done(); };
  res.once('drain', end);
  res.once('close', end);
});

/** Dosyayı şifreleyerek gönderir. Büyük dosya parça parça şifrelenir: diğer istekler beklemez, bellekte ikinci kopya oluşmaz. */
export async function sendSealed(req, res, id, file, headers) {
  const { body, flags } = await packed(file);
  const { head, cipher } = sealer(id, flags);
  res.set({ ...headers, 'Content-Type': 'application/octet-stream', 'X-Media-Seal': '1', 'Content-Length': String(head.length + body.length) });
  if (req.method === 'HEAD') return res.end();
  res.write(head);
  for (let at = 0; at < body.length; at += CHUNK) {
    if (res.destroyed) return undefined;
    if (!res.write(cipher.update(body.subarray(at, at + CHUNK)))) {
      if (res.destroyed) return undefined;
      await drained(res);
    }
  }
  return res.end();
}

// Panel, düz dosyayı <img>/<video> ile gösterir. Rol dakikada bir okunur.
const staff = new Map(); // hesap → { at, ok }
async function isStaff(uid) {
  const hit = staff.get(uid);
  if (hit && Date.now() - hit.at < 60_000) return hit.ok;
  let ok = false;
  try {
    ok = (await query(`SELECT 1 FROM users WHERE id = $1 AND system_role IN ('admin','support')`, [uid])).rowCount > 0;
  } catch { return false; }
  staff.set(uid, { at: Date.now(), ok });
  if (staff.size > 500) staff.delete(staff.keys().next().value);
  return ok;
}

/** Korumalı dosya bu isteğe şifreli mi gider? */
export async function wantsSeal(req, cfg, uid) {
  if (cfg?.protectAssets === false) return false;
  if (req.headers['x-media-seal']) return true;
  if (compareVersions(cfg?.minAppVersion ?? '0.0.0', SEAL_SINCE) < 0) return false;
  return !(uid && await isStaff(uid));
}

/** Testler için. */
export function _resetSeal() { staff.clear(); root = null; }
