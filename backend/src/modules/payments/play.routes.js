// Uygulama içi Coin satışı (Google Play): ürün listesi ve satın alma doğrulama. Bkz. play_billing.service.js.
import { Router } from 'express';
import { requireAuth } from '../../middleware/authentication/auth.js';
import { userLimit } from '../../middleware/security/firewall.js';
import { fail } from '../../shared/errors/http.js';
import { accountTag, PRODUCT_RE, TOKEN_RE } from './play_billing.rules.js';
import { playConfigured, playProducts, verifyAndCredit } from './play_billing.service.js';
import { financeOpen } from '../finance/finance_lock.service.js';

export const router = Router();
router.use(requireAuth);

/**
 * Satıştaki paketler + satın almaya eklenecek hesap etiketi. Fiyatı uygulama Google'dan alır (yerel para birimiyle).
 * Finans kilidi açıkken satış da kapalıdır: /verify Coin yazmayacağı bir ödemeyi kullanıcıya hiç yaptırmamalı.
 */
router.get('/products', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const enabled = playConfigured() && await financeOpen('purchase');
  res.json({ enabled, accountTag: accountTag(req.user.id), products: enabled ? await playProducts() : [] });
});

router.post('/verify', userLimit('play_verify', 60, 10 * 60e3), async (req, res) => {
  const productId = String(req.body?.productId ?? '');
  const token = String(req.body?.purchaseToken ?? '');
  if (!PRODUCT_RE.test(productId)) throw fail('Geçersiz ürün.');
  if (!TOKEN_RE.test(token)) throw fail('Geçersiz satın alma jetonu.');
  res.json(await verifyAndCredit(req.user.id, productId, token));
});
