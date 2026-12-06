import { decideRemoval } from './activity_archive.rules.js';

/**
 * Koşula uyan etkinlikleri kaldırır: mali kaydı (sipariş/tur) olanı ARŞİVLER (enabled=false, archived_at), olmayanı siler.
 * c: işlemdeki bağlantı. Dönüş: { deleted, archived }. Mali kayıtlar hiçbir koşulda silinmez (migration 131: bağ RESTRICT).
 */
export async function removeOrArchiveActivities(c, whereSql, params = []) {
  const rows = (await c.query(`SELECT id FROM activity_items WHERE ${whereSql}`, params)).rows;
  const out = { deleted: 0, archived: 0 };
  for (const { id } of rows) {
    const f = (await c.query(
      `SELECT EXISTS (SELECT 1 FROM activity_orders WHERE activity_id = $1) AS orders,
              EXISTS (SELECT 1 FROM activity_rounds WHERE activity_id = $1) AS rounds`, [id],
    )).rows[0];
    if (decideRemoval({ hasOrders: f.orders, hasRounds: f.rounds }) === 'archive') {
      await c.query(`UPDATE activity_items SET enabled = FALSE, archived_at = COALESCE(archived_at, NOW()), updated_at = NOW() WHERE id = $1`, [id]);
      out.archived += 1;
    } else {
      await c.query(`DELETE FROM activity_items WHERE id = $1`, [id]);
      out.deleted += 1;
    }
  }
  return out;
}
