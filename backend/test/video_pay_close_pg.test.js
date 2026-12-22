// Dönem kapanışı + ay sonu elmas kuralı + görüntülü maaş (v2.187.0) — gerçek PostgreSQL.
//
// Dönem kapanışı TÜM onaylı yayıncıları tarar ve kalan elmaslarını Coin'e çevirir; paylaşılan test veritabanında çalışsa
// başka testlerin bakiyelerine dokunurdu. Bu yüzden test KENDİ geçici veritabanını açar (adı _test ile biter), migration'ları
// orada çalıştırır, işi bitince siler. DATABASE_URL yalnızca sunucu adresini almak için kullanılır.
//
// Kanıtlanan:
//  V1  varsayılan ayarlarla (ay sonu kuralı açık, sesli/görüntülü ayrı) görüntülü maaş ÖDENİR (önceden 0 $ çıkıyordu)
//  V2  önce sesli kota, sonra kalan bakiyeden görüntülü kota düşülür; iki ayrı 'salary_conversion' kaydı yazılır
//  V3  bakiye bozdurulduysa görüntülü taraf yalnızca kalanın karşıladığı seviyeyi alır; artan elmas Coin'e (5:1) çevrilir
//  V4  aynı elmas iki kez ödenmez: düşülen + Coin'e çevrilen = başlangıç bakiyesi; bakiye eksiye düşmez
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import pg from 'pg';

const BASE = process.env.DATABASE_URL;
const skip = !BASE && 'DATABASE_URL yok';
const rnd = () => Math.random().toString(36).slice(2, 10);

describe('Dönem kapanışı: görüntülü maaş ve ay sonu elmas kuralı (PostgreSQL)', { skip, timeout: 120000 }, () => {
  const name = `vidpay_${rnd()}_test`;
  let admin; let url; let db; let closePeriod; let closeDb;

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
    // Uygulama modülleri yeni veritabanına bağlansın diye adres içe aktarmadan ÖNCE değişir (her test dosyası ayrı süreçtir).
    process.env.DATABASE_URL = url;
    process.env.JWT_SECRET ||= 'video-pay-close-pg-test-secret-0123456789';
    process.env.NODE_ENV ||= 'test';
    ({ closePeriod } = await import('../src/modules/wallet/payouts.service.js'));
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

  const mkUser = async (role = 'user') => (await db.query(
    `INSERT INTO users(username, display_name, system_role) VALUES($1,$1,$2) RETURNING id`, ['vp_' + rnd(), role],
  )).rows[0].id;
  const lvl = async (level) => (await db.query(`SELECT diamonds, salary2_cents FROM host_pay_levels WHERE level = $1`, [level])).rows[0];
  // TR saatiyle 2025 Mart'ın d. günü, h:00 (UTC+3).
  const at = (d, h) => new Date(Date.UTC(2025, 2, d, h - 3)).toISOString();

  test('V1–V4: sesli + görüntülü maaş, kota düşümü, bozdurma sonrası seviye, artan elmasın Coin\'e çevrilmesi', async () => {
    const settings = (await db.query(`SELECT month_end_diamond_convert, split_by_room_type FROM agency_settings`)).rows[0];
    assert.equal(settings.month_end_diamond_convert, true, 'varsayılan: ay sonu kuralı açık');
    assert.equal(settings.split_by_room_type, true, 'varsayılan: sesli / görüntülü ayrı');

    const adminId = await mkUser('admin');
    const owner = await mkUser();
    const sender = await mkUser();
    const agency = (await db.query(
      `INSERT INTO agencies(name, owner_id, status, approved_at) VALUES($1,$2,'active','2025-01-01') RETURNING id`, ['Ajans ' + rnd(), owner],
    )).rows[0].id;
    const audioRoom = (await db.query(`INSERT INTO rooms(name, owner_id) VALUES('sesli', $1) RETURNING id`, [owner])).rows[0].id;
    const videoRoom = (await db.query(`INSERT INTO rooms(name, owner_id, room_type) VALUES('görüntülü', $1, 'video') RETURNING id`, [owner])).rows[0].id;

    const L5 = await lvl(5); const L9 = await lvl(9); const L10 = await lvl(10);
    const hostA = await mkUser(); const hostB = await mkUser();
    for (const h of [hostA, hostB]) {
      await db.query(
        `INSERT INTO broadcasters(user_id, agency_id, status, approved_at, joined_agency_at) VALUES($1,$2,'approved','2025-01-01','2025-01-01')`, [h, agency],
      );
    }
    // 22 gün: A sesli 4 saat + görüntülü 2 saat; B yalnızca görüntülü 2 saat.
    for (let d = 3; d < 25; d += 1) {
      await db.query(`INSERT INTO mic_sessions(user_id, room_id, started_at, ended_at) VALUES($1,$2,$3,$4)`, [hostA, audioRoom, at(d, 10), at(d, 14)]);
      for (const h of [hostA, hostB]) {
        await db.query(`INSERT INTO mic_sessions(user_id, room_id, started_at, ended_at) VALUES($1,$2,$3,$4)`, [h, videoRoom, at(d, 15), at(d, 17)]);
      }
    }
    const gift = (to, room, amount) => db.query(
      `INSERT INTO gift_transactions(room_id, sender_id, receiver_id, quantity, coin_amount, diamond_amount, receiver_agency_id, created_at)
       VALUES($1,$2,$3,1,$4,$4,$5,$6)`, [room, sender, to, String(amount), agency, at(10, 12)],
    );
    await gift(hostA, audioRoom, L5.diamonds); // sesli: 5. seviye kotası
    await gift(hostA, videoRoom, L10.diamonds); // görüntülü: 10. seviye kotası
    await gift(hostB, videoRoom, L10.diamonds); // görüntülü: 10. seviye kotası ...
    const bStart = BigInt(L9.diamonds) + 400000n; // ... ama B dönem içinde bir kısmını bozdurmuş: bakiyede 9. seviye + 400 bin kalmış
    const aStart = BigInt(L5.diamonds) + BigInt(L10.diamonds);
    await db.query(`UPDATE users SET diamonds = $2, coins = 0 WHERE id = $1`, [hostA, aStart.toString()]);
    await db.query(`UPDATE users SET diamonds = $2, coins = 0 WHERE id = $1`, [hostB, bStart.toString()]);

    const res = await closePeriod({ adminId, periodKey: '2025-03' });
    assert.equal(res.hostStatements, 2);

    const st = async (uid) => (await db.query(
      `SELECT audio_cents::text, video_cents::text, video_level, consumed_diamonds::text, salary_cents::text, converted_diamonds::text, converted_coins::text
       FROM host_statements WHERE user_id = $1`, [uid],
    )).rows[0];
    const bal = async (uid) => (await db.query(`SELECT diamonds::text, coins::text FROM users WHERE id = $1`, [uid])).rows[0];
    const conv = async (uid) => (await db.query(
      `SELECT diamond_amount::text, description FROM wallet_transactions WHERE user_id = $1 AND transaction_type = 'salary_conversion' ORDER BY diamond_amount`, [uid],
    )).rows;

    // V1 + V2: A — sesli 5. seviye + görüntülü 10. seviye, ikisi de yüksek sütundan; iki kota da düşüldü.
    const a = await st(hostA);
    assert.equal(a.audio_cents, String(L5.salary2_cents));
    assert.equal(a.video_cents, String(L10.salary2_cents), 'görüntülü maaş ödenir (önceden 0)');
    assert.equal(a.video_level, 10);
    assert.equal(a.salary_cents, String(BigInt(L5.salary2_cents) + BigInt(L10.salary2_cents)));
    assert.equal(a.consumed_diamonds, aStart.toString());
    const ca = await conv(hostA);
    assert.deepEqual(ca.map((x) => x.diamond_amount).sort(), [`-${L10.diamonds}`, `-${L5.diamonds}`].sort());
    assert.ok(ca.some((x) => x.description.includes('görüntülü')));
    assert.deepEqual(await bal(hostA), { diamonds: '0', coins: '0' }, 'artan elmas yok: Coin\'e çevrilecek bir şey kalmadı');

    // V3 + V4: B — görüntülü kotanın tamamı bakiyede yok: 9. seviye ödenir, artan 400 bin elmas → 80 bin Coin.
    const b = await st(hostB);
    assert.equal(b.audio_cents, '0');
    assert.equal(b.video_level, 9);
    assert.equal(b.video_cents, String(L9.salary2_cents));
    assert.equal(b.consumed_diamonds, String(L9.diamonds));
    assert.equal(b.converted_diamonds, '400000');
    assert.equal(b.converted_coins, '80000');
    assert.deepEqual(await bal(hostB), { diamonds: '0', coins: '80000' });
    assert.equal(BigInt(b.consumed_diamonds) + BigInt(b.converted_diamonds), bStart, 'düşülen + çevrilen = başlangıç bakiyesi');
  });
});
