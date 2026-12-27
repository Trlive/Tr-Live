import { query } from '../../infrastructure/database/database.js';
import { shortCache } from '../../shared/utils/load_guard.js';

// Geçen haftanın unvanları, YALNIZ GÖRÜNÜM için: Kral, Kraliçe (haftanın birincileri) ve Haftalık Yıldız (her yıldız hediyesinin
// birincisi). Kapanmış haftanın kaydını okur; sıralama hesaplamaz, ödül ya da Coin vermez. Unvan bir sonraki hafta kapanana kadar sürer.
const cache = shortCache(60e3, 2);

/** Map(kullanıcı kimliği → 'king' | 'queen' | 'star'). Birden çok unvanı olan kişide Kral / Kraliçe önce gelir. */
export const weeklyTitles = () => cache.get('titles', async () => {
  const rows = (await query(
    `SELECT w.kind, w.user_id FROM weekly_event_results w JOIN users u ON u.id = w.user_id AND u.account_status = 'active'
      WHERE w.rank = 1 AND w.kind <> 'couple'
        AND w.week_start = (date_trunc('week', NOW() AT TIME ZONE 'Europe/Istanbul') - INTERVAL '7 days') AT TIME ZONE 'Europe/Istanbul'`,
  )).rows;
  const out = new Map();
  for (const { kind, user_id: id } of rows) {
    if (kind === 'king' || kind === 'queen') out.set(id, kind);
    else if (!out.has(id)) out.set(id, 'star');
  }
  return out;
});

export const clearWeeklyTitles = () => cache.clear();
