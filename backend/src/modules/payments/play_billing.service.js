// Google Play ile uygulama içi Coin satışı: satın alma doğrulama, Coin yükleme, tüketme (consume) ve iade takibi.
//
// Akış: uygulama Google'dan satın alır → jetonu POST /api/billing/play/verify'a gönderir → sunucu jetonu Google'a sorar
// (servis hesabıyla) → satın alma geçerliyse Coin'i BİR KEZ yükler (jeton birincil anahtar) → Google'da "tüketildi" işaretler
// (aynı paket tekrar alınabilsin; 3 gün içinde tüketilmeyen satın almayı Google iade eder).
// İade: Google'ın "iptal edilen satın almalar" listesi saatte bir okunur; iade edilen satın almanın Coin'i bakiyeden geri
// alınır (bakiye yetmezse yetenin kadarı; kalanı kayıtta görünür).
//
// Ayarlar (sunucu paneli): GOOGLE_PLAY_PACKAGE (uygulama kimliği), GOOGLE_PLAY_SERVICE_ACCOUNT (servis hesabı JSON'u ya da
// base64'ü; Play Console → Kullanıcılar ve izinler'de "Finansal veriler / siparişleri yönet" izni verilmiş olmalı).
import { query, tx } from '../../infrastructure/database/database.js';
import { fail } from '../../shared/errors/http.js';
import { log } from '../../infrastructure/observability/log.js';
import { hub } from '../../infrastructure/websocket/realtime.js';
import { notifyUser } from '../notifications/notify.service.js';
import { addFamilyContrib } from '../families/family.service.js';
import { orderSnapshot } from '../finance/snapshot.service.js';
import { offsetCoinDebt, recordPlayRefund } from '../finance/disputes.service.js';
import { judgePurchase, parseServiceAccount, serviceJwt } from './play_billing.rules.js';
import { assertFinanceOpen } from '../finance/finance_lock.service.js';

const API = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';
export const playPackage = () => process.env.GOOGLE_PLAY_PACKAGE || 'com.trlive.tr_live';
const account = () => parseServiceAccount(process.env.GOOGLE_PLAY_SERVICE_ACCOUNT);
export const playConfigured = () => Boolean(account());

let cached = { token: null, until: 0 };
async function accessToken() {
  if (cached.token && Date.now() < cached.until) return cached.token;
  const sa = account();
  if (!sa) throw fail('Google Play ödemesi sunucuda yapılandırılmamış.', 503);
  const r = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: serviceJwt(sa) }),
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) {
    log.error('play_token_failed', { status: r.status, error: j.error ?? null });
    throw fail('Google Play doğrulama hesabına bağlanılamadı.', 502);
  }
  cached = { token: j.access_token, until: Date.now() + (Number(j.expires_in ?? 3600) - 120) * 1000 };
  return cached.token;
}

async function gapi(path, { method = 'GET', body } = {}) {
  const r = await fetch(`${API}/${encodeURIComponent(playPackage())}${path}`, {
    method,
    headers: { Authorization: `Bearer ${await accessToken()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, ok: r.ok, data: j };
}

const tokenPath = (productId, token) => `/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}`;

/** Satın almayı Google'da "tüketildi" işaretler (aynı paket tekrar alınabilsin). Hata olursa saatlik tur yeniden dener. */
async function consume(productId, token) {
  try {
    const r = await gapi(`${tokenPath(productId, token)}:consume`, { method: 'POST' });
    // 400 "already consumed" de başarı sayılır.
    if (r.ok || (r.status === 400 && /consum/i.test(JSON.stringify(r.data)))) {
      await query(`UPDATE play_purchases SET consumed = TRUE WHERE purchase_token = $1`, [token]);
      return true;
    }
    log.warn('play_consume_failed', { status: r.status, productId });
  } catch (e) {
    log.warn('play_consume_failed', { productId, error: e.message });
  }
  return false;
}

/** Uygulamada Google Play ile satılan paketler (Play ürün kimliği girilmiş, aktif). */
export async function playProducts() {
  const r = await query(
    `SELECT play_product_id, coins, bonus_coins FROM coin_packages WHERE is_active = TRUE AND play_product_id IS NOT NULL ORDER BY sort_order, coins`,
  );
  return r.rows.map((x) => ({ productId: x.play_product_id, coins: String(x.coins), bonusCoins: String(x.bonus_coins) }));
}

/**
 * Uygulamadan gelen satın almayı doğrular ve Coin'i yükler. Aynı jeton tekrar gelirse Coin yeniden yüklenmez
 * ({ already: true }); tüketilmemişse tüketme yeniden denenir (uygulama açılışında yarım kalan satın almalar gönderilir).
 */
export async function verifyAndCredit(userId, productId, token) {
  const pkg = (await query(`SELECT coins, bonus_coins, price_cents, currency FROM coin_packages WHERE play_product_id = $1`, [productId])).rows[0];
  if (!pkg) throw fail('Bu ürün satışta değil.', 404);
  const prev = (await query(`SELECT user_id, consumed, status FROM play_purchases WHERE purchase_token = $1`, [token])).rows[0];
  if (prev) {
    if (prev.user_id !== userId) throw fail('Bu satın alma başka bir hesaba ait.', 409);
    if (!prev.consumed && prev.status === 'credited') await consume(productId, token);
    const bal = (await query(`SELECT coins FROM users WHERE id = $1`, [userId])).rows[0];
    return { already: true, coins: '0', balance: String(bal?.coins ?? '0') };
  }
  // Finans kilidi: yeni satın alma onaylanmaz ve Coin yazılmaz. Google, onaylanmayan (acknowledge edilmeyen) satın
  // almayı 3 gün içinde kendiliğinden iade eder; kullanıcıdan para alınmış olarak kalmaz.
  await assertFinanceOpen('purchase');
  const g = await gapi(tokenPath(productId, token));
  if (g.status === 404 || g.status === 400) throw fail('Satın alma Google\'da bulunamadı.', 400);
  if (!g.ok) {
    log.error('play_verify_failed', { status: g.status, productId });
    throw fail('Google Play şu an yanıt vermiyor; birazdan tekrar denenecek.', 502);
  }
  const v = judgePurchase(g.data, userId);
  if (!v.ok && v.code === 'pending') return { pending: true, message: v.message }; // ödeme tamamlanınca uygulama yeniden gönderir
  if (!v.ok) throw fail(v.message, 400);
  const total = (BigInt(pkg.coins) + BigInt(pkg.bonus_coins)) * BigInt(v.quantity);
  // Sipariş anı kaydı (migration 152). Google'ın gerçek tahsilat tutarı sunucuya gelmez: panelde kayıtlı TRY liste fiyatı ×
  // adet "liste fiyatı" olarak yazılır ve USD referansı ondan hesaplanır. Parası ödenmiş satın alma kur yok diye reddedilmez.
  const listMinor = pkg.currency === 'TRY' && pkg.price_cents != null ? BigInt(pkg.price_cents) * BigInt(v.quantity) : null;
  const snap = await orderSnapshot({ userId, priceMinor: listMinor, enforce: false });
  const out = await tx(async (c) => {
    const ins = await c.query(
      `INSERT INTO play_purchases(purchase_token, order_id, user_id, product_id, quantity, coins, consumed,
         market_code, user_declared_country, payment_country, list_price_minor, list_currency, usd_ref_cents, fx_rate_id, fx_rate_micro)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) ON CONFLICT DO NOTHING RETURNING purchase_token`,
      [token, v.orderId, userId, productId, v.quantity, total.toString(), v.alreadyConsumed,
        snap.market_code, snap.user_declared_country, v.regionCode ?? null, listMinor === null ? null : listMinor.toString(),
        listMinor === null ? null : 'TRY', snap.usd_ref_cents, snap.fx_rate_id, snap.fx_rate_micro],
    );
    if (!ins.rowCount) return { already: true };
    const u = (await c.query(`SELECT coins FROM users WHERE id = $1 FOR UPDATE`, [userId])).rows[0];
    if (!u) throw fail('Kullanıcı bulunamadı.', 404);
    const before = BigInt(u.coins); const after = before + total;
    await c.query(`UPDATE users SET coins = $2, updated_at = NOW() WHERE id = $1`, [userId, after.toString()]);
    await c.query(
      `INSERT INTO wallet_transactions(user_id, transaction_type, coin_amount, reference_id, description) VALUES($1,'play_topup',$2,$3,$4)`,
      [userId, total.toString(), v.orderId ?? token.slice(0, 40), `Google Play yükleme ${total} Coin`],
    );
    await c.query(
      `INSERT INTO financial_audit_logs(admin_id, user_id, action, reference_type, reference_id, amount_coins, balance_before, balance_after, metadata)
       VALUES(NULL,$1,'play_topup','play_purchase',$6,$2,$3,$4,$5)`,
      [userId, total.toString(), before.toString(), after.toString(), JSON.stringify({ orderId: v.orderId, productId, quantity: v.quantity }), v.orderId],
    );
    await addFamilyContrib((t, p) => c.query(t, p), userId, BigInt(pkg.coins) * BigInt(v.quantity));
    const off = await offsetCoinDebt(c, userId, { refType: 'play_purchase', refId: v.orderId ?? token.slice(0, 40) });
    return { already: false, balance: off.balance.toString() };
  });
  if (out.already) return verifyAndCredit(userId, productId, token); // aynı anda iki istek: ikincisi ilkinin sonucunu döndürür
  if (!v.alreadyConsumed) await consume(productId, token);
  hub.sendToUser(userId, { type: 'wallet', coins: out.balance });
  notifyUser(userId, 'dealer_credit', '💰 Coin yüklendi', `Google Play: ${Number(total).toLocaleString('tr-TR')} Coin hesabına eklendi.`, { coins: total.toString() });
  log.info('play_topup', { productId, quantity: v.quantity });
  return { already: false, coins: total.toString(), balance: out.balance };
}

/** İade edilen / iptal edilen satın almalar: Coin bakiyeden geri alınır (yetmezse yetenin kadarı). */
async function clawback(token, voidedAtMs) {
  return tx(async (c) => {
    const p = (await c.query(`SELECT * FROM play_purchases WHERE purchase_token = $1 FOR UPDATE`, [token])).rows[0];
    if (!p || p.status === 'voided') return false;
    const u = (await c.query(`SELECT coins FROM users WHERE id = $1 FOR UPDATE`, [p.user_id])).rows[0];
    const before = BigInt(u?.coins ?? 0);
    const take = before < BigInt(p.coins) ? before : BigInt(p.coins);
    const after = before - take;
    await c.query(`UPDATE users SET coins = $2, updated_at = NOW() WHERE id = $1`, [p.user_id, after.toString()]);
    await c.query(`UPDATE play_purchases SET status = 'voided', voided_at = to_timestamp($2 / 1000.0), clawback_coins = $3 WHERE purchase_token = $1`,
      [token, voidedAtMs || Date.now(), take.toString()]);
    await c.query(
      `INSERT INTO wallet_transactions(user_id, transaction_type, coin_amount, reference_id, description) VALUES($1,'play_refund',$2,$3,$4)`,
      [p.user_id, (-take).toString(), p.order_id ?? token.slice(0, 40),
        `Google Play iadesi: ${p.coins} Coin geri alındı${take < BigInt(p.coins) ? ` (bakiye yetmedi: ${take} alınabildi)` : ''}`],
    );
    await c.query(
      `INSERT INTO financial_audit_logs(admin_id, user_id, action, reference_type, reference_id, amount_coins, balance_before, balance_after, metadata)
       VALUES(NULL,$1,'play_refund','play_purchase',NULL,$2,$3,$4,$5)`,
      [p.user_id, (-take).toString(), before.toString(), after.toString(), JSON.stringify({ orderId: p.order_id, owed: (BigInt(p.coins) - take).toString() })],
    );
    // G4: bakiye yetmeyen kısım artık kaybolmaz → iade kaydı + Coin borcu (sonraki yüklemelerden mahsup edilir).
    await recordPlayRefund(c, p, take);
    log.warn('play_refund_clawback', { orderId: p.order_id, coins: String(p.coins), taken: take.toString() });
    return true;
  });
}

// Google iade listesini en çok 30 gün geriye verir. Sunucu ya da Google bağlantısı 2 günden uzun kesik kalırsa aradaki iadeler
// saatlik turda hiç görülmezdi: açılıştan sonraki ilk ve bir hatadan sonraki ilk başarılı tur 29 günü tarar (geri alma bir kez işler).
let voidedCatchUp = true;

/** Saatlik tur: tüketilememiş satın almaları yeniden tüket, son 2 günün iadelerini işle. */
export async function playMaintenance() {
  if (!playConfigured()) return;
  const stuck = await query(`SELECT purchase_token, product_id FROM play_purchases WHERE consumed = FALSE AND status = 'credited' ORDER BY created_at LIMIT 50`);
  for (const s of stuck.rows) await consume(s.product_id, s.purchase_token);
  let pageToken = null;
  const start = Date.now() - (voidedCatchUp ? 29 : 2) * 24 * 3600e3;
  voidedCatchUp = true; // tur tamamlanınca aşağıda kapanır
  for (let page = 0; page < 20; page++) {
    const q = new URLSearchParams({ startTime: String(start), type: '0', maxResults: '1000', ...(pageToken ? { token: pageToken } : {}) });
    const r = await gapi(`/purchases/voidedpurchases?${q}`);
    if (!r.ok) { log.warn('play_voided_failed', { status: r.status }); return; }
    for (const v of r.data.voidedPurchases ?? []) {
      if (v.purchaseToken) await clawback(v.purchaseToken, Number(v.voidedTimeMillis));
    }
    pageToken = r.data.tokenPagination?.nextPageToken ?? null;
    if (!pageToken) break;
  }
  voidedCatchUp = false;
}
