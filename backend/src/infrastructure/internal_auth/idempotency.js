// Gelen iç çağrıların çift işlem koruması (migration 136 internal_idempotency, 30 gün).
//
// withIdempotency, ÇAĞIRANIN veritabanı işlemi (tx) içinde çalışır: anahtar kaydı ve işin kendisi ya birlikte yazılır ya
// hiç yazılmaz. Böylece:
//  - Aynı anahtarla ikinci çağrı (outbox yeniden denemesi, ağ kopması sonrası tekrar) işi TEKRAR YAPMAZ, ilk yanıtı döner.
//  - Aynı anda gelen iki kopyada ikincisi benzersiz anahtarda bekler; ilki işlenip yazılınca kaydedilmiş yanıtı alır.
//    İlki geri alınırsa (hata) ikincisi işi baştan yapar — yarım kalan iş "yapıldı" sayılmaz.
//  - İş, iş kuralı gereği reddederse (ör. limit aşımı) bunu { status: 422 } olarak DÖNDÜRMELİDİR, fırlatmamalıdır:
//    döndürülen red de kaydedilir ve tekrar denemede aynı red verilir. Fırlatılan hata işlemi geri alır (yeniden denenebilir).
export const IDEM_KEY_RE = /^[A-Za-z0-9:_.-]{8,200}$/;

export async function withIdempotency(client, { key, route }, fn) {
  if (!IDEM_KEY_RE.test(String(key ?? ''))) throw Object.assign(new Error('idempotency_key_invalid'), { status: 400 });
  const ins = await client.query(
    'INSERT INTO internal_idempotency (idem_key, route) VALUES ($1, $2) ON CONFLICT (idem_key) DO NOTHING RETURNING idem_key',
    [key, route],
  );
  if (ins.rowCount === 0) {
    const { rows: [row] } = await client.query('SELECT route, status, response FROM internal_idempotency WHERE idem_key = $1', [key]);
    // Aynı anahtar başka bir uç için kullanılmışsa iş yapılmaz (yanlış eşleşme ile çift ya da eksik işlem olmasın).
    if (row.route !== route) return { status: 409, body: { error: 'idempotency_key_reused' }, replay: true };
    return { status: row.status, body: row.response, replay: true };
  }
  const out = (await fn(client)) ?? {};
  const status = Number.isInteger(out.status) ? out.status : 200;
  const body = out.body ?? null;
  await client.query('UPDATE internal_idempotency SET status = $2, response = $3::jsonb WHERE idem_key = $1', [key, status, JSON.stringify(body)]);
  return { status, body, replay: false };
}
