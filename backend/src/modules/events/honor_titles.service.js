import { query } from '../../infrastructure/database/database.js';
import { shortCache } from '../../shared/utils/load_guard.js';

// Onur unvanları (YALNIZ GÖRÜNÜM): kapanmış saatin ve geçen haftanın sonuç kayıtlarını okur; sıralama hesaplamaz, ödül ya da Coin vermez.
//  hourly1-3   son kapanan saatin ilk 3 görüntülü yayıncısı   → sonraki saatin sonucuna kadar
//  king, queen geçen haftanın Kralı / Kraliçesi               → bu hafta kapanana kadar
//  star        geçen haftanın yıldız hediyelerinin birincileri → bu hafta kapanana kadar
//  cp1-3       geçen haftanın ilk 3 çifti (iki eş de; CP ilişkisi sürüyorsa) → bu hafta kapanana kadar
// Dizilim = gösterim önceliği (kapakta ilk sıradaki öndedir).
export const HONOR_CODES = ['hourly1', 'king', 'queen', 'cp1', 'hourly2', 'hourly3', 'star', 'cp2', 'cp3'];

const cache = shortCache(30e3, 2);
const load = () => cache.get('all', async () => {
  const rows = (await query(
    `WITH hafta AS (SELECT date_trunc('week', NOW() AT TIME ZONE 'Europe/Istanbul') AS bu),
     son AS (SELECT w.* FROM weekly_event_results w, hafta WHERE w.week_start = (hafta.bu - INTERVAL '7 days') AT TIME ZONE 'Europe/Istanbul'),
     kazanan AS (
       SELECT hr.user_id, 'hourly' || hr.rank AS code, hr.hour + INTERVAL '2 hours' AS until
         FROM hourly_rank_results hr
        WHERE hr.hour = (SELECT MAX(hour) FROM hourly_rank_settlements) AND hr.kind = 'receivers' AND hr.rank <= 3
       UNION
       SELECT son.user_id, CASE WHEN son.kind IN ('king', 'queen') THEN son.kind ELSE 'star' END, (hafta.bu + INTERVAL '7 days') AT TIME ZONE 'Europe/Istanbul'
         FROM son, hafta WHERE son.kind <> 'couple' AND son.rank = 1
       UNION
       SELECT es.id, 'cp' || son.rank, (hafta.bu + INTERVAL '7 days') AT TIME ZONE 'Europe/Istanbul'
         FROM son CROSS JOIN hafta
         JOIN cp_pairs p ON p.user_a = LEAST(son.user_id, son.partner_id) AND p.user_b = GREATEST(son.user_id, son.partner_id) AND p.relation = 'cp'
         CROSS JOIN LATERAL (VALUES (son.user_id), (son.partner_id)) AS es(id)
        WHERE son.kind = 'couple' AND son.rank <= 3)
     SELECT k.user_id, k.code, k.until FROM kazanan k JOIN users u ON u.id = k.user_id AND u.account_status = 'active'`,
  )).rows;
  const out = new Map();
  for (const r of rows) {
    if (!HONOR_CODES.includes(r.code)) continue;
    out.set(r.user_id, [...(out.get(r.user_id) ?? []), { code: r.code, until: new Date(r.until).toISOString() }]);
  }
  for (const list of out.values()) list.sort((a, b) => HONOR_CODES.indexOf(a.code) - HONOR_CODES.indexOf(b.code));
  return out;
});

/** Kişinin süren unvanları [{ code, until }], önce en önemlisi. Gizli kullanıcıyı ÇAĞIRAN eler (bkz. profil, kart, oda listesi). */
export async function honorTitlesOf(userId) {
  const now = Date.now();
  return ((await load()).get(userId) ?? []).filter((t) => new Date(t.until).getTime() > now);
}

/** Oda listesi: kapakta gösterilecek unvanlar. Saatlik unvan yalnız görüntülü odaya yazılır (sıralama görüntülü yayınlarındır). */
export async function roomHonors(ownerId, roomType) {
  const list = await honorTitlesOf(ownerId);
  return roomType === 'video' ? list : list.filter((t) => !t.code.startsWith('hourly'));
}

export const clearHonorTitles = () => cache.clear();
