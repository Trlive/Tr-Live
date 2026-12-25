import { createHash } from 'node:crypto';
import { query } from '../../infrastructure/database/database.js';
import { trackMoney } from '../../infrastructure/database/money_commit.js';
import { log } from '../../infrastructure/observability/log.js';
import { fail } from '../../shared/errors/http.js';

const KEY_RE = /^[A-Za-z0-9_-]{16,64}$/;
const RUNNING = 'Bu işlem hâlâ sürüyor veya sonucu alınamadı. Tekrar denemeden önce bakiyenizi kontrol edin.';
const COMMITTED = 'İşleminiz kaydedildi ancak ayrıntısı alınamadı. Yeniden denemeyin; bakiyenizi kontrol edin.';
const OTHER = 'Önceki işleminiz kaydedilmiş olabilir; işlem listenizi kontrol edin. Yeni işlem için sayfayı kapatıp yeniden açın.';
const failCode = (message, status, appCode) => Object.assign(fail(message, status), { appCode });

// Serbest metin ve bilgi alanları: yalnız bunları değiştirip yeniden deneyen kişi AYNI işlemi deniyordur.
const SIDE_FIELDS = new Set(['note', 'description', 'reason', 'title', 'priceTry', 'referenceNote', 'reviewNote']);
/** İşlemin kısa özeti (kime, ne kadar): aynı anahtarla başka bir işlem gelirse ayırt etmek için. */
function digest(req) {
  const body = req.body && typeof req.body === 'object' ? Object.entries(req.body).filter(([k]) => !SIDE_FIELDS.has(k)).sort() : null;
  return createHash('sha256').update(JSON.stringify([req.baseUrl + req.path, body])).digest('hex').slice(0, 16);
}

/**
 * Para işlemleri için tekrar koruması. İstemci "Idempotency-Key" başlığı gönderirse:
 *  - Anahtar ilk kez geliyorsa işlem yapılır, başarılı yanıt saklanır.
 *  - Aynı anahtar tekrar gelirse işlem YAPILMAZ, saklanan yanıt döner (Idempotent-Replay: true).
 *  - Aynı anahtar BAŞKA bir işlemle (farklı alıcı ya da tutar) gelirse 409 idempotency_mismatch: ilk işlemin yanıtı dönseydi
 *    ekran "gönderildi" derdi, oysa ikinci işlem hiç yapılmazdı.
 *  - İlk istek hâlâ sürüyorsa 409.
 *  - İşlem hata verirse anahtar silinir; aynı anahtarla tekrar denenebilir.
 *  - Hata para hareketi KAYDEDİLDİKTEN sonra geldiyse anahtar SİLİNMEZ (silinirse tekrar deneme ikinci kez ödetir) ve
 *    "Sunucu hatası" yerine işlemin kaydedildiği söylenir (kod: idempotency_committed).
 * Yanıtlardaki `code` alanı uygulamanın dilinden bağımsızdır; mesaj metni çevrilir, kod değişmez.
 * Başlık yoksa davranış eskisi gibidir (eski uygulama sürümleri).
 * requireAuth'tan SONRA, userLimit'ten ÖNCE kullanılır: yanıtı yolda kaybolmuş işlemin tekrarı sınıra takılsa da saklanan
 * yanıtı almalı. 429 alan eski uygulama anahtarını bırakıyor, sonraki dokunuşta ikinci kez ödetiyordu. (Hediye ve özel mesaj
 * çok sık geldiği için sınır önde durur; uygulama bu ikisinde anahtarı kendisi saklar.)
 */
export function idempotent(endpoint) {
  return async (req, res, next) => {
    const key = req.get('Idempotency-Key');
    if (!key) return next();
    if (!KEY_RE.test(key)) throw fail('Geçersiz işlem anahtarı.');
    const userId = req.user.id;
    const op = `${endpoint}#${digest(req)}`;
    const ins = await query(
      `INSERT INTO idempotency_keys(user_id, key, endpoint) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING key`,
      [userId, key, op],
    );
    if (!ins.rowCount) {
      const row = (await query(`SELECT endpoint, status_code, response FROM idempotency_keys WHERE user_id = $1 AND key = $2`, [userId, key])).rows[0];
      if (!row) throw failCode('İşlem şu an tamamlanıyor. Lütfen tekrar deneyin.', 409, 'idempotency_running');
      if (row.endpoint !== op && row.endpoint !== endpoint) {   // özetsiz kayıt: 2.191.0'dan önce yazılmış anahtar
        if (row.endpoint.split('#')[0] !== endpoint) throw fail('İşlem anahtarı başka bir işlemde kullanılmış.', 422);
        throw failCode(OTHER, 409, 'idempotency_mismatch');
      }
      if (row.status_code == null) throw failCode(RUNNING, 409, 'idempotency_running');
      res.set('Idempotent-Replay', 'true');
      return res.status(row.status_code).json(row.response);
    }
    // Yanıt gönderilmeden önce saklanır: hemen ardından gelen tekrar isteği "sürüyor" yerine aynı sonucu alsın.
    const send = res.json.bind(res);
    return trackMoney((mark) => {
      let answered = false;
      res.json = (body) => {
        // Yalnızca ilk yanıt geçerlidir: yanıttan sonra oluşan bir hata, verilmiş (saklanan) sonucu bozamaz.
        if (answered) return res;
        answered = true;
        let code = res.statusCode;
        const ok = code >= 200 && code < 300;
        let store;
        if (ok || mark.state === 'committed') {
          if (!ok) {
            log.error('money_committed_then_failed', { endpoint, userId, status: code });
            code = 409;
            body = { message: COMMITTED, code: 'idempotency_committed' };
          }
          store = query(`UPDATE idempotency_keys SET status_code = $3, response = $4 WHERE user_id = $1 AND key = $2`, [userId, key, code, JSON.stringify(body ?? null)]);
        } else if (mark.state === 'unknown') {
          // COMMIT gönderildi, yanıtı gelmedi: işlem kaydedilmiş olabilir. Anahtar durur, sonuç uydurulmaz.
          log.error('money_commit_unknown', { endpoint, userId, status: code });
          code = 409;
          body = { message: RUNNING, code: 'idempotency_unknown' };
          store = Promise.resolve();
        } else {
          store = query(`DELETE FROM idempotency_keys WHERE user_id = $1 AND key = $2`, [userId, key]);
        }
        store.catch((e) => console.error('İşlem anahtarı kaydedilemedi:', e.message)).finally(() => { res.status(code); send(body); });
        return res;
      };
      next();
    });
  };
}

/** Bir günden eski anahtarlar silinir (zamanlayıcıdan çağrılır). */
export async function pruneIdempotencyKeys() {
  const r = await query(`DELETE FROM idempotency_keys WHERE created_at < NOW() - INTERVAL '24 hours'`);
  return r.rowCount;
}
