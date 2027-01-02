import { Router } from 'express';
import { query } from '../../infrastructure/database/database.js';
import { requireSuperAdmin } from '../../middleware/authentication/auth.js';
import { auditStaff } from '../users/staff_audit.service.js';
import { fail, text } from '../../shared/errors/http.js';
import { CUSTOM_EMOJI_MAX, clearCustomEmojis, emojiImage, listForPanel } from '../emoji/emoji.service.js';

// Yönetim paneli → Emojiler (/api/admin/mic-emojis). Personel denetimi admin.routes.js'te, buradaki uçlar yalnız yöneticiye açıktır.
export const router = Router();

const int = (v, name, min, max) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw fail(`${name} ${min} ile ${max} arasında olmalı.`);
  return n;
};
const idOf = (req) => int(req.params.id, 'Emoji numarası', 1001, 2147483647);
const audit = (req, action, data) => auditStaff({ query }, req.user.id, null, action, data);

router.get('/mic-emojis', requireSuperAdmin, async (_req, res) => res.json({ emojis: await listForPanel(), max: CUSTOM_EMOJI_MAX }));

router.post('/mic-emojis', requireSuperAdmin, async (req, res) => {
  const name = text(req.body?.name, 'Ad', { min: 1, max: 40, required: true });
  const url = await emojiImage(req.body?.imageUrl);
  const minWip = int(req.body?.minWip ?? 0, 'WIP seviyesi', 0, 11);
  const r = await query(
    `INSERT INTO mic_emojis(name, image_url, min_wip, sort_order, created_by)
     SELECT $1, $2, $3, COALESCE(MAX(sort_order), 0) + 1, $4 FROM mic_emojis WHERE deleted_at IS NULL HAVING COUNT(*) < $5 RETURNING id`,
    [name, url, minWip, req.user.id, CUSTOM_EMOJI_MAX]);
  if (!r.rowCount) throw fail(`En fazla ${CUSTOM_EMOJI_MAX} özel emoji olabilir. Önce kullanılmayanları silin.`, 409);
  clearCustomEmojis();
  await audit(req, 'mic_emoji_add', { id: r.rows[0].id, name, minWip });
  res.status(201).json({ id: r.rows[0].id });
});

router.patch('/mic-emojis/:id', requireSuperAdmin, async (req, res) => {
  const id = idOf(req);
  const b = req.body ?? {};
  const set = {};
  if (b.name !== undefined) set.name = text(b.name, 'Ad', { min: 1, max: 40, required: true });
  if (b.imageUrl !== undefined) set.image_url = await emojiImage(b.imageUrl);
  if (b.minWip !== undefined) set.min_wip = int(b.minWip, 'WIP seviyesi', 0, 11);
  if (b.sortOrder !== undefined) set.sort_order = int(b.sortOrder, 'Sıra', 0, 100000);
  if (b.isActive !== undefined) {
    if (typeof b.isActive !== 'boolean') throw fail('isActive true/false olmalı.');
    set.is_active = b.isActive;
  }
  const keys = Object.keys(set);
  if (!keys.length) throw fail('Değişiklik gönderilmedi.');
  const r = await query(
    `UPDATE mic_emojis SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = NOW() WHERE id = $1 AND deleted_at IS NULL RETURNING id`,
    [id, ...keys.map((k) => set[k])]);
  if (!r.rowCount) throw fail('Emoji bulunamadı.', 404);
  clearCustomEmojis();
  await audit(req, 'mic_emoji_edit', { id, ...set });
  res.json({ ok: true });
});

router.delete('/mic-emojis/:id', requireSuperAdmin, async (req, res) => {
  const id = idOf(req);
  const r = await query(`UPDATE mic_emojis SET deleted_at = NOW(), is_active = FALSE, updated_at = NOW() WHERE id = $1 AND deleted_at IS NULL RETURNING name`, [id]);
  if (!r.rowCount) throw fail('Emoji bulunamadı.', 404);
  clearCustomEmojis();
  await audit(req, 'mic_emoji_delete', { id, name: r.rows[0].name });
  res.json({ ok: true });
});
