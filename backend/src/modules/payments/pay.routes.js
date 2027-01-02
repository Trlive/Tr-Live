// Web yükleme kanalı (/pay): kullanıcı uygulama ID'si ve uygulamasına gelen 6 haneli kodla girer (web_pay.service.js), kendi
// hesabına Coin yükler; bayi ayrıca kendi stokunu bayi fiyatıyla alır (Bayi Merkezi → "Yükleme" bu sayfayı açar).
// Ödeme sağlayıcıda yapılır; Coin, ödeme doğrulanınca otomatik yazılır. Geri çağrılar da burada (/pay/callback/*).
//
// Bayi, web bayi portalından (/dealer) giriş yapıp /api/dealer/orders ile de sipariş açabilir.
import crypto from 'node:crypto';
import express, { Router } from 'express';
import { query } from '../../infrastructure/database/database.js';
import { ipLimit, clientIp } from '../../middleware/security/firewall.js';
import { fail } from '../../shared/errors/http.js';
import { log } from '../../infrastructure/observability/log.js';
import { getConfig } from '../system/app_config.service.js';
import { availableProviders, paytrKeys } from './providers.js';
import { createOrder, dealerShop, orderView, userPackages, settle, failOrder } from './payments.service.js';
import { closeWebPaySession, loginWithWebCode, requestWebCode, webPaySession } from './web_pay.service.js';
import { ensureAutoAccept } from '../contracts/contracts.service.js';
import { paytrCallbackValid, ORDER_NO_RE } from './payments.rules.js';
import { renderPayPage } from './pay_page.js';

export const router = Router();

const pageHeaders = (res, nonce) => res.set({
  'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; img-src 'self' https: data:; frame-src https://www.paytr.com; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
});

router.get(['/', '/done'], ipLimit('pay_page', 600, 3600e3), (req, res) => {
  const nonce = crypto.randomBytes(16).toString('base64');
  pageHeaders(res, nonce);
  res.type('html').send(renderPayPage({ nonce }));
});

/** Sayfa açılışı: web yüklemesi açık mı, hangi yöntemler ve paketler var (fiyatlar herkese açıktır). */
router.get('/api/config', ipLimit('pay_config', 600, 3600e3), async (req, res) => {
  const cfg = await getConfig();
  const on = cfg.payWebTopupEnabled !== false;
  res.json({
    enabled: on, providers: on ? availableProviders(cfg) : [], packages: on ? await userPackages(query) : [],
    usdtRateKurus: cfg.payUsdtRateKurus, // USDT yönteminde fiyat bu kurla gösterilir; kesin tutar siparişte sabitlenir
  });
});

const webOn = async () => { if ((await getConfig()).payWebTopupEnabled === false) throw fail('Web yüklemesi şu an kapalı.', 409); };
async function sessionUser(req) {
  const u = await webPaySession(req.get('x-pay-session'));
  if (!u) throw Object.assign(fail('Oturumun süresi doldu. Yeniden giriş yapın.', 401), { appCode: 'pay_session' });
  return u;
}
const activeDealer = async (userId) => (await query(
  `SELECT * FROM dealer_accounts WHERE owner_user_id = $1 AND is_active ORDER BY created_at LIMIT 1`, [userId],
)).rows[0] ?? null;

/** 1. adım: ID girilir, kod uygulamanın "Sohbet" bölümüne (TR Live Ekibi) gönderilir. */
router.post('/api/code', ipLimit('pay_code', 20, 3600e3), async (req, res) => {
  await webOn();
  res.json(await requestWebCode(req.body?.publicId, clientIp(req)));
});

/** 2. adım: kod doğruysa 30 dakikalık sayfa oturumu. */
router.post('/api/login', ipLimit('pay_login', 60, 3600e3), async (req, res) => {
  await webOn();
  res.json(await loginWithWebCode(req.body?.publicId, req.body?.code, clientIp(req)));
});

router.post('/api/logout', ipLimit('pay_login', 60, 3600e3), async (req, res) => {
  await closeWebPaySession(req.get('x-pay-session'));
  res.json({ ok: true });
});

/** Oturumdaki hesap ve (bayiyse) stoku ile kendi bayi paketleri. */
router.get('/api/me', ipLimit('pay_me', 600, 3600e3), async (req, res) => {
  const u = await sessionUser(req);
  const d = await activeDealer(u.id);
  res.json({
    user: { publicId: u.public_id, displayName: u.display_name || u.username, avatarUrl: u.avatar_url || null,
      country: u.hide_country ? null : u.country_code ?? null, level: u.coin_level },
    dealer: d ? { name: d.name, coinBalance: String(d.coin_balance), packages: (await dealerShop(query, d)).packages } : null,
  });
});

/** Sipariş her zaman oturumdaki hesap içindir. kind 'dealer': bayinin kendi stoku. */
router.post('/api/orders', ipLimit('pay_order', 30, 3600e3), async (req, res) => {
  const u = await sessionUser(req);
  const b = req.body ?? {};
  const email = b.email ? String(b.email).trim().slice(0, 200) : null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw fail('E-posta adresi geçersiz.');
  const base = { provider: String(b.provider ?? ''), packageCode: String(b.packageId ?? ''), targetUserId: u.id, buyerUserId: u.id, email, ip: clientIp(req) };
  let order;
  if (b.kind === 'dealer') {
    const dealer = await activeDealer(u.id);
    if (!dealer) throw fail('Bayi hesabınız bulunmuyor.', 403);
    // Bayilik sözleşmesi, bayi hesabı kullanıldığında kabul sayılır (Bayi API'siyle aynı kural).
    ensureAutoAccept(u.id, 'dealer', { via: 'auto_dealer', ip: clientIp(req) }).catch(() => {});
    order = await createOrder({ ...base, kind: 'dealer', dealer });
  } else {
    order = await createOrder({ ...base, kind: 'user' });
  }
  res.status(201).json({ order });
});

/** Sipariş durumu (sayfa ödeme sonrası yoklar). Sipariş numarası tahmin edilemez; alıcının adı dönmez. */
router.get('/api/orders/:orderNo', ipLimit('pay_poll', 1200, 3600e3), async (req, res) => {
  const no = String(req.params.orderNo);
  if (!ORDER_NO_RE.test(no)) throw fail('Sipariş bulunamadı.', 404);
  const o = (await query(`SELECT * FROM payment_orders WHERE order_no = $1`, [no])).rows[0];
  if (!o) throw fail('Sipariş bulunamadı.', 404);
  res.json({ order: orderView(o) });
});

// ---------------------------------------------------------------- PayTR bildirim (Callback) URL'si
// PayTR mağaza panelinde "Bildirim URL" olarak: {PUBLIC_BASE_URL}/pay/callback/paytr. Yanıt düz metin "OK" olmalı;
// "OK" dönmezse PayTR tekrar dener. İmza geçersizse Coin yazılmaz.
router.post('/callback/paytr', express.urlencoded({ extended: false, limit: '20kb' }), async (req, res) => {
  const k = paytrKeys();
  const b = req.body ?? {};
  if (!k || !paytrCallbackValid(k, b)) {
    log.warn('paytr_callback_bad_hash', { oid: String(b.merchant_oid ?? '').slice(0, 40), ip: clientIp(req) });
    return res.status(400).type('text').send('PAYTR notification failed: bad hash');
  }
  const oid = String(b.merchant_oid);
  try {
    if (b.status === 'success') {
      // payment_amount: siparişte gönderilen tutar (kuruş). total_amount taksit farkını içerebilir; eşleşmede kullanılmaz.
      // Ancak imza (hash) payment_amount'u KAPSAMAZ, total_amount'u kapsar: imzalı toplam, imzasız tutardan küçük olamaz.
      // Küçükse (ya da sayı değilse) imzalı değer esas alınır ve sipariş tutarıyla tutmadığı için Coin yazılmaz.
      const digits = (v) => (/^\d+$/.test(String(v ?? '')) ? BigInt(v) : null);
      const total = digits(b.total_amount);
      let amount = digits(b.payment_amount);
      if (amount === null || total === null || total < amount) amount = total ?? -1n;
      await settle({ orderNo: oid, provider: 'paytr', providerRef: oid, amountMinor: amount, currency: 'TRY', source: 'paytr_callback' });
    } else {
      await failOrder(oid, 'paytr', { reason: String(b.failed_reason_msg ?? b.failed_reason_code ?? '').slice(0, 200) });
    }
  } catch (e) {
    // Sipariş yok / iptal / tutar uyuşmazlığı: yeniden denemenin faydası yok, kayıt düşülür ve "OK" verilir.
    if (e.status && e.status < 500) {
      log.error('paytr_callback_rejected', { oid, message: e.message });
      return res.type('text').send('OK');
    }
    throw e; // veritabanı hatası: PayTR tekrar denesin
  }
  res.type('text').send('OK');
});
