// Yayıncı Güvenliği — panel uçları (/api/admin/publisher). Yönetici görür, başvuru/itiraz karara bağlar, geçici kısıtlar;
// sahiplik değiştiren her şey yalnız işletme sahibi + 2FA. Olay günlüğünü silen ya da değiştiren uç yoktur.
import { Router } from 'express';
import { requireAuth, requireSuperAdmin } from '../../middleware/authentication/auth.js';
import { requireOwner } from '../../middleware/authentication/privilege.js';
import { fail, text, uuid } from '../../shared/errors/http.js';
import { stopBroadcasting } from '../moderation/live_moderation.service.js';
import {
  accountDetail, decideRequest, guardOverview, liftRestriction, listAccounts, listEvents, listRequests, previewExisting,
  recordIdentity, registerExisting, releaseDevice, restrictPublisher, revokeIdentity, saveSettings,
} from '../publisher/publisher_review.service.js';

export const router = Router();
router.use(requireAuth, requireSuperAdmin);
const note = (req) => text(req.body?.note, 'Gerekçe', { min: 5, max: 500, required: true });
const user = (req) => uuid(req.params.userId, 'Kullanıcı');

router.get('/', async (_req, res) => { res.json(await guardOverview()); });
router.get('/requests', async (req, res) => { res.json({ requests: await listRequests(req.query.status === 'decided' ? 'decided' : 'pending') }); });
router.get('/accounts', async (req, res) => { res.json({ accounts: await listAccounts(req.query.q) }); });
router.get('/accounts/:userId', async (req, res) => { res.json(await accountDetail(user(req))); });
router.get('/events', async (_req, res) => { res.json({ events: await listEvents() }); });
router.get('/existing', async (_req, res) => { res.json(await previewExisting()); });

router.post('/requests/:id/decide', async (req, res) => {
  if (typeof req.body?.approve !== 'boolean') throw fail('Karar gerekli.');
  res.json(await decideRequest(req.user, uuid(req.params.id, 'İstek'), { approve: req.body.approve, note: note(req), releaseDevices: req.body.releaseDevices === true }));
});
router.post('/accounts/:userId/restrict', async (req, res) => {
  const r = await restrictPublisher(req.user, user(req), { days: req.body?.days ?? null, note: note(req) });
  await stopBroadcasting(user(req)); // açık yayını da kesilir
  res.json(r);
});

router.post('/accounts/:userId/unrestrict', requireOwner, async (req, res) => { await liftRestriction(req.user, user(req), note(req)); res.json({ ok: true }); });
router.post('/devices/:id/release', requireOwner, async (req, res) => { await releaseDevice(req.user, uuid(req.params.id, 'Cihaz'), note(req)); res.json({ ok: true }); });
router.post('/accounts/:userId/identity', requireOwner, async (req, res) => {
  res.json(await recordIdentity(req.user, user(req), {
    provider: text(req.body?.provider, 'Doğrulama yöntemi', { min: 2, max: 40, required: true }), subject: text(req.body?.subject, 'Kişi referansı', { min: 5, max: 120, required: true }),
    country: String(req.body?.country ?? '').toUpperCase(), reference: text(req.body?.reference, 'Dosya no', { max: 120 }),
  }));
});
router.post('/accounts/:userId/identity/revoke', requireOwner, async (req, res) => { await revokeIdentity(req.user, user(req), note(req)); res.json({ ok: true }); });
router.post('/existing', requireOwner, async (req, res) => { res.json(await registerExisting(req.user)); });
router.put('/settings', requireOwner, async (req, res) => { res.json({ settings: await saveSettings(req.user, req.body ?? {}) }); });
