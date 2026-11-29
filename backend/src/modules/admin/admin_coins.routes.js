// Yönetici paneli — Coin yükleme.
// Ortak yardımcılar ve import'lar: admin.shared.js
import { Router } from 'express';
import { requireOwner } from '../../middleware/authentication/privilege.js';
import { bigAmount, budget, chargeBudget, fail, idempotent, text, tx, uuid } from './admin.shared.js';

export const router = Router();

// ---------------- Coin ----------------
// Paket 1: Coin üretme / düşme YALNIZCA işletme sahibine aittir (OWNER_USER_IDS + 2FA'lı oturum). Yönetici ve yardımcı
// admin bu ucu kullanamaz; denemeleri denetim kaydına yazılır (requireOwner).
router.post('/users/:userId/coins', requireOwner, idempotent('admin_coins'), async (req, res) => {
  const userId = uuid(req.params.userId, 'Kullanıcı');
  const delta = bigAmount(req.body?.amount, 'Coin miktarı', { allowNegative: true });
  const reason = text(req.body?.reason, 'Neden', { max: 300 }) || 'Admin Coin düzenlemesi';
  // Basım bütçesi: sıfırdan üretilen Coin hangi bütçeden çıkıyor? Test/telafi/pazarlama basımları (bütçe seçilerek) burada
  // kalır. İşletme sahibinin kullanıcıya ÖZEL Coin yüklemesi/düşmesi (owner_adjust) ise ARTIK sunucu panelinden yapılır:
  // bu satırlar veritabanı düzeyinde yalnızca owner yetkili bir bağlantı (panel) tarafından yazılabilir (migration 129),
  // böylece ele geçirilmiş/enjeksiyonlu bir uygulama bağlantısı owner kimliğini taklit edip Coin basamaz.
  const budgetKey = text(req.body?.budgetKey, 'Bütçe', { max: 40 }) || 'owner_adjust';
  if (budgetKey === 'owner_adjust') {
    throw fail('İşletme sahibinin kullanıcıya özel Coin yüklemesi/düşmesi sunucu panelinden ("Sahip özel Coin işlemleri") yapılır. 7 günlük saklama ve onaylı silme de oradadır.', 409);
  }
  const result = await tx(async (c) => {
    const user = (await c.query(`SELECT coins FROM users WHERE id = $1 AND account_status = 'active' FOR UPDATE`, [userId])).rows[0];
    if (!user) throw fail('Kullanıcı bulunamadı.', 404);
    const before = BigInt(user.coins);
    const after = before + delta;
    if (after < 0n) throw fail('Bakiye negatife düşemez.');
    await c.query(`UPDATE users SET coins = $1, updated_at = NOW() WHERE id = $2`, [after.toString(), userId]);
    // Bütçe seçildiyse sınır burada denetlenir: aşılırsa yükleme de geri alınır (aynı transaction).
    const charged = budgetKey ? await chargeBudget(c, { key: budgetKey, userId, adminId: req.user.id, delta, reason }) : null;
    await c.query(
      `INSERT INTO wallet_transactions(user_id, transaction_type, coin_amount, description) VALUES($1,$2,$3,$4)`,
      [userId, budgetKey ?? 'admin_adjustment', delta.toString(), reason],
    );
    // Basım bütçesinden yapılan yüklemeler (test, etkinlik ödülü, telafi, pazarlama) yönetici işlem
    // günlüğüne YAZILMAZ — sahibin kararı. Bunlar gerçek bir para hareketi değil, sıfırdan üretilen
    // sanal bakiye; günlüğü doldurup gerçek düzenlemeleri görünmez kılıyordu.
    // Satış ve düzeltme yüklemeleri (bütçesiz) her zamanki gibi kaydedilir.
    if (!budgetKey) {
      await c.query(
        `INSERT INTO financial_audit_logs(admin_id, user_id, action, reference_type, amount_coins, balance_before, balance_after, metadata)
         VALUES($1,$2,'admin_coin_adjustment','user',$3,$4,$5,$6)`,
        [req.user.id, userId, delta.toString(), before.toString(), after.toString(),
          JSON.stringify({ reason, by: req.user.system_role })],
      );
    }
    return { before: before.toString(), after: after.toString(), budget: budgetKey };
  });
  res.json(result);
});

// ---------------- Seviye ----------------
// Kullanıcı seviyesi (gönderilen Coin) veya yayıncı seviyesi (alınan Elmas) verilir: seviye için gereken exp farkı
// level_exp_bonus / host_level_exp_bonus'a yazılır; gerçek harcama / kazanç değişmez, sonraki hediyeler üstüne eklenir.
// Yönetici: 1-300 arası her seviye (düşürebilir de). Yardımcı admin: yalnızca normal kullanıcıya, en fazla 100. seviye ve yalnızca yükseltir.
