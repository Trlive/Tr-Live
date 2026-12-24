// PostgreSQL + gerçek HTTP uçlarıyla çalışan testlerin ortak kurulumu: kendi geçici veritabanını açar, bütün migration'ları
// uygular, uygulamayı boş bir kapıda başlatır; bitince ikisini de kapatır. Ortak test veritabanına dokunmaz.
// Uygulama modülleri DATABASE_URL'i içe aktarılırken okur: her test DOSYASI bir kez startPgApp() çağırır.
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import pg from 'pg';

const BASE = process.env.DATABASE_URL;
export const skipPg = !BASE && 'DATABASE_URL yok';
export const rnd = () => crypto.randomBytes(4).toString('hex');

export async function startPgApp(prefix, { unlockFinance = false } = {}) {
  process.env.JWT_SECRET ||= 'pg-app-test-secret-0123456789abcdef';
  process.env.FIREWALL_ENABLED = 'false';
  process.env.NODE_ENV ||= 'test';
  const name = `trlive_${prefix}_${process.pid}_${rnd()}_test`;
  const adminUrl = new URL(BASE); adminUrl.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  const u = new URL(BASE); u.pathname = `/${name}`;
  const url = u.toString();
  const mig = spawnSync(process.execPath, ['src/infrastructure/database/migration_runner.js'], {
    env: { ...process.env, DATABASE_URL: url, MIGRATION_DATABASE_URL: '', MIGRATION_SET_ROLE: '' }, encoding: 'utf8',
  });
  assert.equal(mig.status, 0, `migration başarısız: ${mig.stderr}`);
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  const q = (s, p = []) => db.query(s, p);
  const one = async (s, p) => (await q(s, p)).rows[0];
  if (unlockFinance) await q(`UPDATE finance_switches SET value = 'false'::jsonb WHERE key IN ('financial_lock','beta_test_mode')`);

  process.env.DATABASE_URL = url;
  delete process.env.FINANCE_DATABASE_URL;
  const { signAccess } = await import('../src/modules/users/sessions.service.js');
  const { closeDb } = await import('../src/infrastructure/database/database.js');
  const { app } = await import('../src/app.js');
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;

  const mkUser = async (role = 'user') => (await one(
    `INSERT INTO users(username, display_name, system_role) VALUES($1,$1,$2) RETURNING id`, [`t_${rnd()}`, role],
  )).id;
  /** Yönetici ('admin') / yardımcı admin ('support'): iki adımlı doğrulaması açık. */
  const mkStaff = async (role = 'admin') => { const id = await mkUser(role); await q(`UPDATE users SET totp_enabled_at = NOW() WHERE id = $1`, [id]); return id; };
  /** İşletme sahibi: OWNER_USER_IDS + mali yazma yetkisi (finance_owners). */
  const mkOwner = async () => {
    const id = await mkStaff('admin');
    await q(`INSERT INTO finance_owners(user_id) VALUES($1) ON CONFLICT DO NOTHING`, [id]);
    process.env.OWNER_USER_IDS = id;
    return id;
  };
  const tokenFor = async (userId, { mfa = true } = {}) => signAccess({ id: userId, token_version: 0 }, (await one(
    `INSERT INTO user_sessions(user_id, refresh_hash, expires_at, mfa_at) VALUES($1, $2, NOW() + INTERVAL '1 day', CASE WHEN $3 THEN NOW() END) RETURNING id`,
    [userId, crypto.randomBytes(32).toString('hex'), mfa],
  )).id);
  const call = async (method, path, { token, body, headers = {} } = {}) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-App-Version': '9.9.9', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch { /* düz metin */ }
    return { status: r.status, body: json ?? text, headers: r.headers };
  };
  const stop = async () => {
    await new Promise((r) => { server.close(r); server.closeAllConnections?.(); });
    await closeDb();
    await db.end();
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.end();
  };
  return { url, base, q, one, mkUser, mkStaff, mkOwner, tokenFor, call, stop };
}
