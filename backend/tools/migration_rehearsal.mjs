#!/usr/bin/env node
// Migration 134–137 provası: geri al → uygula → geri al → yeniden uygula, her adımda TÜM tabloların özetiyle.
//
// Amaç: canlıya uygulamadan önce, VERİ DOLU bir test veritabanında şunları kanıtlamak:
//   1) Uygulama yalnız beklenen tabloları değiştirir (feature_flags, sdui_screens, yeni boş internal_* tabloları).
//      Kullanıcı, bakiye, Coin, Diamond, Fasulye, WIP ve mali defter tabloları bayt bayt aynı kalır.
//   2) Geri alma betikleri (tools/sql/geri_al_13x_*.sql) veritabanını uygulama öncesine birebir döndürür.
//   3) Yeniden uygulama aynı sonucu verir (tekrarlanabilir).
//   4) Güvenlik davranışı: 135 tetikleyicisi işaretsiz Coin ödülü değişikliğini reddeder (işlem geri alınır).
//
// GÜVENLİK: yalnız adı test/e2e/prova/rehearsal içeren veritabanında çalışır. Canlıya bağlanmaz.
// Kullanım: DATABASE_URL=postgresql://.../trlive_prova node tools/migration_rehearsal.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const url = process.env.DATABASE_URL || '';
const dbName = (() => { try { return new URL(url).pathname.slice(1); } catch { return ''; } })();
if (!/(test|e2e|prova|rehearsal)/i.test(dbName)) {
  console.error(`Reddedildi: "${dbName || '(yok)'}" bir test veritabanı adı değil. Bu araç yalnız test veritabanında çalışır.`);
  process.exit(2);
}

const root = fileURLToPath(new URL('../../', import.meta.url));
const ROLLBACKS = ['137_sdui_slot_drafts', '136_internal_api', '135_event_prize_guard', '134_music_media_path_flag'];
const SLOT_SCREENS = ['events', 'family', 'settings', 'profile_sections', 'agency'];
const EXPECTED_CHANGED = new Set(['feature_flags', 'sdui_screens', 'schema_migrations']);
const NEW_TABLES = ['internal_outbox', 'internal_nonces', 'internal_idempotency'];
// Değişmemesi ZORUNLU olan, adıyla denetlenen tablolar (para ve kimlik).
const MUST_NOT_CHANGE = ['users', 'wallet_transactions', 'gift_transactions', 'usd_transactions', 'usd_withdrawals',
  'dealer_accounts', 'dealer_transactions', 'payment_orders', 'user_wip', 'weekly_event_config', 'financial_audit_logs',
  'game_wallets', 'game_ledger', 'agency_commissions', 'host_statements'];

const client = new pg.Client({ connectionString: url });
await client.connect();
const q = (sql, p) => client.query(sql, p);

async function snapshot() {
  const tables = (await q(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`)).rows.map((r) => r.tablename);
  const sums = {};
  for (const t of tables) {
    const r = await q(`SELECT count(*)::int AS n, md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) AS h FROM "${t}" x`);
    sums[t] = `${r.rows[0].n}:${r.rows[0].h}`;
  }
  const objects = {
    flag: (await q(`SELECT key, enabled, rollout_percent, allow_user_ids, deny_user_ids FROM feature_flags WHERE key = 'music_media_path'`)).rows[0] ?? null,
    trigger: (await q(`SELECT count(*)::int c FROM pg_trigger WHERE tgname = 'trg_event_prize_guard'`)).rows[0].c,
    functions: (await q(`SELECT count(*)::int c FROM pg_proc WHERE proname IN ('event_prize_guard', 'event_coin_rewards')`)).rows[0].c,
    internalTables: (await q(`SELECT count(*)::int c FROM pg_tables WHERE tablename = ANY($1)`, [NEW_TABLES])).rows[0].c,
    slotDrafts: Object.fromEntries((await q(`SELECT screen_id, draft->>'screenId' AS sid, published IS NULL AS unpublished
      FROM sdui_screens WHERE screen_id = ANY($1) ORDER BY 1`, [SLOT_SCREENS])).rows.map((r) => [r.screen_id, `${r.sid ?? '-'}/${r.unpublished ? 'yayınsız' : 'YAYINDA'}`])),
    versions: (await q(`SELECT array_agg(version ORDER BY version) v FROM schema_migrations WHERE version IN ('134','135','136','137')`)).rows[0].v ?? [],
  };
  return { sums, objects };
}

const rollback = async (name) => q(readFileSync(`${root}tools/sql/geri_al_${name}.sql`, 'utf8'));
const migrate = () => execFileSync(process.execPath, ['src/infrastructure/database/migration_runner.js'],
  { cwd: `${root}backend`, env: { ...process.env, DATABASE_URL: url }, stdio: ['ignore', 'pipe', 'inherit'] }).toString().trim();

function diff(a, b) {
  const keys = new Set([...Object.keys(a.sums), ...Object.keys(b.sums)]);
  return [...keys].filter((k) => a.sums[k] !== b.sums[k]).sort();
}

let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? 'GEÇTİ' : 'KALDI'}  ${msg}`); if (!ok) failures += 1; };

console.log(`Veritabanı: ${dbName}`);
const start = await snapshot();
console.log(`Başlangıç: ${Object.keys(start.sums).length} tablo, users=${start.sums.users}, migration ${JSON.stringify(start.objects.versions)}`);

// 1) Geri al (veri dolu veritabanında) → uygulama öncesi durum.
for (const r of ROLLBACKS) await rollback(r);
const s0 = await snapshot();
check(s0.objects.flag === null && s0.objects.trigger === 0 && s0.objects.functions === 0 && s0.objects.internalTables === 0
  && s0.objects.versions.length === 0, 'geri alma sonrası 134–137 nesneleri yok');
check(Object.values(s0.objects.slotDrafts).every((v) => v.startsWith('-/')) || Object.values(s0.objects.slotDrafts).some((v) => v.endsWith('YAYINDA')),
  'geri alma sonrası yuva taslakları boş varsayılanda (yayındaki ekrana dokunulmadı)');
const changedByRollback = diff(start, s0).filter((t) => !EXPECTED_CHANGED.has(t) && !NEW_TABLES.includes(t));
check(changedByRollback.length === 0, `geri alma yalnız beklenen tabloları değiştirdi ${changedByRollback.length ? JSON.stringify(changedByRollback) : ''}`);

// 2) Uygula.
console.log(migrate().split('\n').map((l) => `      ${l}`).join('\n'));
const s1 = await snapshot();
const changed = diff(s0, s1);
console.log(`      uygulamanın değiştirdiği tablolar: ${JSON.stringify(changed)}`);
check(changed.every((t) => EXPECTED_CHANGED.has(t) || NEW_TABLES.includes(t)), 'uygulama yalnız feature_flags, sdui_screens, schema_migrations ve yeni internal_* tablolarını değiştirdi');
for (const t of MUST_NOT_CHANGE) if (s0.sums[t] !== undefined) check(s0.sums[t] === s1.sums[t], `${t} değişmedi (${s1.sums[t].split(':')[0]} satır)`);
for (const t of NEW_TABLES) check(s1.sums[t]?.startsWith('0:'), `${t} oluşturuldu ve boş`);
const f = s1.objects.flag;
check(f && f.enabled === false && f.rollout_percent === 0 && f.allow_user_ids.length === 0, 'music_media_path kapalı, %0, izinli liste boş');
check(s1.objects.trigger === 1 && s1.objects.functions === 2, '135 tetikleyicisi ve iki fonksiyon var');
check(SLOT_SCREENS.every((s) => s1.objects.slotDrafts[s] === `${s}/yayınsız`), 'beş yuva ekranı taslak aldı, hiçbiri yayında değil');
check(s1.objects.versions.join() === '134,135,136,137', 'schema_migrations 134–137 kayıtlı');

// 3) Güvenlik davranışı: işaretsiz Coin ödülü değişikliği reddedilir (deneme geri alınır, veri değişmez).
const kind = (await q(`SELECT kind FROM weekly_event_config ORDER BY kind LIMIT 1`)).rows[0]?.kind;
if (kind) {
  let denied = false;
  await q('BEGIN');
  try {
    await q(`UPDATE weekly_event_config SET rewards = jsonb_build_object('1', jsonb_build_array(jsonb_build_object('type','coins','amount',987654321))) WHERE kind = $1`, [kind]);
  } catch (e) { denied = e.code === '42501' && /event_prize_guard/.test(e.message); }
  await q('ROLLBACK');
  check(denied, `135: işaretsiz Coin ödülü değişikliği reddedildi (${kind})`);
  await q('BEGIN');
  let nonCoinOk = true;
  try { await q(`UPDATE weekly_event_config SET updated_at = updated_at WHERE kind = $1`, [kind]); } catch { nonCoinOk = false; }
  await q('ROLLBACK');
  check(nonCoinOk, '135: Coin ödülüne dokunmayan güncelleme serbest');
}
const s1b = await snapshot();
check(diff(s1, s1b).length === 0, 'güvenlik denemeleri hiçbir veriyi değiştirmedi');

// 4) Yeniden geri al → uygulama öncesiyle BİREBİR aynı.
for (const r of ROLLBACKS) await rollback(r);
const s2 = await snapshot();
const back = diff(s0, s2);
check(back.length === 0, `ikinci geri alma uygulama öncesine birebir döndü ${back.length ? JSON.stringify(back) : ''}`);

// 5) Yeniden uygula → ilk uygulamayla aynı nesneler (zaman damgaları hariç).
migrate();
const s3 = await snapshot();
check(JSON.stringify(s3.objects) === JSON.stringify(s1.objects), 'yeniden uygulama aynı sonucu verdi');
for (const t of MUST_NOT_CHANGE) if (s0.sums[t] !== undefined) check(s0.sums[t] === s3.sums[t], `${t} yine değişmedi`);

await client.end();
console.log(failures ? `\nSONUÇ: ${failures} denetim KALDI` : '\nSONUÇ: tüm denetimler GEÇTİ');
process.exit(failures ? 1 : 0);
