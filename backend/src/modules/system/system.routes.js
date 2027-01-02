import { Router } from 'express';
import { query } from '../../infrastructure/database/database.js';
import { optionalAuth } from '../../middleware/authentication/auth.js';
import { ipLimit } from '../../middleware/security/firewall.js';
import fs from 'node:fs';
import { getConfig, phoneVerifyOn, mailOn } from './app_config.service.js';
import { flagsFor } from './feature_flags.service.js';
import { allowlistOf } from './webview_policy.service.js';
import { isRoutine } from './client_errors.rules.js';
import { LEGAL_SITE, TERMS_VERSION, legalDoc, legalHtml } from './legal.service.js';
import path from 'node:path';
import { config } from '../../config.js';
import { gameBase } from '../../shared/game_origin.js';
import { pushClientConfig } from '../../shared/utils/firebase_config.js';
import { appCheckConfig } from './app_check.service.js';

// Sunucunun sürümü (yönetim panelinde ve sorun ararken görünür).
let SERVER_VERSION = null;
try { SERVER_VERSION = JSON.parse(fs.readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')).version ?? null; } catch { /* yok */ }
export { SERVER_VERSION };

export const router = Router();

// Uygulama açılışında ve odaya girişte okunur: zorunlu/isteğe bağlı güncelleme bilgisi. Giriş gerektirmez.
export async function appConfigFor(req) {
  const c = await getConfig();
  // Özellik bayrakları kullanıcıya göre değerlendirilir (kademeli açma). optionalAuth: giriş yapmamış
  // kullanıcı da yapılandırmayı okuyabilir, yalnızca kademeli bayraklar onda kapalı görünür.
  const flags = await flagsFor({
    userId: req.user?.id || null,
    appVersion: String(req.get('x-app-version') || req.query.v || ''),
    platform: /ios/i.test(String(req.get('user-agent') || '')) ? 'ios' : 'android',
  });
  return {
    minAppVersion: c.minAppVersion, latestAppVersion: c.latestAppVersion, updateUrl: c.updateUrl || null, updateMessage: c.updateMessage,
    roomNotice: c.roomNotice || '', flyTextCoins: c.flyTextCoins, roomActivitiesEnabled: c.roomActivitiesEnabled !== false, cardGameEnabled: c.cardGameEnabled !== false, serverVersion: SERVER_VERSION,
    termsVersion: TERMS_VERSION, legalSite: LEGAL_SITE,
    // Açılış marka gösterimi. Uygulama son bilinen değeri saklar; ilk açılışta ağı beklemez.
    brandIntro: { mode: c.brandIntroMode, seconds: c.brandIntroSeconds },
    // Telefon doğrulaması (Firebase): uygulama bu değerlerle Firebase'i başlatır. Kapalıysa null.
    phoneVerify: phoneVerifyOn(c) && c.firebaseApiKey && c.firebaseAppId
      ? { projectId: c.firebaseProjectId, apiKey: c.firebaseApiKey, appId: c.firebaseAppId, senderId: c.firebaseSenderId || '' }
      : null,
    // Uygulama kapalıyken telefon bildirimi (FCM). Yapılandırılmamışsa null.
    push: pushClientConfig(),
    // Değiştirilmiş kopya denetimi: Google proje numarası ve bilinen gerçek imzalar (gizli değildir).
    appCheck: await appCheckConfig(),
    emailVerify: mailOn(c),
    // Oda sesinin görüşme yolundan çalınması (kulaklık ve yankı düzeltmesi, v2.132.0).
    voiceAudioPath: c.voiceAudioPath !== false,
    // WebView izin listesi: uygulama da aynı listeyi uygular. Çift taraflı denetim bilinçli —
    // tek taraf, diğerinin atlanabildiği her durumda açık kapı bırakır.
    webviewAllowlist: allowlistOf(c),
    // Oyun dosyalarının ayrı kökeni (v2.174.0). Uygulama bu adresi oyun penceresinde açar ama ona ASLA oturum
    // bileti vermez ve kendi kökeni saymaz. Yapılandırılmamışsa null (oyunlar ana adresten sunulur).
    gameOrigin: gameBase(),
    // Hibrit katmanın geri alma düğmeleri. Uygulama bilmediği bir anahtarı yok sayar, bu yüzden
    // yeni bayrak eklemek eski APK'ları bozmaz.
    flags,
  };
}
router.get('/app/config', optionalAuth, async (req, res) => { res.json(await appConfigFor(req)); });

// Telefon bildirimleri (yönetimden herkese): uygulama açılınca / öne gelince buradan kaçırdıklarını sorar.
// Herkese açık duyuru olduğu için giriş gerektirmez. [after]: telefonda gösterilen son bildirimin numarası.
router.get('/push/latest', ipLimit('push_poll', 2000, 3600e3), async (req, res) => {
  const after = Number.parseInt(String(req.query.after ?? '0'), 10);
  const r = await query(
    `SELECT id, title, body, created_at FROM push_messages
     WHERE id > $1 AND created_at > NOW() - INTERVAL '3 days' ORDER BY id DESC LIMIT 5`,
    [Number.isFinite(after) && after > 0 ? after : 0],
  );
  const last = (await query(`SELECT COALESCE(MAX(id), 0)::bigint AS id FROM push_messages`)).rows[0].id;
  res.json({ lastId: String(last), messages: r.rows.reverse().map((x) => ({ id: String(x.id), title: x.title, body: x.body, createdAt: x.created_at })) });
});

const clip = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, max) : null);
let inserts = 0;

// Telefonda yakalanan hatalar (çökme yerine yakalanan istisnalar) yönetim paneline düşer.
// Giriş ekranındaki hatalar da gönderilebilsin diye oturum zorunlu değildir; IP başına sınırlıdır.
router.post('/client-errors', ipLimit('client_errors', 30, 3600e3), optionalAuth, async (req, res) => {
  const list = Array.isArray(req.body?.errors) ? req.body.errors.slice(0, 20) : [];
  const appVersion = clip(req.body?.appVersion, 20);
  const device = clip(req.body?.device, 80);
  let n = 0;
  for (const e of list) {
    const source = clip(e?.source, 80);
    const message = clip(e?.message, 1000);
    if (!source || !message) continue;
    if (isRoutine(source, message)) continue; // olağan olay (arka planda kapanma, silinmiş fotoğraf): hata sayılmaz
    // Telefon saati bozuk olabilir: makul aralık dışındaki tarih yok sayılır (veritabanı hatası yerine).
    const ms = typeof e?.at === 'string' ? Date.parse(e.at) : NaN;
    const at = Number.isFinite(ms) && ms > Date.UTC(2020, 0, 1) && ms < Date.now() + 86400e3 ? new Date(ms) : null;
    await query(
      `INSERT INTO client_errors(user_id, app_version, device, source, message, stack, occurred_at) VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [req.user?.id ?? null, appVersion, device, source, message, clip(e?.stack, 2000), at],
    );
    n += 1;
  }
  // Tablo sınırsız büyümesin: ara sıra 30 günden eski kayıtlar ve son 5000 dışındakiler silinir.
  inserts += n;
  if (inserts >= 200) {
    inserts = 0;
    query(
      `DELETE FROM client_errors WHERE created_at < NOW() - INTERVAL '30 days'
         OR id < (SELECT COALESCE(MIN(id), 0) FROM (SELECT id FROM client_errors ORDER BY id DESC LIMIT 5000) t)`,
    ).catch(() => {});
  }
  res.json({ ok: true, saved: n });
});

// ---- Hareketli mikrofon emojileri (Google Noto Emoji Animation, CC BY 4.0) ----
// Uygulama emojiyi bu adresten ister; sunucu ilk istekte Google'dan bir kez indirip diskte saklar, sonra kendisi verir.
// Yalnızca aşağıdaki liste (uygulamadaki mikrofon emojileri) istenebilir.
export const NOTO_MIC_EMOJIS = new Set(['1f602', '1f60d', '1f618', '1f970', '1f60e', '1f973', '1f929', '1f923', '1f62d', '1f621',
  '1f631', '1f914', '1f634', '1f61c', '1f44f', '1f525', '2764_fe0f', '1f64f', '1f4af', '1f44b']);
const emojiInflight = new Map();
async function fetchNotoEmoji(code) {
  const dir = path.join(config.uploadDir, 'emoji');
  await fs.promises.mkdir(dir, { recursive: true });
  const variants = [code, code.split('_')[0]].filter((v, i, a) => a.indexOf(v) === i);
  for (const v of variants) {
    for (const ext of ['webp', 'gif']) {
      try {
        const r = await fetch(`https://fonts.gstatic.com/s/e/notoemoji/latest/${v}/512.${ext}`, { signal: AbortSignal.timeout(20000) });
        const type = r.headers.get('content-type') ?? '';
        if (!r.ok || !type.startsWith('image/')) continue;
        const buf = Buffer.from(await r.arrayBuffer());
        if (!buf.length || buf.length > 5 * 1024 * 1024) continue;
        const file = path.join(dir, `${code}.${ext}`);
        await fs.promises.writeFile(`${file}.tmp`, buf);
        await fs.promises.rename(`${file}.tmp`, file);
        return file;
      } catch (_) { /* sıradaki biçim / adres */ }
    }
  }
  return null;
}
router.get('/emoji/noto/:code', ipLimit('emoji', 600, 60e3), async (req, res) => {
  const code = String(req.params.code ?? '').toLowerCase().replace(/\.(webp|gif)$/, '');
  if (!NOTO_MIC_EMOJIS.has(code)) return res.status(404).json({ message: 'Emoji bulunamadı.' });
  const dir = path.join(config.uploadDir, 'emoji');
  let file = null;
  for (const ext of ['webp', 'gif']) {
    const f = path.join(dir, `${code}.${ext}`);
    if (fs.existsSync(f)) { file = f; break; }
  }
  if (!file) {
    if (!emojiInflight.has(code)) emojiInflight.set(code, fetchNotoEmoji(code).finally(() => emojiInflight.delete(code)));
    file = await emojiInflight.get(code);
  }
  if (!file) return res.status(502).json({ message: 'Emoji şu an alınamadı.' });
  res.set('Cache-Control', 'public, max-age=2592000, immutable');
  res.sendFile(path.basename(file), { root: path.resolve(dir) });
});

// Yasal metinler (legal.service.js): uygulama JSON'u okur, mağaza kaydı ve sosyal giriş ayarları HTML sayfayı kullanır.
// ?lang=tr Türkçe, diğerleri İngilizce (dil göndermeyen eski uygulama da İngilizce alır).
const legalJson = (page) => (req, res) => res.json(legalDoc(page, req.query.lang));
const legalPage = (page) => (req, res) => {
  res.set('Cache-Control', 'public, max-age=600');
  res.type('html').send(legalHtml(page, req.query.lang));
};
router.get('/legal/terms.json', legalJson('terms'));
router.get('/legal/privacy.json', legalJson('privacy'));
router.get('/legal/child-safety.json', legalJson('child-safety'));
router.get('/legal/terms', legalPage('terms'));
router.get('/legal/privacy', legalPage('privacy'));
router.get('/legal/child-safety', legalPage('child-safety'));
router.get('/legal/data-deletion', (_req, res) => res.redirect(302, '/api/legal/privacy#account-deletion'));
