// Owner finans kararları 2.188.0 (migration 164) — gerçek PostgreSQL, kendi geçici veritabanında.
//
// Kanıtlanan:
//  F1  bayi paketleri web fiyatının %8 altı (50 TL'ye yuvarlı); eski fiyatlar geri alma için kayıtta
//  F2  sabit fiyat kuru 1 $ = 52 TL: sonra gelen TCMB kuru geçerli kurun yerine geçmez; süresi dolunca normal kural döner
//  F3  Plan B geçişi owner tanımlı değilse bekler; owner varken açılışta BİR KEZ uygulanır (sesli + görüntülü), kotalar
//      korunur, önceki tablo denetim kaydında; ikinci çalıştırma ve eşzamanlı iki sunucu tabloyu yeniden yazmaz
//  F4  mağaza önerilen fiyatı: web × (1 + fark), ,99 ile biter
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { storePriceCents, usdCentsOf } from '../src/shared/rules/store_pricing.rules.js';
import { dealerPriceFor } from '../src/modules/payments/dealer_packages.js';

const BASE = process.env.DATABASE_URL;
const skip = !BASE && 'DATABASE_URL yok';
const rnd = () => Math.random().toString(36).slice(2, 10);

test('F5: toplu bayi iskontosu fiyatı (liste × (1 − oran), 50 TL yuvarlama)', () => {
  assert.equal(dealerPriceFor(2935, 8), 2700);
  assert.equal(dealerPriceFor(2935, 10), 2650);
  assert.equal(dealerPriceFor(2935, 0), 2950);
  assert.equal(dealerPriceFor(30, 8), 50, 'en az 50 TL');
});

test('F4: mağaza önerilen fiyatı ve $ karşılığı', () => {
  assert.equal(storePriceCents(4299, 1500), 4999, '42,99 × 1,15 = 49,44 → 49,99');
  assert.equal(storePriceCents(4299, 0), 4499, 'fark 0 iken de ,99 yuvarlaması (5 TL basamağı)');
  assert.equal(storePriceCents(42999, 1500), 49499);
  assert.equal(usdCentsOf(5200, 52_000_000), 100, '52 TL = 1 $');
});

describe('Finans kararları 2.188.0 (PostgreSQL)', { skip, timeout: 120000 }, () => {
  const name = `findec_${rnd()}_test`;
  let admin; let url; let db; let closeDb; let runFinanceRollouts; let currentRate; let PAY_PLANS; let presetLevels; let DEFAULT_PAY_LEVELS;

  before(async () => {
    const u = new URL(BASE);
    const adminUrl = new URL(BASE); adminUrl.pathname = '/postgres';
    admin = new pg.Client({ connectionString: adminUrl.toString() });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${name}`);
    u.pathname = `/${name}`;
    url = u.toString();
    const mig = spawnSync(process.execPath, ['src/infrastructure/database/migration_runner.js'], {
      env: { ...process.env, DATABASE_URL: url, MIGRATION_DATABASE_URL: '', MIGRATION_SET_ROLE: '' }, encoding: 'utf8',
    });
    assert.equal(mig.status, 0, `migration başarısız: ${mig.stderr}`);
    // Migration 165 beta finans kilidini AÇIK kurar; bu dosya kilit kapalıyken iş mantığını sınar (kilit: finance_lock_pg).
    { const c = new pg.Client({ connectionString: url }); await c.connect();
      await c.query(`UPDATE finance_switches SET value = 'false' WHERE key IN ('financial_lock','beta_test_mode')`); await c.end(); }
    process.env.DATABASE_URL = url;
    delete process.env.FINANCE_DATABASE_URL;
    process.env.JWT_SECRET ||= 'finance-decisions-pg-test-secret-0123456789';
    process.env.NODE_ENV ||= 'test';
    ({ runFinanceRollouts } = await import('../src/modules/admin/finance_rollouts.service.js'));
    ({ currentRate } = await import('../src/modules/finance/fx.service.js'));
    ({ PAY_PLANS, presetLevels } = await import('../src/modules/payroll/pay_presets.js'));
    ({ DEFAULT_PAY_LEVELS } = await import('../src/modules/payroll/paytable.rules.js'));
    ({ closeDb } = await import('../src/infrastructure/database/database.js'));
    db = new pg.Client({ connectionString: url });
    await db.connect();
  });

  after(async () => {
    await db?.end().catch(() => {});
    await closeDb?.().catch(() => {});
    if (admin) {
      await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`).catch(() => {});
      await admin.end().catch(() => {});
    }
  });

  test('F1: bayi paketleri web fiyatının %8 altı, eski fiyatlar kayıtta', async () => {
    const rows = (await db.query(`SELECT code, coins::bigint AS coins, price_try::float AS p, list_try::float AS l FROM dealer_packages ORDER BY coins`)).rows;
    assert.ok(rows.length >= 6);
    for (const r of rows) {
      const web = (Number(r.coins) * 42.99) / 7000;
      assert.equal(r.l, Math.round(web), `${r.code} web karşılığı`);
      assert.equal(r.p, Math.round((web * 0.92) / 50) * 50, `${r.code} toptan = web × 0,92`);
      assert.ok(Math.abs(1 - r.p / web - 0.08) < 0.02, `${r.code} indirim ≈ %8`);
    }
    assert.equal(rows.find((r) => r.code === 'Y_480K').p, 2700);
    const before = (await db.query(`SELECT result->'before' AS b FROM finance_rollouts WHERE key = 'dealer_discount_8'`)).rows[0].b;
    assert.equal(Number(before.find((x) => x.code === 'Y_480K').priceTry), 2500, 'eski fiyat geri alma için saklı');
  });

  test('F2: sabit 52 TL kuru TCMB kurunun önüne geçer, süre sonunda normal kural', async () => {
    const r0 = await currentRate('TRY');
    assert.equal(r0.source, 'fixed');
    assert.equal(String(r0.rate_micro), '52000000');
    const v = (await db.query(`SELECT COALESCE(MAX(version),0)+1 AS v FROM fx_rates WHERE quote = 'TRY'`)).rows[0].v;
    await db.query(`INSERT INTO fx_rates(quote, rate_micro, source, version, status) VALUES('TRY', 43500000, 'tcmb', $1, 'active')`, [v]);
    const r1 = await currentRate('TRY');
    assert.equal(r1.source, 'fixed', 'yeni TCMB kuru sabit kurun yerine geçmez (rapor için kayıtlı)');
    // Owner panelden elle kur girerse sabit kurun yerine geçer (sabit süre içinde, bayatlık kuralı yok).
    await db.query(`INSERT INTO fx_rates(quote, rate_micro, source, version, status, valid_from) VALUES('TRY', 53000000, 'manual', $1, 'active', NOW() - INTERVAL '30 days')`, [Number(v) + 1]);
    const rm = await currentRate('TRY');
    assert.equal(rm.source, 'manual', 'elle girilen kur sabit kurun yerine geçer');
    assert.equal(String(rm.rate_micro), '53000000');
    const after = await currentRate('TRY', { now: Date.parse('2027-06-22T00:00:00Z') });
    assert.ok(!after || after.source === 'tcmb', 'süre dolunca sabit kur uygulanmaz');
  });

  test('F3: Plan B geçişi owner bekler, bir kez uygulanır, kotalar ve önceki tablo korunur', async () => {
    const quotas = async (t) => (await db.query(`SELECT level, diamonds::text AS d, required_days, required_hours FROM ${t} ORDER BY level`)).rows;
    const s2 = async (t) => (await db.query(`SELECT salary2_cents::text AS s FROM ${t} ORDER BY level`)).rows.map((r) => r.s);
    const q0 = await quotas('host_pay_levels');
    const s0 = await s2('host_pay_levels');
    assert.deepEqual(await runFinanceRollouts(), [], 'owner tanımlı değil: uygulanmaz');
    assert.equal((await db.query(`SELECT applied_at FROM finance_rollouts WHERE key = 'pay_plan_b'`)).rows[0].applied_at, null);
    assert.deepEqual(await s2('host_pay_levels'), s0, 'tablo değişmedi');

    const owner = (await db.query(`INSERT INTO users(username, display_name) VALUES($1,$1) RETURNING id`, ['own_' + rnd()])).rows[0].id;
    await db.query(`INSERT INTO finance_owners(user_id) VALUES($1)`, [owner]);
    // İki sunucu aynı anda: yalnız biri uygular.
    const [a, b] = await Promise.all([runFinanceRollouts(), runFinanceRollouts()]);
    assert.deepEqual([...a, ...b], ['pay_plan_b'], 'tek uygulama');

    const audioB = presetLevels(DEFAULT_PAY_LEVELS, PAY_PLANS.B, 'audio').map((l) => String(l.salary2Cents));
    const videoB = presetLevels(DEFAULT_PAY_LEVELS, PAY_PLANS.B, 'video').map((l) => String(l.salary2Cents));
    assert.deepEqual(await s2('host_pay_levels'), audioB, 'sesli tablo Plan B');
    assert.deepEqual(await s2('host_pay_levels_video'), videoB, 'görüntülü tablo Plan B');
    assert.equal(audioB[0], '800', 'L1 sesli 8 $');
    assert.equal(videoB[0], '1200', 'L1 görüntülü 12 $');
    assert.deepEqual(await quotas('host_pay_levels'), q0, 'kotalar ve şartlar aynı');

    const audits = (await db.query(
      `SELECT metadata->>'kind' AS kind, jsonb_array_length(metadata->'before') AS n, admin_id FROM financial_audit_logs
       WHERE action = 'pay_levels_update' AND metadata->>'source' = 'finance_rollout' ORDER BY metadata->>'kind'`,
    )).rows;
    assert.deepEqual(audits.map((x) => x.kind), ['audio', 'video']);
    for (const x of audits) { assert.equal(x.n, q0.length, 'önceki tablo tam'); assert.equal(x.admin_id, owner); }
    const rr = (await db.query(`SELECT applied_by, result FROM finance_rollouts WHERE key = 'pay_plan_b'`)).rows[0];
    assert.equal(rr.applied_by, owner);
    assert.equal(rr.result.audio.l1, '800');

    assert.deepEqual(await runFinanceRollouts(), [], 'ikinci açılışta yeniden uygulanmaz');
    assert.equal((await db.query(`SELECT COUNT(*)::int AS n FROM financial_audit_logs WHERE metadata->>'source' = 'finance_rollout'`)).rows[0].n, 2);
  });
});
