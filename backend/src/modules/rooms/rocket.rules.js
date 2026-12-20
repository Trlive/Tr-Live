// Roket Patlaması kuralları (saf fonksiyonlar; veritabanı yok, test edilebilir).
// Yakıt = hediyenin kredi değeri (kendine gönderilen sayılmaz). Coin üretmez; ödüller yalnız mağaza eşyasıdır.

export const LEVELS = [1, 2, 3, 4, 5];
export const ROUND_MS = 24 * 3600 * 1000;        // tur: 24 saat
export const ROUND_OFFSET_MS = 21 * 3600 * 1000;  // tur her gün 00:00'da (Türkiye saati = 21:00 GMT+0) başlar
export const BUFF_MS = 5 * 60 * 1000;             // BUFF süresi
export const BUFF_COMBO = 5;                      // BUFF'ı tetikleyen combo sayısı (x5 ve üzeri)
export const BUFF_MULT = 2n;                      // BUFF sırasında yakıt çarpanı
export const OTHER_CHANCE = 0.5;                  // ilk 3 dışındaki katkı verenin havuzdan ödül alma ihtimali
export const OTHER_MAX = 17;                      // ilk 3 dışında ödül alabilecek en çok kişi
export const OTHER_MIN_BPS = 10;                  // ilk 3 dışında ödül için asgari katkı: hedefin %0,1'i

/** Verilen anın ait olduğu turun başlangıcı (ms): en yakın geçmiş 00:00 (Türkiye saati, 21:00 GMT+0). */
export function roundStartOf(nowMs) {
  const shifted = nowMs - ROUND_OFFSET_MS;
  return Math.floor(shifted / ROUND_MS) * ROUND_MS + ROUND_OFFSET_MS;
}

export const roundEndOf = (startMs) => startMs + ROUND_MS;

/**
 * Yakıt ekler. state: { level (1..6), fuel (BigInt), buffUntil (ms | 0) }, targets: { 1: BigInt, ... }.
 * combo: bu gönderimin combo sayısı. Dönüş: { state, steps: [{ level, add, exploded }], buffStarted, mult }.
 * Taşan yakıt bir sonraki seviyeye geçer (tek hediye birden çok seviyeyi patlatabilir). 5. seviye patlayınca tur biter (level 6).
 */
export function applyFuel(state, targets, amount, nowMs, combo = 1) {
  let { level, fuel, buffUntil } = state;
  let buffStarted = false;
  if (combo >= BUFF_COMBO && !(buffUntil > nowMs) && level <= 5) {
    buffUntil = nowMs + BUFF_MS;
    buffStarted = true;
  }
  const mult = buffUntil > nowMs ? BUFF_MULT : 1n;
  let left = BigInt(amount) * mult;
  const steps = [];
  if (left <= 0n || level > 5) return { state: { level, fuel, buffUntil }, steps, buffStarted, mult };
  while (left > 0n && level <= 5) {
    const need = BigInt(targets[level]) - fuel;
    if (left >= need) {
      steps.push({ level, add: need, exploded: true });
      left -= need;
      level += 1;
      fuel = 0n;
    } else {
      steps.push({ level, add: left, exploded: false });
      fuel += left;
      left = 0n;
    }
  }
  return { state: { level, fuel, buffUntil }, steps, buffStarted, mult };
}

/**
 * Ödül dağıtımı. contribs: [{ userId, fuel }] (büyükten küçüğe), target: seviye hedefi (BigInt),
 * mvpItems / poolItems: ödül satırları. rng: () => [0,1). Dönüş: [{ userId, rank, items: [...] }].
 * 1. sıra: MVP ödülleri (MVP ödülü yoksa havuzdan bir tane); 2. ve 3.: havuzdan kesin bir ödül;
 * diğerleri: asgari katkıyı geçerse OTHER_CHANCE ihtimalle havuzdan bir ödül (en çok OTHER_MAX kişi).
 */
export function pickRewards(contribs, target, mvpItems, poolItems, rng = Math.random) {
  const out = [];
  const pick = () => poolItems[Math.floor(rng() * poolItems.length)];
  const min = (BigInt(target) * BigInt(OTHER_MIN_BPS)) / 10000n;
  let others = 0;
  contribs.forEach((c, i) => {
    const rank = i + 1;
    let items = [];
    if (rank === 1) items = mvpItems.length ? [...mvpItems] : (poolItems.length ? [pick()] : []);
    else if (rank <= 3) items = poolItems.length ? [pick()] : [];
    else if (others < OTHER_MAX && BigInt(c.fuel) >= min && poolItems.length && rng() < OTHER_CHANCE) {
      items = [pick()];
      others += 1;
    }
    if (items.length) out.push({ userId: c.userId, rank, items });
  });
  return out;
}

const RULE_SELF_ON = 'Odaya gönderilen hediyelerin değeri (kendine gönderilenler dahil) roketin yakıtını doldurur.';
const RULE_SELF_OFF = 'Odaya gönderilen hediyelerin değeri roketin yakıtını doldurur. Kendine gönderilen hediye yakıt sayılmaz.';

/** Kurallar metni; ilk madde kendine hediye ayarına göre değişir. */
export const rocketRules = (selfFuel = true) => [selfFuel ? RULE_SELF_ON : RULE_SELF_OFF, ...rocketRulesText.slice(1)];

export const rocketRulesText = [
  RULE_SELF_OFF,
  'Yakıt hedefe ulaşınca roket patlar; taşan yakıt bir sonraki seviyeye geçer. Her seviyenin ayrı hedefi ve ödülü vardır.',
  'Roketi patlatan, odanın sahibinin adıyla birlikte uygulamadaki tüm odalara duyurulur.',
  'En çok yakıt veren MVP olur ve MVP ödüllerini alır. İlk 3 kişi ödülü kesin alır; diğer katkı verenler ödül havuzundan rastgele kazanabilir.',
  'BUFF: odada art arda hediye (combo) başlatılınca 5 dakika boyunca yakıt 2 kat eklenir. BUFF sürerken yeniden tetiklenmez.',
  'Roket her gün 00:00\'da (Türkiye saati) sıfırlanır. Oda kapatılıp yeniden açılsa da roket kaldığı yerden devam eder. Gün bitince patlamamış roketin yakıtı silinir.',
  'Yalnızca bu odaya gönderilen hediyeler bu odanın roketini doldurur. Hileli işlemlerde ödüller geri alınır.',
];
