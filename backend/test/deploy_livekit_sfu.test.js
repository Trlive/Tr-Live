// Ayrı medya sunucusu kurulum betiği (deploy/livekit-sfu/kur.sh) — deneme kipinde (SFU_DRY_RUN=1) gerçek bash ile çalıştırılır.
// Docker'a / güvenlik duvarına dokunmaz; yalnız üretilen ayar dosyalarını denetler.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const KUR = new URL('../../deploy/livekit-sfu/kur.sh', import.meta.url).pathname;
const installSh = fs.readFileSync(new URL('../../deploy/oracle/install.sh', import.meta.url), 'utf8');
const hasOpenssl = spawnSync('openssl', ['version']).status === 0;

function run(env, root = fs.mkdtempSync(path.join(os.tmpdir(), 'sfu-'))) {
  const r = spawnSync('bash', [KUR], { encoding: 'utf8', env: { PATH: process.env.PATH, SFU_ROOT: root, SFU_DRY_RUN: '1', ...env } });
  return { ...r, root, yaml: () => fs.readFileSync(path.join(root, 'livekit.yaml'), 'utf8'), keys: () => fs.readFileSync(path.join(root, 'keys.env'), 'utf8') };
}
const BASE = { SFU_DOMAIN: 'sfu.ornek.com', MAIN_DOMAIN: 'ornek.com' };

test('ayar: tek UDP port, olaylar ana sunucuya, anahtar ana sunucunun kabul ettiği biçimde', { skip: !hasOpenssl }, () => {
  const r = run(BASE);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const y = r.yaml();
  assert.match(y, /udp_port: 7882/);
  assert.match(y, /bind_addresses: \["127\.0\.0\.1"\]/);
  assert.match(y, /- https:\/\/ornek\.com\/livekit\/webhook/);
  assert.match(y, /use_external_ip: true/);
  assert.doesNotMatch(y, /^redis:|^turn:/m);
  const key = /LK_KEY='([^']+)'/.exec(r.keys())[1];
  const secret = /LK_SECRET='([^']+)'/.exec(r.keys())[1];
  assert.match(key, /^[A-Za-z0-9_-]{3,64}$/);
  assert.match(secret, /^[A-Za-z0-9_-]{32,128}$/, 'install.sh LIVEKIT_EXTERNAL_SECRET kuralını karşılar');
  assert.ok(installSh.includes('[[ $LK_EXT_SECRET =~ ^[A-Za-z0-9_-]{32,128}$ ]]'));
  assert.equal(fs.statSync(path.join(r.root, 'keys.env')).mode & 0o077, 0, 'anahtar dosyası yalnız sahibine açık');
  assert.equal(fs.statSync(path.join(r.root, 'livekit.yaml')).mode & 0o077, 0);
  assert.equal(fs.readFileSync(path.join(r.root, 'Caddyfile'), 'utf8'), 'sfu.ornek.com {\n  reverse_proxy 127.0.0.1:7880\n}\n');
});

test('yeniden çalıştırma anahtarı değiştirmez (ana sunucudaki ayar geçerli kalır)', { skip: !hasOpenssl }, () => {
  const a = run(BASE);
  const k1 = a.keys();
  const b = run({ ...BASE, NODE_IP: '10.1.2.3' }, a.root);
  assert.equal(b.status, 0, b.stderr);
  assert.equal(b.keys(), k1);
  assert.match(b.yaml(), /node_ip: 10\.1\.2\.3\n\s+use_external_ip: false/);
});

test('Redis (çok düğüm) ve TURN blokları', { skip: !hasOpenssl }, () => {
  const r = run({ ...BASE, REDIS_URL: 'redis://:gizli@10.0.0.5:6379', TURN_DOMAIN: 'TURN.ornek.com' });
  assert.equal(r.status, 0, r.stderr);
  const y = r.yaml();
  assert.match(y, /redis:\n  address: 10\.0\.0\.5:6379\n  password: gizli/);
  assert.match(y, /turn:\n  enabled: true\n  domain: turn\.ornek\.com\n  tls_port: 5349\n  udp_port: 3478/);
  assert.match(y, /cert_file: \/caddy-data\/caddy\/certificates\/acme-v02\.api\.letsencrypt\.org-directory\/turn\.ornek\.com\/turn\.ornek\.com\.crt/);
  assert.match(fs.readFileSync(path.join(r.root, 'Caddyfile'), 'utf8'), /turn\.ornek\.com \{\n  respond "TURN" 200\n\}/);
});

test('geçersiz girişler reddedilir, dosya yazılmaz', { skip: !hasOpenssl }, () => {
  for (const env of [{}, { SFU_DOMAIN: 'sfu.ornek.com' }, { ...BASE, SFU_DOMAIN: 'x;rm -rf' }, { ...BASE, MAIN_DOMAIN: 'https://a.com' },
    { ...BASE, NODE_IP: '1.2.3' }, { ...BASE, REDIS_URL: 'http://x' }, { ...BASE, TURN_DOMAIN: '-a.com' }]) {
    const r = run(env);
    assert.notEqual(r.status, 0, JSON.stringify(env));
    assert.ok(!fs.existsSync(path.join(r.root, 'livekit.yaml')), JSON.stringify(env));
  }
});

test('medya sunucusu ana kurulumla aynı LiveKit sürümünü kullanır', () => {
  const v = (f) => /image: livekit\/livekit-server:(v[0-9.]+)/.exec(fs.readFileSync(new URL(f, import.meta.url), 'utf8'))[1];
  assert.equal(v('../../deploy/livekit-sfu/compose.yml'), v('../../deploy/oracle/compose.yml'));
});
