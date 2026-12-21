// Tek seferlik finans geçişleri (migration 164 → finance_rollouts). Owner kararı migration'la kayda girer; sunucu açılışta
// (ve saatte bir, uygulanamadıysa) bekleyen geçişi BİR KEZ uygular.
//
// pay_plan_b: sesli ve görüntülü maaş tablosu Plan B'ye geçer (kotalar, şartlar, rozet / VIP ödülleri aynen kalır; yalnız
// maaş ve ajans primi değişir — pay_presets.js). Önceki tablo denetim kaydına yazılır: panelde "Önceki tabloyu yükle".
//
// Maaş tablosu veritabanında owner işaretiyle korunur (finance_guard). Geçiş, kararı veren işletme sahibi adına
// (finance_owners'taki ilk hesap) ayrı finans bağlantısından yazılır; owner tanımlı değilse uygulanmaz, sonraki turda denenir.
// İki sunucu aynı anda denese de satır kilidi (FOR UPDATE + applied_at IS NULL) yalnız birinin yazmasına izin verir.
import { query, tx } from '../../infrastructure/database/database.js';
import { runAsFinanceActor } from '../../infrastructure/database/finance_actor.js';
import { log } from '../../infrastructure/observability/log.js';
import { loadPayConfig } from '../payroll/agency_metrics.service.js';
import { PAY_PLANS, presetLevels } from '../payroll/pay_presets.js';
import { payLevelJson } from '../payroll/paytable.rules.js';
import { savePayLevels } from './admin.shared.js';

async function applyPlan(c, actorId, planKey) {
  const plan = PAY_PLANS[planKey];
  const cfg = await loadPayConfig((t, p) => c.query(t, p));
  const out = {};
  for (const kind of ['audio', 'video']) {
    const base = kind === 'video' ? cfg.videoLevels : cfg.levels;
    const levels = presetLevels(base, plan, kind);
    await savePayLevels(c, levels, kind);
    await c.query(
      `INSERT INTO financial_audit_logs(admin_id, action, reference_type, metadata) VALUES($1,'pay_levels_update','agency_config',$2)`,
      [actorId, JSON.stringify({ levels: levels.length, kind, before: base.map(payLevelJson), plan: planKey, source: 'finance_rollout' })],
    );
    out[kind] = { levels: levels.length, l1: String(levels[0]?.salary2Cents ?? 0n) };
  }
  return out;
}

const HANDLERS = {
  pay_plan_b: (c, actorId) => applyPlan(c, actorId, 'B'),
};

/** Bekleyen geçişleri uygular. Dönüş: uygulanan anahtarlar (test ve kayıt için). */
export async function runFinanceRollouts() {
  let pending;
  try {
    pending = (await query(`SELECT key FROM finance_rollouts WHERE applied_at IS NULL ORDER BY created_at, key`)).rows.map((r) => r.key);
  } catch (e) {
    if (e?.code === '42P01') return []; // migration henüz uygulanmadı
    throw e;
  }
  const done = [];
  for (const key of pending) {
    const handler = HANDLERS[key];
    if (!handler) continue;
    const owner = (await query(`SELECT user_id FROM finance_owners ORDER BY added_at, user_id LIMIT 1`)).rows[0]?.user_id;
    if (!owner) { log.warn('finance_rollout_waiting_owner', { key }); continue; }
    try {
      const applied = await runAsFinanceActor(owner, () => tx(async (c) => {
        const row = (await c.query(`SELECT key FROM finance_rollouts WHERE key = $1 AND applied_at IS NULL FOR UPDATE`, [key])).rows[0];
        if (!row) return false; // başka sunucu uyguladı
        const result = await handler(c, owner);
        await c.query(`UPDATE finance_rollouts SET applied_at = NOW(), applied_by = $2, result = $3 WHERE key = $1`, [key, owner, JSON.stringify(result)]);
        return true;
      }));
      if (applied) { done.push(key); log.warn('finance_rollout_applied', { key }); }
    } catch (e) {
      log.error('finance_rollout_failed', { key, message: e.message });
    }
  }
  return done;
}

/** Açılışta bir kez, sonra saatte bir (owner sonradan tanımlanırsa geçiş o zaman uygulanır). */
export function startFinanceRolloutTicker(nonOverlapping, intervalMs = 3600e3) {
  const run = nonOverlapping(() => runFinanceRollouts().catch((e) => log.error('finance_rollout_tick_failed', { message: e.message })));
  setTimeout(run, 5000).unref();
  const t = setInterval(run, intervalMs);
  t.unref();
  return t;
}
