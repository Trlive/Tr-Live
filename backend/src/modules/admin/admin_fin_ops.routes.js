// Finans altyapısı yönetimi (F1–F5): kur geçmişi ve onayı, finans anahtarları, kimlik doğrulama (KYC), ödeme alıcısı
// hesapları, iade / ters ibraz, Coin borcu, geçici kısıtlama, cihaz inceleme listesi, ek mutabakat, muhasebe görünümü ve
// USD referanslı / TRY tahsilatlı rapor.
//
// Yetki: okuma tam yetkili admin (requireSuperAdmin); para / yaptırım / kur / anahtar DEĞİŞTİREN her işlem yalnız owner'ın
// 2FA'lı oturumu (requireOwner) ve financial_audit_logs'a yazılır. Yardımcı admin bu yollara hiç giremez (admin.routes.js).
import { Router } from 'express';
import { fail, positiveInt, requireSuperAdmin, text, uuid } from './admin.shared.js';
import { requireOwner } from '../../middleware/authentication/privilege.js';
import { rateHistory, manualRate, decideRate, currentRate, rateJson } from '../finance/fx.service.js';
import { getSwitches, setSwitch, SWITCH_DEFAULTS } from '../finance/finance_switches.service.js';
import { finCryptoStatus } from '../finance/fin_crypto.js';
import { lockPreview, engageLock, openLock } from './finance_lock_admin.service.js';
import { approveKyc, revokeKyc, kycProfileOf, decidePayoutAccount, revokePayoutAccount, listPayoutAccounts } from '../finance/kyc.service.js';
import {
  openDispute, decideDispute, listDisputes, listDebts, waiveDebt, addRestriction, liftRestriction, listRestrictions,
  listDeviceReview, decideDeviceReview,
} from '../finance/disputes.service.js';
import { suspendUser } from '../users/ban.service.js';
import { runFinanceChecks, journalSummary, financeReport } from '../finance/finance_checks.service.js';

export const router = Router();

const range = (req) => {
  const to = req.query.to ? new Date(String(req.query.to)) : new Date();
  const from = req.query.from ? new Date(String(req.query.from)) : new Date(to.getTime() - 30 * 86400e3);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) throw fail('Tarih aralığı geçersiz.');
  if (to.getTime() - from.getTime() > 400 * 86400e3) throw fail('Tarih aralığı en fazla 400 gün olabilir.');
  return { from: from.toISOString(), to: to.toISOString() };
};
const QUOTES = new Set(['TRY', 'AZN', 'EUR']);
const quoteOf = (v) => { const q = String(v ?? '').toUpperCase(); if (!QUOTES.has(q)) throw fail('Para birimi geçersiz.'); return q; };
const bigOrNull = (v, field) => {
  if (v === undefined || v === null || v === '') return null;
  if (!/^\d{1,15}$/.test(String(v))) throw fail(`${field} geçersiz.`);
  return String(v);
};

// ---------------- Durum özeti ----------------
router.get('/fin/status', requireSuperAdmin, async (req, res) => {
  const [sw, tr, az] = await Promise.all([getSwitches(), currentRate('TRY'), currentRate('AZN')]);
  // Şifreleme durumu: anahtarın kendisi ASLA dönmez; yalnız hazır mı / hangi kimlik.
  res.json({ switches: sw, defaults: SWITCH_DEFAULTS, crypto: finCryptoStatus(), fx: { TRY: rateJson(tr), AZN: rateJson(az) } });
});

// ---------------- Kur (F1) ----------------
router.get('/fin/fx', requireSuperAdmin, async (req, res) => {
  const quote = req.query.quote ? quoteOf(req.query.quote) : null;
  res.json({ rates: await rateHistory({ quote, limit: Math.min(500, Number(req.query.limit) || 100) }) });
});
router.post('/fin/fx/manual', requireOwner, async (req, res) => {
  const quote = quoteOf(req.body?.quote);
  const rate = text(req.body?.rate, 'Kur', { min: 1, max: 20, required: true });
  const note = text(req.body?.note, 'Gerekçe', { min: 3, max: 300, required: true });
  res.status(201).json({ rate: await manualRate(req.user.id, { quote, rate, note }) });
});
router.post('/fin/fx/:id/approve', requireOwner, async (req, res) => {
  res.json({ rate: await decideRate(req.user.id, positiveInt(req.params.id, 'Kur kaydı'), true, text(req.body?.note, 'Not', { max: 300 })) });
});
router.post('/fin/fx/:id/reject', requireOwner, async (req, res) => {
  res.json({ rate: await decideRate(req.user.id, positiveInt(req.params.id, 'Kur kaydı'), false, text(req.body?.note, 'Not', { min: 3, max: 300, required: true })) });
});

// ---------------- Finans anahtarları ----------------
router.put('/fin/switches/:key', requireOwner, async (req, res) => {
  const key = text(req.params.key, 'Anahtar', { max: 40, required: true });
  if (!Object.hasOwn(SWITCH_DEFAULTS, key)) throw fail('Bilinmeyen anahtar.', 404);
  // İşlem anahtarlarında (fin_*) gerekçe zorunlu: denetim kaydında kim, ne zaman, önce/sonra ve neden.
  const reason = text(req.body?.reason, 'Gerekçe', { min: key.startsWith('fin_') ? 3 : 0, max: 300, required: key.startsWith('fin_') });
  res.json({ switches: await setSwitch(req.user.id, key, req.body?.value, { reason: reason || null }) });
});

// ---------------- Beta finansal kilidi (v2.189.0) ----------------
// Tamamı owner + 2FA'lı oturum. Kilitleme anında; açılış önizleme kodu + engelleyici kontrol yoksa.
router.get('/fin/lock', requireOwner, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(await lockPreview());
});
router.post('/fin/lock/engage', requireOwner, async (req, res) => {
  const reason = text(req.body?.reason, 'Gerekçe', { min: 3, max: 300, required: true });
  res.json({ state: await engageLock(req.user.id, { reason, beta: req.body?.beta === true }) });
});
router.post('/fin/lock/open', requireOwner, async (req, res) => {
  const reason = text(req.body?.reason, 'Gerekçe', { min: 3, max: 300, required: true });
  const confirmToken = text(req.body?.confirmToken, 'Onay kodu', { max: 64, required: true });
  res.json({ state: await openLock(req.user.id, { reason, confirmToken, endBeta: req.body?.endBeta === true }) });
});

// ---------------- Kimlik doğrulama (G7) ----------------
router.get('/fin/kyc/:userId', requireSuperAdmin, async (req, res) => {
  res.json({ profile: await kycProfileOf(uuid(req.params.userId, 'Kullanıcı')) });
});
// Tam yasal ad yalnız owner'a, ayrı ve kayıt altına alınan bir istekle.
router.get('/fin/kyc/:userId/reveal', requireOwner, async (req, res) => {
  res.json({ profile: await kycProfileOf(uuid(req.params.userId, 'Kullanıcı'), { reveal: true, actorId: req.user.id }) });
});
router.post('/fin/kyc/:userId/approve', requireOwner, async (req, res) => {
  const userId = uuid(req.params.userId, 'Kullanıcı');
  res.json(await approveKyc(req.user.id, userId, {
    legalName: text(req.body?.legalName, 'Yasal ad', { min: 3, max: 120, required: true }),
    idCountry: text(req.body?.idCountry, 'Ülke', { max: 2 }),
    documentType: text(req.body?.documentType, 'Belge türü', { max: 20 }),
    documentRef: text(req.body?.documentRef, 'Doğrulama referansı', { max: 80 }),
    note: text(req.body?.note, 'Not', { max: 300 }),
  }));
});
router.post('/fin/kyc/:userId/revoke', requireOwner, async (req, res) => {
  res.json(await revokeKyc(req.user.id, uuid(req.params.userId, 'Kullanıcı'), text(req.body?.note, 'Gerekçe', { min: 3, max: 300, required: true })));
});

// ---------------- Ödeme alıcısı hesapları ----------------
router.get('/fin/payout-accounts', requireSuperAdmin, async (req, res) => {
  const status = req.query.status === 'all' ? null : (['review', 'verified', 'rejected', 'revoked'].includes(String(req.query.status)) ? String(req.query.status) : 'review');
  res.json({ accounts: await listPayoutAccounts({ status, userId: req.query.userId ? uuid(req.query.userId, 'Kullanıcı') : null }) });
});
router.post('/fin/payout-accounts/:id/approve', requireOwner, async (req, res) => {
  res.json(await decidePayoutAccount(req.user.id, uuid(req.params.id, 'Hesap'), {
    approve: true, evidenceRef: text(req.body?.evidenceRef, 'Belge referansı', { min: 3, max: 200, required: true }), note: text(req.body?.note, 'Not', { max: 300 }),
  }));
});
router.post('/fin/payout-accounts/:id/reject', requireOwner, async (req, res) => {
  res.json(await decidePayoutAccount(req.user.id, uuid(req.params.id, 'Hesap'), { approve: false, note: text(req.body?.note, 'Gerekçe', { min: 3, max: 300, required: true }) }));
});
router.post('/fin/payout-accounts/:id/revoke', requireOwner, async (req, res) => {
  res.json(await revokePayoutAccount(req.user.id, uuid(req.params.id, 'Hesap'), text(req.body?.note, 'Gerekçe', { min: 3, max: 300, required: true })));
});

// ---------------- İade / ters ibraz (G4) ----------------
router.get('/fin/disputes', requireSuperAdmin, async (req, res) => {
  const status = ['open', 'won', 'lost', 'completed', 'cancelled'].includes(String(req.query.status)) ? String(req.query.status) : null;
  res.json({ disputes: await listDisputes({ status }) });
});
router.post('/fin/disputes', requireOwner, async (req, res) => {
  const kind = text(req.body?.kind, 'Tür', { required: true, max: 20 });
  const out = await openDispute(req.user.id, {
    orderNo: text(req.body?.orderNo, 'Sipariş no', { max: 40 }),
    playToken: text(req.body?.playToken, 'Play satın alma', { max: 400 }),
    kind,
    amountMinor: bigOrNull(req.body?.amountMinor, 'Tutar'),
    providerRef: text(req.body?.providerRef, 'Sağlayıcı referansı', { max: 120 }),
    note: text(req.body?.note, 'Not', { max: 500 }),
    evidenceRef: text(req.body?.evidenceRef, 'Belge', { max: 200 }),
    restrict: req.body?.restrict === true,
  });
  res.status(out.already ? 200 : 201).json(out);
});
router.post('/fin/disputes/:id/decide', requireOwner, async (req, res) => {
  const outcome = text(req.body?.outcome, 'Sonuç', { required: true, max: 12 });
  res.json({ dispute: await decideDispute(req.user.id, uuid(req.params.id, 'Kayıt'), {
    outcome, note: text(req.body?.note, 'Not', { max: 500 }), evidenceRef: text(req.body?.evidenceRef, 'Belge', { max: 200 }),
  }, { suspend: suspendUser }) });
});

router.get('/fin/debts', requireSuperAdmin, async (req, res) => {
  const status = req.query.status === 'all' ? null : (['open', 'settled', 'waived'].includes(String(req.query.status)) ? String(req.query.status) : 'open');
  res.json({ debts: await listDebts({ status }) });
});
router.post('/fin/debts/:id/waive', requireOwner, async (req, res) => {
  res.json(await waiveDebt(req.user.id, uuid(req.params.id, 'Borç'), text(req.body?.note, 'Gerekçe', { min: 3, max: 300, required: true })));
});

router.get('/fin/restrictions', requireSuperAdmin, async (req, res) => {
  res.json({ restrictions: await listRestrictions({ active: req.query.all !== '1' }) });
});
router.post('/fin/restrictions', requireOwner, async (req, res) => {
  res.status(201).json(await addRestriction(req.user.id, {
    userId: uuid(req.body?.userId, 'Kullanıcı'), kind: text(req.body?.kind, 'Tür', { required: true, max: 12 }),
    reason: text(req.body?.reason, 'Gerekçe', { min: 3, max: 300, required: true }),
  }));
});
router.post('/fin/restrictions/:id/lift', requireOwner, async (req, res) => {
  res.json(await liftRestriction(req.user.id, uuid(req.params.id, 'Kısıtlama'), text(req.body?.note, 'Not', { max: 300 })));
});

router.get('/fin/device-review', requireSuperAdmin, async (req, res) => {
  const status = req.query.status === 'all' ? null : (['open', 'dismissed', 'actioned'].includes(String(req.query.status)) ? String(req.query.status) : 'open');
  res.json({ items: await listDeviceReview({ status }) });
});
router.post('/fin/device-review/:id', requireOwner, async (req, res) => {
  res.json(await decideDeviceReview(req.user.id, positiveInt(req.params.id, 'Kayıt'), {
    status: text(req.body?.status, 'Durum', { required: true, max: 12 }), note: text(req.body?.note, 'Gerekçe', { min: 3, max: 300, required: true }),
  }));
});

// ---------------- Mutabakat, muhasebe görünümü, rapor (F5) ----------------
router.get('/fin/checks', requireSuperAdmin, async (req, res) => { res.json(await runFinanceChecks()); });
router.get('/fin/journal', requireSuperAdmin, async (req, res) => { res.json(await journalSummary(range(req))); });
router.get('/fin/report', requireSuperAdmin, async (req, res) => { res.json(await financeReport(range(req))); });
