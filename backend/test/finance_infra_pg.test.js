// Finans altyapısı (migration 151–155) — gerçek PostgreSQL. Gerçek ödeme / ağ YOK. Yalnız izole test veritabanı.
//
// Kanıtlanan:
//  F1  kur: ilk kur geçerli; bant dışı değişim beklemeye düşer, owner onayıyla geçerli olur; kur satırı değiştirilemez,
//      silinemez; bayat kur kullanılmaz; kur zorunluyken kur yoksa sipariş 503 (fx_unavailable); aynı bülten iki kez yazılmaz
//  F2  sipariş anlık görüntüsü: market TR, beyan edilen ülke ayrı, USD ref o anki kurla; yeni kur eski siparişi değiştirmez;
//      sipariş tutarı / kur sütunları sonradan değiştirilemez; sağlayıcı komisyonu bir kez yazılır
//  F3  KYC kapısı: anahtar kapalıyken eski akış (ama şifreli), açıkken kimliksiz çekim yok, geçersiz IBAN yok, üçüncü kişi
//      IBAN incelemeye düşer ve para düşmez, kendi IBAN'ı geçer; owner onayı belge referansı ister; tam IBAN görüntüleme
//      kayda geçer ve kayıtta IBAN yok; bayiye Fasulye aktarımı kimliksiz durur
//  F4  iade: tam/kısmi, harcanmış Coin → borç (bakiye eksiye düşmez), toplam sınırı, aynı sağlayıcı bildirimi tekrarında
//      ikinci kayıt yok / farklı tutarla 409; ters ibraz: kısıtlama, kaybedilince ters kayıt + ban + cihaz listesi (IP yok),
//      lehe dönünce Coin iadesi + borç silme + ban kaldırma; borç sonraki yüklemede mahsup (web), eşzamanlı mahsup tek sefer;
//      hakediş bekletme kaydı ödeme sorgusunun koşulunda görünür; hediye / satın alma kısıtı
//  F5  mutabakat kontrolleri bu testin kayıtlarında fark bulmaz; muhasebe görünümünde her fiş borç = alacak;
//      TR ve AZ kullanıcı aynı paket / aynı Coin / aynı pazar (TR)
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const skip = !process.env.DATABASE_URL && 'DATABASE_URL yok';
process.env.JWT_SECRET ||= 'finance-infra-pg-test-secret-0123456789';
process.env.FIREWALL_ENABLED = 'false';
process.env.NODE_ENV ||= 'test';
// Test anahtarları (rastgele, yalnız bu süreçte).
process.env.FIN_DATA_KEYS = JSON.stringify({ t1: crypto.randomBytes(32).toString('base64') });
process.env.FIN_DATA_KEY_ID = 't1';
process.env.FIN_HASH_KEY = crypto.randomBytes(32).toString('base64');
const rnd = () => crypto.randomBytes(5).toString('hex');
const IBAN_SELF = 'TR330006100519786457841326';
const IBAN_OTHER = 'AZ21NABZ00000000137010001944';

describe('Finans altyapısı (PostgreSQL)', { skip, timeout: 180000 }, () => {
  let db; let fx; let sw; let snap; let kyc; let usd; let disp; let pay; let checks; let ban; let resetFinCrypto;
  let owner; const mine = [];

  const mkUser = async ({ coins = 0, usd: usdCents = 0, country = null, phone = true } = {}) => {
    const n = 'fi_' + rnd();
    const id = (await db.query(
      `INSERT INTO users(username, display_name, coins, usd_cents, country_code, phone_verified_at) VALUES($1,$1,$2,$3,$4,$5) RETURNING id`,
      [n, String(coins), String(usdCents), country, phone ? new Date() : null],
    )).rows[0].id;
    if (usdCents) {
      // Fasulye bakiyesi defterle tutarlı başlasın (mutabakat kontrolü bu kullanıcıda fark görmesin).
      await db.query(`INSERT INTO usd_transactions(user_id, type, amount_cents, balance_after, ref_type, ref_id, note) VALUES($1,'salary',$2,$2,'test',$3,'test')`,
        [id, String(usdCents), crypto.randomUUID()]);
    }
    mine.push(id);
    return id;
  };
  const coinsOf = async (id) => BigInt((await db.query(`SELECT coins FROM users WHERE id = $1`, [id])).rows[0].coins);
  const usdOf = async (id) => BigInt((await db.query(`SELECT usd_cents FROM users WHERE id = $1`, [id])).rows[0].usd_cents);
  const setSw = (key, value) => sw.setSwitch(owner, key, value);
  // Ödenmiş web siparişi (Coin'i fulfillOrder yazar → gerçek yol).
  const paidOrder = async (userId, { coins = 7000n, amount = 4299n } = {}) => {
    const no = `FI${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
    const s = await snap.orderSnapshot({ userId, priceMinor: amount });
    await db.query(
      `INSERT INTO payment_orders(order_no, kind, user_id, package_code, coins, bonus_coins, price_try, amount_minor, currency, provider, status, expires_at,
         market_code, user_declared_country, usd_ref_cents, fx_rate_id, fx_rate_micro, fx_quote)
       VALUES($1,'user',$2,'p1',$3,0,42.99,$4,'TRY','paytr','created',NOW() + INTERVAL '30 minutes',$5,$6,$7,$8,$9,$10)`,
      [no, userId, String(coins), String(amount), s.market_code, s.user_declared_country, s.usd_ref_cents, s.fx_rate_id, s.fx_rate_micro, s.fx_quote],
    );
    const out = await db.tx((c) => pay.fulfillOrder(c, { orderNo: no, provider: 'paytr', providerRef: no, amountMinor: amount, currency: 'TRY' }));
    return { no, out };
  };
  const rejects = async (p, re) => { await assert.rejects(p, (e) => { assert.match(`${e.appCode ?? ''} ${e.message}`, re); return true; }); };

  before(async () => {
    db = await import('../src/infrastructure/database/database.js');
    fx = await import('../src/modules/finance/fx.service.js');
    sw = await import('../src/modules/finance/finance_switches.service.js');
    snap = await import('../src/modules/finance/snapshot.service.js');
    kyc = await import('../src/modules/finance/kyc.service.js');
    usd = await import('../src/modules/wallet/usd_wallet.service.js');
    disp = await import('../src/modules/finance/disputes.service.js');
    pay = await import('../src/modules/payments/payments.service.js');
    checks = await import('../src/modules/finance/finance_checks.service.js');
    ban = await import('../src/modules/users/ban.service.js');
    ({ resetFinCrypto } = await import('../src/modules/finance/fin_crypto.js'));
    resetFinCrypto();
    owner = await mkUser();
    await db.query(`UPDATE users SET role = 'owner' WHERE id = $1`, [owner]).catch(() => {});
    // Bu dosya anahtarları kendi açıp kapatır; diğer test dosyaları varsayılanla (hepsi kapalı) çalışır.
    // Beta kilidi anahtarları (LOCK_KEYS) yalnız kilit ekranından değişir; burada dokunulmaz (finance_lock_pg sınar).
    for (const k of Object.keys(sw.SWITCH_DEFAULTS).filter((x) => !sw.LOCK_KEYS.includes(x))) await setSw(k, sw.SWITCH_DEFAULTS[k]);
  });

  after(async () => {
    if (!db) return;
    for (const k of Object.keys(sw.SWITCH_DEFAULTS).filter((x) => !sw.LOCK_KEYS.includes(x))) await setSw(k, sw.SWITCH_DEFAULTS[k]).catch(() => {});
    await db.closeDb();
  });

  test('F1 kur: ilk kur geçerli, bant dışı beklemede, owner onayı, değiştirilemez, bayat kullanılmaz, kur yoksa sipariş durur', async () => {
    // Bu test kur geçmişini kendi para birimiyle (EUR) sınar; TRY'yi aşağıdaki testlere bırakır.
    const q = 'EUR';
    const base = (await db.query(`SELECT COUNT(*)::int AS n FROM fx_rates WHERE quote = 'EUR'`)).rows[0].n;
    const a = await fx.recordRate({ quote: q, rateMicro: 55_000_000n, source: 'manual', createdBy: owner, note: 'test' });
    if (base === 0) assert.equal(a.rate.status, 'active', 'önceki kur yoksa doğrudan geçerli');
    const cur = await fx.currentRate(q);
    const b = await fx.recordRate({ quote: q, rateMicro: BigInt(cur.rate_micro) * 110n / 100n, source: 'manual', createdBy: owner, note: '%10 sıçrama' });
    assert.equal(b.rate.status, 'pending', '%10 değişim (bant 300 bps) beklemeye düşer');
    assert.equal(String((await fx.currentRate(q)).id), String(cur.id), 'bekleyen kur kullanılmaz');
    const ok = await fx.decideRate(owner, b.rate.id, true, 'kontrol edildi');
    assert.equal(ok.status, 'active');
    assert.equal(String((await fx.currentRate(q)).id), String(b.rate.id));
    await rejects(fx.decideRate(owner, b.rate.id, true), /zaten sonuçlanmış/);
    await assert.rejects(db.query(`UPDATE fx_rates SET rate_micro = 1 WHERE id = $1`, [b.rate.id]), /değiştirilemez|immutable/i);
    await assert.rejects(db.query(`DELETE FROM fx_rates WHERE id = $1`, [b.rate.id]), /silinemez|değiştirilemez|immutable/i);
    // Bayatlık: 96 saatten eski geçerlilik başlangıcı → kur yok sayılır.
    assert.equal(await fx.currentRate(q, { now: Date.now() + 200 * 3600e3 }), null);
    await rejects(fx.requireRate(q, { now: Date.now() + 200 * 3600e3 }), /fx_unavailable/);
    // Aynı TCMB bülteni ikinci kez yazılmaz.
    const ref = { bulletinDate: `2099-01-${String(1 + Math.floor(Math.random() * 27)).padStart(2, '0')}`, bulletinNo: rnd() };
    const t1 = await fx.recordRate({ quote: 'AZN', rateMicro: 1_700_000n, source: 'cba', sourceRef: ref, validFrom: new Date() });
    const t2 = await fx.recordRate({ quote: 'AZN', rateMicro: 1_700_000n, source: 'cba', sourceRef: ref, validFrom: new Date() });
    assert.equal(t2.duplicate, true);
    assert.equal(String(t2.rate.id), String(t1.rate.id));
    const logs = (await db.query(`SELECT COUNT(*)::int AS n FROM financial_audit_logs WHERE reference_type = 'fx_rate' AND reference_id = $1`, [String(b.rate.id)])).rows[0].n;
    assert.equal(logs, 2, 'kur kaydı + onay denetim kaydında');
  });

  test('F2 sipariş anlık görüntüsü: TR pazarı, USD ref sabit, yeni kur eskiyi değiştirmez, satır kilitli; kur zorunluyken kur yoksa 503', async () => {
    // TRY kuru: yoksa/bayatsa 51,00 elle girilir (bant içinde değilse onaylanır).
    let cur = await fx.currentRate('TRY');
    if (!cur) {
      const r = await fx.manualRate(owner, { quote: 'TRY', rate: '51,00', note: 'test referans' });
      if (r.rate.status === 'pending') await fx.decideRate(owner, r.rate.id, true, 'test');
      cur = await fx.currentRate('TRY');
    }
    const trUser = await mkUser({ country: 'TR' });
    const azUser = await mkUser({ country: 'AZ' });
    const s1 = await snap.orderSnapshot({ userId: trUser, priceMinor: 4299n });
    const s2 = await snap.orderSnapshot({ userId: azUser, priceMinor: 4299n });
    assert.equal(s1.market_code, 'TR'); assert.equal(s2.market_code, 'TR', 'AZ kullanıcı da TR pazarında (tek ekonomi)');
    assert.equal(s1.user_declared_country, 'TR'); assert.equal(s2.user_declared_country, 'AZ', 'beyan ayrı saklanır');
    assert.equal(s1.usd_ref_cents, s2.usd_ref_cents, 'aynı paket aynı USD referans');
    const { no } = await paidOrder(azUser);
    const before = (await db.query(`SELECT usd_ref_cents, fx_rate_id, fx_rate_micro, market_code FROM payment_orders WHERE order_no = $1`, [no])).rows[0];
    assert.equal(before.market_code, 'TR');
    assert.equal(String(before.fx_rate_id), String(cur.id));
    // Yeni kur (bant içi) → eski sipariş aynı kalır.
    const nr = await fx.recordRate({ quote: 'TRY', rateMicro: BigInt(cur.rate_micro) + 100_000n, source: 'manual', createdBy: owner, note: 'küçük değişim' });
    assert.equal(nr.rate.status, 'active');
    const afterRow = (await db.query(`SELECT usd_ref_cents, fx_rate_id FROM payment_orders WHERE order_no = $1`, [no])).rows[0];
    assert.equal(afterRow.usd_ref_cents, before.usd_ref_cents);
    assert.equal(String(afterRow.fx_rate_id), String(before.fx_rate_id));
    await assert.rejects(db.query(`UPDATE payment_orders SET usd_ref_cents = 1 WHERE order_no = $1`, [no]), /değiştirilemez/);
    await assert.rejects(db.query(`UPDATE payment_orders SET amount_minor = 1 WHERE order_no = $1`, [no]), /değiştirilemez/);
    await db.query(`UPDATE payment_orders SET provider_fee_minor = 120, provider_fee_currency = 'TRY' WHERE order_no = $1`, [no]);
    await assert.rejects(db.query(`UPDATE payment_orders SET provider_fee_minor = 99 WHERE order_no = $1`, [no]), /bir kez yazılır/);
    // TR ve AZ kullanıcı aynı paketle aynı Coin'i alır.
    assert.equal(await coinsOf(azUser), 7000n);
    // Kur zorunluluğu: anahtar açık + kur bayat → sipariş anlık görüntüsü reddedilir. Sabit 52 TL kuru (migration 164,
    // 22.06.2027'ye kadar) süresince kur bayatlamaz; bayatlık bu sürenin sonrasında denenir.
    const STALE_AT = Date.parse('2028-01-01T00:00:00Z');
    await setSw('fx_required_for_orders', true);
    try {
      await rejects(snap.orderSnapshot({ userId: trUser, priceMinor: 4299n, now: STALE_AT }), /fx_unavailable/);
      assert.ok((await snap.orderSnapshot({ userId: trUser, priceMinor: 4299n })).usd_ref_cents, 'geçerli kurla açılır');
      // Ödenmiş Play satın alması kur yok diye reddedilmez (enforce:false), USD ref boş kalır.
      const p = await snap.orderSnapshot({ userId: trUser, priceMinor: 4299n, enforce: false, now: STALE_AT });
      assert.equal(p.usd_ref_cents, null);
    } finally { await setSw('fx_required_for_orders', false); }
  });

  test('F3 KYC + IBAN: kapalıyken şifreli eski akış; açıkken kimliksiz/geçersiz/üçüncü kişi çekim yok; kendi IBAN geçer; görüntüleme kayıtlı', async () => {
    const u = await mkUser({ usd: 50_000 });
    const min = BigInt((await db.query(`SELECT value FROM app_config WHERE key = 'usdWithdrawMinCents'`)).rows[0]?.value ?? 1000);
    const amt = min > 2000n ? min : 2000n;
    // Anahtar kapalı: eski davranış, ama ödeme bilgisi şifreli + maskeli saklanır.
    const w0 = await usd.requestWithdrawal(u, { cents: amt, method: 'IBAN', account: `Ahmet Yılmaz ${IBAN_SELF}` });
    const row0 = (await db.query(`SELECT account, account_enc, account_hash, kyc_checked FROM usd_withdrawals WHERE id = $1`, [w0.id])).rows[0];
    assert.ok(row0.account_enc, 'şifreli');
    assert.ok(!row0.account.includes('0519786457841'), 'düz sütunda tam IBAN yok');
    assert.equal(row0.kyc_checked, false);
    const view = await usd.withdrawalAccount(owner, w0.id);
    assert.match(view.account, new RegExp(IBAN_SELF));
    const lg = (await db.query(`SELECT metadata::text AS m FROM financial_audit_logs WHERE action = 'usd_withdraw_account_view' AND reference_id = $1`, [w0.id])).rows;
    assert.equal(lg.length, 1, 'tam görüntüleme kayıtlı');
    assert.ok(!lg[0].m.includes('0519786457841'), 'denetim kaydında tam IBAN yok');

    await setSw('withdraw_kyc_required', true);
    try {
      const bal = await usdOf(u);
      await rejects(usd.requestWithdrawal(u, { cents: amt, method: 'IBAN', account: `Ahmet Yılmaz ${IBAN_SELF}` }), /kyc_required/);
      assert.equal(await usdOf(u), bal, 'kimliksiz: para düşmedi');
      await kyc.approveKyc(owner, u, { legalName: 'Ahmet Yılmaz', idCountry: 'TR', documentType: 'national_id', documentRef: 'test-ref-1' });
      const kl = (await db.query(`SELECT metadata::text AS m FROM financial_audit_logs WHERE action = 'kyc_profile_approved' AND user_id = $1`, [u])).rows[0].m;
      assert.ok(!kl.includes('Ahmet Yılmaz') && kl.includes('A**** Y*****'), 'kayıtta yalnız maskeli ad');
      await rejects(usd.requestWithdrawal(u, { cents: amt, method: 'IBAN', account: 'Ahmet Yılmaz TR330006100519786457841327' }), /iban_invalid/);
      // Üçüncü kişi IBAN'ı: incelemeye düşer, para düşmez, hesap kaydı kalır.
      await rejects(usd.requestWithdrawal(u, { cents: amt, method: 'IBAN', account: `Mehmet Kaya ${IBAN_OTHER}` }), /payout_account_review/);
      assert.equal(await usdOf(u), bal);
      const review = (await db.query(`SELECT * FROM payout_accounts WHERE user_id = $1 AND ownership = 'third_party'`, [u])).rows[0];
      assert.equal(review.status, 'review');
      assert.ok(!String(review.account_masked).includes('137010001'), 'maskeli');
      await rejects(kyc.decidePayoutAccount(owner, review.id, { approve: true }), /belge/);
      // Kendi adına IBAN: geçer, kimlik kontrolü işaretli.
      const w1 = await usd.requestWithdrawal(u, { cents: amt, method: 'IBAN', account: `Yılmaz Ahmet ${IBAN_SELF}` });
      const row1 = (await db.query(`SELECT kyc_checked, payout_account_id FROM usd_withdrawals WHERE id = $1`, [w1.id])).rows[0];
      assert.equal(row1.kyc_checked, true);
      assert.ok(row1.payout_account_id);
      assert.equal(await usdOf(u), bal - amt);
      // Kimlik geri alınınca aynı hesapla yeni talep oluşmaz.
      await kyc.revokeKyc(owner, u, 'test geri alma');
      await rejects(usd.requestWithdrawal(u, { cents: amt, method: 'IBAN', account: `Ahmet Yılmaz ${IBAN_SELF}` }), /kyc_required/);
    } finally { await setSw('withdraw_kyc_required', false); }

    // Fasulye → bayi aktarımı kapısı.
    const dOwner = await mkUser();
    const dealer = (await db.query(`INSERT INTO dealer_accounts(name, owner_user_id) VALUES($1,$2) RETURNING id`, ['fi_bayi_' + rnd(), dOwner])).rows[0].id;
    const sender = await mkUser({ usd: 50_000 });
    const dmin = BigInt((await db.query(`SELECT value FROM app_config WHERE key = 'usdDealerMinCents'`)).rows[0]?.value ?? 500);
    await setSw('dealer_transfer_kyc_required', true);
    try {
      await rejects(usd.transferToDealer(sender, { dealerId: dealer, cents: dmin > 1000n ? dmin : 1000n }), /kyc_required/);
      assert.equal(await usdOf(sender), 50_000n);
      await kyc.approveKyc(owner, sender, { legalName: 'Ayşe Demir', documentRef: 'test-ref-2' });
      const t = await usd.transferToDealer(sender, { dealerId: dealer, cents: dmin > 1000n ? dmin : 1000n });
      assert.ok(t.id);
    } finally { await setSw('dealer_transfer_kyc_required', false); }
  });

  test('F4a iade: tam / kısmi, harcanmış Coin borca, toplam sınırı, tekrar bildirim, mahsup tek sefer', async () => {
    const u = await mkUser();
    const { no } = await paidOrder(u);
    assert.equal(await coinsOf(u), 7000n);
    await db.query(`UPDATE users SET coins = coins - 5000 WHERE id = $1`, [u]); // 5000 Coin harcandı (hediye benzetimi)
    await db.query(`INSERT INTO wallet_transactions(user_id, transaction_type, coin_amount, description) VALUES($1,'gift_sent',-5000,'test harcama')`, [u]);
    const r1 = await disp.openDispute(owner, { orderNo: no, kind: 'partial_refund', amountMinor: 2150n, providerRef: 'rf-' + rnd() });
    assert.equal(r1.dispute.status, 'completed');
    assert.equal(r1.dispute.coinsTarget, '3500');
    assert.equal(await coinsOf(u), 0n, 'bakiye eksiye düşmez');
    assert.equal(r1.dispute.coinsDebt, '1500', 'kalan borç');
    // Aynı bildirim tekrar: yeni kayıt yok. Aynı referans farklı tutar: 409.
    const ref = 'rf-' + rnd();
    const a = await disp.openDispute(owner, { orderNo: no, kind: 'partial_refund', amountMinor: 1000n, providerRef: ref });
    const b = await disp.openDispute(owner, { orderNo: no, kind: 'partial_refund', amountMinor: 1000n, providerRef: ref });
    assert.equal(b.already, true); assert.equal(b.dispute.id, a.dispute.id);
    await rejects(disp.openDispute(owner, { orderNo: no, kind: 'partial_refund', amountMinor: 999n, providerRef: ref }), /dispute_conflict/);
    // Toplam sınırı: 2150 + 1000 kullanıldı, kalan 1149; 1200 reddedilir.
    await rejects(disp.openDispute(owner, { orderNo: no, kind: 'partial_refund', amountMinor: 1200n }), /dispute_over_limit/);
    const debt = (await db.query(`SELECT SUM(coins_owed - coins_recovered)::bigint AS s FROM coin_debts WHERE user_id = $1 AND status = 'open'`, [u])).rows[0].s;
    assert.ok(BigInt(debt) > 0n);
    // Sonraki web yüklemesi borcu mahsup eder; aynı referansla eşzamanlı iki mahsup tek sefer düşer.
    const { out } = await paidOrder(u);
    assert.ok(BigInt(out.debtOffset ?? out.event?.debtOffset ?? 0) > 0n || (await coinsOf(u)) === 7000n - BigInt(debt));
    assert.equal(await coinsOf(u), 7000n - BigInt(debt));
    const open = (await db.query(`SELECT COUNT(*)::int AS n FROM coin_debts WHERE user_id = $1 AND status = 'open'`, [u])).rows[0].n;
    assert.equal(open, 0, 'borç kapandı');
    const off = (await db.query(`SELECT COUNT(*)::int AS n FROM wallet_transactions WHERE user_id = $1 AND transaction_type = 'debt_offset'`, [u])).rows[0].n;
    assert.equal(off, 1);

    const v = await mkUser();
    const { no: no2 } = await paidOrder(v);
    await db.query(`UPDATE users SET coins = 0 WHERE id = $1`, [v]);
    await db.query(`INSERT INTO wallet_transactions(user_id, transaction_type, coin_amount, description) VALUES($1,'gift_sent',-7000,'test')`, [v]);
    await disp.openDispute(owner, { orderNo: no2, kind: 'refund' });
    await db.query(`UPDATE users SET coins = 9000 WHERE id = $1`, [v]);
    await db.query(`INSERT INTO wallet_transactions(user_id, transaction_type, coin_amount, description) VALUES($1,'admin_test_credit',9000,'test')`, [v]).catch(() => {});
    const res = await Promise.allSettled([1, 2, 3].map(() => db.tx((c) => disp.offsetCoinDebt(c, v, { refType: 'test', refId: 'same-ref' }))));
    const total = res.filter((x) => x.status === 'fulfilled').reduce((s, x) => s + x.value.offset, 0n);
    assert.equal(total, 7000n, 'eşzamanlı aynı referans: borç bir kez düşer');
    assert.equal(await coinsOf(v), 2000n);
  });

  test('F4b ters ibraz: kısıtlama, kaybedilince ters kayıt + ban + cihaz listesi (IP yok), lehe dönünce geri alınır', async () => {
    const u = await mkUser({ country: 'AZ' });
    const rel = await mkUser();
    const { no } = await paidOrder(u);
    // Ortak cihaz kimliği (güçlü sinyal) + yalnız ortak IP (zayıf sinyal; listeye girmemeli).
    const dev = 'dev-' + rnd();
    const sess = (uid, d, ip) => db.query(`INSERT INTO user_sessions(user_id, device_id, refresh_hash, ip, expires_at) VALUES($1,$2,$3,$4,NOW() + INTERVAL '1 day')`,
      [uid, d, crypto.randomBytes(32).toString('hex'), ip]);
    await sess(u, dev, '10.1.1.1');
    await sess(rel, dev, '10.1.1.1');
    const ipOnly = await mkUser();
    await sess(ipOnly, 'dev-' + rnd(), '10.1.1.1'); // yalnız aynı IP (ortak Wi-Fi), farklı cihaz

    const o = await disp.openDispute(owner, { orderNo: no, kind: 'chargeback', providerRef: 'cb-' + rnd(), restrict: true });
    assert.equal(o.dispute.status, 'open');
    assert.equal(await coinsOf(u), 7000n, 'açık ters ibrazda Coin\'e dokunulmaz');
    await rejects(disp.assertNotRestricted(db.query, u, 'gift_send'), /finance_restricted/);
    await rejects(disp.assertNotRestricted(db.query, u, 'purchase'), /finance_restricted/);
    await rejects(disp.decideDispute(owner, o.dispute.id, { outcome: 'lost' }), /suspend gerekli/);
    const lost = await disp.decideDispute(owner, o.dispute.id, { outcome: 'lost' }, { suspend: ban.suspendUser });
    assert.equal(lost.status, 'lost');
    assert.equal(await coinsOf(u), 0n);
    const st = (await db.query(`SELECT account_status, ban_reason FROM users WHERE id = $1`, [u])).rows[0];
    assert.equal(st.account_status, 'banned'); assert.equal(st.ban_reason, `chargeback:${o.dispute.id}`);
    const q = (await db.query(`SELECT related_user_id, status FROM device_review_queue WHERE dispute_id = $1`, [o.dispute.id])).rows;
    assert.ok(q.some((r) => r.related_user_id === rel), 'ortak cihazlı hesap inceleme listesinde');
    assert.ok(!q.some((r) => r.related_user_id === ipOnly), 'yalnız IP/Wi-Fi ortaklığı listeye girmez');
    assert.ok(q.every((r) => r.status === 'open'), 'otomatik işlem yok, yalnız liste');
    const relSt = (await db.query(`SELECT account_status FROM users WHERE id = $1`, [rel])).rows[0].account_status;
    assert.equal(relSt, 'active', 'ilişkili hesaba otomatik yasak yok');
    // Lehe dönüş: Coin geri, kısıtlama kalkar, bu gerekçeli ban kalkar.
    const won = await disp.decideDispute(owner, o.dispute.id, { outcome: 'won', evidenceRef: 'temsil-belgesi' }, { suspend: ban.suspendUser });
    assert.equal(won.status, 'won');
    assert.equal(await coinsOf(u), 7000n);
    assert.equal((await db.query(`SELECT account_status FROM users WHERE id = $1`, [u])).rows[0].account_status, 'active');
    assert.equal(await disp.hasRestriction(db.query, u, 'gift_send'), false);
    await assert.rejects(db.query(`DELETE FROM payment_disputes WHERE id = $1`, [o.dispute.id]), /silinemez|değiştirilemez|append/i);
    await assert.rejects(db.query(`UPDATE payment_disputes SET status = 'open' WHERE id = $1`, [o.dispute.id]), /geçiş|değiştirilemez|transition/i);
  });

  test('F4c hakediş bekletme: kayıt, dönem ödemesinin kullandığı küme ve SQL koşulunda görünür; kaldırılınca kalkar', async () => {
    const held = await mkUser();
    const r = await disp.addRestriction(owner, { userId: held, kind: 'payout', reason: 'ters ibraz incelemesi' });
    const set = await disp.payoutHeldUsers(db.query);
    assert.ok(set.has(held));
    const sqlHeld = (await db.query(`SELECT ${disp.PAYOUT_HELD_SQL('$1::uuid')} AS h`, [held])).rows[0].h;
    assert.equal(sqlHeld, true);
    assert.ok(r.id);
    await disp.liftRestriction(owner, r.id, 'inceleme bitti');
    assert.equal((await db.query(`SELECT ${disp.PAYOUT_HELD_SQL('$1::uuid')} AS h`, [held])).rows[0].h, false);
  });

  test('F5 mutabakat: bu testin kayıtlarında fark yok; muhasebe fişleri dengeli; rapor TRY ve USD\'yi ayrı verir', async () => {
    const res = await checks.runFinanceChecks();
    for (const c of res.checks) {
      assert.equal(c.error, null, `${c.key} sorgusu çalışmalı: ${c.error}`);
      const s = JSON.stringify(c.sample);
      for (const id of mine) assert.ok(!s.includes(id), `${c.key}: test kullanıcısında fark (${id})`);
    }
    const unbalanced = (await db.query(`SELECT entry_id, unit, SUM(amount) AS s FROM fin_journal GROUP BY entry_id, unit HAVING SUM(amount) <> 0 LIMIT 5`)).rows;
    assert.deepEqual(unbalanced, [], 'her fiş borç = alacak');
    const legs = (await db.query(`SELECT COUNT(DISTINCT unit)::int AS n FROM fin_journal`)).rows[0].n;
    assert.ok(legs >= 2, 'birimler ayrı (Coin / Fasulye ayrı havuz)');
    const rep = await checks.financeReport({ from: new Date(Date.now() - 86400e3).toISOString(), to: new Date(Date.now() + 60e3).toISOString() });
    const ch = JSON.stringify(rep);
    assert.match(ch, /try_kurus/); assert.match(ch, /usd_ref_cents/);
    assert.ok(rep.byCountry, 'ülkeye göre tahsilat raporu');
  });
});
