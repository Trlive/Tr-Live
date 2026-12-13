// Ajans ↔ yayıncı uyuşmazlık kaydı (migration 148).
//
// Yalnız KAYIT ve TAKİP: yayıncı ya da ajans sahibi bildirir, yönetim inceler ve yazılı sonuçla kapatır. Hiçbir ticari
// kural, oran ya da otomatik para / ajans hareketi yoktur; gereken düzeltme mevcut yetkili uçlarla ayrıca yapılır.
//
// Kim bildirebilir (sunucuda doğrulanır; istemcinin gönderdiği rol/kimlik bilgisine güvenilmez):
//   * Yayıncı: şu anki ajansı ya da son RELATION_DAYS günde taraf olduğu bir transferin kaynak/hedef ajansı hakkında.
//   * Ajans SAHİBİ (asistan değil; transfer yanıtındaki kuralla aynı): ajansın şu anki yayıncısı ya da son RELATION_DAYS
//     günde ajansla transfer kaydı olan bir kullanıcı hakkında.
// Kötüye kullanım sınırı: aynı ajans + yayıncı + konu için tek açık kayıt (DB benzersiz indeksi) ve bildiren başına en çok
// MAX_OPEN_PER_OPENER açık kayıt.
import { query, tx } from '../../infrastructure/database/database.js';
import { fail, uuid, text } from '../../shared/errors/http.js';
import { notifyUser } from '../notifications/notify.service.js';

export const DISPUTE_TOPICS = ['transfer', 'earnings', 'contract', 'conduct', 'other'];
export const DISPUTE_STATUSES = ['open', 'in_review', 'resolved', 'rejected'];
export const RELATION_DAYS = 90;
export const MAX_OPEN_PER_OPENER = 5;

const TOPIC_TEXT = { transfer: 'transfer', earnings: 'kazanç / maaş', contract: 'sözleşme', conduct: 'davranış', other: 'diğer' };
const OPEN = ['open', 'in_review'];
// Geçerli durum geçişleri: kapanan kayıt yeniden açılmaz.
const NEXT = { open: ['in_review', 'resolved', 'rejected'], in_review: ['resolved', 'rejected'], resolved: [], rejected: [] };

const SELECT = `SELECT d.*, a.name AS agency_name, a.owner_id AS agency_owner_id,
    u.username, u.display_name, u.avatar_url, u.public_id,
    ob.username AS opener_username, ob.display_name AS opener_display_name
  FROM agency_disputes d JOIN agencies a ON a.id = d.agency_id JOIN users u ON u.id = d.user_id
  JOIN users ob ON ob.id = d.opened_by`;

export function disputeJson(d, { staff = false } = {}) {
  return {
    id: d.id, topic: d.topic, status: d.status, body: d.body, resolution: d.resolution ?? null,
    openerSide: d.opener_side, transferId: d.transfer_id ?? null,
    createdAt: d.created_at, updatedAt: d.updated_at, decidedAt: d.decided_at ?? null,
    agency: { id: d.agency_id, name: d.agency_name },
    user: { id: d.user_id, username: d.username, displayName: d.display_name, avatarUrl: d.avatar_url, publicId: d.public_id ?? undefined },
    ...(staff ? { openedBy: { id: d.opened_by, username: d.opener_username, displayName: d.opener_display_name } } : {}),
  };
}

/** Yayıncı ile ajans arasında bildirime yetecek bir ilişki var mı (şu anki üyelik ya da yakın tarihli transfer). */
async function related(c, agencyId, userId, transferId) {
  if (transferId) {
    const t = (await c.query(
      `SELECT 1 FROM agency_transfers WHERE id = $1 AND user_id = $2 AND (from_agency_id = $3 OR to_agency_id = $3)
         AND created_at > NOW() - ($4::int * INTERVAL '1 day')`, [transferId, userId, agencyId, RELATION_DAYS],
    )).rowCount;
    if (!t) throw fail('Bu transfer kaydı bu ajans ve yayıncıyla ilgili değil ya da çok eski.', 403);
    return true;
  }
  const member = (await c.query(`SELECT 1 FROM broadcasters WHERE user_id = $1 AND agency_id = $2`, [userId, agencyId])).rowCount;
  if (member) return true;
  const recent = (await c.query(
    `SELECT 1 FROM agency_transfers WHERE user_id = $1 AND (from_agency_id = $2 OR to_agency_id = $2)
       AND created_at > NOW() - ($3::int * INTERVAL '1 day') LIMIT 1`, [userId, agencyId, RELATION_DAYS],
  )).rowCount;
  return recent > 0;
}

/**
 * Uyuşmazlık bildirir. `actor` oturumdaki kullanıcıdır (req.user). Yayıncı tarafı için userId verilmez ya da kendisidir;
 * ajans tarafı için userId zorunludur ve actor ajansın sahibi olmalıdır.
 */
export async function openDispute(actor, input) {
  const agencyId = uuid(input?.agencyId, 'Ajans');
  const topic = String(input?.topic ?? '');
  if (!DISPUTE_TOPICS.includes(topic)) throw fail('Konu geçersiz.', 400);
  const body = text(input?.body, 'Açıklama', { min: 10, max: 1000 });
  const transferId = input?.transferId ? uuid(input.transferId, 'Transfer') : null;
  const target = input?.userId ? uuid(input.userId, 'Yayıncı') : actor.id;
  const out = await tx(async (c) => {
    const a = (await c.query(`SELECT id, name, owner_id FROM agencies WHERE id = $1`, [agencyId])).rows[0];
    if (!a) throw fail('Ajans bulunamadı.', 404);
    let side;
    if (target === actor.id) {
      if (a.owner_id === actor.id) throw fail('Kendi ajansınız hakkında yayıncı olarak bildirim açamazsınız.', 400);
      side = 'broadcaster';
    } else {
      if (a.owner_id !== actor.id) throw fail('Yayıncı hakkında yalnızca ajans sahibi bildirim açabilir.', 403);
      side = 'agency';
    }
    if (!(await related(c, agencyId, target, transferId))) {
      throw fail('Bu ajans ile yayıncı arasında güncel bir üyelik ya da son 90 günde transfer kaydı yok.', 403);
    }
    // Bildiren başına sınır: aynı bildirenin eşzamanlı istekleri işlem kilidiyle sıraya alınır (kullanıcı satırı
    // kilitlenmez; bakiye işlemleriyle çakışmaz).
    await c.query(`SELECT pg_advisory_xact_lock(hashtextextended('agency_dispute:' || $1::text, 0))`, [actor.id]);
    const n = (await c.query(`SELECT COUNT(*)::int AS n FROM agency_disputes WHERE opened_by = $1 AND status = ANY($2::text[])`, [actor.id, OPEN])).rows[0].n;
    if (n >= MAX_OPEN_PER_OPENER) throw fail(`Aynı anda en çok ${MAX_OPEN_PER_OPENER} açık bildiriminiz olabilir.`, 429);
    let d;
    try {
      await c.query('SAVEPOINT dispute_insert');
      d = (await c.query(
        `INSERT INTO agency_disputes(agency_id, user_id, opened_by, opener_side, topic, transfer_id, body)
         VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [agencyId, target, actor.id, side, topic, transferId, body],
      )).rows[0];
    } catch (error) {
      if (error.code === '23505') throw fail('Bu konuda zaten açık bir bildirim var; sonuçlanmasını bekleyin.', 409);
      throw error;
    }
    await c.query(`INSERT INTO agency_dispute_events(dispute_id, actor_id, action, note) VALUES($1,$2,'opened',NULL)`, [d.id, actor.id]);
    return { d, a, side };
  });
  // Karşı tarafa bilgi (asıl işlemi bozmaz).
  try {
    const other = out.side === 'broadcaster' ? out.a.owner_id : target;
    await notifyUser(other, 'agency_dispute', 'Platforma uyuşmazlık bildirildi',
      `"${out.a.name}" ile ilgili bir ${TOPIC_TEXT[topic]} uyuşmazlığı platform incelemesine alındı.`, { disputeId: out.d.id });
  } catch (error) {
    console.error('[ajans] uyuşmazlık bildirimi:', error.message);
  }
  return out.d.id;
}

/** Kullanıcının taraf olduğu kayıtlar: yayıncı olarak ya da sahibi olduğu ajanslar adına. */
export async function listMine(userId) {
  const r = await query(
    `${SELECT} WHERE d.user_id = $1 OR a.owner_id = $1 ORDER BY d.created_at DESC LIMIT 50`, [userId],
  );
  return r.rows.map((d) => disputeJson(d));
}

export async function adminList(status) {
  const st = status ?? 'active';
  let list;
  if (st === 'active') list = OPEN;
  else if (st === 'all') list = null;
  else if (DISPUTE_STATUSES.includes(st)) list = [st];
  else throw fail('Durum geçersiz.', 400);
  const rows = (await query(
    `${SELECT} WHERE ($1::text[] IS NULL OR d.status = ANY($1::text[]))
     ORDER BY (d.status = 'open') DESC, d.created_at DESC LIMIT 200`, [list],
  )).rows;
  const ids = rows.map((d) => d.id);
  const ev = ids.length ? (await query(
    `SELECT e.dispute_id, e.action, e.note, e.created_at, u.username FROM agency_dispute_events e
     LEFT JOIN users u ON u.id = e.actor_id WHERE e.dispute_id = ANY($1::uuid[]) ORDER BY e.id`, [ids],
  )).rows : [];
  return rows.map((d) => ({
    ...disputeJson(d, { staff: true }),
    history: ev.filter((e) => e.dispute_id === d.id).map((e) => ({ action: e.action, note: e.note, at: e.created_at, by: e.username ?? null })),
  }));
}

/** Yönetim kararı: incelemeye al, çözüldü ya da yersiz. Kapanışta yazılı sonuç zorunludur. */
export async function adminDecide(adminId, idRaw, input) {
  const id = uuid(idRaw, 'Bildirim');
  const status = String(input?.status ?? '');
  if (!['in_review', 'resolved', 'rejected'].includes(status)) throw fail('Durum geçersiz.', 400);
  const closing = status !== 'in_review';
  const note = closing ? text(input?.resolution, 'Sonuç', { min: 3, max: 1000 }) : text(input?.resolution, 'Not', { max: 1000 });
  const r = await tx(async (c) => {
    const d = (await c.query(`SELECT d.*, a.owner_id, a.name AS agency_name FROM agency_disputes d JOIN agencies a ON a.id = d.agency_id WHERE d.id = $1 FOR UPDATE OF d`, [id])).rows[0];
    if (!d) throw fail('Bildirim bulunamadı.', 404);
    if (!NEXT[d.status].includes(status)) throw fail('Bu bildirim bu duruma alınamaz.', 409);
    await c.query(
      `UPDATE agency_disputes SET status = $2, updated_at = NOW(),
         resolution = CASE WHEN $3 THEN $4 ELSE resolution END,
         decided_by = CASE WHEN $3 THEN $5::uuid ELSE decided_by END,
         decided_at = CASE WHEN $3 THEN NOW() ELSE decided_at END
       WHERE id = $1`, [id, status, closing, note, adminId],
    );
    await c.query(`INSERT INTO agency_dispute_events(dispute_id, actor_id, action, note) VALUES($1,$2,$3,$4)`, [id, adminId, status, note ?? null]);
    // Personel denetim kaydı (transfer kararıyla aynı tablo; users modülüne bağımlılık eklememek için doğrudan yazılır).
    await c.query(
      `INSERT INTO financial_audit_logs(admin_id, user_id, action, reference_type, reference_id, metadata)
       VALUES($1,$2,'agency_dispute_decide','agency_dispute',$3,$4)`,
      [adminId, d.user_id, id, JSON.stringify({ agencyId: d.agency_id, from: d.status, to: status })],
    );
    return d;
  });
  if (closing) {
    const title = status === 'resolved' ? 'Uyuşmazlık sonuçlandı' : 'Uyuşmazlık kapatıldı';
    for (const uid of new Set([r.user_id, r.owner_id])) {
      try {
        await notifyUser(uid, 'agency_dispute', title, `"${r.agency_name}" ile ilgili bildirim: ${note}`, { disputeId: id });
      } catch (error) {
        console.error('[ajans] uyuşmazlık sonuç bildirimi:', error.message);
      }
    }
  }
  return { ok: true, status };
}

export async function activeDisputeCount() {
  return (await query(`SELECT COUNT(*)::int AS n FROM agency_disputes WHERE status = 'open'`)).rows[0].n;
}
