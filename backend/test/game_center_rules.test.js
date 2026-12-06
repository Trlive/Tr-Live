// Game Center — saf kurallar, biletler ve finans sınırı (veritabanı gerektirmez).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

process.env.JWT_SECRET ||= 'game-center-unit-test-secret-0123456789abcdef';

const { publishErrors, computePayouts, visibleTo, versionAtLeast, originOf } = await import('../src/modules/game_center/rules.js');
const t = await import('../src/modules/game_center/tickets.js');
const { flatPayload } = await import('../src/modules/game_center/game_center.routes.js');
const { engineRanking } = await import('../src/modules/game_center/sessions.service.js');

const html5 = (over = {}) => ({
  title: 'Örnek', provider_kind: 'internal_html5', engine: 'html5', play_modes: ['lobby'], min_players: 2, max_players: 4,
  entry_url: 'https://games.example.com/x/index.html', allowed_origins: ['https://games.example.com'],
  economy: 'free', entry_options: [], mechanic: 'skill', result_source: 'none', payout_bps: [10000], house_fee_bps: 0, compliance: {}, ...over,
});

test('yayın denetimi: geçerli ücretsiz HTML5 oyun yayınlanabilir', () => {
  assert.deepEqual(publishErrors(html5()), []);
});

test('yayın denetimi: şans + havuz uygunluk kaydı olsa bile KAPALI', () => {
  const e = publishErrors(html5({ provider_kind: 'external', economy: 'pool', entry_options: [100], mechanic: 'chance', result_source: 'provider_signed',
    provider_secret_env: 'GC_X', compliance: { approved: true } }), { GC_X: 'k' });
  assert.ok(e.some((x) => /Şansa dayalı/.test(x)));
});

test('yayın denetimi: havuz owner uygunluk kaydı olmadan yayınlanamaz; kayıtla yayınlanabilir', () => {
  const g = html5({ provider_kind: 'external', economy: 'pool', entry_options: [100], result_source: 'provider_signed', provider_secret_env: 'GC_X' });
  assert.ok(publishErrors(g, { GC_X: 'k' }).some((x) => /uygunluk/.test(x)));
  assert.deepEqual(publishErrors({ ...g, compliance: { approved: true } }, { GC_X: 'k' }), []);
});

test('yayın denetimi: şans + ücret uygunluk ister; beceri + ücret istemez', () => {
  assert.ok(publishErrors(html5({ economy: 'fee', entry_options: [10], mechanic: 'chance' })).some((x) => /uygunluk/.test(x)));
  assert.deepEqual(publishErrors(html5({ economy: 'fee', entry_options: [10], mechanic: 'skill' })), []);
});

test('yayın denetimi: havuzda istemci beyanı (result_source none) reddedilir', () => {
  const e = publishErrors(html5({ economy: 'pool', entry_options: [100], compliance: { approved: true } }));
  assert.ok(e.some((x) => /sunucu tarafından doğrulanmalıdır/.test(x)));
});

test('yayın denetimi: imzalı sonuç için anahtar ortamda yoksa yayın yok', () => {
  const g = html5({ provider_kind: 'external', result_source: 'provider_signed', provider_secret_env: 'GC_NONE' });
  assert.ok(publishErrors(g, {}).some((x) => /imza anahtarı/.test(x)));
});

test('yayın denetimi: köken listesi boş / açılış kökeni listede değil / http', () => {
  assert.ok(publishErrors(html5({ allowed_origins: [] })).some((x) => /boş olamaz/.test(x)));
  assert.ok(publishErrors(html5({ allowed_origins: ['https://other.example.com'] })).some((x) => /izin listesinde/.test(x)));
  assert.ok(publishErrors(html5({ entry_url: 'http://games.example.com/x' })).some((x) => /https/.test(x)));
});

test('yayın denetimi: Ludo/TEK yalnız oda + motor sonucu + motor oyuncu sınırı', () => {
  const ludo = { title: 'Ludo', provider_kind: 'internal_room', engine: 'ludo', play_modes: ['room'], min_players: 2, max_players: 4,
    economy: 'pool', entry_options: [100], mechanic: 'mixed', result_source: 'engine', payout_bps: [10000], house_fee_bps: 1000, compliance: { approved: true } };
  assert.deepEqual(publishErrors(ludo), []);
  assert.ok(publishErrors({ ...ludo, max_players: 6 }).some((x) => /2–4/.test(x)));
  assert.ok(publishErrors({ ...ludo, play_modes: ['lobby'] }).some((x) => /oda içinde/.test(x)));
  assert.ok(publishErrors({ ...ludo, engine: 'chess' }).some((x) => /ludo ya da tek/.test(x)));
  assert.deepEqual(publishErrors({ ...ludo, engine: 'tek', max_players: 9 }), []);
});

test('yayın denetimi: havuz payı toplamı 10000 değilse ve platform payı %30 üstüyse red', () => {
  const g = html5({ provider_kind: 'external', economy: 'pool', entry_options: [100], result_source: 'provider_signed', provider_secret_env: 'GC_X', compliance: { approved: true } });
  assert.ok(publishErrors({ ...g, payout_bps: [6000, 3000] }, { GC_X: 'k' }).some((x) => /10000/.test(x)));
  assert.ok(publishErrors({ ...g, house_fee_bps: 3500 }, { GC_X: 'k' }).some((x) => /%0–%30/.test(x)));
});

test('havuz dağıtımı: toplam korunur (dağıtılan + platform payı = havuz), küsurat 1. sıraya', () => {
  for (const [pool, fee, bps, n] of [[300n, 1000, [10000], 3], [1001n, 750, [6000, 3000, 1000], 3], [7n, 0, [5000, 5000], 2], [999999937n, 3000, [7000, 3000], 4]]) {
    const ranked = Array.from({ length: n }, (_, i) => `u${i}`);
    const r = computePayouts(pool, fee, bps, ranked);
    const paid = r.payouts.reduce((a, p) => a + p.amount, 0n);
    assert.equal(paid + r.fee, pool, `korunum ${pool}`);
    assert.ok(r.payouts.every((p) => p.amount > 0n));
    assert.equal(r.payouts[0].userId, 'u0');
  }
});

test('havuz dağıtımı: sıralamada pay sayısından az oyuncu varsa eksik pay 1. sıraya; sıralama yoksa null', () => {
  const r = computePayouts(1000n, 0, [6000, 3000, 1000], ['a']);
  assert.deepEqual(r.payouts.map((p) => [p.userId, p.amount]), [['a', 1000n]]);
  assert.equal(computePayouts(1000n, 0, [10000], []), null);
  assert.equal(computePayouts(0n, 0, [10000], ['a']), null);
});

test('görünürlük: ülke, dil, platform, sürüm', () => {
  const s = { countries: ['TR'], langs: ['tr'], platforms: ['android'], min_app_version: '2.5.0' };
  assert.equal(visibleTo(s, { country: 'TR', lang: 'tr', platform: 'android', appVersion: '2.5.1' }), true);
  assert.equal(visibleTo(s, { country: 'DE', lang: 'tr', platform: 'android', appVersion: '2.5.1' }), false);
  assert.equal(visibleTo(s, { country: 'TR', lang: 'tr', platform: 'android', appVersion: '2.4.9' }), false);
  assert.equal(visibleTo({}, {}), true);
  assert.equal(versionAtLeast('2.10.0', '2.9.9'), true);
  assert.equal(originOf('https://A.example.com:8443/x?y'), 'https://a.example.com:8443');
});

test('bilet: kod tek yönlü özetlenir, takma kimlik oturuma özeldir, oyun bileti oyuna bağlıdır', () => {
  const code = t.newCode();
  assert.ok(code.length >= 30);
  assert.notEqual(t.hashCode(code), code);
  assert.equal(t.hashCode(code), t.hashCode(code));
  const u = '11111111-1111-4111-8111-111111111111';
  assert.notEqual(t.pidFor('s1', u), t.pidFor('s2', u), 'aynı kişi farklı oturumda farklı takma kimlik');
  assert.ok(!t.pidFor('s1', u).includes('1111'), 'takma kimlik kullanıcı kimliğini içermez');
  const tok = t.signGameToken({ sessionId: 's1', gameId: 'g1', pid: 'p1' });
  assert.deepEqual(t.readGameToken(tok, 'g1'), { sessionId: 's1', pid: 'p1', gameId: 'g1' });
  assert.equal(t.readGameToken(tok, 'g2'), null, 'başka oyunun bileti geçmez');
  assert.equal(t.readGameToken(tok.slice(0, -2) + 'xx'), null, 'bozuk imza geçmez');
  assert.ok(!JSON.stringify(JSON.parse(Buffer.from(tok.split('.')[1], 'base64url').toString())).includes(u), 'bilette kullanıcı kimliği yok');
});

test('bilet: uygulama oturum bileti (genel JWT anahtarı) oyun bileti olarak geçmez', async () => {
  const jwt = (await import('jsonwebtoken')).default;
  const forged = jwt.sign({ sid: 's1', pid: 'p1' }, process.env.JWT_SECRET, { audience: 'gc:g1', expiresIn: 60 });
  assert.equal(t.readGameToken(forged, 'g1'), null);
});

test('sağlayıcı imzası: içerik değişince imza değişir; sabit zamanlı karşılaştırma', () => {
  const a = t.providerSignature('k', { sessionId: 's', eventId: 'e', ts: 1, ranking: ['p1', 'p2'] });
  const b = t.providerSignature('k', { sessionId: 's', eventId: 'e', ts: 1, ranking: ['p2', 'p1'] });
  assert.notEqual(a, b);
  assert.equal(t.safeEqual(a, a), true);
  assert.equal(t.safeEqual(a, b), false);
  assert.equal(t.safeEqual(a, 'kısa'), false);
});

test('oyun sayfası olay verisi: yalnız düz alanlar, sınırlı boyut', () => {
  assert.equal(flatPayload(null), null);
  assert.equal(flatPayload([1, 2]), null);
  const p = flatPayload({ score: 12, ok: true, name: 'x'.repeat(500), nested: { a: 1 }, 'bad key': 1, __proto__x: 2 });
  assert.equal(p.score, 12); assert.equal(p.ok, true); assert.equal(p.name.length, 200);
  assert.equal(p.nested, undefined); assert.equal(p['bad key'], undefined);
});

test('motor sıralaması: TEK sonuç sırası (oyundan çıkanlar hariç), Ludo kazanan', () => {
  const tek = { game_type: 'tek', state: { result: [{ userId: 'b', rank: 2 }, { userId: 'a', rank: 1 }, { userId: 'c', rank: 3, left: true }] } };
  assert.deepEqual(engineRanking(tek), ['a', 'b']);
  assert.deepEqual(engineRanking({ game_type: 'ludo', winner_id: 'w', state: {} }), ['w']);
  assert.deepEqual(engineRanking({ game_type: 'ludo', winner_id: null, state: {} }), []);
});

// ---------------- finans sınırı (statik) ----------------
const DIR = new URL('../src/modules/game_center/', import.meta.url).pathname;
const files = readdirSync(DIR).filter((f) => f.endsWith('.js'));
const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

test('finans sınırı: Coin servisini yalnız coin_adapter.js içe aktarır', () => {
  for (const f of files) {
    const src = strip(readFileSync(join(DIR, f), 'utf8'));
    const imports = /activity_coins|game_economy|wallet\.service|finance/.test(src.match(/^import .*$/gm)?.join('\n') ?? '');
    if (f === 'coin_adapter.js') assert.ok(/activity_coins\.service\.js/.test(src));
    else assert.equal(imports, false, `${f} finans servisini doğrudan içe aktarmamalı`);
  }
});

test('finans sınırı: Game Center bakiye yazmaz, mali defter silmez/değiştirmez', () => {
  const bad = [
    /UPDATE\s+users\b/i, /\bcoins\s*=\s*coins/i, /INSERT\s+INTO\s+(wallet_transactions|activity_ledger|financial_audit_logs|silver_transactions)/i,
    /(DELETE\s+FROM|UPDATE)\s+(activity_ledger|wallet_transactions|financial_audit_logs)/i, /\bdiamonds?\s*=|\bbeans?\s*=|\bwip_/i,
  ];
  for (const f of files) {
    const src = strip(readFileSync(join(DIR, f), 'utf8'));
    for (const re of bad) assert.equal(re.test(src), false, `${f}: ${re}`);
  }
});

test('finans sınırı: Coin hareketi yalnız applyOn üzerinden ve oturuma bağlı işlem kimliğiyle', () => {
  const src = readFileSync(join(DIR, 'coin_adapter.js'), 'utf8');
  assert.equal((src.match(/applyOn\(/g) ?? []).length, 1);
  for (const k of ['entry', 'refund', 'win']) assert.ok(src.includes(`\${sessionId}:${k}:\${userId}`), k);
});

test('yayın denetimi: masasız (direct) oyun; Coin\'li ise yalnız imzalı harici sağlayıcı, başka biçimle karışmaz', async () => {
  const king = html5({ provider_kind: 'external', play_modes: ['direct'], economy: 'pool', entry_options: [100, 500], result_source: 'provider_signed',
    provider_secret_env: 'GC_X', compliance: { approved: true }, payout_bps: [7000, 3000], house_fee_bps: 1000 });
  assert.deepEqual(publishErrors(king, { GC_X: 'k' }), []);
  assert.ok(publishErrors({ ...king, play_modes: ['direct', 'lobby'] }, { GC_X: 'k' }).some((x) => /birlikte yayınlanamaz/.test(x)));
  assert.ok(publishErrors(html5({ play_modes: ['direct'], economy: 'fee', entry_options: [10] })).some((x) => /imzalı harici sağlayıcı/.test(x)));
  assert.ok(publishErrors({ ...king, min_players: 1 }, { GC_X: 'k' }).some((x) => /en az 2 oyuncu/.test(x)));
  assert.ok(publishErrors({ ...king, mechanic: 'chance' }, { GC_X: 'k' }).some((x) => /Şansa dayalı/.test(x)), 'şans + havuz masasızda da kapalı');
  assert.deepEqual(publishErrors(html5({ play_modes: ['direct'], min_players: 1 })), [], 'ücretsiz masasız HTML5 oyun');
  const { roundState, directPlayable } = await import('../src/modules/game_center/direct.service.js');
  assert.equal(directPlayable({ play_modes: ['direct'], provider_kind: 'external', economy: 'pool', result_source: 'provider_signed' }), true);
  assert.equal(directPlayable({ play_modes: ['direct'], provider_kind: 'internal_html5', economy: 'fee', result_source: 'none' }), false);
  assert.equal(directPlayable({ play_modes: ['lobby'], provider_kind: 'external', economy: 'free' }), false);
  const st = roundState([
    { user_id: 'a', session_id: 's1', kind: 'round_entry', amount: '-500', pid: 'pa' },
    { user_id: 'b', session_id: 's2', kind: 'round_entry', amount: '-500', pid: 'pb' },
    { user_id: 'c', session_id: 's3', kind: 'round_entry', amount: '-500', pid: 'pc' },
    { user_id: 'c', session_id: 's3', kind: 'round_refund', amount: '500', pid: 'pc' },
  ]);
  assert.equal(st.pool, 1000n, 'havuz = giriş − iade');
  assert.deepEqual(st.live.map((e) => e.pid), ['pa', 'pb']);
  assert.equal(st.amount, 500n);
  assert.ok(st.entrants.has('c'), 'iade edilen oyuncu aynı tura yeniden giremez');
});
