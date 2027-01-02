import { query, tx } from '../../infrastructure/database/database.js';
import { hub } from '../../infrastructure/websocket/realtime.js';
import { nonOverlapping } from '../../infrastructure/queue/ticker.js';
import { shortCache } from '../../shared/utils/load_guard.js';
import { publicUser } from '../../shared/utils/views.js';
import { reservedCardError } from '../../shared/utils/winner_cards.js';
import { loadPublicRows, wearPrize, announceUserChange } from '../users/users.service.js';
import { notifyRoomGif } from '../rooms/room_cover.service.js';

// Saatlik sıralama: yayıncı (hediye ALAN) ve destekçi (hediye GÖNDEREN).
//
// Kurallar (günlük/haftalık sıralamayla aynı):
//  - Puan = hediye değeri: COALESCE(diamond_amount, coin_amount). Şanslı hediyede alıcı payı sayılır.
//  - Yayıncı sıralaması yalnız GÖRÜNTÜLÜ odalardaki hediyeleri sayar (sahibin kararı, 28.12.2026); destekçi sıralaması bütün
//    odaları sayar.
//  - Kendine gönderilen hediye sayılmaz. Banlı / silinmiş hesap ödül almaz.
//  - gift_transactions yalnız eklenir (güncelleme/silme yok), bu yüzden kapanmış saatin sonucu finans kaydıyla
//    birebir aynıdır ve sonradan değişmez.
// Saat sınırları UTC'dir (Türkiye UTC+3, tam saat farkı olduğu için saat başları aynıdır); uygulama yerel saatle gösterir.
// Ödüller (sahibin kararı, migration 160 ve 174; rozet ödülü kaldırıldı): (seçilirse) katalogdan süreli kademe eşyası, ayrıca:
//  - 1. yayıncı ve ilk N destekçi: şampiyon seti (profil ve yayın çerçevesi + sohbet balonu; kadın: pembe, diğer: mavi)
//  - Yayıncı ödüllerinin hepsi (set, kartlar, kademe eşyası) hostHours sürer: 1 saat, yani sonraki saatin sonucuna
//    kadar (sahibin kararı, 28.12.2026). Destekçi setinin süresi rewardHours'tur (1 gün).
//  - 1. yayıncı: ayrıca özel oda kartı ve profil kartı; odası 15 dk oda listesinin en üstünde ("Saatlik 1")
//  - 2. ve 3. yayıncı: oda listesinde "Saatlik 2" / "Saatlik 3" etiketi, sonraki sonuca kadar (rooms/hourly_pin.service.js)
//  - 1. yayıncı ve 1. destekçi: saatlik toplamı coinMinTotal ve üzeriyse coinAmount Coin ('event_reward' cüzdan kaydı)
// Coin ödülü ayarını yalnız işletme sahibi değiştirir (uygulama + veritabanı tetikleyicisi, migration 160).

export const HOURLY_KINDS = ['receivers', 'senders'];
export const KIND_TITLES = { receivers: 'Saatin Yayıncısı', senders: 'Saatin Destekçisi' };
export const TOP_N = 10;
const HOUR_MS = 3600e3;
const AMOUNT = 'COALESCE(gt.diamond_amount, gt.coin_amount)';
// Oda kapanınca satırı silinmez (is_active = FALSE), bu yüzden kapanmış odanın hediyesi de doğru sayılır.
const VIDEO_ONLY = { receivers: ` JOIN rooms gr ON gr.id = gt.room_id AND gr.room_type = 'video'`, senders: '' };

// Yönetimin ödül olarak seçebileceği eşya türleri (hepsi süreli kozmetik).
export const HOURLY_ITEM_KINDS = {
  frame: 'Profil çerçevesi', live_frame: 'Yayın çerçevesi', entrance_effect: 'Giriş efekti', vehicle: 'Araç', chat_bubble: 'Sohbet balonu',
  mic_wave: 'Mikrofon dalgası', mini_card: 'Profil kartı', room_card: 'Oda kartı', room_cover: 'Hareketli oda profili',
};
export const DEFAULT_TIERS = [
  { from: 1, to: 1, items: [] },
  { from: 2, to: 3, items: [] },
  { from: 4, to: 10, items: [] },
];

export const DEFAULT_CHAMPION = { pinMinutes: 15, hostHours: 1, rewardHours: 24, supporterRanks: 3, coinAmount: 0, coinMinTotal: 1000000 };
// Kodla çizilen şampiyon eşyaları (migration 160 ve 170; image_url = 'style:<anahtar>').
const CHAMPION_SET = {
  female: { frame: 'style:frame_champ_pink', chat_bubble: 'style:bubble_champ_pink', mini_card: 'style:card_aurora', live_frame: 'style:live_pink', room_card: 'style:room_hourly' },
  other: { frame: 'style:frame_champ_blue', chat_bubble: 'style:bubble_champ_blue', mini_card: 'style:card_royal', live_frame: 'style:live_blue', room_card: 'style:room_hourly' },
};

export const hourStart = (d = new Date()) => new Date(Math.floor(d.getTime() / HOUR_MS) * HOUR_MS);

/** Bir saatin [başlangıç, bitiş) aralığındaki ilk N (canlı liste ve kapanış aynı sorguyu kullanır). */
export async function hourlyRanking(kind, start, end, { limit = TOP_N, run = query } = {}) {
  if (!HOURLY_KINDS.includes(kind)) throw new Error('Geçersiz tür');
  const col = kind === 'senders' ? 'sender_id' : 'receiver_id';
  // Eşit puanda önce ulaşan öne geçer (son hediyesinin zamanı daha erken olan): sıralama her çağrıda aynı çıkar.
  return (await run(
    `SELECT gt.${col} AS user_id, SUM(${AMOUNT})::bigint AS total, MAX(gt.created_at) AS last_at
       FROM gift_transactions gt JOIN users u ON u.id = gt.${col} AND u.account_status = 'active'${VIDEO_ONLY[kind]}
      WHERE gt.sender_id <> gt.receiver_id AND gt.created_at >= $1 AND gt.created_at < $2
      GROUP BY gt.${col} HAVING SUM(${AMOUNT}) > 0
      ORDER BY total DESC, last_at ASC, gt.${col} ASC LIMIT $3`,
    [start, end, limit],
  )).rows;
}

export async function getHourlyConfig(run = query) {
  const r = (await run(`SELECT enabled, min_total, tiers, champion, updated_at FROM hourly_rank_config WHERE id = TRUE`)).rows[0];
  if (!r) return { enabled: false, minTotal: 1, tiers: DEFAULT_TIERS, champion: { ...DEFAULT_CHAMPION }, updatedAt: null };
  return {
    enabled: r.enabled, minTotal: Number(r.min_total), tiers: Array.isArray(r.tiers) ? r.tiers : DEFAULT_TIERS,
    champion: { ...DEFAULT_CHAMPION, ...(r.champion ?? {}) }, updatedAt: r.updated_at,
  };
}

/** Kişinin süren saatteki toplamı (ilk 50'de değilse de kendi puanını görür). */
export async function hourlyTotalOf(kind, userId, start, end) {
  const col = kind === 'senders' ? 'sender_id' : 'receiver_id';
  return String((await query(
    `SELECT COALESCE(SUM(${AMOUNT}), 0) AS total FROM gift_transactions gt${VIDEO_ONLY[kind]}
      WHERE gt.${col} = $1 AND gt.sender_id <> gt.receiver_id AND gt.created_at >= $2 AND gt.created_at < $3`, [userId, start, end])).rows[0].total);
}

/** Kademenin o türdeki gerçek süreleri: yayıncının kademe eşyası hostHours'u aşmaz. */
export function tierForKind(kind, tier, champion) {
  if (!tier || kind !== 'receivers') return tier;
  const cap = (h) => Math.min(Number(h) || 0, champion.hostHours);
  return { ...tier, items: (tier.items ?? []).map((it) => ({ ...it, hours: cap(it.hours) })) };
}

export const tierFor = (tiers, rank) => tiers.find((t) => rank >= t.from && rank <= t.to) ?? null;

/** Sıralama ekranındaki ödül özeti: [{ from, to, items }]. Aynı ödülü alan komşu sıralar birleşir, ödülsüz sıralar yazılmaz. */
export function rewardSummary(kind, cfg) {
  const out = [];
  if (!cfg.enabled) return out;
  const ch = cfg.champion;
  for (let rank = 1; rank <= TOP_N; rank += 1) {
    const items = (tierForKind(kind, tierFor(cfg.tiers, rank), ch)?.items ?? [])
      .map((it) => ({ kindLabel: HOURLY_ITEM_KINDS[it.category], name: it.name, imageUrl: it.assetUrl, hours: it.hours }));
    if (championCategories(kind, rank, ch).length) items.unshift({ kindLabel: 'Şampiyon seti', name: 'Şampiyon seti', imageUrl: null, hours: kind === 'receivers' ? ch.hostHours : ch.rewardHours });
    if (!items.length) continue;
    const last = out.at(-1);
    if (last && last.to === rank - 1 && JSON.stringify(last.items) === JSON.stringify(items)) last.to = rank;
    else out.push({ from: rank, to: rank, items });
  }
  return out;
}

/** O sıranın şampiyon seti (tek yer: hem dağıtım hem ekrandaki özet buradan). */
const championCategories = (kind, rank, ch) => (kind === 'receivers' && rank === 1 ? ['frame', 'live_frame', 'chat_bubble', 'mini_card', 'room_card']
  : kind === 'senders' && rank <= ch.supporterRanks ? ['frame', 'live_frame', 'chat_bubble'] : []);

const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
const intIn = (v, lo, hi, name) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) throw bad(`${name} ${lo}-${hi} arasında olmalı.`);
  return n;
};

/**
 * Yönetimden gelen kademeleri doğrular. Kademeler 1'den başlar, boşluksuz ve çakışmasız ilerler, en fazla 10. sıraya
 * kadar gider. Eşyaların adı ve görseli kayıt anında saklanır. Coin/Elmas türü YOKTUR (bilinçli: ticari onay gerekir).
 */
export async function validateTiers(input, run = query) {
  if (!Array.isArray(input) || !input.length || input.length > TOP_N) throw bad('Kademeler 1-10 öğelik liste olmalı.');
  const out = [];
  let next = 1;
  for (const t of input) {
    const from = intIn(t?.from, 1, TOP_N, 'Başlangıç sırası');
    const to = intIn(t?.to, from, TOP_N, 'Bitiş sırası');
    if (from !== next) throw bad(`Kademeler ${next}. sıradan boşluksuz devam etmeli.`);
    next = to + 1;
    const itemsIn = t?.items ?? [];
    if (!Array.isArray(itemsIn) || itemsIn.length > 3) throw bad('Her kademeye en fazla 3 eşya eklenebilir.');
    const items = [];
    for (const it of itemsIn) {
      if (it?.type === 'coins' || it?.type === 'diamonds') throw bad('Saatlik sıralamada Coin/Elmas ödülü verilemez.');
      const category = String(it?.category ?? '');
      if (!HOURLY_ITEM_KINDS[category]) throw bad('Eşya türü geçersiz.');
      const key = String(it?.itemKey ?? '').slice(0, 80);
      const hours = intIn(it?.hours, 1, 720, 'Eşya süresi (saat)');
      let row;
      if (category === 'frame') row = (await run(`SELECT name, image_url AS url FROM frames WHERE id::text = $1`, [key])).rows[0];
      else if (category === 'entrance_effect') row = (await run(`SELECT name, animation_url AS url FROM entrance_effects WHERE id::text = $1`, [key])).rows[0];
      else row = (await run(`SELECT name, image_url AS url FROM store_items WHERE id::text = $1 AND category = $2`, [key, category])).rows[0];
      if (!row) throw bad(`${HOURLY_ITEM_KINDS[category]} bulunamadı.`);
      const reserved = reservedCardError(row.url);
      if (reserved) throw reserved;
      items.push({ category, itemKey: key, name: row.name, assetUrl: row.url ?? null, hours });
    }
    out.push({ from, to, items });
  }
  return out;
}

/** Şampiyon ayarını doğrular (Coin alanlarını yalnız owner değiştirir: kontrol uçta ve veritabanında). */
export function validateChampion(input, cur = DEFAULT_CHAMPION) {
  const c = { ...DEFAULT_CHAMPION, ...cur, ...(input ?? {}) };
  return {
    pinMinutes: intIn(c.pinMinutes, 0, 60, 'Üstte kalma süresi (dk)'),
    hostHours: intIn(c.hostHours, 1, 168, 'Yayıncı ödülü süresi (saat)'),
    rewardHours: intIn(c.rewardHours, 1, 168, 'Şampiyon eşyası süresi (saat)'),
    supporterRanks: intIn(c.supporterRanks, 0, TOP_N, 'Ödül alan destekçi sayısı'),
    coinAmount: intIn(c.coinAmount, 0, 100000, 'Coin ödülü'),
    coinMinTotal: intIn(c.coinMinTotal, 1, 1e12, 'Coin için en düşük saatlik toplam'),
  };
}

/** Saatin şampiyon eşyalarını (cinsiyete göre renk) katalogdan bulur; pasif/silinmişse o eşya atlanır. */
async function championItems(run, gender, categories, hours) {
  const set = gender === 'female' ? CHAMPION_SET.female : CHAMPION_SET.other;
  const out = [];
  for (const category of categories) {
    const url = set[category];
    const row = category === 'frame'
      ? (await run(`SELECT id::text AS id, name FROM frames WHERE image_url = $1 AND is_active = TRUE LIMIT 1`, [url])).rows[0]
      : (await run(`SELECT id::text AS id, name FROM store_items WHERE image_url = $1 AND category = $2 AND is_active = TRUE LIMIT 1`, [url, category])).rows[0];
    if (row) out.push({ category, itemKey: row.id, name: row.name, assetUrl: url, hours });
  }
  return out;
}

/** Süreli eşya verir; aynı eşya hâlâ duruyorsa süresi uzar (mağaza ve roket ödülüyle aynı anahtar düzeni). */
async function grantItem(run, userId, it, reason) {
  const existing = (await run(
    `SELECT id FROM inventory_items WHERE user_id = $1 AND item_type = $2 AND item_key = $3 AND is_active = TRUE
        AND expires_at IS NOT NULL AND expires_at > NOW() LIMIT 1`,
    [userId, it.category, it.itemKey],
  )).rows[0];
  if (existing) {
    await run(`UPDATE inventory_items SET expires_at = expires_at + ($2::int * INTERVAL '1 hour') WHERE id = $1`, [existing.id, it.hours]);
    return;
  }
  const ins = await run(
    `INSERT INTO inventory_items(user_id, item_type, item_key, item_name, expires_at, metadata)
     VALUES($1,$2,$3,$4, NOW() + ($5::int * INTERVAL '1 hour'), $6) RETURNING id`,
    [userId, it.category, it.itemKey, it.name, it.hours, JSON.stringify({ assetUrl: it.assetUrl, hourlyReward: reason })],
  );
  await wearPrize(run, userId, it.category, ins.rows[0].id);
}

/**
 * Biten saati kapatır (bir kez): her tür için ilk 10'u kaydeder, eşyaları verir.
 * Dönüş: kazananlar, ya da saat zaten kapatılmışsa null. İki sunucu aynı anda çağırsa da kapanış satırı tek olur.
 */
export async function settleHour(hour, { notify = true } = {}) {
  const start = hourStart(new Date(hour));
  const end = new Date(start.getTime() + HOUR_MS);
  if (end > new Date()) throw new Error('Saat henüz bitmedi');
  const winners = await tx(async (c) => {
    const run = (q, p) => c.query(q, p);
    const ins = await run(`INSERT INTO hourly_rank_settlements(hour) VALUES($1) ON CONFLICT (hour) DO NOTHING RETURNING hour`, [start]);
    if (!ins.rowCount) return null;
    const cfg = await getHourlyConfig(run);
    const out = [];
    for (const kind of HOURLY_KINDS) {
      const top = await hourlyRanking(kind, start, end, { run });
      for (let i = 0; i < top.length; i += 1) {
        const rank = i + 1;
        const row = top[i];
        const eligible = cfg.enabled && BigInt(row.total) >= BigInt(cfg.minTotal);
        const tier = eligible ? tierForKind(kind, tierFor(cfg.tiers, rank), cfg.champion) : null;
        const ch = cfg.champion;
        const items = [...(tier?.items ?? [])];
        let coins = 0;
        if (cfg.enabled) {
          const cats = championCategories(kind, rank, ch);
          if (cats.length) {
            const gender = (await run(`SELECT gender FROM users WHERE id = $1`, [row.user_id])).rows[0]?.gender ?? null;
            items.push(...await championItems(run, gender, cats, kind === 'receivers' ? ch.hostHours : ch.rewardHours));
          }
          if (rank === 1 && ch.coinAmount > 0 && BigInt(row.total) >= BigInt(ch.coinMinTotal)) coins = ch.coinAmount;
        }
        await run(
          `INSERT INTO hourly_rank_results(hour, kind, rank, user_id, total, rewards, coins) VALUES($1,$2,$3,$4,$5,$6,$7)`,
          [start, kind, rank, row.user_id, String(row.total), JSON.stringify(items), coins],
        );
        if (coins > 0) {
          // Saatlik Coin ödülü: roket / haftalık etkinlik ödülüyle aynı yol (yeni Coin + 'event_reward' cüzdan kaydı).
          // Kapanış satırı (hourly_rank_settlements) tek olduğu için aynı saat iki kez ödenmez.
          await run(`UPDATE users SET coins = coins + $2, updated_at = NOW() WHERE id = $1`, [row.user_id, coins]);
          await run(
            `INSERT INTO wallet_transactions(user_id, transaction_type, coin_amount, description) VALUES($1,'event_reward',$2,$3)`,
            [row.user_id, coins, `${KIND_TITLES[kind]} 1. — saatlik ödül (${start.toISOString()})`],
          );
        }
        let granted = 0;
        for (const it of items) {
          // Bir eşya sorun çıkarırsa (ör. katalogdan silinmiş) diğerleri ve sonuç yine kaydedilir.
          await run('SAVEPOINT hourly_reward');
          try {
            await grantItem(run, row.user_id, it, `${KIND_TITLES[kind]} ${rank}. (${start.toISOString()})`);
            await run('RELEASE SAVEPOINT hourly_reward');
            granted += 1;
          } catch (error) {
            await run('ROLLBACK TO SAVEPOINT hourly_reward');
            console.error('[saatlik] eşya verilemedi:', kind, rank, error.message);
          }
        }
        if (granted || coins) out.push({ userId: row.user_id, kind, rank, granted, coins, roomGif: items.some((it) => it.category === 'room_cover') });
      }
    }
    return out;
  });
  if (!winners) return null;
  if (notify) {
    for (const w of winners) {
      hub.sendToUser(w.userId, { type: 'hourly_rank_reward', kind: w.kind, rank: w.rank, hour: start.toISOString(), title: KIND_TITLES[w.kind], badgeHours: 0, items: w.granted, coins: w.coins });
      announceUserChange(w.userId);
      if (w.roomGif) await notifyRoomGif(w.userId).catch((e) => console.error('[saatlik] oda profili:', e.message));
    }
  }
  return winners;
}

/** Kapanmamış son saatleri kapatır (sunucu kısa süre kapalı kaldıysa en fazla 3 saat geriye bakar). */
export async function settleDueHours(now = new Date()) {
  const cur = hourStart(now).getTime();
  let total = 0;
  for (let back = 3; back >= 1; back -= 1) {
    const w = await settleHour(new Date(cur - back * HOUR_MS));
    if (w) total += w.length;
  }
  return total;
}

// ---------------------------------------------------------------- odadaki "Saatlik No.N"
// Süren saatin ilk 10 yayıncısından biri oda sahibiyse (yalnız görüntülü oda) odadakiler sırasını başlıkta görür. Yalnız görünümdür; ödül kapanışta verilir.
const liveHosts = shortCache(15e3, 2);

/** Map(yayıncı kimliği → sıra). Gizli kullanıcı sıradaki yerini korur ama haritaya girmez (odası sıralamayla eşleşmesin). */
export function liveHostRanks(now = new Date()) {
  const start = hourStart(now);
  return liveHosts.get(start.toISOString(), async () => {
    const top = await hourlyRanking('receivers', start, new Date(start.getTime() + HOUR_MS));
    if (!top.length) return new Map();
    const open = new Set((await query(`SELECT id FROM users WHERE id = ANY($1::uuid[]) AND is_hidden = FALSE`, [top.map((x) => x.user_id)])).rows.map((x) => x.id));
    return new Map(top.map((x, i) => [x.user_id, i + 1]).filter(([id]) => open.has(id)));
  });
}
export const clearLiveHostRanks = () => liveHosts.clear();

let shownRanks = new Map(); // oda → bu sunucunun odaya son bildirdiği saat ve sıra
/** Sırası değişen odalara bildirir (yoklama yok: telefonlar sormaz, yalnız değişince haber alır). Dönüş: bildirilen oda sayısı. */
export async function announceHostRanks(now = new Date()) {
  const ranks = await liveHostRanks(now);
  const rooms = ranks.size
    ? (await query(`SELECT id, owner_id FROM rooms WHERE is_active = TRUE AND room_type = 'video' AND owner_id = ANY($1::uuid[])`, [[...ranks.keys()]])).rows
    : [];
  const endsAt = new Date(hourStart(now).getTime() + HOUR_MS).toISOString();
  // Saat de karşılaştırılır: telefon saat bitince sırayı kendisi kaldırır, yeni saatte aynı sırayı alan oda yeniden bildirilmeli.
  const next = new Map(rooms.map((r) => [r.id, { rank: ranks.get(r.owner_id), endsAt }]));
  let sent = 0;
  for (const roomId of new Set([...next.keys(), ...shownRanks.keys()])) {
    const cur = next.get(roomId), old = shownRanks.get(roomId);
    if (cur?.rank === old?.rank && cur?.endsAt === old?.endsAt) continue;
    hub.broadcastRoom(roomId, { type: 'room_host_rank', roomId, rank: cur?.rank ?? null, endsAt });
    sent += 1;
  }
  shownRanks = next;
  return sent;
}

let endedSince = null; // bu sunucunun süresi biten ödüllere son baktığı an
/**
 * Saatlik ödülünün süresi biten kişileri bulundukları odalara bildirir: çerçeve ve kartlar, odadakiler çıkıp girmeden kalkar.
 * Dönüş: bildirilen kişilerin kimlikleri.
 */
export async function announceEndedPrizes(now = new Date()) {
  const from = endedSince ?? new Date(now.getTime() - 90e3);
  endedSince = now;
  const rows = (await query(
    `SELECT DISTINCT hr.user_id FROM hourly_rank_results hr
       JOIN inventory_items i ON i.user_id = hr.user_id AND i.expires_at > $1 AND i.expires_at <= $2 AND i.metadata ? 'hourlyReward'
      WHERE hr.hour > $2::timestamptz - INTERVAL '8 days'`,
    [from, now],
  )).rows;
  for (const r of rows) await announceUserChange(r.user_id);
  return rows.map((r) => r.user_id);
}

export function startHourlyRankTicker() {
  const run = nonOverlapping(() => settleDueHours().then((n) => {
    if (n) console.log(`[saatlik] saat kapatıldı, ${n} ödül sahibi.`);
  }).catch((e) => console.error('[saatlik] kapanış hatası:', e.message)));
  const ended = nonOverlapping(async () => {
    if (hub.onlineUserCount()) await announceEndedPrizes().catch((e) => console.error('[saatlik] süre bitişi hatası:', e.message));
  });
  setInterval(ended, 30e3).unref();
  setTimeout(run, 25e3).unref();
  // Dakikada bir: saat başından en geç ~1 dakika sonra sonuç açıklanır.
  const t = setInterval(run, 60e3);
  t.unref();
  const live = nonOverlapping(async () => {
    if (!hub.onlineUserCount()) return; // kimse bağlı değilken sorgu yok
    await announceHostRanks().catch((e) => console.error('[saatlik] canlı sıra hatası:', e.message));
  });
  setInterval(live, 20e3).unref();
  return t;
}

/** Bir saatin sonucu (uygulama ve panel). hour verilmezse son kapanan saat. */
export async function hourResults(kind, hour, viewerId = null) {
  const h = hour
    ? hourStart(new Date(hour))
    : (await query(`SELECT hour FROM hourly_rank_settlements ORDER BY hour DESC LIMIT 1`)).rows[0]?.hour ?? null;
  if (!h) return { hour: null, entries: [] };
  const rows = (await query(
    `SELECT rank, user_id, total FROM hourly_rank_results WHERE hour = $1 AND kind = $2 ORDER BY rank`,
    [h, kind],
  )).rows;
  const users = new Map((await loadPublicRows(rows.map((r) => r.user_id))).map((u) => [u.id, u]));
  return {
    hour: new Date(h).toISOString(),
    entries: rows.filter((r) => users.has(r.user_id)).map((r) => ({
      rank: r.rank, total: String(r.total), user: publicUser(users.get(r.user_id), viewerId),
    })),
  };
}

export async function recentHours(limit = 24) {
  return (await query(`SELECT hour FROM hourly_rank_settlements ORDER BY hour DESC LIMIT $1`, [limit])).rows.map((r) => new Date(r.hour).toISOString());
}

export async function myHourlyRewards(userId, limit = 50) {
  return (await query(
    `SELECT hour, kind, rank, total, rewards, coins FROM hourly_rank_results WHERE user_id = $1 ORDER BY hour DESC, kind LIMIT $2`,
    [userId, limit],
  )).rows.map((r) => ({
    hour: new Date(r.hour).toISOString(), kind: r.kind, title: KIND_TITLES[r.kind], rank: r.rank, total: String(r.total),
    coins: String(r.coins ?? 0),
    items: (r.rewards ?? []).map((it) => ({ category: it.category, kindLabel: HOURLY_ITEM_KINDS[it.category], name: it.name, imageUrl: it.assetUrl, hours: it.hours })),
  }));
}
