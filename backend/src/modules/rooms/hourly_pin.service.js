import { query } from '../../infrastructure/database/database.js';

// Saatlik sıralama tablolarını yalnız okur (analytics modülüne bağımlılık yok: modül döngüsü oluşmasın).
/**
 * Son kapanan saatin 1. yayıncısı, saat kapandıktan sonra pinMinutes dakika boyunca (oda listesinde en üstte, "Saatlik 1").
 * Ödüller kapalıysa da çalışır (görüntü). Dönüş: { userId, until } ya da null.
 */
export async function hourlyPinnedHost(run = query) {
  const r = (await run(
    `SELECT hr.user_id, s.hour + INTERVAL '1 hour' + make_interval(mins => COALESCE((c.champion->>'pinMinutes')::int, 15)) AS until
       FROM hourly_rank_settlements s
       JOIN hourly_rank_results hr ON hr.hour = s.hour AND hr.kind = 'receivers' AND hr.rank = 1
       CROSS JOIN hourly_rank_config c
      WHERE s.hour = (SELECT MAX(hour) FROM hourly_rank_settlements)`,
  )).rows[0];
  if (!r || new Date(r.until) <= new Date()) return null;
  return { userId: r.user_id, until: new Date(r.until).toISOString() };
}
