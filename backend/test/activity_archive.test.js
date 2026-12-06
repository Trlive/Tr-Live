import test from 'node:test';
import assert from 'node:assert/strict';
import { decideRemoval } from '../src/modules/games/activity_archive.rules.js';
import { removeOrArchiveActivities } from '../src/modules/games/activity_archive.service.js';

test('mali kaydı (sipariş ya da tur) olan etkinlik arşivlenir; olmayan silinir', () => {
  assert.equal(decideRemoval({ hasOrders: true, hasRounds: false }), 'archive');
  assert.equal(decideRemoval({ hasOrders: false, hasRounds: true }), 'archive');
  assert.equal(decideRemoval({ hasOrders: true, hasRounds: true }), 'archive');
  assert.equal(decideRemoval({ hasOrders: false, hasRounds: false }), 'delete');
});

function fakeDb(items) { // items: { id, orders, rounds }
  const log = [];
  return {
    log,
    async query(sql, p = []) {
      const s = sql.replace(/\s+/g, ' ').trim();
      log.push(s.split(' ').slice(0, 3).join(' '));
      if (/^SELECT id FROM activity_items WHERE/.test(s)) return { rows: items.map((i) => ({ id: i.id })) };
      if (/^SELECT EXISTS/.test(s)) { const it = items.find((i) => i.id === p[0]); return { rows: [{ orders: it.orders, rounds: it.rounds }] }; }
      if (/^UPDATE activity_items SET enabled = FALSE, archived_at/.test(s)) { items.find((i) => i.id === p[0]).archived = true; return { rows: [] }; }
      if (/^DELETE FROM activity_items WHERE id = \$1/.test(s)) { items.find((i) => i.id === p[0]).deleted = true; return { rows: [] }; }
      throw new Error(`Tanınmayan sorgu: ${s.slice(0, 60)}`);
    },
  };
}

test('silme: mali kaydı olan etkinlik SİLİNMEZ (arşivlenir), olmayan silinir; hiçbir mali satıra dokunulmaz', async () => {
  const items = [{ id: 'a', orders: true, rounds: false }, { id: 'b', orders: false, rounds: true }, { id: 'c', orders: false, rounds: false }];
  const db = fakeDb(items);
  const r = await removeOrArchiveActivities(db, 'link_url LIKE $1', ['/g/x/%']);
  assert.deepEqual(r, { deleted: 1, archived: 2 });
  assert.deepEqual(items.map((i) => [i.id, !!i.archived, !!i.deleted]), [['a', true, false], ['b', true, false], ['c', false, true]]);
  // Mali tablolara yalnızca OKUMA (EXISTS) yapıldı; değiştirici sorgu yalnızca activity_items'a gitti.
  assert.ok(!db.log.some((q) => /activity_orders|activity_rounds|wallet_transactions|financial_audit_logs/.test(q) && /^(UPDATE|DELETE|INSERT)/.test(q)));
});

test('eşleşen etkinlik yoksa hiçbir şey yapılmaz', async () => {
  const db = fakeDb([]);
  assert.deepEqual(await removeOrArchiveActivities(db, 'id = $1', ['z']), { deleted: 0, archived: 0 });
});
