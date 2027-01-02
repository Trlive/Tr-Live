// Yönetici paneli API'si — modül girişi.
//
// Bu dosya 2.391 satırdı; konularına bölündü. Burada yalnızca ortak ara katmanlar (kimlik, personel
// yetkisi, denetim kaydı) ve alt router'ların bağlanması var. Her alt router aynı '/api/admin' yoluna
// bağlanır, yani API adresleri bölmeden önceki ile birebir aynıdır.
//
// Alt dosyalar: admin_agencies, admin_catalog, admin_coins, admin_dealers, admin_events, admin_finance, admin_moderation, admin_security, admin_support, admin_users, admin_wip
// Ortak yardımcılar: admin.shared.js
import { Router } from 'express';
import { SUPPORT_LEVEL_LIMIT, fail, mountPanelRoutes, requireAuth, requireStaff, supportMayCall } from './admin.shared.js';
import { auditDenied, isOwnerId } from '../../middleware/authentication/privilege.js';
import { router as agenciesRouter } from './admin_agencies.routes.js';
import { router as catalogRouter } from './admin_catalog.routes.js';
import { router as coinsRouter } from './admin_coins.routes.js';
import { router as dealersRouter } from './admin_dealers.routes.js';
import { router as emojisRouter } from './admin_emojis.routes.js';
import { router as eventsRouter } from './admin_events.routes.js';
import { router as financeRouter } from './admin_finance.routes.js';
import { router as finOpsRouter } from './admin_fin_ops.routes.js';
import { router as activityRouter } from './admin_activity.routes.js';
import { router as flagsRouter } from './admin_flags.routes.js';
import { adminRouter as sduiAdminRouter } from '../sdui/sdui.routes.js';
import { adminRouter as sduiV2AdminRouter } from '../sdui/v2/sdui_v2.routes.js';
import { router as moderationRouter } from './admin_moderation.routes.js';
import { router as observabilityRouter } from './admin_observability.routes.js';
import { router as securityRouter } from './admin_security.routes.js';
import { adminRouter as rocketAdminRouter } from '../rooms/rocket.routes.js';
import { router as supportRouter } from './admin_support.routes.js';
import { router as usersRouter } from './admin_users.routes.js';
import { router as wipRouter } from './admin_wip.routes.js';

export const router = Router();

router.use(requireAuth, requireStaff);

// Paket 1: işletme sahibinin hesabına (ban, ad, fotoğraf, rol, oturum, silme…) işletme sahibinden başkası dokunamaz.
router.use(async (req, res, next) => {
  try {
    const m = /^\/users\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(\/|$)/i.exec(req.path);
    if (m && req.method !== 'GET' && !req.user.is_owner && (await isOwnerId(m[1]))) {
      await auditDenied(req, 'owner_account_protected');
      return next(fail('İşletme sahibinin hesabında yalnızca işletme sahibi işlem yapabilir.', 403));
    }
    next();
  } catch (e) { next(e); }
});

// Yardımcı admin ('support') yalnızca dar yetkilere sahiptir (nick, profil fotoğrafı, ban). Diğer her şey yöneticiye aittir.
router.use((req, res, next) => {
  if (req.user.system_role === 'admin') return next();
  if (supportMayCall(req.method, req.path)) return next();
  // Yardımcı adminin para / Coin yollarına denemesi denetim kaydına yazılır (Paket 1).
  if (/^\/(users\/[^/]+\/coins|dealers\/[^/]+\/coins|topup-requests\/[^/]+\/review|app-config)\/?$/.test(req.path)) {
    return auditDenied(req, 'support_finance_denied').finally(() => next(fail('Bu işlem yalnızca yöneticiye aittir.', 403)));
  }
  next(fail('Bu işlem yalnızca yöneticiye aittir.', 403));
});

router.get('/me/permissions', (req, res) => {
  const admin = req.user.system_role === 'admin';
  // owner: Coin üretme / düşme, Fasulye düzeltme, bayi stoğu yükleme ve onayı, havale onayı ve ekonomi ayarları yalnızca
  // işletme sahibine aittir (Paket 1). Arayüz bu düğmeleri buna göre gösterir; sunucu her uçta ayrıca denetler.
  res.json({
    role: req.user.system_role, full: admin, owner: req.user.is_owner === true,
    can: admin ? ['all'] : ['search_users', 'ban', 'unban', 'change_display_name', 'change_avatar', 'chat_restriction',
      'grant_level', 'grant_wip', 'grant_items'],
    limits: admin ? null : { maxLevel: SUPPORT_LEVEL_LIMIT },
  });
});

// Web paneli: kullanıcı listesi / ayrıntısı, odalar, hareketler, istatistik (admin_panel.js).
mountPanelRoutes(router);

// Alt router'lar: hepsi aynı kök yola bağlı — yol ön eki EKLENMEZ, adresler değişmez.
router.use(agenciesRouter);
router.use(catalogRouter);
router.use(coinsRouter);
router.use(dealersRouter);
router.use(emojisRouter);
router.use(eventsRouter);
router.use(financeRouter);
router.use(finOpsRouter);
router.use(activityRouter);
router.use(flagsRouter);
router.use(rocketAdminRouter);
router.use(sduiAdminRouter);
router.use(sduiV2AdminRouter);
router.use(moderationRouter);
router.use(observabilityRouter);
router.use(securityRouter);
router.use(supportRouter);
router.use(usersRouter);
router.use(wipRouter);
