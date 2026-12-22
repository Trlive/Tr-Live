// Finans geçiş anahtarları (migration 151). Yalnız owner değiştirir (requireOwner: owner + 2FA'lı oturum), her değişiklik
// financial_audit_logs'a yazılır. Satır yoksa varsayılan geçerlidir; varsayılanlar canlı davranışı DEĞİŞTİRMEZ.
import { query } from '../../infrastructure/database/database.js';
import { fail } from '../../shared/errors/http.js';

export const SWITCH_DEFAULTS = Object.freeze({
  // Açıkken geçerli (bayat olmayan) TRY kuru yoksa yeni ödeme siparişi açılmaz. Kapalıyken sipariş açılır, anlık görüntü
  // boş kalır ve raporda "kursuz sipariş" olarak sayılır (eski kur sessizce KULLANILMAZ).
  fx_required_for_orders: false,
  fx_max_age_hours: 96,     // TCMB hafta sonu / bayram öncesi bülten boşluğu; daha uzun tatilde owner elle kur girer
  fx_band_bps: 300,          // önceki geçerli kura göre ±%3 dışı yeni kur owner onayı bekler
  fx_auto_fetch: true,       // günlük TCMB çekimi (yalnız kur kaydı yazar; siparişleri tek başına etkilemez)
  withdraw_kyc_required: false,          // açıkken çekim için onaylı kimlik + kendi adına doğrulanmış IBAN gerekir
  dealer_transfer_kyc_required: false,   // açıkken Fasulye → bayi aktarımı için onaylı kimlik gerekir
  // Beta finansal kilidi (migration 165; kurallar finance_lock.service.js). Satır yoksa kilit KAPALI sayılır;
  // migration 165 iki satırı (kilit + beta) AÇIK olarak ekler. Bu iki anahtar yalnız kilit uçlarından değişir.
  financial_lock: false,    // merkezi acil kilit: açıkken hiçbir alt anahtar gerçek para işlemini açamaz
  beta_test_mode: false,    // beta: tüm gerçek para işlemleri kapalı, bu dönemin kazançları maaşa/çekime dönüşmez
  finance_live_since: null, // beta bitişi (ISO zaman): maaş/avans hesabı bu andan önceki kazancı saymaz
  fin_purchase: true,       // Coin satın alma (web, Google Play, bayi stok alımı)
  fin_coin_sale: true,      // bayinin / yönetimin Coin satışı (kullanıcıya, alt bayiye, API)
  fin_withdraw: true,       // Fasulye (dolar) çekim talebi ve ödemesi
  fin_payroll: true,        // yayıncı maaşı: dönem kapanışı, cüzdana yatırma, ay içi avans, otomatik aktarım
  fin_agency_payout: true,  // ajans primi, asistan payı, davet primi ödemesi
  fin_dealer_payout: true,  // Fasulye → bayi aktarımı (bayi nakit ödemesi)
  fin_bean_convert: true,   // Fasulye → Coin dönüşümü
});

/** Yalnız kilit uçlarından (önizleme + onay) değişen anahtarlar: genel anahtar ucu bunları değiştiremez. */
export const LOCK_KEYS = Object.freeze(['financial_lock', 'beta_test_mode', 'finance_live_since']);
const bool = (v) => typeof v === 'boolean';

const VALIDATORS = {
  fx_required_for_orders: (v) => typeof v === 'boolean',
  fx_auto_fetch: (v) => typeof v === 'boolean',
  withdraw_kyc_required: (v) => typeof v === 'boolean',
  dealer_transfer_kyc_required: (v) => typeof v === 'boolean',
  fx_max_age_hours: (v) => Number.isInteger(v) && v >= 24 && v <= 24 * 14,
  fx_band_bps: (v) => Number.isInteger(v) && v >= 50 && v <= 5000,
  financial_lock: bool,
  beta_test_mode: bool,
  finance_live_since: (v) => v === null || (typeof v === 'string' && Number.isFinite(Date.parse(v))),
  fin_purchase: bool, fin_coin_sale: bool, fin_withdraw: bool, fin_payroll: bool,
  fin_agency_payout: bool, fin_dealer_payout: bool, fin_bean_convert: bool,
};

/** Tüm anahtarlar (varsayılan + kayıtlı). `run` bir işlem içinden çağrılırsa o işlemin istemcisidir. */
export async function getSwitches(run = query) {
  const rows = (await run(`SELECT key, value, updated_by, updated_at FROM finance_switches`)).rows;
  const out = { ...SWITCH_DEFAULTS };
  for (const r of rows) if (Object.hasOwn(out, r.key) && VALIDATORS[r.key]?.(r.value)) out[r.key] = r.value;
  return out;
}

export async function getSwitch(key, run = query) {
  if (!Object.hasOwn(SWITCH_DEFAULTS, key)) throw new Error(`Bilinmeyen finans anahtarı: ${key}`);
  return (await getSwitches(run))[key];
}

/** Owner değişikliği: değer doğrulanır, eski/yeni değer denetim kaydına yazılır. */
export async function setSwitch(actorId, key, value, { reason = null, run = query, internal = false } = {}) {
  if (!Object.hasOwn(SWITCH_DEFAULTS, key)) throw fail('Bilinmeyen anahtar.');
  if (LOCK_KEYS.includes(key) && !internal) throw fail('Bu anahtar yalnız Finans kilidi ekranından (önizleme + onay) değişir.', 403);
  if (!VALIDATORS[key](value)) throw fail('Geçersiz değer.');
  const before = await getSwitch(key, run);
  await run(
    `INSERT INTO finance_switches(key, value, updated_by, updated_at) VALUES($1,$2,$3,NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
    [key, JSON.stringify(value), actorId],
  );
  // Değiştiren owner, önceki/yeni değer, gerekçe; uç requireOwner'dan geçtiği için oturum 2FA'lıdır.
  await run(
    `INSERT INTO financial_audit_logs(admin_id, action, reference_type, reference_id, metadata) VALUES($1,'finance_switch','finance_switch',$2,$3)`,
    [actorId, key, JSON.stringify({ before, after: value, reason, mfa: true })],
  );
  return getSwitches(run);
}
