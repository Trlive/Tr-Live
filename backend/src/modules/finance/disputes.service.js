// G4: iade / ters ibraz / harcanmış Coin borcu / mahsup / geçici kısıtlama / manuel cihaz incelemesi.
//
// Coin hareketleri yalnız wallet_transactions'a EKLENEN ters kayıtlarla yapılır (refund_reversal, chargeback_reversal,
// debt_offset, chargeback_restore); bakiye mutabakatı (reconcile.service.js) bu kayıtları da toplar → fark oluşmaz.
// Bayi siparişlerinde geri alma bayi stokundan yapılır (dealer_transactions 'reversal' / 'debt_offset').
//
// Yaptırım: kaybedilen ters ibrazda hesap ban.service.suspendUser ile (çağıran verir) askıya alınır (tek ban uygulaması) ve hesabın son
// 365 gündeki cihazları ile aynı cihazı kullanan diğer hesaplar device_review_queue'ya YALNIZ inceleme için yazılır.
// IP / ortak Wi-Fi hiçbir yerde kullanılmaz; diğer hesaplara otomatik işlem yapılmaz.
import { query, tx } from '../../infrastructure/database/database.js';
import { fail } from '../../shared/errors/http.js';

const KINDS = new Set(['refund', 'partial_refund', 'chargeback']);
const DEVICE_LOOKBACK_DAYS = 365;
const coded = (msg, status, appCode) => Object.assign(fail(msg, status), { appCode });
const audit = (c, adminId, userId, action, refId, meta, amount = null) => c.query(
  `INSERT INTO financial_audit_logs(admin_id, user_id, action, reference_type, reference_id, amount_coins, metadata) VALUES($1,$2,$3,'payment_dispute',$4,$5,$6)`,
  [adminId, userId, action, refId, amount === null ? null : String(amount), JSON.stringify(meta ?? {})],
);

/** Siparişin Coin karşılığından iade tutarına düşen pay (tam iade = tamamı; kısmi = orantılı, aşağı yuvarlanır). */
export function coinsForAmount(totalCoins, orderMinor, amountMinor) {
  const t = BigInt(totalCoins); const o = BigInt(orderMinor); const a = BigInt(amountMinor);
  if (o <= 0n || a >= o) return t;
  return (t * a) / o;
}

/**
 * Kullanıcı bakiyesinden en fazla `coins` geri alır (bakiye eksiye düşmez); kalanı döndürür.
 * Kullanıcı satırı kilitlenir; hareket wallet_transactions'a eklenir.
 */
async function takeUserCoins(c, userId, coins, { type, ref, description }) {
  const u = (await c.query(`SELECT coins FROM users WHERE id = $1 FOR UPDATE`, [userId])).rows[0];
  if (!u) throw fail('Kullanıcı bulunamadı.', 404);
  const before = BigInt(u.coins);
  const take = before < coins ? before : coins;
  if (take > 0n) {
    await c.query(`UPDATE users SET coins = coins - $2, updated_at = NOW() WHERE id = $1`, [userId, take.toString()]);
    await c.query(
      `INSERT INTO wallet_transactions(user_id, transaction_type, coin_amount, reference_id, description) VALUES($1,$2,$3,$4,$5)`,
      [userId, type, (-take).toString(), ref, description],
    );
  }
  return { take, rest: coins - take, before, after: before - take };
}

async function takeDealerCoins(c, dealerId, coins, { type, orderId, description }) {
  const d = (await c.query(`SELECT coin_balance FROM dealer_accounts WHERE id = $1 FOR UPDATE`, [dealerId])).rows[0];
  if (!d) throw fail('Bayi bulunamadı.', 404);
  const before = BigInt(d.coin_balance);
  const take = before < coins ? before : coins;
  if (take > 0n) {
    // Stok maliyeti oransal düşmez: geri alınan Coin'in TRY maliyeti sipariş fiyatından ayrıca raporlanır (F5).
    await c.query(`UPDATE dealer_accounts SET coin_balance = coin_balance - $2 WHERE id = $1`, [dealerId, take.toString()]);
    await c.query(
      `INSERT INTO dealer_transactions(dealer_id, admin_id, type, coin_amount, description, order_id) VALUES($1,NULL,$2,$3,$4,$5)`,
      [dealerId, type, (-take).toString(), description, orderId],
    );
  }
  return { take, rest: coins - take, before, after: before - take };
}

/** Anlaşmazlığın Coin etkisini uygular: bakiyeden al, kalanı borca yaz. */
async function applyReversal(c, d, { orderRef, label }) {
  const target = BigInt(d.coins_target);
  if (target <= 0n) return { take: 0n, rest: 0n };
  const type = d.kind === 'chargeback' ? 'chargeback_reversal' : 'refund_reversal';
  const r = d.user_id
    ? await takeUserCoins(c, d.user_id, target, { type, ref: orderRef, description: `${label}: ${target} Coin geri alındı` })
    : await takeDealerCoins(c, d.dealer_id, target, { type: 'reversal', orderId: d.order_id, description: `${label}: ${target} Coin stoktan geri alındı` });
  if (r.rest > 0n) {
    await c.query(
      `INSERT INTO coin_debts(dispute_id, user_id, dealer_id, coins_owed) VALUES($1,$2,$3,$4) ON CONFLICT (dispute_id) DO NOTHING`,
      [d.id, d.user_id, d.user_id ? null : d.dealer_id, r.rest.toString()],
    );
  }
  await c.query(`UPDATE payment_disputes SET coins_reversed = $2, coins_debt = $3 WHERE id = $1`, [d.id, r.take.toString(), r.rest.toString()]);
  return r;
}

async function addRestrictions(c, userId, disputeId, actorId, reason, kinds) {
  for (const kind of kinds) {
    await c.query(
      `INSERT INTO finance_restrictions(user_id, kind, dispute_id, reason, created_by)
       SELECT $1::uuid, $2::text, $3::uuid, $4::text, $5::uuid
       WHERE NOT EXISTS (SELECT 1 FROM finance_restrictions WHERE user_id = $1::uuid AND kind = $2::text
                           AND dispute_id IS NOT DISTINCT FROM $3::uuid AND lifted_at IS NULL)`,
      [userId, kind, disputeId, reason, actorId],
    );
  }
}

/** Kullanıcının etkin kısıtlaması var mı (hediye / satın alma / hakediş)? */
export async function hasRestriction(run, userId, kind) {
  const r = await run(`SELECT 1 FROM finance_restrictions WHERE user_id = $1 AND kind = $2 AND lifted_at IS NULL LIMIT 1`, [userId, kind]);
  return r.rowCount > 0;
}
export async function assertNotRestricted(run, userId, kind) {
  if (await hasRestriction(run, userId, kind)) {
    const msg = kind === 'gift_send' ? 'Hesabında incelenen bir ödeme var; inceleme bitene kadar hediye gönderemezsin.'
      : kind === 'purchase' ? 'Hesabında incelenen bir ödeme var; inceleme bitene kadar yeni yükleme yapılamaz.'
        : 'Hakediş ödemesi inceleme nedeniyle bekletiliyor.';
    throw coded(msg, 403, 'finance_restricted');
  }
}
/** SQL parçası: verilen kullanıcı ifadesi için etkin 'payout' kısıtlaması var mı (toplu "ödendi" işaretlemede). */
export const PAYOUT_HELD_SQL = (userExpr) => `EXISTS (SELECT 1 FROM finance_restrictions fr WHERE fr.user_id = ${userExpr} AND fr.kind = 'payout' AND fr.lifted_at IS NULL)`;
/** Hakediş ödemesi bekletilen kullanıcılar (dönem ödemesi bunları atlar; özet 'pending' kalır). */
export async function payoutHeldUsers(run) {
  return new Set((await run(`SELECT DISTINCT user_id FROM finance_restrictions WHERE kind = 'payout' AND lifted_at IS NULL`)).rows.map((r) => r.user_id));
}

/**
 * Yeni iade / ters ibraz kaydı.
 *  refund / partial_refund → hemen 'completed': Coin geri alınır, yetmeyen kısım borç olur.
 *  chargeback → 'open': Coin'e dokunulmaz; restrict=true ise hediye + satın alma geçici kısıtlanır.
 * Aynı (provider, providerRef) ikinci kez gelirse aynı kayıt döner; tutarı farklıysa 409.
 */
export async function openDispute(actorId, { orderNo = null, playToken = null, kind, amountMinor, providerRef = null, note = null, restrict = false, evidenceRef = null }) {
  if (!KINDS.has(kind)) throw fail('Tür geçersiz.');
  if (!orderNo === !playToken) throw fail('Sipariş numarası ya da Play satın alma belirtilmeli.');
  return tx(async (c) => {
    let src;
    if (orderNo) {
      const o = (await c.query(`SELECT * FROM payment_orders WHERE order_no = $1 FOR UPDATE`, [orderNo])).rows[0];
      if (!o) throw fail('Sipariş bulunamadı.', 404);
      if (o.status !== 'paid') throw fail('Yalnız ödenmiş siparişe iade / ters ibraz açılabilir.', 409);
      src = { source: 'payment_order', orderId: o.id, playToken: null, userId: o.kind === 'user' ? o.user_id : null, dealerId: o.kind === 'dealer' ? o.dealer_id : null,
        totalMinor: BigInt(o.amount_minor), currency: o.currency, provider: o.provider, coins: BigInt(o.coins) + BigInt(o.bonus_coins), ref: o.order_no };
    } else {
      const p = (await c.query(`SELECT * FROM play_purchases WHERE purchase_token = $1 FOR UPDATE`, [playToken])).rows[0];
      if (!p) throw fail('Satın alma bulunamadı.', 404);
      src = { source: 'play_purchase', orderId: null, playToken, userId: p.user_id, dealerId: null,
        totalMinor: p.list_price_minor == null ? null : BigInt(p.list_price_minor), currency: p.list_currency ?? null, provider: 'google_play', coins: BigInt(p.coins), ref: p.order_id ?? playToken.slice(0, 40) };
    }
    const amount = amountMinor == null ? src.totalMinor ?? 0n : BigInt(amountMinor);
    if (amount < 0n) throw fail('Tutar geçersiz.');
    if (kind === 'partial_refund' && (src.totalMinor == null || amount <= 0n || amount >= src.totalMinor)) throw fail('Kısmi iade tutarı 0 ile sipariş tutarı arasında olmalı.');

    if (providerRef) {
      const dup = (await c.query(`SELECT * FROM payment_disputes WHERE provider = $1 AND provider_ref = $2`, [src.provider, providerRef])).rows[0];
      if (dup) {
        if (BigInt(dup.amount_minor) !== amount || dup.kind !== kind) throw coded('Aynı sağlayıcı bildirimi farklı tutar/tür ile geldi.', 409, 'dispute_conflict');
        return { already: true, dispute: disputeJson(dup) };
      }
    }
    // Toplam sınırı: iade (tamamlanan) + açık ya da kaybedilen ters ibraz toplamı sipariş tutarını aşamaz.
    if (src.totalMinor != null) {
      const used = BigInt((await c.query(
        `SELECT COALESCE(SUM(amount_minor),0)::bigint AS s FROM payment_disputes
         WHERE (order_id = $1 OR play_token = $2) AND status IN ('open','lost','completed')`, [src.orderId, src.playToken],
      )).rows[0].s);
      if (used + amount > src.totalMinor) throw coded(`İade/ters ibraz toplamı sipariş tutarını aşıyor (kalan ${src.totalMinor - used}).`, 409, 'dispute_over_limit');
    } else if (src.source === 'play_purchase') {
      const any = (await c.query(`SELECT 1 FROM payment_disputes WHERE play_token = $1 AND status IN ('open','lost','completed')`, [playToken])).rowCount;
      if (any) throw coded('Bu satın alma için zaten iade/ters ibraz kaydı var.', 409, 'dispute_over_limit');
    }
    // Coin hedefi: daha önce geri alınmış Coin'ler düşülür (toplam asla sipariş Coin'ini aşmaz).
    const prevCoins = BigInt((await c.query(
      `SELECT COALESCE(SUM(coins_target),0)::bigint AS s FROM payment_disputes WHERE (order_id = $1 OR play_token = $2) AND status IN ('lost','completed')`,
      [src.orderId, src.playToken],
    )).rows[0].s);
    const raw = src.totalMinor == null ? src.coins : coinsForAmount(src.coins, src.totalMinor, amount);
    const coinsTarget = raw > src.coins - prevCoins ? src.coins - prevCoins : raw;
    const status = kind === 'chargeback' ? 'open' : 'completed';
    const d = (await c.query(
      `INSERT INTO payment_disputes(source, order_id, play_token, user_id, dealer_id, kind, status, amount_minor, currency, coins_target,
         provider, provider_ref, restrict_user, opened_by, evidence_ref, note, decided_by, decided_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *`,
      [src.source, src.orderId, src.playToken, src.userId, src.dealerId, kind, status, amount.toString(), src.currency, coinsTarget.toString(),
        src.provider, providerRef, Boolean(restrict && src.userId), actorId, evidenceRef, note,
        status === 'completed' ? actorId : null, status === 'completed' ? new Date() : null],
    )).rows[0];
    if (status === 'completed') await applyReversal(c, d, { orderRef: src.ref, label: kind === 'refund' ? 'İade' : 'Kısmi iade' });
    if (restrict && src.userId && kind === 'chargeback') {
      await addRestrictions(c, src.userId, d.id, actorId, 'Ters ibraz incelemesi', ['gift_send', 'purchase']);
    }
    await audit(c, actorId, src.userId, `dispute_${kind}_opened`, d.id, { orderRef: src.ref, amountMinor: amount.toString(), currency: src.currency, providerRef, restrict: Boolean(restrict) }, coinsTarget);
    return { already: false, dispute: disputeJson((await c.query(`SELECT * FROM payment_disputes WHERE id = $1`, [d.id])).rows[0]) };
  });
}

/** Ters ibraz sonucu: won (lehimize) / lost (aleyhimize) / cancelled (sağlayıcı geri çekti). lost → won da desteklenir. */
// `suspend`: users/ban.service.suspendUser — çağıran (admin rotası) verir; finance → users bağımlılığı (modül döngüsü)
// kurulmaz. 'lost' sonucunda verilmemişse işlem hiç başlamaz (yaptırımsız sonuçlandırma olmasın).
export async function decideDispute(actorId, id, { outcome, note = null, evidenceRef = null }, { suspend } = {}) {
  if (!['won', 'lost', 'cancelled'].includes(outcome)) throw fail('Sonuç geçersiz.');
  if (outcome === 'lost' && typeof suspend !== 'function') throw new Error('decideDispute: suspend gerekli');
  const after = await tx(async (c) => {
    const d = (await c.query(`SELECT * FROM payment_disputes WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!d) throw fail('Kayıt bulunamadı.', 404);
    if (d.kind !== 'chargeback') throw fail('Yalnız ters ibraz kayıtları sonuçlandırılır.', 409);
    // Yaptırım sonuç kaydından SONRA ayrı işlemde uygulanır. O adım yarıda kaldıysa (sunucu kesintisi) kayıt 'lost', hesap açık
    // kalırdı: hiç uygulanmamış yaptırım aynı kararla yeniden istenebilir. Coin geri alımı yinelenmez; elle açılan hesap da
    // yeniden kapatılmaz (yaptırımın denetim kaydı varsa bu yol kapalıdır).
    if (d.status === 'lost' && outcome === 'lost' && d.user_id && await sanctionMissing(c, d)) {
      return { d, ban: true, row: d };
    }
    const ok = (d.status === 'open') || (d.status === 'lost' && outcome === 'won');
    if (!ok) throw fail(`Bu kayıt ${d.status} durumunda; ${outcome} yapılamaz.`, 409);
    const ref = d.order_id
      ? (await c.query(`SELECT order_no FROM payment_orders WHERE id = $1`, [d.order_id])).rows[0]?.order_no
      : d.play_token.slice(0, 40);
    await c.query(`UPDATE payment_disputes SET status = $2, decided_by = $3, decided_at = NOW(), note = COALESCE($4, note), evidence_ref = COALESCE($5, evidence_ref) WHERE id = $1`,
      [id, outcome, actorId, note, evidenceRef]);
    let ban = false;
    if (outcome === 'lost') {
      await applyReversal(c, d, { orderRef: ref, label: 'Ters ibraz (kaybedildi)' });
      if (d.user_id) {
        ban = true;
        await queueDeviceReview(c, d.id, d.user_id);
      }
    }
    if (outcome === 'won' && d.status === 'lost') await restoreAfterWin(c, d, actorId, ref);
    if (outcome !== 'lost' && d.user_id) {
      await c.query(`UPDATE finance_restrictions SET lifted_at = NOW(), lifted_by = $2, lift_note = $3 WHERE dispute_id = $1 AND lifted_at IS NULL`,
        [id, actorId, `Ters ibraz ${outcome}`]);
    }
    await audit(c, actorId, d.user_id, `dispute_chargeback_${outcome}`, id, { previous: d.status, note, evidenceRef });
    return { d, ban, row: (await c.query(`SELECT * FROM payment_disputes WHERE id = $1`, [id])).rows[0] };
  });
  // Yaptırım commit'ten sonra (ban.service kendi işleminde çalışır ve yan etkileri sonra uygular).
  if (after.ban) {
    await suspend({ userId: after.d.user_id, byUserId: actorId, byRole: 'owner', until: null, reason: `chargeback:${id}`, auditAction: 'chargeback_ban' });
  }
  if (outcome === 'won' && after.d.status === 'lost' && after.d.user_id) {
    // Yalnız bu ters ibraz nedeniyle konmuş ban kaldırılır; başka gerekçeli bana dokunulmaz.
    await query(`UPDATE users SET account_status = 'active', banned_until = NULL, ban_reason = NULL, banned_by = NULL, updated_at = NOW()
                 WHERE id = $1 AND account_status = 'banned' AND ban_reason = $2`, [after.d.user_id, `chargeback:${id}`]);
  }
  return disputeJson(after.row);
}

/** Kaybedilen ters ibrazın hesap yaptırımı hiç uygulanmamış mı (hesap etkin ve yaptırımın denetim kaydı yok). */
async function sanctionMissing(c, d) {
  return (await c.query(
    `SELECT 1 FROM users u WHERE u.id = $1 AND u.account_status = 'active' AND NOT EXISTS (
       SELECT 1 FROM financial_audit_logs l WHERE l.user_id = u.id AND l.action = 'chargeback_ban' AND l.metadata->>'reason' = $2)`,
    [d.user_id, `chargeback:${d.id}`],
  )).rowCount > 0;
}

/** lost → won: geri alınan ve mahsupla tahsil edilen Coin iade edilir, açık borç silinir (waived). */
async function restoreAfterWin(c, d, actorId, ref) {
  // Önce bakiye satırı, sonra borç: Coin yüklemesi de bu sırayla kilitler (offsetCoinDebt / offsetDealerDebt).
  if (d.user_id) await c.query(`SELECT 1 FROM users WHERE id = $1 FOR UPDATE`, [d.user_id]);
  else await c.query(`SELECT 1 FROM dealer_accounts WHERE id = $1 FOR UPDATE`, [d.dealer_id]);
  const debt = (await c.query(`SELECT * FROM coin_debts WHERE dispute_id = $1 FOR UPDATE`, [d.id])).rows[0];
  const restore = BigInt(d.coins_reversed) + BigInt(debt?.coins_recovered ?? 0);
  if (debt && debt.status === 'open') {
    await c.query(`UPDATE coin_debts SET status = 'waived', closed_by = $2, closed_at = NOW(), note = 'Ters ibraz kazanıldı' WHERE id = $1`, [debt.id, actorId]);
  }
  if (restore <= 0n) return;
  if (d.user_id) {
    await c.query(`UPDATE users SET coins = coins + $2, updated_at = NOW() WHERE id = $1`, [d.user_id, restore.toString()]);
    await c.query(`INSERT INTO wallet_transactions(user_id, transaction_type, coin_amount, reference_id, description) VALUES($1,'chargeback_restore',$2,$3,$4)`,
      [d.user_id, restore.toString(), ref, `Ters ibraz lehine sonuçlandı: ${restore} Coin iade edildi`]);
  } else {
    await c.query(`UPDATE dealer_accounts SET coin_balance = coin_balance + $2 WHERE id = $1`, [d.dealer_id, restore.toString()]);
    await c.query(`INSERT INTO dealer_transactions(dealer_id, admin_id, type, coin_amount, description, order_id) VALUES($1,$2,'reversal',$3,$4,$5)`,
      [d.dealer_id, actorId, restore.toString(), `Ters ibraz lehine sonuçlandı: ${restore} Coin stoka iade`, d.order_id]);
  }
}

/**
 * Google Play iadesi (voided purchase) için kayıt: play_billing.clawback Coin'i zaten geri aldı (take); burada iade kaydı
 * ve yetmeyen kısım için borç yazılır. Aynı satın alma için ikinci kayıt oluşmaz (uq_payment_disputes_play).
 */
export async function recordPlayRefund(c, p, take) {
  const coins = BigInt(p.coins); const taken = BigInt(take);
  const rest = coins > taken ? coins - taken : 0n;
  const d = (await c.query(
    `INSERT INTO payment_disputes(source, play_token, user_id, kind, status, amount_minor, currency, coins_target, coins_reversed, coins_debt, provider, decided_at, note)
     VALUES('play_purchase',$1,$2,'refund','completed',$3,$4,$5,$6,$7,'google_play',NOW(),'Google Play iadesi (otomatik)')
     ON CONFLICT DO NOTHING RETURNING id`,
    [p.purchase_token, p.user_id, String(p.list_price_minor ?? 0), p.list_currency ?? null, coins.toString(), taken.toString(), rest.toString()],
  )).rows[0];
  if (d && rest > 0n) {
    await c.query(`INSERT INTO coin_debts(dispute_id, user_id, coins_owed) VALUES($1,$2,$3) ON CONFLICT (dispute_id) DO NOTHING`, [d.id, p.user_id, rest.toString()]);
  }
  return d?.id ?? null;
}

/** 365 günlük cihaz inceleme listesi (yalnız user_sessions.device_id; IP kullanılmaz). */
export async function queueDeviceReview(c, disputeId, userId) {
  // Hesabın kendi cihazları
  await c.query(
    `INSERT INTO device_review_queue(dispute_id, source_user_id, device_id, related_user_id, sessions, first_seen, last_seen)
     SELECT $1, $2, s.device_id, NULL, COUNT(*)::int, MIN(s.created_at), MAX(s.last_used_at)
       FROM user_sessions s WHERE s.user_id = $2 AND s.device_id IS NOT NULL AND s.last_used_at > NOW() - make_interval(days => $3)
      GROUP BY s.device_id
     ON CONFLICT DO NOTHING`, [disputeId, userId, DEVICE_LOOKBACK_DAYS],
  );
  // Aynı cihazı (aynı device_id) son 365 günde kullanan diğer hesaplar
  await c.query(
    `INSERT INTO device_review_queue(dispute_id, source_user_id, device_id, related_user_id, sessions, first_seen, last_seen)
     SELECT $1, $2, o.device_id, o.user_id, COUNT(*)::int, MIN(o.created_at), MAX(o.last_used_at)
       FROM user_sessions o
      WHERE o.device_id IN (SELECT DISTINCT device_id FROM user_sessions WHERE user_id = $2 AND device_id IS NOT NULL AND last_used_at > NOW() - make_interval(days => $3))
        AND o.user_id <> $2 AND o.last_used_at > NOW() - make_interval(days => $3)
      GROUP BY o.device_id, o.user_id
     ON CONFLICT DO NOTHING`, [disputeId, userId, DEVICE_LOOKBACK_DAYS],
  );
}

/**
 * Yükleme sonrası borç mahsubu (aynı işlem içinde, Coin yazıldıktan HEMEN sonra çağrılır).
 * Açık borçlar en eskiden başlayarak kapanır; bakiye eksiye düşmez. Aynı yükleme (refType+refId) aynı borçtan iki kez
 * düşülemez (coin_debt_offsets tekil). Döner: { offset, balance } (balance: mahsup sonrası Coin bakiyesi).
 */
export async function offsetCoinDebt(c, userId, { refType, refId }) {
  const debts = (await c.query(
    `SELECT id, coins_owed, coins_recovered FROM coin_debts WHERE user_id = $1 AND status = 'open' ORDER BY created_at, id FOR UPDATE`, [userId],
  )).rows;
  const bal = BigInt((await c.query(`SELECT coins FROM users WHERE id = $1`, [userId])).rows[0]?.coins ?? 0);
  if (!debts.length) return { offset: 0n, balance: bal };
  let balance = bal;
  let total = 0n;
  for (const d of debts) {
    if (balance <= 0n) break;
    const remaining = BigInt(d.coins_owed) - BigInt(d.coins_recovered);
    const take = remaining < balance ? remaining : balance;
    if (take <= 0n) continue;
    const ins = await c.query(`INSERT INTO coin_debt_offsets(debt_id, coins, ref_type, ref_id) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [d.id, take.toString(), refType, String(refId)]);
    if (!ins.rowCount) continue;
    await c.query(
      `UPDATE coin_debts SET coins_recovered = coins_recovered + $2, status = CASE WHEN coins_recovered + $2 >= coins_owed THEN 'settled' ELSE status END,
              closed_at = CASE WHEN coins_recovered + $2 >= coins_owed THEN NOW() ELSE closed_at END WHERE id = $1`, [d.id, take.toString()],
    );
    balance -= take;
    total += take;
  }
  if (total > 0n) {
    await c.query(`UPDATE users SET coins = coins - $2, updated_at = NOW() WHERE id = $1`, [userId, total.toString()]);
    await c.query(`INSERT INTO wallet_transactions(user_id, transaction_type, coin_amount, reference_id, description) VALUES($1,'debt_offset',$2,$3,$4)`,
      [userId, (-total).toString(), String(refId).slice(0, 120), `Önceki iade/ters ibraz borcu mahsubu: ${total} Coin`]);
    await c.query(
      `INSERT INTO financial_audit_logs(admin_id, user_id, action, reference_type, reference_id, amount_coins, balance_before, balance_after, metadata)
       VALUES(NULL,$1,'coin_debt_offset',$2,NULL,$3,$4,$5,$6)`,
      [userId, refType, (-total).toString(), bal.toString(), balance.toString(), JSON.stringify({ refId: String(refId) })],
    );
  }
  return { offset: total, balance };
}

/** Bayi stok alımı sonrası bayi borcu mahsubu (aynı ilke, stok üzerinden). */
export async function offsetDealerDebt(c, dealerId, { refType, refId, orderId = null }) {
  const debts = (await c.query(
    `SELECT id, coins_owed, coins_recovered FROM coin_debts WHERE dealer_id = $1 AND status = 'open' ORDER BY created_at, id FOR UPDATE`, [dealerId],
  )).rows;
  if (!debts.length) return { offset: 0n };
  let balance = BigInt((await c.query(`SELECT coin_balance FROM dealer_accounts WHERE id = $1`, [dealerId])).rows[0]?.coin_balance ?? 0);
  let total = 0n;
  for (const d of debts) {
    if (balance <= 0n) break;
    const remaining = BigInt(d.coins_owed) - BigInt(d.coins_recovered);
    const take = remaining < balance ? remaining : balance;
    if (take <= 0n) continue;
    const ins = await c.query(`INSERT INTO coin_debt_offsets(debt_id, coins, ref_type, ref_id) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [d.id, take.toString(), refType, String(refId)]);
    if (!ins.rowCount) continue;
    await c.query(
      `UPDATE coin_debts SET coins_recovered = coins_recovered + $2, status = CASE WHEN coins_recovered + $2 >= coins_owed THEN 'settled' ELSE status END,
              closed_at = CASE WHEN coins_recovered + $2 >= coins_owed THEN NOW() ELSE closed_at END WHERE id = $1`, [d.id, take.toString()],
    );
    balance -= take; total += take;
  }
  if (total > 0n) {
    await c.query(`UPDATE dealer_accounts SET coin_balance = coin_balance - $2 WHERE id = $1`, [dealerId, total.toString()]);
    await c.query(`INSERT INTO dealer_transactions(dealer_id, admin_id, type, coin_amount, description, order_id) VALUES($1,NULL,'debt_offset',$2,$3,$4)`,
      [dealerId, (-total).toString(), `Önceki iade/ters ibraz borcu mahsubu: ${total} Coin`, orderId]);
  }
  return { offset: total };
}

/** Owner: borcu siler (ör. hatalı kayıt). Tahsil edilmiş kısım iade edilmez; gerekçe zorunlu. */
export async function waiveDebt(actorId, id, note) {
  if (!note || String(note).trim().length < 3) throw fail('Gerekçe zorunlu.');
  return tx(async (c) => {
    const d = (await c.query(`SELECT * FROM coin_debts WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!d) throw fail('Borç bulunamadı.', 404);
    if (d.status !== 'open') throw fail('Borç açık değil.', 409);
    await c.query(`UPDATE coin_debts SET status = 'waived', closed_by = $2, closed_at = NOW(), note = $3 WHERE id = $1`, [id, actorId, note]);
    await audit(c, actorId, d.user_id, 'coin_debt_waived', d.dispute_id, { debtId: id, owed: String(d.coins_owed), recovered: String(d.coins_recovered), note });
    return { id, status: 'waived' };
  });
}

/** Owner: elle kısıtlama (ör. hakediş bekletme) ekle / kaldır. */
export async function addRestriction(actorId, { userId, kind, reason, disputeId = null }) {
  if (!['gift_send', 'purchase', 'payout'].includes(kind)) throw fail('Kısıtlama türü geçersiz.');
  if (!reason || String(reason).trim().length < 3) throw fail('Gerekçe zorunlu.');
  return tx(async (c) => {
    await addRestrictions(c, userId, disputeId, actorId, reason, [kind]);
    const r = (await c.query(
      `SELECT * FROM finance_restrictions WHERE user_id = $1 AND kind = $2 AND dispute_id IS NOT DISTINCT FROM $3::uuid AND lifted_at IS NULL ORDER BY created_at DESC LIMIT 1`,
      [userId, kind, disputeId],
    )).rows[0];
    await audit(c, actorId, userId, 'finance_restriction_added', disputeId, { kind, reason });
    return { id: r.id, userId, kind, reason: r.reason, createdAt: r.created_at };
  });
}
export async function liftRestriction(actorId, id, note) {
  return tx(async (c) => {
    const r = (await c.query(`UPDATE finance_restrictions SET lifted_at = NOW(), lifted_by = $2, lift_note = $3 WHERE id = $1 AND lifted_at IS NULL RETURNING *`, [id, actorId, note ?? null])).rows[0];
    if (!r) throw fail('Kısıtlama bulunamadı.', 404);
    await audit(c, actorId, r.user_id, 'finance_restriction_lifted', r.dispute_id, { kind: r.kind, note });
    return { id, lifted: true };
  });
}

export async function decideDeviceReview(actorId, id, { status, note }) {
  if (!['dismissed', 'actioned'].includes(status)) throw fail('Durum geçersiz.');
  if (!note || String(note).trim().length < 3) throw fail('Gerekçe zorunlu.');
  const r = (await query(`UPDATE device_review_queue SET status = $2, decided_by = $3, decided_at = NOW(), note = $4 WHERE id = $1 AND status = 'open' RETURNING *`, [id, status, actorId, note])).rows[0];
  if (!r) throw fail('Kayıt bulunamadı.', 404);
  await query(`INSERT INTO financial_audit_logs(admin_id, user_id, action, reference_type, reference_id, metadata) VALUES($1,$2,'device_review_decided','payment_dispute',$3,$4)`,
    [actorId, r.related_user_id ?? r.source_user_id, r.dispute_id, JSON.stringify({ status, note, deviceIdSuffix: String(r.device_id).slice(-4) })]);
  return { id, status };
}

export const disputeJson = (d) => d && ({
  id: d.id, source: d.source, orderId: d.order_id, playToken: d.play_token ? `…${d.play_token.slice(-8)}` : null, userId: d.user_id, dealerId: d.dealer_id,
  kind: d.kind, status: d.status, amountMinor: String(d.amount_minor), currency: d.currency, coinsTarget: String(d.coins_target),
  coinsReversed: String(d.coins_reversed), coinsDebt: String(d.coins_debt), provider: d.provider, providerRef: d.provider_ref,
  restrictUser: d.restrict_user, decidedAt: d.decided_at, evidenceRef: d.evidence_ref, note: d.note, createdAt: d.created_at,
});

export async function listDisputes({ status = null, limit = 200 } = {}) {
  const r = await query(`SELECT * FROM payment_disputes WHERE ($1::text IS NULL OR status = $1) ORDER BY created_at DESC LIMIT $2`, [status, Math.min(500, Number(limit) || 200)]);
  return r.rows.map(disputeJson);
}
export async function listDebts({ status = 'open', limit = 200 } = {}) {
  const r = await query(
    `SELECT d.*, u.username, a.name AS dealer_name FROM coin_debts d LEFT JOIN users u ON u.id = d.user_id LEFT JOIN dealer_accounts a ON a.id = d.dealer_id
     WHERE ($1::text IS NULL OR d.status = $1) ORDER BY d.created_at DESC LIMIT $2`, [status, Math.min(500, Number(limit) || 200)],
  );
  return r.rows.map((d) => ({ id: d.id, disputeId: d.dispute_id, userId: d.user_id, username: d.username ?? null, dealerId: d.dealer_id, dealerName: d.dealer_name ?? null,
    coinsOwed: String(d.coins_owed), coinsRecovered: String(d.coins_recovered), status: d.status, note: d.note, createdAt: d.created_at, closedAt: d.closed_at }));
}
export async function listRestrictions({ active = true } = {}) {
  const r = await query(
    `SELECT f.*, u.username FROM finance_restrictions f JOIN users u ON u.id = f.user_id WHERE ($1::bool IS FALSE OR f.lifted_at IS NULL) ORDER BY f.created_at DESC LIMIT 300`, [active],
  );
  return r.rows.map((f) => ({ id: f.id, userId: f.user_id, username: f.username, kind: f.kind, disputeId: f.dispute_id, reason: f.reason, createdAt: f.created_at, liftedAt: f.lifted_at }));
}
export async function listDeviceReview({ status = 'open' } = {}) {
  const r = await query(
    `SELECT q.*, su.username AS source_username, ru.username AS related_username FROM device_review_queue q
       JOIN users su ON su.id = q.source_user_id LEFT JOIN users ru ON ru.id = q.related_user_id
      WHERE ($1::text IS NULL OR q.status = $1) ORDER BY q.created_at DESC LIMIT 300`, [status],
  );
  // Cihaz kimliği tam gösterilmez (son 4 karakter yeter); IP hiç tutulmaz.
  return r.rows.map((q) => ({ id: q.id, disputeId: q.dispute_id, sourceUserId: q.source_user_id, sourceUsername: q.source_username,
    relatedUserId: q.related_user_id, relatedUsername: q.related_username ?? null, device: `…${String(q.device_id).slice(-4)}`,
    sessions: q.sessions, firstSeen: q.first_seen, lastSeen: q.last_seen, status: q.status, note: q.note }));
}
