// Sunucu kurulumu (deploy/oracle/install.sh): gerçek betik, bomboş sahte bir makinede sonuna kadar çalıştırılır.
// Docker, systemd ve paket komutları sahtedir; betiğin sistem yolları geçici klasöre çevrilir (gerçek makineye yazılmaz).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const DIR = new URL('../../deploy/oracle/', import.meta.url).pathname;

function machine(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kurulum-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  for (const p of ['stubs', 'etc/apt/apt.conf.d', 'etc/systemd/system', 'etc/sysctl.d', 'etc/selinux', 'depo/deploy/oracle']) {
    fs.mkdirSync(path.join(d, p), { recursive: true });
  }
  fs.writeFileSync(path.join(d, 'etc/fstab'), '');

  // Betiğin kopyası: sistem yolları geçici klasöre.
  let sh = fs.readFileSync(path.join(DIR, 'install.sh'), 'utf8');
  const swap = (from, to) => { assert.ok(sh.includes(from), `install.sh içinde yok: ${from}`); sh = sh.replaceAll(from, to); };
  swap('ROOT=/opt/trlive', `ROOT=${d}/opt`);
  swap('export PATH=/usr/local/sbin', `export PATH=${d}/stubs:/usr/local/sbin`);
  swap('/dev/console', `${d}/console`);
  swap('/swapfile', `${d}/swapfile`);
  for (const e of ['apt/apt.conf.d', 'fstab', 'systemd/system', 'sysctl.d', 'selinux']) swap(`/etc/${e}`, `${d}/etc/${e}`);
  const left = sh.split('\n').filter((l) => !/^\s*#/.test(l) && /(^|[\s"'=>])\/(opt|swapfile|etc\/(?!caddy))/.test(l));
  assert.deepEqual(left, [], 'gerçek sistem yoluna yazan satır kaldı');
  const script = path.join(d, 'install.sh');
  fs.writeFileSync(script, sh);

  const stub = (name, body) => fs.writeFileSync(path.join(d, 'stubs', name), `#!/bin/bash\necho "${name} $*" >> '${d}/calls'\n${body}\n`, { mode: 0o755 });
  for (const n of ['docker', 'systemctl', 'apt-get', 'mkswap', 'swapon', 'sysctl', 'sleep']) stub(n, 'exit 0');
  for (const n of ['findmnt', 'journalctl', 'dnf']) stub(n, 'exit 0');   // disk.sh testi çalıştıran makinenin diskine dokunmasın
  stub('fallocate', 'touch "${@: -1}"');
  stub('fuser', 'exit 1');
  stub('id', 'echo 0');
  stub('curl', 'case "$*" in *ipify*) echo 203.0.113.7 ;; esac');

  // Kod deposu: güvenlik duvarı ve sahip eşitlemesi sahte.
  for (const f of ['firewall.sh', 'finance_owners.sh']) fs.writeFileSync(path.join(d, 'depo/deploy/oracle', f), 'exit 0\n');
  fs.copyFileSync(path.join(DIR, 'disk.sh'), path.join(d, 'depo/deploy/oracle/disk.sh'));
  fs.writeFileSync(path.join(d, 'depo/deploy/oracle/ci_kapisi.py'), "print('bütün testler başarılı')\n");   // kapının kendisi: deploy_ci_gate.test.js
  const git = (cwd, ...a) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', ...a], { cwd, encoding: 'utf8' });
    assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const depo = path.join(d, 'depo');
  git(depo, 'init', '-q'); git(depo, 'add', '-A'); git(depo, 'commit', '-qm', 'ilk'); git(depo, 'branch', '-M', 'main');

  const run = (args = [], env = {}) => {
    fs.writeFileSync(path.join(d, 'calls'), '');
    const r = spawnSync('bash', [script, ...args], { encoding: 'utf8', timeout: 60_000, env: { PATH: process.env.PATH, HOME: d, PANEL_PASSWORD: 'DenemeSifre123', ...env } });
    return { code: r.status, out: r.stdout + r.stderr, calls: fs.readFileSync(path.join(d, 'calls'), 'utf8') };
  };
  return {
    run, git, stub, repo: `file://${depo}`, src: path.join(d, 'opt/src'),
    read: (f) => fs.readFileSync(path.join(d, f), 'utf8'),
    has: (f) => fs.existsSync(path.join(d, f)),
  };
}

test('bomboş makinede kurulum sonuna kadar gider; ikinci çalıştırma sırları ve sesi bozmaz', (t) => {
  const m = machine(t);
  const first = m.run([], { TRLIVE_REPO: m.repo });
  assert.equal(first.code, 0, first.out);
  assert.match(m.read('opt/env/livekit.yaml'), /node_ip: 203\.0\.113\.7/);
  assert.match(first.calls, /docker compose .*up -d --build/);
  assert.match(m.read('opt/state/installed'), / ok 203-0-113-7\.sslip\.io/);
  for (const u of ['trlive-update.timer', 'trlive-backup.timer', 'trlive-firewall.service']) assert.ok(m.has(`etc/systemd/system/${u}`), u);

  const secrets = m.read('opt/env/secrets.env');
  const again = m.run(['--apply'], { TRLIVE_REPO: m.repo });
  assert.equal(again.code, 0, again.out);
  assert.equal(m.read('opt/env/secrets.env'), secrets, 'sırlar korunur');
  assert.doesNotMatch(again.calls, /restart livekit/, 'ayar değişmediyse ses sunucusu yeniden başlamaz');

  // Yalnız hediye paketi gelen sürümde imaj değişmez: ayar değişmezse uygulama sunucusu yeniden açılmaz ve paket kurulmaz.
  assert.match(m.read('opt/env/stack.env'), /^GIFT_PACK_REV=''$/m);
  fs.mkdirSync(path.join(m.src, 'hediyeler/hazir/pack30'), { recursive: true }); fs.writeFileSync(path.join(m.src, 'hediyeler/hazir/pack30/g_mic.mp4'), 'x');
  m.git(m.src, 'add', '-A'); m.git(m.src, 'commit', '-qm', 'paket');
  assert.equal(m.run(['--apply'], { TRLIVE_REPO: m.repo }).code, 0);
  assert.match(m.read('opt/env/stack.env'), /^GIFT_PACK_REV='[0-9a-f]{40}'$/m);

  const files = ['secrets.env', 'extra.env', 'stack.env', 'compose.env', 'gates.env', 'livekit.yaml', 'Caddyfile'];
  const before = files.map((f) => m.read(`opt/env/${f}`));
  m.stub('df', 'echo baslik; echo "x 0 0 1000 100% /"');
  const full = m.run(['--apply'], { TRLIVE_REPO: m.repo });
  assert.equal(full.code, 1); assert.match(full.out, /disk dolu; ayarlara dokunulmadı/);
  assert.deepEqual(files.map((f) => m.read(`opt/env/${f}`)), before, 'disk doluyken hiçbir ayar dosyasına yazılmaz');
  assert.doesNotMatch(full.calls, /compose .*up/);
});

test('eski GitHub adıyla kurulmuş sunucu bugünkü adrese geçer; elle verilen başka adrese dokunulmaz', (t) => {
  const m = machine(t);
  assert.equal(m.run([], { TRLIVE_REPO: m.repo }).code, 0);
  assert.equal(m.run(['--apply']).code, 0);
  assert.equal(m.git(m.src, 'remote', 'get-url', 'origin'), m.repo);
  m.git(m.src, 'remote', 'set-url', 'origin', 'https://github.com/Merdo2134/Tr-Live.git');
  assert.equal(m.run(['--apply']).code, 0);
  assert.equal(m.git(m.src, 'remote', 'get-url', 'origin'), 'https://github.com/Trlive/Tr-Live.git');
});
