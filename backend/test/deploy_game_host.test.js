// Kurulum betiği: ayrı oyun adresinin seçimi (v2.174.0). Betiğin ilgili bölümü gerçek bash ile çalıştırılır.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const installSh = fs.readFileSync(new URL('../../deploy/oracle/install.sh', import.meta.url), 'utf8');
const block = installSh.slice(installSh.indexOf('# <game-host>'), installSh.indexOf('# </game-host>'));

function pick(extra, { sslip = '1-2-3-4.sslip.io', domain = '1-2-3-4.sslip.io' } = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'game-host-'));
  if (extra !== null) fs.writeFileSync(path.join(d, 'extra.env'), extra);
  const body = `set -euo pipefail\nlog(){ echo "LOG:$*" >&2; }\nENVD='${d}'\nSSLIP='${sslip}'\nDOMAIN='${domain}'\n${block}\necho "$GAME_HOST|$GAME_BASE_URL"`;
  const r = spawnSync('bash', ['-c', body], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

test('oyun adresi varsayılan olarak oyun.<sslip>', () => {
  assert.ok(block.length > 100, 'betikte oyun adresi bölümü bulunamadı');
  assert.equal(pick(null), 'oyun.1-2-3-4.sslip.io|https://oyun.1-2-3-4.sslip.io');
  assert.equal(pick("A='x'\n"), 'oyun.1-2-3-4.sslip.io|https://oyun.1-2-3-4.sslip.io');
  // Kendi alan adı olsa da varsayılan sslip altındadır: oyun.<alan> için DNS kaydı olmayabilir.
  assert.equal(pick(null, { domain: 'trlive.com' }), 'oyun.1-2-3-4.sslip.io|https://oyun.1-2-3-4.sslip.io');
});

test('GAME_DOMAIN ile değiştirilir, off ile kapanır, geçersiz değer varsayılana döner', () => {
  assert.equal(pick("GAME_DOMAIN='Oyun.Trlive.com'\n"), 'oyun.trlive.com|https://oyun.trlive.com');
  assert.equal(pick('GAME_DOMAIN=off\n'), '|');
  assert.equal(pick("GAME_DOMAIN='0'\n"), '|');
  for (const bad of ["GAME_DOMAIN='https://x.com/a'\n", "GAME_DOMAIN='-x.com'\n", "GAME_DOMAIN='1-2-3-4.sslip.io'\n", "GAME_DOMAIN='x'\n"]) {
    assert.equal(pick(bad), 'oyun.1-2-3-4.sslip.io|https://oyun.1-2-3-4.sslip.io', bad);
  }
  // Ana alan adıyla aynı olamaz (oyunlar panelle aynı kökende kalırdı).
  assert.equal(pick("GAME_DOMAIN='trlive.com'\n", { domain: 'trlive.com' }), 'oyun.1-2-3-4.sslip.io|https://oyun.1-2-3-4.sslip.io');
});

test('Caddy oyun bloğu yalnız oyun yollarını uygulamaya geçirir', () => {
  const i = installSh.indexOf('$GAME_HOST {');
  assert.ok(i > 0);
  const caddy = installSh.slice(i, installSh.indexOf('\nEOF', i));
  assert.match(caddy, /@game path \/g\/\* \/games\/\* \/api\/activity-play\/\*/);
  assert.match(caddy, /handle \{\s*respond 404\s*\}/);
  assert.doesNotMatch(caddy, /8090|8091|\/yonetim|\/panel/);
  assert.match(installSh, /^GAME_BASE_URL='\$\{GAME_BASE_URL\}'$/m);
});
