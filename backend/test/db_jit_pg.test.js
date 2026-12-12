// Veritabanı performansı (v2.173.0, docs/VERITABANI_PERFORMANS_2_173.md) GERÇEK PostgreSQL'de:
//   1. Uygulamanın kendi bağlantılarında JIT kapalıdır (oda listesi sorgusunda JIT derlemesi sorgunun kendisinden ~15 kat
//      uzun sürüyordu). Sunucu genel ayarı değiştirilmez; yalnız bu uygulamanın oturumları.
//   2. Migration 144: açık odalar kısmi indeksi var ve yalnız açık odaları kapsar.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';

const skip = !process.env.DATABASE_URL && 'DATABASE_URL yok';

describe('veritabanı oturum ayarı ve oda indeksi', { skip }, () => {
  let db;
  after(async () => { await db?.closeDb(); });

  test('havuzdaki her bağlantıda jit = off (sorgu ve işlem bağlantısı)', async (t) => {
    db = await import('../src/infrastructure/database/database.js');
    // Bilgi (CI günlüğünde görünür): bu PostgreSQL derlemesinde JIT var mı? CI üretimle aynı postgres:18 görüntüsünü kullanır.
    // pg_jit_available() oturumda jit kapalıyken hep false döner: yalnız bu işlem için açılıp sorulur (SET LOCAL).
    const info = await db.tx(async (c) => {
      await c.query('SET LOCAL jit = on');
      return (await c.query(`SELECT version() AS v, pg_jit_available() AS jit, current_setting('jit_above_cost') AS cost`)).rows[0];
    });
    t.diagnostic(`PostgreSQL: ${info.v.split(' on ')[0]} | pg_jit_available=${info.jit} | jit_above_cost=${info.cost}`);
    assert.equal((await db.query('SHOW jit')).rows[0].jit, 'off');
    // tx() havuzdan ayrı bir bağlantı alır; o da aynı ayarla açılmış olmalı.
    const inTx = await db.tx(async (c) => (await c.query('SHOW jit')).rows[0].jit);
    assert.equal(inTx, 'off');
    // Ayar oturuma özeldir: sunucu genel değeri (postgresql.conf) değişmez.
    const boot = (await db.query(`SELECT boot_val FROM pg_settings WHERE name = 'jit'`)).rows[0].boot_val;
    assert.equal(boot, 'on');
  });

  test('migration 144: idx_rooms_active_created yalnız açık odaları kapsar', async () => {
    const r = await db.query(`SELECT indexdef FROM pg_indexes WHERE tablename = 'rooms' AND indexname = 'idx_rooms_active_created'`);
    assert.equal(r.rowCount, 1, 'indeks yok (migration 144 uygulanmamış)');
    assert.match(r.rows[0].indexdef, /\(created_at DESC\) WHERE is_active/);
  });
});
