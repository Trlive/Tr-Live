// Tek ETKİNLİK cüzdanı servisi: TÜM etkinliklerin (oyun paketi + sağlayıcı) Coin hareketini tek yerden yönetir.
//
// Model (ürün kararı): Coin TEKTİR (users.coins). Etkinlik harcaması buradan düşer, etkinlik kazancı buraya eklenir. Ama
// etkinlik turu AYRINTISI normal `wallet_transactions` defterine YAZILMAZ — ayrı `activity_ledger`'a yazılır (Mali Kayıtlar
// ekranı etkinlik turlarıyla dolmaz). Mutabakat `activity_ledger`'ı da kapsar (reconcile.service.js), yani bakiye yine
// birebir açıklanır.
//
// Her hareket: atomik (users satırı FOR UPDATE), idempotent (activity + tx_id benzersiz → tekrar callback çift ödül/düşme
// yapmaz) ve değiştirilemez bir defter satırı + mali denetim kaydı bırakır. Hiçbir etkinlik/oyun paketi bu servisin
// dışından doğrudan `users.coins`/`wallet_transactions`'a dokunamaz.
import { query, tx } from '../../infrastructure/database/database.js';
import { hub } from '../../infrastructure/websocket/realtime.js';

const SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const toNum = (b) => Number(b > SAFE ? SAFE : b < -SAFE ? -SAFE : b);
const view = (b) => ({ balance: toNum(b), balanceText: b.toString() });

// Etkinlik defteri türü → mali denetim kaydı eylemi (ekran sözlükleri bu adları tanır: Etkinlik kaybı/kazancı).
const AUDIT_ACTION = { spend: 'activity_spend', win: 'activity_win', refund: 'activity_refund', cancel: 'activity_cancel' };

// Etkinlik turlarının wallet_transactions'taki ESKİ tür adları (bu sürüm öncesi yazılmış satırlar). Yeni turlar artık
// `activity_ledger`'a yazılır; bu türler normal Mali Kayıtlar / cüzdan ekranlarında GÖSTERİLMEZ (ayrı Etkinlik İşlemleri
// ekranında görünür). Satırlar DURUR; yalnızca gösterimde ayrıştırılır.
// İşlem türleri ortak kural dosyasında (v2.178 döngü ayrımı); aynı adla dışa verilir.
export { ACTIVITY_TX_TYPES } from '../../shared/rules/activity_tx.rules.js';

/** Tek Coin bakiyesi (etkinlikler bu bakiyeyi kullanır; ayrı etkinlik bakiyesi YOKTUR). */
export async function coinBalance(userId) {
  const r = await query(`SELECT coins FROM users WHERE id = $1`, [userId]);
  return toNum(BigInt(r.rows[0]?.coins ?? 0));
}

/**
 * Çekirdek (VERİLEN bağlantıda, çağıranın transaction'ı içinde): users.coins'u delta kadar hareket ettirir ve
 * activity_ledger'a tek satır + mali denetim kaydı yazar (wallet_transactions'a DEĞİL). Kullanıcı satırını kendisi
 * FOR UPDATE ile kilitler. `notify` çıktısı, tx COMMIT olduktan sonra hub bildirimi için döner.
 */
export async function applyOn(c, userId, { activity, provider = null, type, delta, txId, roundId = null, meta = null, allowInactive = false }) {
  if (!AUDIT_ACTION[type]) return { ok: false, error: 'BAD_TYPE' };
  if (!Number.isFinite(delta)) return { ok: false, error: 'BAD_AMOUNT' };
  const a = String(activity);
  const tid = String(txId);
  const amt = BigInt(Math.trunc(delta));
  // Hesap durumu: harcama (eksi) yalnız etkin hesaptan. Çağıran açıkça isterse (allowInactive) ARTI hareket — başlamış bir
  // oyunun iadesi ya da doğrulanmış sonucu — askıdaki/silinmiş hesaba da yazılır: Coin hesapta dondurulmuş kalır (askıdaki
  // hesap harcayamaz), oyun herkes için sonuçlanır ve tek bir hesap diğer oyuncuların iadesini durduramaz.
  const u = (await c.query(`SELECT coins, account_status FROM users WHERE id = $1 FOR UPDATE`, [userId])).rows[0];
  if (!u) return { ok: false, error: 'NO_USER', balance: 0 };
  const inactive = u.account_status !== 'active';
  if (inactive && !(allowInactive && amt > 0n)) return { ok: false, error: 'NO_USER', balance: 0 };
  // Idempotency / tekrar callback: aynı (activity, tx_id) daha önce işlendiyse tekrar uygulanmaz. Aynı kimlik BAŞKA kullanıcı,
  // tür ya da tutarla gelirse sessizce "tekrar" sayılmaz: çakışma döner (çağıran hata ve uyarı üretir).
  const prev = (await c.query(`SELECT user_id, type, amount, balance_after FROM activity_ledger WHERE activity = $1 AND tx_id = $2`, [a, tid])).rows[0];
  if (prev) {
    if (prev.user_id !== userId || prev.type !== type || BigInt(prev.amount) !== amt) return { ok: false, error: 'TXID_CONFLICT' };
    return { ok: true, ...view(BigInt(prev.balance_after)), dup: true };
  }
  const before = BigInt(u.coins);
  const after = before + amt;
  if (after < 0n) return { ok: false, error: 'INSUFFICIENT_FUNDS', ...view(before) };
  if (amt === 0n) return { ok: true, ...view(before) };
  await c.query(`UPDATE users SET coins = $2, updated_at = NOW() WHERE id = $1`, [userId, after.toString()]);
  await c.query(
    `INSERT INTO activity_ledger(user_id, activity, provider, type, amount, balance_after, tx_id, round_id, metadata)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [userId, a, provider, type, amt.toString(), after.toString(), tid, roundId, meta ? JSON.stringify(meta) : null],
  );
  // Denetim kaydı (ayrı, değiştirilemez): hiçbir hareket denetim dışına çıkmaz.
  await c.query(
    `INSERT INTO financial_audit_logs(user_id, action, reference_type, reference_id, amount_coins, balance_before, balance_after, metadata)
     VALUES($1,$2,'activity_round',$3,$4,$5,$6,$7)`,
    [userId, AUDIT_ACTION[type], tid.slice(0, 120), amt.toString(), before.toString(), after.toString(),
      JSON.stringify({ activity: a, ...(roundId ? { round: roundId } : {}), ...(meta ?? {}), ...(inactive ? { accountStatus: u.account_status } : {}) })],
  );
  return { ok: true, ...view(after), changed: true, notify: { userId, coins: after.toString() } };
}

/** Kendi transaction'ını açan sarmalayıcı (paketler için). COMMIT sonrası hub bildirimini yapar. */
async function apply(userId, opts) {
  const out = await tx((c) => applyOn(c, userId, opts));
  if (out.changed && out.notify) hub.sendToUser(out.notify.userId, { type: 'wallet', coins: out.notify.coins });
  return { ok: out.ok, error: out.error, balance: out.balance, balanceText: out.balanceText, dup: out.dup };
}

/** Etkinlik harcaması (kayıp): tek Coin bakiyesinden düşer. amount > 0. */
export const spend = (userId, o) => apply(userId, { ...o, type: 'spend', delta: -Math.abs(Math.trunc(Number(o.amount))) });
/** Etkinlik kazancı: tek Coin bakiyesine ekler. amount > 0. */
export const win = (userId, o) => apply(userId, { ...o, type: 'win', delta: Math.abs(Math.trunc(Number(o.amount))) });
/** İade (harcamanın geri verilmesi): bakiyeye ekler. amount > 0. */
export const refund = (userId, o) => apply(userId, { ...o, type: 'refund', delta: Math.abs(Math.trunc(Number(o.amount))) });
/** İptal (kazancın geri alınması / rollback): bakiyeden düşer. amount > 0. */
export const cancel = (userId, o) => apply(userId, { ...o, type: 'cancel', delta: -Math.abs(Math.trunc(Number(o.amount))) });
