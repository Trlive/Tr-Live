#!/usr/bin/env node
// Örnek HTML5 oyunun (Refleks) GERÇEK API + oyun sunucusu + başsız Chromium ile uçtan uca denemesi.
//
// Ne yapar: test veritabanında geçici kullanıcı ve ücretsiz oyun oluşturur, yayınlar, oturum açar, açılış adresini
// Chromium'da açar (uygulamanın JS kanalı taklit edilir), 5 tur oynar ve sunucudaki sonucu, olayları, Coin defterini,
// CSP/izin politikasını denetler. Sonunda oluşturduğu satırları siler ve bayrağı eski hâline döndürür.
//
// Not: Chromium'un yerel ağ koruması genel bir kökenden 127.0.0.1'e isteği engellediği için oyun ve API sahte https
// kökenleri (games.test.example, api.test.example) üzerinden yerel sunuculara yönlendirilir. Bu bir test düzeneğidir;
// gerçek cihaz (Android WebView) denemesi DEĞİLDİR.
//
// GÜVENLİK: yalnız adı test/e2e/prova içeren veritabanında çalışır.
// Kullanım (backend klasöründen): DATABASE_URL=postgresql://.../trlive_test node game_host/tools/browser_check.mjs
//   (playwright kurulu olmalı; depoya bağımlılık olarak eklenmedi)
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const B = new URL('../../', import.meta.url).pathname.replace(/\/$/, '');
const DB = process.env.DATABASE_URL || '';
const dbName = (() => { try { return new URL(DB).pathname.slice(1); } catch { return ''; } })();
if (!/(test|e2e|prova)/i.test(dbName)) { console.error(`Reddedildi: "${dbName || '(yok)'}" bir test veritabanı adı değil.`); process.exit(2); }
const API_PORT = 3211, HOST_PORT = 3311;
process.env.DATABASE_URL = DB; process.env.DATABASE_SSL = 'false';
process.env.JWT_SECRET = 'browser-check-secret-0123456789abcdef0123456789';
const db = await import(`${B}/src/infrastructure/database/database.js`);
const cat = await import(`${B}/src/modules/game_center/catalog.service.js`);
const ses = await import(`${B}/src/modules/game_center/sessions.service.js`);
const { createGameHost } = await import(`${B}/game_host/server.js`);
const { chromium } = createRequire(`${process.cwd()}/`)('playwright');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = () => Math.random().toString(36).slice(2, 8);
let failed = 0;
const out = (ok, m) => { if (!ok) failed += 1; console.log(`${ok ? 'GEÇTİ' : 'KALDI'}  ${m}`); };

const flagBefore = (await db.query(`SELECT enabled, rollout_percent FROM feature_flags WHERE key='game_center'`)).rows[0];
await db.query(`UPDATE feature_flags SET enabled = true, rollout_percent = 100 WHERE key='game_center'`);
const user = (await db.query(`INSERT INTO users(username, display_name, coins, account_status) VALUES($1,'Tarayıcı Testi',0,'active') RETURNING id`, ['gcb_' + rnd()])).rows[0].id;
const gameId = await cat.createGame({ slug: 'refleks-' + rnd(), categoryId: 'skill', title: 'Refleks', providerId: 'trlive_html5', engine: 'html5',
  playModes: ['solo'], minPlayers: 1, maxPlayers: 1, entryUrl: 'https://games.test.example/games/refleks/v1/', allowedOrigins: ['https://games.test.example'] }, user);
await cat.publish(gameId, user);
const api = spawn(process.execPath, ['src/server.js'], { cwd: B, env: { ...process.env, NODE_ENV: 'test', PORT: String(API_PORT), FIREWALL_ENABLED: 'false' }, stdio: ['ignore', 'ignore', 'inherit'] });
const host = createGameHost({ api: 'https://api.test.example' });
await new Promise((r) => host.listen(HOST_PORT, '127.0.0.1', r));
let browser; let PAGE; let ERRS = []; let NET = [];
try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`http://127.0.0.1:${API_PORT}/health`)).ok) break; } catch {} await sleep(500); }
  const s = await ses.createSession({ id: user }, { gameId, mode: 'solo' });
  const sid = s.id ?? s.session?.id;
  const l = await ses.launch(user, sid);
  out(/#c=/.test(l.url) && !l.url.includes(user), 'açılış adresi: kod # parçasında, kullanıcı kimliği yok');
  browser = await chromium.launch();
  const page = await browser.newPage(); PAGE = page;
  const bridge = [];
  const net = NET;
  // Uygulamanın JS kanalının yerine: köprü mesajlarını topla (WebView'deki TRGameCenter karşılığı).
  await page.exposeFunction('__bridge', (m) => bridge.push(JSON.parse(m)));
  await page.addInitScript(() => { window.TRGameCenter = { postMessage: (m) => window.__bridge(m) }; });
  // https://games.test.example → yerel oyun sunucusu (başlıklar dahil olduğu gibi).
  await page.route('https://games.test.example/**', async (route) => {
    const u = new URL(route.request().url());
    const r = await fetch(`http://127.0.0.1:${HOST_PORT}${u.pathname}`);
    await route.fulfill({ status: r.status, headers: Object.fromEntries(r.headers), body: Buffer.from(await r.arrayBuffer()) });
  });
  // https://api.test.example → yerel API (yöntem, başlık ve gövde olduğu gibi; CORS yanıtı API'nin kendisinden).
  await page.route('https://api.test.example/**', async (route) => {
    const q = route.request();
    const u = new URL(q.url());
    const h = { ...q.headers() };
    const r = await fetch(`http://127.0.0.1:${API_PORT}${u.pathname}${u.search}`, { method: q.method(), headers: h, body: ['GET', 'HEAD'].includes(q.method()) ? undefined : q.postDataBuffer() });
    await route.fulfill({ status: r.status, headers: Object.fromEntries(r.headers), body: Buffer.from(await r.arrayBuffer()) });
  });
  page.on('request', (r) => net.push(`${r.method()} ${r.url()}`));
  const errors = ERRS;
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${l.url}&n=NONCE123`);
  await page.waitForFunction(() => document.getElementById('msg').textContent === 'Başla', null, { timeout: 15000 });
  out(true, 'oyun açıldı (kod değiştirildi, bilet alındı)');
  out((await page.evaluate(() => location.hash)) === '', 'açılış kodu adresten silindi');
  out(await page.evaluate(() => document.getElementById('who').textContent) === 'Tarayıcı Testi', 'oyuncu görünen adı geldi');
  out(bridge.some((m) => m.type === 'ready' && m.nonce === 'NONCE123'), 'köprü: ready mesajı nonce ile gönderildi');
  out(bridge.every((m) => m.nonce === 'NONCE123' && ['ready', 'progress', 'haptic', 'close', 'error'].includes(m.type)), 'köprü: yalnız izinli türler');
  const reuse = await fetch(`http://127.0.0.1:${API_PORT}/api/game-center/play/exchange`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: decodeURIComponent(l.url.split('#c=')[1]) }) });
  out(reuse.status === 401, `aynı açılış kodu ikinci kez kullanılamadı (${reuse.status})`);
  // Oyna: 5 tur.
  const pad = page.locator('#pad');
  await pad.click();
  for (let i = 0; i < 5; i++) {
    await page.waitForFunction(() => document.getElementById('pad').dataset.state === 'go', null, { timeout: 8000 });
    await pad.dispatchEvent('pointerdown');
    if (i < 4) await page.waitForFunction(() => document.getElementById('pad').dataset.state === 'wait', null, { timeout: 5000 });
  }
  await page.waitForSelector('#result:not([hidden])', { timeout: 5000 });
  out(true, `oyun bitti, puan: ${await page.locator('#score').textContent()}`);
  for (let i = 0; i < 20; i++) { const st = (await db.query(`SELECT status FROM gc_sessions WHERE id=$1`, [sid])).rows[0].status; if (st !== 'playing') break; await sleep(250); }
  const st = (await db.query(`SELECT status, result FROM gc_sessions WHERE id=$1`, [sid])).rows[0];
  out(st.status === 'finished', `oturum sunucuda kapandı (${st.status})`);
  const ev = (await db.query(`SELECT type, payload FROM gc_events WHERE session_id=$1 AND source='client' ORDER BY id`, [sid])).rows;
  out(ev.some((e) => e.type === 'ready' && Number.isFinite(e.payload?.loadMs)), `açılış süresi kaydedildi (loadMs=${ev.find((e) => e.type === 'ready')?.payload?.loadMs})`);
  out(ev.some((e) => e.type === 'score'), 'puan olayı kaydedildi (bilgi amaçlı)');
  const led = (await db.query(`SELECT count(*)::int c FROM activity_ledger WHERE activity='game_center' AND round_id=$1`, [sid])).rows[0].c;
  out(led === 0, 'ücretsiz oyunda hiçbir Coin kaydı yazılmadı');
  const external = net.filter((u) => !/^[A-Z]+ https:\/\/games\.test\.example\//.test(u) && !/^[A-Z]+ https:\/\/api\.test\.example\/api\/game-center\/play\//.test(u));
  out(external.length === 0, `oyun yalnız kendi kökeni ve /play uçlarıyla konuştu ${external.length ? JSON.stringify(external) : ''}`);
  out(errors.length === 0, `konsol/CSP hatası yok ${errors.length ? JSON.stringify(errors) : ''}`);
  const pol = await page.evaluate(() => { const p = document.permissionsPolicy || document.featurePolicy; return p ? ['camera', 'microphone', 'geolocation'].map((f) => f + '=' + p.allowsFeature(f)).join(',') : 'yok'; });
  out(pol === 'camera=false,microphone=false,geolocation=false', `tarayıcı izin politikası: ${pol}`);
} catch (e) {
  failed += 1;
  console.error('HATA', e.message);
  if (PAGE) console.error('sayfa:', await PAGE.evaluate(() => document.getElementById('msg')?.textContent + ' | ' + document.getElementById('sub')?.textContent).catch(() => '?'));
  console.error('hatalar:', ERRS);
  console.error('istekler:', NET);
} finally {
  await browser?.close();
  host.close();
  api.kill('SIGTERM');
  await db.query(`DELETE FROM gc_launch_tickets WHERE user_id=$1`, [user]);
  await db.query(`DELETE FROM gc_events WHERE game_id=$1`, [gameId]);
  await db.query(`DELETE FROM gc_session_players WHERE user_id=$1`, [user]);
  await db.query(`DELETE FROM gc_sessions WHERE game_id=$1`, [gameId]);
  await db.query(`DELETE FROM gc_game_versions WHERE game_id=$1`, [gameId]);
  await db.query(`DELETE FROM gc_games WHERE id=$1`, [gameId]);
  await db.query(`DELETE FROM financial_audit_logs WHERE user_id=$1`, [user]).catch(() => {});
  await db.query(`DELETE FROM users WHERE id=$1`, [user]).catch((e) => console.log('kullanıcı silinemedi:', e.message));
  await db.query(`UPDATE feature_flags SET enabled=$1, rollout_percent=$2 WHERE key='game_center'`, [flagBefore.enabled, flagBefore.rollout_percent]);
  console.log(failed ? `\nSONUÇ: ${failed} denetim KALDI` : '\nSONUÇ: tüm denetimler GEÇTİ');
  process.exit(failed ? 1 : 0);
}
