// Web yükleme sayfasının (/pay) girişi: uygulamadaki ID + uygulamanın "Sohbet" bölümüne (TR Live Ekibi) gelen 6 haneli kod.
//
//  * Kod yalnız özetiyle saklanır, 10 dakika geçerlidir, en fazla 5 kez denenir; yeni kod 180 saniyede bir istenebilir.
//  * Kod doğruysa 30 dakikalık sayfa oturumu açılır. Oturum yalnız bu sayfada geçer: uygulama hesabına giriş vermez,
//    bakiye harcayamaz; kendi adına yükleme siparişi açabilir ve (bayiyse) kendi bayi paketlerini görür.
import crypto from 'node:crypto';
import { query, tx } from '../../infrastructure/database/database.js';
import { fail } from '../../shared/errors/http.js';
import { jwtSecret } from '../../config.js';
import { teamMessage } from '../notifications/notify.service.js';

export const CODE_TTL_MIN = 10;
export const RESEND_SEC = 180;
export const SESSION_MIN = 30;
const MAX_ATTEMPTS = 5;
const DAILY_MAX = 20;

const codeHash = (userId, code) => crypto.createHmac('sha256', jwtSecret()).update(`web_pay:${userId}:${code}`).digest('hex');
const tokenHash = (token) => crypto.createHash('sha256').update(token).digest('hex');

async function activeUser(publicId) {
  const id = String(publicId ?? '').trim();
  if (!/^\d{5,12}$/.test(id)) throw fail('Uygulamadaki ID numaranızı girin (yalnızca rakam).');
  const u = (await query(`SELECT id FROM users WHERE public_id = $1 AND account_status = 'active'`, [id])).rows[0];
  if (!u) throw fail('Bu ID ile bir hesap bulunamadı.', 404);
  return u;
}

/** Kod üretir ve hesabın sahibine uygulamadan gönderir. Yalnız en son gönderilen kod çalışır. */
export async function requestWebCode(publicId, ip = null) {
  const user = await activeUser(publicId);
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  await tx(async (c) => {
    // Aynı anda gelen iki istek aynı hesaba iki kod göndermesin.
    await c.query(`SELECT pg_advisory_xact_lock(hashtextextended('web_pay:' || $1::text, 0))`, [user.id]);
    const r = (await c.query(
      `SELECT COUNT(*)::int AS day, EXTRACT(EPOCH FROM NOW() - MAX(created_at))::float AS ago
       FROM web_pay_codes WHERE user_id = $1 AND created_at > NOW() - INTERVAL '24 hours'`, [user.id],
    )).rows[0];
    if (r.ago !== null && r.ago < RESEND_SEC) throw fail(`Yeni kod için ${Math.ceil(RESEND_SEC - r.ago)} saniye bekleyin.`, 429);
    if (r.day >= DAILY_MAX) throw fail('Bu hesaba bugün çok fazla kod gönderildi. Yarın tekrar deneyin.', 429);
    await c.query(`UPDATE web_pay_codes SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL`, [user.id]);
    await c.query(
      `INSERT INTO web_pay_codes(user_id, code_hash, ip, expires_at) VALUES($1, $2, $3, NOW() + $4::int * INTERVAL '1 minute')`,
      [user.id, codeHash(user.id, code), ip, CODE_TTL_MIN],
    );
    // Eski kayıtlar (IP içerir) tutulmaz.
    await c.query(`DELETE FROM web_pay_codes WHERE created_at < NOW() - INTERVAL '2 days'`);
    await c.query(`DELETE FROM web_pay_sessions WHERE expires_at < NOW()`);
  });
  await teamMessage(user.id, `${code} – Web sitesindeki Coin yükleme sayfası için doğrulama kodunuz. ${CODE_TTL_MIN} dakika geçerlidir, kimseyle paylaşmayın.`);
  return { resendSeconds: RESEND_SEC, expiresInMin: CODE_TTL_MIN };
}

/** Kodu denetler, sayfa oturumu açar. Deneme hakkı karşılaştırmadan ÖNCE düşülür (aynı anda gelen denemeler sayaçtan kaçamaz). */
export async function loginWithWebCode(publicId, code, ip = null) {
  const digits = String(code ?? '').replace(/\D/g, '');
  if (digits.length !== 6) throw fail('Kod 6 haneli olmalı.');
  const user = await activeUser(publicId);
  const row = (await query(
    `SELECT id, expires_at < NOW() AS expired FROM web_pay_codes WHERE user_id = $1 AND used_at IS NULL ORDER BY created_at DESC LIMIT 1`, [user.id],
  )).rows[0];
  if (!row || row.expired) throw fail('Kodun süresi doldu. Yeni kod isteyin.', 410);
  const tried = (await query(
    `UPDATE web_pay_codes SET attempts = attempts + 1 WHERE id = $1 AND used_at IS NULL AND attempts < $2 RETURNING code_hash, attempts`,
    [row.id, MAX_ATTEMPTS],
  )).rows[0];
  if (!tried) throw fail('Çok fazla hatalı deneme. Yeni kod isteyin.', 429);
  if (!crypto.timingSafeEqual(Buffer.from(tried.code_hash, 'hex'), Buffer.from(codeHash(user.id, digits), 'hex'))) {
    const left = MAX_ATTEMPTS - tried.attempts;
    throw fail(left > 0 ? `Kod hatalı. ${left} deneme hakkın kaldı.` : 'Çok fazla hatalı deneme. Yeni kod isteyin.');
  }
  const token = crypto.randomBytes(32).toString('base64url');
  await tx(async (c) => {
    const used = await c.query(`UPDATE web_pay_codes SET used_at = NOW() WHERE id = $1 AND used_at IS NULL`, [row.id]);
    if (!used.rowCount) throw fail('Kodun süresi doldu. Yeni kod isteyin.', 410);
    await c.query(
      `INSERT INTO web_pay_sessions(token_hash, user_id, ip, expires_at) VALUES($1, $2, $3, NOW() + $4::int * INTERVAL '1 minute')`,
      [tokenHash(token), user.id, ip, SESSION_MIN],
    );
  });
  return { token, expiresInMin: SESSION_MIN };
}

/** Oturumdaki kullanıcı; oturum yok / süresi dolmuş / hesap kapanmışsa null. */
export async function webPaySession(token) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(String(token ?? ''))) return null;
  return (await query(
    `SELECT u.id, u.public_id, u.username, u.display_name, u.avatar_url, u.country_code, u.hide_country, u.coin_level
     FROM web_pay_sessions s JOIN users u ON u.id = s.user_id AND u.account_status = 'active'
     WHERE s.token_hash = $1 AND s.expires_at > NOW()`, [tokenHash(token)],
  )).rows[0] ?? null;
}

export const closeWebPaySession = (token) => query(`DELETE FROM web_pay_sessions WHERE token_hash = $1`, [tokenHash(String(token ?? ''))]);
