// Ses sunucusunun makine ayarları: UDP tamponu (LiveKit başlamadan) ve işlemci önceliği. Betik bölümleri gerçek bash ile çalışır.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const read = (f) => fs.readFileSync(new URL(`../../deploy/${f}`, import.meta.url), 'utf8');
const block = (s, name) => s.slice(s.indexOf(`# <${name}>`), s.indexOf(`# </${name}>`));
const SCRIPTS = ['oracle/install.sh', 'livekit-sfu/kur.sh'];

/** Bölümü sahte sysctl ile çalıştırır: rmem = makinedeki değer, fail = ayar reddedilir. */
function run(body, { rmem, fail = false }) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'udp-'));
  fs.writeFileSync(path.join(d, 'sysctl'), `#!/bin/sh\necho "$@" >> '${d}/calls'\n[ "$1" = -n ] && { ${rmem === null ? 'exit 1' : `echo ${rmem}; exit 0`}; }\nexit ${fail ? 1 : 0}\n`, { mode: 0o755 });
  const conf = path.join(d, '99.conf');
  const r = spawnSync('bash', ['-c', `set -euo pipefail\nlog(){ echo "LOG:$*"; }\nSYSCTL_CONF='${conf}'\n${body}\necho devam`],
    { encoding: 'utf8', env: { ...process.env, PATH: `${d}:${process.env.PATH}` } });
  return { out: r.stdout, code: r.status, conf: fs.existsSync(conf) ? fs.readFileSync(conf, 'utf8') : null, calls: fs.readFileSync(path.join(d, 'calls'), 'utf8'), path: conf };
}

test('küçük tampon büyütülür ve kalıcı yazılır; yeterliyse dokunulmaz; hata kurulumu durdurmaz', () => {
  for (const f of SCRIPTS) {
    const b = block(read(f), 'udp-buffer');
    assert.ok(b.length > 200, `${f}: bölüm yok`);
    const small = run(b, { rmem: 212992 });
    assert.equal(small.code, 0);
    assert.equal(small.conf, 'net.core.rmem_max=5000000\nnet.core.wmem_max=5000000\n');
    assert.ok(small.calls.includes(`-q -p ${small.path}`), 'yeniden başlatmadan uygulanır');
    assert.equal(run(b, { rmem: 16777216 }).conf, null, 'daha büyük ayar küçültülmez');
    assert.ok(run(b, { rmem: null }).conf, 'değer okunamazsa da yazılır');
    const bad = run(b, { rmem: 212992, fail: true });
    assert.match(bad.out, /LOG:UYARI: ses tamponu[^]*devam/);
    assert.equal(bad.code, 0);
  }
});

test('tampon, LiveKit başlatılmadan önce ayarlanır (soket açılırken okunur)', () => {
  const up = { 'oracle/install.sh': '$COMPOSE up -d --build', 'livekit-sfu/kur.sh': 'docker compose -f compose.yml up -d' };
  for (const f of SCRIPTS) {
    const s = read(f);
    assert.ok(s.indexOf('# </udp-buffer>') > 0 && s.indexOf('# </udp-buffer>') < s.indexOf(up[f]), f);
  }
});

test('işlemci önceliği: yalnız ses sunucusunda, iki kurulumda aynı', () => {
  for (const f of ['oracle/compose.yml', 'livekit-sfu/compose.yml']) {
    const s = read(f);
    assert.equal((s.match(/^\s+cpu_shares: 16384\b/gm) ?? []).length, 1, f);
    const lk = s.slice(s.indexOf('\n  livekit:'));
    assert.ok(lk.indexOf('cpu_shares') > 0 && lk.indexOf('cpu_shares') < lk.indexOf('\n  caddy:'), f);
  }
});

test('sunucu testi: tampon boyutu ve düşen paket sayısı doğru okunur', () => {
  const b = block(read('oracle/diag.sh'), 'udp-diag');
  const diag = (ss) => spawnSync('bash', ['-c', `set -uo pipefail\nok(){ echo "OK $*"; }\nbad(){ echo "KOTU $*"; }\nss(){ printf '%s' '${ss}'; }\n${b}`], { encoding: 'utf8' }).stdout;
  const line = (rb, d) => `UNCONN 0 0 10.0.0.4:7882 0.0.0.0:*\n\t skmem:(r0,rb${rb},t0,tb425984,f4096,w0,o0,bl0,d${d})\n`;
  assert.equal(diag(line(10000000, 0)), 'OK Ses tamponu yeterli (9765 KB)\nOK Sunucuda düşen ses paketi yok\n');
  const bad = diag(line(10000000, 7) + line(425984, 5)); // iki ağ arayüzü: en küçük tampon, toplam kayıp
  assert.match(bad, /KOTU Ses tamponu küçük \(416 KB\)/);
  assert.match(bad, /KOTU Sunucuda düşen ses\/görüntü paketi: 12 /);
  assert.equal(diag(''), '', 'LiveKit kapalıyken ya da ayrı sunucudayken satır yazılmaz');
});
