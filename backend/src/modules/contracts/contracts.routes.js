// Sözleşme uçları: kullanıcı (/api/contracts) ve süper yönetici (/api/admin/contracts). Kurallar: contracts.service.js. PDF yok (sahibin kararı).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Router } from 'express';
import { query } from '../../infrastructure/database/database.js';
import { requireAuth, requireSuperAdmin } from '../../middleware/authentication/auth.js';
import { userLimit, clientIp } from '../../middleware/security/firewall.js';
import { fail, uuid } from '../../shared/errors/http.js';
import { cleanDevice } from '../../shared/rules/device.rules.js';
import { log } from '../../infrastructure/observability/log.js';
import { requestLang } from '../../shared/i18n/translate.js';
import { KINDS, isKind, statusFor, viewFor, recordAcceptance, publishTemplate, hasAccepted, ensureAutoAccept } from './contracts.service.js';

export const router = Router();
export const adminRouter = Router();
router.use(requireAuth);

/**
 * Kapı (kullanıcı kararı: OTOMATİK kabul, bloke etme): kullanıcı bu türün tarafıysa (ör. bayi hesabı sahibi) ve o tür için
 * yayımlanmış bir sözleşme varsa, henüz onaylamadıysa onay OTOMATİK kaydedilir ve işleme devam edilir — sözleşme ekranı
 * açılmaz, 428 contract_required DÖNMEZ. Taraf olmayan ve sözleşme yayımlanmamış türler etkilenmez. Kullanıcı metni
 * yalnızca isterse (/api/contracts/:kind) görür. Otomatik kabul kaydı başarısız olursa işlem yine engellenmez (kayıt
 * sonradan tamamlanır); kapının amacı erişimi kesmek değil, kabulü garanti altına almaktır.
 */
/** Sözleşme metninin dili: uygulamanın bildirdiği dil; web sayfalarında ?lang=; yoksa hesabın dili; o da yoksa Türkçe. */
export const contractLang = (req) => requestLang(req)
  ?? (/^[a-z]{2}$/i.test(String(req.query?.lang ?? '')) ? String(req.query.lang).toLowerCase() : null)
  ?? (String(req.user?.language ?? 'tr').slice(0, 2).toLowerCase() || 'tr');

export const requireContract = (kind) => async (req, res, next) => {
  try {
    if (!req.user) return next();
    if (await hasAccepted(req.user.id, kind)) return next();
    try {
      const out = await ensureAutoAccept(req.user.id, kind, { via: `auto_${kind}`, ip: clientIp(req), device: cleanDevice(req.body?.device), lang: contractLang(req) });
      if (out && !out.already) log.info('contract_auto_accepted', { userId: req.user.id, kind, contractNo: out.contractNo, via: `auto_${kind}` });
    } catch (e) { log.warn('contract_auto_accept_failed', { userId: req.user.id, kind, error: e.message }); }
    return next();
  } catch (e) { return next(e); }
};

router.get('/', async (req, res) => {
  res.json({ contracts: await statusFor(req.user.id, query, contractLang(req)) });
});

router.get('/acceptances', async (req, res) => {
  const r = await query(
    `SELECT id, contract_no, kind, version, method, accepted_at FROM contract_acceptances WHERE user_id = $1 ORDER BY accepted_at DESC`, [req.user.id],
  );
  res.json({ acceptances: r.rows.map((x) => ({ id: x.id, contractNo: x.contract_no, kind: x.kind, version: x.version, method: x.method, acceptedAt: x.accepted_at })) });
});

router.get('/:kind', async (req, res) => {
  const v = await viewFor(req.user, String(req.params.kind), { lang: contractLang(req) });
  res.json({ kind: v.kind, title: v.title, version: v.version, text: v.text, sha256: v.sha256, lang: v.lang, method: 'clickwrap' });
});

// Tek dokunuşla kabul (ajans ve bayi paneli; eski uygulama sürümlerinde yayıncı da). Gösterilen metnin özeti karşılaştırılır.
router.post('/:kind/accept', userLimit('contract_accept', 20, 15 * 60e3), async (req, res) => {
  const kind = String(req.params.kind);
  if (!isKind(kind)) throw fail('Sözleşme türü geçersiz.', 404);
  const sha = String(req.body?.sha256 ?? '');
  if (!/^[0-9a-f]{64}$/.test(sha)) throw fail('Sözleşme özeti eksik.');
  const out = await recordAcceptance(req.user, kind, { shownSha: sha, via: 'panel', ip: clientIp(req), device: cleanDevice(req.body?.device), lang: contractLang(req) });
  if (!out.already) log.info('contract_accepted', { userId: req.user.id, kind, contractNo: out.contractNo, via: 'panel' });
  res.status(out.already ? 200 : 201).json({ ok: true, id: out.id, contractNo: out.contractNo, already: out.already });
});

// ---------------------------------------------------------------- Süper yönetici
adminRouter.use(requireAuth, requireSuperAdmin);

// Taslaklar (yayımlanmamış, [KARAR] notlu eski metinler) bu klasörde. Yürürlükteki metinler uygulamayla gelir (contracts.texts.js);
// panelden yeni sürüm yayımlanırsa o geçerli olur.
const DRAFT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'drafts');
const DRAFT_FILES = { broadcaster: '1_yayinci_sozlesmesi.md', agency: '2_ajans_sahibi_sozlesmesi.md', dealer: '3_coin_bayilik_sozlesmesi.md' };

adminRouter.get('/templates', async (req, res) => {
  const r = await query(
    `SELECT t.id, t.kind, t.version, t.title, t.body, t.title_en, t.body_en, t.builtin, t.sha256, t.published_at, u.username AS published_by,
            (SELECT COUNT(*)::int FROM contract_acceptances a WHERE a.template_id = t.id) AS acceptances
     FROM contract_templates t LEFT JOIN users u ON u.id = t.published_by ORDER BY t.kind, t.published_at DESC`,
  );
  const drafts = {};
  for (const [kind, file] of Object.entries(DRAFT_FILES)) {
    try { drafts[kind] = fs.readFileSync(path.join(DRAFT_DIR, file), 'utf8'); } catch { drafts[kind] = ''; }
  }
  res.json({
    kinds: Object.entries(KINDS).map(([k, v]) => ({ kind: k, title: v.title, prefix: v.prefix })),
    templates: r.rows.map((x) => ({
      id: x.id, kind: x.kind, version: x.version, title: x.title, body: x.body, sha256: x.sha256, publishedAt: x.published_at,
      publishedBy: x.published_by, acceptances: x.acceptances, titleEn: x.title_en ?? null, bodyEn: x.body_en ?? null, builtin: x.builtin === true,
    })),
    drafts,
  });
});

adminRouter.post('/templates', userLimit('contract_publish', 20, 3600e3), async (req, res) => {
  const t = await publishTemplate({ kind: req.body?.kind, version: req.body?.version, title: req.body?.title, body: req.body?.body, titleEn: req.body?.titleEn, bodyEn: req.body?.bodyEn, adminId: req.user.id });
  log.warn('contract_published', { kind: t.kind, version: t.version, adminId: req.user.id, sha256: t.sha256 });
  res.status(201).json({ template: t });
});

adminRouter.get('/acceptances', async (req, res) => {
  const kind = req.query.kind && isKind(String(req.query.kind)) ? String(req.query.kind) : null;
  const q = String(req.query.q ?? '').trim().slice(0, 60);
  const r = await query(
    `SELECT a.id, a.contract_no, a.kind, a.version, a.method, a.via, a.phone, a.ip, a.accepted_at, a.rendered_sha256, a.party
     FROM contract_acceptances a
     WHERE ($1::text IS NULL OR a.kind = $1)
       AND ($2 = '' OR a.contract_no ILIKE '%' || $2 || '%' OR a.party->>'username' ILIKE '%' || $2 || '%' OR a.party->>'publicId' = $2)
     ORDER BY a.accepted_at DESC LIMIT 200`,
    [kind, q],
  );
  res.json({
    acceptances: r.rows.map((x) => ({
      id: x.id, contractNo: x.contract_no, kind: x.kind, version: x.version, method: x.method, phone: x.phone, ip: x.ip,
      via: x.via, acceptedAt: x.accepted_at, renderedSha256: x.rendered_sha256,
      name: x.party?.name ?? null, username: x.party?.username ?? null, publicId: x.party?.publicId ?? null,
    })),
  });
});

/** Sözleşmesi yayımlanmış türde henüz hiçbir sürümü onaylamamış taraflar (ödemesi bekleyecek olanlar). */
adminRouter.get('/pending', async (req, res) => {
  const kind = String(req.query.kind ?? 'broadcaster');
  if (!isKind(kind)) throw fail('Tür geçersiz.');
  // Genel koşullar kayıtta kabul edilir; ödeme bekletmediği için burada listelenmez.
  if (kind === 'general') return res.json({ kind, users: [] });
  const owners = `SELECT u.id, u.username, u.display_name, u.public_id FROM agencies a JOIN users u ON u.id = a.owner_id WHERE a.status = 'active'`;
  const src = {
    broadcaster: `SELECT u.id, u.username, u.display_name, u.public_id FROM broadcasters b JOIN users u ON u.id = b.user_id WHERE b.status = 'approved'`,
    agency: owners,
    invite: owners,
    dealer: `SELECT u.id, u.username, u.display_name, u.public_id FROM dealer_accounts d JOIN users u ON u.id = d.owner_user_id WHERE d.is_active`,
  }[kind];
  const r = await query(
    `SELECT x.* FROM (${src}) x
     WHERE EXISTS (SELECT 1 FROM contract_templates t WHERE t.kind = $1)
       AND NOT EXISTS (SELECT 1 FROM contract_acceptances a WHERE a.user_id = x.id AND a.kind = $1)
     ORDER BY x.username LIMIT 500`,
    [kind],
  );
  res.json({ kind, users: r.rows.map((x) => ({ id: x.id, username: x.username, displayName: x.display_name, publicId: x.public_id })) });
});
