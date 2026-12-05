// İç API (sunucular arası) yapılandırması — docs/IKI_SUNUCU_NIHAI_MIMARI.md §2, §5.2.
//
// FINANCE_MODE=local (VARSAYILAN): bugünkü tek sunucu. İç API sunucusu AÇILMAZ, outbox işçisi ÇALIŞMAZ, hiçbir
//   ortam değişkeni gerekmez. Bu dosyanın tek etkisi bu kararı vermektir.
// FINANCE_MODE=remote: A ve B iç API'yi mTLS + HMAC ile açar. Aşağıdaki ayarların HEPSİ zorunludur; eksikse sunucu
//   açılışta durur (yarım güvenlikle çalışmaz).
import fs from 'node:fs';

export const FINANCE_MODES = ['local', 'remote'];
const ANY_HOST = new Set(['0.0.0.0', '::', '']);

const list = (v) => String(v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

/** Ortamdan iç API ayarlarını okur ve doğrular. local modda yalnız { mode: 'local', enabled: false } döner. */
export function internalConfig(env = process.env, { exists = fs.existsSync } = {}) {
  const mode = String(env.FINANCE_MODE ?? 'local').trim() || 'local';
  if (!FINANCE_MODES.includes(mode)) throw new Error(`FINANCE_MODE geçersiz: "${mode}" (local | remote)`);
  if (mode === 'local') return { mode, enabled: false };

  const errors = [];
  // Yönler ayrı anahtar kullanır (§2.2): gelen istekleri doğrulayan anahtar(lar) ≠ giden istekleri imzalayan anahtar.
  // Gelen tarafta virgülle iki anahtar verilebilir (90 günlük değişimde eski + yeni birlikte kabul edilir).
  const inKeys = list(env.INTERNAL_HMAC_IN_KEYS);
  const outKey = String(env.INTERNAL_HMAC_OUT_KEY ?? '');
  if (!inKeys.length) errors.push('INTERNAL_HMAC_IN_KEYS');
  if (inKeys.some((k) => k.length < 32)) errors.push('INTERNAL_HMAC_IN_KEYS (her anahtar en az 32 karakter)');
  if (outKey.length < 32) errors.push('INTERNAL_HMAC_OUT_KEY (en az 32 karakter)');
  if (outKey && inKeys.includes(outKey)) errors.push('INTERNAL_HMAC_OUT_KEY gelen anahtarla AYNI olamaz (yönler ayrı)');

  const tls = { cert: env.INTERNAL_TLS_CERT, key: env.INTERNAL_TLS_KEY, ca: env.INTERNAL_TLS_CA };
  for (const [k, name] of [['cert', 'INTERNAL_TLS_CERT'], ['key', 'INTERNAL_TLS_KEY'], ['ca', 'INTERNAL_TLS_CA']]) {
    if (!tls[k]) errors.push(name);
    else if (!exists(tls[k])) errors.push(`${name} dosyası yok: ${tls[k]}`);
  }

  const peerCn = String(env.INTERNAL_PEER_CN ?? '').trim();
  if (!/^[a-z0-9][a-z0-9.-]{0,62}$/.test(peerCn)) errors.push('INTERNAL_PEER_CN (karşı sunucunun sertifika CN değeri)');
  // İç API yalnız özel IP'de dinler (§8 P8); tüm arayüzler (0.0.0.0) reddedilir.
  const host = String(env.INTERNAL_LISTEN_HOST ?? '').trim();
  if (ANY_HOST.has(host)) errors.push('INTERNAL_LISTEN_HOST (özel IP; 0.0.0.0 / :: kabul edilmez)');
  const port = Number(env.INTERNAL_PORT ?? 3100);
  if (!Number.isInteger(port) || port < 1 || port > 65535) errors.push('INTERNAL_PORT');
  const peerUrl = String(env.INTERNAL_PEER_URL ?? '').trim();
  if (!/^https:\/\/[^/\s]+$/.test(peerUrl)) errors.push('INTERNAL_PEER_URL (https://<özel IP>:3100, yol olmadan)');
  const target = String(env.INTERNAL_PEER_NAME ?? '').trim();
  if (!/^[a-z][a-z0-9_]{0,31}$/.test(target)) errors.push('INTERNAL_PEER_NAME (outbox hedef adı, ör. finance ya da app)');

  if (errors.length) throw new Error(`FINANCE_MODE=remote için eksik/geçersiz iç API ayarları: ${errors.join('; ')}`);
  return { mode, enabled: true, inKeys, outKey, tls, peerCn, host, port, peerUrl, target };
}

/** TLS dosyalarını okur (yalnız remote modda, açılışta bir kez). */
export function readTls({ cert, key, ca }, read = fs.readFileSync) {
  return { cert: read(cert), key: read(key), ca: read(ca) };
}
