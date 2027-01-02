// Express uygulaması: ara katmanlar, modül rotaları ve hata yakalayıcı.
//
// HTTP sunucusunu AÇMAZ ve zamanlayıcı BAŞLATMAZ — onlar server.js'in işi. Bu ayrım sayesinde
// testler uygulamayı dinlemeye başlamadan kurabilir ve modül standardındaki (docs/MODULE_STANDARD.md)
// "app.js / server.js" ayrımı gerçek olur.
import { translateErrors } from './shared/i18n/translate.js';
import { isWebPanelRequest, isNonAppPath } from './middleware/security/update_gate.js';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { config, validateConfig } from './config.js';
import { query, closeDb } from './infrastructure/database/database.js';
import { cachedMedia, rememberMedia } from './modules/media/images.service.js';
import { router as authRouter } from './modules/auth/auth.routes.js';
import { router as authSocialRouter } from './modules/auth/auth_social.routes.js';
import { router as eventsRouter } from './modules/events/events.routes.js';
import { router as meRouter } from './modules/users/me.routes.js';
import { router as usersRouter } from './modules/users/users.routes.js';
import { router as inventoryRouter } from './modules/users/inventory.routes.js';
import { router as roomsRouter } from './modules/rooms/rooms.routes.js';
import { router as roomEntryRouter } from './modules/room_entry/room_entry.routes.js';
import { router as familiesRouter } from './modules/families/families.routes.js';
import { router as wipRouter } from './modules/users/wip.routes.js';
import { GATED_MODULES, moduleGate } from './middleware/hybrid/module_gate.js';
import { router as dealersRouter, startDealerDeliveryTicker, shopAdminRouter as dealerShopAdminRouter } from './modules/dealers/dealers.routes.js';
import { hostedGamesRouter, playRouter as activityPlayRouter, router as activitiesRouter, providerRouter as activityProviderRouter, adminRouter as activitiesAdminRouter } from './modules/games/activities.routes.js';
import { router as adminRouter } from './modules/admin/admin.routes.js';
import { router as giftsRouter } from './modules/gifts/gifts.routes.js';
import { router as agenciesRouter } from './modules/agencies/agencies.routes.js';
import { router as publisherRouter } from './modules/users/publisher.routes.js';
import { router as publisherAdminRouter } from './modules/admin/admin_publisher.routes.js';
import { router as agencyCenterRouter } from './modules/agencies/agency_center.routes.js';
import { router as musicRouter } from './modules/music/music.routes.js';
import { router as chatRouter } from './modules/messaging/chat.routes.js';
import { router as messagesRouter } from './modules/messaging/messages.routes.js';
import { router as friendsRouter } from './modules/messaging/friends.routes.js';
import { router as cpRouter, startRelationRefundTicker } from './modules/relations/cp.routes.js';
import { router as guardianRouter } from './modules/users/guardian.routes.js';
import { router as storeRouter } from './modules/store/store.routes.js';
import { router as micSkinsRouter, adminRouter as micSkinsAdminRouter } from './modules/rooms/mic_skins.routes.js';
import { router as roomThemesRouter, adminRouter as roomThemesAdminRouter } from './modules/rooms/room_themes.routes.js';
import { router as checkinRouter } from './modules/users/checkin.routes.js';
import { router as verifyRouter } from './modules/users/verify.routes.js';
import { router as screenshotsRouter, adminRouter as screenshotsAdminRouter, pruneScreenshots } from './modules/moderation/screenshots.routes.js';
import { router as imageReviewRouter } from './modules/moderation/image_review.routes.js';
import { router as liveModerationRouter, adminRouter as liveViolationsAdminRouter } from './modules/moderation/live_moderation.routes.js';
import { router as supportRouter } from './modules/moderation/support.routes.js';
import { router as safetyRouter } from './modules/moderation/safety.routes.js';
import { router as leaderboardsRouter } from './modules/analytics/leaderboards.routes.js';
import { router as pkRouter } from './modules/rooms/pk.routes.js';
import { router as gamesRouter } from './modules/games/games.routes.js';
import { router as gameCenterRouter, playRouter as gameCenterPlayRouter, providerRouter as gameCenterProviderRouter, adminRouter as gameCenterAdminRouter } from './modules/game_center/game_center.routes.js';
import { walletRouter as gameCenterWalletRouter } from './modules/game_center/wallet_gateway/routes.js';
import { installEngineHooks as installGameCenterHooks } from './modules/game_center/sessions.service.js';
import { startPlugins, pluginClientRouter, pluginApiRouter, pluginAdminRouter } from './modules/games/plugins.service.js';
import { gameHostGuard } from './shared/game_origin.js';
import { router as feedRouter } from './modules/moments/feed.routes.js';
import { router as systemRouter } from './modules/system/system.routes.js';
import { router as emojiRouter } from './modules/emoji/emoji.routes.js';
import { router as roomActivitiesRouter } from './modules/rooms/room_activities.routes.js';
import { router as usdRouter, adminRouter as usdAdminRouter } from './modules/wallet/usd.routes.js';
import { router as roomGamePageRouter } from './modules/rooms/room_game_page.routes.js';
import { router as dealerTopupPageRouter } from './modules/dealers/dealer_topup_page.routes.js';
import { getConfig, compareVersions } from './modules/system/app_config.service.js';
import { router as rocketRouter } from './modules/rooms/rocket.routes.js';
import { router as luckyRouter, startBagTicker } from './modules/gifts/luckybag.routes.js';
import { firewall, bodyGuard, ipLimit, loadBans, startFirewallJanitor, wsClientIp, isBanned, noteViolation } from './middleware/security/firewall.js';
import { timing } from './middleware/observability/timing.js';
import { log } from './infrastructure/observability/log.js';
import { router as assetsRouter } from './modules/assets/assets.routes.js';
import { router as sduiRouter } from './modules/sdui/sdui.routes.js';
import { router as sduiV2Router } from './modules/sdui/v2/sdui_v2.routes.js';
import { router as livekitWebhookRouter } from './modules/rooms/livekit_webhook.routes.js';
import { router as payRouter } from './modules/payments/pay.routes.js';
import { router as playBillingRouter } from './modules/payments/play.routes.js';
import { router as dealerApiRouter } from './modules/dealers/dealer_api.routes.js';
import { router as paymentsAdminRouter } from './modules/payments/payments_admin.routes.js';
import { router as contractsRouter, adminRouter as contractsAdminRouter } from './modules/contracts/contracts.routes.js';
import { redactSecrets } from './middleware/security/redact.js';
import { getObject, r2Config, presignedUrl } from './infrastructure/storage/storage.js';
import { enforced as mediaAuthEnforced, requesterId, isProtectedRow as isProtectedMedia, countHit as countMediaHit, countAnon, rememberProtected, knownProtected, canSeePending, PRESIGN_TTL_S as MEDIA_PRESIGN_TTL_S } from './modules/media/media_access.service.js';
import { sealId, sendSealed, wantsSeal } from './modules/media/media_seal.service.js';
import { cdnUrlFor } from './modules/media/offload.service.js';

validateConfig();

export const app = express();
app.disable('x-powered-by');
if (config.trustProxy) app.set('trust proxy', config.trustProxy);
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  hsts: { maxAge: 31536000, includeSubDomains: true },
}));
app.use(translateErrors); // hata mesajları uygulamanın diline (X-App-Lang; yoksa Türkçe)
app.use(firewall()); // IP yasağı, WAF kuralları, IP başına hız sınırı (CORS ve gövde okumadan önce)
// Süre ölçümü güvenlik duvarından SONRA: yasaklı IP'lerin anlık istek seli gerçek
// gecikme sayılarını bozmasın. Yönlendirmeden önce olmak zorunda, çünkü süreyi
// isteğin en başından saymalı.
app.use(timing);
// Oyun dosyaları ayrı kökenden (GAME_BASE_URL): oyun adresinde yalnız oyun yolları açık, ana adresteki oyun dosyası
// istekleri oyun adresine yönlendirilir. GAME_BASE_URL yoksa hiçbir şey değişmez (bkz. game_origin.js).
app.use(gameHostGuard());
// Etkinlik oyun sayfaları başka adreste barınır: yalnızca bu uç, kimlik bilgisi taşımadan her adresten çağrılabilir (yetki = oyun bileti).
app.use('/api/activity-play', cors({ origin: true, allowedHeaders: ['Content-Type'], maxAge: 600 }));
// Game Center oyun sayfası da ayrı kökende: çerez/kimlik bilgisi taşınmaz (credentials yok); yetki = kısa ömürlü oyun bileti.
app.use('/api/game-center/play', cors({ origin: true, allowedHeaders: ['Content-Type', 'Authorization'], maxAge: 600 }));
app.use(cors({
  origin: config.corsOrigin.includes('*') ? true : config.corsOrigin,
  allowedHeaders: ['Content-Type', 'Authorization', 'X-App-Version', 'X-App-Lang', 'X-App-Channel', 'X-Play-Country', 'Idempotency-Key', 'X-Client', 'X-Totp-Code'],
}));
// LiveKit webhook'u gövdeyi HAM okur (imza baytlar üzerinden doğrulanır): JSON ayrıştırıcıdan ÖNCE ve /api dışında
// (zorunlu güncelleme kapısı sürüm başlığı bekler; ses sunucusu göndermez).
app.use('/livekit/webhook', livekitWebhookRouter);
// Ortak oyun Coin geçidi imzayı HAM gövde baytları üzerinden doğrular: ayrıştırıcı bu yol için ham gövdeyi de saklar.
app.use(express.json({
  limit: '100kb',
  verify: (req, res, buf) => { if (req.url.startsWith('/api/game-center/wallet/')) req.rawBody = Buffer.from(buf); }, // uygulama düzeyi: req.url tam yoldur
}));
app.use(bodyGuard()); // derin/dev JSON ve prototype pollution anahtarlarını reddeder
app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

app.get(['/health', '/api/health'], async (req, res) => {
  try {
    await query('SELECT 1');
    res.json({ ok: true, service: 'tr-live-backend', time: new Date().toISOString() });
  } catch (e) {
    // Sebep yalnızca günlüğe yazılır (adres/şifre ayrıntısı dışarı verilmez).
    console.error('[sağlık] veritabanı yanıt vermiyor:', dbDownReason(e) ?? e.message);
    res.status(503).json({ ok: false, db: false });
  }
});

app.get('/media/:file', async (req, res) => {
  // ".s200" eki: çerçevenin gösterim oranı (uygulama okur); dosya aynı.
  const m = /^([0-9a-f-]{36})(?:\.s\d{3})?\.[a-z0-9]{2,5}$/.exec(req.params.file);
  if (!m) return res.status(404).end();
  const id = m[1];
  const base = { 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'cross-origin' };
  // Yönetici varlıkları (hediye, çerçeve, efekt) yalnız oturumu olan isteğe; kullanıcı içeriği herkese (media_access.service.js).
  // Korumalı dosya ortak önbelleklerde (CDN/vekil) saklanmaz: "private". Uygulamaya şifreli gider (media_seal.service.js).
  const tagOf = (seal) => (seal ? `"${id}.${sealId()}"` : `"${id}"`);
  const headersFor = (prot, seal = false) => ({
    ...base, ETag: tagOf(seal), 'Cache-Control': prot ? 'private, max-age=31536000, immutable' : 'public, max-age=31536000, immutable',
    ...(prot ? { Vary: 'Authorization, Cookie, X-Media-Seal' } : {}),
  });
  const cfg = await getConfig();
  const mustAuth = mediaAuthEnforced(cfg);
  const uid = requesterId(req);
  // İzin kararı: korumalıysa ve zorunluluk açıksa oturum şart; oturum varsa saatlik sınır (istek bir kez sayılır).
  let counted = false;
  const gate = (prot) => {
    if (!prot || counted) return null;
    if (!uid) {
      countAnon(mustAuth);
      return mustAuth ? 401 : null;
    }
    counted = countMediaHit(uid, id);
    return counted ? null : 429;
  };
  let sealed = null;
  const sealFor = async (prot) => prot && (sealed ??= await wantsSeal(req, cfg, uid));
  const deny = (code) => res.status(code).set({ 'Cache-Control': 'no-store', ...(code === 429 ? { 'Retry-After': '600' } : {}) }).end();
  // Dosyalar değişmez (yeni yükleme = yeni kimlik): istemcide varsa gövde gönderilmez. Korumalı olduğu bilinen dosyada
  // önce izin denetlenir (kimliksiz 304 de yok).
  const inm = req.headers['if-none-match'];
  const hasCopy = inm === tagOf(false) || inm === tagOf(true);
  if (hasCopy) {
    const known = cachedMedia(id)?.prot ?? knownProtected(id);
    if (known !== null) {
      const code = gate(known);
      if (code) return deny(code);
      const seal = await sealFor(known);
      if (inm === tagOf(seal)) return res.status(304).set(headersFor(known, seal)).end();
    }
  }
  let hit = cachedMedia(id);
  if (!hit) {
    // Depo (R2) yapılandırılmışsa taşınmış dosyanın baytları OKUNMAZ: CASE, `data` sütununu yalnızca gerekirse değerlendirir
    // (büyük bytea'nın TOAST'tan okunması yalnızca değer kullanılınca olur). Depo kapalıysa veritabanı kopyası sunulur.
    const r2 = r2Config(cfg);
    const read = async (bytes) => (await query(
      `SELECT mime, storage_key, kind, meta->>'purpose' AS purpose, meta->>'mod' AS mod, created_by,
              CASE WHEN $3::boolean AND (storage_key IS NULL OR NOT $2::boolean) THEN data END AS data
         FROM media_files WHERE id = $1`,
      [id, r2 !== null, bytes],
    )).rows[0];
    const dbCopy = async () => (await query(`SELECT data FROM media_files WHERE id = $1`, [id])).rows[0]?.data ?? null;
    // İstemcideki kopya doğrulanıyorsa (If-None-Match) baytlar önce okunmaz: çoğunlukla yalnız izin ve 304.
    const row = await read(!hasCopy);
    if (!row) return res.status(404).end();
    // İncelemedeki görsel (müstehcenlik denetimi, image_moderation.service.js): yalnız yükleyen kişi ve yetkililer görür;
    // önbelleğe alınmaz ki onay/kaldırma kararı hemen geçerli olsun.
    if (row.mod === 'pending') {
      if (!(await canSeePending(uid, row.created_by))) return deny(404);
      const own = { ...base, ETag: tagOf(false), 'Cache-Control': 'private, no-store' };
      if (row.storage_key && r2) return res.status(302).set({ ...own, Location: presignedUrl(r2, row.storage_key, MEDIA_PRESIGN_TTL_S) }).end();
      const data = row.data ?? await dbCopy();
      if (!data?.length) return res.status(404).end();
      return res.set({ ...own, 'Content-Type': row.mime }).send(data);
    }
    hit = { mime: row.mime, data: row.data, storage_key: row.storage_key, prot: isProtectedMedia(row) };
    rememberProtected(id, hit.prot);
    const code = gate(hit.prot);
    if (code) return deny(code);
    const seal = await sealFor(hit.prot);
    if (hasCopy) {
      if (inm === tagOf(seal)) return res.status(304).set(headersFor(hit.prot, seal)).end();
      hit.data = (await read(true))?.data ?? null; // istemcideki kopya öbür türden (düz/şifreli): dosya yeniden gönderilir
    }
    // Dosya R2'ye taşındıysa depoya yönlendirilir: gövde sunucudan geçmez. Açık dosya kalıcı CDN adresine (308, önbelleklenir);
    // korumalı dosya 10 dakikalık imzalı adrese (302, önbelleklenmez) — adres paylaşılsa bile kısa sürede geçersiz olur.
    // Şifreli gidecek dosyayı sunucu depodan okur (depodaki kopya düzdür); depo cevap vermezse veritabanı kopyası denenir.
    if (hit.storage_key && r2) {
      if (seal) {
        hit.data = await getObject(r2, hit.storage_key).catch(() => null) ?? await dbCopy();
      } else if (hit.prot) {
        return res.status(302).set({ ...base, 'Cache-Control': 'private, no-store', Location: presignedUrl(r2, hit.storage_key, MEDIA_PRESIGN_TTL_S) }).end();
      } else {
        const url = cdnUrlFor(r2, hit.storage_key);
        if (url) return res.set(headersFor(false)).redirect(308, url);
      }
    }
    if (!hit.data || !hit.data.length) return res.status(404).end();
    rememberMedia(id, hit.mime, hit.data, hit.prot);
  } else {
    const code = gate(hit.prot);
    if (code) return deny(code);
  }
  if (await sealFor(hit.prot)) return sendSealed(req, res, id, hit, headersFor(true, true));
  res.set({ ...headersFor(hit.prot), 'Content-Type': hit.mime });
  res.send(hit.data);
});

app.use('/g', pluginClientRouter); // oyun paketlerinin istemci dosyaları (kod depoda değil, panelden yüklenir)
app.use('/games', hostedGamesRouter); // zip ile yüklenen HTML oyunlar + TRGame SDK
app.use('/uploads', express.static(config.uploadDir, {
  maxAge: '7d', index: false, dotfiles: 'deny',
  setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff'),
}));

// Giriş/kayıt IP başına sınırlı. Token yenileme ve çıkış bu ortak sınıra sayılmaz: operatörler (CGNAT) binlerce
// kullanıcıyı aynı IP'den çıkarır, saatlik yenilemeler sınırı doldurup herkesi oturumdan atardı.
// Zorunlu güncelleme: yönetim panelindeki "en düşük sürüm"ün altındaki uygulamalar (X-App-Version başlığı
// göndermeyen eski sürümler dahil) 426 alır ve uygulama "Güncelleme gerekli" ekranını gösterir.
const UPDATE_EXEMPT = new Set(['/health', '/app/config', '/client-errors', '/auth/logout', '/push/latest',
  // Google/Facebook dönüşü tarayıcıdan gelir (uygulama sürümü başlığı yok).
  '/auth/oauth/google/callback', '/auth/oauth/facebook/callback']);
app.use('/api', async (req, res, next) => {
  if (UPDATE_EXEMPT.has(req.path) || req.path.startsWith('/emoji/') || req.path.startsWith('/legal/')) return next(); // emoji görselleri ve yasal metinler sürüm başlığı göndermez
  // Web yönetim/ajans paneli bir uygulama sürümü değildir: zorunlu güncelleme yalnızca KENDİ yollarında ona uygulanmaz (bkz. update_gate.js).
  if (isWebPanelRequest(req.get('X-Client'), req.path)) return next();
  // Sağlayıcı sunucuları ve ayrı kökendeki oyun sayfaları uygulama değildir; sürüm başlığı göndermezler (bkz. update_gate.js).
  if (isNonAppPath(req.path)) return next();
  const c = await getConfig();
  if (compareVersions(c.minAppVersion, '0.0.0') === 0) return next();
  if (compareVersions(req.get('X-App-Version'), c.minAppVersion) >= 0) return next();
  res.status(426).json({ code: 'update_required', message: c.updateMessage, minVersion: c.minAppVersion, updateUrl: c.updateUrl || null });
});
app.use('/api', systemRouter);
app.use('/api/emoji', emojiRouter); // mikrofon emojileri: uygulamayla gelenlerin dosyaları ve panelden eklenenler
// Hibrit: isteğe bağlı modüller panelden kapatılabilir (bayrak yoksa açık). Bkz. middleware/hybrid/module_gate.js.
for (const [name, path] of Object.entries(GATED_MODULES)) app.use(path, moduleGate(name));
// Oda içi etkinlikler H5 sayfası (WebView). /api dışındadır; kendi CSP'sini ve token denetimini uygular.
app.use('/room-activities', roomActivitiesRouter);
app.use('/room-game', roomGamePageRouter); // oda içi oyun sayfası (WebView): TEK kart oyunu
app.use('/dealer-topup', dealerTopupPageRouter); // bayi bakiye talebi H5 sayfası (WebView)
app.use('/dealer-api', dealerApiRouter); // bayi API'si (anahtarla, uygulama sürümü kapısının dışında)
app.use('/pay', payRouter); // web yükleme sayfası + ödeme sağlayıcı geri çağrıları (uygulama sürümü kapısının dışında)

const authIpLimit = ipLimit('auth', 60, 15 * 60e3);
// /oauth/poll: uygulama giriş sonucunu birkaç saniyede bir sorar; kendi sınırı vardır (ortak sınırı doldurmasın).
app.use('/api/auth', (req, res, next) => (['/refresh', '/logout', '/oauth/poll'].includes(req.path) ? next() : authIpLimit(req, res, next)), authRouter, authSocialRouter);
app.use('/api/verify', verifyRouter);
app.use('/api/me', meRouter);
app.use('/api/users', usersRouter);
app.use('/api/inventory', inventoryRouter);
app.use('/api/rooms', roomsRouter);
app.use('/api/rooms', chatRouter);
app.use('/api/rooms', roomEntryRouter); // odaya giriş bilgileri tek istekte
app.use('/api/messages', messagesRouter);
app.use('/api/friends', friendsRouter);
app.use('/api/cp', cpRouter);
app.use('/api/guardians', guardianRouter);
app.use('/api/store', storeRouter);
app.use('/api/billing/play', playBillingRouter); // uygulama içi Coin satışı (Google Play)
app.use('/api/mic-skins', micSkinsRouter);
app.use('/api/admin/mic-skins', micSkinsAdminRouter);
app.use('/api/room-themes', roomThemesRouter);
app.use('/api/admin/room-themes', roomThemesAdminRouter);
app.use('/api/screenshots', screenshotsRouter);
app.use('/api/checkin', checkinRouter);
app.use('/api/admin/screenshots', screenshotsAdminRouter);
app.use('/api/admin/image-review', imageReviewRouter);
app.use('/api/admin/live-violations', liveViolationsAdminRouter);
app.use('/api/admin/publisher', publisherAdminRouter); // yayıncı güvenliği (yönetici; sahiplik kararları işletme sahibi)
app.use('/api/live-moderation', liveModerationRouter);
app.use('/api/support', supportRouter);
app.use('/api/leaderboards', leaderboardsRouter);
app.use('/api/families', familiesRouter);
app.use('/api/wip', wipRouter);
app.use('/api/dealer', dealersRouter);
app.use('/api/activities', activitiesRouter);
app.use('/api/activity-play', activityPlayRouter); // oyun sayfası → sunucu (oyun bileti ile salt okunur oyuncu bilgisi; Coin hareketi yok)
app.use('/api/activity-provider', activityProviderRouter); // oyun sağlayıcısı (sunucu → sunucu, imzalı)
app.use('/api/game-center/play', gameCenterPlayRouter); // oyun sayfası → sunucu (oyun bileti; Coin hareketi yok)
app.use('/api/game-center/providers', gameCenterProviderRouter); // harici sağlayıcı sonucu (sunucu → sunucu, imzalı)
app.use('/api/game-center/wallet', gameCenterWalletRouter); // ortak oyun Coin geçidi (sağlayıcı sunucusu → sunucu, imzalı)
app.use('/api/game-center', gameCenterRouter);
app.use('/api/admin/game-center', gameCenterAdminRouter);
app.use('/api/admin/plugins', pluginAdminRouter);
app.use('/api/g', pluginApiRouter); // oyun paketlerinin oyuncu API'si
app.use('/api/admin/activities', activitiesAdminRouter);
app.use('/api/admin/dealer-shop', dealerShopAdminRouter);
app.use('/api/admin/payments', paymentsAdminRouter); // ödeme siparişleri, havale teyidi, bayi teşvikleri
app.use('/api/admin/contracts', contractsAdminRouter); // sözleşme şablonları ve onay kayıtları (süper yönetici)
app.use('/api/admin/usd', usdAdminRouter); // dolar cüzdanı yönetimi (çekim talepleri); genel admin yönlendiricisinden önce
app.use('/api/admin', adminRouter);
app.use('/api/usd', usdRouter);
app.use('/api/contracts', contractsRouter); // sözleşme görüntüleme ve onay // dolar cüzdanı: bakiye, admin'e ve bayiye gönderim
app.use('/api/events', eventsRouter);
// Aşağıdakiler '/api' altında birden çok yol tanımladığı için en sona konur.
app.use('/api', feedRouter);
app.use('/api', giftsRouter);
app.use('/api/publisher', publisherRouter);
app.use('/api', agenciesRouter);
app.use('/api', agencyCenterRouter);
app.use('/api', assetsRouter);
app.use('/api', sduiRouter);
app.use('/api', sduiV2Router);
app.use('/api', musicRouter);
app.use('/api', luckyRouter);
app.use('/api', rocketRouter);
app.use('/api', pkRouter);
app.use('/api', gamesRouter);
app.use('/api', safetyRouter);

app.use('/api', (req, res) => res.status(404).json({ message: 'Adres bulunamadı.' }));

// Ludo/TEK motor olayları → Game Center (Coin'li oda masası sonuç/iptal/çıkış). Kayıt yoksa motor davranışı aynıdır.
installGameCenterHooks();

const PG_ERRORS = {
  '22P02': [400, 'Geçersiz değer gönderildi.'],
  '22001': [400, 'Bir alan izin verilen uzunluğu aşıyor.'],
  '22003': [400, 'Sayısal değer izin verilen aralığın dışında.'],
  '22007': [400, 'Geçersiz değer gönderildi.'], // tarih biçimi
  '22008': [400, 'Geçersiz değer gönderildi.'], // olmayan tarih
  '22021': [400, 'Geçersiz değer gönderildi.'], // metinde NUL karakteri
  '23505': [409, 'Bu kayıt zaten mevcut.'],
  '23503': [400, 'İlişkili kayıt bulunamadı.'],
  '23514': [400, 'Değer kurallara uymuyor.'],
  '40P01': [409, 'İşlem çakıştı, lütfen tekrar deneyin.'],
  '40001': [409, 'İşlem çakıştı, lütfen tekrar deneyin.'],
};

// Veritabanına ulaşılamıyor / şifre yanlış / sertifika reddedildi: kullanıcıya "sunucu hatası" yerine ne olduğunu söyle,
// günlüğe de sebebi açıkça yaz (Render Logs'ta görülsün).
const DB_DOWN = {
  '28P01': 'veritabanı şifresi yanlış (DATABASE_URL içindeki şifre güncel mi?)',
  '28000': 'veritabanı kullanıcısına izin verilmedi',
  '3D000': 'veritabanı adı bulunamadı (DATABASE_URL sonundaki ad)',
  '53300': 'veritabanı bağlantı sınırı doldu',
  '57P01': 'veritabanı kapatıldı/yeniden başlatılıyor',
  '57P03': 'veritabanı henüz açılmadı',
  ECONNREFUSED: 'veritabanı bağlantıyı reddetti (servis kapalı olabilir)',
  ENOTFOUND: 'veritabanı adresi bulunamadı (DATABASE_URL)',
  EAI_AGAIN: 'veritabanı adresi çözümlenemedi',
  ETIMEDOUT: 'veritabanına bağlanırken zaman aşımı',
  ECONNRESET: 'veritabanı bağlantısı koptu',
  SELF_SIGNED_CERT_IN_CHAIN: 'veritabanı sertifikası reddedildi (DATABASE_SSL=no-verify yapın)',
  DEPTH_ZERO_SELF_SIGNED_CERT: 'veritabanı sertifikası reddedildi (DATABASE_SSL=no-verify yapın)',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'veritabanı sertifikası doğrulanamadı (DATABASE_SSL=no-verify yapın)',
};
function dbDownReason(error) {
  if (DB_DOWN[error?.code]) return DB_DOWN[error.code];
  if (/Connection terminated|timeout exceeded when trying to connect|connect ETIMEDOUT/i.test(error?.message ?? '')) return 'veritabanına bağlanılamadı';
  return null;
}

// eslint-disable-next-line no-unused-vars
app.use((error, req, res, next) => {
  const down = dbDownReason(error);
  if (down) {
    // Adres maskelenerek yazılır: oyun sayfaları bileti sorgu dizesinde taşır ve maskelenmezse
    // bilet hata kayıtlarında, saklama süresi boyunca düz metin olarak dururdu.
    // Kendi standardımız: "Log: yapılandırılmış, hassas veri içermeyen".
    log.error('db_unavailable', { method: req.method, url: redactSecrets(req.originalUrl), reason: down, code: error.code, message: error.message });
    // Kısa hata kodu mesajda görünür: günlüğe bakılamasa da ekran görüntüsünden sebep anlaşılır (adres/şifre içermez).
    const tag = String(error.code || 'baglanti').slice(0, 32);
    return res.status(503).json({ message: `Sunucu şu an veritabanına bağlanamıyor (kod: ${tag}). Lütfen biraz sonra tekrar deneyin.`, code: 'db_unavailable' });
  }
  if (error.type === 'entity.parse.failed') return res.status(400).json({ message: 'Geçersiz JSON.' });
  if (error.type === 'entity.too.large') return res.status(413).json({ message: 'İstek çok büyük.' });
  // Eski (inert) geri-uyum: güncel akış sözleşmeyi işlemle birlikte OTOMATİK kabul eder (contracts.routes.js requireContract
  // → ensureAutoAccept), 428 contract_required ARTIK fırlatılmaz. Hiçbir güncel uç error.contractKind set etmez; bu dal yalnızca
  // ileride bir yol yeniden 428 isterse biçimi korumak için durur.
  if (error.contractKind) return res.status(error.status).json({ message: error.message, code: 'contract_required', kind: error.contractKind });
  if (error.status && error.status >= 400 && error.status < 500) return res.status(error.status).json({ message: error.message, ...(error.appCode ? { code: error.appCode } : {}) });
  if (error.status === 503) return res.status(503).json({ message: error.message });
  const pg = PG_ERRORS[error.code];
  if (pg) return res.status(pg[0]).json({ message: pg[1] });
  // Yapılandırılmış kayıt: serbest metin yerine tek satır JSON. Böylece "hangi uç kaç kez
  // 500 verdi" sorusu metin aramadan yanıtlanır ve ölçümlerle aynı alan adlarını kullanır.
  log.error('unhandled_error', {
    method: req.method, url: redactSecrets(req.originalUrl), userId: req.user?.id ?? null, error,
  });
  res.status(500).json({ message: 'Sunucu hatası.' });
});

export default app;
