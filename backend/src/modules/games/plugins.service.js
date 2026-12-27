// Oyun paketleri (eklenti, eski "Etkinlik" paketleri): oyunların kodu bu depoda DEĞİLDİR. Süper admin panelden paket zip'i
// yükler; dosyalar veritabanında saklanır ve YALNIZ STATİK İÇERİK olarak /g/<id>/ altında sunulur.
// Paket düzeni:  plugin.json · client/** (/g/<id>/ altında sunulur) · [server/**, db.sql: saklanır, ÇALIŞTIRILMAZ]
// plugin.json: { "id": "ornek", "name": "Örnek Oyun", "version": "1.0.0",
//               "activity": { "title", "subtitle", "icon", "openMode", "sortOrder", "query" } }
//
// Güvenlik kuralı (v2.174.0): paketin sunucu kodu (server/**) ana API sürecinde içe aktarılmaz
// ve kurulum SQL'i (db.sql) çalıştırılmaz; "güvenilir" işareti de bunu açmaz. Eskiden güvenilir paketin kodu ana süreçte ham
// veritabanı erişimiyle (Coin, cüzdan dahil) çalışıyor, db.sql ise HER yüklemede uygulamanın veritabanı rolüyle uygulanıyordu.
// Sunucu tarafı gereken oyun ayrı oyun sunucusunda çalışır ve TR Live'a yalnız imzalı sağlayıcı uçlarıyla bağlanır
// (backend/game_host/provider_kit.js, docs/OYUN_EKLEME.md). Manifestteki "csp" yok sayılır: tek politika GAME_CSP.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express, { Router } from 'express';
import { query, tx } from '../../infrastructure/database/database.js';
import { requireAuth, requireSuperAdmin } from '../../middleware/authentication/auth.js';
import { fail } from '../../shared/errors/http.js';
import { hasLegacyTerm } from '../../shared/legacy_terms.js';
import { removeOrArchiveActivities } from './activity_archive.service.js';
import { userLimit } from '../../middleware/security/firewall.js';
import { readZip } from '../assets/asset_packs.service.js';
import { cleanPath, gameMime, GAME_CSP } from './activity_games.service.js';
import { allowGameFile } from './game_files_gate.js';
import { log } from '../../infrastructure/observability/log.js';
import { isEnabled as twoFactorOn, verifyLogin as verifyTotp } from '../users/two_factor.service.js';

const LIMITS = { files: 1500, totalBytes: 80 * 1024 * 1024 };
const ID_RE = /^[a-z][a-z0-9-]{1,30}$/;
const SERVER_EXT = /\.(mjs|cjs|js|json|sql|txt)$/i;
const ROOT = path.join(os.tmpdir(), 'trlive-plugins'); // eski sürümlerin çıkardığı sunucu kodu klasörü (açılışta silinir)
/** Sunucu kodu olan paketin hatası: istemci dosyaları sunulmaz (sunucusuz çalışmayan sayfa "Cannot GET" yerine kapalı görünür). */
export const SERVER_CODE_REASON = 'Bu paketin sunucu kodu var; paket sunucu kodu ana API sürecinde çalıştırılmaz. Oyun, ayrı oyun sunucusuna taşınıp Game Center sağlayıcısı olarak bağlanmalı.';

const live = new Map(); // id → { manifest, client: Map, error, enabled }

// ---------------------------------------------------------------- Zip → paket
export function readPackage(buf) {
  let entries;
  try { entries = readZip(buf, { maxEntries: LIMITS.files * 4, maxEntryBytes: 32 * 1024 * 1024, maxTotalBytes: LIMITS.totalBytes }); } catch (e) { throw fail(`Zip okunamadı: ${e.message}`); }
  const cleaned = [];
  for (const [name, get] of entries) { const p = cleanPath(name); if (p) cleaned.push([p, get]); }
  if (!cleaned.length) throw fail('Zip içinde dosya yok.');
  if (cleaned.length > LIMITS.files) throw fail(`Paket en fazla ${LIMITS.files} dosya içerebilir.`);
  const first = cleaned[0][0].split('/')[0];
  const strip = !cleaned.some(([p]) => p === 'plugin.json') && cleaned.every(([p]) => p.includes('/') && p.split('/')[0] === first);
  const files = [];
  let total = 0;
  for (const [p0, get] of cleaned) {
    const p = strip ? p0.slice(first.length + 1) : p0;
    const ok = p === 'plugin.json' || p === 'db.sql' || (p.startsWith('server/') && SERVER_EXT.test(p)) || (p.startsWith('client/') && gameMime(p));
    if (!ok) continue;
    let data;
    try { data = get(); } catch (e) { throw fail(`${p} açılamadı: ${e.message}`); }
    total += data.length;
    if (total > LIMITS.totalBytes) throw fail('Paket en fazla 80 MB olabilir.');
    files.push({ path: p, data });
  }
  const mf = files.find((f) => f.path === 'plugin.json');
  if (!mf) throw fail('Paket geçersiz: plugin.json yok.');
  let manifest;
  try { manifest = JSON.parse(mf.data.toString('utf8')); } catch { throw fail('plugin.json okunamadı.'); }
  if (!ID_RE.test(String(manifest.id ?? ''))) throw fail('plugin.json: id küçük harf/rakam/tire olmalı (2-31 karakter).');
  if (!manifest.name) throw fail('plugin.json: name gerekli.');
  if (manifest.server && !files.some((f) => f.path === manifest.server)) throw fail(`Sunucu girişi bulunamadı: ${manifest.server}`);
  return { manifest, files, total };
}

// ---------------------------------------------------------------- Çalışma zamanı (yalnız statik içerik)
const playerLink = (id) => `%/g/${id}/%`;

/**
 * Etkinliğin bağlantısı bir oyun paketine (/g/<id>/) çıkıyorsa, paket sunucuda GERÇEKTEN oynanabilir mi?
 * Paket yoksa, kapalıysa, hata verdiyse ya da istemci sayfası yoksa false (kullanıcı "Cannot GET" görmesin diye).
 * Paket bağlantısı olmayan etkinlik (harici/zip oyun) için true döner: onu bu kontrol yönetmez.
 */
export function isPluginLinkPlayable(linkUrl) {
  const m = /\/g\/([a-z][a-z0-9-]{1,30})\//.exec(String(linkUrl ?? ''));
  if (!m) return true;
  const p = live.get(m[1]);
  return !!p && p.enabled !== false && !p.error && p.client.has('index.html');
}

function stopLive(id) {
  live.delete(id);
}

/** Paketin kimliği, adı ya da etkinlik başlığı eski bir terim içeriyor mu? (Ürün kararı: eski terimli paket kurulmaz ve çalışmaz.) */
const isLegacyPlugin = (row, manifest) => [row?.id, row?.name, manifest?.name, manifest?.activity?.title, manifest?.activity?.subtitle].some(hasLegacyTerm);

/**
 * Paketin sunucu kodu bu süreçte çalıştırılabilir mi? HAYIR, hiçbir paket için (güvenilir işaretli olsa da). Node modülü
 * olarak içe aktarılan kod `fs`, `net`, `process.env` ve veritabanı modülüne doğrudan erişebilir; bu ana API'de Coin ve
 * cüzdan dahil her şeye erişim demektir. Sunucu kodu olan paket için nedeni döner (panelde ve kayıtta görünür).
 */
export function serverCodePolicy(row, manifest) {
  if (!row?.enabled || !manifest?.server) return { run: false, reason: null };
  return { run: false, reason: SERVER_CODE_REASON };
}

async function startOne(id) {
  stopLive(id);
  const row = (await query(`SELECT id, name, enabled, manifest FROM game_plugins WHERE id = $1`, [id])).rows[0];
  if (!row) return null;
  const manifest = row.manifest;
  const p = { manifest, client: new Map(), error: null, enabled: row.enabled };
  live.set(id, p);
  // Eski adlı paket sunulmaz (Coin hareketi dahil hiçbir şey yapamaz). Kayıt silinmez: denetim için durur.
  if (isLegacyPlugin(row, manifest)) {
    p.enabled = false; p.error = 'Kullanımdan kaldırılmış paket: sunulmuyor.';
    log.warn('plugin_legacy_blocked', { id });
    return p;
  }
  const policy = serverCodePolicy(row, manifest);
  if (policy.reason) {
    // Sunucusu çalışmayan sayfa oyuncuya açılmaz (isPluginLinkPlayable false döner); dosyalar veritabanında durur.
    p.error = policy.reason;
    log.warn('plugin_server_code_blocked', { id });
    return p;
  }
  const files = (await query(`SELECT path, data FROM game_plugin_files WHERE plugin_id = $1 AND path LIKE 'client/%'`, [id])).rows;
  for (const f of files) {
    const rel = f.path.slice(7);
    if (gameMime(rel)) p.client.set(rel, f.data);
  }
  return p;
}

export async function startPlugins() {
  fs.rmSync(ROOT, { recursive: true, force: true });
  const rows = (await query(`SELECT id FROM game_plugins ORDER BY id`)).rows;
  for (const r of rows) await startOne(r.id);
  return { stop: async () => { for (const id of [...live.keys()]) stopLive(id); } };
}

/** Paket zip'inin parmak izi: aynı dosya mı, beklenen dosya mı — denetimde bunu karşılaştırırsınız. */
export const packageHash = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** Paket yükleme / açma / kapatma / kaldırma kaydı: oyunculara giden içeriği kimin değiştirdiği izlenir. */
export async function auditPlugin(pluginId, action, { adminId = null, version = null, sha256 = null, files = null, bytes = null, detail = null } = {}) {
  await query(
    `INSERT INTO game_plugin_audit(plugin_id, action, admin_id, version, sha256, files, bytes, detail)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
    [pluginId, action, adminId, version, sha256, files, bytes, detail ? JSON.stringify(detail) : null],
  ).catch((e) => console.error('[eklenti] denetim kaydı yazılamadı:', e.message));
}

export async function installPackage(buf, adminId = null) {
  const { manifest, files, total } = readPackage(buf);
  const id = manifest.id;
  const sha256 = packageHash(buf);
  const prev = (await query(`SELECT version, sha256 FROM game_plugins WHERE id = $1`, [id])).rows[0] ?? null;
  const hasDbSql = !!files.find((f) => f.path === 'db.sql')?.data.toString('utf8').trim();
  // Eski terimli ad/kimlik/başlık kabul edilmez (ürün kararı): bu adla yeni kayıt ve etkinlik kartı oluşmaz.
  if (isLegacyPlugin({ id, name: manifest.name }, manifest)) throw fail('Bu paket kurulamaz: ad, kimlik ya da etkinlik başlığı kullanımdan kaldırılmış terimler içeriyor.');
  // db.sql ÇALIŞTIRILMAZ (paket statik içeriktir); dosya denetim için saklanır. "Güvenilir" işareti her yüklemede düşer:
  // eskiden işaret, içerik değişse de korunuyor ve yeni kod onaysız tam yetkiyle çalışıyordu.
  await tx(async (c) => {
    await c.query(
      `INSERT INTO game_plugins(id, name, version, manifest, files, bytes, sha256, uploaded_by, trusted)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,FALSE)
       ON CONFLICT (id) DO UPDATE SET name = $2, version = $3, manifest = $4, files = $5, bytes = $6,
         sha256 = $7, uploaded_by = $8, installed_at = NOW(), trusted = FALSE`,
      [id, String(manifest.name).slice(0, 80), String(manifest.version ?? '').slice(0, 30), JSON.stringify(manifest), files.length, total, sha256, adminId],
    );
    await c.query(`DELETE FROM game_plugin_files WHERE plugin_id = $1`, [id]);
    for (const f of files) await c.query(`INSERT INTO game_plugin_files(plugin_id, path, data) VALUES($1,$2,$3)`, [id, f.path, f.data]);
    // Etkinlik kartı: yoksa KAPALI (taslak) eklenir; yönetici Etkinlikler ekranında önizleyip açar. Eskiden yükleme anında
    // oyunculara yayınlanıyordu. Başlık, simge, sıra ve izinler panelden değiştirilebilir.
    const a = manifest.activity;
    if (a && files.some((f) => f.path === 'client/index.html')) {
      const has = (await c.query(`SELECT 1 FROM activity_items WHERE link_url LIKE $1 AND archived_at IS NULL`, [playerLink(id)])).rows[0];
      if (!has) {
        const q = typeof a.query === 'string' && /^[\w{}=&-]*$/.test(a.query) ? a.query : 'token={token}&lang={lang}';
        await c.query(
          `INSERT INTO activity_items(title, subtitle, icon, link_url, open_mode, sort_order, enabled) VALUES($1,$2,$3,$4,$5,$6,FALSE)`,
          [String(a.title ?? manifest.name).slice(0, 60), String(a.subtitle ?? '').slice(0, 120), String(a.icon ?? '🎮').slice(0, 16),
            `{base}/g/${id}/?${q}`, ['sheet', 'full', 'browser'].includes(a.openMode) ? a.openMode : 'full', Number(a.sortOrder) || 0],
        );
      }
    }
  });
  const p = await startOne(id);
  await auditPlugin(id, 'install', {
    adminId, version: String(manifest.version ?? ''), sha256, files: files.length, bytes: total,
    detail: {
      name: manifest.name, hasServer: !!manifest.server, hasDbSql, dbSqlRun: false,
      replaced: prev ? { version: prev.version, sha256: prev.sha256, sameFile: prev.sha256 === sha256 } : null,
      startError: p?.error ?? null,
    },
  });
  return {
    id, name: manifest.name, version: manifest.version ?? '', files: files.length, bytes: total,
    sha256, sameAsPrevious: prev ? prev.sha256 === sha256 : false, error: p?.error ?? null,
  };
}

export async function removePackage(id, adminId = null) {
  const prev = (await query(`SELECT version, sha256 FROM game_plugins WHERE id = $1`, [id])).rows[0] ?? null;
  await auditPlugin(id, 'remove', { adminId, version: prev?.version ?? null, sha256: prev?.sha256 ?? null });
  stopLive(id);
  // Mali kaydı (sipariş/tur) olan etkinlik kartı silinmez, arşivlenir: silme bağlı mali geçmişi de silerdi (eskiden ON DELETE CASCADE).
  await tx((c) => removeOrArchiveActivities(c, 'link_url LIKE $1', [playerLink(id)]));
  await query(`DELETE FROM game_plugins WHERE id = $1`, [id]);
}

// ---------------------------------------------------------------- Rotalar
/** /g/<id>/… : paketin istemci dosyaları. */
export const pluginClientRouter = Router();
pluginClientRouter.get(/^\/([a-z][a-z0-9-]{1,30})(?:\/(.*))?$/, async (req, res, next) => {
  const id = req.params[0];
  const p = live.get(id);
  if (!p || !p.enabled || p.error) return next(); // sunucu kodu isteyen paket sunulmaz: hiç yokmuş gibi 404
  if (req.params[1] === undefined) return res.redirect(301, `/g/${id}/${req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''}`);
  const rel = cleanPath(req.params[1] || 'index.html') ?? '';
  const data = p.client.get(rel || 'index.html');
  const mime = gameMime(rel || 'index.html');
  // Yalnız uygulamadan açılan oyunun dosyaları verilir; dosyanın varlığı da ancak bundan sonra belli olur.
  if (!(await allowGameFile(req, res, { root: `/g/${id}/`, page: !mime || mime.startsWith('text/html') }))) return;
  if (!data || !mime) return res.status(404).end();
  // Sürümsüz adres (/g/<id>/): her istekte doğrulanır (no-cache + ETag). Paket yenilenince eski dosya önbellekten gelmez.
  res.set({
    'Content-Security-Policy': GAME_CSP,
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'private, no-cache',
    'Cross-Origin-Opener-Policy': 'same-origin', 'X-Frame-Options': 'DENY',
  });
  res.type(mime).send(data);
});

/** /api/g/<id>/… : paketin oyuncu API'si. */
export const pluginApiRouter = Router();
// Paket sunucu kodu çalıştırılmadığı için paketin kendi API'si yoktur; eski istemciler açık bir hata alır.
pluginApiRouter.use('/:id', (_req, _res, next) => next(fail('Bu oyun şu an kapalı.', 404)));

/** /api/admin/plugins : paket listesi, yükleme, aç/kapa, silme ve paketin kendi yönetim API'si (/:id/panel/…). */
export const pluginAdminRouter = Router();
pluginAdminRouter.use(requireAuth, requireSuperAdmin);
pluginAdminRouter.get('/', async (_req, res) => {
  const rows = (await query(
    `SELECT p.id, p.name, p.version, p.enabled, p.files, p.bytes, p.installed_at, p.manifest, p.sha256,
            p.tables, p.trusted, u.display_name AS uploader
       FROM game_plugins p LEFT JOIN users u ON u.id = p.uploaded_by ORDER BY p.name`,
  )).rows;
  res.json({
    items: rows.map((r) => ({
      id: r.id, name: r.name, version: r.version, enabled: r.enabled, files: r.files, bytes: String(r.bytes), installedAt: r.installed_at,
      sha256: r.sha256, uploader: r.uploader, tables: r.tables ?? [], trusted: r.trusted === true,
      hasPanel: false, hasServer: !!r.manifest?.server,
      running: !!live.get(r.id) && !live.get(r.id).error && r.enabled, error: live.get(r.id)?.error ?? null,
    })),
  });
});
// ---------------------------------------------------------------- Paket yüklemede ek doğrulama (rapor K-02)
// Paket artık sunucuda kod çalıştırmaz; yine de oyunculara gidecek içeriği değiştirdiği için yükleme, hesabında iki adımlı
// doğrulama AÇIK olan yöneticiden ve o anki doğrulama kodu ile kabul edilir. Kod hatası 403 döner (401 panelde oturumu kapatırdı).
export function stepUpError({ enabled, code, valid }) {
  if (!enabled) return 'Bu işlem oyunculara giden içeriği değiştirir: önce hesabınızda iki adımlı doğrulamayı açın (Ayarlar → İki adımlı doğrulama).';
  if (!code) return 'Bu işlem için iki adımlı doğrulama kodunu girin.';
  if (!valid) return 'Doğrulama kodu hatalı.';
  return null;
}
async function requireStepUp(req) {
  const enabled = await twoFactorOn(req.user.id);
  const code = String(req.get('X-Totp-Code') ?? req.body?.totpCode ?? '').trim().slice(0, 32);
  const valid = enabled && code ? await verifyTotp(req.user.id, code) : false;
  const msg = stepUpError({ enabled, code, valid });
  if (msg) {
    log.warn('plugin_step_up_denied', { adminId: req.user.id, path: req.path, reason: !enabled ? 'no_2fa' : !code ? 'no_code' : 'bad_code' });
    throw fail(msg, 403);
  }
}
// 6 haneli kod kaba kuvvetle denenemesin: kullanıcı başına 15 dakikada 10 deneme.
const stepUpLimit = userLimit('plugin_step_up', 10, 15 * 60e3);

pluginAdminRouter.post('/upload', stepUpLimit, express.raw({ type: () => true, limit: LIMITS.totalBytes }), async (req, res) => {
  await requireStepUp(req);
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw fail('Zip dosyası gönderilmedi.');
  res.json({ ok: true, ...(await installPackage(req.body, req.user?.id ?? null)) });
});
pluginAdminRouter.patch('/:id', async (req, res) => {
  const id = String(req.params.id);
  const on = req.body?.enabled === true;
  const r = await query(`UPDATE game_plugins SET enabled = $2 WHERE id = $1 RETURNING id, version, sha256`, [id, on]);
  if (!r.rows[0]) throw fail('Paket bulunamadı.', 404);
  const p = await startOne(id);
  await auditPlugin(id, on ? 'enable' : 'disable', { adminId: req.user?.id ?? null, version: r.rows[0].version, sha256: r.rows[0].sha256 });
  res.json({ ok: true, error: p?.error ?? null });
});
// "Tam erişim" (güvenilir paket) işareti: eskiden paketin sunucu kodunu ana süreçte ham veritabanı erişimiyle çalıştırırdı.
// Artık hiçbir paketin sunucu kodu çalışmaz; işaret yalnız KAPATILABİLİR (eski kayıtları temizlemek için). Açma isteği,
// iki adımlı doğrulamadan sonra 409 ile reddedilir (sözleşme: yetkisiz 403, 2FA'sız 403, olmayan paket 404).
pluginAdminRouter.post('/:id/trust', stepUpLimit, async (req, res) => {
  const id = String(req.params.id);
  const on = req.body?.trusted === true;
  if (on) {
    await requireStepUp(req);
    log.warn('plugin_trust_refused', { plugin: id, adminId: req.user?.id ?? null });
    throw fail('Paket sunucu kodu ana API sürecinde çalıştırılmaz; tam erişim artık verilemez. Sunucu tarafı gereken oyun ayrı oyun sunucusunda Game Center sağlayıcısı olarak bağlanır.', 409);
  }
  const r = await query(`UPDATE game_plugins SET trusted = $2 WHERE id = $1 RETURNING version, sha256`, [id, on]);
  if (!r.rows[0]) throw fail('Paket bulunamadı.', 404);
  const p = await startOne(id);
  await auditPlugin(id, on ? 'trust' : 'untrust', {
    adminId: req.user?.id ?? null, version: r.rows[0].version, sha256: r.rows[0].sha256, detail: { trusted: on },
  });
  log.warn('plugin_trust_changed', { plugin: id, trusted: on, adminId: req.user?.id ?? null });
  res.json({ ok: true, trusted: on, error: p?.error ?? null });
});
pluginAdminRouter.post('/:id/restart', async (req, res) => {
  const id = String(req.params.id);
  const p = await startOne(id);
  if (!p) throw fail('Paket bulunamadı.', 404);
  await auditPlugin(id, 'restart', { adminId: req.user?.id ?? null, detail: { error: p.error ?? null } });
  res.json({ ok: true, error: p.error });
});
pluginAdminRouter.delete('/:id', async (req, res) => {
  await removePackage(String(req.params.id), req.user?.id ?? null);
  res.json({ ok: true });
});

/** Paket denetim kaydı: kim, ne zaman, hangi sürümü/dosyayı yükledi. */
pluginAdminRouter.get('/audit', async (req, res) => {
  const id = /^[a-z][a-z0-9-]{1,30}$/.test(String(req.query.id ?? '')) ? String(req.query.id) : null;
  const r = await query(
    `SELECT a.id, a.plugin_id, a.action, a.version, a.sha256, a.files, a.bytes, a.detail, a.created_at,
            u.display_name, u.username
       FROM game_plugin_audit a LEFT JOIN users u ON u.id = a.admin_id
      WHERE ($1::text IS NULL OR a.plugin_id = $1)
      ORDER BY a.id DESC LIMIT 200`, [id],
  );
  res.json({
    entries: r.rows.map((x) => ({
      id: String(x.id), pluginId: x.plugin_id, action: x.action, version: x.version,
      sha256: x.sha256, files: x.files, bytes: x.bytes == null ? null : String(x.bytes),
      detail: x.detail, createdAt: x.created_at,
      admin: x.display_name || x.username || null,
    })),
  });
});
// Paketin kendi yönetim API'si sunucu koduyla birlikte kalktı.
pluginAdminRouter.use('/:id/panel', (_req, _res, next) => next(fail('Paketin yönetim ekranı yok: paket sunucu kodu çalıştırılmaz.', 409)));
export const _live = live; // yalnızca testler için
