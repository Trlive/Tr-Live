// Game Center açılış biletleri ve oyun bileti.
//
//   1) Uygulama, oturuma oturmuş oyuncu için açılış ister → sunucu 60 sn geçerli, TEK KULLANIMLIK bir kod üretir.
//      Kodun yalnız SHA-256 özeti saklanır. Kod adres satırında değil, parça (#c=…) içinde taşınır: parça sunucuya,
//      günlüklere ve Referer başlığına gitmez.
//   2) Oyun sayfası/sunucusu kodu /api/game-center/play/exchange ile değiştirir → kısa ömürlü oyun bileti (15 dk).
//      Değiştirme tek bir UPDATE … WHERE used_at IS NULL ile yapılır: aynı kod iki kez kullanılamaz (eşzamanlı ikinci
//      istek de reddedilir).
//   3) Oyun bileti uygulamanın genel oturum bileti DEĞİLDİR: ayrı anahtarla imzalanır, `aud` oyuna özeldir, içinde
//      kullanıcı kimliği yerine oturuma özel takma kimlik (pid) taşır.
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { jwtSecret } from '../../config.js';

export const CODE_TTL_SEC = 60;
export const GAME_TOKEN_TTL_SEC = 15 * 60;

const key = () => crypto.createHash('sha256').update(`trlive-game-center|${jwtSecret()}`).digest();

export const hashCode = (code) => crypto.createHash('sha256').update(String(code)).digest('hex');
export const newCode = () => crypto.randomBytes(24).toString('base64url');

/** Oturuma özel takma kimlik: sağlayıcı aynı kişiyi farklı oturumlarda ilişkilendiremez. */
export const pidFor = (sessionId, userId) => crypto.createHmac('sha256', key()).update(`pid|${sessionId}|${userId}`).digest('base64url').slice(0, 22);

export function signGameToken({ sessionId, gameId, pid }) {
  return jwt.sign({ sid: sessionId, pid }, key(), { algorithm: 'HS256', expiresIn: GAME_TOKEN_TTL_SEC, audience: `gc:${gameId}`, subject: pid });
}

/** Oyun biletini doğrular. gameId verilirse aud ona eşit olmalıdır. Geçersizse null. */
export function readGameToken(token, gameId = null) {
  if (typeof token !== 'string' || token.length > 1000) return null;
  try {
    const p = jwt.verify(token, key(), { algorithms: ['HS256'], ...(gameId ? { audience: `gc:${gameId}` } : {}) });
    const aud = String(p.aud ?? '');
    if (!aud.startsWith('gc:') || typeof p.sid !== 'string' || typeof p.pid !== 'string') return null;
    return { sessionId: p.sid, pid: p.pid, gameId: aud.slice(3) };
  } catch { return null; }
}

/** Sağlayıcı imzası: HMAC-SHA256(anahtar, sessionId|eventId|ts|pid1,pid2,…). Sabit zamanlı karşılaştırma. */
export function providerSignature(secret, { sessionId, eventId, ts, ranking }) {
  return crypto.createHmac('sha256', String(secret)).update(`${sessionId}|${eventId}|${ts}|${(ranking ?? []).join(',')}`).digest('hex');
}

export function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
