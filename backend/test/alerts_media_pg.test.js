// Alarm kuralları: ses/görüntü sunucusu ve medya toplu indirme — gerçek PostgreSQL. Yalnız izole test veritabanında.
//  A1 ses sunucusu tek denetimde yanıt vermezse alarm açılmaz (geçici gecikme); ikinci başarısızlıkta kritik alarm açılır
//  A2 sunucu düzelince alarm kendiliğinden kapanır
//  A3 LiveKit yapılandırılmamışsa (geliştirme) alarm açılmaz
//  A4 saatlik indirme sınırına takılan hesap uyarı alarmı açar; sayaç temizlenince kapanır
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

const skip = !process.env.DATABASE_URL && 'DATABASE_URL yok';
process.env.NODE_ENV ||= 'test';
const rnd = () => Math.random().toString(36).slice(2, 10);

describe('Alarm: ses sunucusu ve medya toplu indirme (PostgreSQL)', { skip, timeout: 60000 }, () => {
  let db; let alerts; let user;
  const openKeys = async () => (await db.query(
    `SELECT alert_key, severity FROM alerts WHERE resolved_at IS NULL AND alert_key IN ('media_server','media_abuse')`)).rows;
  const isOpen = async (k) => (await openKeys()).find((r) => r.alert_key === k) ?? null;

  before(async () => {
    db = await import('../src/infrastructure/database/database.js');
    alerts = await import('../src/modules/notifications/alerts.service.js');
    user = (await db.query(`INSERT INTO users(username, display_name) VALUES($1,$1) RETURNING id`, ['alm_' + rnd()])).rows[0];
    await db.query(`UPDATE alerts SET resolved_at = NOW() WHERE resolved_at IS NULL AND alert_key IN ('media_server','media_abuse')`);
    alerts._resetAlertState();
  });

  after(async () => {
    if (!db) return;
    alerts.deps.livekitHealth = (await import('../src/infrastructure/livekit/livekit.js')).livekitHealth;
    await db.query(`DELETE FROM alerts WHERE alert_key IN ('media_server','media_abuse')`).catch(() => {});
    await db.query(`DELETE FROM media_access_stats WHERE user_id = $1`, [user?.id]).catch(() => {});
    await db.query(`DELETE FROM users WHERE id = $1`, [user?.id]).catch(() => {});
    await db.pool?.end?.().catch?.(() => {});
  });

  test('A1-A3 ses sunucusu: iki başarısızlıkta açılır, düzelince kapanır, yapılandırma yoksa sessiz', async () => {
    alerts.deps.livekitHealth = async () => ({ configured: true, ok: false, latencyMs: 4000, error: 'zaman aşımı' });
    await alerts.runAlertChecks();
    assert.equal(await isOpen('media_server'), null, 'tek başarısızlıkta alarm açılmamalı');
    await alerts.runAlertChecks();
    const a = await isOpen('media_server');
    assert.ok(a, 'ikinci başarısızlıkta alarm açılmalı');
    assert.equal(a.severity, 'critical');

    alerts.deps.livekitHealth = async () => ({ configured: true, ok: true, latencyMs: 12, rooms: 3, participants: 40 });
    await alerts.runAlertChecks();
    assert.equal(await isOpen('media_server'), null, 'sunucu düzelince alarm kapanmalı');

    alerts.deps.livekitHealth = async () => ({ configured: false, ok: false });
    await alerts.runAlertChecks();
    await alerts.runAlertChecks();
    assert.equal(await isOpen('media_server'), null, 'LiveKit yapılandırılmamışsa alarm açılmamalı');
  });

  test('A4 medya toplu indirme: sınıra takılan hesap uyarı açar, temizlenince kapanır', async () => {
    alerts.deps.livekitHealth = async () => ({ configured: false, ok: false });
    await alerts.runAlertChecks();
    assert.equal(await isOpen('media_abuse'), null);

    await db.query(`INSERT INTO media_access_stats(user_id, hour, hits, denied) VALUES($1, date_trunc('hour', NOW()), 1600, 100)`, [user.id]);
    await alerts.runAlertChecks();
    const a = await isOpen('media_abuse');
    assert.ok(a, 'sınıra takılan hesap alarm açmalı');
    assert.equal(a.severity, 'warn');
    const detail = (await db.query(`SELECT detail FROM alerts WHERE alert_key='media_abuse' AND resolved_at IS NULL`)).rows[0].detail;
    assert.ok(detail.users.some((u) => u.userId === String(user.id) && u.denied === 100));

    // Yalnız sınır altı kullanım (denied = 0) alarm açmaz.
    await db.query(`UPDATE media_access_stats SET denied = 0, hits = 900 WHERE user_id = $1`, [user.id]);
    await alerts.runAlertChecks();
    assert.equal(await isOpen('media_abuse'), null, 'sınır altı kullanımda alarm kapanmalı');
  });
});
