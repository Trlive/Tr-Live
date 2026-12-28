// Yayıncı Güvenliği — uygulama uçları (/api/publisher). Kurallar ve servis: modules/publisher. Panel uçları: admin/admin_publisher.routes.js.
import { Router } from 'express';
import { query } from '../../infrastructure/database/database.js';
import { requireAuth } from '../../middleware/authentication/auth.js';
import { userLimit } from '../../middleware/security/firewall.js';
import { fail, text } from '../../shared/errors/http.js';
import { checkEmailCode, issueEmailCode, useEmailCode } from '../notifications/email_codes.service.js';
import { verifyPhoneToken } from '../notifications/firebase_verify.service.js';
import { getConfig } from '../system/app_config.service.js';
import { verifyLogin } from './two_factor.service.js';
import { trustedSince } from '../publisher/publisher_guard.rules.js';
import { newChallenge, readProof } from '../publisher/publisher_guard.service.js';
import { appeal, myStatus, transferDevice } from '../publisher/publisher_review.service.js';

export const router = Router();
router.use(requireAuth);

// Durum: POST, çünkü telefonun kimliği gövdede gelir (adres satırında ve kayıtlarda görünmesin).
router.post('/status', userLimit('publisher_status', 60, 60e3), async (req, res) => { res.json(await myStatus(req.user, req.body?.device)); });
router.post('/challenge', userLimit('publisher_challenge', 20, 3600e3), async (req, res) => { res.json(await newChallenge(req.user.id, req.body?.purpose)); });

const contactOf = async (id) => (await query(`SELECT phone, phone_verified_at, email, email_verified_at, totp_enabled_at, language FROM users WHERE id = $1`, [id])).rows[0];

router.post('/device/email', userLimit('publisher_device_mail', 5, 3600e3), async (req, res) => {
  const u = await contactOf(req.user.id);
  if (!u.email || !u.email_verified_at) throw fail('Hesabında doğrulanmış e-posta yok.', 409);
  res.json({ ok: true, ...(await issueEmailCode(u.email.toLowerCase(), 'device', { userId: req.user.id, lang: String(u.language ?? 'tr').slice(0, 2) })) });
});

// Yeni cihazı bağla. method: totp | email | phone (güçlü doğrulama) ya da review (hiçbiri yok: yönetim inceler).
router.post('/device/verify', userLimit('publisher_device_verify', 10, 3600e3), async (req, res) => {
  const { method, code } = req.body ?? {};
  const u = await contactOf(req.user.id);
  const acc = (await query(`SELECT claimed_at, reverify_reason FROM publisher_accounts WHERE user_id = $1`, [req.user.id])).rows[0];
  const old = (at) => trustedSince(at, acc?.claimed_at ?? 0); // sonradan eklenen yol kanıt sayılmaz: yönetim inceler
  let strong = true;
  if (method === 'totp') {
    if (!u.totp_enabled_at) throw fail('Hesabında iki adımlı doğrulama açık değil.', 409);
    if (!(await verifyLogin(req.user.id, code, { singleUse: true }))) throw fail('Kod hatalı.', 400);
    strong = old(u.totp_enabled_at);
  } else if (method === 'email') {
    if (!u.email || !u.email_verified_at) throw fail('Hesabında doğrulanmış e-posta yok.', 409);
    const c = await checkEmailCode(u.email.toLowerCase(), 'device', code);
    if (c.userId !== req.user.id) throw fail('Kod bu hesap için değil. Yeni kod isteyin.', 403);
    await useEmailCode(c.id);
    strong = old(u.email_verified_at);
  } else if (method === 'phone') {
    const phone = await verifyPhoneToken(req.body?.idToken, (await getConfig()).firebaseProjectId);
    if (!u.phone || !u.phone_verified_at || phone !== u.phone) throw fail('Bu numara hesabındaki numara değil.', 403);
    // Numara yeni değiştiyse o numaranın kendisi kanıt sayılmaz (çalınan hesapta numarayı değiştiren kişi cihazı da bağlardı).
    strong = old(u.phone_verified_at) && acc?.reverify_reason !== 'phone';
  } else if (method === 'review') strong = false;
  else throw fail('Doğrulama yöntemi geçersiz.');
  res.json(await transferDevice(req.user, { device: req.body?.device, proof: await readProof(req.user, req.body, 'device'), strong, method, message: text(req.body?.message, 'Açıklama', { max: 500 }) }));
});

router.post('/appeal', userLimit('publisher_appeal', 5, 86400e3), async (req, res) => {
  await appeal(req.user, text(req.body?.message, 'Açıklama', { min: 10, max: 1000, required: true }), req.body?.device);
  res.status(201).json({ ok: true });
});
