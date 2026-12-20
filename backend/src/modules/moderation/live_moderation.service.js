// Canlı yayın denetimi: ihlal kaydı, kademeli yayın yasağı ve yayından alınan karelerin taranması.
// Kurallar (puan, merdiven, eşikler): live_moderation.rules.js. Yasağın uygulandığı yerler: rooms/publish_policy.rules.js
// (LiveKit izni, webhook), mikrofona çıkma ve oda açma.
import { query, tx } from '../../infrastructure/database/database.js';
import { hub } from '../../infrastructure/websocket/realtime.js';
import { log } from '../../infrastructure/observability/log.js';
import { fail } from '../../shared/errors/http.js';
import { scoreImage } from '../media/image_moderation.service.js';
import { closeRoom, releaseSeat } from '../rooms/rooms.shared.js';
import { CATEGORIES, WINDOW_DAYS, frameVerdict, penaltyFor, violationMessage } from './live_moderation.rules.js';

/**
 * İhlal yazar, puanı toplar, cezayı uygular. points verilmezse kategorinin puanı kullanılır (0 = yalnız uyarı).
 * Aynı kişiye eşzamanlı iki ihlal (iki moderatör, yapay zekâ + şikâyet) puanı yanlış toplamasın diye kullanıcı satırı kilitlenir.
 */
export async function applyViolation({ userId, roomId = null, category, source, points, scores = null, reportId = null, note = null, createdBy = null }) {
  if (!CATEGORIES[category]) throw fail('Kategori geçersiz.');
  const pts = points ?? CATEGORIES[category].points;
  const v = await tx(async (c) => {
    const u = (await c.query(`SELECT id, live_banned_until FROM users WHERE id = $1 FOR UPDATE`, [userId])).rows[0];
    if (!u) throw fail('Kullanıcı bulunamadı.', 404);
    const prev = (await c.query(
      `SELECT COALESCE(SUM(points), 0)::int AS p FROM live_violations
        WHERE user_id = $1 AND revoked_at IS NULL AND created_at > NOW() - make_interval(days => $2::int)`,
      [userId, WINDOW_DAYS],
    )).rows[0].p;
    const total = prev + pts;
    const { action, minutes } = pts > 0 ? penaltyFor(total) : { action: 'warning', minutes: 0 };
    const row = (await c.query(
      `INSERT INTO live_violations(user_id, room_id, category, source, points, action, ban_minutes, ban_until, scores, report_id, note, created_by)
       VALUES($1,$2,$3,$4,$5,$6,$7, CASE WHEN $7::int > 0 THEN NOW() + make_interval(mins => $7::int) END, $8,$9,$10,$11)
       RETURNING *`,
      [userId, roomId, category, source, pts, action, minutes || null, scores ? JSON.stringify(scores) : null, reportId, note, createdBy],
    )).rows[0];
    if (row.ban_until) {
      await c.query(`UPDATE users SET live_banned_until = GREATEST(COALESCE(live_banned_until, NOW()), $2) WHERE id = $1`, [userId, row.ban_until]);
    }
    return { ...row, total };
  });
  const until = v.ban_until ? (await query(`SELECT live_banned_until FROM users WHERE id = $1`, [userId])).rows[0]?.live_banned_until : null;
  const message = violationMessage({ category, action: v.action, minutes: v.ban_minutes, until });
  hub.sendToUser(userId, { type: 'live_violation', id: String(v.id), category, action: v.action, until, message, points: v.points, total: v.total });
  if (v.action === 'ban') await stopBroadcasting(userId).catch((e) => log.error('live_ban_enforce_failed', { userId, message: e.message }));
  log.warn('live_violation', { userId, roomId, category, source, points: v.points, total: v.total, action: v.action, minutes: v.ban_minutes });
  return { ...v, until, message };
}

/** Yasaklanan kişinin yayınını keser: sahibi olduğu açık oda kapanır, başka odalardaki koltuğundan indirilir. */
export async function stopBroadcasting(userId) {
  const rows = (await query(
    `SELECT rm.room_id, rm.seat_index, r.owner_id FROM room_members rm JOIN rooms r ON r.id = rm.room_id AND r.is_active = TRUE
      WHERE rm.user_id = $1`,
    [userId],
  )).rows;
  const owned = (await query(`SELECT id FROM rooms WHERE owner_id = $1 AND is_active = TRUE`, [userId])).rows.map((x) => x.id);
  for (const id of owned) await closeRoom(id);
  for (const r of rows) {
    if (owned.includes(r.room_id) || r.seat_index === null) continue;
    await releaseSeat(r.room_id, userId);
  }
}

/** İhlali iptal eder (itiraz kabulü / hatalı karar). Yasak, kalan geçerli ihlallere göre yeniden hesaplanır. */
export async function revokeViolation(id, byUserId) {
  return tx(async (c) => {
    const v = (await c.query(`SELECT * FROM live_violations WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!v) throw fail('Kayıt bulunamadı.', 404);
    if (v.revoked_at) throw fail('Bu ihlal zaten iptal edilmiş.', 409);
    await c.query(`UPDATE live_violations SET revoked_at = NOW(), revoked_by = $2 WHERE id = $1`, [id, byUserId]);
    const u = (await c.query(
      `UPDATE users SET live_banned_until = (SELECT MAX(ban_until) FROM live_violations
          WHERE user_id = $1 AND revoked_at IS NULL AND ban_until > NOW())
        WHERE id = $1 RETURNING live_banned_until`,
      [v.user_id],
    )).rows[0];
    return { userId: v.user_id, liveBannedUntil: u?.live_banned_until ?? null };
  });
}

// ---- Yayından alınan karelerin taranması ----
// İlk "açık" karede ceza verilmez: uygulamadan 3 sn sonra ikinci kare istenir; 2 dakika içinde ikinci açık kare gelirse
// ihlal yazılır. Tek bir yanlış alarm yayını kesmez. Açık giyim/şüpheli kare yalnız uyarı (puansız), 15 dakikada bir.
const CONFIRM_MS = 2 * 60e3;
const SUGGESTIVE_COOLDOWN_MS = 15 * 60e3;
const firstHit = new Map(); // userId -> zaman (ilk açık kare)
const lastWarn = new Map(); // userId -> zaman (son açık giyim uyarısı)
let scanWarned = false;
const prune = (m, ttl, now) => { if (m.size > 5000) for (const [k, t] of m) if (now - t > ttl) m.delete(k); };

/** Test: bellek durumunu sıfırlar. */
export function resetFrameStateForTest() { firstHit.clear(); lastWarn.clear(); }

/**
 * Bir kareyi tarar ve gerekirse ihlal uygular. Dönüş: { verdict, recheck?, action? }.
 * Kare hiçbir yerde saklanmaz.
 */
export async function screenLiveFrame({ userId, roomId, buf, now = Date.now() }) {
  let scores;
  try {
    scores = await scoreImage(buf);
  } catch (e) {
    // Tarayıcı yoksa / kare çözülemiyorsa yayın kesilmez; şikâyet + moderatör yolu çalışmaya devam eder.
    if (!scanWarned) { scanWarned = true; log.error('live_frame_scan_failed', { message: e.message }); }
    return { verdict: 'unavailable' };
  }
  const verdict = frameVerdict(scores);
  prune(firstHit, CONFIRM_MS, now);
  prune(lastWarn, SUGGESTIVE_COOLDOWN_MS, now);
  if (verdict === 'explicit') {
    const t = firstHit.get(userId);
    if (!t || now - t > CONFIRM_MS) {
      firstHit.set(userId, now);
      return { verdict, recheck: true };
    }
    firstHit.delete(userId);
    const v = await applyViolation({ userId, roomId, category: 'nudity', source: 'ai', scores });
    return { verdict, action: v.action };
  }
  firstHit.delete(userId);
  if (verdict === 'suggestive') {
    const t = lastWarn.get(userId);
    if (t && now - t < SUGGESTIVE_COOLDOWN_MS) return { verdict };
    lastWarn.set(userId, now);
    const v = await applyViolation({ userId, roomId, category: 'suggestive', source: 'ai', points: 0, scores });
    return { verdict, action: v.action };
  }
  return { verdict };
}
