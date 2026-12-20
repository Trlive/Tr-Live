import { query, tx } from '../../infrastructure/database/database.js';
import { fail } from '../../shared/errors/http.js';
import { newSecret, verifyCode, matchStep, otpauthUri, newRecoveryCodes, hashRecovery } from './totp.service.js';

/// Yönetici iki adımlı doğrulaması.
///
/// ## Kurulum sırası bilinçli
///
/// 1. `beginSetup` gizli anahtar üretir ve kaydeder — ama **2FA'yı AÇMAZ**.
/// 2. `confirmSetup` ilk doğru kodu bekler; ancak o zaman açılır ve kurtarma kodları verilir.
///
/// Anahtarı kaydedip hemen açmak, yanlış kurulumda (kullanıcı QR'ı okutamadı, saat kayık)
/// yöneticiyi kendi panelinden kilitlemek demektir. Doğrulama olmadan açılmaz.

/** Hesabın 2FA durumu. */
export async function statusOf(userId) {
  const u = (await query(`SELECT totp_secret, totp_enabled_at FROM users WHERE id = $1`, [userId])).rows[0];
  if (!u) throw fail('Kullanıcı bulunamadı.', 404);
  const left = (await query(
    `SELECT COUNT(*)::int AS n FROM user_recovery_codes WHERE user_id = $1 AND used_at IS NULL`, [userId],
  )).rows[0].n;
  return { enabled: !!u.totp_enabled_at, pending: !!u.totp_secret && !u.totp_enabled_at, recoveryLeft: left };
}

export const isEnabled = async (userId) =>
  !!(await query(`SELECT 1 FROM users WHERE id = $1 AND totp_enabled_at IS NOT NULL`, [userId])).rowCount;

/** Yeni anahtar üretir. Zaten açıksa reddeder: açık 2FA'yı değiştirmek önce kapatmayı gerektirir. */
export async function beginSetup(userId, accountLabel) {
  const st = await statusOf(userId);
  if (st.enabled) throw fail('İki adımlı doğrulama zaten açık. Değiştirmek için önce kapatın.', 409);
  const secret = newSecret();
  await query(`UPDATE users SET totp_secret = $2 WHERE id = $1`, [userId, secret]);
  return { secret, uri: otpauthUri(secret, { account: accountLabel || 'yonetici' }) };
}

/**
 * İlk kodu doğrular ve 2FA'yı açar. Kurtarma kodları **yalnızca burada, bir kez** gösterilir.
 *
 * Sonradan tekrar gösterilemezler (özet saklanıyor); kaybedilirse yenileri üretilir.
 */
export async function confirmSetup(userId, code) {
  const u = (await query(`SELECT totp_secret, totp_enabled_at FROM users WHERE id = $1`, [userId])).rows[0];
  if (!u?.totp_secret) throw fail('Önce kurulumu başlatın.', 409);
  if (u.totp_enabled_at) throw fail('İki adımlı doğrulama zaten açık.', 409);
  if (!verifyCode(u.totp_secret, code)) throw fail('Kod doğrulanamadı. Telefonun saatini kontrol edin.', 401);

  const codes = newRecoveryCodes(8);
  await tx(async (c) => {
    await c.query(`UPDATE users SET totp_enabled_at = NOW() WHERE id = $1`, [userId]);
    await c.query(`DELETE FROM user_recovery_codes WHERE user_id = $1`, [userId]);
    for (const code of codes) {
      await c.query(`INSERT INTO user_recovery_codes(user_id, code_hash) VALUES($1,$2)
                     ON CONFLICT (user_id, code_hash) DO NOTHING`, [userId, hashRecovery(code)]);
    }
  });
  return { recoveryCodes: codes };
}

/// Girişte kod doğrulaması. Kurtarma kodu da kabul edilir ve **tüketilir**.
///
/// Kurtarma kodu tüketimi aynı transaction içinde ve `used_at IS NULL` koşuluyla yapılır:
/// aynı kodla eşzamanlı iki giriş denemesinden yalnızca biri geçer.
/** Art arda bu kadar hatalı kodda (hesap başına, bütün IP'ler ve sunucular toplamı) kod doğrulaması kapanır. */
export const TOTP_MAX_FAILS = 10;
/** Kapanma süresi (dakika). Şifre girişini değil, yalnız 2FA kodunu kapatır. */
export const TOTP_LOCK_MINUTES = 15;

/**
 * Giriş / yetkili işlem kodu doğrulaması (TOTP ya da tek kullanımlık kurtarma kodu).
 *
 * Kaba kuvvete karşı sayaç HESAP BAŞINA ve veritabanında tutulur (totp_guard, migration 157): IP başına bellek içi
 * sınır tek başına yetmiyordu (çok IP'li saldırgan, iki sunucu). Aynı zaman adımının kodu ikinci kez kabul edilmez
 * (çalınan / omuz üstünden görülen kod tekrar kullanılamaz) — yalnız `singleUse` ile (şifreli GİRİŞ). Oturum açmış
 * personelin yetkili işlem onayında (paket yükleme, 2FA kapatma) aynı kod 30 sn içinde ikinci işlemde de geçerlidir:
 * orada saldırganın zaten geçerli bir personel oturumuna sahip olması gerekir. Tekrar denemesi hatalı deneme sayılır.
 * Kapalıyken 429 fırlatır; doğru kod sayacı sıfırlar.
 */
export async function verifyLogin(userId, code, { now = Date.now(), singleUse = false } = {}) {
  const u = (await query(`SELECT totp_secret, totp_enabled_at FROM users WHERE id = $1`, [userId])).rows[0];
  if (!u?.totp_enabled_at || !u.totp_secret) return true; // 2FA kapalı: doğrulanacak bir şey yok
  const c = String(code || '').trim();
  if (!c) return false;
  return tx(async (db) => {
    await db.query(`INSERT INTO totp_guard(user_id) VALUES($1) ON CONFLICT (user_id) DO NOTHING`, [userId]);
    const g = (await db.query(
      `SELECT fails, last_step, locked_until > NOW() AS locked,
              GREATEST(1, CEIL(EXTRACT(EPOCH FROM (locked_until - NOW())) / 60))::int AS minutes
         FROM totp_guard WHERE user_id = $1 FOR UPDATE`,
      [userId],
    )).rows[0];
    if (g.locked) throw fail(`Çok fazla hatalı doğrulama kodu. ${g.minutes} dakika sonra tekrar deneyin.`, 429);

    const matched = matchStep(u.totp_secret, c, { now });
    // Aynı (ya da daha eski) zaman adımının kodu ikinci kez kabul edilmez: hatalı deneme sayılır.
    const replay = singleUse && matched !== null && g.last_step !== null && BigInt(matched) <= BigInt(g.last_step);
    const step = replay ? null : matched;
    let ok = step !== null;
    if (matched === null) {
      const r = await db.query(
        `UPDATE user_recovery_codes SET used_at = NOW()
          WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL RETURNING id`,
        [userId, hashRecovery(c)],
      );
      ok = r.rowCount > 0;
    }
    if (ok) {
      await db.query(
        `UPDATE totp_guard SET fails = 0, locked_until = NULL, last_step = COALESCE($2::bigint, last_step), updated_at = NOW()
          WHERE user_id = $1`,
        // Yalnız GİRİŞ kodu "kullanıldı" sayılır; yetkili işlem onayı girişin kodunu yakmaz.
        [userId, step === null || !singleUse ? null : String(step)],
      );
      return true;
    }
    // Sınıra ulaşınca kod doğrulaması kapanır ve sayaç sıfırlanır (kapanma bitince yeniden 10 hak).
    const fails = g.fails + 1;
    const lock = fails >= TOTP_MAX_FAILS;
    await db.query(
      `UPDATE totp_guard SET fails = $2, updated_at = NOW(),
              locked_until = CASE WHEN $3 THEN NOW() + make_interval(mins => $4) ELSE locked_until END
        WHERE user_id = $1`,
      [userId, lock ? 0 : fails, lock, TOTP_LOCK_MINUTES],
    );
    return false;
  });
}

/**
 * 2FA'yı kapatır. **Mevcut kod ya da kurtarma kodu gerekir.**
 *
 * Yalnızca şifreyle kapatılabilseydi 2FA'nın hiçbir anlamı kalmazdı: şifreyi çalan kişi önce
 * 2FA'yı kapatır, sonra girerdi.
 */
export async function disable(userId, code) {
  if (!(await verifyLogin(userId, code))) throw fail('Kod doğrulanamadı.', 401);
  await tx(async (c) => {
    await c.query(`UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL WHERE id = $1`, [userId]);
    await c.query(`DELETE FROM user_recovery_codes WHERE user_id = $1`, [userId]);
  });
  return { ok: true };
}

/** Kurtarma kodlarını yeniler (eskiler geçersiz olur). Mevcut kod gerekir. */
export async function regenerateRecovery(userId, code) {
  if (!(await verifyLogin(userId, code))) throw fail('Kod doğrulanamadı.', 401);
  const codes = newRecoveryCodes(8);
  await tx(async (c) => {
    await c.query(`DELETE FROM user_recovery_codes WHERE user_id = $1`, [userId]);
    for (const x of codes) {
      await c.query(`INSERT INTO user_recovery_codes(user_id, code_hash) VALUES($1,$2)
                     ON CONFLICT (user_id, code_hash) DO NOTHING`, [userId, hashRecovery(x)]);
    }
  });
  return { recoveryCodes: codes };
}
