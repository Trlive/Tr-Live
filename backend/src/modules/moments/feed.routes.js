import { Router } from 'express';
import express from 'express';
import { query } from '../../infrastructure/database/database.js';
import { requireAuth, optionalAuth } from '../../middleware/authentication/auth.js';
import { fail, uuid } from '../../shared/errors/http.js';
import { userLimit } from '../../middleware/security/firewall.js';
import { cleanMultiline } from '../../middleware/security/text_safety.js';
import { screenText } from '../moderation/moderation.service.js';
import { publicUser, USER_PUBLIC_COLUMNS, USER_PUBLIC_JOINS } from '../../shared/utils/views.js';
import { saveUpload, removeUpload, ownUploadUrl, IMAGE_TYPES } from '../media/images.service.js';
import { notifyUser } from '../notifications/notify.service.js';

export const router = Router();
const PAGE = 20;

async function checkText(user, value, max, context) {
  const body = cleanMultiline(value, max);
  await screenText(user, body, context);
  return body;
}

const postJson = (x, viewerId) => ({
  id: x.post_id, text: x.body, imageUrl: x.image_url, likeCount: x.like_count, commentCount: x.comment_count,
  liked: Boolean(x.liked), createdAt: x.post_created_at, mine: x.owner_id === viewerId,
  user: publicUser(x, viewerId), following: Boolean(x.following),
});

// Kullanıcı sütunlarındaki "id" gönderi kimliğiyle karışmasın diye gönderi alanları takma adla alınır.
const POST_SELECT = `p.id AS post_id, p.body, p.image_url, p.like_count, p.comment_count, p.created_at AS post_created_at, p.user_id AS owner_id,
  EXISTS (SELECT 1 FROM post_likes l WHERE l.post_id = p.id AND l.user_id = $1::uuid) AS liked,
  EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = $1::uuid AND f.followed_id = p.user_id) AS following,
  ${USER_PUBLIC_COLUMNS}`;
const NOT_BLOCKED = `NOT EXISTS (SELECT 1 FROM user_blocks b WHERE (b.blocker_id = $1::uuid AND b.blocked_id = p.user_id) OR (b.blocker_id = p.user_id AND b.blocked_id = $1::uuid))`;

// ---------- Banner'lar ----------
router.get('/banners', async (_req, res) => {
  const r = await query(`SELECT id, image_url, title, link_url FROM banners WHERE is_active = TRUE ORDER BY sort_order, created_at DESC LIMIT 10`);
  res.json({ banners: r.rows.map((b) => ({ id: b.id, imageUrl: b.image_url, title: b.title, linkUrl: b.link_url })) });
});

// ---------- Duyurular (Mesajlar ekranındaki kartlar) ----------
const ANNOUNCEMENT_KINDS = ['team', 'event', 'reward'];

router.get('/announcements', requireAuth, async (req, res) => {
  const kind = ANNOUNCEMENT_KINDS.includes(req.query.kind) ? req.query.kind : null;
  const r = await query(
    `SELECT id, kind, title, body, image_url, link_url, meta, created_at FROM announcements WHERE ($1::text IS NULL OR kind = $1) ORDER BY created_at DESC LIMIT 50`,
    [kind],
  );
  const list = r.rows.map((a) => ({
    id: a.id, kind: a.kind, title: a.title, text: a.body, imageUrl: a.image_url ?? null, linkUrl: a.link_url ?? null, meta: a.meta ?? null, createdAt: a.created_at,
  }));
  // "TR Live Ekibi" sohbeti: herkese giden duyurularla kişiye özel mesajlar (web yükleme kodu) birlikte, yeniden eskiye.
  if (kind === 'team') {
    const own = await query(
      `SELECT id, body, created_at FROM user_notifications WHERE user_id = $1 AND kind = 'team_message' ORDER BY id DESC LIMIT 20`, [req.user.id],
    );
    list.push(...own.rows.map((n) => ({ id: `n${n.id}`, kind, title: '', text: n.body, imageUrl: null, linkUrl: null, meta: null, createdAt: n.created_at })));
    list.sort((x, y) => new Date(y.createdAt) - new Date(x.createdAt));
  }
  res.json({ announcements: list.slice(0, 50) });
});

// Kart rozetleri: türe göre okunmamış duyuru sayıları ve yeni takipçiler. Her kart kendi okunma zamanını tutar
// (users.inbox_seen); hiç açılmamış türde eski ortak okunma zamanı (announcements_seen_at) geçerlidir.
router.get('/inbox-summary', requireAuth, async (req, res) => {
  const seen = (k) => `COALESCE((u.inbox_seen->>'${k}')::timestamptz, u.announcements_seen_at)`;
  const r = await query(
    `SELECT
       ((SELECT COUNT(*)::int FROM announcements a WHERE a.kind = 'team' AND a.created_at > ${seen('team')})
        + (SELECT COUNT(*)::int FROM user_notifications n WHERE n.user_id = u.id AND n.kind = 'team_message' AND n.created_at > ${seen('team')})) AS team,
       (SELECT COUNT(*)::int FROM announcements a WHERE a.kind = 'event' AND a.created_at > ${seen('event')}) AS event,
       (SELECT COUNT(*)::int FROM announcements a WHERE a.kind = 'reward' AND a.created_at > ${seen('reward')}) AS reward,
       (SELECT COUNT(*)::int FROM follows f WHERE f.followed_id = u.id AND f.created_at > u.announcements_seen_at) AS followers,
       ((SELECT COUNT(*)::int FROM agency_requests q JOIN agencies ag ON ag.id = q.agency_id AND ag.status = 'active'
          WHERE q.user_id = u.id AND q.direction = 'invite' AND q.status = 'pending' AND q.created_at > NOW() - INTERVAL '7 days')
        + (SELECT COUNT(*)::int FROM agency_assistants s JOIN agencies ag ON ag.id = s.agency_id AND ag.status = 'active'
          WHERE s.user_id = u.id AND s.status = 'pending' AND s.created_at > NOW() - INTERVAL '7 days')) AS agency,
       ac.role, ac.state, ac.at, ac.name
     FROM users u LEFT JOIN LATERAL (
       -- Mesaj listesindeki "Ajans Mesajı" sohbetinin son daveti (30 gün); yanıt bekleyen davet önce gelir.
       SELECT z.role, z.at, ag.name, CASE WHEN z.state <> 'pending' THEN z.state WHEN ag.status <> 'active' THEN 'cancelled' ELSE 'pending' END AS state
         FROM (SELECT 'host' AS role, q.agency_id, q.created_at AS at,
                 CASE WHEN q.status = 'pending' AND q.created_at <= NOW() - INTERVAL '7 days' THEN 'expired' ELSE q.status END AS state
                 FROM agency_requests q WHERE q.user_id = u.id AND q.direction = 'invite' AND q.created_at > NOW() - INTERVAL '30 days'
               UNION ALL
               SELECT 'assistant', s.agency_id, s.created_at, 'pending' FROM agency_assistants s
                WHERE s.user_id = u.id AND s.status = 'pending' AND s.created_at > NOW() - INTERVAL '7 days') z
         JOIN agencies ag ON ag.id = z.agency_id
        ORDER BY (z.state = 'pending' AND ag.status = 'active') DESC, z.at DESC LIMIT 1) ac ON TRUE
     WHERE u.id = $1`,
    [req.user.id],
  );
  const { role, state, at, name, ...counts } = r.rows[0] ?? { team: 0, event: 0, reward: 0, followers: 0, agency: 0 };
  res.json({ ...counts, agencyChat: at ? { role, state, at, agency: name } : null });
});

// Kart açılınca o türün rozeti sıfırlanır; tür verilmezse (eski sürüm) hepsi.
router.post('/inbox-summary/seen', requireAuth, async (req, res) => {
  const kind = ANNOUNCEMENT_KINDS.includes(req.body?.kind) ? req.body.kind : null;
  if (kind) {
    await query(`UPDATE users SET inbox_seen = inbox_seen || jsonb_build_object($2::text, NOW()) WHERE id = $1`, [req.user.id, kind]);
  } else {
    await query(`UPDATE users SET announcements_seen_at = NOW(), inbox_seen = '{}'::jsonb WHERE id = $1`, [req.user.id]);
  }
  res.json({ ok: true });
});

// ---------- Gönderi akışı ----------
router.get('/posts', optionalAuth, async (req, res) => {
  const scope = req.query.scope === 'following' ? 'following' : 'all';
  if (scope === 'following' && !req.user) throw fail('Takip ettiklerinizi görmek için giriş yapın.', 401);
  const author = req.query.userId ? uuid(req.query.userId, 'Kullanıcı') : null;
  // Gizli kullanıcının paylaşımları kişiye göre listelenmez (gizli profilden kim olduğu anlaşılmasın).
  if (author && author !== req.user?.id) {
    const a = (await query(`SELECT is_hidden FROM users WHERE id = $1`, [author])).rows[0];
    if (a?.is_hidden) return res.json({ posts: [], hasMore: false });
  }
  const before = req.query.before ? new Date(String(req.query.before)) : null;
  if (before && Number.isNaN(before.getTime())) throw fail('Geçersiz tarih.');
  const r = await query(
    `SELECT ${POST_SELECT}
     FROM posts p JOIN users u ON u.id = p.user_id ${USER_PUBLIC_JOINS}
     WHERE p.is_removed = FALSE AND u.account_status = 'active'
       AND ($2::timestamptz IS NULL OR p.created_at < $2)
       AND ($3::uuid IS NULL OR p.user_id = $3)
       AND ($4::text <> 'following' OR p.user_id = $1::uuid OR EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = $1::uuid AND f.followed_id = p.user_id))
       AND ($1::uuid IS NULL OR ${NOT_BLOCKED})
     ORDER BY p.created_at DESC LIMIT ${PAGE + 1}`,
    [req.user?.id ?? null, before, author, scope],
  );
  const rows = r.rows.slice(0, PAGE);
  res.json({ posts: rows.map((x) => postJson(x, req.user?.id ?? null)), hasMore: r.rows.length > PAGE });
});

router.put('/posts/image', requireAuth, userLimit('post_image', 20, 3600e3), express.raw({ type: Object.keys(IMAGE_TYPES), limit: '3mb' }), async (req, res) => {
  res.json({ url: await saveUpload(req, 'post') });
});

router.post('/posts', requireAuth, userLimit('post_create', 20, 3600e3), async (req, res) => {
  const body = await checkText(req.user, req.body?.text, 1000, 'post');
  const imageUrl = await ownUploadUrl(req.body?.imageUrl, req.user.id);
  if (!body && !imageUrl) throw fail('Gönderi boş olamaz.');
  const r = await query(`INSERT INTO posts(user_id, body, image_url) VALUES($1,$2,$3) RETURNING id`, [req.user.id, body, imageUrl]);
  const row = (await query(
    `SELECT ${POST_SELECT} FROM posts p JOIN users u ON u.id = p.user_id ${USER_PUBLIC_JOINS} WHERE p.id = $2`,
    [req.user.id, r.rows[0].id],
  )).rows[0];
  res.status(201).json({ post: postJson(row, req.user.id) });
});

router.delete('/posts/:id', requireAuth, async (req, res) => {
  const id = uuid(req.params.id);
  const post = (await query(`SELECT user_id, image_url FROM posts WHERE id = $1 AND is_removed = FALSE`, [id])).rows[0];
  if (!post) throw fail('Gönderi bulunamadı.', 404);
  // Yardımcı admin (support) yetkileri staff_logic ile sınırlı; gönderi silme yalnızca yönetici ve sahibine açık.
  if (post.user_id !== req.user.id && req.user.system_role !== 'admin') throw fail('Bu gönderiyi silemezsiniz.', 403);
  await query(`UPDATE posts SET is_removed = TRUE WHERE id = $1`, [id]);
  // Dosya yalnızca gönderi sahibinin yüklediği ve başka hiçbir gönderide kullanılmayan görselse silinir.
  if (post.image_url) {
    const own = await query(
      `SELECT 1 FROM upload_owners uo WHERE uo.url = $1 AND uo.owner_id = $2
         AND NOT EXISTS (SELECT 1 FROM posts p WHERE p.image_url = $1 AND p.id <> $3 AND p.is_removed = FALSE)`,
      [post.image_url, post.user_id, id]);
    if (own.rowCount) await removeUpload(post.image_url, post.user_id);
  }
  res.json({ ok: true });
});

/** Gönderi, görüntüleyen için var mı? İki taraftan biri diğerini engellediyse "bulunamadı" denir (engel belli edilmez). */
async function postFor(id, viewerId) {
  const post = (await query(
    `SELECT p.user_id FROM posts p WHERE p.id = $2 AND p.is_removed = FALSE AND ($1::uuid IS NULL OR ${NOT_BLOCKED})`, [viewerId, id],
  )).rows[0];
  if (!post) throw fail('Gönderi bulunamadı.', 404);
  return post;
}

async function setLike(req, res, like) {
  const id = uuid(req.params.id);
  // Beğeniyi geri almak engelden sonra da serbesttir.
  const post = await postFor(id, like ? req.user.id : null);
  const q = like
    ? `INSERT INTO post_likes(post_id, user_id) VALUES($1,$2) ON CONFLICT DO NOTHING`
    : `DELETE FROM post_likes WHERE post_id = $1 AND user_id = $2`;
  const changed = (await query(q, [id, req.user.id])).rowCount;
  if (changed) await query(`UPDATE posts SET like_count = GREATEST(0, like_count + $2) WHERE id = $1`, [id, like ? 1 : -1]);
  // Anı sahibine "beğendi" bildirimi (kendi beğenisi ve gizli kullanıcı hariç).
  if (changed && like && post.user_id !== req.user.id && !req.user.is_hidden) {
    notifyUser(post.user_id, 'post_like', '❤️ Anın beğenildi', `${req.user.display_name || req.user.username} anını beğendi.`, { postId: id, userId: req.user.id });
  }
  const n = (await query(`SELECT like_count FROM posts WHERE id = $1`, [id])).rows[0].like_count;
  res.json({ liked: like, likeCount: n });
}
router.post('/posts/:id/like', requireAuth, userLimit('post_like', 300, 3600e3), (req, res) => setLike(req, res, true));
router.delete('/posts/:id/like', requireAuth, (req, res) => setLike(req, res, false));

// En yeni 200 yorum, eskiden yeniye (200'ü geçen gönderide yeni yorumlar da görünsün).
router.get('/posts/:id/comments', optionalAuth, async (req, res) => {
  const id = uuid(req.params.id);
  const me = req.user?.id ?? null;
  await postFor(id, me);
  const r = await query(
    `SELECT c.id AS comment_id, c.body, c.created_at AS comment_created_at, ${USER_PUBLIC_COLUMNS}
     FROM post_comments c JOIN users u ON u.id = c.user_id ${USER_PUBLIC_JOINS}
     WHERE c.post_id = $2 AND u.account_status = 'active'
       AND ($1::uuid IS NULL OR NOT EXISTS (SELECT 1 FROM user_blocks b
             WHERE (b.blocker_id = $1::uuid AND b.blocked_id = c.user_id) OR (b.blocker_id = c.user_id AND b.blocked_id = $1::uuid)))
     ORDER BY c.created_at DESC LIMIT 200`,
    [me, id],
  );
  res.json({ comments: r.rows.reverse().map((c) => ({ id: c.comment_id, text: c.body, createdAt: c.comment_created_at, user: publicUser(c, req.user?.id ?? null) })) });
});

router.post('/posts/:id/comments', requireAuth, userLimit('post_comment', 60, 3600e3), async (req, res) => {
  const id = uuid(req.params.id);
  const body = await checkText(req.user, req.body?.text, 300, 'comment');
  if (!body) throw fail('Yorum boş olamaz.');
  const post = await postFor(id, req.user.id);
  const c = (await query(`INSERT INTO post_comments(post_id, user_id, body) VALUES($1,$2,$3) RETURNING id, created_at`, [id, req.user.id, body])).rows[0];
  await query(`UPDATE posts SET comment_count = comment_count + 1 WHERE id = $1`, [id]);
  if (post.user_id !== req.user.id && !req.user.is_hidden) {
    notifyUser(post.user_id, 'post_comment', '💬 Anına yorum', `${req.user.display_name || req.user.username}: ${body}`, { postId: id, userId: req.user.id });
  }
  res.status(201).json({ comment: { id: c.id, text: body, createdAt: c.created_at } });
});
