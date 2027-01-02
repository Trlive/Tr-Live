import { query } from '../../infrastructure/database/database.js';

// Saatlik sıralama tablolarını yalnız okur (analytics modülüne bağımlılık yok: modül döngüsü oluşmasın).
/**
 * Son kapanan saatin ilk 3 yayıncısı ve oda listesindeki işaretleri:
 *  - 1.: saat kapandıktan sonra pinMinutes dakika boyunca listenin en üstünde ("Saatlik 1")
 *  - 2. ve 3.: "Saatlik 2" / "Saatlik 3" oda etiketi, bir sonraki saatin sonucuna kadar
 * Ödüller kapalıysa da çalışır (görüntü). Dönüş: Map(kullanıcı kimliği → { rank, until }); süresi geçen girmez.
 */
export async function hourlyTopHosts(run = query) {
  const rows = (await run(
    `SELECT hr.user_id, hr.rank, s.hour + INTERVAL '1 hour' + CASE WHEN hr.rank = 1
              THEN make_interval(mins => COALESCE((c.champion->>'pinMinutes')::int, 15)) ELSE INTERVAL '1 hour' END AS until
       FROM hourly_rank_settlements s
       JOIN hourly_rank_results hr ON hr.hour = s.hour AND hr.kind = 'receivers' AND hr.rank <= 3
       CROSS JOIN hourly_rank_config c
      WHERE s.hour = (SELECT MAX(hour) FROM hourly_rank_settlements)`,
  )).rows;
  const now = new Date();
  return new Map(rows.filter((r) => new Date(r.until) > now).map((r) => [r.user_id, { rank: r.rank, until: new Date(r.until).toISOString() }]));
}
