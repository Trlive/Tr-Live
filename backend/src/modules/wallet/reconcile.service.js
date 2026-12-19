// F-02: Bakiye ↔ işlem defteri mutabakatı.
//
// Değişmez kural: bakiyeyi değiştiren her kod, aynı transaction içinde işaretli (harcama eksi, kazanç artı) bir defter
// satırı yazar. Normal para yolları `wallet_transactions`'a; ETKİNLİK (oyun) turları ise AYRI `activity_ledger`'a yazar
// (tek Coin, ayrı kayıt — Mali Kayıtlar ekranı turlarla dolmaz). Coin tek bakiyedir; iki defter birlikte bakiyeyi birebir
// açıklar. Mutabakat her gün bunu doğrular. Doğrulanan eşitlik, kullanıcı başına:
//
//     users.coins - taban.coins  ==  (Σ wallet_transactions - taban.led_coins) + (Σ activity_ledger - taban.led_activity)
//
// Taban kullanıcı başına bir kez alınır ve o andaki bakiyeyle o andaki defter toplamını birlikte
// saklar. İki taraf da TEK sorguda okunduğundan, sorgu sürerken işlenen bir hediye iki tarafta da
// görünür ya da iki tarafta da görünmez: zaman penceresinden doğan yanlış alarm olmaz.
//
// Ölçek notu: sorgu `wallet_transactions` tablosunun tamamını bir kez tarar. Günde bir çalıştığı
// için bugünkü boyutta sorun değil. Tablo ~50 milyon satırı geçerse artımlı yönteme geçilmeli
// (o zaman commit sırası / zaman damgası farkı için güvenlik payı gerekir).
//
// Migration 150 (PR-1) aynı yöntemi iki bakiyeye daha uygular:
//   Fasulye, kullanıcı başına:  users.usd_cents - taban.usd_cents == Σ usd_transactions.amount_cents - taban.led_usd
//   Bayi stoğu, bayi başına:    coin_balance - taban.coin_balance == net(dealer_transactions) - taban.led_net
// Tabanları ayrı tablolardadır (recon_usd_baseline, recon_dealer_baseline). Yalnız okur ve kaydeder; bakiyeye dokunmaz.
import { query, tx } from '../../infrastructure/database/database.js';

/** Tam tablo taraması: genel 30 sn sorgu sınırı yerine yalnızca bu sorgu için 10 dk (bkz. database.js). */
const longQuery = (sql, params = []) => tx(async (c) => {
  await c.query(`SET LOCAL statement_timeout = '10min'`);
  return c.query(sql, params);
});

/**
 * Taban alma: önce tabanı olmayan satırlar ayrı sorguda FOR KEY SHARE … SKIP LOCKED ile kilitlenir (o anda silinmekte
 * olan satır atlanır, yaşarsa sonraki çalışmada alınır), sonra aynı işlemde yalnız bu kimlikler için taban yazılır.
 * Kilit deyim/işlem bitene kadar silmeyi bekletir, FK kontrolü düşmez. Kilit sorgusu yalnız users / dealer_accounts
 * okur (yalnızca eklenebilir defter tablolarına satır kilidi konmaz; db_roles_grants testi).
 */
const lockedBaseline = (lockSql, insertSql) => tx(async (c) => {
  await c.query(`SET LOCAL statement_timeout = '10min'`);
  const ids = (await c.query(lockSql)).rows.map((r) => r.id);
  if (!ids.length) return { rowCount: 0, rows: [] };
  return c.query(insertSql, [ids]);
});

/**
 * Taban/fark INSERT…SELECT'i okurken başka bir işlem kullanıcıyı (veya bayiyi) silerse FK kontrolü 23503 ile düşer
 * ve bütün mutabakat çalışması başarısız sayılır; aynı silmeyle kilitlenme (40P01) de olabilir. Bu deyimler tekrar
 * çalıştırılabilir (ON CONFLICT / NOT EXISTS / EXISTS süzgeci, tek deyim = ya hep ya hiç); yeni denemede silinen
 * satır görünmez.
 */
const RETRYABLE = new Set(['23503', '40P01']);
export async function retryOnFkRace(fn, tries = 3) {
  for (let i = 1; ; i++) {
    try { return await fn(); } catch (e) { if (!RETRYABLE.has(e?.code) || i >= tries) throw e; }
  }
}

/**
 * Bayi işlem türlerinin stoğa etkisi (yazıldıkları yerler: dealers.service.js, dealer_topup.service.js,
 * admin_dealers.routes.js, usd_wallet.service.js, payments.service.js). Satış ve alt bayiye aktarım yalnız 'done' /
 * 'scheduled' iken düşer: 'cancelled' ve 'refunded' satışta Coin stoğa geri döner (net sıfır).
 * Listede olmayan tür tahminle işaretlenmez; ayrıca sayılır ve bayi farkı olarak raporlanır.
 */
// 'reversal' ve 'debt_offset' (G4, disputes.service.js) İŞARETLİ yazılır: geri alma / mahsup eksi, ters ibraz lehine
// sonuçlanınca iade artı. Bu yüzden coin_amount olduğu gibi toplanır (artı listesinde).
export const DEALER_PLUS_TYPES = ['stock_purchase', 'bonus', 'credit', 'promo', 'admin_topup', 'usd_transfer', 'sub_transfer_in', 'reversal', 'debt_offset'];
export const DEALER_MINUS_TYPES = ['sale', 'sub_transfer_out'];
const sqlList = (a) => a.map((t) => `'${t}'`).join(',');
const DEALER_NET = `COALESCE(SUM(CASE WHEN type IN (${sqlList(DEALER_PLUS_TYPES)}) THEN coin_amount
                  WHEN type IN (${sqlList(DEALER_MINUS_TYPES)}) AND status IN ('done','scheduled') THEN -coin_amount
                  ELSE 0 END), 0)`;
const DEALER_UNKNOWN = `COUNT(*) FILTER (WHERE type NOT IN (${sqlList([...DEALER_PLUS_TYPES, ...DEALER_MINUS_TYPES])}))::int`;

/** Son çalışma ve açık (çözülmemiş) fark sayısı — panel ve uyarı için. */
export async function reconcileStatus() {
  const last = (await query(
    `SELECT id, started_at, finished_at, users_checked, users_new, mismatches, coin_diff, diamond_diff,
            total_coins, total_diamonds, usd_diff, total_usd, dealers_checked, dealer_mismatches, dealer_diff,
            total_dealer_coins, dealer_unknown_rows, manual, failed, note
       FROM wallet_recon_runs ORDER BY id DESC LIMIT 1`,
  )).rows[0] ?? null;
  const open = (await query(`SELECT COUNT(*)::int AS n FROM wallet_recon_items WHERE NOT resolved`)).rows[0].n;
  const openDealer = (await query(`SELECT COUNT(*)::int AS n FROM recon_dealer_items WHERE NOT resolved`)).rows[0].n;
  return { last, openItems: open, openDealerItems: openDealer };
}

/**
 * Mutabakatı çalıştırır. Fark bulursa kaydeder ve mali denetim günlüğüne alarm yazar.
 * Fark kendiliğinden kaybolmaz: panelden incelenip "çözüldü" işaretlenir.
 */
export async function runReconciliation({ manual = false, startedBy = null } = {}) {
  const run = (await query(
    `INSERT INTO wallet_recon_runs(manual, started_by) VALUES($1,$2) RETURNING id, started_at`,
    [manual === true, startedBy],
  )).rows[0];
  try {
    // 1) Tabanı olmayan kullanıcılar için taban al. Bakiye ve defter toplamı aynı sorguda okunur.
    //    Kilit yalnız tabanı olmayan (yeni) satırlara alınır; FOR KEY SHARE bakiye güncellemelerini beklemez.
    const added = await retryOnFkRace(() => lockedBaseline(
      `SELECT u.id FROM users u
        WHERE NOT EXISTS (SELECT 1 FROM wallet_recon_baseline b WHERE b.user_id = u.id)
          FOR KEY SHARE SKIP LOCKED`,
      `INSERT INTO wallet_recon_baseline(user_id, coins, diamonds, led_coins, led_diamonds, led_activity)
       SELECT u.id, u.coins, u.diamonds, COALESCE(w.c, 0), COALESCE(w.d, 0), COALESCE(a.a, 0)
         FROM users u
         LEFT JOIN (SELECT user_id, SUM(coin_amount) AS c, SUM(diamond_amount) AS d
                      FROM wallet_transactions WHERE user_id = ANY($1::uuid[]) GROUP BY user_id) w ON w.user_id = u.id
         LEFT JOIN (SELECT user_id, SUM(amount) AS a FROM activity_ledger
                     WHERE user_id = ANY($1::uuid[]) GROUP BY user_id) a ON a.user_id = u.id
        WHERE u.id = ANY($1::uuid[])
       ON CONFLICT (user_id) DO NOTHING`,
    ));
    // 1b) Fasulye tabanı (ayrı tablo; Fasulye defteri usd_transactions).
    const addedUsd = await retryOnFkRace(() => lockedBaseline(
      `SELECT u.id FROM users u
        WHERE NOT EXISTS (SELECT 1 FROM recon_usd_baseline b WHERE b.user_id = u.id)
          FOR KEY SHARE SKIP LOCKED`,
      `INSERT INTO recon_usd_baseline(user_id, usd_cents, led_usd)
       SELECT u.id, u.usd_cents, COALESCE(t.s, 0)
         FROM users u
         LEFT JOIN (SELECT user_id, SUM(amount_cents) AS s FROM usd_transactions
                     WHERE user_id = ANY($1::uuid[]) GROUP BY user_id) t ON t.user_id = u.id
        WHERE u.id = ANY($1::uuid[])
       ON CONFLICT (user_id) DO NOTHING`,
    ));
    // 1c) Bayi stoğu tabanı.
    await retryOnFkRace(() => lockedBaseline(
      `SELECT d.id FROM dealer_accounts d
        WHERE NOT EXISTS (SELECT 1 FROM recon_dealer_baseline b WHERE b.dealer_id = d.id)
          FOR KEY SHARE SKIP LOCKED`,
      `INSERT INTO recon_dealer_baseline(dealer_id, coin_balance, led_net)
       SELECT d.id, d.coin_balance, COALESCE(t.net, 0)
         FROM dealer_accounts d
         LEFT JOIN (SELECT dealer_id, ${DEALER_NET} AS net FROM dealer_transactions
                     WHERE dealer_id = ANY($1::uuid[]) GROUP BY dealer_id) t ON t.dealer_id = d.id
        WHERE d.id = ANY($1::uuid[])
       ON CONFLICT (dealer_id) DO NOTHING`,
    ));

    // 2) Denetim: tabanı olan her kullanıcı için eşitlik kontrolü (tek sorgu = tutarlı görüntü).
    const check = await longQuery(
      `WITH led AS (SELECT user_id, SUM(coin_amount) AS c, SUM(diamond_amount) AS d
                      FROM wallet_transactions GROUP BY user_id),
            act AS (SELECT user_id, SUM(amount) AS a FROM activity_ledger GROUP BY user_id),
            usd AS (SELECT user_id, SUM(amount_cents) AS s FROM usd_transactions GROUP BY user_id),
            calc AS (
              SELECT b.user_id,
                     -- Coin tek bakiyedir; iki defter (wallet_transactions + activity_ledger) birlikte bakiyeyi açıklar.
                     (u.coins    - b.coins)    - ((COALESCE(led.c, 0) - b.led_coins) + (COALESCE(act.a, 0) - b.led_activity)) AS coin_diff,
                     (u.diamonds - b.diamonds) - (COALESCE(led.d, 0) - b.led_diamonds) AS diamond_diff,
                     -- Fasulye: tabanı yoksa (bu çalışmada yeni alınmadıysa) fark 0 sayılır.
                     CASE WHEN ub.user_id IS NULL THEN 0
                          ELSE (u.usd_cents - ub.usd_cents) - (COALESCE(usd.s, 0) - ub.led_usd) END AS usd_diff,
                     u.coins AS actual_coins, u.diamonds AS actual_diamonds, u.usd_cents AS actual_usd
                FROM wallet_recon_baseline b
                JOIN users u ON u.id = b.user_id
                LEFT JOIN led ON led.user_id = b.user_id
                LEFT JOIN act ON act.user_id = b.user_id
                LEFT JOIN recon_usd_baseline ub ON ub.user_id = b.user_id
                LEFT JOIN usd ON usd.user_id = b.user_id
            )
       SELECT (SELECT COUNT(*)::int FROM calc)                      AS users_checked,
              (SELECT COALESCE(SUM(coins), 0)    FROM users)        AS total_coins,
              (SELECT COALESCE(SUM(diamonds), 0) FROM users)        AS total_diamonds,
              (SELECT COALESCE(SUM(usd_cents), 0) FROM users)       AS total_usd,
              COALESCE(json_agg(json_build_object(
                'userId', user_id, 'coinDiff', coin_diff, 'diamondDiff', diamond_diff, 'usdDiff', usd_diff,
                'coins', actual_coins, 'diamonds', actual_diamonds, 'usd', actual_usd
              )) FILTER (WHERE coin_diff <> 0 OR diamond_diff <> 0 OR usd_diff <> 0), '[]'::json) AS bad
         FROM calc`,
    );
    const row = check.rows[0];
    const bad = row.bad ?? [];

    // 3) Farkları kaydet.
    if (bad.length) {
      await retryOnFkRace(() => query(
        `INSERT INTO wallet_recon_items(run_id, user_id, coin_diff, diamond_diff, actual_coins, actual_diamonds, usd_diff, actual_usd)
         SELECT $1, v.uid, v.cd, v.dd, v.c, v.d, v.ud, v.u
           FROM unnest($2::uuid[], $3::bigint[], $4::bigint[], $5::bigint[], $6::bigint[], $7::bigint[], $8::bigint[])
                AS v(uid, cd, dd, c, d, ud, u)
          WHERE EXISTS (SELECT 1 FROM users x WHERE x.id = v.uid)`,
        [run.id, bad.map((x) => x.userId), bad.map((x) => String(x.coinDiff)), bad.map((x) => String(x.diamondDiff)),
          bad.map((x) => String(x.coins)), bad.map((x) => String(x.diamonds)), bad.map((x) => String(x.usdDiff)),
          bad.map((x) => String(x.usd))],
      ));
      // Alarm: mali denetim günlüğüne tek satır (panelde "İşlem kaydı" sekmesinde de görünür).
      await query(
        `INSERT INTO financial_audit_logs(admin_id, action, reference_type, reference_id, amount_coins, balance_before, balance_after, metadata)
         VALUES($1,'reconcile_mismatch','reconcile',$2,$3,0,0,$4)`,
        [startedBy, String(run.id), String(bad.reduce((s, x) => s + BigInt(x.coinDiff), 0n)),
          JSON.stringify({ users: bad.length, usdDiff: bad.reduce((t, x) => t + BigInt(x.usdDiff), 0n).toString(),
            sample: bad.slice(0, 20) })],
      ).catch((e) => console.error('[mutabakat] alarm yazılamadı:', e.message));
      console.error(`[mutabakat] ${bad.length} kullanıcıda fark bulundu (çalışma #${run.id}).`);
    }

    // 4) Bayi stoğu denetimi (tek sorgu = tutarlı görüntü). Bilinmeyen türdeki satırlar da fark sayılır.
    const dcheck = (await longQuery(
      `WITH net AS (SELECT dealer_id, ${DEALER_NET} AS net, ${DEALER_UNKNOWN} AS unknown
                      FROM dealer_transactions GROUP BY dealer_id),
            calc AS (
              SELECT b.dealer_id,
                     (d.coin_balance - b.coin_balance) - (COALESCE(net.net, 0) - b.led_net) AS coin_diff,
                     d.coin_balance AS actual_balance, COALESCE(net.unknown, 0) AS unknown
                FROM recon_dealer_baseline b
                JOIN dealer_accounts d ON d.id = b.dealer_id
                LEFT JOIN net ON net.dealer_id = b.dealer_id
            )
       SELECT (SELECT COUNT(*)::int FROM calc)                            AS dealers_checked,
              (SELECT COALESCE(SUM(coin_balance), 0) FROM dealer_accounts) AS total_dealer_coins,
              (SELECT COALESCE(SUM(unknown), 0)::int FROM calc)           AS unknown_rows,
              COALESCE(json_agg(json_build_object(
                'dealerId', dealer_id, 'coinDiff', coin_diff, 'balance', actual_balance, 'unknown', unknown
              )) FILTER (WHERE coin_diff <> 0 OR unknown <> 0), '[]'::json) AS bad
         FROM calc`,
    )).rows[0];
    const dbad = dcheck.bad ?? [];
    if (dbad.length) {
      await retryOnFkRace(() => query(
        `INSERT INTO recon_dealer_items(run_id, dealer_id, coin_diff, actual_balance, unknown_rows)
         SELECT $1, v.did, v.cd, v.b, v.u FROM unnest($2::uuid[], $3::bigint[], $4::bigint[], $5::int[]) AS v(did, cd, b, u)
          WHERE EXISTS (SELECT 1 FROM dealer_accounts x WHERE x.id = v.did)`,
        [run.id, dbad.map((x) => x.dealerId), dbad.map((x) => String(x.coinDiff)), dbad.map((x) => String(x.balance)),
          dbad.map((x) => x.unknown)],
      ));
      await query(
        `INSERT INTO financial_audit_logs(admin_id, action, reference_type, reference_id, amount_coins, balance_before, balance_after, metadata)
         VALUES($1,'reconcile_dealer_mismatch','reconcile',$2,$3,0,0,$4)`,
        [startedBy, String(run.id), String(dbad.reduce((t, x) => t + BigInt(x.coinDiff), 0n)),
          JSON.stringify({ dealers: dbad.length, sample: dbad.slice(0, 20) })],
      ).catch((e) => console.error('[mutabakat] bayi alarmı yazılamadı:', e.message));
      console.error(`[mutabakat] ${dbad.length} bayide stok farkı bulundu (çalışma #${run.id}).`);
    }

    const coinDiff = bad.reduce((s, x) => s + BigInt(x.coinDiff), 0n);
    const diaDiff = bad.reduce((s, x) => s + BigInt(x.diamondDiff), 0n);
    const usdDiff = bad.reduce((s, x) => s + BigInt(x.usdDiff), 0n);
    const dealerDiff = dbad.reduce((s, x) => s + BigInt(x.coinDiff), 0n);
    await query(
      `UPDATE wallet_recon_runs SET finished_at = NOW(), users_checked = $2, users_new = $3, mismatches = $4,
              coin_diff = $5, diamond_diff = $6, total_coins = $7, total_diamonds = $8, usd_diff = $9, total_usd = $10,
              dealers_checked = $11, dealer_mismatches = $12, dealer_diff = $13, total_dealer_coins = $14,
              dealer_unknown_rows = $15 WHERE id = $1`,
      [run.id, row.users_checked, added.rowCount, bad.length, coinDiff.toString(), diaDiff.toString(),
        String(row.total_coins), String(row.total_diamonds), usdDiff.toString(), String(row.total_usd),
        dcheck.dealers_checked, dbad.length, dealerDiff.toString(), String(dcheck.total_dealer_coins), dcheck.unknown_rows],
    );
    return {
      runId: Number(run.id), usersChecked: row.users_checked, usersNew: added.rowCount, usdBaselinesNew: addedUsd.rowCount,
      mismatches: bad.length, coinDiff: coinDiff.toString(), diamondDiff: diaDiff.toString(), usdDiff: usdDiff.toString(),
      totalCoins: String(row.total_coins), totalDiamonds: String(row.total_diamonds), totalUsd: String(row.total_usd),
      dealersChecked: dcheck.dealers_checked, dealerMismatches: dbad.length, dealerDiff: dealerDiff.toString(),
      totalDealerCoins: String(dcheck.total_dealer_coins), dealerUnknownRows: dcheck.unknown_rows,
    };
  } catch (error) {
    await query(`UPDATE wallet_recon_runs SET finished_at = NOW(), failed = TRUE, note = $2 WHERE id = $1`,
      [run.id, String(error.message).slice(0, 400)]).catch(() => {});
    throw error;
  }
}

/** Günlük zamanlayıcı: son 20 saatte çalışma yoksa çalıştırır (yeniden başlatmalar işi tekrarlamasın). */
export function startReconcileTicker() {
  const tick = async () => {
    try {
      const r = await query(`SELECT 1 FROM wallet_recon_runs WHERE started_at > NOW() - INTERVAL '20 hours' LIMIT 1`);
      if (r.rowCount) return;
      const out = await runReconciliation();
      console.log(`[mutabakat] ${out.usersChecked} kullanıcı denetlendi, ${out.mismatches} fark; `
        + `${out.dealersChecked} bayi, ${out.dealerMismatches} stok farkı.`);
    } catch (e) { console.error('[mutabakat] çalıştırılamadı:', e.message); }
  };
  const first = setTimeout(tick, 120000); // açılıştan 2 dk sonra
  first.unref();
  const timer = setInterval(tick, 3600e3); // saat başı bakar, günde bir çalışır
  timer.unref();
  return timer;
}
