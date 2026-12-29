// Taranamadığı için incelemeye düşen fotoğrafları arka planda yeniden tarar: temiz çıkan kendiliğinden yayına girer, çıplaklık
// şüphesi olan puanıyla birlikte yetkiliyi bekler. Eski kuralla (yalnız "açık giyim") bekleyenler de yeni kurala göre taranır.
import { query, tx } from '../../infrastructure/database/database.js';
import { nonOverlapping } from '../../infrastructure/queue/ticker.js';
import { log } from '../../infrastructure/observability/log.js';
import { r2Config } from '../../infrastructure/storage/storage.js';
import { getConfig } from '../system/app_config.service.js';
import { readMediaBytes } from './media_bytes.service.js';
import { forgetMedia } from './images.service.js';
import { scanImage, scannerSelfTest, verdictFor, worstFrame } from './image_moderation.service.js';

const BATCH = 20;
const FIRST_MS = 20 * 1000;
const TICK_MS = 60 * 1000;

const DUE = `m.verdict = 'pending' AND m.scan_next <= NOW() AND (m.reason = 'scan_failed'
  OR (COALESCE((m.scores->>'porn')::float8, 1) < 0.35 AND COALESCE((m.scores->>'hentai')::float8, 1) < 0.45
      AND (m.scores->>'porn')::float8 + (m.scores->>'hentai')::float8 < 0.5))`;

/** Sırası gelen fotoğrafları tarar. Dönen: { approved, waiting, failed }. */
export async function rescanPending(limit = BATCH) {
  const out = { approved: 0, waiting: 0, failed: 0 };
  const rows = (await query(
    `SELECT m.id AS review_id, f.id, f.ext, f.mime, f.size_bytes, f.data, f.storage_key
       FROM image_moderation m JOIN media_files f ON f.id = m.media_id
      WHERE ${DUE} ORDER BY m.scan_next, m.id LIMIT $1`, [limit])).rows;
  if (!rows.length) return out;
  const cfg = r2Config(await getConfig());
  for (const row of rows) {
    let scores;
    try {
      scores = await scanImage(await readMediaBytes(row, cfg));
    } catch (e) {
      if (e?.status || e?.code === 'ENOENT') return out; // sıra dolu ya da ffmpeg yok: sonraki turda
      out.failed += 1;
      // Aralık giderek açılır (2 dk … 6 saat): bozuk bir dosya sunucuyu yormaz, düzelen tarayıcı da beklemede kalmaz.
      await query(
        `UPDATE image_moderation SET scan_tries = scan_tries + 1, scan_error = $2,
                scan_next = NOW() + LEAST(INTERVAL '6 hours', INTERVAL '1 minute' * POWER(2, LEAST(scan_tries + 1, 9)))
          WHERE id = $1 AND verdict = 'pending'`,
        [row.review_id, String(e?.message ?? e).replace(/\s+/g, ' ').trim().slice(0, 200)]);
      continue;
    }
    const worst = JSON.stringify(worstFrame(scores));
    if (verdictFor(scores) !== 'ok') {
      out.waiting += 1;
      await query(
        `UPDATE image_moderation SET scores = $2, reason = 'model', scan_error = NULL, scan_tries = scan_tries + 1, scan_next = 'infinity'
          WHERE id = $1 AND verdict = 'pending'`, [row.review_id, worst]);
      continue;
    }
    const done = await tx(async (c) => {
      const u = await c.query(
        `UPDATE image_moderation SET verdict = 'approved', scores = $2, reason = 'auto', scan_error = NULL, reviewed_at = NOW()
          WHERE id = $1 AND verdict = 'pending' RETURNING id`, [row.review_id, worst]);
      if (!u.rowCount) return false; // bu sırada yetkili karar vermiş
      await c.query(`UPDATE media_files SET meta = meta - 'mod' WHERE id = $1`, [row.id]);
      return true;
    });
    if (done) { forgetMedia(row.id); out.approved += 1; }
  }
  return out;
}

export function startImageRescanTicker() {
  const run = nonOverlapping(async () => {
    try {
      const r = await rescanPending();
      if (r.approved || r.waiting || r.failed) log.info('image_rescan', r);
    } catch (e) { log.warn('image_rescan_failed', { error: e.message }); }
  });
  // Önce tarayıcı denenir (model de belleğe alınır), ardından bekleyenler.
  const first = setTimeout(() => scannerSelfTest().then(run, run), FIRST_MS);
  first.unref();
  return setInterval(run, TICK_MS);
}
