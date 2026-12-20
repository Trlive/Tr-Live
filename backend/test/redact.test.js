import test from 'node:test';
import assert from 'node:assert/strict';
import { redactSecrets } from '../src/middleware/security/redact.js';

test('şifre, token ve bağlantı bilgileri maskelenir; sıradan satırlar değişmez', () => {
  const log = [
    'DATABASE_URL=postgres://trlive:Gizli123@db:5432/trlive',
    'JWT_SECRET=abcdef1234567890',
    'git clone https://x-access-token:ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123@github.com/a/b',
    'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.abcdefghijklmnop',
    '"password": "hunter2"',
    'Sunucu 3000 portunda açıldı',
  ].join('\n');
  const r = redactSecrets(log);
  for (const s of ['Gizli123', 'abcdef1234567890', 'ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123', 'hunter2', 'eyJzdWIiOiIxMjM0NTYifQ']) assert.ok(!r.includes(s), s);
  assert.ok(r.includes('postgres://trlive:***@db:5432/trlive'));
  assert.ok(r.includes('Sunucu 3000 portunda açıldı'));
  assert.equal(redactSecrets(null), null);
  assert.equal(redactSecrets(''), '');
});

test('IBAN kayıtlarda maskelenir; UUID ve özet değerleri değişmez', () => {
  const line = 'çekim TR12 0006 2000 1234 0006 7890 12 / AZ21NABZ00000000137010001944 id 3f2b1c9a-1234-4abc-9def-0123456789ab';
  const r = redactSecrets(line);
  assert.ok(!r.includes('2000 1234 0006'), r);
  assert.ok(!r.includes('00000000137010'), r);
  assert.ok(r.includes('TR12 **** **** **** **** **90 12'), r);
  assert.ok(r.includes('AZ21********************1944'), r);
  assert.ok(r.includes('3f2b1c9a-1234-4abc-9def-0123456789ab'), 'UUID değişmemeli');
  const sha = 'ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12';
  assert.equal(redactSecrets(sha), sha);
});

test('maskAccount: ödeme bilgisinin yalnız son haneleri görünür, alıcı adı korunur, iki kez uygulamak aynı sonucu verir', async () => {
  const { maskAccount } = await import('../src/middleware/security/redact.js');
  const cases = [
    ['Ahmet Yılmaz TR12 0006 2000 1234 0006 7890 12', 'Ahmet Yılmaz TR12 **** **** **** **** **90 12'],
    ['TR120006200012340006789012', 'TR12******************9012'],
    ['Ali Veli - AZ21 NABZ 0000 0000 1370 1000 1944', 'Ali Veli - AZ21 **** **** **** **** **** 1944'],
    ['TXyZ1234abcd5678efgh9012ijkl3456mn', 'TXyZ**************************56mn'],
    ['Papara 1234567890', 'Papara ******7890'],
    ['Kart 4111 1111 1111 1111', 'Kart 4111 **** **** 1111'],
    ['TR00 1111', '**** 1111'],
    ['Ali Veli', 'Ali Veli'],
    ['', ''],
  ];
  for (const [input, want] of cases) {
    assert.equal(maskAccount(input), want, input);
    assert.equal(maskAccount(maskAccount(input)), want, `iki kez: ${input}`);
  }
  assert.equal(maskAccount(null), null);
  assert.equal(maskAccount(undefined), undefined);
});

test('yapılandırılmış kayıt: iban / account alanları değeriyle maskelenir, metindeki IBAN gizlenir', async () => {
  const { log } = await import('../src/infrastructure/observability/log.js');
  const lines = [];
  const orig = process.stdout.write;
  process.stdout.write = (chunk) => { lines.push(String(chunk)); return true; };
  try {
    log.info('iban_test', { account: 'Ali TR12 0006 2000 1234 0006 7890 12', iban: 'TR120006200012340006789012', note: 'alıcı TR12 0006 2000 1234 0006 7890 12' });
  } finally {
    process.stdout.write = orig;
  }
  const out = lines.join('');
  assert.ok(out.includes('"event":"iban_test"'), out);
  assert.ok(!out.includes('2000 1234'), out);
  assert.ok(!out.includes('20001234'), out);
  const row = JSON.parse(out);
  assert.equal(row.account, '***');
  assert.equal(row.iban, '***');
  assert.equal(row.note, 'alıcı TR12 **** **** **** **** **90 12');
});
