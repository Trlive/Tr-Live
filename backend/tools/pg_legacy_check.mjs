// Eski bahis temizliği (v2.163.4) + ETKİNLİK ekonomisi (v2.163.5) için GERÇEK PostgreSQL doğrulaması. `npm test`
// DB'siz çalışır; bu harness ayrıdır ve atılabilir bir test veritabanına bağlanır: migration 131/132'nin şema
// sonucu, mali kaydı olan etkinliğin silinemeyip arşivlendiği, finance_guard'ın defter mint'ini engellediği,
// ETKİNLİK cüzdanının eşzamanlı/tekrar gönderimde tutarlı kaldığı, turların AYRI activity_ledger'a yazılıp Mali
// Kayıtlar (wallet_transactions) defterine YAZILMADIĞI ve eski adlı oyunun reddedildiği GERÇEK veritabanında denetlenir.
//
// Kullanım (ÖNCE migration'lar uygulanmış atılabilir bir DB'ye):
//   DATABASE_URL="postgres://user:pass@localhost:5432/trlive_test?sslmode=disable" node tools/pg_legacy_check.mjs
// CANLI veritabanına ASLA bağlanmayın: bu betik veri yazar ve siler (yalnızca kendi ürettiği satırları).
import { query, tx, closeDb } from '../src/infrastructure/database/database.js';
import { removeOrArchiveActivities } from '../src/modules/games/activity_archive.service.js';
import { CoinWallet } from '../src/modules/games/game_wallet.service.js';

let fails = 0;
const ok = (cond, msg) => { console.log(cond ? `  ✓ ${msg}` : `  ✗ FAIL: ${msg}`); if (!cond) fails += 1; };
const section = (t) => console.log(`\n${t}`);
const tag = `pgchk_${Date.now()}`;

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL gerekli (atılabilir test DB).');

  section('1) Şema: migration 131 sonucu (FK RESTRICT + archived_at)');
  const fks = (await query(
    `SELECT conrelid::regclass::text AS child, confdeltype FROM pg_constraint
      WHERE confrelid='activity_items'::regclass AND contype='f'
        AND conrelid IN ('activity_orders'::regclass,'activity_rounds'::regclass)`,
  )).rows;
  ok(fks.length === 2 && fks.every((r) => r.confdeltype === 'r'),
    `activity_orders/rounds → activity_items ON DELETE RESTRICT (${fks.map((r) => `${r.child}:${r.confdeltype}`).join(', ')})`);
  const col = (await query(`SELECT 1 FROM information_schema.columns WHERE table_name='activity_items' AND column_name='archived_at'`)).rowCount;
  ok(col === 1, 'activity_items.archived_at sütunu var');
  // migration 132: etkinlik defteri + (activity, tx_id) benzersizliği (idempotency'nin şema güvencesi).
  const ledTbl = (await query(`SELECT 1 FROM information_schema.tables WHERE table_name='activity_ledger'`)).rowCount;
  ok(ledTbl === 1, 'activity_ledger tablosu var (migration 132)');
  const ledUniq = (await query(
    `SELECT 1 FROM pg_constraint WHERE conrelid='activity_ledger'::regclass AND contype='u'
       AND conkey = (SELECT array_agg(attnum ORDER BY attnum) FROM pg_attribute
                      WHERE attrelid='activity_ledger'::regclass AND attname IN ('activity','tx_id'))`)).rowCount;
  ok(ledUniq === 1, 'activity_ledger (activity, tx_id) UNIQUE — tekrar callback şema düzeyinde engellenir');
  const reconCol = (await query(`SELECT 1 FROM information_schema.columns WHERE table_name='wallet_recon_baseline' AND column_name='led_activity'`)).rowCount;
  ok(reconCol === 1, 'wallet_recon_baseline.led_activity sütunu var (mutabakat etkinlik defterini kapsar)');

  section('2) Mali koruma: siparişli etkinlik ham DELETE ile silinemez, arşivlenir; boş olan silinir');
  const u = (await query(
    `INSERT INTO users(public_id, username, display_name, coins, account_status)
     VALUES($1,$1,'PG Check',10000,'active') RETURNING id`, [`${tag}_u`.slice(0, 20)],
  )).rows[0].id;
  const withOrder = (await query(`INSERT INTO activity_items(title, link_url) VALUES($1,$2) RETURNING id`, [`${tag} A`, `{base}/g/${tag}a/`])).rows[0].id;
  const noOrder = (await query(`INSERT INTO activity_items(title, link_url) VALUES($1,$2) RETURNING id`, [`${tag} B`, `{base}/g/${tag}b/`])).rows[0].id;
  await query(`INSERT INTO activity_orders(activity_id, order_id, user_id, amount, balance_after, reason) VALUES($1,'o1',$2,-100,9900,'t')`, [withOrder, u]);
  // RESTRICT ihlalinin SQLSTATE'i sürüme bağlı: PG 18 sürüm notu "Report RESTRICT foreign key violations with SQLSTATE
  // 23001 (restrict_violation) instead of 23503 (foreign_key_violation)"; PG ≤17 ri_triggers.c her yolda 23503 verir.
  // Gevşek "ikisinden biri" kabul edilmez: sunucu sürümüne göre TEK beklenen kod + ihlal edilen kısıt adı ve tablo birebir.
  const ver = Number((await query(`SELECT current_setting('server_version_num') AS v`)).rows[0].v);
  const wantCode = ver >= 180000 ? '23001' : '23503';
  const fkName = (await query(
    `SELECT conname FROM pg_constraint WHERE conrelid='activity_orders'::regclass
        AND confrelid='activity_items'::regclass AND contype='f' AND confdeltype='r'`,
  )).rows.map((r) => r.conname);
  ok(fkName.length === 1, `activity_orders → activity_items RESTRICT kısıtı tek ve adı bulundu (${fkName.join(', ')})`);
  try { await query(`DELETE FROM activity_items WHERE id=$1`, [withOrder]); ok(false, 'ham DELETE geçti (olmamalıydı)'); }
  catch (e) {
    ok(e.code === wantCode && e.table === 'activity_orders' && e.constraint === fkName[0],
      `siparişli etkinliğin ham DELETE'i FK RESTRICT ile reddedildi (PG ${ver}: beklenen ${wantCode}, gelen ${e.code}; `
      + `tablo=${e.table}; kısıt=${e.constraint})`);
  }
  ok((await query(`SELECT count(*)::int n FROM activity_items WHERE id=$1`, [withOrder])).rows[0].n === 1,
    'reddedilen DELETE sonrası etkinlik satırı DURUYOR');
  ok((await query(`SELECT count(*)::int n FROM activity_orders WHERE activity_id=$1 AND amount=-100 AND balance_after=9900`, [withOrder])).rows[0].n === 1,
    'reddedilen DELETE sonrası mali sipariş kaydı DEĞİŞMEDEN DURUYOR');
  const r1 = await tx((c) => removeOrArchiveActivities(c, 'id=$1', [withOrder]));
  ok(r1.archived === 1 && r1.deleted === 0, `siparişli etkinlik arşivlendi ${JSON.stringify(r1)}`);
  const r2 = await tx((c) => removeOrArchiveActivities(c, 'id=$1', [noOrder]));
  ok(r2.deleted === 1 && r2.archived === 0, `boş etkinlik silindi ${JSON.stringify(r2)}`);
  const a = (await query(`SELECT enabled, archived_at IS NOT NULL AS arch FROM activity_items WHERE id=$1`, [withOrder])).rows[0];
  ok(a && a.enabled === false && a.arch === true, 'arşivlenen etkinlik satırı DURUYOR, kapalı, archived_at dolu');
  ok((await query(`SELECT count(*)::int n FROM activity_orders WHERE activity_id=$1`, [withOrder])).rows[0].n === 1, 'mali sipariş kaydı KORUNDU');

  section('3) finance_guard: admin_adjustment defter mint\'i finance_actor olmadan engellenir');
  try {
    await query(`INSERT INTO wallet_transactions(user_id, transaction_type, coin_amount, description) VALUES($1,'admin_adjustment',100,'x')`, [u]);
    ok(false, 'admin_adjustment geçti (olmamalıydı)');
  } catch (e) { ok(e.code === '42501', `admin_adjustment finance_guard ile reddedildi (${e.code})`); }

  section('4) ETKİNLİK cüzdanı (tek Coin + AYRI defter): eşzamanlılık, idempotency, Mali Kayıtlar ayrımı, eski ad reddi');
  // Ürün modeli: Coin TEKTİR (users.coins). Etkinlik turu AYRI `activity_ledger`'a yazılır, `wallet_transactions`'a (Mali
  // Kayıtlar) YAZILMAZ. Bu bölüm bu ayrımı ve bakiye tutarlılığını GERÇEK PostgreSQL'de doğrular.
  const w = new CoinWallet('Çark Testi', `${tag}_game`);
  await query(`UPDATE users SET coins=10000 WHERE id=$1`, [u]);
  const wtxBefore = BigInt((await query(`SELECT COALESCE(SUM(coin_amount),0) s FROM wallet_transactions WHERE user_id=$1`, [u])).rows[0].s);
  const res = await Promise.all([...Array(10)].map((_, i) => w.debit(u, 100, `${tag}_c${i}`, { i })));
  const okCount = res.filter((r) => r.ok).length;
  const bal = BigInt((await query(`SELECT coins FROM users WHERE id=$1`, [u])).rows[0].coins);
  ok(bal === 10000n - BigInt(okCount) * 100n, `eşzamanlı 10×debit tutarlı: bakiye=${bal}, başarılı=${okCount}`);
  // AYRI defter: harcama toplamı tek bakiye deltasını birebir açıklar.
  const actSum = BigInt((await query(`SELECT COALESCE(SUM(amount),0) s FROM activity_ledger WHERE user_id=$1`, [u])).rows[0].s);
  ok(actSum === bal - 10000n, `activity_ledger toplamı (${actSum}) = bakiye deltası (${bal - 10000n})`);
  const ledRows = (await query(`SELECT count(*)::int n, count(DISTINCT balance_after)::int d FROM activity_ledger WHERE user_id=$1`, [u])).rows[0];
  ok(ledRows.n === okCount && ledRows.d === okCount, `her hareket tekil balance_after bıraktı (satır=${ledRows.n}, tekil=${ledRows.d})`);
  // Mali Kayıtlar defterine (wallet_transactions) HİÇ yazılmadı — etkinlik turları ayrı tutulur.
  const wtxAfter = BigInt((await query(`SELECT COALESCE(SUM(coin_amount),0) s FROM wallet_transactions WHERE user_id=$1`, [u])).rows[0].s);
  ok(wtxAfter === wtxBefore, `etkinlik turu wallet_transactions'a YAZILMADI (önce=${wtxBefore}, sonra=${wtxAfter})`);
  // Tekrar gönderim (idempotency): aynı (activity, tx_id) çift düşme yapmaz; tek defter satırı kalır.
  const d1 = await w.debit(u, 100, `${tag}_dup`, {}); const d2 = await w.debit(u, 100, `${tag}_dup`, {});
  const n = (await query(`SELECT count(*)::int n FROM activity_ledger WHERE activity=$1 AND tx_id=$2`, [`${tag}_game`, `${tag}_dup`])).rows[0].n;
  ok(d1.ok && d2.ok && d2.dup === true && n === 1, `tekrar gönderim tek defter satırı yazdı (n=${n}, dup=${d2.dup})`);
  // Mali denetim kaydı ayrı ve değiştirilemez: reference_type='activity_round'.
  const auditN = (await query(`SELECT count(*)::int n FROM financial_audit_logs WHERE user_id=$1 AND reference_type='activity_round'`, [u])).rows[0].n;
  ok(auditN === okCount + 1, `her etkinlik hareketi mali denetim kaydı bıraktı (n=${auditN})`);
  // Kazanç aynı tek bakiyeye eklenir.
  const preWin = Number((await query(`SELECT coins FROM users WHERE id=$1`, [u])).rows[0].coins);
  const credit = await w.credit(u, 500, `${tag}_win`, {});
  ok(credit.ok && credit.balance === preWin + 500, `kazanç tek bakiyeye eklendi (${preWin} → ${credit.balance})`);
  const retired = await new CoinWallet('King Bahsi', 'king-bahsi').debit(u, 100, `${tag}_ret`, {});
  ok(retired.ok === false && retired.error === 'GAME_RETIRED', 'eski adlı oyun cüzdanı GAME_RETIRED döndü');

  // Temizlik: yalnızca bu betiğin ürettiği satırlar.
  await query(`DELETE FROM financial_audit_logs WHERE user_id=$1`, [u]);
  await query(`DELETE FROM activity_ledger WHERE user_id=$1`, [u]);
  await query(`DELETE FROM wallet_transactions WHERE user_id=$1`, [u]);
  await query(`DELETE FROM game_wallet_tx WHERE user_id=$1`, [u]);
  await query(`DELETE FROM activity_orders WHERE activity_id=$1`, [withOrder]);
  await query(`DELETE FROM activity_items WHERE id=ANY($1)`, [[withOrder, noOrder]]);
  await query(`DELETE FROM users WHERE id=$1`, [u]);

  console.log(fails ? `\nSONUÇ: ${fails} KONTROL BAŞARISIZ` : '\nSONUÇ: TÜM GERÇEK-PG KONTROLLERİ GEÇTİ');
}

main().then(() => closeDb()).then(() => process.exit(fails ? 1 : 0))
  .catch(async (e) => { console.error('HATA:', e.message); try { await closeDb(); } catch { /* kapanıyor */ } process.exit(1); });
