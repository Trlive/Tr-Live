// Ajans / yayıncı maaşları (v2.66: 44 seviyeli tablo, iki maaş yöntemi, ajans primi, asistan ve davet primleri).
import { query, tx } from '../../infrastructure/database/database.js';
import { fail } from '../../shared/errors/http.js';
import { periodBounds, parsePeriodKey, commissionFor, nextCommissionTier } from '../payroll/settlement.service.js';
import { loadPayConfig, gradesJson, hostPeriodMetrics, agencyGiftRows, eventCounts, estimateHosts, evaluateHost, evaluateVideoSide, videoRules } from '../payroll/agency_metrics.service.js';
import { evaluatePay, agencyPrim, methodChoice, paidCents, payLevelJson } from '../payroll/paytable.rules.js';
import { grantLevelRewards } from '../payroll/agency_rewards.service.js';
import { creditPeriod } from './usd_wallet.service.js';
import { getConfig } from '../system/app_config.service.js';
import { evaluateWeightedSalary, weightedJson } from '../payroll/salary_weights.rules.js';
import { netOfAdvance } from './instant_salary.rules.js';
import { assertFinanceOpen, earningsStart } from '../finance/finance_lock.service.js';

export const loadConfig = loadPayConfig;

export const configJson = (cfg) => ({
  // settings zaten salaryWeights ve salaryWeightedEnabled'ı taşıyor; payout_periods.config
  // bu nesneyi dondurduğu için kapanmış bir dönemin kuralları sonradan değişmiyor.
  // Sahibinin şartı: "ağırlık değişikliği yalnızca YENİ dönemlere uygulanır."
  settings: cfg.settings,
  payLevels: cfg.levels.map(payLevelJson),
  videoPayLevels: (cfg.videoLevels ?? cfg.levels).map(payLevelJson),
  agencyGrades: gradesJson(cfg.grades),
  // v2.65 ve öncesi uygulamalar için: maaş tablosu eski kademe biçiminde (Maaş 1), komisyon tablosu artık yok.
  salaryTiers: cfg.levels.map((l) => ({ level: l.level, hours: l.hours ?? 0, diamonds: String(l.diamonds), salaryCents: String(l.salary1Cents) })),
  commissionTiers: [],
});

/** Yayıncının güncel dönem ilerlemesi (Yayıncı Merkezi). host: { user_id, approved_at, pay_method_pref } */
export async function hostProgress(host, cfg, date = new Date(), run = query) {
  const b = periodBounds(cfg.settings.cycle, date);
  const x = (await estimateHosts([host], cfg, b, run)).get(host.user_id);
  return progressJson(x, cfg, b, host.pay_method_pref ?? 0);
}

export function progressJson(x, cfg, b, pref = 0) {
  const e = x.eval; const m = x.metrics;
  return {
    periodKey: b.key, cycle: b.cycle, startsAt: b.start, endsAt: b.end,
    daysLeft: Math.max(0, Math.ceil((new Date(b.end).getTime() - Date.now()) / 86400000)),
    seconds: m.seconds, todaySeconds: m.todaySeconds, validDays: m.validDays, gameSeconds: m.gameSeconds,
    diamonds: String(m.diamonds), balance: String(x.balance),
    level1: e.level1?.level ?? null, level2: e.level2?.level ?? null, method: e.method,
    salary1Cents: String(e.salary1), salary2Cents: String(e.salary2),
    tier: e.level?.level ?? null, current: e.level ? payLevelJson(e.level) : null,
    estimatedCents: String(e.salaryCents), baseCents: String(e.baseCents), atRisk: e.penalty,
    // Sesli / görüntülü ayrı hesap: estimatedCents iki tarafın toplamıdır.
    split: e.split === true,
    audio: { seconds: m.audio.seconds, validDays: m.audio.validDays, diamonds: String(m.audio.diamonds), level: e.level?.level ?? null, cents: String(e.audioCents ?? e.salaryCents), balanceShort: e.balanceShort === true },
    video: e.video ? {
      seconds: m.video.seconds, rawSeconds: m.video.rawSeconds, validDays: m.video.validDays, diamonds: String(m.video.diamonds),
      level: e.video.level?.level ?? null, cents: String(e.videoCents), shortfall: e.video.shortfall === true, balanceShort: e.video.balanceShort === true,
      blocked: e.video.blocked ? e.video.blocked.level : null, blockedBy: e.video.blockedBy,
      next: e.video.next ? { level: e.video.next.level, remaining: String(e.video.nextRemaining), salaryCents: String(paidCents(e.video.next, cfg.settings, 'video')) } : null,
    } : null,
    consumeDiamonds: String(e.consume),
    blocked: e.blocked ? payLevelJson(e.blocked) : null, blockedBy: e.blockedBy,
    hoursMet: !e.blockedBy.includes('hours'), eventsMet: e.eventsMet, eventCount: x.eventCount,
    requireOfficialEvents: cfg.settings.requireOfficialEvents, minEventCount: cfg.settings.minEventCount,
    next: e.next ? { ...payLevelJson(e.next), salaryCents: String(paidCents(e.next, cfg.settings)), remaining: String(e.nextRemaining) } : null,
    payPref: Number(pref) === 1 ? 1 : 0,
    requirements: {
      validDayMinutes: cfg.settings.validDayMinutes, requireGameHours: cfg.settings.requireGameHours, allowBalanceMethod: cfg.settings.allowBalanceMethod,
      methodChoice: methodChoice(cfg.settings),
    },
    currency: cfg.settings.currency,
  };
}

export const hostStatementJson = (x) => ({
  id: x.id, periodKey: x.period_key, startsAt: x.starts_at, endsAt: x.ends_at,
  userId: x.user_id, username: x.username, displayName: x.display_name ?? undefined, agencyId: x.agency_id, agencyName: x.agency_name ?? undefined,
  seconds: Number(x.seconds), diamonds: String(x.diamonds), tier: x.tier_level,
  validDays: x.valid_days ?? 0, gameSeconds: Number(x.game_seconds ?? 0), balanceDiamonds: String(x.balance_diamonds ?? 0),
  level1: x.level1 ?? null, level2: x.level2 ?? null, salary1Cents: String(x.salary1_cents ?? 0), salary2Cents: String(x.salary2_cents ?? 0),
  method: x.pay_method ?? null, consumedDiamonds: String(x.consumed_diamonds ?? 0), rewards: x.rewards ?? {},
  baseSalaryCents: String(x.base_salary_cents), penaltyApplied: x.penalty_applied, salaryCents: String(x.salary_cents), advanceCents: String(x.advance_cents ?? 0),
  eventsOk: x.events_ok, status: x.status, paidAt: x.paid_at, payNote: x.pay_note ?? null,
  // Görüntülü yayın ayrı hesaplanır: yalnız görüntülü yayın yapan yayıncının sesli seviyesi (tier) boştur.
  video: x.video_level == null ? null : { level: x.video_level, diamonds: String(x.video_diamonds ?? 0), cents: String(x.video_cents ?? 0) },
  convertedDiamonds: String(x.converted_diamonds ?? 0), convertedCoins: String(x.converted_coins ?? 0),
  // Ağırlıklı hak ediş. earnedBps null ise o dönemde bu hesap yapılmadı (sözleşme kademesi
  // atanmamış ya da dönem bu sürümden önce kapanmış) — 0 ile karıştırılmamalı.
  weighted: x.earned_bps == null ? null : {
    contractTier: x.contract_tier ?? null,
    baseCents: String(x.base_tier_cents ?? 0),
    earnedBps: x.earned_bps,
    earnedCents: String(x.weighted_cents ?? 0),
    required: { days: x.required_days ?? 0, seconds: Number(x.required_seconds ?? 0), diamonds: String(x.required_diamonds ?? 0) },
    diamondTargetOk: x.diamond_target_ok,
    parts: Array.isArray(x.weight_parts) ? x.weight_parts : [],
  },
  // Maaşı hangi hesap belirledi: 'weighted' ya da 'tier' (eski basamak hesabı).
  salaryBasis: x.salary_basis ?? 'tier',
});
export const agencyStatementJson = (x) => ({
  id: x.id, periodKey: x.period_key, startsAt: x.starts_at, endsAt: x.ends_at, agencyId: x.agency_id, agencyName: x.agency_name,
  teamDiamonds: String(x.team_diamonds), hostCount: x.host_count, commissionBps: x.commission_bps,
  commissionDiamonds: String(x.commission_diamonds),
  commissionCents: String(x.commission_cents ?? 0), assistantCents: String(x.assistant_cents ?? 0), ownerCents: String(x.owner_cents ?? 0),
  details: Array.isArray(x.details) ? x.details : [],
  status: x.status, paidAt: x.paid_at, payNote: x.pay_note ?? null,
});
export const assistantStatementJson = (x) => ({
  id: x.id, periodKey: x.period_key, startsAt: x.starts_at, endsAt: x.ends_at, agencyId: x.agency_id, agencyName: x.agency_name ?? undefined,
  userId: x.user_id, username: x.username ?? undefined, displayName: x.display_name ?? undefined,
  shareBps: x.share_bps, hostCount: x.host_count, baseCents: String(x.base_cents), amountCents: String(x.amount_cents),
  status: x.status, paidAt: x.paid_at, payNote: x.pay_note ?? null,
});
export const referralStatementJson = (x) => ({
  id: x.id, periodKey: x.period_key, startsAt: x.starts_at, endsAt: x.ends_at,
  agencyId: x.agency_id, agencyName: x.agency_name ?? undefined, invitedAgencyId: x.invited_agency_id, invitedAgencyName: x.invited_agency_name ?? undefined,
  baseCents: String(x.base_cents), bps: x.bps, amountCents: String(x.amount_cents),
  status: x.status, paidAt: x.paid_at, payNote: x.pay_note ?? null,
});

export const DIAMONDS_PER_COIN = 5n;

/**
 * Ay sonu: onaylı yayıncıların dönemden kalan elması Coin'e çevrilir (sahibinin kuralı: "maaş kotası kesilir, kalan elmas
 * Coin olarak hesaba düşer"; ör. 290 bin elmas, 200 bin kota → 200 bin maaşa, 90 bin → 18 bin Coin. Kota dolmadıysa
 * elmasın tamamı Coin'e döner, maaş yok).
 *
 * Yalnızca DÖNEMİN elması çevrilir: dönem bittikten sonra alınan hediyeler (kapanış geç çalıştıysa) bakiyeden ayrılır ve
 * yeni döneme kalır. 5'e bölünmeyen artık (1–4 elmas) bakiyede kalır. Maaşla düşülen kota elması bu noktada zaten
 * bakiyeden çıkmıştır. Aynı transaction içinde ve dönem satırına bağlı (period_diamond_conversions birincil anahtarı):
 * kapanış ikinci kez çalışamaz, çalışsa da aynı kullanıcıya iki kez yazılamaz.
 */
async function convertLeftoverDiamonds(c, periodId, b, skipIds = []) {
  const r = await c.query(
    `WITH cand AS (
       SELECT u.id, (GREATEST(u.diamonds - COALESCE(post.d, 0), 0) / $3)::bigint AS coins
       FROM broadcasters br JOIN users u ON u.id = br.user_id
       LEFT JOIN LATERAL (SELECT SUM(COALESCE(g.diamond_amount, g.coin_amount)) AS d FROM gift_transactions g
                          WHERE g.receiver_id = u.id AND g.created_at >= $2) post ON TRUE
       WHERE br.status = 'approved' AND u.diamonds >= $3 AND NOT (u.id = ANY($4::uuid[]))
     ), upd AS (
       UPDATE users u SET diamonds = u.diamonds - cand.coins * $3, coins = u.coins + cand.coins, updated_at = NOW()
       FROM cand WHERE u.id = cand.id AND cand.coins > 0 AND u.diamonds >= cand.coins * $3
       RETURNING u.id, cand.coins
     ), rec AS (
       INSERT INTO period_diamond_conversions(period_id, user_id, diamonds, coins)
       SELECT $1, id, coins * $3, coins FROM upd RETURNING user_id, diamonds, coins
     )
     SELECT user_id, diamonds::text, coins::text FROM rec`,
    [periodId, b.end, DIAMONDS_PER_COIN.toString(), skipIds],
  );
  if (!r.rowCount) return { users: 0, diamonds: 0n, coins: 0n };
  await c.query(
    `INSERT INTO wallet_transactions(user_id, transaction_type, coin_amount, diamond_amount, reference_id, description)
     SELECT v.id, 'diamond_exchange', v.coins, -v.diamonds, $1, $2 || ' ay sonu: ' || v.diamonds || ' Elmas → ' || v.coins || ' Coin'
     FROM unnest($3::uuid[], $4::bigint[], $5::bigint[]) AS v(id, diamonds, coins)`,
    [b.key, b.key, r.rows.map((x) => x.user_id), r.rows.map((x) => x.diamonds), r.rows.map((x) => x.coins)],
  );
  await c.query(
    `UPDATE host_statements s SET converted_diamonds = v.diamonds, converted_coins = v.coins
     FROM unnest($2::uuid[], $3::bigint[], $4::bigint[]) AS v(id, diamonds, coins) WHERE s.period_id = $1 AND s.user_id = v.id`,
    [periodId, r.rows.map((x) => x.user_id), r.rows.map((x) => x.diamonds), r.rows.map((x) => x.coins)],
  );
  let diamonds = 0n; let coins = 0n;
  for (const x of r.rows) { diamonds += BigInt(x.diamonds); coins += BigInt(x.coins); }
  return { users: r.rowCount, diamonds, coins, rows: r.rows };
}

/**
 * Görüntülü maaşın kotasını yayıncının ŞU ANKİ bakiyesinden koşullu UPDATE ile düşer (satır kilitlenmez: kapanış sürerken
 * yayıncıya hediye bekletilmez). Bakiye bu arada düştüyse (bozdurma) kalan bakiyenin karşıladığı seviyeye iner; o da
 * tutmazsa görüntülü maaş ödenmez. Dönüş: son değerlendirme (consume = gerçekten düşülen kota).
 */
async function consumeVideoQuota(c, { cfg, m, evOk, userId, periodKey, cap = null }) {
  // cap: canlıya geçiş dönemi — beta elması kota sayılmasın diye bakiye, canlı dönemde kazanılan kalan elmasla sınırlı.
  const readBalance = async () => {
    const raw = BigInt((await c.query(`SELECT diamonds FROM users WHERE id = $1`, [userId])).rows[0]?.diamonds ?? 0);
    return cap !== null && raw > cap ? cap : raw;
  };
  let v = evaluateVideoSide(cfg, m, { eventsOk: evOk, balance: await readBalance() });
  for (let i = 0; i < 2; i += 1) {
    if (v.consume <= 0n) return v;
    const r = await c.query(
      `UPDATE users SET diamonds = diamonds - $2, updated_at = NOW() WHERE id = $1 AND diamonds >= $2`, [userId, v.consume.toString()],
    );
    if (r.rowCount) {
      await c.query(
        `INSERT INTO wallet_transactions(user_id, transaction_type, diamond_amount, reference_id, description) VALUES($1,'salary_conversion',$2,$3,$4)`,
        [userId, (-v.consume).toString(), periodKey, `${periodKey} görüntülü maaşı: ${v.consume} elmas maaşa çevrildi`],
      );
      return v;
    }
    v = evaluateVideoSide(cfg, m, { eventsOk: evOk, balance: await readBalance() });
  }
  return evaluateVideoSide(cfg, m, { eventsOk: evOk, balance: 0n });
}

// Dönemi kapatır: yayıncı maaşları (iki yöntem; Yöntem 2'de elmas kotası bakiyeden düşülür), seviye ödülleri,
// ajans primleri (yayıncı başına), asistan payları ve davet primleri. Bitmemiş dönem force olmadan kapanmaz.
export async function closePeriod({ adminId, periodKey, force = false }) {
  const b = parsePeriodKey(periodKey);
  if (b.end > new Date() && !force) throw fail('Bu dönem henüz bitmedi.', 409);
  return tx(async (c) => {
    const run = (t, p) => c.query(t, p);
    // Finans kilidi: beta / acil kilitte dönem kapanmaz (maaş ve ajans primi alacağı doğmaz).
    await assertFinanceOpen('payroll', run);
    await assertFinanceOpen('agency_payout', run);
    // Beta bittiyse beta dönemindeki yayın süresi / hediye kazancı bu dönemin hesabına girmez.
    const es = await earningsStart(b.start, run);
    // Dönem kapanışı tüm yayıncıların ay verisini tarar: genel 30 sn sorgu sınırı bu işlemde 10 dk (yalnızca bu işlem için).
    await c.query(`SET LOCAL statement_timeout = '10min'`);
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('payout_close'))`);
    if ((await c.query(`SELECT 1 FROM payout_periods WHERE period_key = $1`, [b.key])).rowCount) throw fail('Bu dönem zaten kapatılmış.', 409);
    // Aylık ve haftalık dönemler karışırsa aynı hediyeler/mikrofon süresi iki kez ödenmesin: zaman aralığı çakışması reddedilir.
    const overlap = (await c.query(
      `SELECT period_key FROM payout_periods WHERE starts_at < $2 AND ends_at > $1 LIMIT 1`, [b.start, b.end],
    )).rows[0];
    if (overlap) throw fail(`Bu dönem, kapatılmış ${overlap.period_key} dönemiyle çakışıyor; aynı kazanç iki kez ödenemez.`, 409);
    const cfg = await loadPayConfig(run);
    const p = (await c.query(
      `INSERT INTO payout_periods(period_key, cycle, starts_at, ends_at, closed_by, config) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
      [b.key, b.cycle, b.start, b.end, adminId, JSON.stringify(configJson(cfg))],
    )).rows[0];

    // Ay içinde ödenen maaş avansları (instant_salary.service.js). Avans yazan servis aynı 'payout_close' kilidini alır;
    // yani buradaki toplam, kapanış sürerken değişemez. Özetteki salary_cents avans düşülmüş KALAN tutardır.
    const advRows = (await c.query(
      `SELECT user_id, SUM(cents)::text AS cents, SUM(diamonds_consumed)::text AS dc FROM salary_advances
       WHERE applied_period_id IS NULL AND created_at >= $1 AND created_at < $2 GROUP BY user_id`, [b.start, b.end],
    )).rows;
    const advances = new Map(advRows.map((r) => [r.user_id, BigInt(r.cents)]));
    const advConsumed = new Map(advRows.map((r) => [r.user_id, BigInt(r.dc)])); // avansla zaten Fasulyeye çevrilmiş elmas

    // ---- Yayıncılar ----
    const hosts = (await c.query(
      `SELECT b.user_id, b.agency_id, b.approved_at, b.pay_method_pref, b.contract_tier FROM broadcasters b
       WHERE b.status = 'approved' AND b.agency_id IS NOT NULL ORDER BY b.user_id`,
    )).rows;
    const metrics = await hostPeriodMetrics(hosts, es, b.end, cfg.settings.validDayMinutes, run, videoRules(cfg.settings));
    const ev = cfg.settings.requireOfficialEvents ? await eventCounts(hosts.map((h) => h.user_id), es, b.end, run) : new Map();
    let totalSalary = 0n; let hostCount = 0;
    const rewarded = []; const paidHosts = [];
    const convert = cfg.settings.monthEndDiamondConvert === true;
    const weightedHosts = []; // ağırlıklı maaş alanların elması Coin'e çevrilmez (maaşları elmastan değil sözleşme kademesinden)
    for (const h of hosts) {
      const m = metrics.get(h.user_id);
      if (m.seconds === 0 && m.diamonds === 0n) continue; // dönemde hiç yayın / hediye yoksa özet oluşmaz
      // Satır kilitlenmez (dönem kapanırken yayıncıya hediye bekletilmesin); Yöntem 2 düşümü aşağıda koşullu UPDATE ile yapılır.
      // Etkin bakiye = bakiye + avansla zaten düşülen elmas: avansın kendi düşümü "elmas bozdurma" şartını bozmasın.
      const ac = advConsumed.get(h.user_id) ?? 0n;
      const rawBalance = BigInt((await c.query(`SELECT diamonds FROM users WHERE id = $1`, [h.user_id])).rows[0]?.diamonds ?? 0) + ac;
      // Canlıya geçişin olduğu dönem (beta bitişi dönemin içinde): Yöntem 2'nin baktığı bakiye, beta bitişinden sonra
      // kazanılan elmasla sınırlıdır. Beta (test) hediyelerinden biriken elmas maaşa / kotaya sayılmaz. Sonraki dönemler aynen.
      const liveCap = es > b.start ? m.diamonds : null;
      const balance = liveCap !== null && rawBalance > liveCap ? liveCap : rawBalance;
      const evOk = !cfg.settings.requireOfficialEvents || (ev.get(h.user_id) ?? 0) >= cfg.settings.minEventCount;
      // Sesli ve görüntülü ayrı hesaplanır (ayar açıksa); e.salaryCents iki tarafın toplamıdır.
      let e = evaluateHost(cfg, m, { pref: h.pay_method_pref, eventsOk: evOk, balance });

      // ---- Ağırlıklı hak ediş (sahibinin maaş tasarımı) ----
      //
      // Temel maaş yayıncının SÖZLEŞME kademesinden geliyor; koşulları ne oranda
      // tamamladıysa o oranda hak ediyor. Sözleşme kademesi yoksa null döner ve o yayıncı
      // için ağırlıklı hesap yazılmaz (uydurma temel maaş üretmek yerine).
      const tier = h.contract_tier == null ? null : cfg.levels.find((l) => l.level === h.contract_tier) ?? null;
      const w = evaluateWeightedSalary({
        tier,
        metrics: { validDays: m.validDays, seconds: m.seconds, diamonds: m.diamonds },
        eventsOk: evOk,
        weights: cfg.settings.salaryWeights,
      });

      // Hangi hesap ÖDEMEYE esas: bayrak kapalıyken eski basamak hesabı ödüyor, ağırlıklı
      // hesap yalnızca yazılıp gösteriliyor. Böylece sahibi iki sayıyı gerçek veri üzerinde
      // karşılaştırdıktan sonra geçiş yapıyor. Ağırlıklı hesap yoksa (sözleşme kademesi
      // atanmamış) bayrak açık olsa da eski hesap ödüyor: maaşsız bırakmak kabul edilemez.
      const useWeighted = cfg.settings.salaryWeightedEnabled === true && w !== null;
      if (useWeighted) weightedHosts.push(h.user_id);

      // Yöntem 2 (elmas bakiyesini maaşa çevirme) YALNIZCA eski hesap öderken çalışır.
      //
      // Ağırlıklı hesapta maaş, sözleşme kademesinden geliyor; elmasla "maaş satın almak"
      // diye bir adım yok. İkisi birlikte çalışsaydı yayıncının elması düşülür, maaşı ise
      // ağırlıklı tutardan ödenirdi — yani elmasını alıp karşılığını vermemiş olurduk.
      // Yayıncı elmasını tutar, gelirini ayrıca bozdurmaya devam edebilir.
      let consumed = 0n;
      if (!useWeighted && e.method === 2) {
        // Avansla zaten düşülen elmas ikinci kez düşülmez; yalnızca kalanı düşülür.
        const need = e.consume > ac ? e.consume - ac : 0n;
        const r = need > 0n
          ? await c.query(
            `UPDATE users SET diamonds = diamonds - $2, updated_at = NOW() WHERE id = $1 AND diamonds >= $2 RETURNING diamonds`,
            [h.user_id, need.toString()],
          )
          : { rowCount: 1 };
        if (r.rowCount) {
          consumed = e.consume;
          if (need > 0n) {
            await c.query(
              `INSERT INTO wallet_transactions(user_id, transaction_type, diamond_amount, reference_id, description) VALUES($1,'salary_conversion',$2,$3,$4)`,
              [h.user_id, (-need).toString(), b.key, `${b.key} maaşı (Yöntem 2): ${need} elmas maaşa çevrildi`],
            );
          }
        } else {
          // Bakiye bu arada düştü (bozdurma). Ay sonu kuralında elmas düşülmeden maaş ödenmez: yalnızca avansla zaten
          // düşülmüş elmasın karşıladığı seviye kalır. Kural kapalıyken eskisi gibi Yöntem 1'e dönülür.
          e = convert ? evaluateHost(cfg, m, { pref: 1, eventsOk: evOk, balance: ac }) : evaluateHost(cfg, m, { pref: 1, eventsOk: evOk, balance });
          if (convert && e.method === 2 && e.consume <= ac) consumed = e.consume;
        }
      }
      // Görüntülü kota (ay sonu kuralı): sesli düşümden sonra kalan GERÇEK bakiyeden koşullu düşülür. Düşülemeyen kota
      // ödenmez: elması düşülmeden ödenen maaş, kalan elmas Coin'e çevrilince aynı elmasın iki kez ödenmesi olurdu.
      let videoConsumed = 0n;
      if (!useWeighted && convert && e.split && m.video.diamonds > 0n) {
        const v = await consumeVideoQuota(c, {
          cfg, m, evOk, userId: h.user_id, periodKey: b.key, cap: liveCap === null ? null : (liveCap > consumed ? liveCap - consumed : 0n),
        });
        videoConsumed = v.consume;
        e = { ...e, video: v, videoCents: v.salaryCents, salaryCents: e.audioCents + v.salaryCents, videoConsume: v.consume };
      }
      const rewards = e.level ? await grantLevelRewards(c, h.user_id, e.level) : {};
      if (Object.keys(rewards).length) rewarded.push(h.user_id);

      const paidCents = useWeighted ? w.earnedCents : e.salaryCents; // toplam hak ediş (denetim kaydı ve bildirimler bunu kullanır)
      const payableCents = netOfAdvance({ entitledCents: paidCents, advanceCents: advances.get(h.user_id) });

      totalSalary += paidCents;
      hostCount += 1;
      if (paidCents > 0n) paidHosts.push({ userId: h.user_id, cents: paidCents });
      await c.query(
        `INSERT INTO host_statements(period_id, user_id, agency_id, seconds, diamonds, tier_level, base_salary_cents, penalty_applied, salary_cents, events_ok,
           valid_days, game_seconds, balance_diamonds, level1, level2, salary1_cents, salary2_cents, pay_method, consumed_diamonds, rewards,
           audio_seconds, audio_diamonds, audio_cents, video_seconds, video_diamonds, video_level, video_cents, video_shortfall,
           contract_tier, base_tier_cents, required_days, required_seconds, required_diamonds, diamond_target_ok,
           earned_bps, weighted_cents, weight_parts, salary_basis)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,
           $29,$30,$31,$32,$33,$34,$35,$36,$37,$38)`,
        [p.id, h.user_id, h.agency_id, m.seconds, m.diamonds.toString(), e.level?.level ?? null, e.baseCents.toString(), e.penalty, payableCents.toString(), evOk,
          m.validDays, m.gameSeconds, balance.toString(), e.level1?.level ?? null, e.level2?.level ?? null, e.salary1.toString(), e.salary2.toString(),
          e.method, (consumed + videoConsumed).toString(), JSON.stringify(rewards),
          e.split ? m.audio.seconds : m.seconds, (e.split ? m.audio.diamonds : m.diamonds).toString(), e.audioCents.toString(),
          e.split ? m.video.seconds : 0, (e.split ? m.video.diamonds : 0n).toString(), e.video?.level?.level ?? null, e.videoCents.toString(), e.video?.shortfall === true,
          // Ağırlıklı hesap. Hepsi NULL olabilir: sözleşme kademesi atanmamış yayıncıda
          // ağırlıklı hesap yapılmadı demek. 0 yazmak "hak etmedi" ile karışırdı.
          h.contract_tier ?? null, w ? w.baseCents.toString() : null,
          w ? w.required.days : null, w ? w.required.seconds : null, w ? w.required.diamonds.toString() : null,
          w ? w.diamondTargetOk : null,
          w ? w.earnedBps : null, w ? w.earnedCents.toString() : null, w ? JSON.stringify(w.parts) : null,
          useWeighted ? 'weighted' : 'tier'],
      );
    }

    // Avansları özetlere işle ve "uygulandı" yap: bir daha hiçbir dönemden düşülmez.
    if (advances.size) {
      await c.query(
        `UPDATE host_statements s SET advance_cents = a.cents FROM (
           SELECT user_id, SUM(cents) AS cents FROM salary_advances
           WHERE applied_period_id IS NULL AND created_at >= $2 AND created_at < $3 GROUP BY user_id) a
         WHERE s.period_id = $1 AND s.user_id = a.user_id`, [p.id, b.start, b.end],
      );
      await c.query(`UPDATE salary_advances SET applied_period_id = $1 WHERE applied_period_id IS NULL AND created_at >= $2 AND created_at < $3`, [p.id, b.start, b.end]);
    }

    // ---- Ay sonu elmas kuralı: kalan dönem elması Coin'e (5 Elmas = 1 Coin), bakiye sıfırlanır ----
    const conversion = convert ? await convertLeftoverDiamonds(c, p.id, b, weightedHosts) : { users: 0, diamonds: 0n, coins: 0n };

    // ---- Ajans primleri (yayıncı başına: o ajanstayken aldığı elmasa göre), asistan payları ----
    const gifts = await agencyGiftRows(null, es, b.end, run); // beta dönemi hediyeleri ajans primine sayılmaz
    const agencies = (await c.query(`SELECT id, referrer_agency_id FROM agencies WHERE status = 'active'`)).rows;
    const invitedBy = new Map(); // userId → { agencyId, invitedBy }
    for (const r of (await c.query(`SELECT user_id, agency_id, invited_by FROM broadcasters WHERE agency_id IS NOT NULL AND invited_by IS NOT NULL`)).rows) {
      invitedBy.set(r.user_id, { agencyId: r.agency_id, by: r.invited_by });
    }
    const assistants = new Map(); // agencyId → Map userId → shareBps
    for (const r of (await c.query(`SELECT agency_id, user_id, share_bps FROM agency_assistants WHERE status = 'active'`)).rows) {
      if (!assistants.has(r.agency_id)) assistants.set(r.agency_id, new Map());
      assistants.get(r.agency_id).set(r.user_id, r.share_bps);
    }
    let agencyCount = 0; let totalPrim = 0n; let assistantCount = 0;
    const primByAgency = new Map();
    for (const a of agencies) {
      const users = gifts.get(a.id);
      if (!users || !users.size) continue;
      let team = 0n; let prim = 0n; const details = [];
      const asBase = new Map(); // assistant → { base, hosts }
      for (const [uid, u] of users) {
        const ap = agencyPrim(cfg.levels, u.total);
        team += u.total; prim += ap.cents;
        const inv = invitedBy.get(uid);
        const by = inv && inv.agencyId === a.id && assistants.get(a.id)?.has(inv.by) ? inv.by : null;
        details.push({ userId: uid, diamonds: String(u.total), level: ap.level, cents: String(ap.cents), assistantId: by });
        if (by && ap.cents > 0n) {
          const cur = asBase.get(by) ?? { base: 0n, hosts: 0 };
          cur.base += ap.cents; cur.hosts += 1;
          asBase.set(by, cur);
        }
      }
      let asTotal = 0n;
      for (const [uid, x] of asBase) {
        const bps = assistants.get(a.id).get(uid) ?? 0;
        const amount = (x.base * BigInt(bps)) / 10000n;
        asTotal += amount;
        await c.query(
          `INSERT INTO assistant_statements(period_id, agency_id, user_id, share_bps, host_count, base_cents, amount_cents) VALUES($1,$2,$3,$4,$5,$6,$7)`,
          [p.id, a.id, uid, bps, x.hosts, x.base.toString(), amount.toString()],
        );
        assistantCount += 1;
      }
      details.sort((x, y) => (BigInt(y.diamonds) > BigInt(x.diamonds) ? 1 : -1));
      await c.query(
        `INSERT INTO agency_statements(period_id, agency_id, team_diamonds, host_count, commission_bps, commission_diamonds,
           commission_cents, assistant_cents, owner_cents, details)
         VALUES($1,$2,$3,$4,0,0,$5,$6,$7,$8)`,
        [p.id, a.id, team.toString(), users.size, prim.toString(), asTotal.toString(), (prim - asTotal).toString(), JSON.stringify(details.slice(0, 500))],
      );
      primByAgency.set(a.id, prim);
      totalPrim += prim;
      agencyCount += 1;
    }

    // ---- Davet primleri: davet edilen ajansın priminden davet eden ajansa pay ----
    const active = new Set(agencies.map((a) => a.id));
    let referralCount = 0;
    for (const a of agencies) {
      if (!a.referrer_agency_id || !active.has(a.referrer_agency_id) || a.referrer_agency_id === a.id) continue;
      const base = primByAgency.get(a.id) ?? 0n;
      const amount = (base * BigInt(cfg.settings.referralBps)) / 10000n;
      if (amount <= 0n) continue;
      await c.query(
        `INSERT INTO referral_statements(period_id, agency_id, invited_agency_id, base_cents, bps, amount_cents) VALUES($1,$2,$3,$4,$5,$6)`,
        [p.id, a.referrer_agency_id, a.id, base.toString(), cfg.settings.referralBps, amount.toString()],
      );
      referralCount += 1;
    }

    await c.query(
      `INSERT INTO financial_audit_logs(admin_id, action, reference_type, reference_id, metadata) VALUES($1,'payout_period_close','payout_period',$2,$3)`,
      [adminId, p.id, JSON.stringify({ periodKey: b.key, hosts: hostCount, agencies: agencyCount, assistants: assistantCount, referrals: referralCount,
        totalSalaryCents: totalSalary.toString(), totalPrimCents: totalPrim.toString(),
        convertedUsers: conversion.users, convertedDiamonds: conversion.diamonds.toString(), convertedCoins: conversion.coins.toString() })],
    );
    // Maaş ve primler dolar cüzdanlarına yatar, özetler "ödendi" olur (ayar kapalıysa eskisi gibi bekler; admin elle işaretler).
    // KYC onayı olmayan yayıncının maaşı yatmaz; özeti bekler (admin KYC'yi onaylayıp özeti ödeyince cüzdana geçer).
    let credited = { count: 0, cents: 0n };
    if ((await getConfig()).usdAutoCredit !== false) {
      await c.query(`UPDATE payout_periods SET wallet_mode = TRUE WHERE id = $1`, [p.id]);
      credited = await creditPeriod(c, p.id, adminId);
    }
    return {
      walletCredits: credited.count, walletCents: credited.cents.toString(),
      periodId: p.id, periodKey: b.key, hostStatements: hostCount, agencyStatements: agencyCount, assistantStatements: assistantCount,
      referralStatements: referralCount, totalSalaryCents: totalSalary.toString(), totalPrimCents: totalPrim.toString(),
      convertedUsers: conversion.users, convertedDiamonds: conversion.diamonds.toString(), convertedCoins: conversion.coins.toString(),
      rewardedUserIds: rewarded, paidHosts: paidHosts.map((x) => ({ userId: x.userId, cents: x.cents.toString() })), currency: cfg.settings.currency,
    };
  });
}

export { commissionFor, nextCommissionTier };
