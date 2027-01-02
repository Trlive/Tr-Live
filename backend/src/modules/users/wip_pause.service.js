// Hediye WIP, kişinin kendi aldığı üyeliği silmesin.
//
// user_wip'te kişi başına tek satır vardır. Daha yüksek bir WIP hediye edilince o satır değişir; daha düşük etkin üyeliğin kalan süresi
// user_wip_paused'a yazılır ve hediye bitince kaldığı yerden devam eder. Coin hareketi yoktur.
import { query, tx } from '../../infrastructure/database/database.js';
import { ghostNow, refreshGhost } from '../rooms/ghost.service.js';
import { announceUserChange } from './users.service.js';

// Dakikada bir bakılır; arada üyeliksiz an kalmasın (hareketli fotoğraf, gizlilik ayarları kapanmasın) diye biraz erken geçilir.
// Erken geçilen saniyeler üyeliğe eklenir.
const EARLY_SEC = 70;

/**
 * `level` seviyesi verilmeden önce (aynı transaction içinde) çağrılır: daha düşük etkin üyelik varsa kalan süresini saklar.
 * Dönüş: saklanan seviye ya da null.
 */
export async function pauseLowerWip(run, userId, level) {
  // Satın alma da kullanıcı satırını kilitler: aynı anda alınan paket bu işlemden önce ya da sonra görülür, arada kaybolmaz.
  await run(`SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE`, [userId]);
  const r = await run(
    `INSERT INTO user_wip_paused(user_id, level, seconds_left)
     SELECT user_id, level, CEIL(EXTRACT(EPOCH FROM expires_at - NOW()))::bigint FROM user_wip
      WHERE user_id = $1 AND is_active = TRUE AND expires_at > NOW() AND level < $2
     ON CONFLICT (user_id) DO UPDATE SET
       -- Zaten bekleyen süre varsa yüksek seviyeli olan kalır; aynı seviyeyse süreler toplanır.
       seconds_left = CASE WHEN EXCLUDED.level = user_wip_paused.level THEN user_wip_paused.seconds_left + EXCLUDED.seconds_left
                           WHEN EXCLUDED.level > user_wip_paused.level THEN EXCLUDED.seconds_left ELSE user_wip_paused.seconds_left END,
       level = GREATEST(EXCLUDED.level, user_wip_paused.level)
     RETURNING level`,
    [userId, level],
  );
  return r.rows[0]?.level ?? null;
}

const DUE = `w.user_id = p.user_id AND w.expires_at <= NOW() + INTERVAL '${EARLY_SEC} seconds'`;

/** Hediyesi biten kişilere bekleyen üyeliklerini geri verir. Dönüş: kişi sayısı. */
export async function restorePausedWip() {
  const due = (await query(`SELECT p.user_id FROM user_wip_paused p JOIN user_wip w ON ${DUE} LIMIT 500`)).rows;
  let n = 0;
  for (const { user_id: userId } of due) {
    const wasGhost = await ghostNow(userId);
    const done = await tx(async (c) => {
      await c.query(`SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE`, [userId]);
      const p = (await c.query(
        `DELETE FROM user_wip_paused p USING user_wip w WHERE p.user_id = $1 AND ${DUE} RETURNING p.level, p.seconds_left`, [userId],
      )).rows[0];
      if (!p) return false; // diğer sunucu önce davrandı ya da üyelik bu arada uzadı
      await c.query(
        `UPDATE user_wip SET level = $2, starts_at = NOW(), expires_at = GREATEST(expires_at, NOW()) + ($3::bigint * INTERVAL '1 second'), is_active = TRUE
          WHERE user_id = $1`, [userId, p.level, p.seconds_left],
      );
      return true;
    });
    if (!done) continue;
    n += 1;
    await refreshGhost(userId, wasGhost);
    announceUserChange(userId);
  }
  return n;
}

export function startWipRestoreTicker(wrap) {
  const t = setInterval(wrap(() => restorePausedWip().catch((e) => console.error('Bekleyen WIP üyelikleri:', e.message))), 60e3);
  t.unref?.();
  return t;
}
