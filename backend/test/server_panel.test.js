// Sunucu paneli (deploy/oracle/panel/server.mjs): yanlış kutuya yazılan değer kaydedilmez; her formun karşılığı vardır.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const src = fs.readFileSync(new URL('../../deploy/oracle/panel/server.mjs', import.meta.url), 'utf8');
const { checkValue, KEYS } = new Function(`${src.slice(src.indexOf('const GROUPS'), src.indexOf("// Firebase'in iki dosyası"))}; return { checkValue, KEYS };`)();

test('canlıda görülen karışıklıklar reddedilir', () => {
  assert.match(checkValue('FACEBOOK_APP_ID', 'GOCSPX-ornekornekornek'), /Google Client secret/);
  assert.match(checkValue('GOOGLE_CLIENT_ID', 'GOCSPX-ornekornekornek'), /Google Client secret/);
  assert.ok(checkValue('GOOGLE_CLIENT_ID', 'https://123-abc.apps.googleusercontent.com'));
  assert.ok(checkValue('GOOGLE_CLIENT_SECRET', '123-abc.apps.googleusercontent.com'));
  assert.ok(!checkValue('FACEBOOK_APP_ID', 'GOCSPX-gizlideger').includes('gizlideger')); // değer mesaja yazılmaz
});
test('doğru ve boş değerler kabul edilir', () => {
  const sa = JSON.stringify({ private_key: 'k', client_email: 'a@b' });
  for (const [k, v] of [['GOOGLE_CLIENT_ID', '123-abc.apps.googleusercontent.com'], ['GOOGLE_CLIENT_SECRET', 'GOCSPX-ornekornekornek'], ['FACEBOOK_APP_ID', '1234567890'],
    ['USDT_TRC20_ADDRESS', 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'], ['GOOGLE_PLAY_PACKAGE', 'com.trlive.tr_live'], ['STAFF_MFA_REQUIRED', '0'],
    ['GOOGLE_PLAY_SERVICE_ACCOUNT', sa], ['GOOGLE_PLAY_SERVICE_ACCOUNT', Buffer.from(sa).toString('base64')]]) assert.equal(checkValue(k, v), '', k);
  for (const [k] of KEYS) assert.equal(checkValue(k, ''), '');
  assert.equal(new Set(KEYS.map((x) => x[0])).size, KEYS.length);
});
test('sayfadaki her form işlenir ve kendi sekmesine döner', () => {
  const actions = new Set([...src.matchAll(/action="(\/panel\/[a-z-]+)"/g)].map((m) => m[1]));
  assert.ok(actions.size >= 11);
  for (const a of actions) assert.ok(src.includes(`url.pathname === '${a}'`), a);
});
test('disk doluyken kaydetmek eski ayarları silmez', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'panel-')); const file = `${dir}/extra.env`;
  const code = src.match(/const saveEnv = .*/)[0];
  const save = (f) => new Function('fs', 'ENV_DIR', `${code} return saveEnv;`)(f, dir);
  try {
    save(fs)('extra.env', "A='1'\n", 0o600);
    assert.equal(fs.readFileSync(file, 'utf8'), "A='1'\n"); assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    const full = { ...fs, writeFileSync: (p, text) => { fs.writeFileSync(p, ''); throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); } };
    assert.throws(() => save(full)('extra.env', "A='2'\n", 0o600), /ENOSPC/);
    assert.equal(fs.readFileSync(file, 'utf8'), "A='1'\n");
    assert.doesNotMatch(src, /writeFileSync\(`\$\{ENV_DIR\}\/(extra\.env|domain)`/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
