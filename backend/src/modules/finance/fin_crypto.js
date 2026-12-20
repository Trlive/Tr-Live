// Hassas finans verisi şifrelemesi (IBAN, cüzdan adresi, yasal ad). AES-256-GCM, rastgele 12 bayt IV.
//
// Anahtarlar YALNIZ sunucu ortamında: FIN_DATA_KEYS='{"k1":"<base64 32 bayt>","k2":"..."}' ve FIN_DATA_KEY_ID='k2'
// (yeni yazımlarda kullanılan anahtar). Eski anahtar listede kaldıkça eski kayıtlar okunur → anahtar değişimi (rotasyon)
// kesintisizdir. HMAC özetleri için ayrı anahtar: FIN_HASH_KEY (base64 ≥ 32 bayt); değişirse eşleşme özetleri yeniden
// hesaplanmalıdır (bu yüzden rotasyonu yoktur). Anahtar üretimi ve yedeği: docs/FINANS_ANAHTAR_YONETIMI.md.
//
// Şifreli biçim: 1 bayt sürüm (1) | 12 bayt IV | 16 bayt etiket | şifreli metin. Ek doğrulama verisi (AAD) olarak
// "tablo:sütun:anahtarKimliği" kullanılır: bir sütunun şifreli metni başka sütuna kopyalanırsa çözülmez.
import crypto from 'node:crypto';

const VERSION = 1;

function parseKeys(env = process.env) {
  let map = {};
  try { map = env.FIN_DATA_KEYS ? JSON.parse(env.FIN_DATA_KEYS) : {}; } catch { throw new Error('FIN_DATA_KEYS geçerli JSON değil.'); }
  const keys = new Map();
  for (const [id, b64] of Object.entries(map)) {
    if (!/^[a-z0-9_-]{1,16}$/i.test(id)) throw new Error(`FIN_DATA_KEYS: geçersiz anahtar kimliği "${id}"`);
    const k = Buffer.from(String(b64), 'base64');
    if (k.length !== 32) throw new Error(`FIN_DATA_KEYS: "${id}" anahtarı 32 bayt olmalı (base64).`);
    keys.set(id, k);
  }
  const active = env.FIN_DATA_KEY_ID || (keys.size === 1 ? [...keys.keys()][0] : null);
  if (active && !keys.has(active)) throw new Error(`FIN_DATA_KEY_ID "${active}" FIN_DATA_KEYS içinde yok.`);
  const hk = env.FIN_HASH_KEY ? Buffer.from(env.FIN_HASH_KEY, 'base64') : null;
  if (hk && hk.length < 32) throw new Error('FIN_HASH_KEY en az 32 bayt olmalı (base64).');
  return { keys, active, hashKey: hk };
}

let cache = null;
const state = () => (cache ??= parseKeys());
/** Testler ortamı değiştirdiğinde önbelleği sıfırlar. */
export const resetFinCrypto = () => { cache = null; };

/** Şifreleme kullanılabilir mi (yazım anahtarı + özet anahtarı tanımlı)? */
export function finCryptoReady() {
  try { const s = state(); return Boolean(s.active && s.hashKey); } catch { return false; }
}

export function finCryptoStatus() {
  try {
    const s = state();
    return { ready: Boolean(s.active && s.hashKey), activeKeyId: s.active, keyIds: [...s.keys.keys()], hashKey: Boolean(s.hashKey), error: null };
  } catch (e) {
    return { ready: false, activeKeyId: null, keyIds: [], hashKey: false, error: e.message };
  }
}

const notReady = () => Object.assign(new Error('Ödeme bilgisi şifreleme anahtarı sunucuda tanımlı değil; işlem güvenlik için durduruldu.'), { status: 503, appCode: 'fin_crypto_unavailable' });

export function encryptField(plain, aad) {
  const s = state();
  if (!s.active) throw notReady();
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', s.keys.get(s.active), iv, { authTagLength: 16 });
  c.setAAD(Buffer.from(`${aad}:${s.active}`));
  const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return { enc: Buffer.concat([Buffer.from([VERSION]), iv, c.getAuthTag(), ct]), keyId: s.active };
}

export function decryptField(buf, keyId, aad) {
  const s = state();
  const k = s.keys.get(keyId);
  if (!k) throw Object.assign(new Error(`Şifre çözme anahtarı "${keyId}" sunucuda yok.`), { status: 503, appCode: 'fin_crypto_unavailable' });
  const b = Buffer.from(buf);
  if (b[0] !== VERSION || b.length < 29) throw new Error('Şifreli veri biçimi tanınmadı.');
  const d = crypto.createDecipheriv('aes-256-gcm', k, b.subarray(1, 13), { authTagLength: 16 });
  d.setAAD(Buffer.from(`${aad}:${keyId}`));
  d.setAuthTag(b.subarray(13, 29));
  return Buffer.concat([d.update(b.subarray(29)), d.final()]).toString('utf8');
}

/** HMAC-SHA256 (hex). Girdi önceden normalize edilmelidir. */
export function finHash(normalized) {
  const s = state();
  if (!s.hashKey) throw notReady();
  return crypto.createHmac('sha256', s.hashKey).update(String(normalized), 'utf8').digest('hex');
}
