// Game Center — saf kurallar (veritabanı yok, birim testli): yayın denetimi, havuz dağıtımı, görünürlük.
//
// Ekonomi modelleri:
//   free  — Coin yok.
//   fee   — Oyuna katılım ücreti (Coin harcaması). Coin ödülü YOK. Hediye/mağaza harcamasıyla aynı sınıf.
//   pool  — Girişler havuzda toplanır, sunucunun DOĞRULADIĞI sonuca göre sıralamadaki oyunculara dağıtılır.
//   outcome — Sonucu sağlayıcının belirlediği tur (slot, fishing benzeri). Harcama ve kazanç ortak Coin geçidinden
//           (wallet_gateway/) TR Live finans çekirdeğinde, oyunun yayınlanmış sınırlarıyla işlenir. Yalnız imzalı harici
//           sağlayıcı, yalnız masasız açılış; owner'ın uygunluk kaydı + ayrı "sağlayıcı sonuçlu oyun" onayı (outcomeAck) şart.
// Mekanik sınıfları:
//   skill — sonucu oyuncunun becerisi belirler.  mixed — beceri + şans (zar, kart dağıtımı).  chance — sonucu şans belirler.
//
// Uyum kuralları (Game Center görev tanımı, madde 5):
//   * pool her mekanikte owner'ın hukuk + mağaza uygunluk kaydı (compliance.approved) olmadan YAYINLANAMAZ.
//   * chance + fee de uygunluk kaydı ister.
//   * chance + pool ("Coin yatır → şans → Coin") kodda KAPALIDIR: Google Play "simulated gambling" yasağı uygunluk kaydıyla
//     aşılamaz. Açılması ayrı geliştirme kararı ister.
//   * Coin'li (fee/pool) oyunlarda sonuç ya oyun motorundan ya da imzalı sağlayıcı bildiriminden gelir; istemci beyanı
//     hiçbir koşulda Coin dağıtımını belirlemez (pool için result_source 'none' reddedilir).
//   * 'direct' (masasız): oyun dokununca doğrudan açılır, tur oyun sunucusundadır. Coin'li ise yalnız imzalı harici
//     sağlayıcıyla olur; Coin hareketlerini sağlayıcının imzalı tur talebiyle TR Live yapar (direct.service.js).
//     Masasız oyun başka bir biçimle (oda/lobi/tek kişi) birlikte yayınlanamaz.
import { hasLegacyTerm } from '../../shared/legacy_terms.js';
import { outcomeLimitErrors } from './wallet_gateway/limits.js';

export const ENGINES_IN_ROOM = Object.freeze({ ludo: { min: 2, max: 4 }, tek: { min: 2, max: 9 } });
export const MAX_ENTRY = 1_000_000_000;
export const PLAY_MODES = ['room', 'lobby', 'solo', 'direct'];
export const TAGS = ['new', 'popular', 'recommended'];

const ORIGIN_RE = /^https:\/\/[a-z0-9.-]+(:\d{1,5})?$/;

export function originOf(url) {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}`.toLowerCase();
  } catch { return null; }
}

/**
 * Oyunun yayınlanabilir olup olmadığı. game: gc_games satırı (+ provider_kind, provider_secret_env).
 * env: ortam değişkenleri (sağlayıcı anahtarı tanımlı mı). Dönen dizi boşsa yayınlanabilir.
 */
export function publishErrors(game, env = process.env) {
  const e = [];
  const g = game ?? {};
  const kind = g.provider_kind;
  const entries = (g.entry_options ?? []).map(Number);
  const modes = g.play_modes ?? [];
  if (!g.title || hasLegacyTerm(g.title) || hasLegacyTerm(g.subtitle ?? '')) e.push('Oyun adı boş ya da kullanımdan kaldırılmış bir terim içeriyor.');
  if (!modes.length || modes.some((m) => !PLAY_MODES.includes(m))) e.push('Oynama biçimi (oda / lobi / tek kişi) geçersiz.');
  if (g.min_players > g.max_players) e.push('En az oyuncu sayısı en çok oyuncu sayısından büyük olamaz.');

  if (kind === 'internal_room') {
    const lim = ENGINES_IN_ROOM[g.engine];
    if (!lim) e.push('Oda oyunu motoru yalnız ludo ya da tek olabilir.');
    else if (g.min_players < lim.min || g.max_players > lim.max) e.push(`Bu motor ${lim.min}–${lim.max} oyuncuyla çalışır.`);
    if (modes.some((m) => m !== 'room')) e.push('Ludo/TEK yalnız oda içinde oynanır.');
    if (g.result_source !== 'engine') e.push('Ludo/TEK sonucu oyun motorundan gelmelidir.');
  } else if (kind === 'internal_html5' || kind === 'external') {
    const allowed = (g.allowed_origins ?? []).map((o) => String(o).toLowerCase());
    if (!/^https:\/\//.test(g.entry_url ?? '')) e.push('Açılış adresi https ile başlamalıdır.');
    if (!allowed.length) e.push('İzin verilen köken listesi boş olamaz (boş liste = oyun açılmaz).');
    if (allowed.some((o) => !ORIGIN_RE.test(o))) e.push('İzin verilen kökenler https://alanadi[:port] biçiminde olmalıdır.');
    const eo = originOf(g.entry_url ?? '');
    if (eo && !allowed.includes(eo)) e.push('Açılış adresinin kökeni izin listesinde olmalıdır.');
    if (g.result_source === 'engine') e.push('Motor sonucu yalnız oda oyunlarında (Ludo/TEK) kullanılabilir.');
    if (modes.includes('solo') && g.min_players > 1) e.push('Tek kişilik biçimde en az oyuncu 1 olmalıdır.');
    if (modes.includes('direct')) {
      if (modes.length > 1) e.push('Masasız oyun başka bir oynama biçimiyle birlikte yayınlanamaz.');
      if (g.economy !== 'free' && (kind !== 'external' || g.result_source !== 'provider_signed')) {
        e.push('Coin\'li masasız oyun yalnız imzalı harici sağlayıcıyla çalışır (Coin hareketini imzalı tur talebiyle TR Live yapar).');
      }
    }
  } else {
    e.push('Sağlayıcı türü bilinmiyor.');
  }

  if (g.result_source === 'provider_signed') {
    if (kind !== 'external') e.push('İmzalı sonuç yalnız harici sağlayıcıda kullanılabilir.');
    if (!g.provider_secret_env || !env[g.provider_secret_env]) e.push('Sağlayıcının imza anahtarı sunucuda tanımlı değil.');
  }

  if (g.economy === 'free') {
    if (entries.length) e.push('Ücretsiz oyunda giriş Coin tutarı olamaz.');
  } else if (g.economy === 'fee' || g.economy === 'pool') {
    if (!entries.length) e.push('Coin\'li oyunda en az bir giriş tutarı tanımlanmalıdır.');
    if (entries.some((x) => !Number.isSafeInteger(x) || x < 1 || x > MAX_ENTRY)) e.push(`Giriş tutarları 1–${MAX_ENTRY} arasında tam sayı olmalıdır.`);
  } else if (g.economy === 'outcome') {
    if (kind !== 'external' || g.result_source !== 'provider_signed') e.push('Sağlayıcı sonuçlu oyun yalnız imzalı harici sağlayıcıyla çalışır.');
    if (modes.length !== 1 || modes[0] !== 'direct') e.push('Sağlayıcı sonuçlu oyun yalnız masasız (doğrudan) açılır.');
    if (entries.length) e.push('Sağlayıcı sonuçlu oyunda sabit giriş tutarı olmaz; harcama aralığı tur sınırlarıyla belirlenir.');
    e.push(...outcomeLimitErrors(g.outcome_limits));
  } else {
    e.push('Ekonomi modeli geçersiz.');
  }

  if (g.economy === 'pool') {
    if (g.mechanic === 'chance') e.push('Şansa dayalı oyunda Coin havuzu kapalıdır (Coin yatır → şans → Coin). Bu mekanik bu sürümde yayınlanamaz.');
    if (!['engine', 'provider_signed'].includes(g.result_source)) e.push('Havuzlu oyunda sonuç sunucu tarafından doğrulanmalıdır (motor ya da imzalı sağlayıcı).');
    if (g.min_players < 2) e.push('Havuzlu oyun en az 2 oyuncuyla oynanır.');
    if (modes.includes('solo')) e.push('Havuzlu oyun tek kişilik oynanamaz.');
    if (modes.includes('direct') && g.min_players < 2) e.push('Havuzlu masasız oyunda turu en az 2 oyuncu oynar.');
    const p = g.payout_bps ?? [];
    if (!p.length || p.some((x) => !Number.isInteger(x) || x <= 0) || p.reduce((a, b) => a + b, 0) !== 10000) e.push('Havuz payları pozitif olmalı ve toplamı 10000 (yüzde 100) olmalıdır.');
    if (p.length > g.max_players) e.push('Ödül sırası sayısı oyuncu sayısını geçemez.');
    if (!Number.isInteger(g.house_fee_bps) || g.house_fee_bps < 0 || g.house_fee_bps > 3000) e.push('Platform payı %0–%30 arasında olmalıdır.');
  }
  const needsCompliance = g.economy === 'pool' || g.economy === 'outcome' || (g.economy === 'fee' && g.mechanic === 'chance');
  if (needsCompliance && g.compliance?.approved !== true) {
    e.push('Bu oyun modeli için owner\'ın hukuk ve mağaza uygunluk kaydı gerekir (Uygunluk onayı).');
  }
  if (g.economy === 'outcome' && g.compliance?.outcomeAck !== true) {
    e.push('Sağlayıcı sonuçlu oyun için owner\'ın ayrı değerlendirme onayı gerekir (satın alınmış Coin\'le şans sonucu ve kazancın nakde dönüşme riski).');
  }
  return [...new Set(e)];
}

/**
 * Havuz dağıtımı. paidTotal: toplanan giriş (BigInt ya da sayı). ranked: sıralı kullanıcı kimlikleri (1. önce).
 * Sıradaki oyuncu sayısı pay sayısından azsa eksik paylar 1. sıraya eklenir; bölmeden kalan küsurat da 1. sıraya gider.
 * Hiç sıralı oyuncu yoksa null döner (çağıran herkese iade eder).
 */
export function computePayouts(paidTotal, houseFeeBps, payoutBps, ranked) {
  const pool = BigInt(paidTotal);
  if (!ranked.length || pool <= 0n) return null;
  const fee = (pool * BigInt(houseFeeBps)) / 10000n;
  const dist = pool - fee;
  const shares = payoutBps.slice(0, ranked.length).map(BigInt);
  const missing = 10000n - shares.reduce((a, b) => a + b, 0n);
  shares[0] += missing;
  const out = shares.map((bps, i) => ({ userId: ranked[i], rank: i + 1, amount: (dist * bps) / 10000n }));
  const dust = dist - out.reduce((a, b) => a + b.amount, 0n);
  out[0].amount += dust;
  return { pool, fee, payouts: out.filter((x) => x.amount > 0n) };
}

export function versionAtLeast(have, want) {
  if (!want) return true;
  const a = String(have || '').split('.').map((x) => Number.parseInt(x, 10) || 0);
  const b = String(want).split('.').map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return true;
}

/** Yayınlanmış sürüm bu kullanıcıya görünür mü (ülke, dil, platform, uygulama sürümü). */
export function visibleTo(snap, ctx = {}) {
  if (snap.countries?.length && !(ctx.country && snap.countries.includes(ctx.country))) return false;
  if (snap.langs?.length && !(ctx.lang && snap.langs.includes(ctx.lang))) return false;
  if (snap.platforms?.length && !(ctx.platform && snap.platforms.includes(ctx.platform))) return false;
  if (!versionAtLeast(ctx.appVersion, snap.min_app_version)) return false;
  return true;
}
