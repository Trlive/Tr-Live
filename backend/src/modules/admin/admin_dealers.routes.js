// Yönetici paneli — bayi işlemleri.
// Ortak yardımcılar ve import'lar: admin.shared.js
import { Router } from 'express';
import { approveTopupRequest, assertUser, auditStaff, bigAmount, dealerSell, fail, idempotent, oneOf, query, rejectTopupRequest, requireSuperAdmin, setDealerParent, text, topupRequestView, tx, uuid } from './admin.shared.js';
import { requireOwner } from '../../middleware/authentication/privilege.js';
import { PROMO_KINDS, PROMO_WEEK_START_SQL, WEEKLY_PROMO_LIMIT, assertWeeklyPromo, parsePromoTargets } from './dealer_promo.rules.js';

export const router = Router();

// ---------------- Bayi (yalnızca yönetici) ----------------
// Ajans ve bayi web paneli giriş bağlantıları (sunucu kurulumunda üretilir, PANEL_LINK_*). Yönetim panelinin bağlantısı
// bilerek burada YOK: yalnızca sunucu panelinde (şifreli) görünür. Tanımlı değilse (eski kurulum) null.
const panelLinkOk = (v) => (/^https:\/\/[^\s/]+\/[A-Za-z0-9]{24,64}$/.test(String(v ?? '')) ? String(v) : null);
router.get('/panel-links', requireSuperAdmin, (req, res) => {
  res.json({ agency: panelLinkOk(process.env.PANEL_LINK_AGENCY), dealer: panelLinkOk(process.env.PANEL_LINK_DEALER) });
});

// Web YÖNETİM paneli bağlantısı: yalnızca süper yöneticiye, uygulamada (Ayarlar → Web yönetim paneli). Ayrı uç: yönetim
// panelindeki ajans/bayi kopyalama kutusu bu bağlantıyı göstermez (ekran paylaşımında görünmesin). Denetim kaydına yazılır.
router.get('/panel-links/admin', requireSuperAdmin, async (req, res) => {
  const link = panelLinkOk(process.env.PANEL_LINK_ADMIN);
  await query(`INSERT INTO financial_audit_logs(admin_id, action, reference_type, metadata) VALUES($1,'panel_link_admin_view','system',$2)`,
    [req.user.id, JSON.stringify({ available: !!link })]);
  res.json({ admin: link });
});

router.get('/dealers', requireSuperAdmin, async (req, res) => {
  const r = await query(
    `SELECT d.*, u.username AS owner_username, p.name AS parent_name
       FROM dealer_accounts d
       LEFT JOIN users u ON u.id = d.owner_user_id
       LEFT JOIN dealer_accounts p ON p.id = d.parent_dealer_id
      ORDER BY d.created_at DESC LIMIT 200`,
  );
  res.json({ dealers: r.rows.map((d) => ({
    id: d.id, name: d.name, ownerUserId: d.owner_user_id, ownerUsername: d.owner_username,
    coinBalance: String(d.coin_balance), commissionBps: d.commission_bps, isActive: d.is_active, apiEnabled: d.api_enabled === true,
    // Ana bayi / alt bayi: parentDealerId doluysa bu bir ALT bayidir.
    parentDealerId: d.parent_dealer_id, parentName: d.parent_name,
    kind: d.parent_dealer_id ? 'sub' : 'main',
  })) });
});

/// Bir bayiyi alt bayi yapar ya da ana bayi konumuna döndürür.
///
/// `parentDealerId: null` → bağı kaldırır (bayi yeniden ana bayi olur).
/// En fazla iki kat kuralı setDealerParent içinde zorlanır.
router.post('/dealers/:dealerId/parent', requireSuperAdmin, async (req, res) => {
  const dealerId = uuid(req.params.dealerId, 'Bayi');
  const raw = req.body?.parentDealerId;
  const parentId = raw === null || raw === undefined || raw === '' ? null : uuid(raw, 'Ana bayi');
  const out = await tx((c) => setDealerParent(c, { dealerId, parentId }));
  await auditStaff({ query }, req.user.id, null, 'dealer_set_parent', { dealerId, parentId });
  res.json(out);
});

router.post('/dealers', requireSuperAdmin, async (req, res) => {
  const bps = req.body?.commissionBps === undefined ? 0 : Number(req.body.commissionBps);
  if (!Number.isInteger(bps) || bps < 0 || bps > 10000) throw fail('Komisyon 0-10000 (baz puan) arasında olmalı.');
  const ownerId = req.body?.ownerUserId ? uuid(req.body.ownerUserId, 'Sahip') : null;
  if (ownerId) await assertUser(ownerId);
  const r = await query(
    `INSERT INTO dealer_accounts(name, owner_user_id, commission_bps) VALUES($1,$2,$3) RETURNING id, name`,
    [text(req.body?.name, 'Bayi adı', { min: 2, max: 100, required: true }), ownerId, bps],
  );
  res.status(201).json({ dealer: r.rows[0] });
});

// Bayi stoğunu elle yükleme yalnızca işletme sahibine aittir (Paket 1).
router.post('/dealers/:dealerId/coins', requireSuperAdmin, requireOwner, idempotent('dealer_credit'), async (req, res) => {
  const dealerId = uuid(req.params.dealerId, 'Bayi');
  const amount = bigAmount(req.body?.amount, 'Bayi Coin miktarı');
  const result = await tx(async (c) => {
    const dealer = (await c.query(`SELECT * FROM dealer_accounts WHERE id = $1 FOR UPDATE`, [dealerId])).rows[0];
    if (!dealer) throw fail('Bayi bulunamadı.', 404);
    const before = BigInt(dealer.coin_balance);
    const balance = before + amount;
    // Tahsil edilen bedel (isteğe bağlı, TL): bayinin stok maliyetine eklenir (gelir-gider raporu). Boşsa maliyetsiz yükleme.
    const pt = req.body?.priceTry === undefined || req.body?.priceTry === null || req.body?.priceTry === '' ? null : String(req.body.priceTry).trim();
    if (pt !== null && !/^\d{1,12}(\.\d{1,2})?$/.test(pt)) throw fail('Bedel geçersiz (ör. 2500 ya da 2500.50).');
    await c.query(`UPDATE dealer_accounts SET coin_balance = $1, stock_cost_try = stock_cost_try + COALESCE($3::numeric, 0) WHERE id = $2`, [balance.toString(), dealer.id, pt]);
    await c.query(
      `INSERT INTO dealer_transactions(dealer_id, admin_id, type, coin_amount, description, cost_try, price_try) VALUES($1,$2,'credit',$3,$4,$5,$5)`,
      [dealer.id, req.user.id, amount.toString(), text(req.body?.description, 'Açıklama', { max: 200 }) || 'Admin bayi Coin yükleme', pt],
    );
    await c.query(
      `INSERT INTO financial_audit_logs(admin_id, action, reference_type, reference_id, amount_coins, balance_before, balance_after)
       VALUES($1,'dealer_credit','dealer',$2,$3,$4,$5)`,
      [req.user.id, dealer.id, amount.toString(), before.toString(), balance.toString()],
    );
    return { balance: balance.toString() };
  });
  res.json(result);
});

// Etkinlik / promosyon ödülü: yalnızca işletme sahibi, bayi ID'leriyle, tüm bayiler için haftalık 10.000.000 Coin sınırı.
// Bu haftanın kullanımı ve son ödüller.
router.get('/dealer-promos', requireSuperAdmin, requireOwner, async (req, res) => {
  const used = (await query(`SELECT COALESCE(SUM(coin_amount), 0)::text AS n FROM dealer_transactions WHERE type = 'promo' AND created_at >= ${PROMO_WEEK_START_SQL}`)).rows[0].n;
  const week = (await query(`SELECT ${PROMO_WEEK_START_SQL} AS s`)).rows[0].s;
  const r = await query(
    `SELECT t.id, t.coin_amount, t.description, t.created_at, d.name AS dealer_name, o.public_id AS dealer_public_id, a.username AS admin_username
       FROM dealer_transactions t JOIN dealer_accounts d ON d.id = t.dealer_id LEFT JOIN users o ON o.id = d.owner_user_id
       LEFT JOIN users a ON a.id = t.admin_id
      WHERE t.type = 'promo' ORDER BY t.created_at DESC LIMIT 100`,
  );
  res.json({
    weeklyLimit: WEEKLY_PROMO_LIMIT.toString(), usedThisWeek: used, remainingThisWeek: (WEEKLY_PROMO_LIMIT - BigInt(used) > 0n ? WEEKLY_PROMO_LIMIT - BigInt(used) : 0n).toString(),
    weekStartsAt: week,
    promos: r.rows.map((t) => ({ id: t.id, coinAmount: String(t.coin_amount), description: t.description, dealerName: t.dealer_name,
      dealerPublicId: t.dealer_public_id, adminUsername: t.admin_username, createdAt: t.created_at })),
  });
});

// Ödül ver: { dealerIds: "123456, 234567" | [..], amount (her bayiye), kind: event|promotion, title }.
// Hepsi ya da hiçbiri: bir ID bulunamazsa ya da sınır aşılırsa hiçbir bayiye yüklenmez.
router.post('/dealer-promos', requireSuperAdmin, requireOwner, idempotent('dealer_promo'), async (req, res) => {
  const ids = parsePromoTargets(req.body?.dealerIds);
  const amount = bigAmount(req.body?.amount, 'Ödül miktarı');
  const kind = oneOf(req.body?.kind, Object.keys(PROMO_KINDS), 'Ödül türü');
  const title = text(req.body?.title, 'Etkinlik / promosyon adı', { min: 3, max: 120, required: true });
  const result = await tx(async (c) => {
    // Aynı anda iki ödül isteği sınırı birlikte aşamasın.
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('dealer_promo_week'))`);
    const found = (await c.query(
      `SELECT d.id, d.name, d.coin_balance, d.is_active, o.public_id, lower(d.id::text) AS uid
         FROM dealer_accounts d LEFT JOIN users o ON o.id = d.owner_user_id
        WHERE lower(d.id::text) = ANY($1::text[]) OR o.public_id = ANY($1::text[])
        ORDER BY d.id FOR UPDATE OF d`,
      [ids.map((x) => (/-/.test(x) ? x.toLowerCase() : x))],
    )).rows;
    const missing = ids.filter((x) => !found.some((d) => d.uid === x.toLowerCase() || d.public_id === x));
    if (missing.length) throw fail(`Bayi bulunamadı: ${missing.join(', ')}`, 404);
    const passive = found.filter((d) => !d.is_active);
    if (passive.length) throw fail(`Durdurulmuş bayiye ödül verilemez: ${passive.map((d) => d.name).join(', ')}`);
    const total = amount * BigInt(found.length);
    const used = (await c.query(`SELECT COALESCE(SUM(coin_amount), 0)::text AS n FROM dealer_transactions WHERE type = 'promo' AND created_at >= ${PROMO_WEEK_START_SQL}`)).rows[0].n;
    const remaining = assertWeeklyPromo(used, total);
    const description = `${PROMO_KINDS[kind]}: ${title}`;
    const out = [];
    for (const d of found) {
      const before = BigInt(d.coin_balance);
      const balance = before + amount;
      await c.query(`UPDATE dealer_accounts SET coin_balance = $1 WHERE id = $2`, [balance.toString(), d.id]);
      await c.query(`INSERT INTO dealer_transactions(dealer_id, admin_id, type, coin_amount, description, cost_try) VALUES($1,$2,'promo',$3,$4,0)`,
        [d.id, req.user.id, amount.toString(), description]);
      await c.query(
        `INSERT INTO financial_audit_logs(admin_id, action, reference_type, reference_id, amount_coins, balance_before, balance_after, metadata)
         VALUES($1,'dealer_promo','dealer',$2,$3,$4,$5,$6)`,
        [req.user.id, d.id, amount.toString(), before.toString(), balance.toString(), JSON.stringify({ kind, title })],
      );
      out.push({ dealerId: d.id, dealerName: d.name, dealerPublicId: d.public_id, balance: balance.toString() });
    }
    return { dealers: out, total: total.toString(), remainingThisWeek: remaining.toString() };
  });
  res.json(result);
});

// Bayi adını değiştir / bayiyi durdur-aç (pasif bayi satış yapamaz, panelden giremez; bakiyesi korunur).

// Bayi adını değiştir / bayiyi durdur-aç (pasif bayi satış yapamaz, panelden giremez; bakiyesi korunur).
router.post('/dealers/:dealerId/update', requireSuperAdmin, async (req, res) => {
  const dealerId = uuid(req.params.dealerId, 'Bayi');
  const name = req.body?.name === undefined ? null : text(req.body.name, 'Bayi adı', { min: 2, max: 100, required: true });
  const active = typeof req.body?.isActive === 'boolean' ? req.body.isActive : null;
  // Bayi API'si (kendi sisteminden Coin yükleme) — yönetim açar; kapatılınca tüm anahtarları anında çalışmaz.
  const api = typeof req.body?.apiEnabled === 'boolean' ? req.body.apiEnabled : null;
  const r = await query(
    `UPDATE dealer_accounts SET name = COALESCE($2, name), is_active = COALESCE($3, is_active), api_enabled = COALESCE($4, api_enabled)
     WHERE id = $1 RETURNING id, name, is_active, api_enabled`,
    [dealerId, name, active, api],
  );
  if (!r.rowCount) throw fail('Bayi bulunamadı.', 404);
  await auditStaff({ query }, req.user.id, null, 'dealer_update', { dealerId, name, isActive: active, apiEnabled: api });
  res.json({ dealer: { id: r.rows[0].id, name: r.rows[0].name, isActive: r.rows[0].is_active, apiEnabled: r.rows[0].api_enabled } });
});

// Bayinin hareketleri (sayfalı).

// Bayinin hareketleri (sayfalı).
router.get('/dealers/:dealerId/transactions', requireSuperAdmin, async (req, res) => {
  const dealerId = uuid(req.params.dealerId, 'Bayi');
  const before = req.query.before ? new Date(String(req.query.before)) : null;
  if (before && Number.isNaN(before.getTime())) throw fail('Tarih geçersiz.');
  const r = await query(
    `SELECT t.id, t.type, t.coin_amount, t.description, t.created_at, u.username, a.username AS admin_username
       FROM dealer_transactions t LEFT JOIN users u ON u.id = t.user_id LEFT JOIN users a ON a.id = t.admin_id
      WHERE t.dealer_id = $1 AND ($2::timestamptz IS NULL OR t.created_at < $2) ORDER BY t.created_at DESC LIMIT 100`,
    [dealerId, before ? before.toISOString() : null],
  );
  res.json({ transactions: r.rows.map((t) => ({
    id: t.id, type: t.type, coinAmount: String(t.coin_amount), description: t.description, username: t.username,
    adminUsername: t.admin_username, createdAt: t.created_at,
  })) });
});

router.post('/dealers/:dealerId/sell', requireSuperAdmin, async (req, res) => {
  const result = await tx((c) => dealerSell(c, {
    dealerId: uuid(req.params.dealerId, 'Bayi'), userId: uuid(req.body?.userId, 'Kullanıcı'),
    coins: bigAmount(req.body?.amount, 'Satış Coin miktarı'), actorId: req.user.id, description: text(req.body?.description, 'Açıklama', { max: 200 }),
  }));
  res.json(result);
});

// ---------------- Bayi bakiye talepleri (yalnızca yönetici) ----------------
// Bekleyen (varsayılan) veya belirli durumdaki talepler. Onayda bayi bakiyesi artar; red bakiyeyi değiştirmez.

// ---------------- Bayi bakiye talepleri (yalnızca yönetici) ----------------
// Bekleyen (varsayılan) veya belirli durumdaki talepler. Onayda bayi bakiyesi artar; red bakiyeyi değiştirmez.
router.get('/topup-requests', requireSuperAdmin, async (req, res) => {
  const status = req.query.status ? oneOf(String(req.query.status), ['pending', 'approved', 'rejected'], 'Durum') : 'pending';
  const r = await query(
    `SELECT t.*, u.username, d.name AS dealer_name
       FROM dealer_topup_requests t
       LEFT JOIN users u ON u.id = t.dealer_user_id
       LEFT JOIN dealer_accounts d ON d.id = t.dealer_id
      WHERE t.status = $1 ORDER BY t.created_at ${status === 'pending' ? 'ASC' : 'DESC'} LIMIT 200`,
    [status],
  );
  res.json({ requests: r.rows.map(topupRequestView) });
});

// Talebi onayla (approve) veya reddet (reject).

// Talebi onayla (approve) veya reddet (reject).
router.post('/topup-requests/:id/review', requireSuperAdmin, (req, res, next) => (req.body?.decision === 'reject' ? next() : requireOwner(req, res, next)),
  idempotent('dealer_topup_review'), async (req, res) => {
  // Onay bayi stoğu yaratır: yalnızca işletme sahibi. Reddetmek stok yaratmaz: yönetici de yapabilir (Paket 1).
  const id = uuid(req.params.id, 'Talep');
  const decision = oneOf(req.body?.decision, ['approve', 'reject'], 'Karar');
  const reviewNote = text(req.body?.reviewNote, 'İnceleme notu', { max: 500 });
  const result = await tx((c) => decision === 'approve'
    ? approveTopupRequest(c, { requestId: id, adminId: req.user.id, reviewNote })
    : rejectTopupRequest(c, { requestId: id, adminId: req.user.id, reviewNote }));
  res.json({ ok: true, decision, ...result });
});

// ---------------- Ajans ve yayıncı ----------------
