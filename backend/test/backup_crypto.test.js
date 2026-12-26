// Paket 1 — şifreli yedek (deploy/oracle/backup.sh + panel/backup_crypto.mjs). Gerçek betik, gerçek openssl ve Node ile çalışır;
// yalnızca pg_dump yerine sabit bir SQL dosyası verilir. Sunucuya / Docker'a dokunmaz.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { readHeader, unwrapKey, verifyBody, decryptStream } from '../../deploy/oracle/panel/backup_crypto.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ORACLE = path.resolve(here, '../../deploy/oracle');
const CRYPTO = path.join(ORACLE, 'panel/backup_crypto.mjs');
const hasTools = spawnSync('openssl', ['version']).status === 0 && spawnSync('bash', ['--version']).status === 0;
const skip = hasTools ? false : 'openssl / bash yok';

const keyPair = () => crypto.generateKeyPairSync('rsa', { modulusLength: 3072, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
const PAIR = keyPair();
const OTHER = keyPair();
// ~3 MiB, birden fazla 1 MiB'lık şifreli kayıt oluşsun diye sıkıştırılamayan kısım da var.
const SQL = `-- sahte yedek\n${Array.from({ length: 40000 }, (_, i) => `INSERT INTO t VALUES (${i}, '${crypto.randomBytes(24).toString('hex')}');`).join('\n')}\n`;

function root() {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'trlb-'));
  for (const d of ['env', 'state', 'backups']) fs.mkdirSync(path.join(r, d));
  fs.writeFileSync(path.join(r, 'dump.sql'), SQL);
  // Boş alan testte sabittir: gerçek diskin doluluğu yedek kararını değiştirmesin.
  fs.mkdirSync(path.join(r, 'bin')); fs.writeFileSync(path.join(r, 'bin/df'), '#!/bin/sh\necho b; echo "x 0 0 52428800 0% /"\n', { mode: 0o755 });
  return r;
}
function runBackup(r, stamp = 'test', env = {}) {
  return spawnSync('bash', [path.join(ORACLE, 'backup.sh')], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${r}/bin:${process.env.PATH}`, TRLIVE_ROOT: r, BACKUP_STAMP: stamp, TRLIVE_DUMP_CMD: `cat ${path.join(r, 'dump.sql')}`,
      TRLIVE_SUM_CMD: 'echo users=1', TRLIVE_CRYPT_CMD: `${process.execPath} ${CRYPTO}`, ...env },
  });
}
async function openAll(file, privatePem) {
  const h = readHeader(file);
  if (h.version === 1 && !(await verifyBody(file, h.bodyOffset, h.sha))) throw new Error('özet');
  const k = unwrapKey(privatePem, h.wrapped);
  const parts = [];
  await new Promise((res, rej) => decryptStream(file, h, k).on('data', (d) => parts.push(d)).on('end', res).on('error', rej));
  return Buffer.concat(parts).toString();
}
const encFile = (r, stamp = 'test') => path.join(r, 'backups', `trlive-${stamp}.sql.gz.enc`);

test('TRLB2: backup.sh şifreli yedek üretir; doğru özel anahtarla birebir açılır', { skip }, async () => {
  const r = root();
  fs.writeFileSync(path.join(r, 'env/backup_pub.pem'), PAIR.publicKey);
  const out = runBackup(r);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  const f = encFile(r);
  assert.equal(fs.readFileSync(f).subarray(0, 6).toString(), 'TRLB2\n');
  assert.equal(readHeader(f).version, 2);
  assert.equal(await openAll(f, PAIR.privateKey), SQL);
  assert.ok(!fs.readFileSync(f).includes(Buffer.from('INSERT INTO')), 'düz metin dosyada yok');
  assert.deepEqual(fs.readdirSync(path.join(r, 'backups')).filter((x) => x.endsWith('.sql.gz')), [], 'şifresiz yedek üretilmedi');
  // Elle açma aracı (işletme sahibi için): çıkış kodu 0, çıktı gzip'li SQL
  const cli = spawnSync(process.execPath, [CRYPTO, 'open', f, writeTmp(PAIR.privateKey)], { maxBuffer: 1 << 28 });
  assert.equal(cli.status, 0, String(cli.stderr));
  assert.equal(zlib.gunzipSync(cli.stdout).toString(), SQL);
});

test('disk dolduysa hata verir: yarım dosya kalmaz, "yedek alındı" denmez, eski yedek durur', { skip }, () => {
  const r = root();
  fs.writeFileSync(path.join(r, 'env/backup_pub.pem'), PAIR.publicKey);
  assert.equal(runBackup(r, '2026-11-29').status, 0);
  // Sahte cat: şifreli gövdenin son dosyaya kopyalanması sırasında yer kalmaz (ilk okuma doğrulama içindir).
  const bin = path.join(r, 'bin');
  fs.writeFileSync(path.join(bin, 'cat'), `#!/bin/sh
case "$1" in *.body) if [ -e "${r}/okundu" ]; then echo "cat: write error: No space left on device" >&2; exit 1; fi; : > "${r}/okundu" ;; esac
exec /bin/cat "$@"
`, { mode: 0o755 });
  const out = runBackup(r, '2026-11-30', { PATH: `${bin}:${process.env.PATH}` });
  assert.equal(out.status, 1, out.stdout + out.stderr);
  assert.match(out.stdout, /yedek dosyası yazılamadı/);
  assert.match(fs.readFileSync(path.join(r, 'state/backup.status'), 'utf8'), /HATA/);
  assert.deepEqual(fs.readdirSync(path.join(r, 'backups')).filter((f) => f.includes('.sql')), ['trlive-2026-11-29.sql.gz.enc']);
});

function writeTmp(s) { const p = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'k-')), 'k.pem'); fs.writeFileSync(p, s); return p; }

test('TRLB2: yanlış özel anahtar reddedilir', { skip }, async () => {
  const r = root();
  fs.writeFileSync(path.join(r, 'env/backup_pub.pem'), PAIR.publicKey);
  assert.equal(runBackup(r).status, 0);
  await assert.rejects(openAll(encFile(r), OTHER.privateKey));
  const cli = spawnSync(process.execPath, [CRYPTO, 'open', encFile(r), writeTmp(OTHER.privateKey)]);
  assert.notEqual(cli.status, 0);
  assert.equal(cli.stdout.length, 0, 'yanlış anahtarla hiç çıktı yok');
});

test('TRLB2: şifreli verinin TEK baytı değişince, kesilince ya da ekleme yapılınca doğrulama başarısız', { skip }, async () => {
  const r = root();
  fs.writeFileSync(path.join(r, 'env/backup_pub.pem'), PAIR.publicKey);
  assert.equal(runBackup(r).status, 0);
  const f = encFile(r);
  const orig = fs.readFileSync(f);
  const { bodyOffset } = readHeader(f);
  const cases = {
    'ilk kaydın şifreli metni': bodyOffset + 8 + 4 + 10,
    'son baytı (son etiket)': orig.length - 1,
    'nonce öneki': bodyOffset + 2,
    'kayıt başlığı (uzunluk / son bayrağı)': bodyOffset + 8 + 1,
    'orta': Math.floor((bodyOffset + orig.length) / 2),
  };
  for (const [name, pos] of Object.entries(cases)) {
    const b = Buffer.from(orig); b[pos] ^= 0x01; fs.writeFileSync(f, b);
    await assert.rejects(openAll(f, PAIR.privateKey), `${name} değişince reddedilmeli`);
    const cli = spawnSync(process.execPath, [CRYPTO, 'open', f, writeTmp(PAIR.privateKey)], { maxBuffer: 1 << 28 });
    assert.notEqual(cli.status, 0, `${name}: elle açma aracı da reddetmeli`);
  }
  fs.writeFileSync(f, orig.subarray(0, orig.length - 100));
  await assert.rejects(openAll(f, PAIR.privateKey), /eksik|doğrulanamadı/, 'kesilmiş dosya');
  fs.writeFileSync(f, Buffer.concat([orig, Buffer.from('ek')]));
  await assert.rejects(openAll(f, PAIR.privateKey), 'sona eklenmiş veri');
  fs.writeFileSync(f, orig);
  assert.equal(await openAll(f, PAIR.privateKey), SQL, 'özgün dosya hâlâ açılır');
});

test('TRLB2: her yedekte farklı veri anahtarı ve nonce', { skip }, () => {
  const r = root();
  fs.writeFileSync(path.join(r, 'env/backup_pub.pem'), PAIR.publicKey);
  assert.equal(runBackup(r, 'a').status, 0);
  assert.equal(runBackup(r, 'b').status, 0);
  const a = readHeader(encFile(r, 'a')); const b = readHeader(encFile(r, 'b'));
  assert.notDeepEqual(unwrapKey(PAIR.privateKey, a.wrapped), unwrapKey(PAIR.privateKey, b.wrapped));
  const na = fs.readFileSync(encFile(r, 'a')).subarray(a.bodyOffset, a.bodyOffset + 8);
  const nb = fs.readFileSync(encFile(r, 'b')).subarray(b.bodyOffset, b.bodyOffset + 8);
  assert.notDeepEqual(na, nb);
});

test('şifreleme kurulduysa açık anahtar yokken / bozukken yedek ALINMAZ ve şifresiz yedek üretilmez', { skip }, () => {
  for (const setup of ['marker', 'bad-key']) {
    const r = root();
    if (setup === 'marker') fs.writeFileSync(path.join(r, 'env/backup_encryption'), 'required\n');
    else fs.writeFileSync(path.join(r, 'env/backup_pub.pem'), '-----BEGIN PUBLIC KEY-----\nbozuk\n-----END PUBLIC KEY-----\n');
    fs.writeFileSync(path.join(r, 'backups/trlive-eski.sql.gz'), 'eski');
    fs.writeFileSync(path.join(r, 'state/backup-request'), 'x');
    const out = runBackup(r);
    assert.equal(out.status, 1, `${setup}: başarısız olmalı`);
    assert.deepEqual(fs.readdirSync(path.join(r, 'backups')).sort(), ['trlive-eski.sql.gz'], `${setup}: yeni dosya yok, eski yedek silinmedi`);
    assert.match(fs.readFileSync(path.join(r, 'state/backup.status'), 'utf8'), /HATA: şifreleme anahtarı yok/);
    assert.ok(!fs.existsSync(path.join(r, 'state/backup-request')), 'panel isteği temizlendi');
  }
});

test('şifresiz eski yedekler yalnızca başarılı prova sonrası silinir', { skip }, () => {
  const r = root();
  fs.writeFileSync(path.join(r, 'env/backup_pub.pem'), PAIR.publicKey);
  fs.writeFileSync(path.join(r, 'backups/trlive-eski.sql.gz'), 'eski');
  assert.equal(runBackup(r, 'a').status, 0);
  assert.ok(fs.existsSync(path.join(r, 'backups/trlive-eski.sql.gz')), 'prova yokken korunur');
  assert.match(fs.readFileSync(path.join(r, 'state/backup.status'), 'utf8'), /provası bekleniyor/);
  fs.writeFileSync(path.join(r, 'state/backup_drill_ok'), '2026-11-29 trlive-a.sql.gz.enc\n');
  assert.equal(runBackup(r, 'b').status, 0);
  assert.ok(!fs.existsSync(path.join(r, 'backups/trlive-eski.sql.gz')), 'prova başarılıysa silinir');
});

test('şifreleme hiç kurulmadıysa (ilk kurulum öncesi) eski şifresiz yedek sürer ve uyarı yazılır', { skip }, () => {
  const r = root();
  const out = runBackup(r);
  assert.equal(out.status, 0);
  assert.ok(fs.existsSync(path.join(r, 'backups/trlive-test.sql.gz')));
  assert.match(fs.readFileSync(path.join(r, 'state/backup.status'), 'utf8'), /UYARI: yedek ŞİFRESİZ/);
});

test('eski TRLB1 yedeği (AES-256-CBC + özet) hâlâ açılır; bozulmuşsa özetten reddedilir', { skip }, async () => {
  const r = root();
  const p = path.join(r, 'p');
  fs.writeFileSync(p, crypto.randomBytes(32).toString('hex'));
  const gz = zlib.gzipSync(SQL);
  const body = execFileSync('openssl', ['enc', '-aes-256-cbc', '-pbkdf2', '-iter', '200000', '-md', 'sha256', '-salt', '-pass', `file:${p}`], { input: gz, maxBuffer: 1 << 28 });
  const wrapped = crypto.publicEncrypt({ key: PAIR.publicKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, fs.readFileSync(p));
  const sha = crypto.createHash('sha256').update(body).digest('hex');
  const f = path.join(r, 'backups/trlive-eski.sql.gz.enc');
  fs.writeFileSync(f, Buffer.concat([Buffer.from(`TRLB1\n${wrapped.toString('base64')}\n${sha}\n`), body]));
  assert.equal(readHeader(f).version, 1);
  assert.equal(await openAll(f, PAIR.privateKey), SQL);
  const b = fs.readFileSync(f); b[b.length - 5] ^= 1; fs.writeFileSync(f, b);
  await assert.rejects(openAll(f, PAIR.privateKey), /özet/);
});

test('komut satırı şifreleyicisi verilen anahtarı kullanır (sıfır anahtar değil) ve anahtar sarmalanmış anahtarla aynıdır', { skip }, () => {
  const key = crypto.randomBytes(32);
  const enc = spawnSync(process.execPath, [CRYPTO, 'encrypt'], { input: Buffer.concat([key, Buffer.from('merhaba')]) });
  assert.equal(enc.status, 0);
  const dec = spawnSync(process.execPath, [CRYPTO, 'decrypt'], { input: Buffer.concat([key, enc.stdout]) });
  assert.equal(dec.stdout.toString(), 'merhaba');
  const zero = spawnSync(process.execPath, [CRYPTO, 'decrypt'], { input: Buffer.concat([Buffer.alloc(32), enc.stdout]) });
  assert.notEqual(zero.status, 0, 'sıfır anahtarla açılmamalı');
  assert.equal(zero.stdout.length, 0);
});

test('Finans anahtar yedeği: --keys-only yalnız FIN_ satırlarını şifreler; şifreleme kurulu değilse hata verir', { skip }, async () => {
  const r = root();
  const fin = "FIN_DATA_KEYS='{\"k1\":\"QUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUE=\"}'\nFIN_DATA_KEY_ID='k1'\nFIN_HASH_KEY='QkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkI='\n";
  fs.writeFileSync(path.join(r, 'env/secrets.env'), `JWT_SECRET='gizli-olmayan-satir'\n${fin}`);
  const run = () => spawnSync('bash', [path.join(ORACLE, 'backup.sh'), '--keys-only'], {
    encoding: 'utf8', env: { ...process.env, TRLIVE_ROOT: r, TRLIVE_CRYPT_CMD: `${process.execPath} ${CRYPTO}` } });
  const kf = path.join(r, 'backups/trlive-finkeys.enc');
  // Açık anahtar yokken: hata, dosya yok
  const no = run();
  assert.equal(no.status, 1, no.stdout + no.stderr);
  assert.ok(!fs.existsSync(kf));
  // Açık anahtarla: şifreli dosya; özel anahtarla açılınca yalnız FIN_ satırları
  fs.writeFileSync(path.join(r, 'env/backup_pub.pem'), PAIR.publicKey);
  const ok = run();
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  const raw = fs.readFileSync(kf);
  assert.equal(raw.subarray(0, 6).toString(), 'TRLB2\n');
  assert.ok(!raw.includes(Buffer.from('FIN_HASH_KEY')), 'anahtar düz metin değil');
  const h = readHeader(kf);
  const k = unwrapKey(PAIR.privateKey, h.wrapped);
  const parts = [];
  await new Promise((res, rej) => decryptStream(kf, h, k).on('data', (d) => parts.push(d)).on('end', res).on('error', rej));
  assert.equal(Buffer.concat(parts).toString(), fin, 'yalnız FIN_ satırları, JWT yok');
  // Yanlış özel anahtar açamaz
  assert.throws(() => unwrapKey(OTHER.privateKey, h.wrapped));
  // Normal şifreli yedek de anahtar yedeğini tazeler
  fs.rmSync(kf);
  const full = runBackup(r);
  assert.equal(full.status, 0, full.stdout + full.stderr);
  assert.ok(fs.existsSync(kf), 'tam yedekle birlikte anahtar yedeği');
});
