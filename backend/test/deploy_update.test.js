// Otomatik güncelleme (deploy/oracle/update.sh): gerçek betik, sahte sunucu klasörü ve yerel git deposuyla çalıştırılır.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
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
  fs.copyFileSync(path.join(path.dirname(SCRIPT), 'disk.sh'), path.join(work, 'deploy/oracle/disk.sh'));
  git(d, 'init', '-q', '--bare', origin); git(work, 'init', '-q'); git(work, 'remote', 'add', 'origin', origin);
  const push = (name, big = 0) => {
    fs.writeFileSync(path.join(work, 'SURUM'), name);
    fs.rmSync(path.join(work, 'buyuk.bin'), { force: true });
    if (big) fs.writeFileSync(path.join(work, 'buyuk.bin'), crypto.randomBytes(big));
    git(work, 'add', '-A'); git(work, 'commit', '-qm', name); git(work, 'push', '-q', 'origin', 'HEAD:main');
    return git(work, 'rev-parse', 'HEAD');
  };
  const st = (f) => path.join(root, 'state', f);
  // Sahte df ve docker: boş alan "bos-kb" dosyasından okunur (her yedek dosyası 1 GB sayılır); docker komutları kaydedilir.
  const bin = path.join(d, 'bin'); fs.mkdirSync(bin); fs.mkdirSync(path.join(root, 'backups'));
  fs.writeFileSync(path.join(bin, 'df'), `#!/bin/bash
echo baslik; echo "x 0 0 $(( $(cat ${d}/bos-kb) - $(ls ${root}/backups | wc -l) * 1048576 )) 0% /"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'docker'), `#!/bin/bash
echo "$*" >> ${d}/docker.log
[ "$1" = ps ] && { cd ${d}; ls durdu-* 2>/dev/null | cut -d- -f2-; }
[ "$1" = start ] && rm -f "${d}/durdu-$2"; exit 0\n`, { mode: 0o755 });
  const free = (gb) => fs.writeFileSync(path.join(d, 'bos-kb'), String(Math.round(gb * 1048576))); free(50);
  fs.writeFileSync(st('update'), ''); fs.chmodSync(st('update'), 0o666);   // systemctl hiç çağrılmasın
  const run = ({ backup = 'true', args = [], env = {} } = {}) => {
    fs.writeFileSync(path.join(d, 'yedek.sh'), `${backup}\n`);
    const r = spawnSync('bash', [SCRIPT, ...args], { encoding: 'utf8', env: {
      PATH: `${bin}:${process.env.PATH}`, HOME: d, TRLIVE_ROOT: root, TRLIVE_RESERVE_SIZE: '4K', TRLIVE_BACKUP_SH: path.join(d, 'yedek.sh'),
      TRLIVE_HEALTH_CMD: '! grep -q BOZUK "$ROOT/calisan"', TRLIVE_HEALTH_SLEEP: '0', ...env,
    } });
    return { code: r.status, log: fs.readFileSync(st('update.log'), 'utf8') };
  };
  return {
    d, root, push, run, st, free,
    docker: () => (fs.existsSync(path.join(d, 'docker.log')) ? fs.readFileSync(path.join(d, 'docker.log'), 'utf8') : ''),
    stop: (name) => fs.writeFileSync(path.join(d, `durdu-trlive-${name}-1`), ''),
    backups: () => fs.readdirSync(path.join(root, 'backups')).sort(),
    addBackup: (name, i) => { const f = path.join(root, 'backups', name); const t = new Date(Date.UTC(2026, 10, 1, 0, i)); fs.writeFileSync(f, 'x'); fs.utimesSync(f, t, t); },
    objects: () => spawnSync('find', [path.join(root, 'src/.git/objects'), '-name', 'tmp_*'], { encoding: 'utf8' }).stdout.trim(),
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
    c('diske sığmayan sürüm indirilmez, artığı silinir, 5 dakikada bir baştan denenmez; küçük düzeltme sonra kurulur', (x) => {
      const s = sandbox(x); s.first();
      const big = s.push('B', 3e6); const env = { TRLIVE_FETCH_MAX_KB: '1024' };
      assert.match(s.run({ env }).log, /diske sığmayacak kadar büyük/);
      assert.equal(s.running(), 'A'); assert.equal(s.objects(), ''); assert.equal(s.read('too-big'), big);
      assert.equal(s.run({ env }).log.split('diske sığmayacak').length, 2, 'aynı sürüm yeniden indirilmedi');
      const c2 = s.push('C'); s.run({ env });
      assert.equal(s.running(), 'C'); assert.equal(s.read('applied'), c2); assert.equal(s.read('too-big'), '');
    }),
    c('yarım kalmış indirme ve yarım açılmış sürüm dosyaları disk azken silinir', (x) => {
      const s = sandbox(x); s.first();
      fs.writeFileSync(path.join(s.root, 'src/.git/objects/pack/tmp_pack_abc'), 'yarım'); fs.writeFileSync(path.join(s.root, 'src/yarim.mp4'), 'yarım');
      s.run(); assert.equal(s.objects(), ''); assert.ok(fs.existsSync(path.join(s.root, 'src/yarim.mp4')), 'yer varken kod klasörüne dokunulmaz');
      s.free(2); s.run(); assert.ok(!fs.existsSync(path.join(s.root, 'src/yarim.mp4')));
    }),
    c('disk azsa önce Docker artıkları, sonra en eski yedekler silinir; yer açılınca durur', (x) => {
      const s = sandbox(x); s.first();
      for (let i = 0; i < 7; i += 1) { s.addBackup(`trlive-2026-11-0${i + 1}.sql.gz`, i); s.addBackup(`trlive-2026-11-0${i + 1}-pre-abc${i}.sql.gz`, i); }
      s.addBackup('trlive-finkeys.enc', 0);
      s.run(); assert.equal(s.backups().length, 15); assert.doesNotMatch(s.docker(), /prune/);
      s.free(15); s.run();      // 15 dosya: 0 GB boş → 3 GB açılana kadar en eski sürüm öncesi yedekler
      assert.match(s.docker(), /builder prune -af[\s\S]*image prune -af/);
      assert.deepEqual(s.backups().filter((f) => f.includes('-pre-')).length, 4); assert.equal(s.backups().filter((f) => /\d\.sql\.gz$/.test(f) && !f.includes('-pre-')).length, 7);
      s.free(1); s.run();       // hiç yetmiyor: en yeni 2 sürüm öncesi + 3 günlük yedek ve anahtar yedeği yine kalır
      assert.deepEqual(s.backups(), ['trlive-2026-11-05.sql.gz', 'trlive-2026-11-06-pre-abc5.sql.gz', 'trlive-2026-11-06.sql.gz', 'trlive-2026-11-07-pre-abc6.sql.gz', 'trlive-2026-11-07.sql.gz', 'trlive-finkeys.enc']);
    }),
    c('disk dolunca acil alan bırakılır; yer açılınca duran servisler başlar (LiveKit ve aktarma sırasında uygulama hariç)', (x) => {
      const s = sandbox(x); s.first(); const reserve = path.join(s.root, 'acil-alan');
      assert.ok(fs.existsSync(reserve), 'yer bolken ayrılır');
      s.stop('postgres'); s.stop('livekit');
      s.free(0.2); s.run(); assert.ok(!fs.existsSync(reserve)); assert.doesNotMatch(s.docker(), /^start/m, 'yer açılmadan başlatılmaz');
      s.free(4); const lock = spawnSync('flock', [s.st('import.lock'), 'bash', '-c', `TRLIVE_ROOT=${s.root} PATH=${s.d}/bin:$PATH bash ${s.root}/src/deploy/oracle/disk.sh`]);
      assert.equal(lock.status, 0); assert.doesNotMatch(s.docker(), /^start/m, 'aktarma sürerken başlatılmaz');
      const { log } = s.run(); assert.match(s.docker(), /^start trlive-postgres-1$/m); assert.match(log, /yeniden başlatıldı: trlive-postgres-1/);
      assert.doesNotMatch(s.docker(), /start .*livekit/);
      const n = s.docker().split('start trlive').length; s.run(); assert.equal(s.docker().split('start trlive').length, n, 'çalışan servise dokunulmaz');
    }),
  ]);
});
