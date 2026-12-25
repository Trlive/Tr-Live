// Toplu hakediş ödemesi (POST /api/admin/payouts/:id/pay-all) — gerçek PostgreSQL + HTTP.
// Kural: cüzdan döneminde tutarı yatırılmayan özet "ödendi" görünmez. Sözleşmesini onaylamayan ya da ödemesi incelemede olan
// alıcının özeti 'pending' kalır, engel kalkınca sonraki ödemede eksiksiz yatar.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startPgApp, skipPg, rnd } from './pg_app.js';

describe('Toplu hakediş ödemesi (PostgreSQL + HTTP)', { skip: skipPg, timeout: 240000 }, () => {
  let t; let token;
  const U = {};
  const sha = 'a'.repeat(64);
  const accept = async (userId, kind) => t.q(
    `INSERT INTO contract_acceptances(contract_no, user_id, template_id, kind, version, rendered_sha256, template_sha256, party, method, pdf_sha256, pdf)
     SELECT $1, $2, ct.id, ct.kind, ct.version, $4, $4, '{}'::jsonb, 'password', $4, '\\x00'::bytea FROM contract_templates ct WHERE ct.kind = $3 LIMIT 1`,
    [`T-${rnd()}`, userId, kind, sha],
  );
  const mkAgency = async () => {
    const owner = await t.mkUser();
    const agency = (await t.one(`INSERT INTO agencies(name, owner_id, status) VALUES($1,$2,'active') RETURNING id`, [`Ajans ${rnd()}`, owner])).id;
    return { owner, agency };
  };
  const mkPeriod = async (wallet) => (await t.one(
    `INSERT INTO payout_periods(period_key, cycle, starts_at, ends_at, wallet_mode) VALUES($1,'monthly',NOW() - INTERVAL '40 days', NOW() - INTERVAL '10 days', $2) RETURNING id`,
    [`T${rnd()}`, wallet],
  )).id;
  const beans = async (id) => (await t.one(`SELECT usd_cents::text AS c FROM users WHERE id = $1`, [id])).c;
  const payAll = (period, kind) => t.call('POST', `/api/admin/payouts/${period}/pay-all`, { token, body: { kind } });
  const status = async (table, id) => (await t.one(`SELECT status FROM ${table} WHERE id = $1`, [id])).status;

  before(async () => {
    t = await startPgApp('payall', { unlockFinance: true });
    token = await t.tokenFor(await t.mkOwner());
    for (const kind of ['agency', 'broadcaster']) {
      await t.q(`INSERT INTO contract_templates(kind, version, title, body, sha256) VALUES($1,'1.0','Deneme sözleşmesi',$2,$3) ON CONFLICT DO NOTHING`, [kind, 'x'.repeat(200), sha]);
    }
  });
  after(async () => { await t?.stop(); });
  beforeEach(async () => {
    U.ok = await mkAgency(); // sözleşmesini onaylamış
    U.late = await mkAgency(); // henüz onaylamamış
    U.held = await mkAgency(); // onaylamış ama ödemesi incelemede
    await accept(U.ok.owner, 'agency');
    await accept(U.held.owner, 'agency');
    await t.q(`INSERT INTO finance_restrictions(user_id, kind, reason) VALUES($1,'payout','deneme')`, [U.held.owner]);
  });

  const agencySt = async (period, a, cents) => (await t.one(
    `INSERT INTO agency_statements(period_id, agency_id, commission_cents, owner_cents) VALUES($1,$2,$3,$3) RETURNING id`, [period, a.agency, cents])).id;
  const referralSt = async (period, a, cents) => (await t.one(
    `INSERT INTO referral_statements(period_id, agency_id, invited_agency_id, base_cents, amount_cents) VALUES($1,$2,$3,$4,$4) RETURNING id`,
    [period, a.agency, (await mkAgency()).agency, cents])).id;

  for (const [kind, table, mk] of [['agency', 'agency_statements', agencySt], ['referral', 'referral_statements', referralSt]]) {
    test(`${kind}: sözleşmesi onaylanmamış ve incelemedeki alıcının özeti "ödendi" olmaz; onaydan sonra eksiksiz yatar`, async () => {
      const period = await mkPeriod(true);
      const zero = await mkAgency();
      const s = { ok: await mk(period, U.ok, 5000), late: await mk(period, U.late, 7000), held: await mk(period, U.held, 9000), zero: await mk(period, zero, 0) };
      const r = await payAll(period, kind);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(await status(table, s.ok), 'paid');
      assert.equal(await beans(U.ok.owner), '5000');
      assert.equal(await beans(U.late.owner), '0');
      assert.equal(await status(table, s.late), 'pending', 'para yatmadı: özet bekler');
      assert.equal(await status(table, s.held), 'pending');
      assert.equal(await status(table, s.zero), 'paid', 'tutarı sıfır olan özet kapanır');
      assert.deepEqual([r.body.paid, r.body.skipped, r.body.totalCents], [2, 2, '5000']);

      await accept(U.late.owner, 'agency');
      await t.q(`UPDATE finance_restrictions SET lifted_at = NOW() WHERE user_id = $1`, [U.held.owner]);
      const again = await payAll(period, kind);
      assert.deepEqual([again.body.paid, again.body.skipped, again.body.totalCents], [2, 0, '16000']);
      assert.deepEqual([await beans(U.ok.owner), await beans(U.late.owner), await beans(U.held.owner)], ['5000', '7000', '9000']);
      const third = await payAll(period, kind);
      assert.deepEqual([third.body.paid, third.body.totalCents], [0, '0'], 'üçüncü basış bir şey yatırmaz');
    });
  }

  test('cüzdansız (eski usul, elden ödenen) dönemde de aynı kapı: onaysız ajans "ödendi" işaretlenmez', async () => {
    const period = await mkPeriod(false);
    const ok = await agencySt(period, U.ok, 5000);
    const late = await agencySt(period, U.late, 7000);
    const r = await payAll(period, 'agency');
    assert.deepEqual([r.body.paid, r.body.skipped], [1, 1]);
    assert.equal(await status('agency_statements', ok), 'paid');
    assert.equal(await status('agency_statements', late), 'pending');
    assert.equal(await beans(U.ok.owner), '0', 'eski usul dönemde cüzdana yatmaz');
  });

  test('yayıncı: onaylı olan yatar, onaysız olan bekler', async () => {
    const period = await mkPeriod(true);
    const [a, b] = [await t.mkUser(), await t.mkUser()];
    await accept(a, 'broadcaster');
    for (const [u, cents] of [[a, 3000], [b, 4000]]) {
      await t.q(`INSERT INTO host_statements(id, period_id, user_id, salary_cents) VALUES($1,$2,$3,$4)`, [crypto.randomUUID(), period, u, cents]);
    }
    const r = await payAll(period, 'host');
    assert.deepEqual([r.body.paid, r.body.skipped, r.body.totalCents], [1, 1, '3000']);
    assert.deepEqual([await beans(a), await beans(b)], ['3000', '0']);
  });

  test('aynı anda iki "tümünü öde": her özet bir kez yatar', async () => {
    const period = await mkPeriod(true);
    await agencySt(period, U.ok, 5000);
    const both = await Promise.all([payAll(period, 'agency'), payAll(period, 'agency')]);
    assert.ok(both.some((r) => r.status === 200));
    assert.equal(await beans(U.ok.owner), '5000');
  });
});
