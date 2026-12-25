import { Router } from 'express';
import { requireAuth, requireSuperAdmin } from '../../middleware/authentication/auth.js';
import { requireOwner } from '../../middleware/authentication/privilege.js';
import { fail, uuid, text } from '../../shared/errors/http.js';
import { userLimit } from '../../middleware/security/firewall.js';
import { log } from '../../infrastructure/observability/log.js';
import { idempotent } from '../../middleware/validation/idempotency.js';
import { notifyUser } from '../notifications/notify.service.js';
import {
  walletOf, requestWithdrawal, cancelWithdrawal, transferDealers, transferToDealer, centsOf, exchangeToCoins, beansText,
  payWithdrawal, rejectWithdrawal, adminAdjust, adminOverview, withdrawalAccount,
} from './usd_wallet.service.js';

// Dolar cüzdanı (yayıncı / ajans sahibi): bakiye, admin'e gönderim (çekim talebi) ve Coin bayisine gönderim.
export const router = Router();
router.use(requireAuth);

// Para hareketi KAYDEDİLDİKTEN sonra okunan güncel cüzdan. Okunamazsa işlem yine başarılıdır: yanıt cüzdansız döner,
// ekran bakiyeyi kendisi yeniler. (Burada hata vermek kullanıcıya "olmadı" dedirtip aynı işlemi tekrarlatırdı.)
const walletAfter = (userId) => walletOf(userId).catch((error) => {
  log.warn('wallet_after_failed', { userId, error });
  return null;
});

router.get('/me', async (req, res) => { res.json(await walletOf(req.user.id)); });
router.get('/dealers', async (req, res) => { res.json({ dealers: await transferDealers(req.user.id) }); });

// Admin'e gönderim: { amountCents, method, account }. Ödeme bilgisi (IBAN / cüzdan adresi vb.) yanıtlarda maskelidir;
// tam hali yalnız tam yetkili admin'e, kayıt altına alınan ayrı uçtan (/api/admin/usd/withdrawals/:id/account) verilir.
router.post('/withdrawals', userLimit('usd_withdraw', 20, 3600e3), idempotent('usd_withdraw'), async (req, res) => {
  const cents = centsOf(req.body?.amountCents);
  const method = text(req.body?.method, 'Ödeme yöntemi', { min: 2, max: 60, required: true });
  const account = text(req.body?.account, 'Ödeme bilgisi', { min: 4, max: 300, required: true });
  // İsteğe bağlı ayrı alıcı adı (verilmezse account metnindeki IBAN dışı kısım alıcı adı sayılır).
  // text() 'min > 0' iken boş değeri "gerekli" sayar; alan isteğe bağlı olduğu için alt sınır ayrıca denetlenir.
  const holderName = text(req.body?.holderName, 'Alıcı adı', { max: 120 });
  if (holderName && holderName.length < 3) throw fail('Alıcı adı en az 3 karakter olmalı.');
  res.status(201).json({ withdrawal: await requestWithdrawal(req.user.id, { cents, method, account, holderName }), wallet: await walletAfter(req.user.id) });
});
router.post('/withdrawals/:id/cancel', userLimit('usd_cancel', 20, 3600e3), async (req, res) => {
  res.json({ withdrawal: await cancelWithdrawal(req.user.id, uuid(req.params.id, 'Talep')), wallet: await walletAfter(req.user.id) });
});

// Bayiye gönderim: { dealerId, amountCents }. Anında işlenir ve geri alınamaz.
router.post('/dealer-transfers', userLimit('usd_dealer', 20, 3600e3), idempotent('usd_dealer'), async (req, res) => {
  const out = await transferToDealer(req.user.id, { dealerId: uuid(req.body?.dealerId, 'Bayi'), cents: centsOf(req.body?.amountCents) });
  res.status(201).json({ transfer: out, wallet: await walletAfter(req.user.id) });
});

// Fasulyeyi Coin'e çevirme: { amountCents, targetUserId? }. targetUserId yoksa Coin kendine, varsa o kullanıcıya yüklenir.
// Anında işlenir ve geri alınamaz.
router.post('/coin-exchanges', userLimit('usd_exchange', 30, 3600e3), idempotent('usd_exchange'), async (req, res) => {
  const target = req.body?.targetUserId;
  const targetUserId = target === undefined || target === null || target === '' ? null : uuid(target, 'Kullanıcı');
  const out = await exchangeToCoins(req.user.id, { cents: centsOf(req.body?.amountCents), targetUserId });
  if (!out.self) {
    notifyUser(out.target.id, 'coin_received', 'Coin geldi', `${out.sender.displayName || `@${out.sender.username}`} sana ${out.coins} Coin gönderdi.`, { coins: out.coins });
  }
  const { sender: _s, ...exchange } = out;
  res.status(201).json({ exchange, beans: beansText(out.amountCents), wallet: await walletAfter(req.user.id) });
});

// ---------------- Yönetim (yalnızca tam yetkili admin) ----------------
export const adminRouter = Router();
adminRouter.use(requireAuth, requireSuperAdmin);

adminRouter.get('/', async (req, res) => { res.json(await adminOverview(String(req.query.status ?? 'pending'))); });
// Gerçek para çıkışı: yalnız işletme sahibi (karar 11.4). Ret, parayı kullanıcıya geri verir; her yöneticiye açıktır.
adminRouter.post('/withdrawals/:id/pay', requireOwner, idempotent('usd_admin_pay'), async (req, res) => {
  res.json({ withdrawal: await payWithdrawal(req.user.id, uuid(req.params.id, 'Talep'), text(req.body?.note, 'Not', { max: 300 }) || null) });
});
adminRouter.post('/withdrawals/:id/reject', idempotent('usd_admin_reject'), async (req, res) => {
  const note = text(req.body?.note, 'Ret nedeni', { min: 2, max: 300, required: true });
  res.json({ withdrawal: await rejectWithdrawal(req.user.id, uuid(req.params.id, 'Talep'), note) });
});
// Tam ödeme bilgisi (IBAN / adres): listelerde maskelidir; ödeme anında ayrı istenir ve her görüntüleme denetim kaydına yazılır.
adminRouter.get('/withdrawals/:id/account', userLimit('usd_account_view', 200, 3600e3), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(await withdrawalAccount(req.user.id, uuid(req.params.id, 'Talep')));
});
adminRouter.get('/users/:userId', async (req, res) => { res.json(await walletOf(uuid(req.params.userId, 'Kullanıcı'))); });
// Elle düzeltme: amountCents işaretli tam sayı (ör. -500 = 5 dolar düş). Not zorunludur.
// Fasulye (dolar yükümlülüğü) elle düzeltme yalnızca işletme sahibine aittir (Paket 1).
adminRouter.post('/adjust', requireOwner, idempotent('usd_admin_adjust'), async (req, res) => {
  const raw = String(req.body?.amountCents ?? '').trim();
  if (!/^-?\d{1,12}$/.test(raw) || BigInt(raw) === 0n) throw fail('Tutar geçersiz.');
  const note = text(req.body?.note, 'Not', { min: 2, max: 300, required: true });
  res.json(await adminAdjust(req.user.id, { userId: uuid(req.body?.userId, 'Kullanıcı'), cents: BigInt(raw), note }));
});
