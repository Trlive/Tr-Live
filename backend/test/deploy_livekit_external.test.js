// Kurulum betiği: ayrı medya sunucusu (LIVEKIT_EXTERNAL_*). Betiğin ilgili bölümü gerçek bash ile çalıştırılır.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const installSh = fs.readFileSync(new URL('../../deploy/oracle/install.sh', import.meta.url), 'utf8');
const block = installSh.slice(installSh.indexOf('# <lk-external>'), installSh.indexOf('# </lk-external>'));
const SECRET = 'S'.repeat(40);

function pick(extra) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lk-ext-'));
  if (extra !== null) fs.writeFileSync(path.join(d, 'extra.env'), extra);
  const body = `set -euo pipefail\nlog(){ echo "LOG:$*" >&2; }\nENVD='${d}'\nDOMAIN='ornek.com'\nLIVEKIT_API_KEY='APIyerel'\nLIVEKIT_API_SECRET='yerelgizli'\n${block}\necho "$LK_EXTERNAL|$LK_PUB_URL|$LK_API_URL|$LK_KEY|$LK_SECRET"`;
  const r = spawnSync('bash', ['-c', body], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return { out: r.stdout.trim(), log: r.stderr };
}
const LOCAL = '0|wss://lk.ornek.com|http://host.docker.internal:7880|APIyerel|yerelgizli';

test('ayar yoksa yerel LiveKit (bugünkü davranış birebir)', () => {
  assert.ok(block.length > 200, 'betikte bölüm bulunamadı');
  assert.equal(pick(null).out, LOCAL);
  assert.equal(pick("A='x'\n").out, LOCAL);
});

test('üç ayar geçerliyse ayrı sunucu: genel adres, yönetim adresi ve anahtarlar ondan', () => {
  const r = pick(`LIVEKIT_EXTERNAL_URL='wss://sfu.ornek.com/'\nLIVEKIT_EXTERNAL_KEY='APIdis'\nLIVEKIT_EXTERNAL_SECRET='${SECRET}'\n`);
  assert.equal(r.out, `1|wss://sfu.ornek.com|https://sfu.ornek.com|APIdis|${SECRET}`);
  assert.doesNotMatch(r.log, new RegExp(SECRET), 'gizli anahtar kayda yazılmaz');
});

test('eksik ya da geçersiz ayar: yerelde kalınır ve uyarı yazılır', () => {
  const bad = [
    `LIVEKIT_EXTERNAL_URL='wss://sfu.ornek.com'\n`,                                                     // anahtar yok
    `LIVEKIT_EXTERNAL_URL='https://sfu.ornek.com'\nLIVEKIT_EXTERNAL_KEY='APIdis'\nLIVEKIT_EXTERNAL_SECRET='${SECRET}'\n`, // wss değil
    `LIVEKIT_EXTERNAL_URL='wss://sfu.ornek.com'\nLIVEKIT_EXTERNAL_KEY='APIdis'\nLIVEKIT_EXTERNAL_SECRET='kisa'\n`,      // kısa gizli
    `LIVEKIT_EXTERNAL_URL='wss://sfu.ornek.com/x;rm'\nLIVEKIT_EXTERNAL_KEY='APIdis'\nLIVEKIT_EXTERNAL_SECRET='${SECRET}'\n`,
  ];
  for (const b of bad) {
    const r = pick(b);
    assert.equal(r.out, LOCAL, b);
    assert.match(r.log, /UYARI: LIVEKIT_EXTERNAL_/);
  }
});

test('ayrı sunucuda yerel LiveKit durdurulur, TURN ve yeniden başlatmalar atlanır', () => {
  assert.match(installSh, /^LIVEKIT_URL='\$\{LK_PUB_URL\}'$/m);
  assert.match(installSh, /^LIVEKIT_API_SECRET='\$\{LK_SECRET\}'$/m);
  assert.match(installSh, /if \[ "\$LK_EXTERNAL" = 1 \]; then\n\s+\$COMPOSE stop livekit/);
  assert.match(installSh, /\[ "\$LK_EXTERNAL" = 1 \] && TURN_ON=0/);
  assert.match(installSh, /if \[ "\$LK_EXTERNAL" = 0 \] && \[ -n "\$LK_OLD" \]/);
});
