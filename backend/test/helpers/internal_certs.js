// Testler için geçici özel CA ve sertifikalar (openssl). Gerçek anahtar DEĞİLDİR; her çalıştırmada yeniden üretilir.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function hasOpenssl() {
  try { execFileSync('openssl', ['version'], { stdio: 'ignore' }); return true; } catch { return false; }
}

const ssl = (cwd, args) => execFileSync('openssl', args, { cwd, stdio: ['ignore', 'ignore', 'pipe'] });

function ca(dir, name) {
  ssl(dir, ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-days', '2',
    '-subj', `/CN=${name}`, '-keyout', `${name}.key`, '-out', `${name}.crt`]);
}

function leaf(dir, caName, cn) {
  ssl(dir, ['req', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-subj', `/CN=${cn}`,
    '-keyout', `${cn}.key`, '-out', `${cn}.csr`]);
  fs.writeFileSync(path.join(dir, `${cn}.ext`), `subjectAltName=DNS:${cn},IP:127.0.0.1\nextendedKeyUsage=serverAuth,clientAuth\n`);
  ssl(dir, ['x509', '-req', '-in', `${cn}.csr`, '-CA', `${caName}.crt`, '-CAkey', `${caName}.key`, '-CAcreateserial',
    '-days', '2', '-extfile', `${cn}.ext`, '-out', `${cn}.crt`]);
}

/** Dönüş: { dir, ca, a, b, other, rogue } — her biri { cert, key, ca } Buffer'ları (rogue başka CA'dan). */
export function makeCerts() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trlive-int-'));
  ca(dir, 'test-ca');
  ca(dir, 'rogue-ca');
  leaf(dir, 'test-ca', 'trlive-a');
  leaf(dir, 'test-ca', 'trlive-b');
  leaf(dir, 'test-ca', 'trlive-other');
  leaf(dir, 'rogue-ca', 'trlive-rogue');
  const read = (f) => fs.readFileSync(path.join(dir, f));
  const pair = (cn, caName = 'test-ca') => ({ cert: read(`${cn}.crt`), key: read(`${cn}.key`), ca: read(`${caName}.crt`) });
  return {
    dir,
    a: pair('trlive-a'),
    b: pair('trlive-b'),
    other: pair('trlive-other'),
    rogue: { ...pair('trlive-rogue', 'rogue-ca'), ca: read('test-ca.crt') },
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}
