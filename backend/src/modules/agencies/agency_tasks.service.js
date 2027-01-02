// "Yeni Yayıncı Alımı" görevi (Ajans Merkezi → Görev Merkezi).
//
//  - Dönemde (ayda) bir kez: bu dönem ajansa ilk kez katılan GEÇERLİ yayıncı sayısı hedefe ulaşınca ajans sahibi ödülü alır.
//  - Geçerli yayıncı: onaylı, telefonu doğrulanmış, ajans sahibinin kendisi olmayan kişi. Ajanstan ayrılıp dönen kişi yeniden sayılmaz.
//  - Ödül süreli süs eşyasıdır (çerçeve + giriş efekti). Coin ve para içermez.
import { query, tx } from '../../infrastructure/database/database.js';
import { fail } from '../../shared/errors/http.js';
import { grantStoreItem } from '../rooms/rocket.service.js';

export const RECRUIT_TARGET = 1;
const REWARD_DAYS = 7;
const REWARD_ITEMS = ['style:frame_crescent', 'style:entry_crescent'];

const rewardItems = async (run = query) => (await run(
  `SELECT id, name, category, image_url, ref_id FROM store_items WHERE image_url = ANY($1::text[]) AND is_active = TRUE ORDER BY array_position($1::text[], image_url)`,
  [REWARD_ITEMS],
)).rows;

/** Dönem başından beri ajansa ilk kez katılan geçerli yayıncı sayısı. */
async function validNewHosts(agency, since, run = query) {
  return (await run(
    `SELECT COUNT(*)::int AS n FROM broadcasters b JOIN users u ON u.id = b.user_id
      WHERE b.agency_id = $1 AND b.user_id <> $2 AND b.status = 'approved' AND b.joined_agency_at >= $3 AND u.phone_verified_at IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM agency_transfers t WHERE t.user_id = b.user_id AND t.to_agency_id = b.agency_id AND t.status = 'approved' AND t.decided_at < $3)`,
    [agency.id, agency.owner_id, since],
  )).rows[0].n;
}

/** Görevin durumu: değer, hedef, ödül eşyaları, alınabilir mi. */
export async function recruitTask(agency, period) {
  const value = await validNewHosts(agency, period.start);
  const claimed = (await query(
    `SELECT 1 FROM agency_task_rewards WHERE agency_id = $1 AND period_key = $2 AND task = 'new_hosts'`, [agency.id, period.key],
  )).rowCount > 0;
  const items = await rewardItems();
  return {
    key: 'new_hosts', title: 'Bu ay yeni yayıncı', value, target: RECRUIT_TARGET,
    reward: items.length
      ? { days: REWARD_DAYS, items: items.map((i) => ({ name: i.name, category: i.category })), claimed, ready: !claimed && value >= RECRUIT_TARGET }
      : null,
  };
}

/** Ödülü alır (yalnız ajans sahibi). */
export async function claimRecruitReward(agency, period) {
  return tx(async (c) => {
    const run = (t, p) => c.query(t, p);
    await run(`SELECT 1 FROM agencies WHERE id = $1 FOR UPDATE`, [agency.id]); // iki kez basılırsa ikincisi burada bekler
    if (await validNewHosts(agency, period.start, run) < RECRUIT_TARGET) throw fail('Görev henüz tamamlanmadı.', 409);
    const items = await rewardItems(run);
    if (!items.length) throw fail('Ödül şu an hazır değil.', 409);
    const ins = await run(
      `INSERT INTO agency_task_rewards(agency_id, period_key, task, user_id, items, days) VALUES($1,$2,'new_hosts',$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id`,
      [agency.id, period.key, agency.owner_id, JSON.stringify(items.map((i) => ({ id: i.id, name: i.name, category: i.category }))), REWARD_DAYS],
    );
    if (!ins.rowCount) throw fail('Bu ayın ödülünü aldınız.', 409);
    for (const item of items) await grantStoreItem(run, agency.owner_id, item, REWARD_DAYS, 'Ajans görevi');
    return { days: REWARD_DAYS, items: items.map((i) => i.name) };
  });
}
