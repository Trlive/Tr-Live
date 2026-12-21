// Beta finansal kilidi (v2.189.0, migration 165). Gerçek para giriş/çıkış yapan HER servis buradan geçer; arayüz yalnız
// bilgi verir, karar sunucudadır (değiştirilmiş uygulama kilidi aşamaz).
//
//   financial_lock  merkezi acil kilit — açıkken hiçbir alt anahtar işlemi açamaz
//   beta_test_mode  beta — bütün gerçek para işlemleri kapalı; bu dönemin kazancı maaş/çekim/alacak doğurmaz
//   fin_*           işlem başına anahtar (yalnız kilit ve beta kapalıyken anlamlı)
//   finance_live_since  beta bitişi: maaş/avans hesabı bu andan ÖNCEKİ kazancı saymaz
//
// Kilit hiçbir bakiyeyi, işlem kaydını veya ödeme emrini değiştirmez: yalnız yeni işlemi durdurur. Kilitliyken gelen ve
// ödenmiş olduğu doğrulanan sağlayıcı bildirimi (PayTR / USDT / havale) Coin YAZMAZ; sipariş "kilitte bekleyen ödeme"
// olarak işaretlenir (payment_events 'held_finance_lock', sipariş başına bir kez) ve açılışta owner onaylar.
import { query } from '../../infrastructure/database/database.js';
import { fail } from '../../shared/errors/http.js';
import { getSwitches } from './finance_switches.service.js';

export const FIN_OPS = Object.freeze({
  purchase: { key: 'fin_purchase', label: 'Coin satın alma' },
  coin_sale: { key: 'fin_coin_sale', label: 'Coin satışı' },
  withdraw: { key: 'fin_withdraw', label: 'Para çekme' },
  payroll: { key: 'fin_payroll', label: 'Maaş ödemeleri' },
  agency_payout: { key: 'fin_agency_payout', label: 'Ajans ödemeleri' },
  dealer_payout: { key: 'fin_dealer_payout', label: 'Bayi ödemeleri' },
  bean_convert: { key: 'fin_bean_convert', label: 'Fasulye dönüşümü' },
});

/** Anahtarlardan türetilen durum (saf; test edilebilir). */
export function lockStateOf(sw) {
  const locked = sw.financial_lock === true;
  const beta = sw.beta_test_mode === true;
  const ops = {};
  for (const [op, d] of Object.entries(FIN_OPS)) ops[op] = !locked && !beta && sw[d.key] !== false;
  return { locked, beta, liveSince: sw.finance_live_since ?? null, ops };
}

export async function financeLockState(run = query) {
  return lockStateOf(await getSwitches(run));
}

export function lockReason(state, op) {
  if (state.locked) return 'Finansal işlemler geçici olarak kapalı (acil kilit).';
  if (state.beta) return 'Beta test sürecinde gerçek para işlemleri kapalıdır.';
  return `${FIN_OPS[op].label} şu anda kapalı.`;
}

/** İşlem açık değilse 423 (appCode finance_locked). `run` bir işlem içinden çağrılırsa o işlemin istemcisidir. */
export async function assertFinanceOpen(op, run = query) {
  if (!FIN_OPS[op]) throw new Error(`Bilinmeyen finans işlemi: ${op}`);
  const s = await financeLockState(run);
  if (!s.ops[op]) throw Object.assign(fail(lockReason(s, op), 423), { appCode: 'finance_locked', op });
  return s;
}

export async function financeOpen(op, run = query) {
  return (await financeLockState(run)).ops[op] === true;
}

/** Statement türü → işlem: yayıncı maaşı maaş, diğerleri (ajans, asistan, davet) ajans ödemesi. */
export const statementOp = (kind) => (kind === 'host' ? 'payroll' : 'agency_payout');

/**
 * Kazanç hesabının başlangıcı: beta bittiyse (finance_live_since) dönem başı ile o andan büyük olanı. Beta sırasında
 * kazanılan elmas / yayın süresi bu sayede maaşa, avansa ya da ajans primine sayılmaz.
 */
export async function earningsStart(start, run = query) {
  const since = (await getSwitches(run)).finance_live_since;
  const t = since ? new Date(since) : null;
  return t && Number.isFinite(t.getTime()) && t > start ? t : start;
}
