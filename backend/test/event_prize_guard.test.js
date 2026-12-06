import test from 'node:test';
import assert from 'node:assert/strict';

// Migration 135 (event_prize_guard): haftalık etkinlik Coin ödülü VERİTABANINDA da yalnız owner işaretiyle değişir.
// Yalnız izole test veritabanında koşar (DATABASE_URL). Mevcut ödül değerleri test sonunda aynen geri yazılır.
const skip = !process.env.DATABASE_URL && 'DATABASE_URL yok';

test('etkinlik Coin ödülü: işaretsiz / yönetici reddedilir, owner geçer, Coin dışı değişiklik ve servis ödülü serbest',
  { skip, timeout: 60000 }, async () => {
    const { query, tx } = await import('../src/infrastructure/database/database.js');
    const { runAsFinanceActor } = await import('../src/infrastructure/database/finance_actor.js');
    const mk = async (p) => (await query(`INSERT INTO users(username, display_name) VALUES($1,$1) RETURNING id`,
      [p + Math.random().toString(36).slice(2, 9)])).rows[0].id;
    const owner = await mk('epo_');
    const admin = await mk('epa_');
    const winner = await mk('epw_');
    await query(`UPDATE users SET system_role = 'admin' WHERE id = $1`, [admin]);
    await query(`INSERT INTO finance_owners(user_id) VALUES($1) ON CONFLICT DO NOTHING`, [owner]);
    const orig = (await query(`SELECT rewards, rules FROM weekly_event_config WHERE kind = 'star4'`)).rows[0];
    const coins = JSON.stringify({ 1: [{ type: 'wip', level: 2, days: 7 }, { type: 'coins', amount: 7000 }], 2: [], 3: [] });
    const upd = (r) => query(`UPDATE weekly_event_config SET rewards = $1 WHERE kind = 'star4'`, [r]);
    const denied = { code: '42501', message: /event_prize_guard/ };
    try {
      // 1) Yetkisiz (işaretsiz) yazım: uygulama katmanı atlansa bile reddedilir.
      await assert.rejects(() => upd(coins), denied, 'işaretsiz Coin ödülü yazılmamalı');
      // 2) Süper admin işareti (finance_owners'ta değil): reddedilir.
      await assert.rejects(() => runAsFinanceActor(admin, () => upd(coins)), denied, 'yönetici Coin ödülü yazamaz');
      // 3) Geçerli owner işareti: geçer.
      await runAsFinanceActor(owner, () => upd(coins));
      assert.equal((await query(`SELECT event_coin_rewards(rewards) c FROM weekly_event_config WHERE kind = 'star4'`)).rows[0].c, '1:7000');
      // 4) Coin ödülünü aynen bırakan değişiklik (kurallar, açık/kapalı, WIP sırası) işaretsiz serbest.
      await query(`UPDATE weekly_event_config SET rules = 'test', enabled = enabled WHERE kind = 'star4'`);
      await upd(JSON.stringify({ 1: [{ type: 'coins', amount: 7000 }, { type: 'wip', level: 3, days: 7 }], 2: [], 3: [] }));
      // 5) Coin ödülünü kaldırmak/azaltmak da owner kararı.
      await assert.rejects(() => upd(JSON.stringify({ 1: [], 2: [], 3: [] })), denied, 'Coin ödülü işaretsiz kaldırılamaz');
      await assert.rejects(() => query(`DELETE FROM weekly_event_config WHERE kind = 'star4'`), denied, 'Coin ödüllü satır silinemez');
      // 6) Servis işlemi: hafta kapanışının ödül yazımı (wallet 'event_reward') işaretsiz çalışmaya devam eder.
      await tx(async (c) => {
        await c.query(`UPDATE users SET coins = coins + 7000 WHERE id = $1`, [winner]);
        await c.query(`INSERT INTO wallet_transactions(user_id, transaction_type, coin_amount, description) VALUES($1,'event_reward',7000,'test')`, [winner]);
      });
      assert.equal((await query(`SELECT coins FROM users WHERE id = $1`, [winner])).rows[0].coins, '7000');
    } finally {
      await runAsFinanceActor(owner, () => query(`UPDATE weekly_event_config SET rewards = $1, rules = $2 WHERE kind = 'star4'`,
        [JSON.stringify(orig.rewards), orig.rules]));
      await query(`DELETE FROM finance_owners WHERE user_id = $1`, [owner]).catch(() => {});
      await query(`DELETE FROM wallet_transactions WHERE user_id = $1`, [winner]).catch(() => {});
      await query(`DELETE FROM wallet_recon_baseline WHERE user_id = ANY($1::uuid[])`, [[owner, admin, winner]]).catch(() => {});
      await query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [[owner, admin, winner]]).catch(() => {});
    }
    const back = (await query(`SELECT rewards, rules FROM weekly_event_config WHERE kind = 'star4'`)).rows[0];
    assert.deepEqual(back, orig, 'ödül değerleri test öncesiyle aynı');
  });

test('event_coin_rewards: yalnız Coin ödüllerini, sıradan bağımsız özetler', { skip, timeout: 20000 }, async () => {
  const { query } = await import('../src/infrastructure/database/database.js');
  const f = async (r) => (await query(`SELECT event_coin_rewards($1::jsonb) c`, [JSON.stringify(r)])).rows[0].c;
  assert.equal(await f({}), '');
  assert.equal(await f({ 1: [{ type: 'wip', level: 1, days: 3 }] }), '');
  assert.equal(await f({ 2: [{ type: 'coins', amount: 5 }], 1: [{ type: 'coins', amount: '10' }] }), '1:10,2:5');
  assert.equal(await f(null), '');
  assert.equal(await f([]), '');
});
