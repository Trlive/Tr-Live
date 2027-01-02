// Ajans açma — tek yol. Yönetim paneli, Davet Merkezi önerisi ve kullanıcının kendisi (uygulama → Ajans Kur) createAgency'den geçer.
//
// Kullanıcının kendi ajansını kurması (createOwnAgency):
//  1) Sözleşmeyi sonuna kadar okuyup kabul eder; uygulama okuduğu metnin özetini gönderir (metin arada değiştiyse 409).
//  2) Ad, e-posta, ülke ve varsa davet kodu. Telefonu doğrulanmamışsa önce telefon doğrulanır (428 phone_required).
//  3) Ajans, kodları ve sözleşme kaydı AYNI işlemde yazılır: biri olmadan diğeri olmaz.
// Panel → Ajans ayarları: 'auto' ajans hemen açılır · 'review' yönetici onayını bekler · 'off' kapalı.
import crypto from 'node:crypto';
import { query, tx } from '../../infrastructure/database/database.js';
import { hub } from '../../infrastructure/websocket/realtime.js';
import { cleanPublic } from '../../middleware/security/safe_text.js';
import { fail, text } from '../../shared/errors/http.js';
import { recordAcceptance, shownView } from '../contracts/contracts.service.js';
import { normalizeEmail } from '../notifications/email_codes.service.js';
import { notifyUser } from '../notifications/notify.service.js';
import { loadPayConfig } from '../payroll/agency_metrics.service.js';
import { getConfig, phoneVerifyOn } from '../system/app_config.service.js';

/** Uygulamadaki formda ad sayacı (n/10). Yönetici panelden daha uzun ad verebilir. */
export const AGENCY_NAME_MAX = 10;
export const AGENCY_NAME_MIN = 2;

// Resmî hesap gibi görünen adlar (yalnız kullanıcının kendi kurduğu ajansta denetlenir).
const RESERVED_NAME = /tr\s*[-_.]?\s*live|offic|resm[iî]|admin|y[oö]net[iı]c[iı]|destek|support|moderat/i;

// ---------------------------------------------------------------- Kodlar
/** 8 haneli ajans kodu (ilk hane 0 olmaz) ya da 6 karakterlik davet kodu (karışan I, O, 0, 1 kullanılmaz). */
const CODES = {
  agency_code: () => String(10000000 + crypto.randomInt(0, 90000000)),
  invite_code: () => Array.from({ length: 6 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[crypto.randomInt(0, 32)]).join(''),
};

async function ensureCode(column, agencyId, run) {
  const cur = (await run(`SELECT ${column} AS code FROM agencies WHERE id = $1`, [agencyId])).rows[0];
  if (!cur) return null;
  if (cur.code) return cur.code;
  for (let i = 0; i < 10; i += 1) {
    try {
      const r = await run(`UPDATE agencies SET ${column} = $2 WHERE id = $1 AND ${column} IS NULL RETURNING ${column} AS code`, [agencyId, CODES[column]()]);
      return r.rows[0]?.code ?? (await run(`SELECT ${column} AS code FROM agencies WHERE id = $1`, [agencyId])).rows[0].code;
    } catch (error) {
      if (error.code !== '23505') throw error;
    }
  }
  throw fail('Ajans kodu üretilemedi.', 503);
}
export const ensureAgencyCode = (agencyId, run = query) => ensureCode('agency_code', agencyId, run);
export const ensureInviteCode = (agencyId, run = query) => ensureCode('invite_code', agencyId, run);

/** Davet eden etkin ajans: 6 karakterlik davet kodu ya da 8 haneli ajans kodu. */
export async function agencyIdByCode(code, run = query) {
  const c = String(code ?? '').trim().toUpperCase();
  const column = /^\d{8}$/.test(c) ? 'agency_code' : /^[A-Z0-9]{6}$/.test(c) ? 'invite_code' : null;
  if (!column) throw fail('Davet kodu geçersiz: 6 karakterlik davet kodunu ya da 8 haneli ajans kodunu yazın.');
  const a = (await run(`SELECT id FROM agencies WHERE ${column} = $1 AND status = 'active'`, [c])).rows[0];
  if (!a) throw fail('Bu koda ait aktif ajans bulunamadı.', 404);
  return a.id;
}

// ---------------------------------------------------------------- Ortak kurulum
/** Ajans açar (transaction içinde): kişi ajans sahibi olur, ajans doğrudan aktiftir. via: 'admin' | 'self' | 'referral'. */
export async function createAgency(c, { userId, name, description = null, adminId = null, referrerAgencyId = null, email = null, countryCode = null, via = 'admin' }) {
  const u = (await c.query(`SELECT id, account_status FROM users WHERE id = $1 FOR UPDATE`, [userId])).rows[0];
  if (!u || u.account_status !== 'active') throw fail('Kullanıcı bulunamadı veya hesabı aktif değil.', 404);
  if ((await c.query(`SELECT 1 FROM agencies WHERE owner_id = $1 AND status <> 'rejected'`, [userId])).rowCount) {
    throw fail(via === 'self' ? 'Zaten bir ajansınız var.' : 'Bu kullanıcının zaten bir ajansı var.', 409);
  }
  // Ajans sahibi aynı anda başka ajansın asistanı olamaz.
  await c.query(`UPDATE agency_assistants SET status = 'resigned', ended_at = NOW() WHERE user_id = $1 AND status IN ('active','pending')`, [userId]);
  const row = (await c.query(
    `INSERT INTO agencies(name, owner_id, description, status, approved_by, approved_at, referrer_agency_id, contact_email, country_code, created_via)
     VALUES($1,$2,$3,'active',$4,NOW(),$5,$6,$7,$8) RETURNING *`,
    [name, userId, description, adminId, referrerAgencyId, email, countryCode, via],
  )).rows[0];
  await c.query(
    `INSERT INTO financial_audit_logs(admin_id, user_id, action, reference_type, reference_id, metadata) VALUES($1,$2,'agency_create','agency',$3,$4)`,
    [adminId, userId, row.id, JSON.stringify({ name, referrerAgencyId, via })],
  );
  return row;
}

export const agencyDupError = (error) => {
  if (error.code === '23505') return fail(error.constraint === 'idx_agencies_owner' ? 'Bu kullanıcının zaten bir ajansı var.' : 'Bu ajans adı kullanılıyor.', 409);
  return error;
};

// ---------------------------------------------------------------- Telefon şartı
/** Telefon doğrulaması isteniyor ve kullanıcının telefonu doğrulanmamış mı? (Firebase bağlı değilse kimseden istenmez.) */
export const phoneMissing = async (user) => phoneVerifyOn(await getConfig()) && !user.phone_verified_at;

export async function assertPhone(user, message) {
  if (await phoneMissing(user)) throw Object.assign(fail(message, 428), { appCode: 'phone_required' });
}

// ---------------------------------------------------------------- Kullanıcının kendi ajansı
/** "Ajans Kur" sayfasının durumu: açık mı, telefon gerekiyor mu, bekleyen başvuru var mı, kaç hoş geldin paketi verilecek. */
export async function createInfo(user) {
  const { settings } = await loadPayConfig();
  const owned = (await query(`SELECT id, name, status FROM agencies WHERE owner_id = $1 AND status <> 'rejected'`, [user.id])).rows[0] ?? null;
  const app = (await query(
    `SELECT id, name, status, created_at FROM agency_applications WHERE user_id = $1 AND status = 'pending' ORDER BY created_at DESC LIMIT 1`, [user.id],
  )).rows[0] ?? null;
  return {
    mode: settings.selfCreateMode,
    canCreate: settings.selfCreateMode !== 'off' && !owned && !app,
    phoneRequired: await phoneMissing(user),
    owned: owned ? { id: owned.id, name: owned.name, status: owned.status } : null,
    application: app ? { id: app.id, name: app.name, status: app.status, createdAt: app.created_at } : null,
    welcomePacks: settings.welcomePackCount,
    nameMin: AGENCY_NAME_MIN, nameMax: AGENCY_NAME_MAX,
    countryCode: user.country_code ?? null, email: user.email ?? null,
  };
}

function readForm(body) {
  const name = cleanPublic(text(body?.name, 'Ajans adı', { min: AGENCY_NAME_MIN, max: AGENCY_NAME_MAX, required: true }), 'Ajans adı');
  if (RESERVED_NAME.test(name)) throw fail('Bu ajans adı kullanılamaz. Başka bir ad seçin.');
  const email = normalizeEmail(body?.email);
  if (!email || email.length > 120) throw fail('Geçerli bir e-posta adresi girin.');
  const countryCode = String(body?.countryCode ?? '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(countryCode)) throw fail('Ülke/bölge seçin.');
  if (!/^[0-9a-f]{64}$/.test(String(body?.contractSha ?? ''))) throw fail('Önce ajans sözleşmesini okuyup kabul edin.');
  return { name, email, countryCode, contractSha: body.contractSha, inviteCode: String(body?.inviteCode ?? '').trim() };
}

/**
 * Kullanıcının kendi ajansı. Dönüş: { agency } (açıldı) ya da { application } (yönetici onayı bekliyor).
 * lang / ip / device sözleşme kaydına yazılır.
 */
export async function createOwnAgency(user, body, { lang = 'tr', ip = null, device = {} } = {}) {
  const { settings } = await loadPayConfig();
  if (settings.selfCreateMode === 'off') throw fail('Ajans kurma şu an kapalı.', 403);
  const form = readForm(body);
  await assertPhone(user, 'Ajans kurmak için önce telefon numaranı doğrulamalısın.');
  const referrerAgencyId = form.inviteCode ? await agencyIdByCode(form.inviteCode) : null;
  const review = settings.selfCreateMode === 'review';
  let out;
  try {
    out = await tx(async (c) => {
      const run = (t, p) => c.query(t, p);
      // Kabul edilen metin, ajans açılmadan ÖNCE denetlenir; kayıt, ajans açıldıktan sonra (taraf bilgisiyle) aynı işlemde yazılır.
      const view = await shownView(user, 'agency', form.contractSha, { lang, run });
      const accept = (extra) => recordAcceptance(user, 'agency', { view, extra, via: 'agency_create', ip, device }, c);
      if (!review) {
        const agency = await createAgency(c, { userId: user.id, name: form.name, referrerAgencyId, email: form.email, countryCode: form.countryCode, via: 'self' });
        agency.agency_code = await ensureAgencyCode(agency.id, run);
        agency.invite_code = await ensureInviteCode(agency.id, run);
        await accept();
        return { agency };
      }
      if ((await run(`SELECT 1 FROM agencies WHERE owner_id = $1 AND status <> 'rejected'`, [user.id])).rowCount) throw fail('Zaten bir ajansınız var.', 409);
      if ((await run(`SELECT 1 FROM agencies WHERE lower(name) = lower($1) AND status <> 'rejected'`, [form.name])).rowCount) throw fail('Bu ajans adı kullanılıyor.', 409);
      const r = await run(
        `INSERT INTO agency_applications(user_id, referrer_agency_id, name, created_by, email, country_code, source) VALUES($1,$2,$3,$1,$4,$5,'self')
         ON CONFLICT DO NOTHING RETURNING id, name, status, created_at`,
        [user.id, referrerAgencyId, form.name, form.email, form.countryCode],
      );
      if (!r.rowCount) throw fail('Zaten bekleyen bir ajans başvurunuz var.', 409);
      await accept([['Agency (application)', form.name]]);
      return { application: r.rows[0] };
    });
  } catch (error) {
    throw error.code === '23505' ? fail(error.constraint === 'idx_agencies_owner' ? 'Zaten bir ajansınız var.' : 'Bu ajans adı kullanılıyor.', 409) : error;
  }
  if (out.agency) await announceAgency(out.agency);
  return out;
}

/** Yeni ajansın duyurusu: sahibine kalıcı bildirim, davet eden ajansın sahibine haber. */
export async function announceAgency(agency) {
  hub.sendToUser(agency.owner_id, { type: 'agency_update' });
  await notifyUser(agency.owner_id, 'agency_notice', 'Ajansın kuruldu',
    `"${agency.name}" ajansı açıldı. Profil → Ajans Merkezi'nden yayıncılarını davet edebilirsin.`, { agencyId: agency.id });
  if (!agency.referrer_agency_id) return;
  const ref = (await query(`SELECT owner_id FROM agencies WHERE id = $1`, [agency.referrer_agency_id])).rows[0];
  if (ref) {
    await notifyUser(ref.owner_id, 'agency_notice', 'Davetinle yeni ajans kuruldu',
      `"${agency.name}" ajansı davet kodunla kuruldu. Davet Merkezi'nden takip edebilirsin.`, {});
  }
}
