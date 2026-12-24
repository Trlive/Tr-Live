// Sunucu paneli (deploy/oracle/panel/server.mjs): owner alanındaki ID kaydedilirken kalıcı hesap kimliğine çevrilir.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../../deploy/oracle/panel/server.mjs', import.meta.url), 'utf8');
const body = src.slice(src.indexOf('const UUID_RE'), src.indexOf('async function ownerStatus'));
const A = '11111111-1111-4111-8111-111111111111';
const load = (rows) => {
  const seen = [];
  const psql = async (_db, sql) => { seen.push(sql); return { out: rows[/public_id = '([^']+)'/.exec(sql)[1]] ?? '' }; };
  return { resolve: new Function('psql', 'DB', `${body}; return resolveOwnerIds;`)(psql, 'x'), seen };
};

test('rakamlı ID hesap varsa UUID olarak saklanır; kullanıcı adından türeyen ID dışarıda bırakılır', async () => {
  const { resolve, seen } = load({ 12345678: A });
  assert.deepEqual(await resolve('12345678'), { value: A, missing: [] });
  assert.match(seen[0], /public_id IS DISTINCT FROM username/);
});

test('eşleşmeyen rakam saklanır ama uyarı için bildirilir', async () => {
  assert.deepEqual(await load({}).resolve('99999999'), { value: '99999999', missing: ['99999999'] });
});

test('"admin" UUID olur, olmayan ad hata verir, UUID ve boş değer olduğu gibi kalır', async () => {
  const { resolve } = load({ admin: A });
  assert.equal((await resolve('admin')).value, A);
  assert.ok((await resolve('yokboyle')).error);
  assert.equal((await resolve(A)).value, A);
  assert.equal((await resolve('')).value, '');
});
