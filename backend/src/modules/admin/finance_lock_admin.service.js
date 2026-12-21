// Finans kilidi yönetimi (owner): önizleme (hazırlık kontrolleri + bekleyen yükümlülükler), kilitleme ve açılış.
// Açılış iki adımlıdır: GET önizleme bir onay kodu (confirmToken) üretir; POST açılış yalnız AYNI durum için o kodla
// kabul edilir. Arada bekleyen yükümlülük ya da hazırlık değişirse kod geçersizleşir ve owner yeni önizleme görür.
import crypto from 'node:crypto';
import { query, tx } from '../../infrastructure/database/database.js';
import { fail } from '../../shared/errors/http.js';
import { getSwitches, setSwitch } from '../finance/finance_switches.service.js';
import { FIN_OPS, lockStateOf } from '../finance/finance_lock.service.js';
import { currentRate } from '../finance/fx.service.js';
import { finCryptoStatus } from '../finance/fin_crypto.js';
import { runFinanceChecks } from '../finance/finance_checks.service.js';
import { availableProviders, paytrKeys, usdtAddress } from '../payments/providers.js';
import { playConfigured } from '../payments/play_billing.service.js';
import { getConfig } from '../system/app_config.service.js';

const one = async (run, sql) => (await run(sql)).rows[0];

/** Kilit sürerken birikmiş ve açılışta karar gerektiren gerçek finansal yükümlülükler (salt okunur). */
export async function pendingObligations(run = query) {
  const held = await one(run, `
    SELECT COUNT(*)::int AS n, COALESCE(SUM(o.amount_minor), 0)::text AS amount, COALESCE(SUM(o.coins + o.bonus_coins), 0)::text AS coins
      FROM payment_orders o
     WHERE o.status NOT IN ('paid', 'cancelled') AND EXISTS (SELECT 1 FROM payment_events e WHERE e.order_id = o.id AND e.kind = 'held_finance_lock')`);
  const wd = await one(run, `SELECT COUNT(*)::int AS n, COALESCE(SUM(amount_cents), 0)::text AS cents FROM usd_withdrawals WHERE status = 'pending'`);
  const usd = await one(run, `SELECT COUNT(*)::int AS n, COALESCE(SUM(usd_cents), 0)::text AS cents FROM users WHERE usd_cents > 0`);
  const host = await one(run, `SELECT COUNT(*)::int AS n, COALESCE(SUM(salary_cents), 0)::text AS cents FROM host_statements WHERE status = 'pending' AND salary_cents > 0`);
  const agency = await one(run, `SELECT COUNT(*)::int AS n, COALESCE(SUM(owner_cents), 0)::text AS cents FROM agency_statements WHERE status = 'pending' AND owner_cents > 0`);
  const sched = await one(run, `SELECT COUNT(*)::int AS n, COALESCE(SUM(coin_amount), 0)::text AS coins FROM dealer_transactions WHERE status = 'scheduled'`);
  return {
    heldOrders: { count: held.n, amountMinor: held.amount, coins: held.coins },
    pendingWithdrawals: { count: wd.n, cents: wd.cents },
    usdBalances: { users: usd.n, cents: usd.cents },
    pendingHostSalaries: { count: host.n, cents: host.cents },
    pendingAgencyPayouts: { count: agency.n, cents: agency.cents },
    scheduledDealerDeliveries: { count: sched.n, coins: sched.coins },
  };
}

/** Açılış öncesi hazırlık kontrolleri. blocker=true olan başarısızsa açılış reddedilir. */
export async function readinessChecks(run = query) {
  const out = [];
  const add = (key, title, ok, detail, blocker = true) => out.push({ key, title, ok, detail, blocker });
  const owners = Number((await one(run, `SELECT COUNT(*)::int AS n FROM finance_owners`)).n);
  add('owners', 'Finans sahibi (owner) tanımlı', owners > 0, `${owners} kişi`);
  const rate = await currentRate('TRY', { run });
  add('fx', 'Geçerli USD/TRY kuru', Boolean(rate), rate ? `${rate.source}, sürüm ${rate.version}` : 'kur yok: sipariş ve rapor durur');
  const crypto0 = finCryptoStatus();
  add('crypto', 'Ödeme hesabı şifreleme anahtarı', crypto0.ready === true, crypto0.ready ? 'hazır' : 'tanımlı değil (IBAN şifrelenemez)', false);
  const cfg = await getConfig();
  const providers = availableProviders(cfg).map((p) => p.id);
  const play = playConfigured();
  add('providers', 'En az bir ödeme yöntemi yapılandırılmış', providers.length > 0 || play,
    `${[...providers, ...(play ? ['google_play'] : [])].join(', ') || 'hiçbiri'} (canlı bağlantı bu kontrolde denenmez; açılıştan sonra küçük bir gerçek ödemeyle doğrulayın)`, false);
  add('paytr', 'PayTR anahtarları', !cfg.payPaytrEnabled || Boolean(paytrKeys()),
    cfg.payPaytrEnabled ? (paytrKeys() ? 'tanımlı (canlı bağlantı bu kontrolde denenmez)' : 'açık ama anahtar yok') : 'kapalı', false);
  add('usdt', 'USDT adresi', !cfg.payUsdtEnabled || Boolean(usdtAddress()), cfg.payUsdtEnabled ? (usdtAddress() ? 'tanımlı' : 'açık ama adres yok') : 'kapalı', false);
  const recon = await runFinanceChecks(run);
  add('reconciliation', 'Günlük mutabakat farkı yok', recon.ok, recon.ok ? 'fark yok' : recon.checks.filter((c) => !c.ok).map((c) => c.title).join('; '));
  return out;
}

const tokenOf = (state, obligations, checks) => crypto.createHash('sha256')
  .update(JSON.stringify({ state, obligations, checks: checks.map((c) => [c.key, c.ok]) })).digest('hex').slice(0, 24);

export async function lockPreview(run = query) {
  const sw = await getSwitches(run);
  const state = lockStateOf(sw);
  const [obligations, checks] = await Promise.all([pendingObligations(run), readinessChecks(run)]);
  const ready = checks.every((c) => c.ok || !c.blocker);
  return {
    state,
    switches: Object.fromEntries(Object.entries(FIN_OPS).map(([op, d]) => [op, { key: d.key, label: d.label, enabled: sw[d.key] !== false, effective: state.ops[op] }])),
    obligations, checks, ready,
    confirmToken: tokenOf(state, obligations, checks),
  };
}

/** Kilitle (anında, önizlemesiz): acil kilit ya da beta modu yeniden açılır. */
export async function engageLock(actorId, { reason, beta = false }) {
  if (!reason || String(reason).trim().length < 3) throw fail('Gerekçe zorunlu.');
  return tx(async (c) => {
    const run = (t, p) => c.query(t, p);
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('finance_lock'))`);
    await setSwitch(actorId, 'financial_lock', true, { reason, run, internal: true });
    if (beta) await setSwitch(actorId, 'beta_test_mode', true, { reason, run, internal: true });
    return lockStateOf(await getSwitches(run));
  });
}

/**
 * Aç: önizlemedeki onay kodu şart (owner yükümlülükleri ve kontrolleri gördü), engelleyici kontrol başarısızsa red.
 * endBeta=true beta modunu da kapatır ve gerçek kazanç başlangıcını (finance_live_since) şimdi olarak yazar (yalnız ilk kez).
 */
export async function openLock(actorId, { reason, confirmToken, endBeta = false }) {
  if (!reason || String(reason).trim().length < 3) throw fail('Gerekçe zorunlu.');
  const p = await lockPreview();
  if (!confirmToken || confirmToken !== p.confirmToken) {
    throw Object.assign(fail('Önizleme güncel değil: bekleyen işlemler veya kontroller değişti. Önizlemeyi yenileyip tekrar onaylayın.', 409), { appCode: 'preview_stale' });
  }
  if (!p.ready) throw fail(`Hazırlık kontrolü başarısız: ${p.checks.filter((c) => !c.ok && c.blocker).map((c) => c.title).join('; ')}`, 409);
  return tx(async (c) => {
    const run = (t, q) => c.query(t, q);
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('finance_lock'))`);
    const meta = { reason, obligations: p.obligations };
    await setSwitch(actorId, 'financial_lock', false, { reason: meta, run, internal: true });
    if (endBeta) {
      await setSwitch(actorId, 'beta_test_mode', false, { reason: meta, run, internal: true });
      if (!(await getSwitches(run)).finance_live_since) {
        await setSwitch(actorId, 'finance_live_since', new Date().toISOString(), { reason: meta, run, internal: true });
      }
    }
    return lockStateOf(await getSwitches(run));
  });
}
