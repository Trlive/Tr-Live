// TR Live sunucu paneli (https://ALAN-ADI/panel). Telefondan tarayıcıyla açılır; şifre kurulumda verilen PANEL_PASSWORD.
// Sekmeler: Genel (durum, yapılacaklar, güncelleme), Ayarlar, Yedek, Sahip (özel Coin), Araçlar (testler, mutabakat, yetkiler, aktarma).
// Ek paket gerektirmez (Node + PostgreSQL araçları).
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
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

// Panelden değiştirilebilen ayarlar (sunucuya ortam değişkeni olarak geçer). Her grup ayrı form olarak kaydedilir.
// Alan: [anahtar, etiket, gizli mi, tür ('' | 'json' | 'bool'), kısa açıklama]
const GROUPS = [
  { id: 'giris', title: 'Google ve Facebook ile giriş', note: 'Boş bırakılan yöntem uygulamada görünmez.', keys: [
    ['GOOGLE_CLIENT_ID', 'Google Client ID', false, '', 'Google Cloud → Clients → "Web uygulaması" satırı. Android satırındaki kimlik çalışmaz.'],
    ['GOOGLE_CLIENT_SECRET', 'Google Client secret', true, '', 'GOCSPX- ile başlar.'],
    ['FACEBOOK_APP_ID', 'Facebook App ID', false, '', 'Yalnızca rakam (Meta for Developers → uygulama kimliği).'],
    ['FACEBOOK_APP_SECRET', 'Facebook App Secret', true, '', '32 karakter.'],
  ] },
  { id: 'bildirim', title: 'Telefon bildirimi (Firebase)', note: 'İki dosya da aynı Firebase projesinden olmalı.', keys: [
    ['FIREBASE_GOOGLE_SERVICES', '1. dosya: google-services.json', true, 'json', ''],
    ['FIREBASE_SERVICE_ACCOUNT', '2. dosya: hizmet hesabı anahtarı (…firebase-adminsdk….json)', true, 'json', 'Bu dosyayı kimseyle paylaşmayın.'],
  ] },
  { id: 'yetki', title: 'Sahip ve yöneticiler', note: '', keys: [
    ['OWNER_USER_IDS', 'İşletme sahibi (owner) hesabının ID numarası', false, '', 'Yalnızca bu hesap Coin üretir. Kaydedince kalıcı hesap kimliğine çevrilir.'],
    ['ADMIN_USERNAMES', 'Yönetici kullanıcı adları (virgülle)', false, '', ''],
    ['STAFF_MFA_REQUIRED', 'Yöneticilere iki adımlı doğrulama', false, 'bool', 'Owner için her zaman zorunludur.', 'Zorunlu (önerilen)', 'Kapalı (yalnızca acil durumda)'],
  ] },
  { id: 'magaza', title: 'Google Play ile Coin satışı', note: 'Coin satışı açılana kadar boş kalabilir.', keys: [
    ['GOOGLE_PLAY_SERVICE_ACCOUNT', 'Google Play servis hesabı anahtarı (JSON dosyası)', true, 'json', ''],
    ['GOOGLE_PLAY_PACKAGE', 'Uygulama kimliği', false, '', 'Boşsa com.trlive.tr_live kullanılır.'],
  ] },
  { id: 'odeme', title: 'PayTR ve USDT', note: 'Şirket ve sözleşme hazır olana kadar boş bırakın.', keys: [
    ['PAYTR_MERCHANT_ID', 'PayTR mağaza no', false, '', ''],
    ['PAYTR_MERCHANT_KEY', 'PayTR Merchant Key', true, '', ''],
    ['PAYTR_MERCHANT_SALT', 'PayTR Merchant Salt', true, '', ''],
    ['PAYTR_TEST_MODE', 'PayTR çalışma biçimi (1 = test, 0 = canlı)', false, '', ''],
    ['USDT_TRC20_ADDRESS', 'USDT (TRC20) tahsilat cüzdanı adresi', false, '', 'T ile başlar.'],
    ['TRONGRID_API_KEY', 'TronGrid API anahtarı (isteğe bağlı)', true, '', ''],
    ['PAY_DOMAIN', 'Ayrı Coin yükleme sitesi alan adı (isteğe bağlı)', false, '', 'Örnek: odeme.alanadi.com. DNS bu sunucuyu göstermeli.'],
  ] },
  { id: 'icerik', title: 'İçerik ve güvenlik', note: '', keys: [
    ['BANNED_WORDS', 'Yasaklı kelimeler (virgülle)', false, '', ''],
    ['GLOBAL_GIFT_MIN_COINS', 'Global hediye şeridi alt sınırı (Coin)', false, '', ''],
    ['FIREWALL_ALLOW_IPS', 'Asla engellenmeyecek IP adresleri (virgülle)', false, '', ''],
  ] },
  { id: 'uzakyedek', title: 'Uzak yedek', note: 'Sunucu tamamen kaybolursa veriler buradan geri gelir.', keys: [
    ['BACKUP_REMOTE', 'uç-nokta kova anahtar-kimliği gizli-anahtar [bölge]', true, '', 'Boşlukla ayırın. Ayrıntı: KURULUM.md 7. bölüm.'],
  ] },
];
const KEYS = GROUPS.flatMap((g) => g.keys);

// Yanlış kutuya yapıştırılan değer kaydedilmez (canlıda Google gizli anahtarı Facebook App ID alanına yazılmıştı).
// Dönüş: '' = uygun, dolu = sebep. Değer hiçbir zaman mesajda gösterilmez (gizli olabilir).
function checkValue(k, v) {
  if (!v) return '';
  if (/^GOCSPX-/.test(v) && k !== 'GOOGLE_CLIENT_SECRET') return 'buraya Google gizli anahtarı (GOCSPX-…) yazılmış; onun yeri "Google Client secret"';
  const re = {
    GOOGLE_CLIENT_ID: [/^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/, 'rakamla başlayıp .apps.googleusercontent.com ile bitmeli'],
    GOOGLE_CLIENT_SECRET: [/^(?!.*\.apps\.googleusercontent\.com)\S{16,100}$/, 'bu bir gizli anahtar değil (GOCSPX- ile başlayan değeri yazın)'],
    FACEBOOK_APP_ID: [/^\d{5,20}$/, 'yalnızca rakam olmalı'],
    FACEBOOK_APP_SECRET: [/^[a-f0-9]{32}$/i, '32 karakterlik App Secret olmalı'],
    PAYTR_MERCHANT_ID: [/^\d{3,12}$/, 'yalnızca rakam olmalı'],
    PAYTR_TEST_MODE: [/^[01]$/, '1 ya da 0 olmalı'],
    STAFF_MFA_REQUIRED: [/^[01]$/, '1 ya da 0 olmalı'],
    USDT_TRC20_ADDRESS: [/^T[1-9A-HJ-NP-Za-km-z]{33}$/, 'T ile başlayan 34 karakterlik TRC20 adresi olmalı'],
    GLOBAL_GIFT_MIN_COINS: [/^\d{1,12}$/, 'yalnızca rakam olmalı'],
    PAY_DOMAIN: [/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i, 'yalnızca alan adı olmalı (https:// yazmadan)'],
    GOOGLE_PLAY_PACKAGE: [/^[A-Za-z]\w*(\.[A-Za-z]\w*)+$/, 'com.trlive.tr_live biçiminde olmalı'],
  }[k];
  if (re && !re[0].test(v)) return re[1];
  if (k === 'GOOGLE_PLAY_SERVICE_ACCOUNT') {
    // Sunucu bu anahtarı JSON ya da base64 olarak kabul eder.
    for (const t of [v, Buffer.from(v, 'base64').toString()]) { try { const j = JSON.parse(t); if (j.private_key && j.client_email) return ''; } catch { /* diğer biçim */ } }
    return 'servis hesabı anahtar dosyası değil';
  }
  return '';
}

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
/** Ayar dosyası yarım kalmasın: önce yanına yazılır, sonra yerine konur (disk doluysa eski ayarlar durur). */
const saveEnv = (name, text, mode) => { const f = `${ENV_DIR}/${name}`; fs.writeFileSync(`${f}.yeni`, text, { mode }); fs.renameSync(`${f}.yeni`, f); };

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
  if (sumq.error) return `<section id="ozelcoin"><h2>Sahip özel Coin işlemleri</h2><p class="err">Okunamadı: ${esc(sumq.error.split('\n')[0])}</p></section>`;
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
  return `<section><h2>Özel Coin yükleme (yalnızca burada görünür)</h2>
<p>Bu kayıtlar hiçbir yönetim ekranında, kullanıcı/bayi geçmişinde, raporda ya da dışa aktarımda görünmez. Yalnızca siz,
burada görürsünüz. <b>7 günden eskiler</b> onayınızla silinebilir; 7 günü dolmayanlar silinemez. Silme; kullanıcı bakiyesini,
hediye/Diamond/maaş/çekim kayıtlarını ve mutabakatı BOZMAZ (mutabakat tabanı aynı anda düzeltilir). Bayi ödülleri bu bölümün
dışındadır, etkilenmez.</p>
<form method="post" action="/panel/owner-grant-mint" class="box">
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
  return `<section><details ${reconBusy ? 'open' : ''}><summary class="h">Mutabakat kanıtı (salt okunur)</summary>
<p>Canlı kurulumdan <b>önce</b> "Taban al", her adımdan sonra "Karşılaştır". Kesim anından önceki tüm finansal kayıtların sayısı ve
tutarları aynı kalmalı. Hiçbir veri değiştirilmez. Büyük veritabanında birkaç dakika sürebilir.</p>
<p>Taban: ${b ? `<code>${esc(b.takenAt)}</code>` : 'yok'}</p>
<form method="post" action="/panel/recon"><input type="hidden" name="mode" value="base"><button ${reconBusy ? 'disabled' : ''}>Taban al</button></form>
<form method="post" action="/panel/recon"><input type="hidden" name="mode" value="compare"><button ${reconBusy || !b ? 'disabled' : ''}>Karşılaştır</button></form>
<pre>${esc(readText(`${STATE}/recon.log`).split('\n').slice(-30).join('\n')) || 'Henüz yapılmadı.'}</pre></details></section>`;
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
  const row = (t, v, note) => `<div class="box"><b>${esc(t)}</b><br><small>${esc(note)}</small><input class="sec" readonly aria-label="${esc(t)}" value="https://${esc(d)}/${esc(v)}"><button type="button" class="sm" data-copy>Kopyala</button><button type="button" class="sm" data-show>Göster</button></div>`;
  return `<section><details><summary class="h">Panel giriş bağlantıları</summary>
<p class="mute">Bu bağlantılar gizlidir. Bir kez açılan tarayıcı 1 yıl hatırlar.</p>
${row('Yönetim paneli (yalnızca siz)', g.GATE_ADMIN, 'Kimseyle paylaşmayın. Yardımcı adminlere ayrı ayrı siz iletin.')}
${row('Ajans paneli', g.GATE_AGENCY, 'Ajans sahiplerine ve asistanlarına verin.')}
${row('Bayi paneli', g.GATE_DEALER, 'Bayilere verin. Yönetim panelinde Bayiler sayfasında da kopyalanabilir.')}
<details><summary>Bağlantılar sızdıysa yenile</summary><form method="post" action="/panel/gates"><label>Onay için YENILE yazın<input name="confirm" autocomplete="off"></label>
<button class="red">Tüm bağlantıları yenile</button></form>
<p class="mute">Herkes yeni bağlantıyla bir kez açmalı. Oturumlar ve şifreler değişmez.</p></details></details></section>`;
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
  return `<section id="roller"><details ${dbRolesRunning() || !on ? 'open' : ''}><summary class="h">Veritabanı yetkileri <em class="tag ${on ? 'good' : 'bad'}">${on ? 'ayrılmış' : 'ayrılmamış'}</em></summary>
<p>Durum: ${on ? '✅ uygulama süper olmayan <code>trlive_app</code> hesabıyla çalışıyor' : '⚠️ uygulama veritabanına tam yetkili (süper) hesapla bağlanıyor'}</p>
<p>İşlem sırası: önce yedek alınır → roller oluşturulur → uygulamanın tablo oluşturamadığı ve mali kayıtları değiştiremediği sınanır →
uygulama yeni hesapla açılır → sağlık kontrolü. Sorun çıkarsa kendiliğinden eski bağlantıya döner. Veriye dokunulmaz. Uygulama 1-2 dakika kesilir: kullanıcı azken yapın.</p>
<form method="post" action="/panel/dbroles"><input type="hidden" name="mode" value="apply">
<label>Onay için ROLLERI AYIR yazın<input name="confirm" autocomplete="off"></label>
<button ${dbRolesRunning() ? 'disabled' : ''}>${dbRolesRunning() ? 'Sürüyor…' : 'Rolleri ayır'}</button></form>
${on ? `<form method="post" action="/panel/dbroles"><input type="hidden" name="mode" value="rollback">
<label>Geri dönmek için GERI AL yazın (uygulama eski bağlantıya döner; veri değişmez)<input name="confirm" autocomplete="off"></label>
<button class="red" ${dbRolesRunning() ? 'disabled' : ''}>Eski bağlantıya dön</button></form>` : ''}
<pre>${esc(readText(`${STATE}/dbroles.log`).split('\n').slice(-30).join('\n')) || 'Henüz yapılmadı.'}</pre></details></section>`;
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
<ol class="mute"><li>"Anahtar üret ve indir"e basın; dosya iner.</li><li>Dosyanın <b>ikinci bir kopyasını</b> çevrimdışı ve ayrı bir yerde saklayın (USB bellek, kasada çıktı).</li>
<li>Dosyayı kimseyle paylaşmayın, e-postayla / sohbetle göndermeyin, buluta yüklemeyin.</li><li>Kutuyu işaretleyip "Açık anahtarı kaydet"e basın.</li></ol>
<button type="button" id="kgen">Anahtar üret ve indir</button>
<form method="post" action="/panel/backupkey" id="kform" style="display:none"><input type="hidden" name="pub" id="kpub">
<label><input type="checkbox" id="kok"> Özel anahtarı indirdim ve ikinci kopyasını ayrı bir yerde sakladım</label>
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
const TABS = [['genel', 'Genel'], ['ayarlar', 'Ayarlar'], ['yedek', 'Yedek'], ['sahip', 'Sahip'], ['araclar', 'Araçlar']];
const running = () => backingUp() || drilling || reconBusy || importing() || loadtesting() || dbRolesRunning();
const tail = (f, n) => esc(readText(`${STATE}/${f}`).trimEnd().split('\n').slice(-n).join('\n'));
const logBox = (title, f, n, empty) => `<details><summary>${esc(title)}</summary><pre>${tail(f, n) || esc(empty)}</pre></details>`;
const gb = (n) => `${(n / 1024 ** 3).toFixed(1)} GB`;

/** Sunucunun disk / bellek / işlemci durumu (kapsayıcı ana makinenin değerlerini görür). */
function machine() {
  const out = [];
  const bar = (label, used, text) => out.push(`<div class="meter"><span>${label}</span><b>${text}</b><i><u class="${used >= 0.9 ? 'bad' : used >= 0.75 ? 'warn' : ''}" style="width:${Math.min(100, Math.round(used * 100))}%"></u></i></div>`);
  let disk = 0;
  try { const s = fs.statfsSync(STATE); const total = s.blocks * s.bsize, free = s.bavail * s.bsize; disk = 1 - free / total; bar('Disk', disk, `${gb(total - free)} / ${gb(total)}`); } catch { /* okunamadı */ }
  const m = Object.fromEntries(readText('/proc/meminfo').split('\n').map((l) => l.split(/:\s+/)).filter((x) => x[1]).map(([k, v]) => [k, Number.parseInt(v, 10) * 1024]));
  if (m.MemTotal) bar('Bellek', 1 - m.MemAvailable / m.MemTotal, `${gb(m.MemTotal - m.MemAvailable)} / ${gb(m.MemTotal)}`);
  const cpus = os.cpus().length || 1, load = os.loadavg()[1];
  bar('İşlemci (5 dk)', load / cpus, `%${Math.round(100 * load / cpus)}`);
  return { html: out.join(''), disk };
}

/** Yapılacaklar: kayıtlı duruma bakarak hesaplanır. level: 0 = önemli, 1 = önerilir, 2 = isteğe bağlı. */
function todos({ env, owner, disk, domain }) {
  const t = [];
  const add = (level, ok, title, text, href) => t.push({ level, ok, title, text, href });
  const s = '/panel?s=';
  const encrypted = !!pubKey();
  const lastLine = readText(`${STATE}/update.log`).trim().split('\n').pop() ?? '';
  add(0, owner.startsWith('✅'), 'Owner hesabı ve iki adımlı doğrulama', owner.replace(/^\S+\s/, ''), `${s}ayarlar#yetki`);
  add(0, encrypted, 'Yedek şifreleme', 'Yedekler şifresiz alınıyor. Anahtar üretip iki ayrı yerde saklayın.', `${s}yedek`);
  add(0, encrypted && !!readText(`${STATE}/backup_drill_ok`).trim(), 'Geri yükleme provası', 'Yedeğin gerçekten açıldığı henüz denenmedi. Önce şifreleme, sonra yedek, sonra prova.', `${s}yedek`);
  add(0, !!env.BACKUP_REMOTE, 'Sunucu dışında yedek', 'Yedekler yalnızca bu sunucuda. Sunucu kaybolursa hepsi gider.', `${s}ayarlar#uzakyedek`);
  if (disk >= 0.8) add(0, false, 'Disk doluyor', 'Disk dolarsa yedek ve güncelleme yapılamaz.', `${s}araclar`);
  // Test kapısı (update.sh → ci_gate): "commit kod neden". Kod 10 = testler sürüyor; 2 saati geçerse o da sorundur.
  const [, code, ...why] = readText(`${STATE}/ci-bekliyor`).trim().split(' ');
  const gate = !!code && (code !== '10' || Date.now() - fs.statSync(`${STATE}/ci-bekliyor`).mtimeMs > 2 * 3600e3);
  if (gate) add(0, false, 'Yeni sürüm kurulmadı', `GitHub testleri onay vermedi: ${why.join(' ')}. Çalışan sürüm sürüyor; testler geçince kendiliğinden kurulur.`, `${s}genel#guncelle`);
  if (!gate && (/HATA|KRİTİK/.test(lastLine) || readText(`${STATE}/bad-commit`).trim())) add(0, false, 'Son güncelleme kurulamadı', 'Eski sürüm çalışıyor olabilir. Güncelleme kaydının ekran görüntüsünü gönderin.', `${s}genel#guncelle`);
  for (const [k, label] of KEYS) { const why = checkValue(k, env[k]); if (why) add(0, false, `Yanlış değer: ${label}`, `${why}. Ayarlar'da düzeltip kaydedin.`, `${s}ayarlar#${GROUPS.find((g) => g.keys.some((x) => x[0] === k)).id}`); }
  add(0, dbRolesOn(), 'Veritabanı yetki ayrımı', 'Uygulama veritabanına tam yetkiyle bağlanıyor.', `${s}araclar#roller`);
  add(1, !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET), 'Google ile giriş', 'İki alanı da doldurun.', `${s}ayarlar#giris`);
  add(1, !!(env.FIREBASE_GOOGLE_SERVICES && env.FIREBASE_SERVICE_ACCOUNT), 'Telefon bildirimi', 'İki Firebase dosyasını yükleyin.', `${s}ayarlar#bildirim`);
  add(1, !/\.sslip\.io$/.test(domain), 'Kendi alan adınız', 'Uygulama şu an sunucunun IP adresine bağlı. IP değişirse kurulu uygulamalar bağlanamaz. Alan adı alınca uygulama da yeni adresle derlenmeli.', '');
  add(2, !!(env.FACEBOOK_APP_ID && env.FACEBOOK_APP_SECRET && !checkValue('FACEBOOK_APP_ID', env.FACEBOOK_APP_ID)), 'Facebook ile giriş', 'İsterseniz ekleyin.', `${s}ayarlar#giris`);
  add(2, !!env.GOOGLE_PLAY_SERVICE_ACCOUNT, 'Google Play ile Coin satışı', 'Satış açılmadan önce gerekir; test döneminde boş kalabilir.', `${s}ayarlar#magaza`);
  return t;
}
function todoSection(list) {
  const open = list.filter((x) => !x.ok).sort((a, b) => a.level - b.level), done = list.filter((x) => x.ok);
  const tag = [['bad', 'Önemli'], ['warn', 'Önerilir'], ['', 'İsteğe bağlı']];
  const li = (x) => { const inner = `<em class="tag ${tag[x.level][0]}">${tag[x.level][1]}</em><b>${esc(x.title)}</b><small>${esc(x.text)}</small>`; return x.href ? `<a class="todo" href="${x.href}">${inner}</a>` : `<div class="todo">${inner}</div>`; };
  return `<section><h2>Yapılacaklar <span class="count">${open.length}</span></h2>${open.map(li).join('') || '<p class="good">Eksik yok.</p>'}
${done.length ? `<details><summary>Tamamlananlar (${done.length})</summary>${done.map((x) => `<p class="done">✓ ${esc(x.title)}</p>`).join('')}</details>` : ''}</section>`;
}

function settingsTab(env, domain) {
  const field = ([k, label, secret, kind, hint, onText, offText]) => {
    const v = env[k] || '';
    const wrong = checkValue(k, v);
    // Yanlış kutuya yazılmış değer ekrana basılmaz (gizli anahtar olabilir); kutu boş gelir, kaydedince silinir.
    const warn = wrong ? `<span class="err">Kayıtlı değer yanlış: ${esc(wrong)}. Doğrusunu yazın ya da boş bırakıp kaydedin.</span>` : '';
    const help = hint ? `<small>${esc(hint)}</small>` : '';
    if (kind === 'bool') return `<label>${esc(label)}<select name="${k}"><option value="1">${esc(onText)}</option><option value="0" ${v === '0' ? 'selected' : ''}>${esc(offText)}</option></select>${help}</label>`;
    const state = secret ? `<em class="tag ${v && !wrong ? 'good' : ''}">${v && !wrong ? 'kayıtlı' : 'boş'}</em>` : '';
    // Gizli alan type="password" değil: tarayıcı kayıtlı şifreyi / kullanıcı adını kendiliğinden kutulara doldurmasın.
    const input = `<input name="${k}" ${secret ? `class="sec" placeholder="${v ? 'değiştirmek için yazın' : ''}"` : `value="${wrong ? '' : esc(v)}"`} autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false">`;
    const file = kind === 'json' ? '<input type="file" accept=".json,application/json" onchange="const i=this.previousElementSibling;this.files[0]&&this.files[0].text().then((t)=>{i.value=t})">' : '';
    const clear = secret && v ? `<span class="chk"><input type="checkbox" name="sil_${k}" value="1"> Kayıtlı değeri sil</span>` : '';
    return `<label>${esc(label)} ${state}${input}${file}${help}${warn}</label>${clear ? `<label>${clear}</label>` : ''}`;
  };
  return GROUPS.map((g) => {
    const full = g.keys.filter(([k]) => env[k]).length, bad = g.keys.some(([k]) => checkValue(k, env[k]));
    return `<section id="${g.id}"><details ${bad ? 'open' : ''}><summary class="h">${esc(g.title)} <em class="tag ${bad ? 'bad' : full ? 'good' : ''}">${bad ? 'hatalı değer' : full ? `${full} alan dolu` : 'boş'}</em></summary>
${g.note ? `<p class="mute">${esc(g.note)}</p>` : ''}<form method="post" action="/panel/env"><input type="hidden" name="grup" value="${g.id}">${g.keys.map(field).join('')}<button>Kaydet ve uygula</button></form></details></section>`;
  }).join('') + `<section id="alanadi"><details><summary class="h">Sunucu alan adı</summary>
<p class="warnbox">Önce alan adının ve başına <b>lk.</b> eklenmiş halinin DNS kaydı bu sunucuyu göstermeli. Google girişindeki dönüş adresi de yeni alan adıyla güncellenmeli. Eski adres çalışmaya devam eder.</p>
<form method="post" action="/panel/env"><input type="hidden" name="grup" value="alanadi"><label>Alan adı<input name="DOMAIN" value="${esc(domain)}" autocomplete="off"></label><button class="red">Alan adını değiştir</button></form></details></section>
<p class="mute">Kaydedince uygulama 1-2 dakika kapanıp açılır.</p>`;
}

async function toolsTab() {
  const big = await psql(DB, `SELECT c.relname, pg_size_pretty(pg_total_relation_size(c.oid)) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind = 'r' AND n.nspname = 'public' ORDER BY pg_total_relation_size(c.oid) DESC LIMIT 8`);
  const rows = (big.out || '').split('\n').filter(Boolean).map((l) => l.split('|'));
  return `<section><h2>Ses sunucusu</h2><p class="mute">5 dakikada bir kendiliğinden yenilenir.</p>
${(() => { const d = readText(`${STATE}/diag.txt`); const bad = d.split('\n').filter((l) => l.startsWith('❌')); return !d ? '<p>Henüz test yapılmadı.</p>' : bad.length ? bad.map((l) => `<p class="err">${esc(l)}</p>`).join('') : '<p class="good">Bütün kontroller geçti.</p>'; })()}
${logBox('Ayrıntı', 'diag.txt', 80, '-')}</section>
<section><h2>Veritabanında en çok yer kaplayanlar</h2>${rows.length ? `<table>${rows.map((r) => `<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td></tr>`).join('')}</table>` : '<p>Okunamadı.</p>'}</section>
<section><details ${loadtesting() ? 'open' : ''}><summary class="h">Yük testi (bir oda kaç kişiyi kaldırır)</summary>
<p>Sahte konuşmacı ve dinleyicilerle tek bir odayı kademe kademe doldurur. Sunucu zorlanınca durur ve sonucu yazar.
Test sırasında <b>gerçek odalarda ses takılabilir</b>: kullanıcı yokken çalıştırın. 1000 dinleyiciye kadar 15-20 dakika sürer.</p>
<form method="post" action="/panel/loadtest">
<label>Oda türü<select name="mode"><option value="audio">Sesli oda</option><option value="video">Görüntülü oda</option></select></label>
<label>Konuşmacı sayısı (koltuk, 1-20)<input name="pubs" value="10" inputmode="numeric"></label>
<label>En çok dinleyici (10-5000)<input name="max" value="1000" inputmode="numeric"></label>
<button ${loadtesting() ? 'disabled' : ''}>${loadtesting() ? 'Test sürüyor…' : 'Yük testini başlat'}</button></form>
<pre>${tail('loadtest.log', 40) || 'Henüz yük testi yapılmadı.'}</pre>${logBox('Ham çıktı', 'loadtest.raw', 60, '-')}</details></section>
${reconSection()}
${rolesSection()}
<section>${logBox('Kurulum kaydı', 'install.log', 40, '-')}</section>
<section class="danger"><details ${importing() ? 'open' : ''}><summary class="h">Tehlikeli: eski veritabanını aktar</summary>
<p class="warnbox"><b>Bu sunucudaki bütün kullanıcılar, bakiyeler ve odalar silinir</b>, yerine eski (Render/Aiven) veriler gelir. İlk kurulumda bir kez yapılır; uygulama çalışırken kullanmayın.</p>
<form method="post" action="/panel/import">
<label>Eski veritabanı adresi<input name="old" class="sec" autocomplete="off" placeholder="postgres://..."></label>
<label>Onay için AKTAR yazın<input name="confirm" autocomplete="off"></label>
<button class="red" ${importing() ? 'disabled' : ''}>${importing() ? 'Aktarılıyor…' : 'Verileri sil ve aktar'}</button></form>
${logBox('Aktarma kaydı', 'import.log', 40, 'Henüz aktarma yapılmadı.')}</details></section>`;
}

async function overviewTab(env, d) {
  let up = false, health = 'yanıt vermiyor (yeni başlıyorsa 1-2 dakika bekleyin)';
  try {
    const r = await fetch('http://backend:3000/health', { signal: AbortSignal.timeout(4000) });
    up = r.ok; health = r.ok ? 'çalışıyor' : `hata veriyor (${r.status})`;
  } catch { /* yanıt yok */ }
  const [users, size, owner] = await Promise.all([psql(DB, 'SELECT COUNT(*) FROM users'), psql(DB, 'SELECT pg_size_pretty(pg_database_size(current_database()))'), ownerStatus(env)]);
  const m = machine();
  const ver = readText(`${STATE}/applied`).trim().slice(0, 7) || '-';
  const backup = readText(`${STATE}/backup.status`).trim().slice(0, 16) || 'yok';
  const tile = (a, b) => `<div class="tile"><span>${a}</span><b>${esc(b)}</b></div>`;
  return `<section><div class="state ${up ? 'good' : 'bad'}"><i></i>Uygulama sunucusu ${esc(health)}</div>
<div class="tiles">${tile('Kullanıcı', users.out ?? '?')}${tile('Veritabanı', size.out ?? '?')}${tile('Kurulu sürüm', ver)}${tile('Son yedek (UTC)', backup)}</div>${m.html}</section>
${todoSection(todos({ env, owner, disk: m.disk, domain: d }))}
<section id="guncelle"><h2>Güncelleme</h2><p class="mute">Yeni sürüm 5 dakika içinde kendiliğinden de kurulur. Önce yedek alınır; sorun çıkarsa eski sürüme dönülür.</p>
<form method="post" action="/panel/update"><button>Şimdi güncelle</button></form>${logBox('Güncelleme kaydı', 'update.log', 12, 'Henüz güncelleme kaydı yok.')}</section>
${gatesSection(d)}
<section><details><summary class="h">Sunucu adresleri</summary><p>Uygulama: <code>https://${esc(d)}</code></p><p>Ses / görüntü: <code>wss://lk.${esc(d)}</code></p></details></section>`;
}

const CSS = `:root{--bg:#0b1220;--card:#121b2e;--line:#22304d;--text:#e8edf5;--mute:#9aa8bf;--acc:#22d3ee}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 system-ui,sans-serif}
header{position:sticky;top:0;z-index:2;background:var(--bg);border-bottom:1px solid var(--line)}header>div,main{max-width:680px;margin:0 auto;padding:0 14px}
h1{font-size:18px;margin:0;padding:12px 0 6px}nav{display:flex;overflow-x:auto;scrollbar-width:none}
nav a{flex:1 0 auto;text-align:center;padding:10px 9px;color:var(--mute);text-decoration:none;font-weight:600;font-size:14px;border-bottom:3px solid transparent}nav a.on{color:var(--text);border-color:var(--acc)}
section{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px;margin:12px 0;scroll-margin-top:100px}section.danger{border-color:#7f1d1d}
h2{font-size:16px;margin:0 0 8px}p{margin:8px 0}.mute,small{color:var(--mute);font-size:13px}label small,label .err{display:block;margin-top:4px}
label{display:block;margin:14px 0 4px;font-size:14px}input,select{display:block;width:100%;margin-top:5px;padding:11px;border-radius:10px;border:1px solid #38496b;background:var(--bg);color:#fff;font-size:15px}
input[type=checkbox]{display:inline-block;width:18px;height:18px;margin:0 6px 0 0;padding:0;vertical-align:-4px}.chk{color:var(--mute);font-size:13px}.sec{-webkit-text-security:disc}
:focus-visible{outline:2px solid var(--acc);outline-offset:2px}
button{margin-top:12px;width:100%;padding:12px;border:0;border-radius:10px;background:var(--acc);color:#06202a;font-weight:700;font-size:15px;cursor:pointer}button.red{background:#e11d48;color:#fff}button:disabled{opacity:.45}
button.sm{width:auto;margin:6px 6px 0 0;padding:8px 14px;background:#22304d;color:var(--text);font-size:13px}
pre{white-space:pre-wrap;overflow-wrap:anywhere;background:var(--bg);padding:10px;border-radius:10px;font-size:12px;max-height:280px;overflow:auto}code{background:var(--bg);padding:2px 6px;border-radius:6px;word-break:break-all}
details{margin-top:8px}section>details:first-child{margin:0}summary .tag{margin-left:4px}summary{cursor:pointer;color:var(--mute);font-size:14px;padding:4px 0}summary.h{color:var(--text);font-size:16px;font-weight:700}
.msg{padding:12px;border-radius:10px;margin:12px 0;font-weight:600;background:#14432a}.msg.no,.alarm{background:#7f1d1d;color:#fff;padding:12px;border-radius:10px;font-weight:600}
.warnbox{background:#3b2a0b;border-radius:10px;padding:10px}.box{margin:10px 0;padding:12px;border:1px solid var(--line);border-radius:10px}
.err{color:#fca5a5}.good{color:#86efac}.tag{font-style:normal;font-size:12px;font-weight:600;padding:2px 8px;border-radius:99px;background:#22304d;color:var(--mute);white-space:nowrap}.tag.good{background:#14432a;color:#86efac}.tag.bad{background:#5f1620;color:#fecdd3}.tag.warn{background:#4a3408;color:#fde68a}
.count{color:var(--mute)}.todo{display:block;color:inherit;text-decoration:none;padding:11px 0;border-top:1px solid var(--line)}.todo b,.todo small{display:block}.todo .tag{float:right;margin-left:8px}.done{color:var(--mute);margin:4px 0}
.state{font-weight:700;font-size:16px}.state i{display:inline-block;width:10px;height:10px;border-radius:50%;background:currentColor;margin-right:8px}.state.bad{color:#fca5a5}
.tiles{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:12px 0}.tile{background:var(--bg);border-radius:10px;padding:10px}.tile span{display:block;color:var(--mute);font-size:12px}
.meter{display:flex;flex-wrap:wrap;justify-content:space-between;font-size:13px;margin-top:10px}.meter span{color:var(--mute)}.meter i{flex:0 0 100%;height:6px;background:var(--bg);border-radius:9px;margin-top:4px;overflow:hidden}.meter u{display:block;height:100%;background:var(--acc)}.meter u.warn{background:#fbbf24}.meter u.bad{background:#f43f5e}
table{border-collapse:collapse;width:100%;font-size:13px;margin-top:8px}th,td{border-bottom:1px solid var(--line);padding:6px 4px;text-align:left}`;

async function page(tab = 'genel', msg = '', ok = true) {
  const cur = TABS.some(([id]) => id === tab) ? tab : 'genel';
  const env = readEnv(`${ENV_DIR}/extra.env`);
  const d = DOMAIN();
  const content = cur === 'ayarlar' ? settingsTab(env, d)
    : cur === 'yedek' ? `${backupSection()}${drillSection()}`
    : cur === 'sahip' ? await ownerGrantsSection()
    : cur === 'araclar' ? await toolsTab()
    : await overviewTab(env, d);
  // Süren iş varken sayfa kendini yeniler (doldurulan form silinmesin diye ayarlar ve sahip sekmesinde değil).
  const refresh = running() && !['ayarlar', 'sahip'].includes(cur) ? `<meta http-equiv="refresh" content="20;url=/panel?s=${cur}">` : '';
  return `<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${refresh}
<title>TR Live Sunucu</title><style>${CSS}</style></head><body>
<header><div><h1>TR Live Sunucu</h1><nav>${TABS.map(([id, t]) => `<a href="/panel?s=${id}" ${id === cur ? 'class="on" aria-current="page"' : ''}>${t}</a>`).join('')}</nav></div></header>
<main>${msg ? `<p class="msg ${ok ? '' : 'no'}" role="status">${esc(msg)}</p>` : ''}${cur === 'yedek' ? '' : backupAlarm()}${content}</main>
<script>
const openHash = () => { const e = location.hash && document.getElementById(location.hash.slice(1)); if (e) { const x = e.querySelector('details'); if (x) x.open = true; e.scrollIntoView(); } };
openHash(); addEventListener('hashchange', openHash);
document.addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-copy],[data-show]'); if (!b) return;
  const i = b.parentElement.querySelector('input');
  if ('show' in b.dataset) { i.classList.toggle('sec'); b.textContent = i.classList.contains('sec') ? 'Göster' : 'Gizle'; } else navigator.clipboard.writeText(i.value).then(() => { b.textContent = 'Kopyalandı'; });
});
document.addEventListener('submit', (ev) => { if (!ev.defaultPrevented) setTimeout(() => { for (const b of ev.target.querySelectorAll('button')) b.disabled = true; }, 0); });
</script></body></html>`;
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    console.error('panel:', e);
    try { res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Hata: ' + e.message); } catch { /* yanıt zaten gitti */ }
  });
});

async function handle(req, res) {
  const send = (code, html, headers = {}) => { res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', ...headers }); res.end(html); };
  if (!authorized(req)) return send(401, 'Şifre gerekli.', { 'WWW-Authenticate': 'Basic realm="TR Live Panel", charset="UTF-8"' });
  const url = new URL(req.url, 'http://x');
  if (req.method === 'GET' && (url.pathname === '/panel' || url.pathname === '/panel/')) return send(200, await page(url.searchParams.get('s') || 'genel', url.searchParams.get('m') || '', url.searchParams.get('ok') !== '0'));
  if (req.method !== 'POST') return send(404, 'Bulunamadı');
  // Başka siteden form gönderimini engelle.
  const origin = String(req.headers.origin || '');
  if (origin && origin !== `https://${DOMAIN()}` && origin !== `https://${SSLIP()}`) return send(403, 'Geçersiz istek.');
  const f = await body(req);
  // back = işlem yapılmadı (kırmızı), done = yapıldı (yeşil). İkisi de işlemin sekmesine döner.
  const tab = { '/panel/env': 'ayarlar', '/panel/backupkey': 'yedek', '/panel/backupkey-reset': 'yedek', '/panel/backupnow': 'yedek', '/panel/drill': 'yedek',
    '/panel/owner-grant-mint': 'sahip', '/panel/owner-grants-purge': 'sahip', '/panel/recon': 'araclar', '/panel/loadtest': 'araclar', '/panel/import': 'araclar', '/panel/dbroles': 'araclar' }[url.pathname] || 'genel';
  const go = (m, ok) => send(303, '', { Location: `/panel?s=${tab}&ok=${ok}&m=${encodeURIComponent(m)}` });
  const back = (m) => go(m, 0);
  const done = (m) => go(m, 1);

  if (url.pathname === '/panel/update') {
    touch('update');
    return done('Güncelleme başlatıldı. 2-3 dakika içinde tamamlanır.');
  }
  if (url.pathname === '/panel/env') {
    const env = readEnv(`${ENV_DIR}/extra.env`);
    // Yalnızca formda gelen alanlar değişir: her ayar grubu ayrı kaydedilir, diğer gruplar olduğu gibi kalır.
    let owner = { missing: [] };
    if (f.has('OWNER_USER_IDS')) {
      owner = await resolveOwnerIds(String(f.get('OWNER_USER_IDS')));
      if (owner.error) return back(owner.error);
      f.set('OWNER_USER_IDS', owner.value);
    }
    // Client ID'nin başına yanlışlıkla https:// yazılıyor (canlıda oldu).
    for (const k of ['GOOGLE_CLIENT_ID', 'PAY_DOMAIN']) if (f.has(k)) f.set(k, String(f.get(k)).trim().replace(/^https?:\/\//i, '').replace(/\/+$/, ''));
    const fbError = checkFirebase(f, env);
    if (fbError) return back(fbError);
    const next = { ...env };
    for (const [k, label, secret] of KEYS) {
      if (!f.has(k)) continue;
      const v = String(f.get(k)).replace(/[\r\n]/g, '').trim();
      const why = checkValue(k, v);
      if (why) return back(`Kaydedilmedi. ${label}: ${why}.`);
      // Gizli alan boş bırakıldıysa eski değer kalır (silinmesi istenmediyse ve eski değer hatalı değilse).
      if (secret && !v && f.get(`sil_${k}`) !== '1' && !checkValue(k, env[k])) continue;
      if (v) next[k] = v; else delete next[k];
    }
    if (f.has('DOMAIN')) {
      const dom = String(f.get('DOMAIN')).trim().toLowerCase();
      if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(dom) || dom.length > 120) return back('Kaydedilmedi: alan adı geçersiz.');
      if (dom === DOMAIN()) return back('Alan adı zaten bu; değişiklik yapılmadı.');
      saveEnv('domain', `${dom}\n`, 0o644);
    }
    // Tek tırnak içinde: docker compose $ ve # işaretlerini yorumlamasın.
    saveEnv('extra.env', Object.entries(next).map(([k, v]) => `${k}='${String(v).replace(/'/g, '')}'`).join('\n') + '\n', 0o600);
    touch('apply');
    const warn = owner.missing.length ? ` DİKKAT: owner alanındaki ${owner.missing.join(', ')} ID'siyle eşleşen hesap yok; profilinizde şu an görünen ID'yi yazın.` : '';
    return done(`Kaydedildi. Sunucu 1-2 dakika içinde yeni ayarlarla açılır.${warn}`);
  }
  if (url.pathname === '/panel/gates') {
    if (String(f.get('confirm') ?? '').trim().toLocaleUpperCase('tr-TR') !== 'YENILE' && String(f.get('confirm') ?? '').trim().toLocaleUpperCase('tr-TR') !== 'YENİLE') {
      return back('Onay için YENILE yazmalısınız.');
    }
    try { fs.unlinkSync(`${ENV_DIR}/gates.env`); } catch { /* zaten yok */ }
    touch('apply');
    return done('Yeni bağlantılar üretiliyor. 1-2 dakika sonra bu sayfayı yenileyin.');
  }
  if (url.pathname === '/panel/loadtest') {
    if (loadtesting()) return back('Yük testi zaten sürüyor.');
    const mode = f.get('mode') === 'video' ? 'video' : 'audio';
    const pubs = Math.min(20, Math.max(1, Number.parseInt(String(f.get('pubs') ?? '10'), 10) || 10));
    const max = Math.min(5000, Math.max(10, Number.parseInt(String(f.get('max') ?? '1000'), 10) || 1000));
    fs.writeFileSync(`${STATE}/loadtest.log`, `[${new Date().toLocaleTimeString('tr-TR')}] İstek alındı, birkaç saniye içinde başlar…\n`);
    fs.writeFileSync(`${STATE}/loadtest-request`, `${mode} ${pubs} ${max}\n`);
    return done('Yük testi başladı. Birkaç dakika sonra sayfayı yenileyin.');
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
    return done(`Aktarma başladı (${t.out} kullanıcı). Birkaç dakika sonra sayfayı yenileyin.`);
  }
  if (url.pathname === '/panel/dbroles') {
    const mode = f.get('mode') === 'rollback' ? 'rollback' : 'apply';
    const want = mode === 'apply' ? 'ROLLERI AYIR' : 'GERI AL';
    const got = String(f.get('confirm') ?? '').trim().toLocaleUpperCase('tr-TR').replace(/İ/g, 'I');
    if (got !== want) return back(`Onay için ${want} yazmalısınız.`);
    if (dbRolesRunning()) return back('İşlem zaten sürüyor.');
    fs.writeFileSync(`${STATE}/dbroles.log`, `[${new Date().toLocaleTimeString('tr-TR')}] İstek alındı, başlıyor…\n`);
    fs.writeFileSync(`${STATE}/dbroles-request`, `${mode}\n`);
    return done('Başladı. 2-5 dakika sonra bu sayfayı yenileyin.');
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
    return done(`Kaydedildi. Bu geceden itibaren yedekler şifreli. Parmak izi: ${fingerprint(pem)}`);
  }
  if (url.pathname === '/panel/backupkey-reset') {
    const got = String(f.get('confirm') ?? '').trim().toLocaleUpperCase('tr-TR').replace(/İ/g, 'I').replace(/Ş/g, 'S').replace(/Ğ/g, 'G');
    if (got !== 'DEGISTIR') return back('Onay için DEGISTIR yazmalısınız.');
    try { fs.renameSync(`${ENV_DIR}/backup_pub.pem`, `${ENV_DIR}/backup_pub.pem.old-${Date.now()}`); } catch { /* yok */ }
    try { fs.unlinkSync(`${STATE}/backup_drill_ok`); } catch { /* yok */ }
    return done('Anahtar kaldırıldı. Yeni anahtar üretilene kadar YEDEK ALINMAZ (şifresiz yedek alınmaz). Hemen yeni anahtar üretin.');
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
    return done(`Tamam: ${target} → ${amount} Coin (${out}).`);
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
    return done(`${n} işlem silindi (${total} Coin). 7 günü dolmayanlar korundu.`);
  }
  if (url.pathname === '/panel/recon') {
    if (reconBusy) return back('Mutabakat zaten sürüyor.');
    const mode = f.get('mode') === 'compare' ? 'compare' : 'base';
    runRecon(mode).catch(() => {});
    return done(mode === 'base' ? 'Taban alınıyor. Birkaç dakika sonra sayfayı yenileyin.' : 'Karşılaştırma başladı. Birkaç dakika sonra sayfayı yenileyin.');
  }
  if (url.pathname === '/panel/backupnow') {
    if (backingUp()) return back('Yedek zaten alınıyor.');
    fs.writeFileSync(`${STATE}/backup-request`, new Date().toISOString());
    return done('Yedek başladı. Birkaç dakika sonra sayfayı yenileyin.');
  }
  if (url.pathname === '/panel/drill') {
    if (drilling) return back('Prova zaten sürüyor.');
    const key = String(f.get('key') ?? '');
    if (!/-----BEGIN (RSA )?PRIVATE KEY-----/.test(key)) return back('Özel anahtar dosyası seçilmedi ya da geçersiz.');
    runDrill(key).catch(() => {});
    return done('Prova başladı. Birkaç dakika sonra sayfayı yenileyin.');
  }
  return send(404, 'Bulunamadı');
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(0));
server.listen(PORT, '0.0.0.0', () => console.log(`Panel ${PORT} portunda`));
