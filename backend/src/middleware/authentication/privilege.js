// Paket 1: işletme sahibi (owner) kimliği ve ayrıcalıklı işlemler için zorunlu iki adımlı doğrulama.
//
// Owner, veritabanındaki bir rol DEĞİLDİR: sunucunun ortam ayarındaki OWNER_USER_IDS listesiyle tanımlanır
// (uygulamadaki ID numarası ya da hesap kimliği; virgülle). Böylece uygulama veritabanında bir hesabın rolünü değiştirmek
// kimseyi owner yapmaz. Not: sunucuda root yetkisi ele geçirilirse bu ayar da değiştirilebilir; owner, sunucu ele
// geçirilmesine karşı bağımsız bir finans güvencesi değildir.
//
// Ayrıcalıklı işlem (owner, admin, support) yalnızca:
//   1) hesapta iki adımlı doğrulama AÇIKSA ve
//   2) istek, kod girilerek açılmış (ya da 2FA'nın kurulduğu) bir oturumdan geliyorsa (user_sessions.mfa_at)
// yapılabilir. Google / Facebook ile ya da eski cihazsız token ile açılan oturumlar bu şartı sağlamaz.
import { query } from '../../infrastructure/database/database.js';
import { isEnabled as twoFactorEnabled } from '../../modules/users/two_factor.service.js';
import { log } from '../../infrastructure/observability/log.js';
import { runAsFinanceActor } from '../../infrastructure/database/finance_actor.js';
import { fail } from '../../shared/errors/http.js';
import { mayActOnUser } from '../../shared/rules/staff.rules.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
let cache = { raw: null, ids: new Set(), at: 0 };

/** OWNER_USER_IDS → hesap kimlikleri kümesi (60 sn önbellek). Uygulama ID'si (rakam) verildiyse hesaba çevrilir. */
export async function ownerIds() {
  const raw = String(process.env.OWNER_USER_IDS ?? '').trim();
  if (cache.raw === raw && Date.now() - cache.at < 60e3) return cache.ids;
  const parts = raw.split(',').map((x) => x.trim()).filter(Boolean);
  const ids = new Set(parts.filter((x) => UUID_RE.test(x)).map((x) => x.toLowerCase()));
  const pub = parts.filter((x) => /^\d{3,20}$/.test(x));
  let resolved = 0;
  if (pub.length) {
    // Kullanıcı adından türemiş ID (yönetici rolü verilince tetikleyici public_id'yi kullanıcı adı yapar; kullanıcı adı rakam
    // olabilir) owner sayılmaz: yoksa henüz açılmamış bir owner numarasını kullanıcı adı yapıp yönetici olan biri owner olurdu.
    const r = await query(`SELECT id FROM users WHERE public_id = ANY($1::text[]) AND public_id IS DISTINCT FROM username`, [pub]);
    for (const row of r.rows) ids.add(String(row.id).toLowerCase());
    resolved = r.rowCount;
  }
  // Henüz bulunamayan uygulama ID'si varsa (hesap yeni açılacak) önbelleğe alınmaz: hesap açılınca hemen tanınsın.
  if (resolved >= pub.length) cache = { raw, ids, at: Date.now() };
  return ids;
}

export const isOwnerId = async (userId) => Boolean(userId) && (await ownerIds()).has(String(userId).toLowerCase());

/** Yönetici / yardımcı admin için zorunlu 2FA. Owner için her zaman zorunludur. Acil durumda STAFF_MFA_REQUIRED=0. */
export const staffMfaRequired = () => String(process.env.STAFF_MFA_REQUIRED ?? '1').trim() !== '0';

/** Bu istek ayrıcalıklı işlem için yeterli doğrulamayla mı geliyor. */
export async function privilegedMfaOk(user) {
  return Boolean(user?.session_mfa) && (await twoFactorEnabled(user.id));
}

export const MFA_REQUIRED_MESSAGE = 'Bu işlem için iki adımlı doğrulama gerekli. Yönetim panelinde iki adımlı doğrulamayı açın ve doğrulama koduyla yeniden giriş yapın.';
export const OWNER_ONLY_MESSAGE = 'Bu işlem yalnızca işletme sahibine aittir.';

export const mfaRequiredError = () => Object.assign(new Error(MFA_REQUIRED_MESSAGE), { status: 403, appCode: 'mfa_required' });

/** Reddedilen ayrıcalıklı deneme denetim kaydına yazılır (hata asıl yanıtı bozmaz). */
export async function auditDenied(req, action, extra = {}) {
  try {
    await query(
      `INSERT INTO financial_audit_logs(admin_id, user_id, action, reference_type, reference_id, metadata)
       VALUES($1, NULL, $2, 'route', $3, $4)`,
      [req.user?.id ?? null, action, `${req.method} ${String(req.originalUrl || req.url).split('?')[0]}`.slice(0, 200),
        JSON.stringify({ role: req.user?.db_role ?? req.user?.system_role ?? null, ...extra })],
    );
  } catch (e) {
    log.error('audit_denied_failed', { action, message: e.message });
  }
}

/**
 * Bu istek hedef hesaba ceza / kısıt uygulayabilir mi? İşletme sahibinin hesabına yalnız kendisi, yönetici hesabına hiç
 * kimse, yardımcı admine yalnız yönetici dokunur; silinmiş hesap değişmez. `/api/admin/users/:id/*` uçlarını admin.routes.js
 * korur; hedefi başka yoldan alan uçlar (denetim kuyruğu, yayın ihlali) bunu çağırır. Dönüş: hedefin satırı.
 */
export async function assertMayActOn(req, targetUserId, { allowDeleted = false } = {}) {
  const target = (await query(`SELECT id, system_role, account_status FROM users WHERE id = $1`, [targetUserId])).rows[0];
  if (!target) throw fail('Kullanıcı bulunamadı.', 404);
  if (!req.user.is_owner && (await isOwnerId(targetUserId))) {
    await auditDenied(req, 'owner_account_protected');
    throw fail('İşletme sahibinin hesabında yalnızca işletme sahibi işlem yapabilir.', 403);
  }
  if (!mayActOnUser(req.user.system_role, target.system_role)) throw fail('Bu hesap üzerinde işlem yetkiniz yok.', 403);
  if (!allowDeleted && target.account_status === 'deleted') throw fail('Silinmiş hesap değiştirilemez.', 409);
  return target;
}

/** Yalnızca owner (ve owner'ın 2FA'lı oturumu). requireAuth'tan sonra kullanılır. */
export async function requireOwner(req, res, next) {
  try {
    if (!req.user?.is_owner) {
      await auditDenied(req, 'owner_only_denied');
      return next(Object.assign(new Error(OWNER_ONLY_MESSAGE), { status: 403 }));
    }
    if (!(await privilegedMfaOk(req.user))) {
      await auditDenied(req, 'owner_mfa_denied');
      return next(mfaRequiredError());
    }
    // Bu isteğin geri kalanı (rota + yazdığı işlemler) mali işlem işaretiyle çalışır (veritabanı koruması, migration 128).
    runAsFinanceActor(req.user.id, () => next());
  } catch (e) { next(e); }
}
