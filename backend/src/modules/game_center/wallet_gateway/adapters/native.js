// Ortak Coin geçidi — TR Live yerel protokolü (sürüm 2). Bugün tek adaptör budur.
//
// Gerçek bir sağlayıcı anlaşması ve resmî API belgesi gelmeden o sağlayıcıya özel adaptör YAZILMAZ. Yeni sağlayıcı ya bu
// protokolü uygular ya da kendi protokolü için adaptors/<ad>.js eklenir (aynı arayüz: verify, parse, respond, error).
// Finans çekirdeği (core.js) adaptörden yalnız aşağıdaki kanonik isteği alır; sağlayıcıya özgü alan çekirdeğe girmez.
//
// Uç:   POST /api/game-center/wallet/:providerId/v2/:op      op ∈ balance, debit, credit, rollback, refund, settle, status
// Başlıklar: Content-Type: application/json
//            X-TRLive-Ts:   Unix saniye (±300 sn penceresi)
//            X-TRLive-Sign: onaltılık HMAC-SHA256(anahtar, "v2\n<providerId>\n<op>\n<ts>\n" + ham gövde baytları)
// Anahtar veritabanında değil, sağlayıcının GC_ ile başlayan ortam değişkenindedir. Anahtar değişiminde ikinci değişken
// (secret_env_next) geçiş süresince kabul edilir; hangi anahtarla imzalandığı işlem kaydına yazılır (key_slot).
//
// Gövde alanları (kanonik):
//   txId       sağlayıcının işlem kimliği (yazma işlemlerinde zorunlu; aynı kimlik = aynı işlem)  [A-Za-z0-9_.:-]{1,100}
//   sessionId  TR Live oyun oturumu (açılış biletinden)                                          uuid
//   pid        oturuma özel takma oyuncu kimliği (kullanıcı kimliği sağlayıcıya verilmez)        [A-Za-z0-9_-]{1,40}
//   round      tur kimliği                                                                    [A-Za-z0-9_-]{1,64}
//   amount     tam sayı Coin (metin ya da sayı)                                               0–1e12
//   refTxId    rollback: geri alınacak harcamanın txId'si
//   final      credit: tur bu kazançla kapanır mı (varsayılan true)
//   ranking    settle (pool): sıralı pid listesi
import crypto from 'node:crypto';
import { fail, isUuid } from '../../../../shared/errors/http.js';
import { safeEqual } from '../../tickets.js';
import { tsFresh } from '../../provider_contract.js';

export const id = 'native';
export const PROTOCOL = 'v2';
export const OPS = Object.freeze(['balance', 'debit', 'credit', 'rollback', 'refund', 'settle', 'status']);
export const TX_RE = /^[A-Za-z0-9_.:-]{1,100}$/;
const PID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const ROUND_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** İmza (sağlayıcı aynı formülle üretir). body: ham gövde (Buffer ya da metin). */
export function sign(secret, { providerId, op, ts, body }) {
  const h = crypto.createHmac('sha256', String(secret));
  h.update(`${PROTOCOL}\n${providerId}\n${op}\n${ts}\n`);
  h.update(Buffer.isBuffer(body) ? body : Buffer.from(String(body ?? ''), 'utf8'));
  return h.digest('hex');
}

/**
 * İsteğin imzasını doğrular. secrets: { current, next } (tanımsız olabilir). Dönen: { ok, slot } ya da { ok:false, reason }.
 * reason: 'stale' (zaman penceresi dışı), 'bad_signature', 'no_body'.
 */
export function verify({ providerId, op, headers, rawBody, secrets, nowSec = Date.now() / 1000 }) {
  const ts = String(headers['x-trlive-ts'] ?? '');
  const got = String(headers['x-trlive-sign'] ?? '');
  if (!Buffer.isBuffer(rawBody)) return { ok: false, reason: 'no_body' };
  if (!/^\d{9,11}$/.test(ts) || !tsFresh(ts, nowSec)) return { ok: false, reason: 'stale' };
  for (const slot of ['current', 'next']) {
    const s = secrets?.[slot];
    if (s && safeEqual(sign(s, { providerId, op, ts, body: rawBody }), got)) return { ok: true, slot };
  }
  return { ok: false, reason: 'bad_signature' };
}

const str = (v) => (v === undefined || v === null || v === '' ? null : String(v));

function amountOf(v, required) {
  const s = str(v);
  if (s === null) {
    if (required) throw Object.assign(fail('Tutar gerekli.', 400), { appCode: 'BAD_REQUEST' });
    return null;
  }
  if (!/^\d{1,13}$/.test(s) || BigInt(s) > 1_000_000_000_000n) throw Object.assign(fail('Tutar geçersiz.', 400), { appCode: 'BAD_REQUEST' });
  return BigInt(s).toString();
}

function need(v, re, field) {
  const s = str(v);
  if (s === null || !re.test(s)) throw Object.assign(fail(`${field} geçersiz.`, 400), { appCode: 'BAD_REQUEST' });
  return s;
}

/** Gövde → kanonik istek (biçim denetimi; iş kuralları çekirdekte). */
export function parse(op, body) {
  if (!OPS.includes(op)) throw Object.assign(fail('İşlem türü geçersiz.', 404), { appCode: 'BAD_REQUEST' });
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const sessionId = () => {
    if (!isUuid(b.sessionId)) throw Object.assign(fail('Oturum geçersiz.', 400), { appCode: 'BAD_REQUEST' });
    return String(b.sessionId).toLowerCase();
  };
  switch (op) {
    case 'balance':
      return { op, sessionId: sessionId(), pid: need(b.pid, PID_RE, 'Oyuncu') };
    case 'status':
      return { op, txId: need(b.txId, TX_RE, 'İşlem kimliği') };
    case 'debit':
      return { op, txId: need(b.txId, TX_RE, 'İşlem kimliği'), sessionId: sessionId(), pid: need(b.pid, PID_RE, 'Oyuncu'),
        round: need(b.round, ROUND_RE, 'Tur'), amount: amountOf(b.amount, true) };
    case 'credit': {
      if (b.final !== undefined && typeof b.final !== 'boolean') throw Object.assign(fail('final true/false olmalı.', 400), { appCode: 'BAD_REQUEST' });
      return { op, txId: need(b.txId, TX_RE, 'İşlem kimliği'), sessionId: sessionId(), pid: need(b.pid, PID_RE, 'Oyuncu'),
        round: need(b.round, ROUND_RE, 'Tur'), amount: amountOf(b.amount, true), final: b.final !== false };
    }
    case 'rollback':
      return { op, txId: need(b.txId, TX_RE, 'İşlem kimliği'), refTxId: need(b.refTxId, TX_RE, 'Geri alınacak işlem'),
        sessionId: b.sessionId === undefined ? null : sessionId(), round: str(b.round) === null ? null : need(b.round, ROUND_RE, 'Tur') };
    case 'refund':
      return { op, txId: need(b.txId, TX_RE, 'İşlem kimliği'), sessionId: sessionId(), round: need(b.round, ROUND_RE, 'Tur'),
        pid: str(b.pid) === null ? null : need(b.pid, PID_RE, 'Oyuncu') };
    case 'settle': {
      let ranking = null;
      if (b.ranking !== undefined && b.ranking !== null) {
        if (!Array.isArray(b.ranking) || b.ranking.length > 50) throw Object.assign(fail('Sıralama geçersiz.', 400), { appCode: 'BAD_REQUEST' });
        ranking = b.ranking.map((x) => need(x, PID_RE, 'Sıralama'));
      }
      return { op, txId: need(b.txId, TX_RE, 'İşlem kimliği'), sessionId: sessionId(), round: need(b.round, ROUND_RE, 'Tur'), ranking };
    }
    default:
      throw Object.assign(fail('İşlem türü geçersiz.', 404), { appCode: 'BAD_REQUEST' });
  }
}

/** Çekirdek sonucu → HTTP yanıtı. Yerel protokolde gövde olduğu gibi döner. */
export const respond = (status, body) => ({ status, body });

/** Hata → HTTP yanıtı (sağlayıcıya iç ayrıntı gitmez). */
export function error(e) {
  const status = Number.isInteger(e?.status) && e.status >= 400 && e.status < 600 ? e.status : 500;
  const code = e?.appCode ?? (status === 500 ? 'INTERNAL' : 'REJECTED');
  return { status, body: { ok: false, error: code, message: status === 500 ? 'Geçici hata; aynı txId ile yeniden deneyin.' : String(e?.message ?? '') } };
}
