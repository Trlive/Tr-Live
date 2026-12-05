// Güvenilir sunucular arası gönderim (outbox) — docs/IKI_SUNUCU_NIHAI_MIMARI.md §2.3.
//
// 1. enqueue: çağrı satırı, işi yapan veritabanı işlemiyle AYNI işlemde yazılır. İş geri alınırsa çağrı da yoktur;
//    iş yazılırsa çağrı kaybolmaz (sunucu çökse bile tabloda bekler).
// 2. drainOnce: vadesi gelen satırlar FOR UPDATE SKIP LOCKED ile "kiralanır" (attempts + 1, next_attempt_at = şimdi +
//    kira süresi). Ağ çağrısı veritabanı işlemi DIŞINDA yapılır; süreç çağrı sırasında ölürse kira dolunca başka süreç
//    yeniden dener. Aynı satırı iki süreç aynı anda alamaz.
// 3. Sonuç: 2xx → sent. Kalıcı hata (400/404/409/413/422: istek hiçbir zaman geçmeyecek) → dead. Diğer her şey (ağ
//    kopması, zaman aşımı, 5xx, 401/403 yanlış anahtar gibi yapılandırma hataları) → üstel gecikmeyle yeniden dene
//    (5 sn, 10 sn, 20 sn … en çok 15 dk). 7 günü aşan satır dead olur ve hata günlüğüne uyarı yazılır.
// Çift işlem: alıcı idem_key ile withIdempotency kullanır. Gönderen "gitti mi gitmedi mi" bilemezse (yanıt gelmeden
// kopma) yeniden gönderir; alıcı ikinci kopyada işi tekrar yapmaz.
export const OUTBOX_MAX_AGE_MS = 7 * 24 * 3600 * 1000;
export const BACKOFF_BASE_MS = 5000;
export const BACKOFF_MAX_MS = 15 * 60 * 1000;
export const PERMANENT_STATUS = new Set([400, 404, 409, 413, 422]);

export function backoffMs(attempts, rand = Math.random) {
  const base = Math.min(BACKOFF_BASE_MS * 2 ** Math.max(0, attempts - 1), BACKOFF_MAX_MS);
  return Math.round(base * (0.8 + 0.4 * rand())); // ±%20 sapma: kesinti sonrası tüm satırlar aynı anda yüklenmesin
}

/** Gönderim sonucunu sınıflar: 'sent' | 'dead' | 'retry'. */
export function classify(result) {
  if (result instanceof Error || !result) return 'retry';
  if (result.status >= 200 && result.status < 300) return 'sent';
  if (PERMANENT_STATUS.has(result.status)) return 'dead';
  return 'retry';
}

/** Çağıranın işlemi (client) içinde kuyruğa ekler. Aynı idem_key ikinci kez eklenmez. */
export async function enqueue(client, { target, path, body = {}, idemKey }) {
  const r = await client.query(
    `INSERT INTO internal_outbox (target, path, idem_key, body) VALUES ($1, $2, $3, $4::jsonb)
     ON CONFLICT (idem_key) DO NOTHING RETURNING id`,
    [target, path, idemKey, JSON.stringify(body)],
  );
  return r.rowCount ? { id: Number(r.rows[0].id), duplicate: false } : { id: null, duplicate: true };
}

export async function claimDue(query, { target, limit = 20, leaseMs = 60000 } = {}) {
  const r = await query(
    `UPDATE internal_outbox o SET attempts = o.attempts + 1, next_attempt_at = NOW() + ($3::int * INTERVAL '1 millisecond')
      WHERE o.id IN (SELECT id FROM internal_outbox
                      WHERE status = 'pending' AND next_attempt_at <= NOW() AND ($1::text IS NULL OR target = $1)
                      ORDER BY id LIMIT $2 FOR UPDATE SKIP LOCKED)
      RETURNING o.id, o.target, o.path, o.idem_key, o.body, o.attempts, o.created_at`,
    [target ?? null, limit, leaseMs],
  );
  return r.rows;
}

/**
 * Bir tur gönderim. send(row) → { status, body } ya da hata fırlatır. Dönüş: { sent, retry, dead }.
 */
export async function drainOnce({ query, send, target, limit, leaseMs, rand = Math.random, now = Date.now, log = console }) {
  const rows = await claimDue(query, { target, limit, leaseMs });
  const out = { sent: 0, retry: 0, dead: 0 };
  for (const row of rows) {
    let result;
    try { result = await send(row); } catch (e) { result = e instanceof Error ? e : new Error(String(e)); }
    let kind = classify(result);
    const err = result instanceof Error ? result.message : (kind === 'sent' ? null : `HTTP ${result?.status}`);
    if (kind === 'retry' && now() - new Date(row.created_at).getTime() > OUTBOX_MAX_AGE_MS) kind = 'dead';
    if (kind === 'sent') {
      await query(`UPDATE internal_outbox SET status = 'sent', sent_at = NOW(), last_error = NULL WHERE id = $1`, [row.id]);
    } else if (kind === 'dead') {
      await query(`UPDATE internal_outbox SET status = 'dead', last_error = $2 WHERE id = $1`, [row.id, String(err).slice(0, 500)]);
      log.error?.(`[outbox] UYARI: çağrı kalıcı olarak gönderilemedi (dead) id=${row.id} ${row.path} anahtar=${row.idem_key}: ${err}`);
    } else {
      await query(
        `UPDATE internal_outbox SET next_attempt_at = NOW() + ($2::int * INTERVAL '1 millisecond'), last_error = $3 WHERE id = $1`,
        [row.id, backoffMs(row.attempts, rand), String(err).slice(0, 500)],
      );
    }
    out[kind] += 1;
  }
  return out;
}

/** Aralıklı gönderim; turlar üst üste binmez. Dönüş: durdurma fonksiyonu. */
export function startOutboxWorker({ intervalMs = 5000, ...opts }) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try { await drainOnce(opts); } catch (e) { (opts.log ?? console).error?.('[outbox] tur hatası:', e.message); } finally { running = false; }
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

/** Bakım: 10 dk'dan eski nonce, 30 günden eski idempotency kaydı, 7 günden eski gönderilmiş outbox satırı silinir. */
export async function cleanupInternal(query) {
  const n = await query(`DELETE FROM internal_nonces WHERE seen_at < NOW() - INTERVAL '10 minutes'`);
  const i = await query(`DELETE FROM internal_idempotency WHERE created_at < NOW() - INTERVAL '30 days'`);
  const o = await query(`DELETE FROM internal_outbox WHERE status = 'sent' AND sent_at < NOW() - INTERVAL '7 days'`);
  return { nonces: n.rowCount, idempotency: i.rowCount, outbox: o.rowCount };
}
