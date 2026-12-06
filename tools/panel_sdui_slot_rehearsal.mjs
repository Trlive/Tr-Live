#!/usr/bin/env node
// Test paneli provası (SDUI yuvaları, migration 137): yerel test sunucusu + yerel derlenmiş panel + Playwright.
// Panel gerçekten tarayıcıda açılır; beş yuva panelden %100 / en düşük 2.163.7 ile yayınlanır, kullanıcı gözüyle
// denetlenir ve "Acil kapat" ile geri çekilir. Canlıya giden her istek engellenir (yalnız 127.0.0.1 serbest).
//
// Ön koşul: panel yerel API'ye derlenmiş olmalı:
//   (cd web/panel && NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:3299 npx next build)
// Kullanım (BOŞ bir test veritabanıyla):
//   PANEL_TEST_DB=postgresql://postgres@127.0.0.1:5432/trlive_panel_test node tools/panel_sdui_slot_rehearsal.mjs [ekran_görüntüsü_klasörü]
import { spawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const BE = `${REPO}/backend`;
const require = createRequire(`${BE}/package.json`);
const pg = require('pg');
const { chromium } = await import('playwright').catch(() => createRequire(path.join(execFileSync('npm', ['root', '-g']).toString().trim(), '/'))('playwright'));
const { codeFor } = await import(`${BE}/src/modules/auth/totp.service.js`);

const OUT = process.argv[2] || os.tmpdir();
const DB = process.env.PANEL_TEST_DB || '';
const dbName = (() => { try { return new URL(DB).pathname.slice(1); } catch { return ''; } })();
if (!/(test|e2e|prova|rehearsal)/i.test(dbName)) {
  console.error(`Reddedildi: "${dbName || '(yok)'}" bir test veritabanı adı değil. Bu araç yalnız boş test veritabanında çalışır.`);
  process.exit(2);
}
const API = 'http://127.0.0.1:3299';
const PANEL = 'http://127.0.0.1:3300';
const SLOTS = ['events', 'family', 'settings', 'profile_sections', 'agency'];
const tag = Date.now().toString(36);
const env = {
  ...process.env, NODE_ENV: 'test', PORT: '3299', DATABASE_URL: DB, DATABASE_SSL: 'false',
  JWT_SECRET: 'panel-test-secret-panel-test-secret-123456', FIREWALL_ENABLED: 'false',
  UPLOAD_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'trlive-up-')), PUBLIC_BASE_URL: API,
};
const log = (...a) => console.log(...a);
let fails = 0;
const check = (ok, m) => { log(`${ok ? 'GEÇTİ' : 'KALDI'}  ${m}`); if (!ok) fails += 1; };

execFileSync(process.execPath, ['src/infrastructure/database/migration_runner.js'], { cwd: BE, env, stdio: 'ignore' });
const server = spawn(process.execPath, ['src/server.js'], { cwd: BE, env, stdio: ['ignore', 'ignore', 'inherit'] });
for (let i = 0; i < 60; i++) { try { if ((await fetch(`${API}/health`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 500)); }

// Panel statik dosyaları
const root = `${REPO}/web/panel/out`;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.txt': 'text/plain', '.woff2': 'font/woff2' };
const stat = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, PANEL).pathname);
  let f = path.join(root, p);
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': types[path.extname(f)] ?? 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
}).listen(3300);

async function api(method, p, { body, token, headers = {} } = {}) {
  const r = await fetch(API + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  let j = null; try { j = await r.json(); } catch {}
  return { status: r.status, body: j };
}
const pool = new pg.Pool({ connectionString: DB });
try {
  // Yönetici (2FA'lı) ve sıradan kullanıcı
  const reg = async (n) => (await api('POST', '/api/auth/register', { body: { username: `pt_${tag}_${n}`, password: 'sifre123', displayName: n } })).body;
  const a = await reg('admin'); const u = await reg('user');
  await pool.query(`UPDATE users SET system_role = 'admin' WHERE id = $1`, [a.user.id]);
  const l = await api('POST', '/api/auth/login', { body: { username: `pt_${tag}_admin`, password: 'sifre123', device: { id: `ptdev_${tag}`, name: 'pt', platform: 'web' } } });
  let token = l.body.token;
  const s = await api('POST', '/api/auth/2fa/setup', { token });
  const c = await api('POST', '/api/auth/2fa/confirm', { token, body: { code: codeFor(s.body.secret, Math.floor(Date.now() / 30000)) } });
  token = c.body?.token ?? token;
  check((await api('GET', '/api/admin/sdui2/screens', { token })).status === 200, 'yönetici 2FA ile panel uçlarına erişiyor');

  // Karşılaştırma tabanı: kullanıcı gözüyle tüm SDUI ekranları
  const all = (await pool.query(`SELECT screen_id FROM sdui_screens ORDER BY 1`)).rows.map((r) => r.screen_id);
  const view = async () => Object.fromEntries(await Promise.all(all.map(async (id) =>
    [id, JSON.stringify((await api('GET', `/api/sdui/v2/${id}`, { token: u.token, headers: { 'x-app-version': '2.163.7' } })).body?.root ?? null)])));
  const before = await view();
  check(SLOTS.every((id) => before[id] === 'null'), 'yayın öncesi beş yuva kullanıcıya boş (yerleşik ekran aynen)');

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
  const external = [];
  await ctx.route('**/*', (r) => { const h = new URL(r.request().url()).hostname; if (h === '127.0.0.1') return r.continue(); external.push(h); return r.abort(); });
  await ctx.addInitScript(([t, id, un]) => sessionStorage.setItem('trlive.panel.session', JSON.stringify({ panel: 'admin', token: t, user: { id, username: un, systemRole: 'admin' } })), [token, a.user.id, `pt_${tag}_admin`]);
  const page = await ctx.newPage();
  page.on('dialog', (d) => d.accept());
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${PANEL}/admin/screens/`, { waitUntil: 'networkidle' });

  for (const id of SLOTS) {
    const row = page.locator('tr', { has: page.locator(`span:text-is("${id}")`) });
    await row.click();
    await page.getByRole('button', { name: 'Yayınla' }).waitFor();
    await page.waitForFunction((sid) => (document.querySelector('textarea')?.value ?? '').includes(`"screenId": "${sid}"`), id, { timeout: 10000 }).catch(() => {});
    await page.waitForLoadState('networkidle');
    const draftText = await page.locator('textarea').first().inputValue();
    check(draftText.includes(`"screenId": "${id}"`) || draftText.includes(`"screenId":"${id}"`), `${id}: panel 137 taslağını gösteriyor`);
    await page.locator('input[type=number]').first().fill('100');
    const minInput = page.locator('input[type=number]').first().locator('xpath=following-sibling::input[1]');
    await minInput.fill('2.163.7');
    const pubResp = page.waitForResponse((r) => r.url().endsWith(`/sdui2/screens/${id}/publish`));
    await page.getByRole('button', { name: 'Yayınla' }).click();
    check((await pubResp).status() === 200, `${id}: panel "Yayınla" isteği 200 (oran %100, en düşük 2.163.7)`);
    await page.waitForLoadState('networkidle');
    const r = await api('GET', `/api/sdui/v2/${id}`, { token: u.token, headers: { 'x-app-version': '2.163.7' } });
    check(Array.isArray(r.body?.root?.children) && r.body.root.children.length > 0, `${id}: panelden yayınlandı, kullanıcı 2.163.7'de içeriği alıyor`);
    const adm = await api('GET', `/api/admin/sdui2/screens/${id}`, { token });
    check(adm.body?.dirty === false, `${id}: yayından sonra panel "yayınlanmamış değişiklik" göstermiyor`);
    const old = await api('GET', `/api/sdui/v2/${id}`, { token: u.token, headers: { 'x-app-version': '2.150.0' } });
    check(old.body?.root == null, `${id}: eski sürüm (2.150.0) yine yerleşik ekranı görüyor`);
    if (id === 'events') await page.screenshot({ path: `${OUT}/panel_events_yayinda.png`, fullPage: true });
    const offResp = page.waitForResponse((r) => r.url().endsWith(`/sdui2/screens/${id}/rollout`));
    await page.getByRole('button', { name: 'Acil kapat' }).click();
    await offResp; await page.waitForLoadState('networkidle');
    const off = await api('GET', `/api/sdui/v2/${id}`, { token: u.token, headers: { 'x-app-version': '2.163.7' } });
    check(off.body?.root == null, `${id}: "Acil kapat" sonrası kullanıcı yine yerleşik ekranı görüyor`);
  }
  await page.goto(`${PANEL}/admin/screens/`, { waitUntil: 'networkidle' });
  await page.screenshot({ path: `${OUT}/panel_ekran_listesi.png`, fullPage: true });
  const after = await view();
  const others = all.filter((id) => !SLOTS.includes(id));
  check(others.every((id) => before[id] === after[id]), `diğer ${others.length} SDUI ekranı yuva yayınından etkilenmedi`);
  const ext = [...new Set(external)];
  check(!ext.some((h) => /sslip\.io|trlive|130-61-222-48/i.test(h)), `panel canlı TR Live sunucusuna hiç istek atmadı (engellenen dış istekler: ${JSON.stringify(ext)})`);
  check(errors.length === 0, `panelde JavaScript hatası yok ${errors.join(' | ')}`);
  await browser.close();
} catch (e) { console.error(e); fails += 1; }
finally { await pool.end(); server.kill(); stat.close(); }
log(fails ? `\nSONUÇ: ${fails} KALDI` : '\nSONUÇ: tüm denetimler GEÇTİ');
process.exit(fails ? 1 : 0);
