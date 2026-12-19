// G7 / PR-7a: kimlik doğrulama kaydı, ödeme alıcısı hesabı kontrolü ve şifreli ödeme bilgisi.
//
// Davranış finance_switches ile açılır (varsayılan KAPALI → canlı davranış değişmez):
//   withdraw_kyc_required         : Fasulye çekiminde onaylı kimlik + alıcı hesabı eşleşmesi zorunlu.
//   dealer_transfer_kyc_required  : Fasulye → bayi aktarımında onaylı kimlik zorunlu (kimliksiz nakde çevirme kapısı).
// Şifreleme anahtarı tanımlıysa (FIN_DATA_KEYS + FIN_HASH_KEY) yeni çekim taleplerinde ödeme bilgisi anahtardan bağımsız
// olarak şifreli yazılır; anahtar yoksa eski davranış (düz metin) sürer ve panel bunu "şifreleme kapalı" diye gösterir.
//
// Sınır: ad eşleşmesi kullanıcının yazdığı alıcı adı ile yönetimin doğruladığı yasal ad arasındadır. Hesabın gerçekten
// o kişiye ait olduğu banka/ödeme kuruluşu teyidi olmadan KESİN değildir (OPEN_RISKS R-04).
import { query, tx } from '../../infrastructure/database/database.js';
import { fail } from '../../shared/errors/http.js';
import { maskAccount } from '../../middleware/security/redact.js';
import { encryptField, decryptField, finHash, finCryptoReady } from './fin_crypto.js';
import { validateIban, splitAccountText, normalizeName, formatIban } from './iban.rules.js';
import { getSwitches } from './finance_switches.service.js';

const DOC_TYPES = new Set(['national_id', 'passport', 'residence', 'other']);
const coded = (msg, status, appCode) => Object.assign(fail(msg, status), { appCode });

const audit = (run, adminId, userId, action, refType, refId, meta) => run(
  `INSERT INTO financial_audit_logs(admin_id, user_id, action, reference_type, reference_id, metadata) VALUES($1,$2,$3,$4,$5,$6)`,
  [adminId, userId, action, refType, refId, JSON.stringify(meta ?? {})],
);

const requireCrypto = () => {
  if (!finCryptoReady()) throw coded('Ödeme bilgisi şifreleme anahtarı sunucuda tanımlı değil; işlem güvenlik için durduruldu.', 503, 'fin_crypto_unavailable');
};

/** Yasal adın maskeli gösterimi: "Ahmet Yılmaz" → "A**** Y*****". */
export const maskName = (name) => String(name ?? '').split(/\s+/).filter(Boolean).map((w) => w[0] + '*'.repeat(Math.max(1, w.length - 1))).join(' ');

/**
 * Yönetim kimliği doğruladı: yasal ad şifreli saklanır, users.kyc_status 'approved' olur.
 * Belge görüntüsü / kimlik numarası saklanmaz; documentRef yalnız dış doğrulama referansıdır.
 */
export async function approveKyc(actorId, userId, { legalName, idCountry = null, documentType = null, documentRef = null, note = null }) {
  requireCrypto();
  const norm = normalizeName(legalName);
  if (!norm) throw fail('Yasal ad en az iki kelime (ad ve soyad) olmalı.');
  if (documentType && !DOC_TYPES.has(documentType)) throw fail('Belge türü geçersiz.');
  const cc = idCountry ? String(idCountry).toUpperCase() : null;
  if (cc && !/^[A-Z]{2}$/.test(cc)) throw fail('Ülke kodu iki harf olmalı.');
  const { enc, keyId } = encryptField(String(legalName).trim(), `kyc_profiles:legal_name:${userId}`);
  const hash = finHash(norm);
  return tx(async (c) => {
    const u = (await c.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [userId])).rows[0];
    if (!u) throw fail('Kullanıcı bulunamadı.', 404);
    await c.query(
      `INSERT INTO kyc_profiles(user_id, legal_name_enc, legal_name_hash, key_id, id_country, document_type, document_ref, status, verified_by, verified_at, note)
       VALUES($1,$2,$3,$4,$5,$6,$7,'approved',$8,NOW(),$9)
       ON CONFLICT (user_id) DO UPDATE SET legal_name_enc = EXCLUDED.legal_name_enc, legal_name_hash = EXCLUDED.legal_name_hash,
         key_id = EXCLUDED.key_id, id_country = EXCLUDED.id_country, document_type = EXCLUDED.document_type,
         document_ref = EXCLUDED.document_ref, status = 'approved', verified_by = EXCLUDED.verified_by, verified_at = NOW(), note = EXCLUDED.note`,
      [userId, enc, hash, keyId, cc, documentType, documentRef, actorId, note],
    );
    await c.query(`UPDATE users SET kyc_status = 'approved' WHERE id = $1`, [userId]);
    // Kayda ad yazılmaz; yalnız maskeli hali.
    await audit((s, p) => c.query(s, p), actorId, userId, 'kyc_profile_approved', 'user', userId, { nameMasked: maskName(legalName), idCountry: cc, documentType });
    return { userId, status: 'approved', nameMasked: maskName(legalName) };
  });
}

/** Kimlik onayını geri alır (yeni çekim / bayi aktarımı açık anahtarlarla durur). Geçmiş kayıtlar değişmez. */
export async function revokeKyc(actorId, userId, note) {
  if (!note || String(note).trim().length < 3) throw fail('Gerekçe zorunlu.');
  return tx(async (c) => {
    const r = await c.query(`UPDATE kyc_profiles SET status = 'revoked', note = $2 WHERE user_id = $1 AND status = 'approved' RETURNING user_id`, [userId, note]);
    if (!r.rowCount) throw fail('Onaylı kimlik kaydı yok.', 404);
    await c.query(`UPDATE users SET kyc_status = 'rejected' WHERE id = $1`, [userId]);
    await audit((s, p) => c.query(s, p), actorId, userId, 'kyc_profile_revoked', 'user', userId, { note });
    return { userId, status: 'revoked' };
  });
}

/** Panel için: kimlik kaydı (ad maskeli; tam ad yalnız owner'ın ayrı, kayıtlı isteğiyle). */
export async function kycProfileOf(userId, { reveal = false, actorId = null } = {}) {
  const k = (await query(`SELECT * FROM kyc_profiles WHERE user_id = $1`, [userId])).rows[0];
  if (!k) return null;
  let name = null;
  try { name = decryptField(k.legal_name_enc, k.key_id, `kyc_profiles:legal_name:${userId}`); } catch { /* anahtar yoksa maskesiz gösterilemez */ }
  if (reveal) await audit(query, actorId, userId, 'kyc_profile_view', 'user', userId, {});
  return {
    userId, status: k.status, idCountry: k.id_country, documentType: k.document_type, documentRef: k.document_ref,
    verifiedAt: k.verified_at, nameMasked: name ? maskName(name) : null, ...(reveal ? { legalName: name } : {}),
  };
}

/** Kimlik onaylı mı (kyc_profiles 'approved')? */
async function kycApproved(c, userId) {
  return (await c.query(`SELECT legal_name_hash FROM kyc_profiles WHERE user_id = $1 AND status = 'approved'`, [userId])).rows[0] ?? null;
}

/** Fasulye → bayi aktarımı kapısı (dealer_transfer_kyc_required açıksa onaylı kimlik ister). */
export async function assertDealerTransferAllowed(c, userId) {
  const sw = await getSwitches((s, p) => c.query(s, p));
  if (!sw.dealer_transfer_kyc_required) return;
  if (!(await kycApproved(c, userId))) {
    throw coded('Bayiye Fasulye göndermek için kimlik doğrulaman tamamlanmalı (Cüzdan → Kimlik doğrulama).', 403, 'kyc_required');
  }
}

/**
 * Çekim talebinin ödeme bilgisini hazırlar ve (anahtar açıksa) kimlik/alıcı kapısını uygular.
 * Döner: usd_withdrawals'a yazılacak alanlar { account, accountEnc, accountKeyId, accountHash, payoutAccountId, kycChecked }.
 * Kapı reddederse hata fırlatır ve hiçbir bakiye hareketi yapılmaz (çağıran bunu bakiye işleminden ÖNCE, ayrı çağırır).
 * Ödeme hesabı kaydı KENDİ işleminde yazılır: talep reddedilse bile incelemeye düşen hesap owner'ın önünde kalır.
 * Çağıran, çekim işleminin içinde assertPayoutStillValid() ile hesabın hâlâ 'verified' olduğunu yeniden doğrular.
 */
export async function preparePayout(userId, { method, account, holderName = null }) {
  const sw = await getSwitches();
  const split = splitAccountText(account, holderName);
  const isIban = /iban/i.test(String(method)) || Boolean(split.iban);
  let iban = null;
  if (isIban && (sw.withdraw_kyc_required || split.iban)) {
    const v = validateIban(split.iban ?? account);
    if (!v.ok) {
      // Anahtar kapalıyken eski davranış korunur (yalnız açıkça IBAN girilmiş ve biçimi bozuksa bile talep alınır);
      // anahtar açıkken geçersiz IBAN'a ödeme talebi oluşturulmaz.
      if (sw.withdraw_kyc_required) throw coded(v.reason, 400, 'iban_invalid');
    } else iban = v;
  }
  const out = { account, accountEnc: null, accountKeyId: null, accountHash: null, payoutAccountId: null, kycChecked: false };

  if (sw.withdraw_kyc_required) {
    requireCrypto();
    const kyc = await kycApproved({ query }, userId);
    if (!kyc) throw coded('Para çekmek için kimlik doğrulaman tamamlanmalı (Cüzdan → Kimlik doğrulama).', 403, 'kyc_required');
    const accountKey = iban ? iban.iban : String(account).trim().replace(/\s+/g, ' ');
    const accountHash = finHash(`${iban ? 'iban' : 'other'}:${accountKey}`);
    const nameNorm = normalizeName(split.holderName);
    const holderHash = nameNorm ? finHash(nameNorm) : null;
    const ownership = !iban ? 'unknown' : holderHash && holderHash === kyc.legal_name_hash ? 'self' : 'third_party';
    const status = ownership === 'self' ? 'verified' : 'review';
    const masked = iban ? maskAccount(formatIban(iban.iban)) : maskAccount(String(account));
    const { enc, keyId } = encryptField(accountKey, `payout_accounts:account:${userId}`);
    const pa = (await query(
      `INSERT INTO payout_accounts(user_id, method, method_label, account_enc, account_hash, key_id, account_masked, iban_country, holder_name_hash, ownership, status)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (user_id, account_hash) DO UPDATE SET method_label = EXCLUDED.method_label
       RETURNING id, status, ownership`,
      [userId, iban ? 'iban' : 'other', String(method).slice(0, 60), enc, accountHash, keyId, masked, iban?.country ?? null, holderHash, ownership, status],
    )).rows[0];
    // Aynı hesap daha önce owner tarafından onaylandıysa (verified) ya da reddedildiyse o karar geçerlidir.
    if (pa.status !== 'verified') {
      const msg = pa.status === 'review'
        ? (ownership === 'third_party'
          ? 'Bu hesap kimliğindeki adla eşleşmiyor. Kendi adına kayıtlı IBAN kullan; üçüncü kişi hesabına ödeme yapılmaz.'
          : 'Bu ödeme hesabı yönetim incelemesinde. Onaylandığında çekim yapabilirsin.')
        : 'Bu ödeme hesabı kullanılamaz.';
      throw Object.assign(coded(msg, 403, 'payout_account_review'), { payoutAccountId: pa.id });
    }
    out.payoutAccountId = pa.id;
    out.kycChecked = true;
    out.accountHash = accountHash;
  }

  if (finCryptoReady()) {
    const plain = String(account);
    const { enc, keyId } = encryptField(plain, `usd_withdrawals:account:${userId}`);
    out.account = maskAccount(plain);
    out.accountEnc = enc;
    out.accountKeyId = keyId;
    out.accountHash ??= finHash(`raw:${plain.trim().replace(/\s+/g, ' ')}`);
  }
  return out;
}

/** Çekim işleminin içinde: hesap ve kimlik hâlâ geçerli mi (arada owner iptal ettiyse talep oluşmaz)? */
export async function assertPayoutStillValid(c, userId, payoutAccountId) {
  if (!payoutAccountId) return;
  const r = (await c.query(
    `SELECT p.status, k.status AS kyc FROM payout_accounts p LEFT JOIN kyc_profiles k ON k.user_id = p.user_id
     WHERE p.id = $1 AND p.user_id = $2 FOR SHARE OF p`, [payoutAccountId, userId],
  )).rows[0];
  if (!r || r.status !== 'verified' || r.kyc !== 'approved') throw coded('Ödeme hesabı ya da kimlik onayı artık geçerli değil.', 409, 'payout_account_review');
}

/** usd_withdrawals satırının tam ödeme bilgisi (şifreliyse çözülür, eski kayıtlarda düz metin). */
export function plainWithdrawalAccount(w) {
  if (w.account_enc) return decryptField(w.account_enc, w.account_key_id, `usd_withdrawals:account:${w.user_id}`);
  return w.account;
}

/** Owner kararı: incelemedeki ödeme hesabı. Onay için belge referansı zorunlu (üçüncü kişi istisnası belgeli olmalı). */
export async function decidePayoutAccount(ownerId, id, { approve, evidenceRef = null, note = null }) {
  if (approve && (!evidenceRef || String(evidenceRef).trim().length < 3)) throw fail('Onay için belge/doğrulama referansı zorunlu.');
  if (!approve && (!note || String(note).trim().length < 3)) throw fail('Ret gerekçesi zorunlu.');
  return tx(async (c) => {
    const pa = (await c.query(`SELECT * FROM payout_accounts WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!pa) throw fail('Hesap bulunamadı.', 404);
    if (pa.status !== 'review') throw fail('Bu hesap incelemede değil.', 409);
    const status = approve ? 'verified' : 'rejected';
    await c.query(
      `UPDATE payout_accounts SET status = $2, evidence_ref = $3, decided_by = $4, decided_at = NOW(), decision_note = $5 WHERE id = $1`,
      [id, status, evidenceRef, ownerId, note],
    );
    await audit((s, p) => c.query(s, p), ownerId, pa.user_id, approve ? 'payout_account_approved' : 'payout_account_rejected', 'payout_account', id,
      { ownership: pa.ownership, method: pa.method, accountMasked: pa.account_masked, evidenceRef, note });
    return { id, status };
  });
}

/** Ödeme hesabını kullanım dışı bırakır (kullanıcı/owner). */
export async function revokePayoutAccount(actorId, id, note) {
  return tx(async (c) => {
    const r = (await c.query(`UPDATE payout_accounts SET status = 'revoked', decided_by = $2, decided_at = NOW(), decision_note = $3 WHERE id = $1 AND status IN ('verified','review') RETURNING user_id`, [id, actorId, note ?? null])).rows[0];
    if (!r) throw fail('Hesap bulunamadı.', 404);
    await audit((s, p) => c.query(s, p), actorId, r.user_id, 'payout_account_revoked', 'payout_account', id, { note });
    return { id, status: 'revoked' };
  });
}

const paJson = (p) => ({
  id: p.id, userId: p.user_id, username: p.username ?? undefined, method: p.method, methodLabel: p.method_label,
  accountMasked: p.account_masked, ibanCountry: p.iban_country, ownership: p.ownership, status: p.status,
  evidenceRef: p.evidence_ref, decidedAt: p.decided_at, decisionNote: p.decision_note, createdAt: p.created_at,
});

export async function listPayoutAccounts({ status = 'review', userId = null, limit = 200 } = {}) {
  const r = await query(
    `SELECT p.*, u.username FROM payout_accounts p JOIN users u ON u.id = p.user_id
     WHERE ($1::text IS NULL OR p.status = $1) AND ($2::uuid IS NULL OR p.user_id = $2) ORDER BY p.created_at DESC LIMIT $3`,
    [status, userId, Math.min(500, Number(limit) || 200)],
  );
  return r.rows.map(paJson);
}
