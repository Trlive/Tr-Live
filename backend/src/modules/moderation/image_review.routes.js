import { Router } from 'express';
import { query, tx } from '../../infrastructure/database/database.js';
import { requireAuth, requireStaff } from '../../middleware/authentication/auth.js';
import { fail, positiveInt } from '../../shared/errors/http.js';
import { forgetMedia } from '../media/images.service.js';
import { auditStaff } from '../users/staff_audit.service.js';
import { STRIKE_LIMIT, scannerStatus } from '../media/image_moderation.service.js';

// Yönetim → Fotoğraf İnceleme: müstehcenlik denetiminin emin olamadığı görseller (onayla / kaldır) ve reddedilen denemeler.
export const router = Router();
router.use(requireAuth, requireStaff);

const VERDICTS = ['pending', 'rejected', 'approved', 'removed'];
const person = (x) => (x.u_id ? { id: x.u_id, username: x.u_username, displayName: x.u_name, avatarUrl: x.u_avatar } : null);

router.get('/', async (req, res) => {
  const verdict = req.query.verdict ? String(req.query.verdict) : 'pending';
  if (verdict !== 'all' && !VERDICTS.includes(verdict)) throw fail('Durum geçersiz.');
  const limit = req.query.limit ? positiveInt(req.query.limit, 'Limit', 300) : 100;
  const r = await query(
    `SELECT m.id, m.purpose, m.verdict, m.url, m.scores, m.reason, m.created_at, m.reviewed_at,
            u.id AS u_id, u.username AS u_username, u.display_name AS u_name, u.avatar_url AS u_avatar,
            (SELECT COUNT(*)::int FROM image_moderation x WHERE x.user_id = m.user_id AND x.verdict = 'rejected'
              AND x.created_at > NOW() - INTERVAL '24 hours') AS strikes24h
       FROM image_moderation m
       LEFT JOIN users u ON u.id = m.user_id
      WHERE ($1 = 'all' OR m.verdict = $1)
      ORDER BY m.created_at ${verdict === 'pending' ? 'ASC' : 'DESC'} LIMIT $2`,
    [verdict, limit],
  );
  const c = (await query(
    `SELECT COUNT(*) FILTER (WHERE verdict = 'pending')::int AS pending,
            COUNT(*) FILTER (WHERE verdict = 'rejected' AND created_at > NOW() - INTERVAL '24 hours')::int AS rejected24h,
            (SELECT COUNT(*)::int FROM (SELECT user_id FROM image_moderation WHERE verdict = 'rejected'
               AND created_at > NOW() - INTERVAL '24 hours' GROUP BY user_id HAVING COUNT(*) >= $1) t) AS locked
       FROM image_moderation`,
    [STRIKE_LIMIT],
  )).rows[0];
  res.json({
    counts: c,
    scanner: scannerStatus(),
    items: r.rows.map((x) => ({
      id: String(x.id), purpose: x.purpose, verdict: x.verdict, url: x.url, scores: x.scores, reason: x.reason,
      createdAt: x.created_at, reviewedAt: x.reviewed_at, strikes24h: x.strikes24h, user: person(x),
    })),
  });
});

async function pendingRow(c, id) {
  const row = (await c.query(`SELECT * FROM image_moderation WHERE id = $1 FOR UPDATE`, [id])).rows[0];
  if (!row) throw fail('Kayıt bulunamadı.', 404);
  if (row.verdict !== 'pending') throw fail('Bu fotoğraf için zaten karar verilmiş.', 409);
  return row;
}

router.post('/:id/approve', async (req, res) => {
  const id = positiveInt(req.params.id, 'Kayıt');
  const row = await tx(async (c) => {
    const m = await pendingRow(c, id);
    await c.query(`UPDATE image_moderation SET verdict = 'approved', reviewed_by = $2, reviewed_at = NOW() WHERE id = $1`, [id, req.user.id]);
    if (m.media_id) await c.query(`UPDATE media_files SET meta = meta - 'mod' WHERE id = $1`, [m.media_id]);
    await auditStaff(c, req.user.id, m.user_id, 'image_approve', { id, purpose: m.purpose });
    return m;
  });
  if (row.media_id) forgetMedia(row.media_id);
  res.json({ ok: true });
});

router.post('/:id/remove', async (req, res) => {
  const id = positiveInt(req.params.id, 'Kayıt');
  const row = await tx(async (c) => {
    const m = await pendingRow(c, id);
    await c.query(`UPDATE image_moderation SET verdict = 'removed', reviewed_by = $2, reviewed_at = NOW() WHERE id = $1`, [id, req.user.id]);
    if (m.url) {
      // Görsel kullanıldığı yerlerden kalkar (profil/kapak, oda kapağı, aile logosu); dosya silinir.
      await c.query(
        `UPDATE users SET avatar_url = CASE WHEN avatar_url = $1 THEN (CASE WHEN avatar_animated THEN static_avatar_url END) ELSE avatar_url END,
                avatar_animated = CASE WHEN avatar_url = $1 THEN FALSE ELSE avatar_animated END,
                static_avatar_url = CASE WHEN avatar_url = $1 THEN NULL ELSE static_avatar_url END,
                cover_url = CASE WHEN cover_url = $1 THEN NULL ELSE cover_url END,
                updated_at = NOW()
          WHERE avatar_url = $1 OR cover_url = $1`,
        [m.url],
      );
      await c.query(`UPDATE rooms SET cover_url = NULL WHERE cover_url = $1`, [m.url]);
      await c.query(`UPDATE families SET logo_url = NULL WHERE logo_url = $1`, [m.url]);
    }
    if (m.media_id) await c.query(`DELETE FROM media_files WHERE id = $1 AND meta->>'mod' = 'pending'`, [m.media_id]);
    if (m.user_id) {
      await c.query(`INSERT INTO moderation_strikes(user_id, kind, context, sample) VALUES($1,'image','moderator',$2)`, [m.user_id, m.purpose]);
    }
    await auditStaff(c, req.user.id, m.user_id, 'image_remove', { id, purpose: m.purpose });
    return m;
  });
  if (row.media_id) forgetMedia(row.media_id);
  res.json({ ok: true });
});
