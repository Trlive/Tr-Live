import { query, tx } from '../../infrastructure/database/database.js';
import { DAILY_TASKS, XP_PER_TASK, XP_PER_DAY, STREAK_DAYS, STREAK_COINS } from '../system/rewards_config.service.js';

const TODAY = `(NOW() AT TIME ZONE 'Europe/Istanbul')::date`;

// Bugün biten görevler (bu sunucuda görülenler): kullanıcı → görev adları. Biten görev aynı gün içinde geri açılmaz; bu yüzden
// yeniden sorulmaz. Eskiden günlük görevini bitiren kişinin her sohbet mesajı da bir işlem açıp kullanıcı satırını kilitliyordu.
const FINISHED_MAX = 50000;
let finished = { day: '', users: new Map() };
const istanbulDay = (now = Date.now()) => new Date(now + 3 * 3600e3).toISOString().slice(0, 10); // Türkiye yıl boyu UTC+3
const isFinished = (userId, key) => finished.day === istanbulDay() && finished.users.get(userId)?.has(key) === true;
function noteFinished(userId, key, day) {
  if (finished.day !== day) finished = { day, users: new Map() };
  const s = finished.users.get(userId) ?? new Set();
  s.add(key);
  finished.users.set(userId, s);
  if (finished.users.size > FINISHED_MAX) finished.users.delete(finished.users.keys().next().value);
}

/** Görev ilerletir. Hata verirse ana işlemi bozmaz. */
export async function noteTask(userId, key, n = 1) {
  const def = DAILY_TASKS[key];
  if (!def || !userId || isFinished(userId, key)) return;
  try {
    const finishedOn = await tx(async (c) => {
      await c.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [userId]);
      const cur = (await c.query(
        `SELECT t.day::text AS day, p.count, p.done FROM (SELECT ${TODAY} AS day) t
         LEFT JOIN daily_progress p ON p.user_id = $1 AND p.day = t.day AND p.task_key = $2`, [userId, key],
      )).rows[0];
      const day = cur.day;
      if (cur.done) return day;
      const count = Math.min(def.target, (cur.count ?? 0) + n);
      const done = count >= def.target;
      await c.query(
        `INSERT INTO daily_progress(user_id, day, task_key, count, done) VALUES($1,$2,$3,$4,$5)
         ON CONFLICT (user_id, day, task_key) DO UPDATE SET count = EXCLUDED.count, done = EXCLUDED.done`,
        [userId, day, key, count, done],
      );
      if (!done) return null;
      let xp = XP_PER_TASK;
      const doneCount = (await c.query(`SELECT COUNT(*)::int AS n FROM daily_progress WHERE user_id = $1 AND day = $2 AND done`, [userId, day])).rows[0].n;
      if (doneCount >= Object.keys(DAILY_TASKS).length) {
        const s = (await c.query(`SELECT streak, last_day, ($2::date - last_day) AS gap FROM daily_streak WHERE user_id = $1`, [userId, day])).rows[0];
        const streak = s && s.gap === 1 ? s.streak + 1 : 1;
        // v2.97: Görev serisi artık Coin vermez; tek günlük Coin ödülü "Günlük Giriş"tir (services/checkin.js).
        if (streak < STREAK_DAYS) xp += XP_PER_DAY;
        await c.query(
          `INSERT INTO daily_streak(user_id, streak, last_day) VALUES($1,$2,$3)
           ON CONFLICT (user_id) DO UPDATE SET streak = EXCLUDED.streak, last_day = EXCLUDED.last_day`,
          [userId, streak >= STREAK_DAYS ? 0 : streak, day],
        );
      }
      await c.query(`UPDATE users SET xp = xp + $2 WHERE id = $1`, [userId, xp]);
      return day;
    });
    if (finishedOn) noteFinished(userId, key, finishedOn);
  } catch (error) {
    console.error('Günlük görev hatası:', error.message);
  }
}

export async function dailyState(userId) {
  const day = (await query(`SELECT ${TODAY} AS d`)).rows[0].d;
  const prog = (await query(`SELECT task_key, count, done FROM daily_progress WHERE user_id = $1 AND day = $2`, [userId, day])).rows;
  const s = (await query(`SELECT streak, ($2::date - last_day) AS gap FROM daily_streak WHERE user_id = $1`, [userId, day])).rows[0];
  const xp = (await query(`SELECT xp FROM users WHERE id = $1`, [userId])).rows[0]?.xp ?? 0;
  // Dün tamamlandıysa seri sürer; bugün tamamlandıysa bugünü de içerir; daha eskiyse sıfırlanır.
  const streak = s && s.gap <= 1 ? s.streak : 0;
  return {
    xp: String(xp),
    streak,
    streakTarget: STREAK_DAYS,
    todayComplete: Boolean(s && s.gap === 0),
    streakCoins: STREAK_COINS,
    tasks: Object.entries(DAILY_TASKS).map(([key, d]) => {
      const p = prog.find((x) => x.task_key === key);
      return { key, label: d.label, target: d.target, count: p?.count ?? 0, done: Boolean(p?.done) };
    }),
  };
}
