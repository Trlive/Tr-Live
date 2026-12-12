// Game Center sağlayıcı sözleşmesi (sürüm 1) — GELECEKTEKİ lisanslı oyun sağlayıcıları için ortak arayüz.
//
// Bu dosya bugün HİÇBİR sağlayıcı, oyun ya da anahtar eklemez. Sağlayıcı kaydı yönetim panelinden (owner/admin) yapılır;
// gizli anahtar veritabanında değil, sunucuda GC_ ile başlayan ortam değişkenindedir. Aşağıdaki maddelerin her biri ya
// mevcut bir uçla karşılanır ya da bu dosyadaki doğrulayıcıyla:
//
//   1. Kayıt (Provider Registration)          PUT /api/admin/game-center/providers  (id, ad, tür, anahtar değişkeni,
//                                              sağlık adresi, sözleşme sürümü). Yerleşik sağlayıcılar değiştirilemez.
//   2. Katalog (Provider Game Catalog)        validateCatalog(): sağlayıcının oyun listesi (JSON) doğrulanır ve TASLAK
//                                              girdilerine çevrilir; otomatik yayın YOK (owner yayın kapısı aynen geçerli).
//   3. Harici oyun kimliği (External ID)      gc_games.external_id; (sağlayıcı, harici kimlik) tekildir.
//   4. Sağlayıcı kimlik doğrulaması           Her sunucu→sunucu çağrısı HMAC-SHA256 + ±300 sn zaman penceresi.
//   5. Oturum oluşturma (Session Creation)    TR Live açar (masa/eşleşme/masasız); sağlayıcı oturum AÇMAZ.
//   6. Oyuncu doğrulaması (Player Auth)       60 sn tek kullanımlık kod → POST /api/game-center/play/exchange → 15 dk oyun
//                                              bileti; GET /play/me. Uygulamanın oturum bileti oyuna ASLA verilmez.
//   7. Oda / oyuncu eşlemesi                  Oyuncu yalnız oturuma özel takma kimlikle (pid) ve koltukla bilinir;
//                                              kullanıcı kimliği, ID numarası, oda kimliği sağlayıcıya gitmez.
//   8. İmzalı bildirim (Signed Webhook)       POST /providers/:id/result (masa sonucu), POST /providers/:id/ops (tur).
//   9. Sonuç geri çağrısı (Result Callback)   Yalnız sıralama (pid listesi). Ödül tutarını TR Live hesaplar.
//  10. Hata yönetimi                          ERROR_CODES (HTTP durum → anlamı); aynı olay kimliği ikinci kez işlenmez.
//  11. Sürüm yönetimi                         gc_providers.api_version; bu sunucunun desteklediği: SUPPORTED_API_VERSIONS.
//  12. Sağlık durumu (Provider Health)        checkHealth(): sağlık adresine imzalı GET; ok / degraded / down kaydı.
import crypto from 'node:crypto';
import { query } from '../../infrastructure/database/database.js';
import { normalizeGameInput } from './catalog.service.js';

export const CONTRACT_VERSION = '1';
export const SUPPORTED_API_VERSIONS = Object.freeze(['1']);
export const HEALTH_TIMEOUT_MS = 3000;
const SIG_WINDOW_SEC = 300;

/** Sağlayıcıya dönen hata kodları (sözleşme belgesi; uçlar bu durumları kullanır). */
export const ERROR_CODES = Object.freeze({
  400: 'İstek alanları geçersiz (tur kimliği, tutar, sıralama biçimi).',
  401: 'İmza ya da zaman damgası geçersiz (±300 sn).',
  402: 'Oyuncunun bakiyesi yetersiz (tur girişi düşülmedi).',
  403: 'Oturum bu sağlayıcıya ait değil ya da bu işlem bu oyunda kabul edilmez.',
  404: 'Sağlayıcı, oturum ya da oyuncu bulunamadı.',
  409: 'Tur kapalı / oyuncu tura zaten katıldı / tur dolu.',
  422: 'Sıralamada oturuma ait olmayan oyuncu var.',
});

/** Sağlık yoklaması imzası: HMAC-SHA256(anahtar, "health|<ts>"), onaltılık. Sağlayıcı aynı formülle doğrular. */
export function healthSignature(secret, ts) {
  return crypto.createHmac('sha256', String(secret)).update(`health|${ts}`).digest('hex');
}

/** Sağlık yanıtını değerlendirir (saf): { status, detail }. */
export function judgeHealth({ httpStatus = 0, body = null, error = null, apiVersion = '1' } = {}) {
  if (error) return { status: 'down', detail: String(error).slice(0, 200) };
  if (httpStatus < 200 || httpStatus >= 300) return { status: 'down', detail: `HTTP ${httpStatus}` };
  if (!body || typeof body !== 'object' || body.ok !== true) return { status: 'degraded', detail: 'Sağlayıcı "ok: true" dönmedi.' };
  const v = body.apiVersion === undefined ? null : String(body.apiVersion);
  if (v && v !== String(apiVersion)) return { status: 'degraded', detail: `Sözleşme sürümü uyuşmuyor (sağlayıcı ${v}, kayıt ${apiVersion}).` };
  if (!SUPPORTED_API_VERSIONS.includes(String(apiVersion))) return { status: 'degraded', detail: `Sözleşme sürümü ${apiVersion} desteklenmiyor.` };
  return { status: 'ok', detail: '' };
}

/**
 * Bir sağlayıcının sağlık adresini imzalı olarak yoklar ve sonucu kaydeder. Yalnız https; 3 sn zaman aşımı; yönlendirme
 * izlenmez (izin verilen adres dışında bir yere istek gitmez). Gizli anahtar istekte DEĞİL, yalnız imzada kullanılır.
 */
export async function checkHealth(provider, { fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  if (!provider?.health_url || !/^https:\/\//.test(provider.health_url)) return { status: 'unknown', detail: 'Sağlık adresi tanımlı değil.' };
  const secret = provider.secret_env ? process.env[provider.secret_env] : null;
  let verdict;
  if (!secret) verdict = { status: 'down', detail: 'İmza anahtarı sunucuda tanımlı değil.' };
  else {
    const ts = Math.floor(now() / 1000);
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), HEALTH_TIMEOUT_MS);
    try {
      const r = await fetchImpl(provider.health_url, {
        method: 'GET', redirect: 'manual', signal: ctl.signal,
        headers: { accept: 'application/json', 'x-trlive-ts': String(ts), 'x-trlive-sign': healthSignature(secret, ts), 'x-trlive-provider': provider.id },
      });
      let body = null;
      try { body = await r.json(); } catch { body = null; }
      verdict = judgeHealth({ httpStatus: r.status, body, apiVersion: provider.api_version ?? '1' });
    } catch (e) {
      verdict = judgeHealth({ error: e.name === 'AbortError' ? 'Zaman aşımı (3 sn).' : (e.message || 'Bağlantı hatası.') });
    } finally {
      clearTimeout(timer);
    }
  }
  await query(
    `UPDATE gc_providers SET health_status = $2, health_detail = $3, health_checked_at = NOW() WHERE id = $1`,
    [provider.id, verdict.status, verdict.detail.slice(0, 200)],
  );
  return verdict;
}

/** Sağlık adresi tanımlı, etkin harici sağlayıcıların hepsini yoklar (zamanlayıcı; bugün kayıtlı sağlayıcı yoksa iş yok). */
export async function checkAllProviders(opts = {}) {
  const r = await query(`SELECT * FROM gc_providers WHERE kind = 'external' AND enabled AND health_url IS NOT NULL`);
  const out = {};
  for (const p of r.rows) out[p.id] = (await checkHealth(p, opts)).status;
  return out;
}

export function startProviderHealthTicker(ms = 5 * 60_000) {
  const t = setInterval(() => { checkAllProviders().catch((e) => console.error('Sağlayıcı sağlık yoklaması:', e.message)); }, ms);
  t.unref();
  return t;
}

/**
 * Sağlayıcı kataloğu (JSON) doğrulaması. Girdi: { apiVersion, games: [{ externalId, title, entryUrl, allowedOrigins,
 * minPlayers, maxPlayers, playModes, orientation, ... }] }. Çıktı: her oyun için ya { externalId, draft } ya
 * { externalId, error }. Hiçbir şey veritabanına YAZILMAZ; taslağı yönetici oluşturur, yayını owner yapar.
 * Ekonomi alanları (Coin, havuz, pay) sağlayıcıdan ALINMAZ: TR Live tarafında yönetici belirler.
 */
export function validateCatalog(providerId, manifest) {
  if (!manifest || typeof manifest !== 'object' || !Array.isArray(manifest.games)) return { ok: false, error: 'Katalog { games: [...] } biçiminde olmalı.', items: [] };
  const v = String(manifest.apiVersion ?? CONTRACT_VERSION);
  if (!SUPPORTED_API_VERSIONS.includes(v)) return { ok: false, error: `Sözleşme sürümü ${v} desteklenmiyor.`, items: [] };
  if (manifest.games.length > 100) return { ok: false, error: 'Bir katalogda en çok 100 oyun olabilir.', items: [] };
  const seen = new Set();
  const items = manifest.games.map((g, i) => {
    const externalId = String(g?.externalId ?? '').trim();
    try {
      if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(externalId)) throw new Error('externalId geçersiz.');
      if (seen.has(externalId)) throw new Error('externalId tekrar ediyor.');
      seen.add(externalId);
      const slug = `${providerId}-${externalId}`.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
      const draft = normalizeGameInput({
        slug, providerId, engine: providerId.replace(/[^a-z0-9_-]/g, '').slice(0, 30) || 'external', categoryId: 'casual',
        title: g.title, subtitle: g.subtitle ?? '', description: g.description ?? '',
        entryUrl: g.entryUrl, allowedOrigins: g.allowedOrigins ?? [], playModes: g.playModes ?? ['direct'],
        minPlayers: g.minPlayers ?? 1, maxPlayers: g.maxPlayers ?? 1, orientation: g.orientation ?? 'portrait',
        openMode: g.openMode ?? 'overlay', maxMinutes: g.maxMinutes ?? 30, externalId,
        economy: 'free', resultSource: 'provider_signed', mechanic: 'skill',
      });
      return { index: i, externalId, draft };
    } catch (e) {
      return { index: i, externalId, error: e.message };
    }
  });
  return { ok: items.every((x) => !x.error), items };
}

/** Sağlayıcının imzalı isteğindeki zaman damgası pencerede mi (sözleşme kuralı; uçlar aynı pencereyi kullanır). */
export const tsFresh = (ts, nowSec = Date.now() / 1000) => Number.isFinite(Number(ts)) && Math.abs(nowSec - Number(ts)) <= SIG_WINDOW_SEC;
