// Otomatik güncelleme (deploy/oracle/update.sh): gerçek betik, sahte sunucu klasörü ve yerel git deposuyla çalıştırılır.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const SCRIPT = new URL('../../deploy/oracle/update.sh', import.meta.url).pathname;
const OLD = () => { const t = new Date(Date.now() - 4 * 3600e3); return [t, t]; };

// Sahte kurulum: depodaki SURUM dosyasını "çalışan sürüm" yapar. Sürüm adında BOZUK geçiyorsa sağlık kontrolü geçmez;
// kök klasörde "ag-yok" varsa kurulum (indirme/derleme) hata verir ve çalışan sürüm değişmez.
const INSTALL = `#!/bin/bash
[ -e "$TRLIVE_ROOT/ag-yok" ] && [ "$(cat "$TRLIVE_ROOT/src/SURUM")" = "$(cat "$TRLIVE_ROOT/ag-yok")" ] && exit 1
cp "$TRLIVE_ROOT/src/SURUM" "$TRLIVE_ROOT/calisan"
`;

function sandbox(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'gunc-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const git = (cwd, ...a) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', ...a], { cwd, encoding: 'utf8' });
    assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const work = path.join(d, 'depo'); const origin = path.join(d, 'koken.git'); const root = path.join(d, 'opt');
  fs.mkdirSync(path.join(work, 'deploy/oracle'), { recursive: true });
  fs.mkdirSync(path.join(root, 'state'), { recursive: true });
  fs.writeFileSync(path.join(work, 'deploy/oracle/install.sh'), INSTALL);
  git(d, 'init', '-q', '--bare', origin); git(work, 'init', '-q'); git(work, 'remote', 'add', 'origin', origin);
  const push = (name) => {
    fs.writeFileSync(path.join(work, 'SURUM'), name);
    git(work, 'add', '-A'); git(work, 'commit', '-qm', name); git(work, 'push', '-q', 'origin', 'HEAD:main');
    return git(work, 'rev-parse', 'HEAD');
  };
  const st = (f) => path.join(root, 'state', f);
  fs.writeFileSync(st('update'), ''); fs.chmodSync(st('update'), 0o666);   // systemctl hiç çağrılmasın
  const run = ({ backup = 'true', args = [] } = {}) => {
    fs.writeFileSync(path.join(d, 'yedek.sh'), `${backup}\n`);
    const r = spawnSync('bash', [SCRIPT, ...args], { encoding: 'utf8', env: {
      PATH: process.env.PATH, HOME: d, TRLIVE_ROOT: root, TRLIVE_BACKUP_SH: path.join(d, 'yedek.sh'),
      TRLIVE_HEALTH_CMD: '! grep -q BOZUK "$ROOT/calisan"', TRLIVE_HEALTH_SLEEP: '0',
    } });
    return { code: r.status, log: fs.readFileSync(st('update.log'), 'utf8') };
  };
  return {
    d, root, push, run, st,
    first: () => { const a = push('A'); git(d, 'clone', '-q', '--depth', '1', `file://${origin}`, path.join(root, 'src')); run(); assert.equal(running(), 'A'); return a; },
    running: () => running(),
    read: (f) => (fs.existsSync(st(f)) ? fs.readFileSync(st(f), 'utf8').trim() : ''),
    age: (f) => fs.utimesSync(st(f), ...OLD()),
    offline: (name) => { if (name) fs.writeFileSync(path.join(root, 'ag-yok'), name); else fs.rmSync(path.join(root, 'ag-yok')); },
  };
  function running() { return fs.readFileSync(path.join(root, 'calisan'), 'utf8').trim(); }
}

test('güncelleme betiği', { concurrency: true }, async (t) => {
  const c = (name, fn) => t.test(name, fn);
  await Promise.all([
    c('sağlıklı sürüm kurulur; sağlıksız sürümden önceki sürüme dönülür ve aynı sürüm yeniden kurulmaz', (x) => {
      const s = sandbox(x); s.first();
      const b = s.push('B'); s.run();
      assert.equal(s.running(), 'B'); assert.equal(s.read('applied'), b);
      const bad = s.push('C BOZUK'); s.run();
      assert.equal(s.running(), 'B'); assert.equal(s.read('applied'), b); assert.equal(s.read('bad-commit'), bad);
      s.run(); assert.equal(s.running(), 'B');
      const d = s.push('D'); s.run();
      assert.equal(s.running(), 'D'); assert.equal(s.read('applied'), d); assert.equal(s.read('bad-commit'), '');
    }),
    c('ilk deneme yarım kaldıysa (yedek alınamadı) sağlıksız sürüm yine geri alınır', (x) => {
      const s = sandbox(x); const a = s.first();
      s.push('B BOZUK'); assert.equal(s.run({ backup: 'exit 1' }).code, 1);
      assert.equal(s.running(), 'A');
      s.age('apply-attempt'); s.run();
      assert.equal(s.running(), 'A'); assert.equal(s.read('applied'), a);
    }),
    c('hiç çalışmamış sürüm "son çalışan" sayılmaz', (x) => {
      const s = sandbox(x); const a = s.first();
      s.push('B HİÇ DENENMEDİ'); s.run({ backup: 'exit 1' });
      s.push('C BOZUK'); s.run();
      assert.equal(s.running(), 'A'); assert.equal(s.read('applied'), a);
    }),
    c('geçici kurulum hatası 3 saat sonra yeniden denenir; sağlıksız sürüm denenmez', (x) => {
      const s = sandbox(x); s.first();
      s.push('B'); s.offline('B'); s.run();
      assert.equal(s.running(), 'A');
      s.offline(null); s.run();
      assert.equal(s.running(), 'A', '3 saat dolmadan denenmez');
      s.age('bad-commit.gecici'); s.run();
      assert.equal(s.running(), 'B'); assert.equal(s.read('bad-commit'), '');
      const bad = s.push('C BOZUK'); s.run();
      assert.ok(!fs.existsSync(s.st('bad-commit.gecici')));
      s.age('bad-commit'); s.run();
      assert.equal(s.running(), 'B'); assert.equal(s.read('bad-commit'), bad);
    }),
    c('otomatik geri dönüşten sonra panelden ayar kaydetmek bozuk sürümü geri getirmez', (x) => {
      const s = sandbox(x); s.first();
      const bad = s.push('B BOZUK'); s.run();
      s.run({ args: ['--from-panel'] });
      assert.equal(s.read('bad-commit'), bad);
      const before = s.run().log.split('Otomatik geri dönüş: ').length;
      assert.equal(before, 2, 'bozuk sürüm yalnız bir kez denendi'); assert.equal(s.running(), 'A');
    }),
    c('geri dönüş de olmazsa 20 dakikada bir yeniden denenir', (x) => {
      const s = sandbox(x); const a = s.first();
      s.push('B BOZUK'); s.offline('A'); s.run();
      assert.equal(s.running(), 'B BOZUK'); assert.match(s.read('update.log'), /KRİTİK/);
      s.offline(null); s.run();
      assert.equal(s.running(), 'B BOZUK', '20 dakika dolmadan denenmez');
      s.age('apply-attempt'); s.run();
      assert.equal(s.running(), 'A'); assert.equal(s.read('applied'), a);
    }),
  ]);
});
