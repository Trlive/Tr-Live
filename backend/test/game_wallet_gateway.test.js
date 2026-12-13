// Ortak Coin geçidi — saf kurallar (veritabanı yok): sınırlar, imza, kanonik istek, istek özeti, eşzamanlılık sayacı.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.JWT_SECRET ||= 'game-wallet-gateway-unit-secret-0123456789';
const L = await import('../src/modules/game_center/wallet_gateway/limits.js');
const N = await import('../src/modules/game_center/wallet_gateway/adapters/native.js');
const { adapterFor, ADAPTER_IDS } = await import('../src/modules/game_center/wallet_gateway/adapters/index.js');
const { requestHash } = await import('../src/modules/game_center/wallet_gateway/core.js');
const { publishErrors } = await import('../src/modules/game_center/rules.js');

const LIM = { minSpend: 10, maxSpend: 500, maxWinPerRound: 5000, maxMultiplier: 20, maxSessionDebit: 2000, maxDailyDebitPerUser: 3000 };

test('sınır biçimi: bilinmeyen alan, eksi/kesirli değer reddedilir; metin sayı kabul; boş alan atlanır', () => {
  assert.deepEqual(L.normalizeOutcomeLimits({ minSpend: '10', maxSpend: 500, maxWinPerRound: '' }), { minSpend: 10, maxSpend: 500 });
  assert.throws(() => L.normalizeOutcomeLimits({ maxPayout: 1 }), /bilinmeyen alan/);
  assert.throws(() => L.normalizeOutcomeLimits({ minSpend: -1 }), /pozitif tam sayı/);
  assert.throws(() => L.normalizeOutcomeLimits({ minSpend: 1.5 }), /pozitif tam sayı/);
  assert.throws(() => L.normalizeOutcomeLimits([1]), /geçersiz/);
  assert.deepEqual(L.normalizeOutcomeLimits(null), {});
  assert.throws(() => L.normalizeProviderLimits({ maxInFlight: 201 }), /en çok 200/);
  assert.deepEqual(L.normalizeProviderLimits({ maxInFlight: 4 }), { maxInFlight: 4 });
});

test('sınır tutarlılığı: eksik, aralık dışı ve çelişen sınırlar yayın hatası verir', () => {
  assert.deepEqual(L.outcomeLimitErrors(LIM), []);
  assert.match(L.outcomeLimitErrors({ minSpend: 1 })[0], /eksik/);
  assert.ok(L.outcomeLimitErrors({ ...LIM, maxMultiplier: L.MAX_MULTIPLIER + 1 }).some((e) => /maxMultiplier/.test(e)));
  assert.ok(L.outcomeLimitErrors({ ...LIM, minSpend: 600 }).some((e) => /En düşük/.test(e)));
  assert.ok(L.outcomeLimitErrors({ ...LIM, maxSessionDebit: 400 }).some((e) => /oturum harcama/.test(e)));
  assert.ok(L.outcomeLimitErrors({ ...LIM, maxDailyDebitPerUser: 1000 }).some((e) => /günlük/.test(e)));
  assert.ok(L.outcomeLimitErrors({ ...LIM, maxWinPerRound: 100 }).some((e) => /kazanç sınırı/.test(e)));
});

test('harcama denetimi: alt/üst, oturum, günlük, sağlayıcı günlük; sınırı tam dolduran harcama geçer', () => {
  const c = (o) => L.debitCheck({ limits: LIM, amount: 100n, ...o })?.code ?? null;
  assert.equal(c({}), null);
  assert.equal(c({ limits: {} }), 'LIMITS_MISSING');
  assert.equal(c({ amount: 9n }), 'SPEND_TOO_LOW');
  assert.equal(c({ amount: 501n }), 'SPEND_TOO_HIGH');
  assert.equal(c({ sessionNet: 1900n }), null);
  assert.equal(c({ sessionNet: 1901n }), 'SESSION_LIMIT');
  assert.equal(c({ dailyNet: 2901n }), 'DAILY_LIMIT');
  assert.equal(c({ providerLimits: { maxDailyDebitPerUser: 1000 }, providerDailyNet: 900n }), null);
  assert.equal(c({ providerLimits: { maxDailyDebitPerUser: 1000 }, providerDailyNet: 901n }), 'PROVIDER_DAILY_LIMIT');
});

test('kazanç denetimi: harcamasız kazanç yok; tur kazancı ≤ min(harcama × kat, tur sınırı); önceki kazanç sayılır', () => {
  const c = (o) => L.creditCheck({ limits: LIM, spent: 100n, amount: 100n, ...o })?.code ?? null;
  assert.equal(c({}), null);
  assert.equal(c({ spent: 0n }), 'NO_SPEND');
  assert.equal(c({ amount: 2000n }), null, '100 × 20');
  assert.equal(c({ amount: 2001n }), 'WIN_LIMIT');
  assert.equal(c({ spent: 500n, amount: 5000n }), null, 'tur sınırı 5000 (500 × 20 = 10000)');
  assert.equal(c({ spent: 500n, amount: 5001n }), 'WIN_LIMIT');
  assert.equal(c({ credited: 1950n, amount: 51n }), 'WIN_LIMIT');
  assert.equal(c({ amount: -1n }), 'BAD_AMOUNT');
});

test('eşzamanlılık sayacı: sınırda null; bırakma tek seferlik; sağlayıcılar ayrı', () => {
  const s = L.makeSemaphore();
  const a = s.acquire('p', 2); const b = s.acquire('p', 2);
  assert.ok(a && b);
  assert.equal(s.acquire('p', 2), null);
  assert.ok(s.acquire('q', 2), 'başka sağlayıcı etkilenmez');
  a(); a();
  assert.equal(s.count('p'), 1, 'ikinci bırakma sayacı düşürmez');
  assert.ok(s.acquire('p', 2));
});

test('imza: işlem türü, sağlayıcı, zaman ve gövde imzaya dahil; ikinci anahtar kabul; zaman penceresi ±300 sn', () => {
  const now = 1_800_000_000;
  const body = Buffer.from('{"txId":"a1","amount":"5"}');
  const sig = N.sign('k1', { providerId: 'p1', op: 'debit', ts: String(now), body });
  const v = (o) => N.verify({ providerId: 'p1', op: 'debit', headers: { 'x-trlive-ts': String(now), 'x-trlive-sign': sig }, rawBody: body, secrets: { current: 'k1' }, nowSec: now, ...o });
  assert.deepEqual(v({}), { ok: true, slot: 'current' });
  assert.deepEqual(v({ secrets: { current: 'eski', next: 'k1' } }), { ok: true, slot: 'next' });
  assert.equal(v({ op: 'credit' }).reason, 'bad_signature');
  assert.equal(v({ providerId: 'p2' }).reason, 'bad_signature');
  assert.equal(v({ rawBody: Buffer.from('{"txId":"a1","amount":"50"}') }).reason, 'bad_signature');
  assert.equal(v({ rawBody: undefined }).reason, 'no_body');
  assert.equal(v({ nowSec: now + 301 }).reason, 'stale');
  assert.equal(v({ nowSec: now - 301 }).reason, 'stale');
  assert.equal(v({ secrets: {} }).reason, 'bad_signature');
  assert.equal(v({ headers: { 'x-trlive-ts': 'abc', 'x-trlive-sign': sig } }).reason, 'stale');
});

test('kanonik istek: biçim denetimi, tutar 0–1e12 tam sayı, final varsayılan true, sıralama sınırı', () => {
  const sid = '11111111-1111-4111-8111-111111111111';
  const d = N.parse('debit', { txId: 'a.b:c-1', sessionId: sid.toUpperCase(), pid: 'p_1', round: 'r1', amount: 25 });
  assert.deepEqual(d, { op: 'debit', txId: 'a.b:c-1', sessionId: sid, pid: 'p_1', round: 'r1', amount: '25' });
  assert.equal(N.parse('credit', { txId: 'c', sessionId: sid, pid: 'p', round: 'r', amount: '0' }).final, true);
  assert.equal(N.parse('credit', { txId: 'c', sessionId: sid, pid: 'p', round: 'r', amount: '0', final: false }).final, false);
  const bad = (op, b) => assert.throws(() => N.parse(op, b), (e) => e.appCode === 'BAD_REQUEST');
  bad('debit', { txId: 'a', sessionId: sid, pid: 'p', round: 'r', amount: '-1' });
  bad('debit', { txId: 'a', sessionId: sid, pid: 'p', round: 'r', amount: '1.5' });
  bad('debit', { txId: 'a', sessionId: sid, pid: 'p', round: 'r', amount: '1000000000001' });
  bad('debit', { txId: 'a', sessionId: sid, pid: 'p', round: 'r' });
  bad('debit', { txId: 'a b', sessionId: sid, pid: 'p', round: 'r', amount: '1' });
  bad('debit', { txId: 'a', sessionId: 'x', pid: 'p', round: 'r', amount: '1' });
  bad('credit', { txId: 'a', sessionId: sid, pid: 'p', round: 'r', amount: '1', final: 'yes' });
  bad('settle', { txId: 'a', sessionId: sid, round: 'r', ranking: Array(51).fill('p') });
  bad('nope', {});
  assert.deepEqual(N.parse('rollback', { txId: 'r1', refTxId: 'd1' }), { op: 'rollback', txId: 'r1', refTxId: 'd1', sessionId: null, round: null });
  assert.equal(N.error({ status: 500, message: 'iç ayrıntı' }).body.message.includes('iç ayrıntı'), false, 'sağlayıcıya iç hata ayrıntısı gitmez');
  assert.deepEqual(ADAPTER_IDS, ['native']);
  assert.equal(adapterFor('native'), N);
  assert.equal(adapterFor('bilinmeyen'), null);
});

test('istek özeti: aynı içerik aynı özet; tutar, tur, oyuncu ya da işlem türü değişirse farklı', () => {
  const base = { op: 'debit', txId: 't', sessionId: 's', pid: 'p', round: 'r', amount: '5' };
  assert.equal(requestHash(base), requestHash({ ...base }));
  for (const k of ['amount', 'round', 'pid', 'sessionId']) assert.notEqual(requestHash(base), requestHash({ ...base, [k]: 'x' }), k);
  assert.notEqual(requestHash(base), requestHash({ ...base, op: 'credit' }));
});

test('yayın kuralı: sağlayıcı sonuçlu oyun yalnız imzalı harici + masasız + sınırlar + iki onay; havuz kuralları karışmaz', () => {
  const g = {
    title: 'Test', provider_kind: 'external', provider_secret_env: 'GC_X', engine: 'html5', play_modes: ['direct'], min_players: 1, max_players: 1,
    entry_url: 'https://g.example/i.html', allowed_origins: ['https://g.example'], result_source: 'provider_signed', economy: 'outcome',
    mechanic: 'chance', entry_options: [], outcome_limits: LIM, compliance: { approved: true, outcomeAck: true }, payout_bps: [10000], house_fee_bps: 0,
  };
  const env = { GC_X: 'k' };
  assert.deepEqual(publishErrors(g, env), []);
  assert.ok(publishErrors({ ...g, compliance: { approved: true } }, env).some((e) => /ayrı değerlendirme/.test(e)));
  assert.ok(publishErrors({ ...g, entry_options: [100] }, env).some((e) => /sabit giriş/.test(e)));
  assert.ok(publishErrors({ ...g, play_modes: ['solo'] }, env).some((e) => /masasız/.test(e)));
  assert.ok(publishErrors({ ...g, result_source: 'client' }, env).length > 0);
  assert.ok(publishErrors({ ...g, outcome_limits: {} }, env).some((e) => /eksik/.test(e)));
});

test('yönetim uçları: Coin hareketi yapan ya da geçidi açan uçlar yalnız owner; okuma uçları yönetici', async () => {
  const { mountWalletAdmin } = await import('../src/modules/game_center/wallet_gateway/routes.js');
  const { requireOwner } = await import('../src/middleware/authentication/privilege.js');
  const routes = [];
  const fake = Object.fromEntries(['get', 'post', 'put', 'delete'].map((m) => [m, (path, ...h) => routes.push({ key: `${m.toUpperCase()} ${path}`, owner: h.includes(requireOwner) })]));
  mountWalletAdmin(fake);
  const owner = routes.filter((r) => r.owner).map((r) => r.key).sort();
  assert.deepEqual(owner, ['POST /providers/:id/wallet', 'POST /wallet/adjust', 'POST /wallet/reconcile/provider']);
  assert.ok(routes.filter((r) => !r.owner).every((r) => r.key.startsWith('GET ')), 'owner kilidi olmayan yazma ucu var');
});
