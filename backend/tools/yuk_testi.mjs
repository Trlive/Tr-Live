#!/usr/bin/env node
// TR Live — uygulamanın gerçek istek düzeniyle yük testi (REST + WebSocket). YALNIZ bu makinedeki test veritabanında çalışır.
//
//   createdb trlive_yuk
//   node tools/yuk_testi.mjs --db postgresql://postgres:postgres@localhost:5432/trlive_yuk --users 300 --rooms 20 --duration 40
//   node tools/yuk_testi.mjs --db … --users 300 --rooms 20 --yeniden-baslat evet     (sunucu yeniden başlayınca toparlanma)
//
// Ne yapar: göçleri uygular, sunucuyu ayrı bir süreç olarak açar, test kullanıcılarını doğrudan veritabanına yazar; sonra her
// sanal kullanıcı telefon uygulamasının yaptığı istekleri yapar:
//   açılış   : /me, app/config, rooms/countries, rooms, messages/alerts, me/badges + WebSocket
//   ana ekran: 20 sn'de bir oda listesi                                            (home_screen.dart)
//   odada    : giriş zinciri, 60 sn'de bir kalp atışı, sohbet mesajı               (room_screen.dart)
//   kopunca  : uygulamanın bekleme süreleriyle yeniden bağlanır, oda durumunu yeniden alır (socket_service.dart, _resync)
// Ne ölçer: uç başına p50/p95/p99 ve hata, sohbet mesajının karşıya varış süresi, sunucunun işlemci / bellek / olay döngüsü
// gecikmesi, PostgreSQL işlemcisi. Ses ve görüntü (LiveKit) ÖLÇÜLMEZ: onun için tools/livekit_load.
// Sınır: yük üreticisi, sunucu ve veritabanı aynı makinededir; sonuç BU makine içindir, canlı sunucunun kapasitesi değildir.
//
// Seçenekler (varsayılan): --users 100 --rooms 10 --duration 40 --ramp 10 --inroom 0.5 (odadakilerin payı) --chat 30 (sn'de bir mesaj)
//   --list 20 --pool 20 --port 3499 --yukselmeyi-olc evet (kullanıcıların geliş anı da ölçüme girer)
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { monitorEventLoopDelay } from 'node:perf_hooks';

if (process.env.YUK_OLCUM === '1') {
  // Sunucu süreci içinde: olay döngüsü gecikmesi ve bellek, saniyede bir ana sürece bildirilir.
  const h = monitorEventLoopDelay({ resolution: 10 }); h.enable();
  setInterval(() => { process.send?.({ p99: h.percentile(99) / 1e6, max: h.max / 1e6, rss: process.memoryUsage().rss }); h.reset(); }, 1000).unref();
  process.channel?.unref?.();
} else await main();

async function main() {
  const { spawn, spawnSync } = await import('node:child_process'); const { readFileSync, readdirSync } = await import('node:fs');
  const { randomBytes } = await import('node:crypto'); const os = await import('node:os');
  const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
  const num = (k, d) => { const n = Number(arg(k, d)); if (!Number.isFinite(n) || n < 0) { console.error(`--${k} sayı olmalı`); process.exit(2); } return n; };
  const BACKEND = arg('backend', fileURLToPath(new URL('..', import.meta.url))).replace(/\/$/, ''); const DB = arg('db', process.env.YUK_DB ?? ''); const PORT = num('port', 3499);
  const USERS = num('users', 100); const ROOMS = Math.max(1, num('rooms', 10)); const SEC = num('duration', 40); const RAMP = num('ramp', 10); const IN_ROOM = num('inroom', 0.5); const CHAT = num('chat', 30); const LIST = num('list', 20);
  let u; try { u = new URL(DB); } catch { console.error('Kullanım: --db postgresql://…@localhost:5432/<adında yuk/test/e2e geçen veritabanı>'); process.exit(2); }
  if (!['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) || !/(yuk|test|e2e)/i.test(u.pathname)) { console.error('Güvenlik: yalnız bu makinedeki, adında "yuk", "test" ya da "e2e" geçen veritabanı kullanılabilir.'); process.exit(2); }

  const require = createRequire(`${BACKEND}/package.json`); const pg = require('pg'); const jwt = require('jsonwebtoken'); const { WebSocket } = require('ws');
  const secret = randomBytes(32).toString('hex'); const base = `http://127.0.0.1:${PORT}`; const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'test', PORT: String(PORT), DATABASE_URL: DB, DATABASE_SSL: 'false', DATABASE_POOL_MAX: arg('pool', '20'), JWT_SECRET: secret, FIREWALL_ENABLED: 'false', UPLOAD_DIR: `${os.tmpdir()}/yuk_uploads`, PUBLIC_BASE_URL: base };
  const mig = spawnSync(process.execPath, ['src/infrastructure/database/migration_runner.js'], { cwd: BACKEND, encoding: 'utf8', env });
  if (mig.status !== 0) { console.error('Veritabanı göçleri uygulanamadı:\n' + (mig.stdout + mig.stderr).slice(-2000)); process.exit(1); }

  // --- sunucu süreci ---
  let srv = null; let log = ''; const samples = []; let on = false;
  process.on('exit', () => { try { srv?.kill('SIGKILL'); } catch { /* kapalı */ } }); // araç hata verse de sunucu açık kalmaz
  const startServer = async () => {
    srv = spawn(process.execPath, [...arg('node-args', '').split(' ').filter(Boolean), '--import', fileURLToPath(import.meta.url), ...(arg('import') ? ['--import', arg('import')] : []), 'src/server.js'], { cwd: BACKEND, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], env: { ...env, YUK_OLCUM: '1' } });
    const me = srv; me.stdout.on('data', (d) => { log += d; }); me.stderr.on('data', (d) => { log += d; }); me.on('message', (m) => { if (on) samples.push(m); });
    for (let i = 0; ; i += 1) { if (me.exitCode != null || i > 300) { console.error('Sunucu açılmadı:\n' + log.slice(-2000)); process.exit(1); } try { if ((await fetch(`${base}/health`)).ok) return; } catch { /* bekle */ } await sleep(100); }
  };
  const stopServer = () => new Promise((r) => { if (srv.exitCode != null || srv.signalCode) return r(); srv.once('exit', r); srv.kill('SIGTERM'); const me = srv; setTimeout(() => me.kill('SIGKILL'), 12e3).unref(); });
  await startServer();

  // --- test kullanıcıları (doğrudan veritabanına) ---
  const db = new pg.Client(DB); await db.connect(); const run = Date.now().toString(36);
  const users = (await db.query(`WITH n AS (INSERT INTO users(username, display_name, password_hash, public_id, setup_done) SELECT 'yt_${run}_'||g, 'Yük '||g, 'x', (100000000 + (random()*800000000)::int + g)::text, true FROM generate_series(1,$1::int) g RETURNING id)
     INSERT INTO user_sessions(user_id, refresh_hash, device_id, platform, expires_at) SELECT id, md5(id::text)||md5('${run}'||id), 'yt', 'android', now() + interval '1 day' FROM n RETURNING id AS sid, user_id AS id`, [USERS])).rows
    .map((x, i) => ({ i, id: x.id, t: jwt.sign({ sub: x.id, tv: 0, sid: x.sid }, secret, { expiresIn: '1d', algorithm: 'HS256' }) }));

  // --- ölçüm ---
  const st = new Map(); const chat = []; const ready = []; let events = 0; let drops = 0; const why = {}; let stop = false; let storm = null;
  const pct = (a, p) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]; };
  const call = async (name, me, path, method = 'GET', body = undefined) => {
    const t0 = performance.now(); let ok = false; let data = null; let code = 'bağlantı';
    try { const r = await fetch(base + path, { method, headers: { authorization: `Bearer ${me.t}`, 'content-type': 'application/json', 'x-app-version': '99.0.0' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20e3) }); code = r.status; data = await r.json().catch(() => null); ok = r.ok; } catch { /* sayılır */ }
    if (on) { let s = st.get(name); if (!s) st.set(name, (s = { ms: [], fail: 0, codes: {} })); if (ok) s.ms.push(performance.now() - t0); else { s.fail += 1; s.codes[code] = (s.codes[code] || 0) + 1; } }
    return ok ? data : null;
  };
  const EXTRAS = ['scoreboard', 'pk', 'room-pk', 'lucky-bags', 'mic/queue', 'music', 'rocket', 'game?type=any'];
  const extras = (me) => Promise.all(EXTRAS.map((x) => call('GET oda/diğer', me, `/api/rooms/${me.room.id}/${x}`)).concat(call('GET oda/diğer', me, '/api/activities/access'), call('GET oda/diğer', me, `/api/rooms/hosts/${me.room.owner}/favorite`)));
  // Odaya giriş: --tek-giris evet → yeni uygulama gibi tek istek; yoksa eski uygulama gibi ayrı istekler.
  const ONE = arg('tek-giris', '') === 'evet';
  const enter = async (me, p) => (ONE ? call('GET oda/entry', me, `${p}/entry`) : (await Promise.all([call('GET oda/members', me, `${p}/members`), call('GET oda/messages', me, `${p}/messages`)]), extras(me)));
  const inbox = (me) => Promise.all([call('GET /messages/alerts', me, '/api/messages/alerts'), call('GET /me/badges', me, '/api/me/badges')]);
  // Bağlantı: kopunca uygulamanın bekleme süreleri (1012 = sunucu yeniden başlıyor: 1,5–3 sn; sonra 1, 2, 4, 6 … sn).
  const connect = (me) => new Promise((res) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { authorization: `Bearer ${me.t}` }, localAddress: `127.0.${1 + (me.i >> 8)}.${me.i & 255}`, handshakeTimeout: 12e3 }); me.ws = ws; let opened = false; let last = ''; // ayrı IP: sunucunun IP başına 300 bağlantı sınırı ölçümü bozmasın
    ws.on('message', async (raw) => {
      if (on) events += 1; const s = String(raw);
      if (s.startsWith('{"type":"connected"')) {
        opened = true; me.attempt = 0; if (me.joined) ws.send(JSON.stringify({ type: 'room_subscribe', roomId: me.room.id })); res();
        if (me.lost) { me.lost = false; const wait = [inbox(me)]; if (me.joined) wait.push(call('GET oda/members', me, `/api/rooms/${me.room.id}/members`).then(() => Promise.all([call('GET oda/messages', me, `/api/rooms/${me.room.id}/messages`), extras(me)]))); await Promise.all(wait); storm?.push(performance.now()); }
        return;
      }
      const m = s.includes('"room_message"') && s.match(/yt@(\d+\.?\d*)/); if (m && on) chat.push(performance.timeOrigin + performance.now() - Number(m[1]));
    });
    ws.on('close', (code) => { res(); if (stop || me.ws !== ws) return; if (on) { drops += 1; const k = `${opened ? 'bağlıyken' : 'bağlanırken'} ${code}${last ? ` ${last}` : ''}`; why[k] = (why[k] || 0) + 1; } me.lost = true; const n = me.attempt ?? 0; me.attempt = n + 1; const wait = code === 1012 ? 1500 + Math.random() * 1500 : Math.min(me.room ? 6 : 30, 2 ** Math.min(n, 5)) * 1000 + Math.random() * 400; setTimeout(() => { if (!stop) connect(me); }, wait); });
    ws.on('error', (e) => { last = e.code || e.message; });
  });

  // --- odalar (ilk ROOMS kullanıcı oda açar) ---
  const rooms = [];
  for (const me of users.slice(0, ROOMS)) { const r = await call('oda aç', me, '/api/rooms', 'POST', { roomType: 'audio', name: 'Yük odası', tags: ['sohbet'], seatCount: 12 }); if (r?.room?.id) { rooms.push({ id: r.room.id, owner: me.id }); me.room = rooms.at(-1); } }
  if (!rooms.length) { console.error('Oda açılamadı; sunucu çıktısı:\n' + log.slice(-1500)); process.exit(1); }

  const user = async (me) => {
    await sleep((me.i / USERS) * RAMP * 1000);
    await call('GET /me', me, '/api/me');
    await Promise.all([connect(me), call('GET /app/config', me, '/api/app/config'), call('GET /rooms/countries', me, '/api/rooms/countries'), call('GET /rooms (liste)', me, '/api/rooms'), inbox(me)]);
    if (!me.room && me.i / USERS < IN_ROOM + ROOMS / USERS) me.room = rooms[me.i % rooms.length];
    if (!me.room) { while (!stop) { await sleep(LIST * 1000 * (0.8 + Math.random() * 0.4)); if (!stop) await call('GET /rooms (liste)', me, '/api/rooms'); } return; }
    const p = `/api/rooms/${me.room.id}`;
    me.joined = Boolean(await call('POST oda/join', me, `${p}/join`, 'POST', {})); if (me.ws?.readyState === 1) me.ws.send(JSON.stringify({ type: 'room_subscribe', roomId: me.room.id }));
    const e0 = performance.now(); await enter(me, p); if (on) ready.push(performance.now() - e0);
    let hb = performance.now() + Math.random() * 60e3; let ms = performance.now() + Math.random() * CHAT * 1000;
    while (!stop) {
      await sleep(250); const now = performance.now(); if (stop) break;
      if (now > hb) { hb = now + 60e3; await call('POST oda/heartbeat', me, `${p}/heartbeat`, 'POST', {}); }
      if (now > ms) { ms = now + CHAT * 1000 * (0.7 + Math.random() * 0.6); await call('POST oda/messages', me, `${p}/messages`, 'POST', { text: `merhaba yt@${(performance.timeOrigin + performance.now()).toFixed(1)}` }); }
    }
  };

  // --- işlemci (yalnız Linux: /proc) ---
  const ticks = () => {
    const o = { node: 0, pg: 0, idle: 0, all: 0, at: Date.now() };
    try {
      const c = readFileSync('/proc/stat', 'utf8').split('\n')[0].trim().split(/\s+/).slice(1).map(Number); o.idle = c[3] + c[4]; o.all = c.slice(0, 8).reduce((a, b) => a + b, 0);
      for (const d of readdirSync('/proc')) { if (!/^\d+$/.test(d)) continue; let s; try { s = readFileSync(`/proc/${d}/stat`, 'utf8'); } catch { continue; } const name = s.slice(s.indexOf('(') + 1, s.lastIndexOf(')')); const f = s.slice(s.lastIndexOf(')') + 2).split(' '); const t = Number(f[11]) + Number(f[12]); if (Number(d) === srv.pid) o.node += t; else if (name.startsWith('postgres')) o.pg += t; }
    } catch { /* yok */ }
    return o;
  };
  const report = (c0, c1, peak) => {
    const el = (c1.at - c0.at) / 1000; const rows = [...st].map(([ad, s]) => ({ uç: ad, istek: s.ms.length + s.fail, 'istek/sn': +((s.ms.length + s.fail) / el).toFixed(1), p50: Math.round(pct(s.ms, 50)), p95: Math.round(pct(s.ms, 95)), p99: Math.round(pct(s.ms, 99)), hata: s.fail, kod: s.fail ? JSON.stringify(s.codes) : '' })).sort((a, b) => b.p95 - a.p95);
    console.table(rows); const n = rows.reduce((a, r) => a + r.istek, 0); const f = rows.reduce((a, r) => a + r.hata, 0);
    console.log(`Toplam ${(n / el).toFixed(1)} istek/sn · hata ${f} · sohbet varış süresi p50 ${pct(chat, 50).toFixed(0)} / p95 ${pct(chat, 95).toFixed(0)} / p99 ${pct(chat, 99).toFixed(0)} ms (${chat.length} teslim) · WebSocket ${(events / el).toFixed(0)} olay/sn, kopma ${drops}${drops ? ` (${Object.entries(why).map(([k, v]) => `${k}: ${v}`).join(', ')})` : ''}`);
    if (ready.length) console.log(`Odaya giriş bilgilerinin tamamı: p50 ${pct(ready, 50).toFixed(0)} / p95 ${pct(ready, 95).toFixed(0)} / p99 ${pct(ready, 99).toFixed(0)} ms (${ready.length} giriş)`);
    console.log(`İşlemci (100 = bir çekirdek): sunucu ortalama %${((c1.node - c0.node) / el).toFixed(0)}, en yüksek 2 sn %${peak.node.toFixed(0)} · PostgreSQL ortalama %${((c1.pg - c0.pg) / el).toFixed(0)}, en yüksek 2 sn %${peak.pg.toFixed(0)} · makinenin boşta kalanı %${(((c1.idle - c0.idle) / Math.max(1, c1.all - c0.all)) * 100).toFixed(0)}`);
    console.log(`Olay döngüsü gecikmesi: p99 en yüksek ${Math.max(0, ...samples.map((s) => s.p99)).toFixed(0)} ms, tek seferde ${Math.max(0, ...samples.map((s) => s.max)).toFixed(0)} ms · sunucu belleği ${((samples[0]?.rss ?? 0) / 1048576).toFixed(0)} → ${((samples.at(-1)?.rss ?? 0) / 1048576).toFixed(0)} MB · sunucu günlüğü ${(log.length / 1024).toFixed(0)} KB`);
  };

  console.log(`${USERS} kullanıcı (${Math.round(IN_ROOM * 100)}% odada, ${rooms.length} oda) · ${RAMP} sn yükselme + ${SEC} sn ölçüm · bağlantı havuzu ${arg('pool', '20')}`);
  const all = users.map((x) => user(x)); const withRamp = arg('yukselmeyi-olc', '') === 'evet'; if (!withRamp) await sleep(RAMP * 1000);
  on = true; const c0 = ticks(); const peak = { node: 0, pg: 0 }; let prev = c0;
  const sampler = setInterval(() => { const c = ticks(); const d = (c.at - prev.at) / 1000; peak.node = Math.max(peak.node, (c.node - prev.node) / d); peak.pg = Math.max(peak.pg, (c.pg - prev.pg) / d); prev = c; }, 2000);
  await sleep((SEC + (withRamp ? RAMP : 0)) * 1000); const c1 = ticks(); clearInterval(sampler); if (arg('import')) { srv.kill('SIGUSR2'); await sleep(300); }
  on = false; report(c0, c1, peak);

  if (arg('yeniden-baslat', '') === 'evet') {
    // Yayın (güncelleme) anı: sunucu kapanıp açılır; herkes yeniden bağlanıp durumunu yeniden alır.
    st.clear(); samples.length = 0; storm = []; const t0 = performance.now(); const live = users.filter((x) => x.ws?.readyState === 1).length; await stopServer(); const closed = performance.now(); await startServer(); const up = performance.now(); on = true; const s0 = ticks(); const pk = { node: 0, pg: 0 }; let p2 = s0;
    const sm = setInterval(() => { const c = ticks(); const d = (c.at - p2.at) / 1000; pk.node = Math.max(pk.node, (c.node - p2.node) / d); pk.pg = Math.max(pk.pg, (c.pg - p2.pg) / d); p2 = c; }, 1000);
    while (storm.length < live && performance.now() - up < 60e3) await sleep(200);
    clearInterval(sm); const s1 = ticks(); on = false; const rec = storm.map((x) => x - t0);
    console.log(`\nYENİDEN BAŞLATMA: kapanış ${(closed - t0).toFixed(0)} ms, açılış ${(up - closed).toFixed(0)} ms. ${storm.length}/${live} kullanıcı toparlandı; kapanıştan itibaren p50 ${(pct(rec, 50) / 1000).toFixed(1)} / p95 ${(pct(rec, 95) / 1000).toFixed(1)} / en geç ${(Math.max(0, ...rec) / 1000).toFixed(1)} sn`); report(s0, s1, pk);
  }
  console.log(`Makine: ${os.cpus()[0]?.model ?? '?'} · ${os.cpus().length} çekirdek · ${(os.totalmem() / 2 ** 30).toFixed(0)} GB · yük üreticisi ve veritabanı da bu makinede. Bu sonuç canlı sunucunun kapasitesi DEĞİLDİR.`);
  stop = true; await Promise.race([Promise.allSettled(all), sleep(25e3)]); for (const x of users) x.ws?.terminate(); await sleep(300);
  // --- temizlik: açılan odalar kapatılır (test kullanıcıları veritabanında kalır; silmek için: dropdb) ---
  const ids = rooms.map((r) => r.id); await db.query(`UPDATE rooms SET is_active = FALSE, closed_at = now() WHERE id = ANY($1::uuid[])`, [ids]); await db.query(`DELETE FROM room_members WHERE room_id = ANY($1::uuid[])`, [ids]); await db.end(); await stopServer(); process.exit(0);
}
