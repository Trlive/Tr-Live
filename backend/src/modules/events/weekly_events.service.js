// Haftalık etkinlikler: sıralama, ödül tanımları ve hafta sonunda otomatik ödül dağıtımı.
// Hafta Pazartesi 00:00 (Türkiye saati) başlar; biten haftanın ilk 3'ü bir kez ödüllendirilir.
import { query, tx } from '../../infrastructure/database/database.js';
import { hub } from '../../infrastructure/websocket/realtime.js';
import { publicUser } from '../../shared/utils/views.js';
import { loadPublicRows, wearPrize, announceUserChange } from '../users/users.service.js';
import { notifyRoomGif } from '../rooms/room_cover.service.js';
import { wipLabel } from '../system/wip.service.js';
import { pushToAll, pushToUsers } from '../notifications/fcm.service.js';
import { nonOverlapping } from '../../infrastructure/queue/ticker.js';
import { shortCache } from '../../shared/utils/load_guard.js';
import { AUTO_CARD_DAYS, WINNER_ONLY_CARDS, autoCardOf, reservedCardError } from '../../shared/utils/winner_cards.js';

export const EVENT_KINDS = ['couple', 'king', 'queen', 'star1', 'star2', 'star3', 'star4'];
export const isStar = (kind) => kind.startsWith('star');

export const EVENT_TITLES = {
  couple: 'Haftalık Çift', king: 'Haftanın Kralı', queen: 'Haftanın Kraliçesi',
  star1: 'Haftalık Yıldız', star2: 'Haftalık Yıldız', star3: 'Haftalık Yıldız', star4: 'Haftalık Yıldız',
};

const DEFAULT_RULES = {
  couple: [
    'Yalnızca onaylı CP çiftleri yarışır.',
    'Çiftin birbirine gönderdiği CP hediyelerinin Coin değeri toplanır (iki yön birlikte).',
    'Hafta Pazartesi 00:00\'da başlar, Pazar 23:59\'da biter (Türkiye saati).',
    'Hafta bitince ilk 3 çiftin iki kişisine de ödüller otomatik verilir.',
    'Eşitlikte sıralama sistem tarafından belirlenir. Hileli işlemlerde ödül geri alınır.',
  ].join('\n'),
  king: [
    'Profilinde cinsiyeti "Erkek" olan kullanıcılar yarışır.',
    'Hafta boyunca aldığın tüm hediyelerin Coin değeri toplanır (kendine gönderdiğin de sayılır).',
    'Hafta Pazartesi 00:00\'da başlar, Pazar 23:59\'da biter (Türkiye saati).',
    'Hafta bitince 1.ye 3 günlük Oda Kartı çerçevesi otomatik verilir; diğer ödüller yukarıda yazar.',
  ].join('\n'),
  queen: [
    'Profilinde cinsiyeti "Kadın" olan kullanıcılar yarışır.',
    'Hafta boyunca aldığın tüm hediyelerin Coin değeri toplanır (kendine gönderdiğin de sayılır).',
    'Hafta Pazartesi 00:00\'da başlar, Pazar 23:59\'da biter (Türkiye saati).',
    'Hafta bitince 1.ye 3 günlük Oda Kartı çerçevesi otomatik verilir; diğer ödüller yukarıda yazar.',
  ].join('\n'),
  star: [
    'Her hafta 4 yıldız hediyesi seçilir; her hediye ayrı bir yarıştır.',
    'Destekçi: o hediyeden hafta boyunca başkasına en çok gönderen (adet) kazanır. Kendine gönderilen sayılmaz.',
    'Yayıncı: o hediyeden en çok alan (kendine gönderilen de sayılır).',
    'Hafta Pazartesi 00:00\'da başlar, Pazar 23:59\'da biter (Türkiye saati).',
    'Hafta bitince her hediyenin 1.sine 3 günlük Haftalık Yıldız Oda Kartı çerçevesi otomatik verilir; diğer ödüller yukarıda yazar.',
  ].join('\n'),
};
export const defaultRules = (kind) => DEFAULT_RULES[isStar(kind) ? 'star' : kind];

// ---------------------------------------------------------------- hafta sınırları
/** offset 0: bu hafta, -1: geçen hafta. Dönüş: { start, end } (Date). */
export async function weekBounds(offset = 0, run = query) {
  const r = await run(
    `SELECT (date_trunc('week', NOW() AT TIME ZONE 'Europe/Istanbul') + ($1::int * INTERVAL '7 days')) AT TIME ZONE 'Europe/Istanbul' AS start`,
    [offset],
  );
  const start = new Date(r.rows[0].start);
  return { start, end: new Date(start.getTime() + 7 * 86400e3) };
}

// ---------------------------------------------------------------- sıralama
/** Sınırsız sıralama sorgusu: (user_id, partner_id, score). $1 başlangıç, $2 bitiş, $3 hediye/cinsiyet. */
function rankingSql(kind, side = 'sender') {
  if (kind === 'couple') {
    return `SELECT LEAST(g.sender_id, g.receiver_id) AS user_id, GREATEST(g.sender_id, g.receiver_id) AS partner_id,
              SUM(COALESCE(g.diamond_amount, g.coin_amount))::bigint AS score
            FROM gift_transactions g
            JOIN gifts gf ON gf.id = g.gift_id AND gf.category = 'cp'
            JOIN cp_pairs p ON p.user_a = LEAST(g.sender_id, g.receiver_id) AND p.user_b = GREATEST(g.sender_id, g.receiver_id) AND p.relation = 'cp'
            JOIN users ua ON ua.id = p.user_a AND ua.account_status = 'active'
            JOIN users ub ON ub.id = p.user_b AND ub.account_status = 'active'
            WHERE g.created_at >= $1 AND g.created_at < $2 AND g.sender_id <> g.receiver_id AND $3::text IS NULL
            GROUP BY 1, 2`;
  }
  if (kind === 'king' || kind === 'queen') {
    return `SELECT g.receiver_id AS user_id, NULL::uuid AS partner_id, SUM(COALESCE(g.diamond_amount, g.coin_amount))::bigint AS score
            FROM gift_transactions g JOIN users u ON u.id = g.receiver_id
            WHERE g.created_at >= $1 AND g.created_at < $2
              AND u.gender = $3::text AND u.account_status = 'active'
            GROUP BY g.receiver_id`;
  }
  // Yıldız: Destekçi = o hediyeden başkasına en çok gönderen (kendine gönderilen sayılmaz);
  // Yayıncı = en çok alan (kendine gönderilen de sayılır; yalnızca gösterim).
  const col = side === 'receiver' ? 'receiver_id' : 'sender_id';
  const selfRule = side === 'receiver' ? '' : 'AND g.sender_id <> g.receiver_id';
  return `SELECT g.${col} AS user_id, NULL::uuid AS partner_id, SUM(g.quantity)::bigint AS score
          FROM gift_transactions g JOIN users u ON u.id = g.${col}
          WHERE g.created_at >= $1 AND g.created_at < $2 ${selfRule}
            AND g.gift_id = $3::uuid AND u.account_status = 'active'
          GROUP BY g.${col}`;
}

function rankingArg(kind, giftId) {
  if (kind === 'king') return 'male';
  if (kind === 'queen') return 'female';
  if (isStar(kind)) return giftId;
  return null;
}

export async function ranking(kind, start, end, { limit = 50, giftId = null, run = query, side = 'sender' } = {}) {
  if (isStar(kind) && !giftId) return [];
  const r = await run(
    `SELECT * FROM (${rankingSql(kind, side)}) t ORDER BY score DESC, user_id LIMIT $4`,
    [start, end, rankingArg(kind, giftId), limit],
  );
  return r.rows;
}

// Ana sayfa ve etkinlik sayfası bu sıralamayı her açılışta ister; hesap haftanın BÜTÜN hediyelerini toplar. Sonuç 30 sn
// bellekte tutulur, aynı anda gelen istekler tek sorguyu paylaşır. Ödül dağıtımı (settleWeek) her zaman doğrudan hesaplar.
const RANK_ROWS = 1000;
const rankCache = shortCache(30e3);

export function liveRanking(kind, start, end, { giftId = null, side = 'sender' } = {}, now = Date.now()) {
  return rankCache.get(`${kind}|${start.getTime()}|${giftId ?? ''}|${side}`, () => ranking(kind, start, end, { limit: RANK_ROWS, giftId, side }), now);
}

/** Kullanıcının sırası ve puanı (çiftte iki taraftan biri olması yeter). Listede yoksa null. */
export async function myRank(kind, start, end, userId, giftId = null, side = 'sender') {
  if (isStar(kind) && !giftId) return null;
  const top = await liveRanking(kind, start, end, { giftId, side });
  const i = top.findIndex((x) => x.user_id === userId || x.partner_id === userId);
  if (i >= 0) return { rank: i + 1, score: String(top[i].score) };
  if (top.length < RANK_ROWS) return null;
  const r = await query(
    `SELECT rank, score::text, user_id, partner_id FROM (
       SELECT t.*, ROW_NUMBER() OVER (ORDER BY score DESC, user_id) AS rank FROM (${rankingSql(kind, side)}) t
     ) x WHERE x.user_id = $4 OR x.partner_id = $4 LIMIT 1`,
    [start, end, rankingArg(kind, giftId), userId],
  );
  return r.rows[0] ? { rank: Number(r.rows[0].rank), score: r.rows[0].score } : null;
}

/** Sıralama satırlarını kullanıcı bilgileriyle doldurur. */
export async function decorate(rows, viewerId) {
  const ids = [...new Set(rows.flatMap((x) => [x.user_id, x.partner_id]).filter(Boolean))];
  const users = new Map((await loadPublicRows(ids)).map((u) => [u.id, u]));
  return rows.map((x, i) => ({
    rank: x.rank ?? i + 1,
    score: String(x.score),
    user: publicUser(users.get(x.user_id), viewerId),
    partner: x.partner_id ? publicUser(users.get(x.partner_id), viewerId) : null,
  }));
}

// ---------------------------------------------------------------- ödüller
const ITEM_KIND = {
  frame: 'Profil çerçevesi', live_frame: 'Yayın çerçevesi', badge: 'Rozet', chat_bubble: 'Sohbet balonu', entrance_effect: 'Giriş efekti',
  mini_card: 'Profil kartı', mic_wave: 'Mikrofon dalgası', vehicle: 'Araç', room_card: 'Oda kartı', room_cover: 'Hareketli oda profili',
};
const WIP_ITEM_KIND = { frame: 'çerçevesi', live_frame: 'yayın çerçevesi', chat_bubble: 'sohbet balonu', badge: 'rozeti', entrance_effect: 'giriş efekti', vehicle: 'aracı' };
export const REWARD_ITEM_CATEGORIES = Object.keys(ITEM_KIND);
const MAX_REWARDS_PER_RANK = 5;

const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
const intIn = (v, lo, hi, name) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) throw bad(`${name} ${lo}-${hi} arasında olmalı.`);
  return n;
};

/** Yönetimden gelen ödül listesini doğrular; öğelerin adı ve görseli kaydedilir (dağıtımda tekrar aranmaz). */
export async function validateRewards(input, run = query) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw bad('Ödüller geçersiz.');
  const out = {};
  for (const rank of ['1', '2', '3']) {
    const list = input[rank] ?? [];
    if (!Array.isArray(list)) throw bad(`${rank}. sıra ödülleri liste olmalı.`);
    if (list.length > MAX_REWARDS_PER_RANK) throw bad(`Her sıraya en fazla ${MAX_REWARDS_PER_RANK} ödül eklenebilir.`);
    out[rank] = [];
    for (const r of list) {
      if (r?.type === 'coins') {
        out[rank].push({ type: 'coins', amount: intIn(r.amount, 1, 100_000_000, 'Coin miktarı') });
      } else if (r?.type === 'wip') {
        out[rank].push({ type: 'wip', level: intIn(r.level, 1, 10, 'WIP kademesi'), days: intIn(r.days, 1, 365, 'Gün') });
      } else if (r?.type === 'item') {
        const category = String(r.category ?? '');
        if (!ITEM_KIND[category]) throw bad('Öğe türü geçersiz.');
        const key = String(r.itemKey ?? '').slice(0, 80);
        const days = intIn(r.days, 1, 3650, 'Gün');
        const wip = /^wip:(\d{1,2})$/.exec(key);
        let name; let assetUrl = null; let wipLevel = null;
        if (wip) {
          wipLevel = Number(wip[1]);
          if (!WIP_ITEM_KIND[category] || wipLevel < 1 || wipLevel > 11) throw bad('Geçersiz WIP öğesi.');
          name = `${wipLabel(wipLevel)} ${WIP_ITEM_KIND[category]}`;
        } else if (category === 'frame') {
          const f = (await run(`SELECT name, image_url FROM frames WHERE id::text = $1`, [key])).rows[0];
          if (!f) throw bad('Çerçeve bulunamadı.');
          name = f.name; assetUrl = f.image_url;
        } else if (category === 'entrance_effect') {
          const f = (await run(`SELECT name, animation_url FROM entrance_effects WHERE id::text = $1`, [key])).rows[0];
          if (!f) throw bad('Giriş efekti bulunamadı.');
          name = f.name; assetUrl = f.animation_url;
        } else {
          const f = (await run(`SELECT name, image_url FROM store_items WHERE id::text = $1 AND category = $2`, [key, category])).rows[0];
          if (!f) throw bad('Ürün bulunamadı.');
          const reserved = reservedCardError(f.image_url);
          if (reserved) throw reserved;
          name = f.name; assetUrl = f.image_url;
        }
        out[rank].push({ type: 'item', category, itemKey: key, name, assetUrl, wipLevel, days });
      } else {
        throw bad('Ödül türü geçersiz (coins, wip, item).');
      }
    }
  }
  return out;
}

/**
 * 1.ye sistemin verdiği oda kartı (ödül biçiminde); çiftte ya da kart katalogda kapalıysa null. Panelin ödül listesinden
 * bağımsızdır: liste boş olsa da verilir.
 */
export async function autoCardReward(kind, run = query) {
  const url = autoCardOf(kind);
  if (!url) return null;
  const s = (await run(`SELECT id::text AS id, name FROM store_items WHERE image_url = $1 AND category = 'room_card' AND is_active = TRUE LIMIT 1`, [url])).rows[0];
  return s ? { type: 'item', category: 'room_card', itemKey: s.id, name: s.name, assetUrl: url, wipLevel: null, days: AUTO_CARD_DAYS, auto: true } : null;
}

/** Panelin listesi + otomatik kart (aynı kart listede de yazılıysa iki kez verilmez). */
export function withAutoCard(rewards, card) {
  if (!card) return rewards ?? {};
  const first = (rewards?.['1'] ?? []).filter((r) => r.assetUrl !== card.assetUrl);
  return { ...(rewards ?? {}), 1: [card, ...first] };
}

/** Uygulamada gösterilecek hâli. */
export function rewardView(r) {
  if (r.type === 'coins') return { type: 'coins', amount: r.amount, label: `${Number(r.amount).toLocaleString('tr-TR')} Coin` };
  if (r.type === 'wip') return { type: 'wip', level: r.level, days: r.days, label: `${wipLabel(r.level)} üyeliği · ${r.days} gün` };
  return {
    type: 'item', category: r.category, itemKey: r.itemKey, imageUrl: r.assetUrl ?? null, wipLevel: r.wipLevel ?? null, days: r.days,
    label: `${r.name} · ${r.days} gün`, kindLabel: ITEM_KIND[r.category],
  };
}

/**
 * Coin ödüllerinin sıralama başına özeti ("1" → [miktarlar]). Coin dışı ödüller (WIP, eşya) yok sayılır.
 * Kullanım: Coin ödülü, kazanana otomatik yazılan YENİ Coin'dir (wallet_transactions 'event_reward'); yani Coin üretimidir.
 * Coin üretimi yalnız işletme sahibine (owner) aittir. Owner olmayan yönetici Coin dışı ödülleri değiştirebilir, Coin
 * ödüllerini değiştiremez (bkz. admin_security.routes.js PUT /weekly-events/:kind; checkinCoins ile aynı kural).
 */
export function coinRewardsByRank(rewards) {
  return Object.fromEntries(['1', '2', '3'].map((k) => [k, (rewards?.[k] ?? [])
    .filter((r) => r?.type === 'coins').map((r) => String(r.amount)).sort()]));
}

export const coinRewardsChanged = (cur, next) => JSON.stringify(coinRewardsByRank(cur)) !== JSON.stringify(coinRewardsByRank(next));

export const rewardsView = (rewards) => Object.fromEntries(['1', '2', '3'].map((k) => [k, (rewards?.[k] ?? []).map(rewardView)]));

/** Tek ödülü verir (işlem içinde). */
async function grantReward(run, userId, r, reason) {
  if (r.type === 'coins') {
    await run(`UPDATE users SET coins = coins + $1, updated_at = NOW() WHERE id = $2`, [String(r.amount), userId]);
    await run(
      `INSERT INTO wallet_transactions(user_id, transaction_type, coin_amount, description) VALUES($1,'event_reward',$2,$3)`,
      [userId, String(r.amount), reason],
    );
  } else if (r.type === 'wip') {
    // Daha yüksek ya da aynı kademe varsa süresi uzar; düşük kademe varsa ödül kademesine yükselir.
    await run(
      `INSERT INTO user_wip(user_id, level, starts_at, expires_at, is_active) VALUES($1,$2,NOW(),NOW() + ($3::int * INTERVAL '1 day'),TRUE)
       ON CONFLICT (user_id) DO UPDATE SET
         level = CASE WHEN user_wip.is_active AND user_wip.expires_at > NOW() AND user_wip.level > EXCLUDED.level THEN user_wip.level ELSE EXCLUDED.level END,
         starts_at = CASE WHEN user_wip.is_active AND user_wip.expires_at > NOW() AND user_wip.level >= EXCLUDED.level THEN user_wip.starts_at ELSE NOW() END,
         expires_at = CASE WHEN user_wip.is_active AND user_wip.expires_at > NOW() AND user_wip.level >= EXCLUDED.level
                           THEN user_wip.expires_at + ($3::int * INTERVAL '1 day') ELSE EXCLUDED.expires_at END,
         is_active = TRUE`,
      [userId, r.level, r.days],
    );
  } else if (r.type === 'item') {
    const meta = { assetUrl: r.assetUrl ?? null, eventReward: reason, ...(r.wipLevel ? { wipLevel: r.wipLevel } : {}) };
    const ins = await run(
      `INSERT INTO inventory_items(user_id, item_type, item_key, item_name, expires_at, metadata)
       VALUES($1,$2,$3,$4, NOW() + ($5::int * INTERVAL '1 day'), $6) RETURNING id`,
      [userId, r.category, r.itemKey, r.name, r.days, JSON.stringify(meta)],
    );
    await wearPrize(run, userId, r.category, ins.rows[0].id);
  }
}

// ---------------------------------------------------------------- haftalık dağıtım
/** Biten haftayı (bir kez) kapatır: ilk 3'ü kaydeder ve ödülleri verir. Dönüş: kazananlar ya da null (zaten kapalıysa). */
export async function settleWeek(start, end) {
  const winners = await tx(async (c) => {
    const run = (q, p) => c.query(q, p);
    const ins = await run(`INSERT INTO weekly_event_settlements(week_start) VALUES($1) ON CONFLICT (week_start) DO NOTHING RETURNING week_start`, [start]);
    if (!ins.rowCount) return null;
    const cfgs = (await run(`SELECT * FROM weekly_event_config ORDER BY kind`)).rows;
    const out = [];
    // Geçen haftanın Kral / Kraliçe kartı (3 gün) bu ana kadar zaten bitmiştir; sunucu kapalı kalıp hafta geç kapandıysa
    // eskisi burada biter: kart aynı anda yalnız son birincidedir.
    await run(
      `UPDATE inventory_items SET expires_at = NOW()
        WHERE item_type = 'room_card' AND metadata ? 'eventReward' AND metadata->>'assetUrl' = ANY($1::text[]) AND expires_at > NOW()`,
      [WINNER_ONLY_CARDS],
    );
    for (const cfg of cfgs) {
      if (!cfg.enabled || (isStar(cfg.kind) && !cfg.gift_id)) continue;
      const all = withAutoCard(cfg.rewards, await autoCardReward(cfg.kind, run));
      const top = await ranking(cfg.kind, start, end, { limit: 3, giftId: cfg.gift_id, run });
      const giftName = isStar(cfg.kind) ? (await run(`SELECT name FROM gifts WHERE id = $1`, [cfg.gift_id])).rows[0]?.name : null;
      for (let i = 0; i < top.length; i += 1) {
        const rank = i + 1;
        const row = top[i];
        const rewards = all[String(rank)] ?? [];
        await run(
          `INSERT INTO weekly_event_results(week_start, kind, rank, user_id, partner_id, score, gift_id, rewards) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
          [start, cfg.kind, rank, row.user_id, row.partner_id, String(row.score), isStar(cfg.kind) ? cfg.gift_id : null, JSON.stringify(rewards)],
        );
        const title = `${EVENT_TITLES[cfg.kind]}${giftName ? ` (${giftName})` : ''} ${rank}.`;
        for (const uid of [row.user_id, row.partner_id].filter(Boolean)) {
          let granted = 0;
          for (const r of rewards) {
            // Bir ödül sorun çıkarırsa (ör. silinmiş katalog) diğerleri yine verilir.
            await run('SAVEPOINT event_reward');
            try {
              await grantReward(run, uid, r, `Etkinlik ödülü: ${title}`);
              await run('RELEASE SAVEPOINT event_reward');
              granted += 1;
            } catch (error) {
              await run('ROLLBACK TO SAVEPOINT event_reward');
              console.error('[etkinlik] ödül verilemedi:', cfg.kind, rank, error.message);
            }
          }
          out.push({ userId: uid, kind: cfg.kind, rank, title, granted, roomGif: rewards.some((r) => r.category === 'room_cover') });
        }
      }
    }
    return out;
  });
  if (!winners) return null;
  for (const w of winners) {
    hub.sendToUser(w.userId, { type: 'event_reward', kind: w.kind, rank: w.rank, title: w.title, rewarded: w.granted > 0 });
    announceUserChange(w.userId);
    if (w.roomGif) await notifyRoomGif(w.userId).catch((e) => console.error('[etkinlik] oda profili:', e.message));
  }
  if (winners.length) {
    // Telefona: herkese tek "sonuçlar açıklandı", kazanana ayrıca kendi sonucu (uygulama öndeyse soketteki kısa bildirim yeter).
    const n = await publishResults(start).catch((e) => { console.error('[etkinlik] duyuru:', e.message); return 0; });
    if (n) void pushToAll({ id: `etkinlik-${new Date(start).toISOString().slice(0, 10)}`, title: '🏆 Haftalık etkinlik sonuçları', body: 'Geçen haftanın kazananları açıklandı. Hemen bak!', channel: 'event' });
    // Aynı kişi birden çok etkinlik kazanabilir: kişi başına tek bildirim.
    const won = new Map();
    for (const w of winners) won.set(w.userId, [...(won.get(w.userId) ?? []), w]);
    void pushToUsers([...won].map(([userId, list]) => ({
      userId, title: '🎉 Tebrikler!', kind: 'announce', data: { channel: 'event' }, tag: `odul-${new Date(start).toISOString().slice(0, 10)}`,
      body: `${list.map((w) => w.title).join(', ')} oldun!${list.some((w) => w.granted > 0) ? ' Ödüllerin hesabına eklendi.' : ''}`.slice(0, 300),
    })));
  }
  return winners;
}

// ---------------------------------------------------------------- sonuç duyuruları
/** Etkinlik grupları (uygulamadaki etkinlik sayfaları ve görselleriyle aynı). */
export const EVENT_GROUPS = { couple: ['couple'], royal: ['king', 'queen'], star: ['star1', 'star2', 'star3', 'star4'] };
const GROUP_TITLES = { couple: 'Haftanın Çifti', royal: 'Haftalık Kral ve Kraliçe', star: 'Haftalık Yıldızlar' };

/** Duyuruda saklanan kısa kullanıcı (o haftaki ad ve fotoğraf; gizli kullanıcı gizli görünür). */
function miniUser(row) {
  const u = publicUser(row, null);
  return u ? { id: u.id, displayName: u.displayName, avatarUrl: u.avatarUrl ?? null, frameUrl: u.frameUrl ?? null, isHidden: Boolean(u.isHidden) } : null;
}

/**
 * Bir haftanın sonuçlarından etkinlik grubu başına bir duyuru hazırlar: başlık, düz metin (eski uygulamalar için) ve
 * kürsü verisi (meta: grup, hafta, bölümler → 1./2./3. kazananlar; çiftte eşiyle, yıldızda hediyesiyle).
 */
export async function resultAnnouncements(weekStart, run = query, loadUsers = loadPublicRows) {
  const rows = (await run(
    `SELECT r.kind, r.rank, r.user_id, r.partner_id, r.score, g.name AS gift_name, g.icon_url AS gift_icon
     FROM weekly_event_results r LEFT JOIN gifts g ON g.id = r.gift_id
     WHERE r.week_start = $1 ORDER BY r.kind, r.rank`,
    [weekStart],
  )).rows;
  if (!rows.length) return [];
  const users = new Map((await loadUsers([...new Set(rows.flatMap((r) => [r.user_id, r.partner_id]).filter(Boolean))])).map((u) => [u.id, u]));
  const week = new Date(weekStart).toISOString();
  const out = [];
  for (const [group, kinds] of Object.entries(EVENT_GROUPS)) {
    const sections = [];
    const lines = [];
    for (const kind of kinds) {
      const mine = rows.filter((r) => r.kind === kind);
      if (!mine.length) continue;
      const giftName = isStar(kind) ? mine[0].gift_name ?? null : null;
      const title = `${EVENT_TITLES[kind]}${giftName ? ` · ${giftName}` : ''}`;
      const entries = mine.map((r) => ({ rank: r.rank, user: miniUser(users.get(r.user_id)), partner: r.partner_id ? miniUser(users.get(r.partner_id)) : null }));
      sections.push({ kind, title, giftName, giftIcon: isStar(kind) ? mine[0].gift_icon ?? null : null, entries });
      for (const e of entries) {
        lines.push(`${title} ${e.rank}. ${e.user?.displayName ?? ''}${e.partner ? ` & ${e.partner.displayName}` : ''}`);
      }
    }
    if (!sections.length) continue;
    out.push({
      group,
      title: `${GROUP_TITLES[group]} kazananları`,
      body: `Geçen haftanın kazananları:\n${lines.join('\n')}`.slice(0, 2000),
      meta: { type: 'event_results', group, weekStart: week, sections },
    });
  }
  return out;
}

/** Haftanın sonuç duyurularını yazar (aynı hafta için bir kez). at: duyuru zamanı (geçmiş haftalar için). */
export async function publishResults(weekStart, at = null) {
  const week = new Date(weekStart).toISOString();
  const exists = await query(`SELECT 1 FROM announcements WHERE kind = 'event' AND meta->>'type' = 'event_results' AND meta->>'weekStart' = $1 LIMIT 1`, [week]);
  if (exists.rowCount) return 0;
  const list = await resultAnnouncements(weekStart);
  let i = 0;
  for (const a of list) {
    await query(
      `INSERT INTO announcements(kind, title, body, meta, created_at)
       VALUES('event', $1, $2, $3, COALESCE($4::timestamptz, NOW()) + ($5::int * INTERVAL '1 second'))`,
      [a.title, a.body, JSON.stringify(a.meta), at, i],
    );
    i += 1;
  }
  return list.length;
}

/**
 * Eski düz metin "Haftalık etkinlik sonuçları" duyurularını etkinlik görselli kürsü duyurularıyla değiştirir
 * (son 12 hafta; bir kez, sunucu açılışında).
 */
export async function upgradeLegacyResultAnnouncements() {
  const legacy = await query(`SELECT id FROM announcements WHERE kind = 'event' AND title = 'Haftalık etkinlik sonuçları' AND meta IS NULL`);
  if (!legacy.rowCount) return 0;
  const weeks = (await query(
    `SELECT s.week_start, s.settled_at FROM weekly_event_settlements s
     WHERE EXISTS (SELECT 1 FROM weekly_event_results r WHERE r.week_start = s.week_start)
     ORDER BY s.week_start DESC LIMIT 12`,
  )).rows;
  for (const w of weeks.reverse()) await publishResults(w.week_start, w.settled_at);
  await query(`DELETE FROM announcements WHERE id = ANY($1::uuid[])`, [legacy.rows.map((x) => x.id)]);
  return weeks.length;
}

/** Geçen hafta kapatılmadıysa kapatır. Sunucu açılışında ve 5 dakikada bir çalışır. */
export async function settleDueWeeks() {
  const { start, end } = await weekBounds(-1);
  return settleWeek(start, end);
}

export function startWeeklyEventsTicker() {
  const run = nonOverlapping(() => settleDueWeeks().then((w) => {
    if (w) console.log(`[etkinlik] hafta kapatıldı, ${w.length} ödül sahibi.`);
  }).catch((e) => console.error('[etkinlik] haftalık dağıtım hatası:', e.message)));
  setTimeout(run, 30e3).unref();
  setTimeout(() => upgradeLegacyResultAnnouncements().catch((e) => console.error('[etkinlik] eski duyurular:', e.message)), 20e3).unref();
  const t = setInterval(run, 5 * 60e3);
  t.unref();
  return t;
}
