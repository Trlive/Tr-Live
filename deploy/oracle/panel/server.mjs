// TR Live sunucu paneli (https://ALAN-ADI/panel). Telefondan tarayıcıyla açılır; şifre kurulumda verilen PANEL_PASSWORD.
// Yapabildikleri: durum, ayarlar (Google/Facebook anahtarları vb.), eski veritabanını aktarma, şimdi güncelle.
// Ek paket gerektirmez (Node + PostgreSQL araçları).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { readHeader, unwrapKey, verifyBody, decryptStream } from './backup_crypto.mjs';

const PORT = 8090;
const ENV_DIR = '/data/env';
const STATE = '/data/state';
const PASSWORD = process.env.PANEL_PASSWORD || '';
const DB = process.env.DATABASE_URL;
const DOMAIN = () => readText(`${ENV_DIR}/domain`).trim() || process.env.DOMAIN || '';
const SSLIP = () => readText(`${ENV_DIR}/sslip`).trim();

// Panelden değiştirilebilen ayarlar (sunucuya ortam değişkeni olarak geçer).
const KEYS = [
  ['GOOGLE_CLIENT_ID', 'Google Client ID', false],
  ['GOOGLE_CLIENT_SECRET', 'Google Client secret', true],
  ['FACEBOOK_APP_ID', 'Facebook App ID', false],
  ['FACEBOOK_APP_SECRET', 'Facebook App Secret', true],
  ['ADMIN_USERNAMES', 'Yönetici kullanıcı adları (virgülle)', false],
  ['OWNER_USER_IDS', 'İşletme sahibi (owner) hesabının uygulamadaki ID numarası. Yalnızca bu hesap Coin üretir; hesapta iki adımlı doğrulama açık olmalı', false],
  ['STAFF_MFA_REQUIRED', 'Yönetici / yardımcı admin için iki adımlı doğrulama zorunlu (1 = evet, 0 = yalnızca acil durumda geçici kapatma). Owner için her zaman zorunlu', false],
  ['GLOBAL_GIFT_MIN_COINS', 'Global hediye şeridi alt sınırı (Coin)', false],
  ['BANNED_WORDS', 'Yasaklı kelimeler (virgülle)', false],
  ['FIREWALL_ALLOW_IPS', 'Asla engellenmeyecek IP adresleri (virgülle)', false],
  ['PAY_DOMAIN', 'Ayrı Coin yükleme sitesi alan adı (isteğe bağlı, ör. odeme.alanadi.com — DNS bu sunucuyu göstermeli)', false],
  ['PAYTR_MERCHANT_ID', 'PayTR mağaza no', false],
  ['PAYTR_MERCHANT_KEY', 'PayTR Merchant Key', true],
  ['PAYTR_MERCHANT_SALT', 'PayTR Merchant Salt', true],
  ['PAYTR_TEST_MODE', 'PayTR test modu (1 = test, 0 = canlı)', false],
  ['USDT_TRC20_ADDRESS', 'USDT (TRC20) tahsilat cüzdanı adresi (T...)', false],
  ['TRONGRID_API_KEY', 'TronGrid API anahtarı (isteğe bağlı)', true],
  ['GOOGLE_PLAY_PACKAGE', 'Google Play uygulama kimliği (boşsa com.trlive.tr_live)', false],
  ['GOOGLE_PLAY_SERVICE_ACCOUNT', 'Google Play servis hesabı anahtarı (JSON dosyasının içeriği; uygulama içi Coin satışı için)', true],
  ['FIREBASE_GOOGLE_SERVICES', 'Telefon bildirimi 1/2: google-services.json dosyası (Firebase)', true, 'json'],
  ['FIREBASE_SERVICE_ACCOUNT', 'Telefon bildirimi 2/2: Firebase hizmet hesabı anahtarı (…firebase-adminsdk….json dosyası)', true, 'json'],
  ['BACKUP_REMOTE', 'Uzak yedek (isteğe bağlı): uç-nokta kova anahtar-kimliği gizli-anahtar [bölge] — boşlukla ayırın (KURULUM.md 7)', true],
];

// Firebase'in iki dosyası karıştırılırsa ya da farklı projedense kaydedilmeden söylenir (boş alan = kayıtlı değer kalır).
function checkFirebase(f, env) {
  const read = (k) => {
    const typed = String(f.get(k) ?? '').trim();
    try { return { typed, j: JSON.parse(typed || env[k] || 'null') }; } catch { return { typed, j: undefined }; }
  };
  const app = read('FIREBASE_GOOGLE_SERVICES');
  const key = read('FIREBASE_SERVICE_ACCOUNT');
  const has = (j) => Array.isArray(j?.client) && j.client.some((c) => c?.client_info?.android_client_info?.package_name === 'com.trlive.tr_live');
  if (app.typed && app.j?.private_key) return 'Kaydedilmedi: 1/2 alanına hizmet hesabı anahtarı seçilmiş. Buraya google-services.json gelecek.';
  if (app.typed && !has(app.j)) return 'Kaydedilmedi: google-services.json dosyasında com.trlive.tr_live uygulaması yok. Firebase\'te bu paket adıyla Android uygulaması ekleyip dosyayı yeniden indirin.';
  if (key.typed && !(key.j?.private_key && key.j?.client_email)) return 'Kaydedilmedi: 2/2 alanındaki dosya hizmet hesabı anahtarı değil. Firebase → Proje ayarları → Hizmet hesapları → Yeni özel anahtar oluştur.';
  if ((app.typed || key.typed) && app.j && key.j && app.j.project_info?.project_id !== key.j.project_id) return 'Kaydedilmedi: iki Firebase dosyası farklı projelere ait.';
  return '';
}

function readText(f) {
  try { return fs.readFileSync(f, 'utf8'); } catch { return ''; }
}
function readEnv(f) {
  const out = {};
  for (const line of readText(f).split('\n')) {
    const i = line.indexOf('=');
    if (i <= 0) continue;
    let v = line.slice(i + 1);
    if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) v = v.slice(1, -1);
    out[line.slice(0, i).trim()] = v;
  }
  return out;
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const touch = (name) => fs.writeFileSync(`${STATE}/${name}`, new Date().toISOString());

function psql(url, sql) {
  return new Promise((resolve) => {
    execFile('psql', [url, '-At', '-c', sql], { timeout: 20000 }, (err, stdout, stderr) => resolve(err ? { error: (stderr || err.message).trim() } : { out: stdout.trim() }));
  });
}

// ---- Paket 1: mutabakat kanıtı (canlı kurulumdan önce ve sonra; SALT OKUNUR) ----
// Taban: kesim anı C = şimdi. Karşılaştırma: aynı C ile tekrar sayılır. C'den ÖNCEKİ defter satırlarının sayısı ve tutarları
// birebir aynı olmalı (geçmiş değişmedi); canlı trafik C'den sonraki satırları etkiler, karşılaştırmayı bozmaz.
// Sorgular yalnızca SELECT'tir ve salt okunur oturumda çalışır (default_transaction_read_only).
const RECON_LEDGERS = [
  ['wallet_transactions', 'Coin / Diamond defteri', ['coin_amount', 'diamond_amount']],
  ['gift_transactions', 'Hediye kayıtları', ['coin_amount', 'diamond_amount']],
  ['usd_transactions', 'Fasulye defteri', ['amount_cents']],
  ['usd_coin_exchanges', 'Fasulye → Coin', ['amount_cents', 'coins']],
  ['usd_dealer_transfers', 'Fasulye → bayi', ['amount_cents', 'coins']],
  ['usd_withdrawals', 'Fasulye çekim talepleri', ['amount_cents']],
  ['period_diamond_conversions', 'Dönem sonu Diamond çevirimi', ['diamonds', 'coins']],
  ['agency_commissions', 'Ajans komisyonları', ['diamond_amount']],
  ['dealer_transactions', 'Bayi hareketleri', ['coin_amount']],
  ['payment_orders', 'Ödeme siparişleri', ['coins']],
  ['play_purchases', 'Google Play satın almaları', ['coins']],
  ['game_wallet_tx', 'Oyun cüzdanı', ['delta']],
  ['financial_audit_logs', 'Mali denetim kaydı', []],
];
function roQuery(sql) {
  return new Promise((resolve) => {
    execFile('psql', [DB, '-At', '-c', sql], { timeout: 600000, env: { ...process.env, PGOPTIONS: '-c default_transaction_read_only=on -c statement_timeout=600000' } },
      (err, stdout, stderr) => resolve(err ? { error: (stderr || err.message).trim() } : { out: stdout.trim() }));
  });
}
async function reconSnapshot(cutoff) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(cutoff)) throw new Error('Kesim anı geçersiz.');
  const parts = RECON_LEDGERS.map(([t, , cols]) => `'${t}', (SELECT json_build_array(count(*)${cols.map((c) => `, coalesce(sum(${c}), 0)::text`).join('')}) FROM ${t} WHERE created_at < '${cutoff}'::timestamptz)`);
  const sql = `SELECT json_build_object(${parts.join(', ')},
    '_bakiye', (SELECT json_build_array(count(*), coalesce(sum(coins),0)::text, coalesce(sum(diamonds),0)::text, coalesce(sum(usd_cents),0)::text) FROM users),
    '_bayi_stok', (SELECT coalesce(sum(coin_balance),0)::text FROM dealer_accounts),
    '_fasulye_fark', (SELECT count(*) FROM users u JOIN LATERAL (SELECT balance_after FROM usd_transactions t WHERE t.user_id = u.id ORDER BY created_at DESC, id DESC LIMIT 1) l ON true WHERE l.balance_after <> u.usd_cents),
    '_mutabakat', (SELECT json_build_array(r.finished_at, r.mismatches, (SELECT count(*) FROM wallet_recon_items WHERE NOT resolved)) FROM wallet_recon_runs r ORDER BY r.id DESC LIMIT 1),
    '_ajans_komisyon', (SELECT json_build_object('accrued', count(*) FILTER (WHERE status = 'accrued'), 'paid', count(*) FILTER (WHERE status = 'paid'),
      'diamond', coalesce(sum(diamond_amount), 0)::text, 'ilk', min(created_at), 'son', max(created_at)) FROM agency_commissions))`;
  const r = await roQuery(sql);
  if (r.error) throw new Error(r.error.split('\n')[0]);
  return JSON.parse(r.out);
}
let reconBusy = false;
const reconLog = (line) => fs.appendFileSync(`${STATE}/recon.log`, `${line}\n`);
async function runRecon(mode) {
  reconBusy = true;
  try {
    if (mode === 'base') {
      const cutoff = new Date(Date.now() - 1000).toISOString();
      const v = await reconSnapshot(cutoff);
      fs.writeFileSync(`${STATE}/recon-baseline.json`, JSON.stringify({ cutoff, takenAt: new Date().toISOString(), v }));
      fs.writeFileSync(`${STATE}/recon.log`, `TABAN alındı · kesim anı ${cutoff}\n`);
      reconLog(`  Bakiye (kullanıcı | Coin | Diamond | Fasulye kuruş): ${v._bakiye.join(' | ')} · bayi stoğu: ${v._bayi_stok}`);
      reconLog(`  Fasulye bakiye ↔ defter farklı kullanıcı: ${v._fasulye_fark} · son Coin/Diamond mutabakatı: ${JSON.stringify(v._mutabakat)}`);
      // Her defterin satır sayısı ve toplamı (salt okunur). G8: agency_commissions'ın canlıda boş olup olmadığı buradan okunur.
      for (const [t, label] of RECON_LEDGERS) reconLog(`  ${label} (${t}): ${v[t].join(' | ')}`);
      const ak = v._ajans_komisyon;
      reconLog(`  G8 ajans komisyonları (agency_commissions): bekleyen ${ak.accrued} · ödenmiş ${ak.paid} · toplam Diamond ${ak.diamond} · ilk ${ak.ilk ?? '-'} · son ${ak.son ?? '-'}`);
      reconLog('Bitti.');
      return;
    }
    const b = JSON.parse(readText(`${STATE}/recon-baseline.json`) || 'null');
    if (!b) throw new Error('Önce taban alın.');
    const v = await reconSnapshot(b.cutoff);
    fs.writeFileSync(`${STATE}/recon.log`, `KARŞILAŞTIRMA · kesim anı ${b.cutoff} (taban ${b.takenAt}) · şimdi ${new Date().toISOString()}\n`);
    let bad = 0;
    for (const [t, label] of RECON_LEDGERS) {
      const same = JSON.stringify(v[t]) === JSON.stringify(b.v[t]);
      if (!same) bad += 1;
      reconLog(`  ${same ? '✅' : '❌'} ${label}: kesimden önceki satırlar ${same ? 'aynı' : `DEĞİŞMİŞ (önce ${JSON.stringify(b.v[t])} → şimdi ${JSON.stringify(v[t])})`}`);
    }
    const fas = Number(v._fasulye_fark) <= Number(b.v._fasulye_fark);
    if (!fas) bad += 1;
    reconLog(`  ${fas ? '✅' : '❌'} Fasulye bakiye ↔ defter farklı kullanıcı: önce ${b.v._fasulye_fark}, şimdi ${v._fasulye_fark}`);
    const m = v._mutabakat;
    reconLog(`  ${m && Number(m[1]) === 0 && Number(m[2]) === 0 ? '✅' : '⚠️'} Son Coin/Diamond mutabakatı: ${m ? `${m[0]} · fark ${m[1]} · açık ${m[2]}` : 'hiç çalışmamış'} (yönetim paneli → Mutabakat → Şimdi çalıştır)`);
    reconLog(`  ℹ️ Bakiye şimdi: ${v._bakiye.join(' | ')} (taban ${b.v._bakiye.join(' | ')}) · bayi stoğu ${v._bayi_stok} (taban ${b.v._bayi_stok}) — canlı işlemlerle değişebilir`);
    reconLog(bad ? `❌ ${bad} kalemde fark var: DURUN, rol ayrımını geri alın ve inceleyin.` : '✅ Geçmiş finansal kayıtlar değişmemiş.');
    reconLog('Bitti.');
  } catch (e) {
    reconLog(`❌ ${e.message}`); reconLog('Bitti.');
  } finally { reconBusy = false; }
}
const RETENTION_DAYS = 7;
// İşletme sahibinin kullanıcıya doğrudan Coin yüklemeleri 'owner_adjust' türüyle defterde durur (hiçbir uygulama ekranında
// görünmez). Bu bölüm YALNIZCA sunucu panelinde (owner'a özel) görünür. 7 günden eskiler owner onayıyla silinebilir.
// Silme: aynı anda mutabakat tabanı (wallet_recon_baseline.led_coins) o kadar düşürülür → bakiye ↔ defter değişmezi korunur,
// yanlış mutabakat alarmı oluşmaz. Kullanıcı bakiyeleri, hediye, Diamond, maaş ve çekim kayıtları ETKİLENMEZ.
async function ownerGrantsSection() {
  const sumq = await psql(DB, `SELECT
      COALESCE(SUM(coin_amount) FILTER (WHERE created_at <  now() - interval '${RETENTION_DAYS} days'),0) AS elig_sum,
      COUNT(*)              FILTER (WHERE created_at <  now() - interval '${RETENTION_DAYS} days') AS elig_n,
      COALESCE(SUM(coin_amount) FILTER (WHERE created_at >= now() - interval '${RETENTION_DAYS} days'),0) AS lock_sum,
      COUNT(*)              FILTER (WHERE created_at >= now() - interval '${RETENTION_DAYS} days') AS lock_n
    FROM wallet_transactions WHERE transaction_type = 'owner_adjust'`);
  if (sumq.error) return `<section><h2>Sahip özel Coin işlemleri</h2><p class="err">Okunamadı: ${esc(sumq.error.split('\n')[0])}</p></section>`;
  const [eligSum, eligN, lockSum, lockN] = sumq.out.split('|');
  const rowsq = await psql(DB, `SELECT to_char(w.created_at AT TIME ZONE 'Europe/Istanbul','YYYY-MM-DD HH24:MI'),
      COALESCE(u.public_id, left(u.username,16), '-'), w.coin_amount,
      (w.created_at < now() - interval '${RETENTION_DAYS} days')
    FROM wallet_transactions w LEFT JOIN users u ON u.id = w.user_id
    WHERE w.transaction_type = 'owner_adjust' ORDER BY w.created_at DESC LIMIT 200`);
  const rows = (rowsq.out || '').split('\n').filter(Boolean).map((l) => l.split('|'));
  const tbl = rows.length ? `<table><tr><th>Tarih</th><th>Kullanıcı</th><th>Coin</th><th>Durum</th></tr>${rows.map((r) =>
    `<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td><td>${esc(r[2])}</td><td>${r[3] === 't' ? '7 gün doldu — silinebilir' : 'kilitli (7 gün dolmadı)'}</td></tr>`).join('')}</table>`
    : '<p>Kayıt yok.</p>';
  return `<section><h2>Sahip özel Coin işlemleri (yalnızca burada görünür)</h2>
<p>Bu kayıtlar hiçbir yönetim ekranında, kullanıcı/bayi geçmişinde, raporda ya da dışa aktarımda görünmez. Yalnızca siz,
burada görürsünüz. <b>7 günden eskiler</b> onayınızla silinebilir; 7 günü dolmayanlar silinemez. Silme; kullanıcı bakiyesini,
hediye/Diamond/maaş/çekim kayıtlarını ve mutabakatı BOZMAZ (mutabakat tabanı aynı anda düzeltilir). Bayi ödülleri bu bölümün
dışındadır, etkilenmez.</p>
<form method="post" action="/panel/owner-grant-mint" style="margin:10px 0;padding:10px;border:1px solid #30291e;border-radius:10px">
<b>Kullanıcıya özel Coin yükle / düş</b> (yalnızca buradan yapılır; uygulamadan yapılamaz)
<label>Kullanıcı ID ya da kullanıcı adı<input name="target" autocomplete="off" required></label>
<label>Miktar (düşmek için başına - koyun, ör. -5000)<input name="amount" autocomplete="off" required></label>
<label>Açıklama (size özel; kimse görmez)<input name="reason" autocomplete="off" maxlength="100"></label>
<button>Yükle / düş</button></form>
<p>Silinebilir (7 gün dolmuş): <b>${esc(eligN)}</b> işlem, <b>${esc(eligSum)}</b> Coin · Kilitli (7 gün dolmadı): ${esc(lockN)} işlem, ${esc(lockSum)} Coin</p>
<form method="post" action="/panel/owner-grants-purge">
<label>Onay için <b>SIL</b> yazın (yalnızca 7 günü dolanları siler)<input name="confirm" autocomplete="off"></label>
<button class="red" ${Number(eligN) > 0 ? '' : 'disabled'}>7 günü dolanları sil</button></form>
<pre>${esc(readText(`${STATE}/owner-grants.log`).split('\n').slice(-12).join('\n')) || 'Henüz silme yapılmadı.'}</pre>
<details><summary>Son 200 kayıt</summary>${tbl}</details></section>`;
}

function reconSection() {
  const b = JSON.parse(readText(`${STATE}/recon-baseline.json`) || 'null');
  return `<section><h2>Mutabakat kanıtı (salt okunur)</h2>
<p>Canlı kurulumdan <b>önce</b> "Taban al", her adımdan sonra "Karşılaştır". Kesim anından önceki tüm finansal kayıtların sayısı ve
tutarları aynı kalmalı. Hiçbir veri değiştirilmez. Büyük veritabanında birkaç dakika sürebilir.</p>
<p>Taban: ${b ? `<code>${esc(b.takenAt)}</code>` : 'yok'}</p>
<form method="post" action="/panel/recon"><input type="hidden" name="mode" value="base"><button ${reconBusy ? 'disabled' : ''}>Taban al</button></form>
<form method="post" action="/panel/recon"><input type="hidden" name="mode" value="compare"><button ${reconBusy || !b ? 'disabled' : ''}>Karşılaştır</button></form>
<pre>${esc(readText(`${STATE}/recon.log`).split('\n').slice(-30).join('\n')) || 'Henüz yapılmadı.'}</pre></section>`;
}

// ---- Giriş (HTTP Basic) + kaba kuvvet koruması ----
const fails = new Map();
setInterval(() => { const now = Date.now(); for (const [k, v] of fails) if (now - v.t > 15 * 60e3) fails.delete(k); }, 60e3).unref();
function authorized(req) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',')[0].trim();
  const f = fails.get(ip);
  if (f && f.n >= 8 && Date.now() - f.t < 15 * 60e3) return false;
  const h = String(req.headers.authorization || '');
  const given = h.startsWith('Basic ') ? Buffer.from(h.slice(6), 'base64').toString().split(':').slice(1).join(':') : null;
  if (given !== null && PASSWORD.length >= 10) {
    const a = crypto.createHash('sha256').update(given).digest();
    const b = crypto.createHash('sha256').update(PASSWORD).digest();
    if (crypto.timingSafeEqual(a, b)) { fails.delete(ip); return true; }
  }
  if (given !== null) fails.set(ip, { n: (f && Date.now() - f.t < 15 * 60e3 ? f.n : 0) + 1, t: Date.now() });
  return false;
}

function body(req) {
  return new Promise((resolve) => {
    let s = '';
    req.on('data', (c) => { s += c; if (s.length > 60000) req.destroy(); });
    req.on('end', () => resolve(new URLSearchParams(s)));
    req.on('close', () => resolve(new URLSearchParams(s)));
    req.on('error', () => resolve(new URLSearchParams('')));
  });
}

// ---- Eski veritabanını aktarma: istek dosyası yazılır, aktarmayı sunucu (import.sh) yapar ----
// Sürüyor mu: istek bekliyor ya da kayıt "Bitti." ile bitmemiş. 3 saattir yazılmamış kayıt yarıda kalmıştır (düğme kilitli kalmasın).
const loadtesting = () => {
  if (fs.existsSync(`${STATE}/loadtest-request`)) return true;
  const log = readText(`${STATE}/loadtest.log`);
  if (!log.trim() || /Bitti\.\s*$/.test(log)) return false;
  try { return Date.now() - fs.statSync(`${STATE}/loadtest.log`).mtimeMs < 3 * 3600e3; } catch { return false; }
};
const importing = () => readText(`${STATE}/import.log`).trim() !== '' && !/Bitti\.\s*$/.test(readText(`${STATE}/import.log`));

// ---- Web panel giriş bağlantıları (v2.153.1) ----
// Kurulumda üretilir (install.sh → /data/env/gates.env). Yönetim bağlantısını yalnızca siz bilin; ajans bağlantısını ajans
// sahiplerine, bayi bağlantısını bayilere verin. Bağlantı sızarsa "Yenile": eskiler ve tarayıcılardaki eski izinler geçersiz olur.
function gatesSection(d) {
  const g = readEnv(`${ENV_DIR}/gates.env`);
  const ok = (v) => /^[A-Za-z0-9]{24,64}$/.test(v || '');
  if (!ok(g.GATE_ADMIN) || !ok(g.GATE_AGENCY) || !ok(g.GATE_DEALER)) {
    return '<section><h2>Panel giriş bağlantıları</h2><p>Henüz üretilmedi. "Şimdi güncelle"ye basın; birkaç dakika içinde burada görünür.</p></section>';
  }
  const row = (t, v, note) => `<label>${esc(t)}<input readonly value="https://${esc(d)}/${esc(v)}" onclick="this.select()"></label><p style="margin:2px 0 8px;color:#9ca3af;font-size:12px">${esc(note)}</p>`;
  return `<section><h2>Panel giriş bağlantıları</h2>
<p>Her panelin kendi gizli bağlantısı var. Bağlantıyla açmayan kişi panel sayfası yerine "bulunamadı" görür. Bağlantı bir kez açıldıktan sonra o tarayıcı hatırlar (1 yıl).</p>
${row('Yönetim paneli (yalnızca siz)', g.GATE_ADMIN, 'Kimseyle paylaşmayın. Yardımcı adminlere ayrı ayrı siz iletin.')}
${row('Ajans paneli', g.GATE_AGENCY, 'Ajans sahiplerine ve asistanlarına verin.')}
${row('Bayi paneli', g.GATE_DEALER, 'Bayilere verin. Yönetim panelinde Bayiler sayfasında da kopyalanabilir.')}
<form method="post" action="/panel/gates"><label>Bağlantılar sızdıysa: onay için YENILE yazın<input name="confirm" autocomplete="off"></label>
<button class="red">Tüm bağlantıları yenile</button></form>
<p style="color:#9ca3af;font-size:12px">Yenileyince herkes yeni bağlantıyla bir kez açmalı. Oturumlar ve şifreler değişmez.</p></section>`;
}


// ---- Paket 1: veritabanı rol ayrımı, şifreli yedek, geri yükleme provası ----
const BACKUPS = '/data/backups';
const dbRolesOn = () => fs.existsSync(`${ENV_DIR}/db_roles.env`);
const dbRolesRunning = () => {
  if (fs.existsSync(`${STATE}/dbroles-request`)) return true;
  const log = readText(`${STATE}/dbroles.log`);
  if (!log.trim() || /Bitti\.\s*$/.test(log)) return false;
  try { return Date.now() - fs.statSync(`${STATE}/dbroles.log`).mtimeMs < 30 * 60e3; } catch { return false; }
};
const pubKey = () => readText(`${ENV_DIR}/backup_pub.pem`);
const fingerprint = (pem) => { try { return crypto.createHash('sha256').update(crypto.createPublicKey(pem).export({ type: 'spki', format: 'der' })).digest('hex').slice(0, 16).replace(/(.{4})/g, '$1 ').trim(); } catch { return null; } };
let drilling = false;
const backingUp = () => { try { return Date.now() - fs.statSync(`${STATE}/backup-request`).mtimeMs < 30 * 60e3; } catch { return false; } };
/** Üstte gösterilen alarm: yedek alınamadı / şifresiz / kurulum eksik. */
function backupAlarm() {
  const raw = readText(`${STATE}/backup.status`).trim();
  const required = fs.existsSync(`${ENV_DIR}/backup_encryption`) || !!pubKey();
  if (/^\S+ \S+ HATA/.test(raw)) return `<p class="alarm">⛔ YEDEK ALINAMADI: ${esc(raw)}</p>`;
  if (required && !pubKey()) return '<p class="alarm">⛔ Yedek şifreleme anahtarı yok: yedek alınmıyor.</p>';
  if (!required) return '<p class="alarm">⚠️ Yedekler ŞİFRESİZ: "Yedek şifreleme" bölümünden anahtar üretin.</p>';
  return '';
}
const drillLog = (line) => fs.appendFileSync(`${STATE}/drill.log`, `[${new Date().toLocaleTimeString('tr-TR')}] ${line}\n`);

function rolesSection() {
  const on = dbRolesOn();
  return `<section><h2>Veritabanı yetkileri (rol ayrımı)</h2>
<p>Durum: ${on ? '✅ uygulama süper olmayan <code>trlive_app</code> hesabıyla çalışıyor' : '⚠️ uygulama veritabanına tam yetkili (süper) hesapla bağlanıyor'}</p>
<p>İşlem sırası: önce yedek alınır → roller oluşturulur → uygulamanın tablo oluşturamadığı ve mali kayıtları değiştiremediği sınanır →
uygulama yeni hesapla açılır → sağlık kontrolü. Sorun çıkarsa kendiliğinden eski bağlantıya döner. Veriye dokunulmaz. Uygulama 1-2 dakika kesilir: kullanıcı azken yapın.</p>
<form method="post" action="/panel/dbroles"><input type="hidden" name="mode" value="apply">
<label>Onay için ROLLERI AYIR yazın<input name="confirm" autocomplete="off"></label>
<button ${dbRolesRunning() ? 'disabled' : ''}>${dbRolesRunning() ? 'Sürüyor…' : 'Rolleri ayır'}</button></form>
${on ? `<form method="post" action="/panel/dbroles"><input type="hidden" name="mode" value="rollback">
<label>Geri dönmek için GERI AL yazın (uygulama eski bağlantıya döner; veri değişmez)<input name="confirm" autocomplete="off"></label>
<button class="red" ${dbRolesRunning() ? 'disabled' : ''}>Eski bağlantıya dön</button></form>` : ''}
<pre>${esc(readText(`${STATE}/dbroles.log`).split('\n').slice(-30).join('\n')) || 'Henüz yapılmadı.'}</pre></section>`;
}

function backupSection() {
  const pem = pubKey();
  const fp = pem ? fingerprint(pem) : null;
  const raw = readText(`${STATE}/backup.status`).trim();
  const status = esc(raw || 'Henüz yedek durumu yok (her gece 04:30).');
  const required = fs.existsSync(`${ENV_DIR}/backup_encryption`) || !!pem;
  const drillOk = readText(`${STATE}/backup_drill_ok`).trim();
  const phase = !required ? '<p class="err">⚠️ Şifreleme KURULMADI: yedekler şifresiz alınıyor.</p>'
    : !fp ? '<p class="err">⛔ Şifreleme kurulu ama açık anahtar YOK: yedek ALINMIYOR. Hemen yeni anahtar üretin.</p>'
    : drillOk ? `<p>✅ Kurulum tamam: son başarılı prova ${esc(drillOk)}</p>`
    : '<p class="err">⏳ Kurulum tamamlanmadı: ilk şifreli yedek alınıp geri yükleme provası başarıyla yapılmalı. O zamana kadar şifresiz eski yedekler silinmez.</p>';
  const keyPart = fp
    ? `<p>✅ Yedekler şifreleniyor. Anahtar parmak izi: <code>${esc(fp)}</code><br>Özel anahtar dosyanızdaki parmak izi bununla aynı olmalı.</p>
<details><summary>Anahtarı değiştir (yalnızca özel anahtar kaybolduysa ya da sızdıysa)</summary>
<p>Yeni anahtardan sonraki yedekler yalnızca YENİ özel anahtarla açılır. Eski yedekler için eski anahtarı saklayın.</p>
<form method="post" action="/panel/backupkey-reset"><label>Onay için DEGISTIR yazın<input name="confirm" autocomplete="off"></label><button class="red">Anahtarı kaldır</button></form></details>`
    : `<p>⚠️ Yedekler <b>şifresiz</b>. Aşağıdaki düğme anahtarı <b>bu tarayıcıda</b> üretir: özel anahtar yalnızca telefonunuza / bilgisayarınıza
iner, sunucuya <b>yalnızca açık anahtar</b> gönderilir. Özel anahtar olmadan yedekler <b>hiçbir şekilde açılamaz</b>.</p>
<ol style="color:#9ca3af;font-size:13px"><li>"Anahtar üret ve indir"e basın; dosya iner.</li><li>Dosyanın <b>ikinci bir kopyasını</b> çevrimdışı ve ayrı bir yerde saklayın (USB bellek, kasada çıktı).</li>
<li>Dosyayı kimseyle paylaşmayın, e-postayla / sohbetle göndermeyin, buluta yüklemeyin.</li><li>Kutuyu işaretleyip "Açık anahtarı kaydet"e basın.</li></ol>
<button type="button" id="kgen">Anahtar üret ve indir</button>
<form method="post" action="/panel/backupkey" id="kform" style="display:none"><input type="hidden" name="pub" id="kpub">
<label><input type="checkbox" id="kok" style="width:auto;display:inline"> Özel anahtarı indirdim ve ikinci kopyasını ayrı bir yerde sakladım</label>
<button id="ksave" disabled>Açık anahtarı kaydet</button></form>
<script>
document.getElementById('kgen').onclick = async () => {
  const b = document.getElementById('kgen'); b.disabled = true; b.textContent = 'Üretiliyor…';
  const kp = await crypto.subtle.generateKey({ name: 'RSA-OAEP', modulusLength: 4096, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['encrypt', 'decrypt']);
  const pem = (buf, t) => '-----BEGIN ' + t + '-----\\n' + btoa(String.fromCharCode(...new Uint8Array(buf))).match(/.{1,64}/g).join('\\n') + '\\n-----END ' + t + '-----\\n';
  const priv = pem(await crypto.subtle.exportKey('pkcs8', kp.privateKey), 'PRIVATE KEY');
  const pub = pem(await crypto.subtle.exportKey('spki', kp.publicKey), 'PUBLIC KEY');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([priv], { type: 'application/x-pem-file' }));
  a.download = 'trlive-yedek-ozel-anahtar-' + new Date().toISOString().slice(0, 10) + '.pem';
  document.body.appendChild(a); a.click(); a.remove();
  document.getElementById('kpub').value = pub;
  document.getElementById('kform').style.display = 'block';
  b.textContent = 'İndirildi — ikinci kopyayı saklayın';
};
document.getElementById('kok').onchange = (e) => { document.getElementById('ksave').disabled = !e.target.checked; };
</script>`;
  return `<section><h2>Yedek şifreleme</h2>${phase}${keyPart}<p class="${/^\S+ \S+ (HATA|UYARI)/.test(raw) ? 'err' : ''}">Son yedek: ${status}</p>
<form method="post" action="/panel/backupnow"><button ${backingUp() ? 'disabled' : ''}>${backingUp() ? 'Yedek alınıyor…' : 'Şimdi yedek al'}</button></form></section>`;
}

function drillSection() {
  const enc = fs.existsSync(BACKUPS) ? fs.readdirSync(BACKUPS).filter((f) => f.endsWith('.sql.gz.enc')).sort() : [];
  return `<section><h2>Geri yükleme provası</h2>
<p>En son şifreli yedek (${enc.length ? esc(enc[enc.length - 1]) : 'henüz yok'}) geçici bir veritabanına açılır, sayılar karşılaştırılır ve geçici
veritabanı silinir. Canlı veriye dokunulmaz. Özel anahtar <b>yalnızca bu işlem sırasında bellekte</b> kullanılır, diske ve kayda yazılmaz.
Birkaç dakika sürebilir ve sunucuyu yorar: kullanıcı azken yapın.</p>
<form method="post" action="/panel/drill" id="dform"><input type="hidden" name="key" id="dkey">
<label>Özel anahtar dosyası (.pem)<input type="file" id="dfile" accept=".pem,.key,.txt"></label>
<button id="dgo" ${drilling || !enc.length ? 'disabled' : ''}>${drilling ? 'Prova sürüyor…' : 'Provayı başlat'}</button></form>
<script>
document.getElementById('dform').onsubmit = (e) => { if (!document.getElementById('dkey').value) { e.preventDefault(); alert('Önce anahtar dosyasını seçin.'); } };
document.getElementById('dfile').onchange = async (e) => { const f = e.target.files[0]; document.getElementById('dkey').value = f ? await f.text() : ''; };
</script>
<pre>${esc(readText(`${STATE}/drill.log`).split('\n').slice(-30).join('\n')) || 'Henüz prova yapılmadı.'}</pre></section>`;
}

async function runDrill(privatePem) {
  drilling = true;
  fs.writeFileSync(`${STATE}/drill.log`, '');
  const drillDb = DB.replace(/\/[^/?]+(\?|$)/, '/trlive_drill$1');
  try {
    const files = fs.readdirSync(BACKUPS).filter((f) => f.endsWith('.sql.gz.enc')).sort();
    if (!files.length) throw new Error('Şifreli yedek yok.');
    const file = `${BACKUPS}/${files[files.length - 1]}`;
    drillLog(`Yedek: ${files[files.length - 1]}`);
    const h = readHeader(file);
    drillLog(h.version === 2 ? 'Biçim: TRLB2 (AES-256-GCM, her parça doğrulanır)' : 'Biçim: TRLB1 (eski yedek, yalnızca okuma)');
    if (h.version === 1) {
      if (!(await verifyBody(file, h.bodyOffset, h.sha))) throw new Error('Yedek dosyası bozuk (özet tutmuyor).');
      drillLog('✓ dosya bütünlüğü');
    }
    let pass;
    try { pass = unwrapKey(privatePem, h.wrapped); } catch { throw new Error('Bu anahtar bu yedeği açamıyor (yanlış anahtar).'); }
    drillLog('✓ anahtar doğru');
    await psql(DB, 'DROP DATABASE IF EXISTS trlive_drill');
    const c = await psql(DB, 'CREATE DATABASE trlive_drill');
    if (c.error) throw new Error(`Geçici veritabanı açılamadı: ${c.error}`);
    await new Promise((resolve, reject) => {
      const p = spawn('psql', [drillDb, '-q', '-v', 'ON_ERROR_STOP=1'], { stdio: ['pipe', 'ignore', 'pipe'] });
      let err = '';
      p.stderr.on('data', (d) => { err += d; if (err.length > 4000) err = err.slice(-4000); });
      p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`Geri yükleme hatası: ${err.trim().split('\n').slice(-3).join(' ')}`))));
      const src = decryptStream(file, h, pass);
      src.on('error', (e) => { p.kill(); reject(new Error(`Çözme hatası: ${e.message}`)); });
      src.pipe(p.stdin);
    });
    pass.fill(0); pass = null;
    drillLog(h.version === 2 ? '✓ tüm parçaların doğrulama etiketi geçerli; yedek geçici veritabanına açıldı' : '✓ yedek geçici veritabanına açıldı');
    const got = await psql(drillDb, "SELECT 'users='||count(*)||' coins='||coalesce(sum(coins),0)||' diamonds='||coalesce(sum(diamonds),0)||' usd_cents='||coalesce(sum(usd_cents),0) FROM users");
    const want = readText(file.replace(/\.sql\.gz\.enc$/, '.manifest')).trim();
    drillLog(`Yedekteki: ${got.out ?? got.error}`);
    drillLog(`Yedek anındaki özet: ${want || '(yok)'}`);
    if (want && got.out === want) {
      drillLog('✅ PROVA BAŞARILI: veriler birebir aynı.');
      // Kurulum tamam sayılır (yalnızca yeni biçimde): bundan sonra şifresiz eski yedekler silinebilir (backup.sh).
      if (h.version === 2) fs.writeFileSync(`${STATE}/backup_drill_ok`, `${new Date().toISOString()} ${path.basename(file)}\n`);
    } else {
      drillLog(want ? '⚠️ Özetler farklı (yedek ile özet arasında yapılan işlemler olabilir). Prova BAŞARILI SAYILMADI; gece yedeğinden sonra tekrar deneyin.' : '⚠️ Karşılaştırma özeti yok; prova başarılı sayılmadı.');
    }
  } catch (e) {
    drillLog(`❌ ${e.message}`);
  } finally {
    await psql(DB, 'DROP DATABASE IF EXISTS trlive_drill');
    drillLog('Geçici veritabanı silindi. Anahtar bellekten atıldı.');
    drillLog('Bitti.');
    drilling = false;
  }
}

// ---- Owner kimliği ----
// Uygulama sunucusu owner'ı yalnızca hesap kimliği (UUID) ya da rakamlı uygulama ID'si ile tanır. İlk yönetici hesabının
// uygulama ID'si "admin" olur (migration 015); bu alana "admin" gibi bir ID yazılırsa kayıt anında o hesabın kimliğine
// (UUID) çevrilir. Rakamlı ID de hesap varsa kimliğe çevrilir: hesap sonradan yönetici yapılınca uygulama ID'si değişir
// (migration 015) ve rakamla saklanan owner kaydı boşa düşerdi. Hesap henüz yoksa rakam olduğu gibi saklanır. Böylece sonradan ID veya kullanıcı adı değişse de owner başka hesaba geçmez. Bulunamayan değer kaydedilmez.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function resolveOwnerIds(raw) {
  const parts = String(raw).replace(/[\r\n]/g, '').split(',').map((x) => x.trim()).filter(Boolean);
  const out = [], missing = [];
  for (const x of parts) {
    if (UUID_RE.test(x)) { out.push(x.toLowerCase()); continue; }
    if (/^\d{3,20}$/.test(x)) {
      // Kullanıcı adından türemiş rakamlı ID owner sayılmaz (privilege.js ile aynı kural).
      const n = await psql(DB, `SELECT id FROM users WHERE public_id = '${x}' AND public_id IS DISTINCT FROM username`);
      const hit = (n.out || '').split('\n').filter(Boolean);
      if (!n.error && hit.length === 1) out.push(hit[0].trim().toLowerCase());
      else { out.push(x); missing.push(x); }
      continue;
    }
    if (!/^[A-Za-z0-9_.-]{2,40}$/.test(x)) return { error: `Owner alanındaki "${x}" geçerli bir uygulama ID'si değil.` };
    const r = await psql(DB, `SELECT id FROM users WHERE public_id = '${x}'`);
    const rows = (r.out || '').split('\n').filter(Boolean);
    if (r.error || rows.length !== 1) return { error: `Owner: uygulama ID'si "${x}" olan hesap bulunamadı. Profilinizde görünen ID'yi yazın.` };
    out.push(rows[0].trim().toLowerCase());
  }
  return { value: [...new Set(out)].join(','), missing };
}
async function ownerStatus(env) {
  const ids = String(env.OWNER_USER_IDS || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (!ids.length) return '❌ Owner tanımlı değil: Ayarlar\'da owner alanına profilinizdeki ID\'yi yazın.';
  const uu = ids.filter((x) => UUID_RE.test(x)), pub = ids.filter((x) => /^\d{3,20}$/.test(x));
  const cond = [uu.length ? `id::text IN (${uu.map((x) => `'${x}'`).join(',')})` : '', pub.length ? `(public_id IN (${pub.map((x) => `'${x}'`).join(',')}) AND public_id IS DISTINCT FROM username)` : ''].filter(Boolean).join(' OR ');
  if (!cond) return '❌ Owner alanındaki değer geçersiz: Ayarlar\'ı açıp tekrar kaydedin.';
  const r = await psql(DB, `SELECT u.username || ' (ID ' || COALESCE(u.public_id, '-') || ')' ||
    CASE WHEN u.totp_enabled_at IS NULL THEN ' — iki adımlı doğrulama KAPALI' ELSE ' — iki adımlı doğrulama açık' END
    FROM users u WHERE ${cond}`);
  if (r.error) return `⚠️ Owner kontrol edilemedi: ${r.error}`;
  const rows = (r.out || '').split('\n').filter(Boolean);
  if (!rows.length) return '❌ Owner alanındaki ID hiçbir hesapla eşleşmedi: profilinizdeki ID\'yi yazıp kaydedin.';
  const off = rows.some((x) => x.endsWith('KAPALI'));
  return `${off ? '⚠️' : '✅'} Owner: ${rows.join(', ')}.${off ? ' Yönetim panelinde iki adımlı doğrulamayı açın, çıkış yapıp kodla tekrar girin.' : ''}`;
}

// ---- Sayfa ----
async function page(msg = '') {
  const env = readEnv(`${ENV_DIR}/extra.env`);
  let health = 'kontrol edilemedi';
  try {
    const r = await fetch('http://backend:3000/health', { signal: AbortSignal.timeout(4000) });
    health = r.ok ? '✅ çalışıyor' : `⚠️ yanıt ${r.status}`;
  } catch { health = '❌ yanıt yok (yeni başlıyorsa 1-2 dk bekleyin)'; }
  const users = await psql(DB, 'SELECT COUNT(*) FROM users');
  const size = await psql(DB, 'SELECT pg_size_pretty(pg_database_size(current_database()))');
  const d = DOMAIN();
  const fields = KEYS.map(([k, label, secret, kind]) => {
    const v = env[k] || '';
    return `<label>${esc(label)}<input name="${k}" ${secret ? 'type="password" placeholder="' + (v ? 'kayıtlı (değiştirmek için yazın)' : 'boş') + '"' : `value="${esc(v)}"`} autocomplete="off">${kind === 'json' ? '<input type="file" accept=".json,application/json" onchange="const i=this.previousElementSibling;this.files[0]&&this.files[0].text().then((t)=>{i.value=t})">' : ''}</label>`;
  }).join('');
  const tail = (f, n) => esc(readText(`${STATE}/${f}`).split('\n').slice(-n).join('\n'));
  return `<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>TR Live Sunucu</title><style>
body{margin:0;background:#0b1220;color:#e5e7eb;font-family:system-ui,sans-serif;font-size:15px}
main{max-width:640px;margin:0 auto;padding:16px}h1{font-size:22px}h2{font-size:17px;margin:0 0 10px}
section{background:#111a2e;border:1px solid #1f2a44;border-radius:14px;padding:14px;margin:14px 0}
label{display:block;margin:10px 0 4px;color:#9ca3af;font-size:13px}select{display:block;width:100%;margin-top:4px;padding:11px;border-radius:10px;border:1px solid #334155;background:#0b1220;color:#fff;font-size:15px}input{display:block;width:100%;box-sizing:border-box;margin-top:4px;padding:11px;border-radius:10px;border:1px solid #334155;background:#0b1220;color:#fff;font-size:15px}
button{margin-top:12px;width:100%;padding:13px;border:0;border-radius:12px;background:#22d3ee;color:#06202a;font-weight:800;font-size:15px}
button.red{background:#f43f5e;color:#fff}pre{white-space:pre-wrap;background:#0b1220;padding:10px;border-radius:10px;font-size:12px;max-height:260px;overflow:auto}
.ok{background:#14532d;padding:10px;border-radius:10px}.err{color:#fca5a5}.alarm{background:#7f1d1d;color:#fff;padding:12px;border-radius:10px;font-weight:600}table{border-collapse:collapse;width:100%;font-size:13px;margin-top:8px}th,td{border:1px solid #30291e;padding:4px 8px;text-align:left}code{background:#0b1220;padding:2px 6px;border-radius:6px;word-break:break-all}
</style></head><body><main>
<h1>TR Live Sunucu</h1>${backupAlarm()}${msg ? `<p class="ok">${esc(msg)}</p>` : ''}
<section><h2>Durum</h2>
<p>Uygulama sunucusu: ${health}<br>${esc(await ownerStatus(env))}<br>Kullanıcı sayısı: ${esc(users.out ?? users.error)}<br>Veritabanı boyutu: ${esc(size.out ?? '-')}</p>
<p>Uygulama adresi (APK için): <code>https://${esc(d)}</code><br>LiveKit: <code>wss://lk.${esc(d)}</code></p>
<form method="post" action="/panel/update"><button>Şimdi güncelle (GitHub'daki son sürüm)</button></form>
<pre>${tail('update.log', 8) || 'Henüz güncelleme kaydı yok.'}</pre></section>

${gatesSection(d)}

${rolesSection()}

${backupSection()}

${drillSection()}

${reconSection()}

${await ownerGrantsSection()}

<section><h2>Ayarlar</h2><form method="post" action="/panel/env">${fields}
<label>Alan adı (değiştirmeyin; kendi alan adınızı aldıysanız yazın)<input name="DOMAIN" value="${esc(d)}"></label>
<button>Kaydet ve uygula</button></form></section>

<section><h2>Eski veritabanını aktar</h2>
<p>Render/Aiven'deki tüm veriler (kullanıcılar, odalar, bakiyeler, fotoğraflar) bu sunucuya kopyalanır (odaya yüklenen müzik dosyaları hariç). Aktarma sırasında uygulama birkaç dakika kapalı olur. <b>Bu sunucudaki mevcut veriler silinir.</b> Eski veritabanı değişmez.</p>
<form method="post" action="/panel/import">
<label>Eski veritabanı adresi (Render/Aiven'deki DATABASE_URL — dışarıdan erişilebilen "External" adres)<input name="old" type="password" autocomplete="off" placeholder="postgres://..."></label>
<label>Onay için AKTAR yazın<input name="confirm" autocomplete="off"></label>
<button class="red" ${importing() ? 'disabled' : ''}>${importing() ? 'Aktarılıyor…' : 'Verileri aktar'}</button></form>
<pre>${tail('import.log', 40) || 'Henüz aktarma yapılmadı.'}</pre></section>

<section><h2>Ses/görüntü yük testi (bir oda kaç kişiyi kaldırır)</h2>
<p>Sahte konuşmacı ve dinleyicilerle tek bir odayı kademe kademe doldurur (25, 50, 100, 200 … dinleyici). LiveKit zorlanınca
(işlemci %85, hata ya da ses kaybı) durur ve sonucu yazar. Test süresince <b>gerçek odalarda ses takılabilir</b>: kullanıcı yokken
çalıştırın. Sahte dinleyiciler de bu sunucuda çalıştığı için gerçek kapasite sonuçtan yüksektir. 1000 dinleyiciye kadar
yaklaşık 15-20 dakika sürer; bu sayfayı arada yenileyin.</p>
<form method="post" action="/panel/loadtest">
<label>Oda türü<select name="mode"><option value="audio">Sesli oda</option><option value="video">Görüntülü oda</option></select></label>
<label>Konuşmacı sayısı (koltuk, 1-20)<input name="pubs" value="10" inputmode="numeric"></label>
<label>En çok dinleyici (10-5000)<input name="max" value="1000" inputmode="numeric"></label>
<button ${loadtesting() ? 'disabled' : ''}>${loadtesting() ? 'Test sürüyor…' : 'Yük testini başlat'}</button></form>
<pre>${tail('loadtest.log', 40) || 'Henüz yük testi yapılmadı.'}</pre>
<details><summary>Ölçüm aracının ham çıktısı (son kademeler)</summary><pre>${tail('loadtest.raw', 60) || '-'}</pre></details></section>

<section><h2>Ses sunucusu testi</h2>
<p>5 dakikada bir kendiliğinden yenilenir. ❌ olan satır varsa ekran görüntüsünü gönderin.</p>
<pre>${tail('diag.txt', 80) || 'Henüz test yapılmadı (en geç 5 dakika içinde görünür).'}</pre></section>

<section><h2>Kurulum kaydı (son satırlar)</h2><pre>${tail('install.log', 25) || '-'}</pre></section>
</main></body></html>`;
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    console.error('panel:', e);
    try { res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Hata: ' + e.message); } catch { /* yanıt zaten gitti */ }
  });
});

async function handle(req, res) {
  const send = (code, html, headers = {}) => { res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', ...headers }); res.end(html); };
  if (!authorized(req)) return send(401, 'Şifre gerekli.', { 'WWW-Authenticate': 'Basic realm="TR Live Panel", charset="UTF-8"' });
  const url = new URL(req.url, 'http://x');
  if (req.method === 'GET' && (url.pathname === '/panel' || url.pathname === '/panel/')) return send(200, await page(url.searchParams.get('m') || ''));
  if (req.method !== 'POST') return send(404, 'Bulunamadı');
  // Başka siteden form gönderimini engelle.
  const origin = String(req.headers.origin || '');
  if (origin && origin !== `https://${DOMAIN()}` && origin !== `https://${SSLIP()}`) return send(403, 'Geçersiz istek.');
  const f = await body(req);
  const back = (m) => send(303, '', { Location: `/panel?m=${encodeURIComponent(m)}` });

  if (url.pathname === '/panel/update') {
    touch('update');
    return back('Güncelleme başlatıldı. 2-3 dakika içinde tamamlanır.');
  }
  if (url.pathname === '/panel/env') {
    const env = readEnv(`${ENV_DIR}/extra.env`);
    const owner = await resolveOwnerIds(String(f.get('OWNER_USER_IDS') ?? ''));
    if (owner.error) return back(owner.error);
    f.set('OWNER_USER_IDS', owner.value);
    const fbError = checkFirebase(f, env);
    if (fbError) return back(fbError);
    for (const [k, , secret] of KEYS) {
      const v = String(f.get(k) ?? '').replace(/[\r\n]/g, '').trim();
      if (secret && !v) continue; // gizli alan boş bırakıldıysa eski değer kalır
      if (v) env[k] = v; else delete env[k];
    }
    // Tek tırnak içinde: docker compose $ ve # işaretlerini yorumlamasın.
    fs.writeFileSync(`${ENV_DIR}/extra.env`, Object.entries(env).map(([k, v]) => `${k}='${String(v).replace(/'/g, '')}'`).join('\n') + '\n', { mode: 0o600 });
    const dom = String(f.get('DOMAIN') ?? '').trim().toLowerCase();
    if (/^[a-z0-9.-]{4,120}$/.test(dom) && dom !== DOMAIN()) fs.writeFileSync(`${ENV_DIR}/domain`, `${dom}\n`);
    touch('apply');
    const warn = owner.missing.length ? ` DİKKAT: owner alanındaki ${owner.missing.join(', ')} ID'siyle eşleşen hesap yok; profilinizde şu an görünen ID'yi yazın.` : '';
    return back(`Kaydedildi. Sunucu 1-2 dakika içinde yeni ayarlarla açılır.${warn}`);
  }
  if (url.pathname === '/panel/gates') {
    if (String(f.get('confirm') ?? '').trim().toLocaleUpperCase('tr-TR') !== 'YENILE' && String(f.get('confirm') ?? '').trim().toLocaleUpperCase('tr-TR') !== 'YENİLE') {
      return back('Onay için YENILE yazmalısınız.');
    }
    try { fs.unlinkSync(`${ENV_DIR}/gates.env`); } catch { /* zaten yok */ }
    touch('apply');
    return back('Yeni bağlantılar üretiliyor. 1-2 dakika sonra bu sayfayı yenileyin.');
  }
  if (url.pathname === '/panel/loadtest') {
    if (loadtesting()) return back('Yük testi zaten sürüyor.');
    const mode = f.get('mode') === 'video' ? 'video' : 'audio';
    const pubs = Math.min(20, Math.max(1, Number.parseInt(String(f.get('pubs') ?? '10'), 10) || 10));
    const max = Math.min(5000, Math.max(10, Number.parseInt(String(f.get('max') ?? '1000'), 10) || 1000));
    fs.writeFileSync(`${STATE}/loadtest.log`, `[${new Date().toLocaleTimeString('tr-TR')}] İstek alındı, birkaç saniye içinde başlar…\n`);
    fs.writeFileSync(`${STATE}/loadtest-request`, `${mode} ${pubs} ${max}\n`);
    return back('Yük testi başladı. Birkaç dakika sonra sayfayı yenileyin.');
  }
  if (url.pathname === '/panel/import') {
    const old = String(f.get('old') ?? '').trim();
    if (importing()) return back('Aktarma zaten sürüyor.');
    if (String(f.get('confirm') ?? '').trim().toLocaleUpperCase('tr-TR') !== 'AKTAR') return back('Onay için AKTAR yazmalısınız.');
    if (!/^postgres(ql)?:\/\/\S+$/.test(old)) return back('Adres postgres:// ile başlamalı.');
    const t = await psql(old, 'SELECT COUNT(*) FROM users');
    if (t.error) return back(`Eski veritabanına bağlanılamadı: ${t.error.slice(0, 200)}`);
    fs.writeFileSync(`${STATE}/import.log`, `[${new Date().toLocaleTimeString('tr-TR')}] İstek alındı (${t.out} kullanıcı), başlıyor…\n`);
    fs.writeFileSync(`${STATE}/import-request`, old, { mode: 0o600 });
    return back(`Aktarma başladı (${t.out} kullanıcı). Birkaç dakika sonra sayfayı yenileyin.`);
  }
  if (url.pathname === '/panel/dbroles') {
    const mode = f.get('mode') === 'rollback' ? 'rollback' : 'apply';
    const want = mode === 'apply' ? 'ROLLERI AYIR' : 'GERI AL';
    const got = String(f.get('confirm') ?? '').trim().toLocaleUpperCase('tr-TR').replace(/İ/g, 'I');
    if (got !== want) return back(`Onay için ${want} yazmalısınız.`);
    if (dbRolesRunning()) return back('İşlem zaten sürüyor.');
    fs.writeFileSync(`${STATE}/dbroles.log`, `[${new Date().toLocaleTimeString('tr-TR')}] İstek alındı, başlıyor…\n`);
    fs.writeFileSync(`${STATE}/dbroles-request`, `${mode}\n`);
    return back('Başladı. 2-5 dakika sonra bu sayfayı yenileyin.');
  }
  if (url.pathname === '/panel/backupkey') {
    if (pubKey()) return back('Anahtar zaten kayıtlı.');
    const pem = String(f.get('pub') ?? '').trim();
    let k;
    try { k = crypto.createPublicKey(pem); } catch { return back('Açık anahtar okunamadı.'); }
    if (k.asymmetricKeyType !== 'rsa' || (k.asymmetricKeyDetails?.modulusLength ?? 0) < 3072) return back('Anahtar en az 3072 bit RSA olmalı.');
    fs.writeFileSync(`${ENV_DIR}/backup_pub.pem`, `${k.export({ type: 'spki', format: 'pem' })}`, { mode: 0o644 });
    // Şifreleme bundan sonra zorunlu: anahtar kaldırılsa bile yedek şifresiz alınmaz (backup.sh hata verir).
    fs.writeFileSync(`${ENV_DIR}/backup_encryption`, `required ${new Date().toISOString()}\n`, { mode: 0o644 });
    try { fs.unlinkSync(`${STATE}/backup_drill_ok`); } catch { /* yok */ }
    return back(`Kaydedildi. Bu geceden itibaren yedekler şifreli. Parmak izi: ${fingerprint(pem)}`);
  }
  if (url.pathname === '/panel/backupkey-reset') {
    const got = String(f.get('confirm') ?? '').trim().toLocaleUpperCase('tr-TR').replace(/İ/g, 'I').replace(/Ş/g, 'S').replace(/Ğ/g, 'G');
    if (got !== 'DEGISTIR') return back('Onay için DEGISTIR yazmalısınız.');
    try { fs.renameSync(`${ENV_DIR}/backup_pub.pem`, `${ENV_DIR}/backup_pub.pem.old-${Date.now()}`); } catch { /* yok */ }
    try { fs.unlinkSync(`${STATE}/backup_drill_ok`); } catch { /* yok */ }
    return back('Anahtar kaldırıldı. Yeni anahtar üretilene kadar YEDEK ALINMAZ (şifresiz yedek alınmaz). Hemen yeni anahtar üretin.');
  }
  if (url.pathname === '/panel/owner-grant-mint') {
    const target = String(f.get('target') ?? '').trim();
    const amount = String(f.get('amount') ?? '').trim();
    let reason = String(f.get('reason') ?? '').trim().slice(0, 100);
    if (!/^[A-Za-z0-9_.]{3,30}$/.test(target)) return back('Kullanıcı ID / adı geçersiz.');
    if (!/^-?\d{1,12}$/.test(amount) || amount === '0' || amount === '-0') return back('Miktar geçersiz (sıfır olamaz).');
    reason = reason.replace(/'/g, "''").replace(/[\x00-\x1f\\]/g, ' ') || 'Sahip özel Coin';
    const T = target.replace(/'/g, "''");
    // İki ifade tek işlemde: önce owner işareti (finance_actor), sonra atomik yükleme. Guard (migration 129) bu satırı
    // yalnızca owner yetkili bağlantıdan (bu panel = süper kullanıcı) kabul eder.
    const sql = `SELECT set_config('trlive.finance_actor',(SELECT user_id::text FROM finance_owners LIMIT 1),true);
      WITH tgt AS (SELECT id, coins FROM users WHERE (public_id='${T}' OR lower(username)=lower('${T}')) AND account_status='active' ORDER BY (public_id='${T}') DESC LIMIT 1),
        upd AS (UPDATE users u SET coins = u.coins + (${amount}), updated_at = now() FROM tgt WHERE u.id = tgt.id AND u.coins + (${amount}) >= 0 RETURNING u.id, tgt.coins AS bef, u.coins AS aft),
        ins AS (INSERT INTO wallet_transactions(user_id, transaction_type, coin_amount, description) SELECT id,'owner_adjust',(${amount}),'${reason}' FROM upd RETURNING 1)
      SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM tgt) THEN 'NO_USER'
                  WHEN NOT EXISTS(SELECT 1 FROM upd) THEN 'NEG'
                  ELSE 'OK '||(SELECT bef FROM upd)||'->'||(SELECT aft FROM upd) END`;
    const r = await psql(DB, sql);
    if (r.error) return back('Yükleme yapılamadı: ' + r.error.split('\n')[0]);
    const out = (r.out || '').trim().split('\n').pop();
    if (out === 'NO_USER') return back('Kullanıcı bulunamadı: ' + target);
    if (out === 'NEG') return back('Bakiye negatife düşemez; işlem yapılmadı.');
    fs.appendFileSync(`${STATE}/owner-grants.log`, `[${new Date().toLocaleString('tr-TR')}] Yükleme: ${target} ${amount} Coin (${out}). Kimse görmez; 7 gün sonra silinebilir.\n`);
    return back(`Tamam: ${target} → ${amount} Coin (${out}).`);
  }
  if (url.pathname === '/panel/owner-grants-purge') {
    if (String(f.get('confirm') ?? '').trim().toLocaleUpperCase('tr-TR').replace(/İ/g, 'I') !== 'SIL') return back('Onay için SIL yazmalısınız.');
    // Tek ifade, tek işlem (atomik): 7 günü dolan owner_adjust satırları için mutabakat tabanını düşür, satırları sil,
    // değiştirilemez bir özet makbuz yaz. Veri-değiştiren CTE'ler aynı anlık görüntüyü görür.
    const sql = `WITH elig AS (
        SELECT id, user_id, coin_amount FROM wallet_transactions
         WHERE transaction_type = 'owner_adjust' AND created_at < now() - interval '${RETENTION_DAYS} days'),
      per_user AS (SELECT user_id, SUM(coin_amount) AS c FROM elig WHERE user_id IS NOT NULL GROUP BY user_id),
      rebase AS (UPDATE wallet_recon_baseline b SET led_coins = b.led_coins - pu.c
                   FROM per_user pu WHERE b.user_id = pu.user_id RETURNING b.user_id),
      del AS (DELETE FROM wallet_transactions w USING elig WHERE w.id = elig.id RETURNING w.coin_amount),
      receipt AS (INSERT INTO financial_audit_logs(admin_id, action, reference_type, amount_coins, metadata)
        SELECT (SELECT user_id FROM finance_owners LIMIT 1), 'owner_grant_purge', 'owner_grant',
               COALESCE((SELECT SUM(coin_amount) FROM del),0),
               json_build_object('count',(SELECT count(*) FROM del),'rebased_users',(SELECT count(*) FROM rebase),'retention_days',${RETENTION_DAYS})
        WHERE EXISTS (SELECT 1 FROM del) RETURNING 1)
      SELECT (SELECT count(*) FROM del)||'|'||COALESCE((SELECT SUM(coin_amount) FROM del),0)||'|'||(SELECT count(*) FROM rebase)`;
    const r = await psql(DB, sql);
    const line = (m) => fs.appendFileSync(`${STATE}/owner-grants.log`, `[${new Date().toLocaleString('tr-TR')}] ${m}\n`);
    if (r.error) { line(`HATA: ${r.error.split('\n')[0]}`); return back('Silme yapılamadı: ' + r.error.split('\n')[0]); }
    const [n, total, rb] = r.out.split('|');
    line(`Silindi: ${n} işlem, ${total} Coin · mutabakat tabanı düzeltilen kullanıcı: ${rb}. Bakiyeler/hediye/Diamond/maaş/çekim değişmedi.`);
    return back(`${n} işlem silindi (${total} Coin). 7 günü dolmayanlar korundu.`);
  }
  if (url.pathname === '/panel/recon') {
    if (reconBusy) return back('Mutabakat zaten sürüyor.');
    const mode = f.get('mode') === 'compare' ? 'compare' : 'base';
    runRecon(mode).catch(() => {});
    return back(mode === 'base' ? 'Taban alınıyor. Birkaç dakika sonra sayfayı yenileyin.' : 'Karşılaştırma başladı. Birkaç dakika sonra sayfayı yenileyin.');
  }
  if (url.pathname === '/panel/backupnow') {
    if (backingUp()) return back('Yedek zaten alınıyor.');
    fs.writeFileSync(`${STATE}/backup-request`, new Date().toISOString());
    return back('Yedek başladı. Birkaç dakika sonra sayfayı yenileyin.');
  }
  if (url.pathname === '/panel/drill') {
    if (drilling) return back('Prova zaten sürüyor.');
    const key = String(f.get('key') ?? '');
    if (!/-----BEGIN (RSA )?PRIVATE KEY-----/.test(key)) return back('Özel anahtar dosyası seçilmedi ya da geçersiz.');
    runDrill(key).catch(() => {});
    return back('Prova başladı. Birkaç dakika sonra sayfayı yenileyin.');
  }
  return send(404, 'Bulunamadı');
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(0));
server.listen(PORT, '0.0.0.0', () => console.log(`Panel ${PORT} portunda`));
