// Game Center Coin işlem adaptörü — Game Center'ın Coin'e dokunduğu TEK yer.
//
// Game Center kendi başına Coin üretmez, bakiye yazmaz, finans kaydı silmez: her hareket mevcut tek yetkili etkinlik
// Coin servisine (activity_coins.applyOn) devredilir. O servis kullanıcı satırını kilitler (FOR UPDATE), bakiye
// yetersizse reddeder, activity_ledger'a değiştirilemez satır + financial_audit_logs'a denetim kaydı yazar ve
// (activity, tx_id) benzersizliğiyle tekrarlı isteği ikinci kez uygulamaz. Mutabakat activity_ledger'ı kapsar.
//
// İşlem kimlikleri oturuma bağlıdır:
//   giriş  : <oturum>:entry:<kullanıcı>:<deneme>
//   iade   : <oturum>:refund:<kullanıcı>:<deneme>
//   ödül   : <oturum>:win:<kullanıcı>
// Masasız (doğrudan açılan) sağlayıcı oyunlarında tur işlemleri (direct.service.js):
//   tur girişi : <oturum>:r:<tur>:entry     tur iadesi : <oturum>:r:<tur>:refund     tur ödülü : <oturum>:r:<tur>:win
// Tur anahtarı (<oyun>:<tur>) metadata.round alanında tutulur; havuz tutarı bu anahtarla defterden hesaplanır.
// "deneme", lobiden çıkıp yeniden katılan oyuncunun ikinci girişinin ilk girişin iadesiyle karışmaması içindir.
//
// Hesap durumu: giriş (harcama) yalnız etkin hesaptan düşer. Başlamış oyunun iadesi ve doğrulanmış ödülü (ARTI hareketler)
// hesap sonradan askıya alınmış ya da silinmiş olsa da yazılır (allowInactive): Coin o hesapta dondurulmuş kalır, oyun diğer
// oyuncular için sonuçlanır ve zamanlayıcı tek bir hesap yüzünden durmaz. Gerekirse yönetim denetimli telafi işlemi yapar.
import { applyOn } from '../games/activity_coins.service.js';
import { hub } from '../../infrastructure/websocket/realtime.js';
import { fail } from '../../shared/errors/http.js';

export const GC_ACTIVITY = 'game_center';

const ERRORS = {
  INSUFFICIENT_FUNDS: ['Coin bakiyen yetersiz.', 402],
  NO_USER: ['Hesap etkin değil.', 403],
  TXID_CONFLICT: ['İşlem kimliği çakıştı.', 409],
  BAD_AMOUNT: ['Tutar geçersiz.', 400],
  BAD_TYPE: ['İşlem türü geçersiz.', 400],
};

function toNumber(amount) {
  const n = Number(amount);
  if (!Number.isSafeInteger(n) || n <= 0) throw fail('Tutar geçersiz.', 400);
  return n;
}

async function run(c, userId, opts) {
  const out = await applyOn(c, userId, opts);
  if (!out.ok) {
    const [msg, status] = ERRORS[out.error] ?? ['Coin işlemi yapılamadı.', 500];
    throw Object.assign(fail(msg, status), { appCode: out.error });
  }
  return out;
}

/** Giriş ücreti (verilen transaction içinde). Bakiye yetmezse 402 fırlatır ve çağıranın işlemi geri alınır. */
export function chargeEntry(c, { userId, sessionId, attempt, amount, slug }) {
  return run(c, userId, {
    activity: GC_ACTIVITY, provider: slug, type: 'spend', delta: -toNumber(amount),
    txId: `${sessionId}:entry:${userId}:${attempt}`, roundId: sessionId, meta: { game: slug, kind: 'entry' },
  });
}

/** Giriş iadesi. */
export function refundEntry(c, { userId, sessionId, attempt, amount, slug, reason }) {
  return run(c, userId, {
    allowInactive: true,
    activity: GC_ACTIVITY, provider: slug, type: 'refund', delta: toNumber(amount),
    txId: `${sessionId}:refund:${userId}:${attempt}`, roundId: sessionId, meta: { game: slug, kind: 'refund', reason: String(reason ?? '').slice(0, 60) },
  });
}

/** Doğrulanmış sonuca göre havuz payı. */
export function payPrize(c, { userId, sessionId, amount, rank, slug }) {
  return run(c, userId, {
    allowInactive: true,
    activity: GC_ACTIVITY, provider: slug, type: 'win', delta: toNumber(amount),
    txId: `${sessionId}:win:${userId}`, roundId: sessionId, meta: { game: slug, kind: 'prize', rank },
  });
}

/** Masasız oyun: doğrulanmış tur girişi. */
export function chargeRoundEntry(c, { userId, sessionId, round, roundKey, pid, amount, slug }) {
  return run(c, userId, {
    activity: GC_ACTIVITY, provider: slug, type: 'spend', delta: -toNumber(amount),
    txId: `${sessionId}:r:${round}:entry`, roundId: sessionId, meta: { game: slug, kind: 'round_entry', round: roundKey, pid },
  });
}

/** Masasız oyun: tur girişinin iadesi. */
export function refundRoundEntry(c, { userId, sessionId, round, roundKey, pid, amount, slug, reason }) {
  return run(c, userId, {
    allowInactive: true,
    activity: GC_ACTIVITY, provider: slug, type: 'refund', delta: toNumber(amount),
    txId: `${sessionId}:r:${round}:refund`, roundId: sessionId,
    meta: { game: slug, kind: 'round_refund', round: roundKey, pid, reason: String(reason ?? '').slice(0, 60) },
  });
}

/** Masasız oyun: tur havuzundan doğrulanmış sıralamaya göre pay. */
export function payRoundPrize(c, { userId, sessionId, round, roundKey, pid, amount, rank, slug }) {
  return run(c, userId, {
    allowInactive: true,
    activity: GC_ACTIVITY, provider: slug, type: 'win', delta: toNumber(amount),
    txId: `${sessionId}:r:${round}:win`, roundId: sessionId, meta: { game: slug, kind: 'round_prize', round: roundKey, pid, rank },
  });
}

/** COMMIT sonrası cüzdan bildirimi (applyOn çıktılarındaki notify alanlarından). */
export function notifyWallets(results) {
  for (const r of results) {
    if (r?.changed && r.notify) hub.sendToUser(r.notify.userId, { type: 'wallet', coins: r.notify.coins });
  }
}
