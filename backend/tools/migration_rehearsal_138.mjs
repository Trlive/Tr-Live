#!/usr/bin/env node
// Migration 138 (Game Center) + 139 (varsayılan açık, Ludo/TEK) provası: geri al → uygula → geri al → yeniden uygula,
// her adımda TÜM tabloların özetiyle.
//
// Kanıtlanan:
//   1) Uygulama yalnız gc_* tablolarını, feature_flags (139 'game_center'ı açar, 161 satırı kaldırır), feature_flag_audit ve
//      schema_migrations'ı değiştirir.
//      Kullanıcı, bakiye, Coin, Diamond, Fasulye, WIP ve mali defter tabloları bayt bayt aynı kalır.
//   2) tools/sql/geri_al_139_*.sql + geri_al_138_*.sql veritabanını uygulama öncesine birebir döndürür. 138'e bağlı sonraki
//      Game Center migration'ları (147: gc_game_access gc_games'e bağlı; 146: gc_wallet_tx gc_providers'a bağlı; 145: gc_invites
//      gc_sessions'a bağlı) önce, ters sırayla geri alınır; canlıdaki doğru geri alma sırası da budur (147 → 146 → 145 → 139 → 138).
//   3) Açık oturum varken geri alma REDDEDİLİR (iade kaydı kaybolmasın) ve hiçbir şey değişmez.
//      Ludo/TEK oturum kaydı (geçmiş dahil) varken 139 geri alma da REDDEDİLİR ve hiçbir şey değişmez.
//      Coin geçidi işlem kaydı (gc_wallet_tx) varken 146 geri alma REDDEDİLİR ve hiçbir şey değişmez; 146 geri alınmadan
//      145 ve 138 geri alma betikleri çalışmaz.
//      Yayında/testte görünürlüğü kısıtlı oyun varken 147 geri alma REDDEDİLİR (eski kod onu herkese gösterirdi) ve hiçbir
//      şey değişmez; 147 geri alınmadan 138 geri alma betiği çalışmaz. Uygulama sonrası mevcut oyunlar (Ludo, TEK) herkese
//      açık kalır, yeni oyunların varsayılanı gizlidir (seçili kullanıcı).
//   4) Yeniden uygulama aynı sonucu verir.
//
// GÜVENLİK: yalnız adı test/e2e/prova/rehearsal içeren veritabanında çalışır. Canlıya bağlanmaz.
// Kullanım: DATABASE_URL=postgresql://.../trlive_prova node tools/migration_rehearsal_138.mjs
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
const GC_TABLES = ['gc_providers', 'gc_categories', 'gc_games', 'gc_game_versions', 'gc_sessions', 'gc_session_players',
  'gc_launch_tickets', 'gc_events', 'gc_favorites', 'gc_invites', 'gc_wallet_tx', 'gc_game_access'];
// 138'e bağlı sonraki Game Center migration'larının geri alma betikleri (ters sıra: en yenisi önce).
const DEPENDENT_ROLLBACKS = ['geri_al_147_game_center_access.sql', 'geri_al_146_game_wallet_gateway.sql', 'geri_al_145_game_center_lobby.sql'];
const EXPECTED_CHANGED = new Set(['feature_flags', 'feature_flag_audit', 'schema_migrations', ...GC_TABLES]);
const MUST_NOT_CHANGE = ['users', 'wallet_transactions', 'gift_transactions', 'usd_transactions', 'usd_withdrawals',
  'dealer_accounts', 'dealer_transactions', 'payment_orders', 'user_wip', 'financial_audit_logs', 'activity_ledger',
  'game_wallets', 'game_ledger', 'agency_commissions', 'host_statements', 'room_games', 'room_game_players'];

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
    gcTables: (await q(`SELECT count(*)::int c FROM pg_tables WHERE schemaname = 'public' AND tablename = ANY($1)`, [GC_TABLES])).rows[0].c,
    flag: (await q(`SELECT enabled, rollout_percent, COALESCE(array_length(allow_user_ids, 1), 0) AS allow FROM feature_flags WHERE key = 'game_center'`)).rows[0] ?? null,
    version: (await q(`SELECT count(*)::int c FROM schema_migrations WHERE version IN ('138', '139')`)).rows[0].c,
  };
  return { sums, objects };
}

const rollback138 = () => q(readFileSync(`${root}tools/sql/geri_al_138_game_center.sql`, 'utf8'));
const rollback = async () => {
  // 161 (kalıcı özellikler) game_center bayrağını siler; doğru geri alma sırası önce 161'dir (bayrak geri yazılır).
  if ((await q(`SELECT count(*)::int c FROM schema_migrations WHERE version = '161'`)).rows[0].c) {
    await q(readFileSync(`${root}tools/sql/geri_al_161_permanent_feature_flags.sql`, 'utf8'));
  }
  for (const f of DEPENDENT_ROLLBACKS) await q(readFileSync(`${root}tools/sql/${f}`, 'utf8'));
  await q(readFileSync(`${root}tools/sql/geri_al_139_game_center_default_on.sql`, 'utf8'));
  await rollback138();
};
const migrate = () => execFileSync(process.execPath, ['src/infrastructure/database/migration_runner.js'],
  { cwd: `${root}backend`, env: { ...process.env, DATABASE_URL: url }, stdio: ['ignore', 'pipe', 'inherit'] }).toString().trim();
const diff = (a, b) => [...new Set([...Object.keys(a.sums), ...Object.keys(b.sums)])].filter((k) => a.sums[k] !== b.sums[k]).sort();

let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? 'GEÇTİ' : 'KALDI'}  ${msg}`); if (!ok) failures += 1; };

console.log(`Veritabanı: ${dbName}`);
let start = await snapshot();
if (start.objects.version < 2) {
  console.log('138/139 uygulanmamış: önce uygulanıyor.');
  migrate();
  start = await snapshot();
}
console.log(`Başlangıç: ${Object.keys(start.sums).length} tablo, users=${start.sums.users}`);

// 0a) Ludo/TEK oturum kaydı (geçmiş dahil) varken 139 geri alma REDDEDİLİR ve hiçbir şey değişmez. CI'da bu kayıtlar
// aynı veritabanını kullanan uçtan uca testin (ortak lobi) bıraktığı test oturumlarıdır. Ret kanıtlandıktan sonra, yalnız
// bu test veritabanında ve yalnız Ludo/TEK oturumları silinir; ardından gelen geri alma zaten bütün gc_* tablolarını kaldırır.
const ludoTek = (await q(`SELECT s.id FROM gc_sessions s JOIN gc_games g ON g.id = s.game_id WHERE g.slug IN ('ludo', 'tek')`)
  .catch(() => ({ rows: [] }))).rows.map((r) => r.id);
if (ludoTek.length) {
  const before = await snapshot();
  let refused = false;
  try { await q(readFileSync(`${root}tools/sql/geri_al_139_game_center_default_on.sql`, 'utf8')); } catch (e) {
    refused = /Ludo\/TEK için Game Center oturumu kaydı var/.test(e.message); await q('ROLLBACK').catch(() => {});
  }
  check(refused, `Ludo/TEK oturum kaydı varken (${ludoTek.length}) 139 geri alma reddedildi`);
  check(diff(before, await snapshot()).length === 0, 'reddedilen 139 geri alma hiçbir şeyi değiştirmedi');
  await q('BEGIN');
  await q(`DELETE FROM gc_events WHERE session_id = ANY($1)`, [ludoTek]);
  await q(`DELETE FROM gc_session_players WHERE session_id = ANY($1)`, [ludoTek]);
  await q(`DELETE FROM gc_sessions WHERE id = ANY($1)`, [ludoTek]); // gc_launch_tickets / gc_invites: ON DELETE CASCADE
  await q('COMMIT');
  console.log(`(not) önceki testlerden kalan ${ludoTek.length} Ludo/TEK oturumu bu test veritabanından silindi`);
}

// 0b) Coin geçidi işlem kaydı varken 146 geri alma REDDEDİLİR, hiçbir şey değişmez; 146 geri alınmadan 145 ve 138 de çalışmaz.
if ((await q(`SELECT to_regclass('public.gc_wallet_tx') IS NOT NULL AS ok`)).rows[0].ok) {
  const wtx = (await q(`INSERT INTO gc_wallet_tx(provider_id, provider_tx_id, op, request_hash, http_status, response)
    VALUES((SELECT id FROM gc_providers ORDER BY id LIMIT 1), 'prova-' || substr(md5(random()::text), 1, 10), 'debit', repeat('0', 64), 409, '{}')
    RETURNING id`).catch((e) => { console.log(`(not) ${e.message}`); return { rows: [] }; })).rows[0]?.id;
  if (wtx) {
    const before = await snapshot();
    let refused = false;
    try { await q(readFileSync(`${root}tools/sql/geri_al_146_game_wallet_gateway.sql`, 'utf8')); } catch (e) {
      refused = /gc_wallet_tx boş değil/.test(e.message); await q('ROLLBACK').catch(() => {});
    }
    check(refused, 'Coin geçidi işlem kaydı varken 146 geri alma reddedildi');
    // 138 betiği önce açık oturumu denetler; açık oturum varsa (önceki testlerden) o retle durur, 146 denetimi ona kalmaz.
    const openSessions = (await q(`SELECT count(*)::int c FROM gc_sessions WHERE status IN ('waiting', 'playing', 'settling')`)).rows[0].c;
    // 147 kuruluysa 138 betiği önce 147'yi ister (en dıştaki bağımlılık önce geri alınır); 145 betiği 147'yi denetlemez, 146'yı ister.
    const has147 = (await q(`SELECT to_regclass('public.gc_game_access') IS NOT NULL AS ok`)).rows[0].ok;
    for (const f of ['geri_al_145_game_center_lobby.sql', ...(openSessions ? [] : ['geri_al_138_game_center.sql'])]) {
      const want = f.startsWith('geri_al_138') && has147 ? /geri_al_147/ : /geri_al_146/;
      let r = false;
      try { await q(readFileSync(`${root}tools/sql/${f}`, 'utf8')); } catch (e) { r = want.test(e.message); await q('ROLLBACK').catch(() => {}); }
      check(r, `${want.source.slice(-3)} geri alınmadan ${f} reddedildi`);
    }
    if (openSessions) console.log(`(not) ${openSessions} açık oturum var; 138'in 146 denetimi bu koşuda atlandı (açık oturum retti önce gelir)`);
    check(diff(before, await snapshot()).length === 0, 'reddedilen geri almalar hiçbir şeyi değiştirmedi');
    await q(`DELETE FROM gc_wallet_tx WHERE id = $1`, [wtx]);
  } else {
    console.log('(not) prova geçit kaydı oluşturulamadı; 146 ret denetimi atlandı');
  }
}

// 0c) Yayındaki bir oyunun görünürlüğü kısıtlıyken 147 geri alma REDDEDİLİR, hiçbir şey değişmez; 147 geri alınmadan 138 de çalışmaz.
if ((await q(`SELECT to_regclass('public.gc_game_access') IS NOT NULL AS ok`)).rows[0].ok) {
  const pub = (await q(`SELECT id, visibility_mode FROM gc_games WHERE status IN ('published', 'test') ORDER BY slug LIMIT 1`)).rows[0];
  if (pub) {
    await q(`UPDATE gc_games SET visibility_mode = 'selected_users' WHERE id = $1`, [pub.id]);
    const before = await snapshot();
    let refused = false;
    try { await q(readFileSync(`${root}tools/sql/geri_al_147_game_center_access.sql`, 'utf8')); } catch (e) {
      refused = /görünürlüğü kısıtlı yayında\/testte oyun var/.test(e.message); await q('ROLLBACK').catch(() => {});
    }
    check(refused, 'görünürlüğü kısıtlı yayında oyun varken 147 geri alma reddedildi');
    const openSessions = (await q(`SELECT count(*)::int c FROM gc_sessions WHERE status IN ('waiting', 'playing', 'settling')`)).rows[0].c;
    if (!openSessions) {
      let r = false;
      try { await q(readFileSync(`${root}tools/sql/geri_al_138_game_center.sql`, 'utf8')); } catch (e) { r = /geri_al_147/.test(e.message); await q('ROLLBACK').catch(() => {}); }
      check(r, '147 geri alınmadan geri_al_138 reddedildi');
    }
    check(diff(before, await snapshot()).length === 0, 'reddedilen 147 geri alması hiçbir şeyi değiştirmedi');
    await q(`UPDATE gc_games SET visibility_mode = $2 WHERE id = $1`, [pub.id, pub.visibility_mode]);
  } else {
    console.log('(not) yayında oyun yok; 147 ret denetimi atlandı');
  }
}

// 0) Açık oturum varken geri alma reddedilir, hiçbir şey değişmez.
const game = (await q(`INSERT INTO gc_games(slug, title, provider_id, engine, category_id)
  VALUES('prova-' || substr(md5(random()::text), 1, 10), 'Prova', (SELECT id FROM gc_providers ORDER BY id LIMIT 1), 'html5',
         (SELECT id FROM gc_categories ORDER BY id LIMIT 1))
  RETURNING id`).catch((e) => { console.log(`(not) ${e.message}`); return { rows: [] }; })).rows[0]?.id;
// Boş veritabanında geçici bir prova kullanıcısı açılır ve sonda silinir (users özeti başlangıçtan SONRA alınır).
let tempUser = null;
if (game && !(await q(`SELECT 1 FROM users LIMIT 1`)).rowCount) {
  tempUser = (await q(`INSERT INTO users(username, display_name) VALUES('prova138_' || substr(md5(random()::text), 1, 8), 'Prova') RETURNING id`)).rows[0].id;
}
if (game) {
  const sid = (await q(`INSERT INTO gc_sessions(game_id, game_version, mode, status, economy, result_source, min_players, max_players, host_id, expires_at)
    VALUES($1, 1, 'solo', 'waiting', 'free', 'none', 1, 1, (SELECT id FROM users LIMIT 1), NOW() + interval '5 minutes') RETURNING id`, [game])
    .catch((e) => { console.log(`(not) ${e.message}`); return { rows: [] }; })).rows[0]?.id;
  if (sid) {
    const before = await snapshot();
    let refused = false;
    try { await rollback138(); } catch (e) { refused = /Açık Game Center oturumu/.test(e.message); await q('ROLLBACK').catch(() => {}); }
    check(refused, 'açık oturum varken geri alma reddedildi');
    check(diff(before, await snapshot()).length === 0, 'reddedilen geri alma hiçbir şeyi değiştirmedi');
    await q(`DELETE FROM gc_sessions WHERE id = $1`, [sid]);
  } else {
    console.log('(not) prova oturumu oluşturulamadı; ret denetimi atlandı');
  }
  await q(`DELETE FROM gc_games WHERE id = $1`, [game]);
  if (tempUser) await q(`DELETE FROM users WHERE id = $1`, [tempUser]);
} else {
  console.log('(not) prova oyunu oluşturulamadı; ret denetimi atlandı');
}
start = await snapshot();

// 1) Geri al.
await rollback();
const s0 = await snapshot();
check(s0.objects.gcTables === 0 && s0.objects.version === 0, 'geri alma sonrası gc_* tabloları ve 138/139 kayıtları yok');
check(s0.objects.flag === null || start.objects.flag?.enabled === true || start.objects.flag?.allow > 0,
  'kapalı varsayılan game_center bayrağı kaldırıldı (açılmış bayrağa dokunulmaz)');
const byRollback = diff(start, s0).filter((t) => !EXPECTED_CHANGED.has(t));
check(byRollback.length === 0, `geri alma yalnız beklenen tabloları değiştirdi ${byRollback.length ? JSON.stringify(byRollback) : ''}`);

// 2) Uygula.
console.log(migrate().split('\n').map((l) => `      ${l}`).join('\n'));
const s1 = await snapshot();
const changed = diff(s0, s1);
console.log(`      uygulamanın değiştirdiği tablolar: ${JSON.stringify(changed)}`);
check(changed.every((t) => EXPECTED_CHANGED.has(t)), 'uygulama yalnız gc_*, feature_flags ve schema_migrations tablolarını değiştirdi');
for (const t of MUST_NOT_CHANGE) if (s0.sums[t] !== undefined) check(s0.sums[t] === s1.sums[t], `${t} değişmedi (${s1.sums[t].split(':')[0]} satır)`);
check(s1.objects.gcTables === GC_TABLES.length, `${GC_TABLES.length} gc_* tablosu oluşturuldu`);
for (const t of ['gc_sessions', 'gc_session_players', 'gc_launch_tickets', 'gc_wallet_tx']) check(s1.sums[t]?.startsWith('0:'), `${t} boş (oturum yok)`);
const games = (await q(`SELECT slug, status, published_version, economy, result_source FROM gc_games ORDER BY slug`)).rows;
check(JSON.stringify(games.map((g) => g.slug)) === '["ludo","tek"]', `yalnız Ludo ve TEK katalogda: ${JSON.stringify(games.map((g) => g.slug))}`);
check(games.every((g) => g.status === 'published' && g.published_version === 1 && g.economy === 'free' && g.result_source === 'engine'),
  'ikisi de yayınlanmış, ücretsiz masa, sonuç oyun motorundan');
check((await q(`SELECT count(*)::int c FROM gc_game_versions`)).rows[0].c === 2, '2 yayın sürümü anlık görüntüsü var');
const vis = (await q(`SELECT slug, visibility_mode, min_level, access_version FROM gc_games ORDER BY slug`)).rows;
check(vis.every((g) => g.visibility_mode === 'all_users' && g.min_level === 0 && g.access_version === 1),
  `147: mevcut oyunlar herkese açık kaldı ${JSON.stringify(vis.map((g) => `${g.slug}:${g.visibility_mode}`))}`);
const def = (await q(`SELECT column_default FROM information_schema.columns WHERE table_name = 'gc_games' AND column_name = 'visibility_mode'`)).rows[0];
check(/selected_users/.test(def?.column_default ?? ''), `147: yeni oyunun varsayılanı gizli (${def?.column_default})`);
check(s1.sums.gc_game_access?.startsWith('0:'), '147: seçili kullanıcı listesi boş başlar');
// 139 bayrağı açar (denetim kaydıyla); 161 (2.184.0) kalıcı yapıp satırı siler (önceki hâli 'delete' denetim kaydında).
const audit = (await q(`SELECT action, before FROM feature_flag_audit WHERE key = 'game_center' AND admin_id IS NULL ORDER BY id`)).rows;
check(audit.filter((a) => a.action === 'update').length === 1, '139: bayrak açılışı denetim kaydına yazıldı');
const del = audit.filter((a) => a.action === 'delete');
check(s1.objects.flag === null && del.length === 1 && del[0].before?.enabled === true && del[0].before?.rollout_percent === 100,
  '161: game_center kalıcı (bayrak satırı yok; silinmeden önce AÇIK, %100 olduğu denetim kaydında)');

// 3) Yeniden geri al → uygulama öncesiyle BİREBİR aynı.
await rollback();
const s2 = await snapshot();
const back = diff(s0, s2);
check(back.length === 0, `ikinci geri alma uygulama öncesine birebir döndü ${back.length ? JSON.stringify(back) : ''}`);

// 4) Yeniden uygula.
migrate();
const s3 = await snapshot();
check(JSON.stringify(s3.objects) === JSON.stringify(s1.objects), 'yeniden uygulama aynı sonucu verdi');
for (const t of MUST_NOT_CHANGE) if (s0.sums[t] !== undefined) check(s0.sums[t] === s3.sums[t], `${t} yine değişmedi`);

await client.end();
console.log(failures ? `\nSONUÇ: ${failures} denetim KALDI` : '\nSONUÇ: tüm denetimler GEÇTİ');
process.exit(failures ? 1 : 0);
