// Test kapısı (deploy/oracle/ci_kapisi.py + update.sh + install.sh): GitHub testlerinin hepsi, TAM O commit için başarılı değilse
// sunucu yeni sürüme geçmez. Gerçek betikler, yerel git deposu ve GitHub API'sini taklit eden yerel bir sunucuyla çalıştırılır.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const ROOT = new URL('../../', import.meta.url).pathname;
const ORACLE = path.join(ROOT, 'deploy/oracle');
const sh = (cmd, args, opts) => new Promise((resolve) => {
  const p = spawn(cmd, args, opts); let out = '';
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  p.on('close', (code) => resolve({ code, out: out.trim() }));
});

const JOBS = { 'backend.yml': ['unit (22)', 'e2e'], 'mobile.yml': ['analyze', 'dependencies'] };
/** Bir commit için GitHub'ın döndüreceği kayıtlar; `edit` tek tek bozar. */
function green(sha, edit = () => {}) {
  const runs = Object.keys(JOBS).map((f, i) => ({
    id: Number.parseInt(sha.slice(0, 7), 16) * 10 + i, path: `.github/workflows/${f}`, event: 'push', head_branch: 'main', head_sha: sha, status: 'completed', conclusion: 'success', run_number: 7,
    jobs: JOBS[f].map((name) => ({ name, head_sha: sha, status: 'completed', conclusion: 'success' })),
  }));
  edit(runs);
  return runs;
}

async function sandbox(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kapi-'));
  const gh = { reply: null, by: {}, seen: [] };
  const server = http.createServer((req, res) => {
    gh.seen.push(req.headers.authorization ?? '');
    if (gh.reply) return gh.reply(req, res);
    const u = new URL(req.url, 'http://x'); const sha = u.searchParams.get('head_sha');
    const job = u.pathname.match(/runs\/(\d+)\/jobs$/);
    const all = Object.values(gh.by).flat();
    const body = job ? { jobs: all.find((r) => String(r.id) === job[1] && r.jobs)?.jobs ?? [] } : { workflow_runs: gh.by[sha] ?? [] };
    res.end(JSON.stringify({ total_count: Object.values(body)[0].length, ...body }));
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  t.after(() => { server.closeAllConnections(); server.close(); fs.rmSync(d, { recursive: true, force: true }); });
  const git = (cwd, ...a) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', ...a], { cwd, encoding: 'utf8' });
    assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`); return r.stdout.trim();
  };
  const work = path.join(d, 'depo'); const origin = path.join(d, 'koken.git'); const root = path.join(d, 'opt'); const src = path.join(root, 'src'); const bin = path.join(d, 'bin');
  for (const x of [path.join(work, 'deploy/oracle'), path.join(root, 'state'), path.join(root, 'backups'), bin]) fs.mkdirSync(x, { recursive: true });
  for (const f of ['disk.sh', 'ci_kapisi.py']) fs.copyFileSync(path.join(ORACLE, f), path.join(work, 'deploy/oracle', f));
  fs.writeFileSync(path.join(work, 'deploy/oracle/install.sh'), 'cp "$TRLIVE_ROOT/src/SURUM" "$TRLIVE_ROOT/calisan"; echo x >> "$TRLIVE_ROOT/kurulum"\n');
  for (const f of ['findmnt', 'journalctl', 'dnf', 'docker']) fs.writeFileSync(path.join(bin, f), '#!/bin/bash\nexit 0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'df'), '#!/bin/bash\necho b; echo "x 0 0 50000000 0% /"\n', { mode: 0o755 });
  git(d, 'init', '-q', '--bare', origin); git(work, 'init', '-q'); git(work, 'remote', 'add', 'origin', origin);
  const push = (name) => { fs.writeFileSync(path.join(work, 'SURUM'), name); git(work, 'add', '-A'); git(work, 'commit', '-qm', name); git(work, 'push', '-q', 'origin', 'HEAD:main'); return git(work, 'rev-parse', 'HEAD'); };
  const st = (f) => path.join(root, 'state', f); const read = (f) => (fs.existsSync(st(f)) ? fs.readFileSync(st(f), 'utf8').trim() : '');
  fs.writeFileSync(path.join(d, 'yedek.sh'), 'exit 0\n'); fs.writeFileSync(st('update'), ''); fs.chmodSync(st('update'), 0o666);
  const env = { PATH: `${bin}:${process.env.PATH}`, HOME: d, TRLIVE_ROOT: root, TRLIVE_RESERVE_SIZE: '4K', TRLIVE_BACKUP_SH: path.join(d, 'yedek.sh'), TRLIVE_HEALTH_CMD: 'true', TRLIVE_HEALTH_SLEEP: '0',
    TRLIVE_GITHUB_API: `http://127.0.0.1:${server.address().port}`, TRLIVE_CI_REPO: 'a/b', TRLIVE_CI_TIMEOUT: '0.5', TRLIVE_CI_SLEEP: '0' };
  const run = async (...args) => { const r = await sh('bash', [path.join(ORACLE, 'update.sh'), ...args], { env }); return { ...r, log: read('update.log') }; };
  const running = () => fs.readFileSync(path.join(root, 'calisan'), 'utf8').trim();
  const a = push('A'); gh.by[a] = green(a);
  git(d, 'clone', '-q', '--depth', '1', `file://${origin}`, src); await run(); assert.equal(running(), 'A'); assert.equal(read('applied'), a);
  return { d, a, gh, git, env, src, root, push, run, running, read, st, head: () => git(src, 'rev-parse', 'HEAD'), installs: () => fs.readFileSync(path.join(root, 'kurulum'), 'utf8').length / 2 };
}

/** Yeni sürüm kurulmadı: çalışan sürüm, klasör ve "applied" eskisi gibi; neden panelde ve kayıtta. */
async function blocked(s, sha, why) {
  const n = s.installs(); const r = await s.run();
  assert.equal(s.running(), 'A'); assert.equal(s.head(), s.a); assert.equal(s.read('applied'), s.a); assert.equal(s.installs(), n, 'kurulum betiği hiç çalışmadı');
  assert.match(s.read('ci-bekliyor'), why); assert.ok(s.read('ci-bekliyor').startsWith(sha)); assert.match(r.log, /KURULMADI/); assert.equal(r.code, 0);
}

test('bütün testleri geçen commit kurulur; kurulan commit denetlenenin aynısıdır', async (t) => {
  const s = await sandbox(t); const b = s.push('B'); s.gh.by[b] = green(b);
  const { log } = await s.run();
  assert.equal(s.running(), 'B', log); assert.equal(s.head(), b); assert.equal(s.read('applied'), b); assert.equal(s.read('ci-ok'), b); assert.match(log, /testler geçti/);
});

test('başarısız / yarım / eksik test: kurulum yok; düzelince kendiliğinden kurulur', async (t) => {
  const s = await sandbox(t); const b = s.push('B'); const set = (e) => { s.gh.by[b] = green(b, e); };
  const cases = [
    ['başarısız iş akışı', (r) => { r[0].conclusion = 'failure'; }, / 11 backend\.yml başarılı değil \(failure\)/],
    ['iptal edilen iş akışı', (r) => { r[1].conclusion = 'cancelled'; }, / 11 mobile\.yml başarılı değil \(cancelled\)/],
    ['zaman aşımına uğrayan iş', (r) => { r[0].jobs[1].conclusion = 'timed_out'; }, / 11 .*e2e başarılı değil/],
    ['atlanan iş', (r) => { r[0].jobs[0].conclusion = 'skipped'; }, / 11 .*unit \(22\) başarılı değil \(skipped\)/],
    ['süren iş akışı', (r) => { r[1].status = 'in_progress'; r[1].conclusion = null; }, / 10 mobile\.yml sürüyor/],
    ['biri düştü, biri sürüyor', (r) => { r[1].status = 'queued'; r[1].conclusion = null; r[0].conclusion = 'failure'; }, / 11 backend\.yml/],
    ['mobil testler hiç başlamamış', (r) => { r.pop(); }, / 10 .*test kaydı yok: mobile\.yml/],
    ['hiç test yok', (r) => { r.length = 0; }, / 10 .*backend\.yml, mobile\.yml/],
    ['uçtan uca test işi yok', (r) => { r[0].jobs.pop(); }, / 11 eksik test: .*"e2e"/],
    ['yalnız çekme isteği testleri var', (r) => { r.forEach((x) => { x.event = 'pull_request'; }); }, / 10 .*test kaydı yok/],
    ['testler başka dalda çalışmış', (r) => { r.forEach((x) => { x.head_branch = 'deneme'; }); }, / 10 .*test kaydı yok/],
    ['panel testi düşmüş', (r) => { r.push({ ...r[0], id: 300, path: '.github/workflows/panel.yml', conclusion: 'failure' }); }, / 11 panel\.yml/],
    ['yeniden çalıştırma düşmüş', (r) => { r.push({ ...r[0], id: 301, run_number: 8, conclusion: 'failure' }); }, / 11 backend\.yml/],
  ];
  for (const [name, edit, why] of cases) { set(edit); await t.test(name, () => blocked(s, b, why)); }
  set((r) => { r.push({ ...r[0], id: 302, run_number: 6, conclusion: 'failure' }, { ...r[0], id: 303, path: '.github/workflows/db_tasi.yml', conclusion: 'failure' }); });
  await s.run(); assert.equal(s.running(), 'B', 'eski koşu ve test olmayan işlem engel değil');
});

test('yanlış commit: başka commit\'in sonucu kabul edilmez', async (t) => {
  const s = await sandbox(t); const b = s.push('B');
  s.gh.by[b] = green(s.a); await blocked(s, b, / 12 GitHub başka bir commit/);
  s.gh.by[b] = green(b, (r) => { r[0].jobs[0].head_sha = s.a; }); await blocked(s, b, / 12 .*başka bir commit/);
  // B'nin testleri geçti ama dal bu arada C'ye ilerledi: C'nin testleri geçmeden hiçbiri kurulmaz.
  s.gh.by[b] = green(b); const c = s.push('C'); await blocked(s, c, / 10 .*test kaydı yok/);
});

test('GitHub erişim hatası: kurulum yok, aynı uyarı 5 dakikada bir yinelenmez, erişim gelince kurulur', async (t) => {
  const s = await sandbox(t); const b = s.push('B'); s.gh.by[b] = green(b);
  const cases = [
    ['403', (q, r) => { r.statusCode = 403; r.end('{}'); }, / 12 .*HTTP 403.*Actions: Read/], ['404', (q, r) => { r.statusCode = 404; r.end('{}'); }, / 12 .*HTTP 404/],
    ['500', (q, r) => { r.statusCode = 500; r.end('{}'); }, / 12 .*HTTP 500/], ['bozuk yanıt', (q, r) => r.end('<html>'), / 12 .*okunamadı/],
    ['beklenmeyen biçim', (q, r) => r.end('{"workflow_runs":[{}],"total_count":1}'), / 12 .*biçimde değil/], ['eksik liste', (q, r) => r.end('{"workflow_runs":[],"total_count":5}'), / 12 .*eksik geldi/],
    ['yanıt yok', () => {}, / 12 .*ulaşılamadı/], ['bağlantı kopuyor', (q) => q.socket.destroy(), / 12 .*ulaşılamadı/],
  ];
  for (const [name, reply, why] of cases) { s.gh.reply = reply; await t.test(name, () => blocked(s, b, why)); }
  s.gh.reply = cases[0][1]; await s.run(); const n = (await s.run()).log.split('HTTP 403').length; assert.equal((await s.run()).log.split('HTTP 403').length, n);
  s.gh.reply = null; await s.run(); assert.equal(s.running(), 'B'); assert.equal(s.read('ci-bekliyor'), '');
});

test('kapı dosyası yok, boş ya da çalışmıyorsa kurulum yok', async (t) => {
  const s = await sandbox(t); const b = s.push('B'); s.gh.by[b] = green(b); const f = path.join(s.src, 'deploy/oracle/ci_kapisi.py');
  fs.writeFileSync(f, ''); await blocked(s, b, / 13 /);
  fs.writeFileSync(f, 'raise SystemError'); await blocked(s, b, / 1 /);
  fs.rmSync(f); await blocked(s, b, / 2 /);
});

test('kapı kapalıyken panelden ayar kaydetmek yalnız ÇALIŞAN sürümü uygular; yarım kalmış geçiş geri alınır', async (t) => {
  const s = await sandbox(t); const b = s.push('B'); s.gh.by[b] = green(b, (r) => { r[0].conclusion = 'failure'; });
  await s.run('--from-panel'); assert.equal(s.running(), 'A'); assert.equal(s.installs(), 2); assert.equal(s.head(), s.a);
  s.git(s.src, 'reset', '-q', '--hard', b); await s.run('--from-panel');   // elle / yarım geçiş: klasörde testi geçmemiş sürüm var
  assert.equal(s.running(), 'A'); assert.equal(s.head(), s.a); assert.equal(s.read('applied'), s.a);
});

test('gizli depo: anahtar gönderilir; anahtar reddedilirse anahtarsız da denenir; anahtar kayda yazılmaz', async (t) => {
  const s = await sandbox(t); const b = s.push('B'); s.gh.by[b] = green(b); fs.writeFileSync(s.st('git-token'), 'github_pat_GIZLI\n');
  s.gh.seen.length = 0; const real = s.gh; let refuse = true;
  s.gh.reply = (q, r) => { if (refuse && q.headers.authorization) { r.statusCode = 401; r.end('{}'); return; } refuse = false; real.reply = null; r.end(JSON.stringify({ total_count: 2, workflow_runs: s.gh.by[b] })); };
  const { log } = await s.run(); assert.equal(s.running(), 'B'); assert.equal(s.gh.seen[0], 'Bearer github_pat_GIZLI'); assert.equal(s.gh.seen[1], '');
  assert.doesNotMatch(log + s.read('ci-bekliyor'), /GIZLI/);
});

test('install.sh elle çalıştırılınca da aynı kural geçerlidir', async (t) => {
  const s = await sandbox(t); const b = s.push('B'); const all = fs.readFileSync(path.join(ORACLE, 'install.sh'), 'utf8');
  const part = all.slice(all.indexOf('# ---------- 2) Kaynak kod'), all.indexOf('# ---------- 3) Güvenlik duvarı'));
  const run = (src) => sh('bash', ['-c', `set -euo pipefail; log() { echo "$*"; }; SRC=${src}; STATE=${s.root}/state; REPO=file://${s.d}/koken.git; BRANCH=main; MODE=install\n${part.replaceAll('"$(printf \'%s\' "$REPO" | sed -E \'s#^https://([^@/]*@)?github\\.com/##; s#\\.git$##\')"', 'a/b')}`], { env: s.env });
  s.gh.by[b] = green(b, (r) => { r[0].conclusion = 'failure'; });
  let r = await run(s.src); assert.equal(r.code, 0, r.out); assert.match(r.out, /yeni sürüm kurulmadı/); assert.equal(s.head(), s.a);
  fs.rmSync(s.st('applied')); r = await run(path.join(s.d, 'yeni')); assert.equal(r.code, 1); assert.match(r.out, /kurulum yapılmadı/);
  r = await run(path.join(s.d, 'yeni')); assert.equal(r.code, 1, 'ikinci deneme kapıyı atlatmaz');
  let n = 0; s.gh.reply = (q, x) => { n += 1; if (n > 2) s.gh.reply = null; x.end(JSON.stringify({ total_count: 2, workflow_runs: green(b, (y) => { if (n < 3) y[1].status = 'queued'; }) })); }; s.gh.by[b] = green(b);
  r = await run(path.join(s.d, 'yeni')); assert.equal(r.code, 0, r.out); assert.match(r.out, /bekleniyor/); assert.equal(s.read('ci-ok'), b);
});

test('kapının beklediği iş adları gerçek iş akışlarıyla uyuşur (uyuşmazsa sunucu hiçbir sürümü kurmaz)', () => {
  const list = spawnSync('python3', ['-c', `import sys,json; sys.path.insert(0,'${ORACLE}'); sys.dont_write_bytecode=True; import ci_kapisi as k; print(json.dumps(k.REQUIRED))`], { encoding: 'utf8' });
  for (const [file, jobs] of Object.entries(JSON.parse(list.stdout))) {
    const y = fs.readFileSync(path.join(ROOT, '.github/workflows', file), 'utf8'); const body = y.slice(y.indexOf('\njobs:'));
    for (const j of jobs) {
      const at = body.match(new RegExp(`\\n  ${j}:\\n([\\s\\S]*?)(?=\\n  \\w|$)`)); assert.ok(at, `${file}: ${j} işi yok`);
      assert.doesNotMatch(at[1], /^ {4}name:/m, `${file}: ${j} işinin görünen adı değişmiş`);
    }
    assert.match(y.slice(0, y.indexOf('\njobs:')), /^ {2}push:/m); assert.match(y, /^ {2}workflow_dispatch:/m);
  }
});
