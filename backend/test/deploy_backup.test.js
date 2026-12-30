import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const SCRIPT = new URL('../../deploy/oracle/backup.sh', import.meta.url).pathname;
const src = fs.readFileSync(SCRIPT, 'utf8');
const helpers = src.slice(src.indexOf('# <backup-helpers>'), src.indexOf('# </backup-helpers>'));

// Sahte docker ve rclone: gerçek sunucu ya da internet olmadan betiğin tüm yollarını çalıştırır.
function setup({ extraEnv = null, oldBackups = 0 } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-'));
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin); fs.mkdirSync(path.join(root, 'env')); fs.mkdirSync(path.join(root, 'backups'));
  fs.writeFileSync(path.join(bin, 'docker'), `#!/bin/sh
case "$FAKE_DOCKER" in
  fail) echo "pg_dump: bağlantı hatası" >&2; exit 1 ;;
  tiny) printf x ;;
  *) i=0; while [ $i -lt 300 ]; do echo "INSERT INTO t VALUES ($i, 'satır $i');"; i=$((i+1)); done ;;
esac
`, { mode: 0o755 });
  // Boş alan testte sabittir (her yedek 1 GB sayılır): gerçek diskin doluluğu sonucu değiştirmesin.
  const free = (gb) => fs.writeFileSync(path.join(bin, 'df'), `#!/bin/bash\necho b; echo "x 0 0 $(( ${gb} * 1048576 - $(ls ${root}/backups | wc -l) * 1048576 )) 0% /"\n`, { mode: 0o755 });
  free(50);
  fs.writeFileSync(path.join(bin, 'rclone'), `#!/bin/sh
echo "ARGS: $*" >> "$RCLONE_LOG"
echo "ENV: $RCLONE_CONFIG_OFFSITE_TYPE|$RCLONE_CONFIG_OFFSITE_ENDPOINT|$RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID|$RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY|$RCLONE_CONFIG_OFFSITE_REGION" >> "$RCLONE_LOG"
case "$1" in copyto) [ "$FAKE_RCLONE_FAIL" = copy ] && echo "ERROR : 403 Forbidden: anahtar AKIA123 gizli/+=anahtar" >&2 && exit 1 ;; delete) [ "$FAKE_RCLONE_FAIL" = delete ] && exit 1 ;; esac
exit 0
`, { mode: 0o755 });
  if (extraEnv !== null) fs.writeFileSync(path.join(root, 'env/extra.env'), extraEnv);
  for (let i = 0; i < oldBackups; i += 1) {
    const f = path.join(root, `backups/trlive-2026-10-${String(10 + i).padStart(2, '0')}.sql.gz`);
    fs.writeFileSync(f, 'eski'); const t = new Date(Date.UTC(2026, 9, 10 + i)); fs.utimesSync(f, t, t);
  }
  const log = path.join(root, 'rclone.log');
  const status = () => fs.readFileSync(path.join(root, 'state/backup.status'), 'utf8').trim();
  const run = (env = {}, script = SCRIPT) => {
    const r = spawnSync('bash', [script], { encoding: 'utf8', env: { PATH: `${bin}:${process.env.PATH}`, TRLIVE_ROOT: root, BACKUP_STAMP: '2026-11-30', RCLONE_LOG: log, ...env } });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  return { root, bin, log, run, status, free, files: () => fs.readdirSync(path.join(root, 'backups')).sort(), rclone: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '') };
}
const S3 = "BACKUP_REMOTE='https://s3.example.com kova1 AKIA123 gizli/+=anahtar eu-1'\n";

test('bash sözdizimi', () => {
  assert.equal(spawnSync('bash', ['-n', SCRIPT]).status, 0);
});

test('yerel yedek alınır, uzak ayar yoksa uzak kopya denenmez; son 7 yedek saklanır', () => {
  const t = setup({ oldBackups: 9 });
  const r = t.run();
  assert.equal(r.code, 0, r.out);
  const files = t.files();
  assert.ok(files.includes('trlive-2026-11-30.sql.gz'));
  assert.equal(files.length, 7); // 9 eski + 1 yeni → en yeni 7
  assert.ok(!files.includes('trlive-2026-10-10.sql.gz')); // en eskiler silindi
  assert.equal(t.rclone(), ''); // rclone hiç çağrılmadı
  assert.equal(spawnSync('gzip', ['-t', path.join(t.root, 'backups/trlive-2026-11-30.sql.gz')]).status, 0);
});

test('bir günde çok sürüm çıksa da geçen günlerin yedekleri silinmez', () => {
  const t = setup({ oldBackups: 7 });
  for (let i = 0; i < 9; i += 1) {
    const r = t.run({ BACKUP_STAMP: `2026-11-30-pre-abc000${i}` });
    assert.equal(r.code, 0, r.out);
    const f = path.join(t.root, `backups/trlive-2026-11-30-pre-abc000${i}.sql.gz`); const d = new Date(Date.UTC(2026, 10, 30, 1, i)); fs.utimesSync(f, d, d);
  }
  const files = t.files();
  assert.equal(files.filter((f) => !f.includes('-pre-')).length, 7, 'günlük yedeklerin hepsi duruyor');
  const pre = files.filter((f) => f.includes('-pre-'));
  assert.ok(pre.length <= 8 && pre.some((f) => f.includes('abc0008')) && !pre.some((f) => f.includes('abc0000')), pre.join(' '));
  assert.equal(t.run().code, 0);
  assert.ok(!t.files().includes('trlive-2026-10-10.sql.gz'), 'yeni günlük yedek en eskisinin yerini alır');
});

test('yedeğe yer yoksa önce eski yedekler silinir; yine yetmezse yedek alınmaz ve veritabanının yeri doldurulmaz', () => {
  const t = setup({ oldBackups: 7 });
  fs.mkdirSync(path.join(t.root, 'state')); t.free(7);
  assert.equal(t.run().code, 0); assert.equal(t.files().length, 5, '3 eski silindi, 1 yeni alındı');
  t.free(2); const r = t.run({ BACKUP_STAMP: '2026-12-01' });
  assert.equal(r.code, 1); assert.match(r.out, /diskte yedek için yer yok/);
  assert.equal(t.files().length, 3); assert.ok(t.files().includes('trlive-2026-11-30.sql.gz'));
  assert.match(fs.readFileSync(path.join(t.root, 'state/backup.status'), 'utf8'), /disk dolu/);
});

test('pg_dump başarısızsa hata verir, dosya bırakmaz ve ESKİ YEDEKLERE DOKUNMAZ', () => {
  const t = setup({ oldBackups: 7 });
  const r = t.run({ FAKE_DOCKER: 'fail' });
  assert.equal(r.code, 1);
  assert.match(r.out, /pg_dump başarısız/);
  const files = t.files();
  assert.equal(files.length, 7);
  assert.ok(!files.some((f) => f.endsWith('.tmp') || f.includes('2026-11-30')));
});

test('şüpheli derecede küçük dump yedek sayılmaz', () => {
  const t = setup({ oldBackups: 7 });
  const r = t.run({ FAKE_DOCKER: 'tiny' });
  assert.equal(r.code, 1);
  assert.match(r.out, /şüpheli derecede küçük/);
  assert.equal(t.files().length, 7);
});

test('uzak yedek alanı tamamsa rclone ile uzak kopya ve 30 günden eski temizliği yapılır; gizli anahtar komut satırında görünmez', () => {
  const t = setup({ extraEnv: S3 });
  const r = t.run();
  assert.equal(r.code, 0, r.out);
  const log = t.rclone();
  assert.match(log, /ARGS: copyto .*trlive-2026-11-30\.sql\.gz offsite:kova1\/trlive\/trlive-2026-11-30\.sql\.gz --s3-no-check-bucket/);
  assert.match(log, /ARGS: delete offsite:kova1\/trlive --min-age 30d --s3-no-check-bucket/);
  assert.match(log, /ENV: s3\|https:\/\/s3\.example\.com\|AKIA123\|gizli\/\+=anahtar\|eu-1/); // bilgiler ortam değişkeninden
  assert.ok(!/ARGS:.*gizli/.test(log)); // komut satırında yok
  assert.match(r.out, /Uzak kopya tamam/);
  assert.match(t.status(), /· dış kopya gönderildi$/); // panelde "Son yedek" satırı
});

test('bölge boş bırakılabilir (4 parça yeter)', () => {
  const t = setup({ extraEnv: "BACKUP_REMOTE='https://s3.example.com kova1 AKIA123 gizli'\n" });
  const r = t.run();
  assert.equal(r.code, 0, r.out);
  assert.match(t.rclone(), /ENV: s3\|https:\/\/s3\.example\.com\|AKIA123\|gizli\|$/m);
});

test('uzak kopya yüklenemezse çıkış kodu 3; yerel yedek yine duruyor', () => {
  const t = setup({ extraEnv: S3 });
  const r = t.run({ FAKE_RCLONE_FAIL: 'copy' });
  assert.equal(r.code, 3);
  assert.match(r.out, /uzak kopya yüklenemedi/);
  assert.match(t.status(), /sunucudaki yedek tamam ama DIŞ KOPYA gitmedi: .*403 Forbidden/); // neden panelde görünür
  assert.ok(!/AKIA123|gizli/.test(r.out + t.status())); // anahtarlar görünmez
  assert.ok(t.files().includes('trlive-2026-11-30.sql.gz'));
  assert.ok(!/ARGS: delete/.test(t.rclone())); // yükleme olmadan eski yedekler silinmez
});

test('Backblaze adresinde bölge yazılmadıysa adresten alınır; başka adreste boş kalır', () => {
  const t = setup({ extraEnv: "BACKUP_REMOTE='https://s3.us-east-005.backblazeb2.com Kova 005a K005b'\n" });
  assert.equal(t.run().code, 0);
  assert.match(t.rclone(), /ENV: .*\|us-east-005$/m);
});

// rclone sunucuda yoksa betik kurar. Oracle Linux'ta apt yoktur: kurulum hiçbir paket yöneticisine dayanmamalı.
function noRclone(goodSum) {
  const t = setup({ extraEnv: S3 });
  const fake = fs.readFileSync(path.join(t.bin, 'rclone'));
  fs.rmSync(path.join(t.bin, 'rclone'));
  fs.mkdirSync(path.join(t.root, 'z/rclone-x'), { recursive: true }); fs.writeFileSync(path.join(t.root, 'z/rclone-x/rclone'), fake);
  const zip = path.join(t.root, 'r.zip');
  assert.equal(spawnSync('python3', ['-c', 'import sys,zipfile; zipfile.ZipFile(sys.argv[1],"w").write(sys.argv[2],"rclone-x/rclone")', zip, path.join(t.root, 'z/rclone-x/rclone')]).status, 0);
  fs.writeFileSync(path.join(t.bin, 'curl'), `#!/bin/bash\nwhile [ $# -gt 0 ]; do [ "$1" = -o ] && cp ${zip} "$2"; shift; done\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(t.bin, 'apt-get'), '#!/bin/sh\nexit 127\n', { mode: 0o755 });
  const sum = spawnSync('sha256sum', [zip], { encoding: 'utf8' }).stdout.slice(0, 64);
  const copy = path.join(t.root, 'backup.sh');
  let body = src.replace('RCLONE_BIN=/usr/local/bin/rclone', `RCLONE_BIN=${t.bin}/rclone`);
  if (goodSum) body = body.replace(/sum=[0-9a-f]{64}/g, `sum=${sum}`);
  fs.writeFileSync(copy, body);
  fs.copyFileSync(path.join(path.dirname(SCRIPT), 'disk.sh'), path.join(t.root, 'disk.sh'));
  return { t, copy };
}
test('rclone yoksa paket yöneticisi olmadan kurulur ve uzak kopya gider', () => {
  const { t, copy } = noRclone(true);
  const r = t.run({}, copy);
  assert.equal(r.code, 0, r.out);
  assert.match(t.rclone(), /ARGS: copyto/);
});
test('indirilen rclone dosyasının özeti tutmazsa kurulmaz; yerel yedek durur, neden panelde yazar', () => {
  const { t, copy } = noRclone(false);
  const r = t.run({}, copy);
  assert.equal(r.code, 3, r.out);
  assert.ok(!fs.existsSync(path.join(t.bin, 'rclone')));
  assert.match(t.status(), /DIŞ KOPYA gitmedi: gönderme aracı \(rclone\) kurulamadı/);
  assert.ok(t.files().includes('trlive-2026-11-30.sql.gz'));
});

test('eksik S3 ayarı uyarı verir (çıkış 3), rclone çağrılmaz; yerel yedek alınır', () => {
  const t = setup({ extraEnv: "BACKUP_REMOTE='https://s3.example.com kova1'\n" });
  const r = t.run();
  assert.equal(r.code, 3);
  assert.match(r.out, /uzak yedek ayarı eksik/);
  assert.equal(t.rclone(), '');
  assert.ok(t.files().includes('trlive-2026-11-30.sql.gz'));
});

test('env_get tek/çift tırnaklı ve tırnaksız değerleri okur, olmayan anahtar için boş döner', () => {
  const f = path.join(os.tmpdir(), `env-${process.pid}`);
  fs.writeFileSync(f, "A='bir'\nB=\"iki\"\nC=uc\nA='son'\n");
  const get = (k) => spawnSync('bash', ['-c', `${helpers}\nenv_get ${k} "${f}"`], { encoding: 'utf8' }).stdout;
  assert.equal(get('A'), 'son'); // son değer geçerli
  assert.equal(get('B'), 'iki');
  assert.equal(get('C'), 'uc');
  assert.equal(get('YOK'), '');
});
