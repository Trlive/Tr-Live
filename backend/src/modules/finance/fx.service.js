// Kur servisi (migration 151). Kur değerleri silinmez/değişmez; yeni değer yeni sürümdür.
//
//   currentRate(quote)  : geçerli + bayat olmayan kur ya da null (eski kur sessizce KULLANILMAZ).
//   requireRate(quote)  : aynısı; yoksa 503 + appCode 'fx_unavailable' (işlemi güvenli durdurur).
//   recordRate(...)     : yeni sürüm. Önceki geçerli kura göre bant dışıysa 'pending' (owner onayı bekler).
//   fetchTcmb / fetchCba: resmî bültenleri okur; aynı bülten ikinci kez yazılmaz.
import { query, tx } from '../../infrastructure/database/database.js';
import { fail } from '../../shared/errors/http.js';
import { log } from '../../infrastructure/observability/log.js';
import { getSwitches } from './finance_switches.service.js';
import { changeBps, cbaValidFrom, decimalToMicro, isStale, microToDecimal, parseCba, parseTcmb, tcmbValidFrom } from './fx.rules.js';

export const TCMB_URL = 'https://www.tcmb.gov.tr/kurlar/today.xml';
export const cbaUrl = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `https://www.cbar.az/currencies/${p(d.getUTCDate())}.${p(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}.xml`;
};

export const rateJson = (r) => r && ({
  id: String(r.id), base: r.base, quote: r.quote, rate: microToDecimal(r.rate_micro), rateMicro: String(r.rate_micro),
  source: r.source, sourceRef: r.source_ref ?? {}, version: r.version, status: r.status,
  fetchedAt: r.fetched_at, validFrom: r.valid_from, approvedBy: r.approved_by ?? null, approvedAt: r.approved_at ?? null,
  createdBy: r.created_by ?? null, note: r.note ?? null, createdAt: r.created_at,
});

const latestActive = async (run, quote) => (await run(
  `SELECT * FROM fx_rates WHERE quote = $1 AND status = 'active' ORDER BY version DESC LIMIT 1`, [quote],
)).rows[0] ?? null;

/** Süresi dolmamış en son sabit kur ('fixed', source_ref.validUntil); yoksa null. */
export async function pinnedRate(run, quote, now = Date.now()) {
  const r = (await run(
    `SELECT * FROM fx_rates WHERE quote = $1 AND status = 'active' AND source = 'fixed' ORDER BY version DESC LIMIT 1`, [quote],
  )).rows[0];
  const until = Date.parse(r?.source_ref?.validUntil ?? '');
  return r && Number.isFinite(until) && now < until ? r : null;
}

/** Geçerli ve bayat olmayan kur satırı; yoksa null. */
export async function currentRate(quote, { run = query, now = Date.now() } = {}) {
  // Sabit fiyat kuru (owner kararı, migration 164: 6 ay 1 $ = 52 TL). Süresi içinde bayatlık / bant kuralı uygulanmaz ve
  // sonradan gelen TCMB kurları (rapor için yazılmaya devam eder) onun yerine geçmez. Süre dolunca normal kural döner.
  const fixed = await pinnedRate(run, quote, now);
  if (fixed) {
    // Owner sabit kuru panelden elle değiştirebilir: sabit kurdan SONRA girilmiş ve geçerli olmuş elle kur, sabit sürenin
    // sonuna kadar onun yerine geçer (bayatlık kuralı yok). TCMB kayıtları yine yalnız rapor içindir.
    const manual = (await run(
      `SELECT * FROM fx_rates WHERE quote = $1 AND status = 'active' AND source = 'manual' AND version > $2 ORDER BY version DESC LIMIT 1`,
      [quote, fixed.version],
    )).rows[0];
    return manual ?? fixed;
  }
  const sw = await getSwitches(run);
  const r = await latestActive(run, quote);
  if (!r || isStale(r.valid_from, sw.fx_max_age_hours, now)) return null;
  return r;
}

export async function requireRate(quote, opts) {
  const r = await currentRate(quote, opts);
  if (!r) throw Object.assign(fail(`Geçerli ${quote} kuru yok; işlem güvenlik için durduruldu. Yönetim kur kaydını güncellemeli.`, 503), { appCode: 'fx_unavailable' });
  return r;
}

/**
 * Yeni kur sürümü. Aynı kaynak + aynı bülten günü zaten varsa yazmaz ({ duplicate: true }).
 * status: önceki geçerli kur yoksa ya da değişim bant içindeyse 'active'; bant dışıysa 'pending'.
 * Elle giriş (source 'manual') de bant dışıysa beklemeye düşer; owner ayrıca onaylar (ikinci bakış).
 */
export async function recordRate({ quote, rateMicro, source, sourceRef = {}, validFrom = new Date(), createdBy = null, note = null }) {
  return tx(async (c) => {
    // Aynı para birimi için sürüm numarası sırayla verilir: eşzamanlı iki yazım aynı sürümü alamaz.
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('fx_rates:' || $1))`, [quote]);
    if (sourceRef.bulletinDate && source !== 'manual') {
      const dup = (await c.query(
        `SELECT * FROM fx_rates WHERE quote = $1 AND source = $2 AND source_ref->>'bulletinDate' = $3 ORDER BY version DESC LIMIT 1`,
        [quote, source, sourceRef.bulletinDate],
      )).rows[0];
      if (dup) return { duplicate: true, rate: rateJson(dup) };
    }
    const sw = await getSwitches((t, p) => c.query(t, p));
    const prev = await latestActive((t, p) => c.query(t, p), quote);
    const bps = changeBps(prev?.rate_micro ?? null, rateMicro);
    const status = prev && bps > sw.fx_band_bps ? 'pending' : 'active';
    const version = Number((await c.query(`SELECT COALESCE(MAX(version), 0) + 1 AS v FROM fx_rates WHERE quote = $1`, [quote])).rows[0].v);
    const row = (await c.query(
      `INSERT INTO fx_rates(quote, rate_micro, source, source_ref, valid_from, version, status, created_by, note,
                            approved_by, approved_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      // Elle girilen ve bant içinde kalan kur, giren owner'ın onayıyla geçerli sayılır (ayrı onay adımı gerekmez).
      [quote, String(rateMicro), source, JSON.stringify({ ...sourceRef, changeBps: bps, prevVersion: prev?.version ?? null }),
        validFrom, version, status, createdBy, note,
        status === 'active' && source === 'manual' ? createdBy : null, status === 'active' && source === 'manual' ? new Date() : null],
    )).rows[0];
    await c.query(
      `INSERT INTO financial_audit_logs(admin_id, action, reference_type, reference_id, metadata) VALUES($1,'fx_rate_recorded','fx_rate',$2,$3)`,
      [createdBy, String(row.id), JSON.stringify({ quote, rate: microToDecimal(rateMicro), source, version, status, changeBps: bps })],
    );
    if (status === 'pending') log.warn('fx_rate_pending', { quote, version, changeBps: bps });
    return { duplicate: false, rate: rateJson(row) };
  });
}

/** Owner kararı: bekleyen kur geçerli olur ya da reddedilir. Daha yeni geçerli sürüm varsa eski bekleyen onaylanamaz. */
export async function decideRate(actorId, id, approve, note = null) {
  return tx(async (c) => {
    const r = (await c.query(`SELECT * FROM fx_rates WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!r) throw fail('Kur kaydı bulunamadı.', 404);
    if (r.status !== 'pending') throw fail('Bu kur kaydı zaten sonuçlanmış.', 409);
    if (approve) {
      const newer = (await c.query(`SELECT 1 FROM fx_rates WHERE quote = $1 AND status = 'active' AND version > $2`, [r.quote, r.version])).rowCount;
      if (newer) throw fail('Bu kurdan daha yeni geçerli bir kur var; eski kur onaylanamaz.', 409);
    }
    const row = (await c.query(
      `UPDATE fx_rates SET status = $2, approved_by = $3, approved_at = NOW() WHERE id = $1 RETURNING *`,
      [id, approve ? 'active' : 'rejected', actorId],
    )).rows[0];
    await c.query(
      `INSERT INTO financial_audit_logs(admin_id, action, reference_type, reference_id, metadata) VALUES($1,$2,'fx_rate',$3,$4)`,
      [actorId, approve ? 'fx_rate_approved' : 'fx_rate_rejected', String(id), JSON.stringify({ quote: r.quote, version: r.version, rate: microToDecimal(r.rate_micro), note })],
    );
    return rateJson(row);
  });
}

/** Elle kur (owner): "51,00" gibi metin. */
export async function manualRate(actorId, { quote, rate, note }) {
  if (!['TRY', 'AZN', 'EUR'].includes(quote)) throw fail('Para birimi TRY, AZN ya da EUR olmalı.');
  let micro;
  try { micro = decimalToMicro(rate); } catch (e) { throw fail(e.message); }
  if (!note || String(note).trim().length < 3) throw fail('Elle kur girişinde kaynak / gerekçe notu zorunlu.');
  return recordRate({ quote, rateMicro: micro, source: 'manual', sourceRef: { entered: microToDecimal(micro) }, createdBy: actorId, note: String(note).slice(0, 300) });
}

export async function rateHistory({ quote = null, limit = 100 } = {}) {
  const r = await query(
    `SELECT * FROM fx_rates WHERE ($1::text IS NULL OR quote = $1) ORDER BY quote, version DESC LIMIT $2`,
    [quote, Math.min(Math.max(1, limit), 500)],
  );
  return r.rows.map(rateJson);
}

async function fetchText(url, fetchImpl) {
  const res = await fetchImpl(url, { headers: { Accept: 'application/xml,text/xml' }, signal: AbortSignal.timeout(15e3) });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return res.text();
}

export async function fetchTcmb({ fetchImpl = fetch } = {}) {
  const p = parseTcmb(await fetchText(TCMB_URL, fetchImpl));
  return recordRate({ quote: 'TRY', rateMicro: p.rateMicro, source: 'tcmb', sourceRef: p.sourceRef, validFrom: tcmbValidFrom(p.bulletinDate) });
}

export async function fetchCba({ fetchImpl = fetch, date = new Date() } = {}) {
  const p = parseCba(await fetchText(cbaUrl(date), fetchImpl));
  return recordRate({ quote: 'AZN', rateMicro: p.rateMicro, source: 'cba', sourceRef: p.sourceRef, validFrom: cbaValidFrom(p.bulletinDate) });
}

/**
 * Saatlik tur: fx_auto_fetch açıksa TCMB kurunu çeker (aynı bülten tekrar yazılmaz). AZN yalnız altyapı: çekilmez.
 * İlk çekim açılıştan kısa süre sonra yapılır (kur için bir saat beklenmez; elle kur girmek gerekmez).
 */
export function startFxTicker(nonOverlapping, intervalMs = 3600e3, firstDelayMs = 15e3) {
  const tick = nonOverlapping(async () => {
    try {
      if (!(await getSwitches()).fx_auto_fetch) return;
      const out = await fetchTcmb();
      if (!out.duplicate) log.info('fx_rate_fetched', { quote: 'TRY', version: out.rate.version, status: out.rate.status });
    } catch (e) {
      log.error('fx_fetch_failed', { message: e.message });
    }
  });
  const t = setInterval(tick, intervalMs);
  t.unref();
  // Testte (NODE_ENV=test) açılışta dış ağa çıkılmaz; saatlik tur yine aynıdır.
  if (process.env.NODE_ENV !== 'test') setTimeout(tick, firstDelayMs).unref();
  return t;
}
