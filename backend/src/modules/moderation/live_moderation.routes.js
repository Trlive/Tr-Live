// Canlı yayın denetimi uçları.
//  POST /api/live-moderation/frame?roomId=  — yayıncının uygulaması kamerasından ~15 sn'de bir küçük kare gönderir
//  GET  /api/live-moderation/me             — süren yasak + son 30 gündeki ihlaller + ceza merdiveni
//  /api/admin/live-violations               — yönetim: liste, şikâyetten / elle ihlal verme, iptal
import express, { Router } from 'express';
import { query } from '../../infrastructure/database/database.js';
import { requireAuth, requireStaff } from '../../middleware/authentication/auth.js';
import { userLimit } from '../../middleware/security/firewall.js';
import { fail, positiveInt, uuid } from '../../shared/errors/http.js';
import { detectImage } from '../media/images.service.js';
import { auditStaff } from '../users/staff_audit.service.js';
import { CATEGORIES, LADDER, WINDOW_DAYS } from './live_moderation.rules.js';
import { applyViolation, revokeViolation, screenLiveFrame } from './live_moderation.service.js';

export const router = Router();

router.post('/frame', requireAuth, userLimit('live_frame', 12, 60e3), express.raw({ type: ['image/jpeg', 'image/png'], limit: '400kb' }), async (req, res) => {
  const roomId = uuid(req.query.roomId, 'Oda');
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || !buf.length || !detectImage(buf)) throw fail('Kare gönderilmedi.');
  // Yalnız açık bir görüntülü odada koltukta olan (kamerası açık olabilecek) kişinin karesi taranır.
  const ok = (await query(
    `SELECT 1 FROM room_members rm JOIN rooms r ON r.id = rm.room_id
      WHERE rm.room_id = $1 AND rm.user_id = $2 AND rm.seat_index IS NOT NULL AND r.is_active = TRUE AND r.room_type = 'video'`,
    [roomId, req.user.id],
  )).rowCount;
  if (!ok) return res.json({ ok: true, skipped: true });
  const r = await screenLiveFrame({ userId: req.user.id, roomId, buf });
  res.json({ ok: true, recheck: Boolean(r.recheck), action: r.action ?? null });
});

router.get('/me', requireAuth, async (req, res) => {
  const v = (await query(
    `SELECT id, category, source, points, action, ban_until, created_at FROM live_violations
      WHERE user_id = $1 AND revoked_at IS NULL AND created_at > NOW() - make_interval(days => $2::int) ORDER BY created_at DESC LIMIT 50`,
    [req.user.id, WINDOW_DAYS],
  )).rows;
  const until = req.user.live_banned_until && new Date(req.user.live_banned_until) > new Date() ? req.user.live_banned_until : null;
  res.json({
    liveBannedUntil: until,
    points: v.reduce((a, x) => a + x.points, 0),
    violations: v.map((x) => ({ id: String(x.id), category: x.category, label: CATEGORIES[x.category]?.label, source: x.source, points: x.points, action: x.action, banUntil: x.ban_until, createdAt: x.created_at })),
    ladder: LADDER,
  });
});

// ---------------- Yönetim ----------------
export const adminRouter = Router();
adminRouter.use(requireAuth, requireStaff);

// Şikâyetten ihlal verilebilen nedenler (uygulamadaki şikâyet ekranındaki seçenekler → ihlal kategorisi).
const REPORT_TO_CATEGORY = { nudity: 'nudity', underage: 'underage', violence: 'violence', smoking: 'smoking', alcohol: 'alcohol', drugs: 'drugs', weapon: 'weapon' };
const person = (p, x) => (x[`${p}_id`] ? { id: x[`${p}_id`], username: x[`${p}_username`], displayName: x[`${p}_name`] } : null);

adminRouter.get('/', async (req, res) => {
  const limit = req.query.limit ? positiveInt(req.query.limit, 'Limit', 300) : 100;
  const items = (await query(
    `SELECT v.*, u.id AS u_id, u.username AS u_username, u.display_name AS u_name, u.live_banned_until,
            m.id AS m_id, m.username AS m_username, m.display_name AS m_name, r.name AS room_name,
            (SELECT COALESCE(SUM(x.points), 0)::int FROM live_violations x WHERE x.user_id = v.user_id AND x.revoked_at IS NULL
               AND x.created_at > NOW() - make_interval(days => $2::int)) AS points30
       FROM live_violations v JOIN users u ON u.id = v.user_id
       LEFT JOIN users m ON m.id = v.created_by LEFT JOIN rooms r ON r.id = v.room_id
      ORDER BY v.created_at DESC LIMIT $1`,
    [limit, WINDOW_DAYS],
  )).rows;
  // Henüz karara bağlanmamış, yayınla ilgili şikâyetler (görüntülü oda ya da kullanıcı).
  const reports = (await query(
    `SELECT p.id, p.kind, p.reason, p.details, p.created_at, p.room_id, r.name AS room_name, r.room_type,
            COALESCE(p.target_user_id, CASE WHEN p.kind = 'room' THEN r.owner_id END) AS t_id, t.username AS t_username, t.display_name AS t_name,
            rp.id AS rp_id, rp.username AS rp_username, rp.display_name AS rp_name
       FROM reports p LEFT JOIN rooms r ON r.id = p.room_id
       LEFT JOIN users t ON t.id = COALESCE(p.target_user_id, CASE WHEN p.kind = 'room' THEN r.owner_id END)
       LEFT JOIN users rp ON rp.id = p.reporter_id
      WHERE p.status = 'open' AND p.reason = ANY($1::text[]) AND p.kind IN ('room', 'user')
      ORDER BY p.created_at ASC LIMIT 100`,
    [Object.keys(REPORT_TO_CATEGORY)],
  )).rows;
  const counts = (await query(
    `SELECT (SELECT COUNT(*)::int FROM users WHERE live_banned_until > NOW()) AS banned,
            (SELECT COUNT(*)::int FROM live_violations WHERE created_at > NOW() - INTERVAL '24 hours' AND revoked_at IS NULL) AS last24h,
            (SELECT COUNT(*)::int FROM live_violations WHERE created_at > NOW() - INTERVAL '24 hours' AND source = 'ai' AND revoked_at IS NULL) AS ai24h`,
  )).rows[0];
  res.json({
    counts,
    ladder: LADDER,
    categories: Object.entries(CATEGORIES).map(([key, c]) => ({ key, label: c.label, points: c.points })),
    reports: reports.map((x) => ({
      id: x.id, kind: x.kind, reason: x.reason, category: REPORT_TO_CATEGORY[x.reason], details: x.details, createdAt: x.created_at,
      room: x.room_id ? { id: x.room_id, name: x.room_name, type: x.room_type } : null, target: person('t', x), reporter: person('rp', x),
    })),
    items: items.map((x) => ({
      id: String(x.id), category: x.category, label: CATEGORIES[x.category]?.label, source: x.source, points: x.points, action: x.action,
      banMinutes: x.ban_minutes, banUntil: x.ban_until, scores: x.scores, note: x.note, createdAt: x.created_at, revokedAt: x.revoked_at,
      room: x.room_id ? { id: x.room_id, name: x.room_name } : null, user: person('u', x), by: person('m', x),
      points30: x.points30, liveBannedUntil: x.live_banned_until,
    })),
  });
});

adminRouter.post('/', async (req, res) => {
  const b = req.body ?? {};
  const category = String(b.category ?? '');
  if (!CATEGORIES[category]) throw fail('Kategori geçersiz.');
  let userId = b.userId ? uuid(b.userId, 'Kullanıcı') : null;
  let roomId = b.roomId ? uuid(b.roomId, 'Oda') : null;
  const reportId = b.reportId ? uuid(b.reportId, 'Şikâyet') : null;
  const note = b.note ? String(b.note).slice(0, 300) : null;
  if (reportId) {
    const p = (await query(
      `SELECT p.status, p.room_id, COALESCE(p.target_user_id, CASE WHEN p.kind = 'room' THEN r.owner_id END) AS target
         FROM reports p LEFT JOIN rooms r ON r.id = p.room_id WHERE p.id = $1`,
      [reportId],
    )).rows[0];
    if (!p) throw fail('Şikâyet bulunamadı.', 404);
    if (p.status !== 'open') throw fail('Bu şikâyet zaten karara bağlanmış.', 409);
    userId ??= p.target;
    roomId ??= p.room_id;
  }
  if (!userId) throw fail('Kullanıcı gerekli.');
  if (userId === req.user.id) throw fail('Kendinize ihlal veremezsiniz.');
  const target = (await query(`SELECT system_role FROM users WHERE id = $1`, [userId])).rows[0];
  if (!target) throw fail('Kullanıcı bulunamadı.', 404);
  if (target.system_role === 'admin' && req.user.system_role !== 'admin') throw fail('Yöneticiye ihlal verilemez.', 403);
  const v = await applyViolation({ userId, roomId, category, source: reportId ? 'report' : 'moderator', reportId, note, createdBy: req.user.id });
  if (reportId) {
    await query(
      `UPDATE reports SET status = 'resolved', resolved_by = $2, resolved_note = $3, resolved_at = NOW() WHERE id = $1 AND status = 'open'`,
      [reportId, req.user.id, `Yayın ihlali: ${CATEGORIES[category].label} (${v.action === 'ban' ? `${v.ban_minutes} dk yasak` : 'uyarı'})`],
    );
  }
  await auditStaff({ query }, req.user.id, userId, 'live_violation', { id: String(v.id), category, action: v.action, minutes: v.ban_minutes, reportId });
  res.status(201).json({ id: String(v.id), action: v.action, banMinutes: v.ban_minutes, banUntil: v.until, points: v.points, total: v.total, message: v.message });
});

adminRouter.post('/reports/:id/dismiss', async (req, res) => {
  const id = uuid(req.params.id, 'Şikâyet');
  const r = await query(
    `UPDATE reports SET status = 'dismissed', resolved_by = $2, resolved_note = 'Yayın ihlali yok', resolved_at = NOW() WHERE id = $1 AND status = 'open'`,
    [id, req.user.id],
  );
  if (!r.rowCount) throw fail('Bu şikâyet zaten karara bağlanmış.', 409);
  res.json({ ok: true });
});

adminRouter.post('/:id/revoke', async (req, res) => {
  const id = positiveInt(req.params.id, 'Kayıt');
  const r = await revokeViolation(id, req.user.id);
  await auditStaff({ query }, req.user.id, r.userId, 'live_violation_revoke', { id: String(id) });
  res.json({ ok: true, liveBannedUntil: r.liveBannedUntil });
});
