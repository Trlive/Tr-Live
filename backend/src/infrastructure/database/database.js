import pg from 'pg';
import { config } from '../../config.js';
import { currentFinanceActor } from './finance_actor.js';
import { moneyMark, writesLedger } from './money_commit.js';
import { recordQuery } from '../observability/metrics.js';

const { Pool } = pg;
let pool; let financePool;
// Küçük/ücretsiz veritabanı planlarında bağlantı sınırı düşüktür (Aiven Free: toplam 20, bir kısmını Aiven kendisi kullanır;
// Render yeni sürümü açarken eski sürüm de birkaç dakika açık kalır). Havuz bu yüzden 5 ile sınırlı; DATABASE_POOL_MAX ile değişir.
const POOL_MAX = Math.min(Math.max(Number(process.env.DATABASE_POOL_MAX) || 5, 1), 50);
// Donma koruması: takılan tek bir sorgu ya da yarıda bırakılmış bir işlem havuzdaki bağlantıları (ve tuttuğu kilitleri) süresiz
// tutarsa bütün uygulama durur (odalar, hediyeler, girişler). Sınırlar ortam değişkeniyle ayarlanır; 0 = kapalı.
//  - DB_STATEMENT_TIMEOUT_MS (varsayılan 30 sn): tek sorgunun en uzun süresi. Aşan sorgu iptal edilir (57014), istek hata alır.
//  - DB_IDLE_TX_TIMEOUT_MS (varsayılan 60 sn): BEGIN'den sonra hiçbir sorgu gelmeden açık bekleyen işlem kapatılır.
// Uzun sürmesi doğal işler (mutabakat taraması, dönem kapanışı) kendi işlemlerinde `SET LOCAL statement_timeout` ile daha uzun
// süre alır; migration çalıştırıcısı sınırı kapatır (büyük indeks oluşturmak 30 sn'yi aşabilir).
const msEnv = (name, def) => {
  const v = process.env[name];
  if (v === undefined || v === '') return def;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 ? n : def;
};

// JIT (sorgu derleme) uygulamanın KENDİ bağlantılarında kapalıdır. PostgreSQL, tahmini maliyeti jit_above_cost'u (100 bin)
// aşan her sorguyu çalıştırmadan önce LLVM ile derler. Bu uygulamanın sorguları kısa (OLTP); derleme kazancı yok, bedeli
// büyük: yerel ölçümde ana sayfa oda listesinde derleme sorgu başına ~1,9 sn sürdü
// (sorgunun kendisi ~20 ms), gizli kullanıcı temizleyicisinde 4,9 sn. Sunucu ayarına dokunulmaz (postgresql.conf / ALTER
// SYSTEM yok); her yeni havuz bağlantısının ilk komutu `SET jit = off` olur. DB_JIT=on eski davranışa döndürür.
const JIT_OFF = (process.env.DB_JIT ?? 'off').toLowerCase() !== 'on';
// pg-pool `onConnect`: bağlantı ilk isteğe verilmeden ÖNCE beklenir (üst üste sorgu yok). Hata (ör. ayarı reddeden bir
// bağlantı havuzlayıcısı) bağlantıyı bozmaz: yok sayılır, bağlantı eski davranışla (JIT sunucu ayarında) kullanılır.
async function onConnect(client) {
  if (JIT_OFF) await client.query('SET jit = off').catch(() => {});
}

function sslOption() {
  // Sağlayıcının CA sertifikası verilirse (ör. Aiven "CA certificate") sertifika tam doğrulanır.
  if (process.env.DATABASE_CA) return { ca: process.env.DATABASE_CA.replace(/\\n/g, '\n'), rejectUnauthorized: true };
  if (config.databaseSsl === 'false') return false;
  if (config.databaseSsl === 'true') return { rejectUnauthorized: true };
  return { rejectUnauthorized: false }; // 'no-verify'
}

/**
 * Bağlantı adresindeki SSL parametreleri (Aiven/Supabase/Neon adreslerinin sonundaki ?sslmode=require gibi) pg'de
 * aşağıdaki ssl ayarını ezer ve sağlayıcının kendi sertifika zinciriyle "self-signed certificate" hatası verir.
 * Bu yüzden adresten çıkarılır; SSL davranışı DATABASE_SSL (ve isteğe bağlı DATABASE_CA) ile belirlenir.
 */
export function dbTarget(raw) {
  try {
    const u = new URL(raw);
    const mode = (u.searchParams.get('sslmode') || '').toLowerCase();
    for (const k of ['sslmode', 'ssl', 'sslrootcert', 'sslcert', 'sslkey', 'sslcrl', 'uselibpqcompat']) u.searchParams.delete(k);
    return { connectionString: u.toString(), sslDisabled: mode === 'disable' };
  } catch {
    return { connectionString: raw, sslDisabled: false };
  }
}

export function db() {
  if (!pool) {
    if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL tanımlı değil');
    const t = dbTarget(process.env.DATABASE_URL);
    pool = new Pool({
      connectionString: t.connectionString,
      ssl: t.sslDisabled ? false : sslOption(),
      max: POOL_MAX,
      // Boştaki bağlantılar 5 dk açık tutulur: veritabanı ayrı bir sunucuda (Aiven) olduğundan her yeni bağlantı
      // (TCP + SSL + şifre doğrulama) birkaç gidiş-dönüş, yani her istekte fazladan ~0,3–1 sn demekti. Eskiden 10 sn
      // boşta kalan bağlantı kapanıyor, az kullanıcıyla neredeyse her istek yeni bağlantı açıyordu.
      idleTimeoutMillis: 5 * 60 * 1000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10000,
      // Bağlantı alınamazsa istek sonsuza dek beklemesin: 15 sn sonra anlaşılır hata döner.
      connectionTimeoutMillis: 15000,
      statement_timeout: msEnv('DB_STATEMENT_TIMEOUT_MS', 30000),
      idle_in_transaction_session_timeout: msEnv('DB_IDLE_TX_TIMEOUT_MS', 60000),
      onConnect,
    });
    pool.on('error', (error) => console.error('PostgreSQL havuz hatası:', error.message));
  }
  return pool;
}

// Paket 1: AYRI, sınırlı yetkili finans bağlantısı (trlive_finance). Yalnızca İŞLETME SAHİBİ mali istekleri (requireOwner →
// finance_actor işareti) bu havuzu kullanır; guard (migration 130) mali kaydı yalnızca bu rolden kabul eder. Uygulamanın
// normal rolü (trlive_app) mali kayıt yazamaz. FINANCE_DATABASE_URL yoksa (rol ayrımı yok) normal havuza düşülür.
export function financeDb() {
  if (!process.env.FINANCE_DATABASE_URL) return db();
  if (!financePool) {
    const t = dbTarget(process.env.FINANCE_DATABASE_URL);
    financePool = new Pool({
      connectionString: t.connectionString,
      ssl: t.sslDisabled ? false : sslOption(),
      max: Math.max(2, Math.floor(POOL_MAX / 2)),
      idleTimeoutMillis: 5 * 60 * 1000, keepAlive: true, keepAliveInitialDelayMillis: 10000,
      connectionTimeoutMillis: 15000,
      statement_timeout: msEnv('DB_STATEMENT_TIMEOUT_MS', 30000),
      idle_in_transaction_session_timeout: msEnv('DB_IDLE_TX_TIMEOUT_MS', 60000),
      onConnect,
    });
    financePool.on('error', (error) => console.error('PostgreSQL finans havuzu hatası:', error.message));
  }
  return financePool;
}

// Sorgu süresi ölçülür: "uygulama yavaş" şikâyetinde suçlunun uç mu yoksa tek bir SQL mi
// olduğunu ayırt etmenin tek yolu bu. Ölçüm yalnızca SÜRE ve normalleştirilmiş sorgu
// metnini alır; parametre DEĞERLERİ hiçbir zaman kayda girmez.
async function timed(sql, run) {
  const t = process.hrtime.bigint();
  try {
    const r = await run();
    recordQuery({ ms: Number(process.hrtime.bigint() - t) / 1e6, sql });
    return r;
  } catch (error) {
    recordQuery({ ms: Number(process.hrtime.bigint() - t) / 1e6, sql, failed: true });
    throw error;
  }
}

// Mali işlem işaretli istekte (requireOwner) tek sorgu da işlem içinde çalışır: işaret SET LOCAL ile yalnızca o işleme
// verilir, havuzdaki bağlantıda kalmaz (bkz. finance_actor.js).
export const query = (text, params = []) => (currentFinanceActor()
  ? tx((c) => c.query(text, params))
  : timed(text, () => db().query(text, params)));

/** Bağlantı havuzu durumu (yönetim paneli). */
export function poolStats() {
  if (!pool) return { total: 0, idle: 0, waiting: 0, max: POOL_MAX };
  return { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount, max: POOL_MAX };
}

// İşlemi kaydeder. İki sessiz tuzak burada kapanır:
//  - Sunucu COMMIT'e "ROLLBACK" yanıtı verebilir (işlem içinde yutulmuş bir sorgu hatası): hata atılmaz, ama hiçbir şey
//    kaydedilmemiştir. Çağıran bunu başarı sanmasın.
//  - COMMIT gönderildikten sonra bağlantı koparsa sonuç BİLİNMEZ (kaydedilmiş olabilir). Para isteğinde işaret 'unknown'
//    kalır; sunucunun açıkça reddettiği COMMIT (kısıt ihlali gibi SQLSTATE'li hata) ise geri alınmıştır.
const COMMIT_REJECTED = /^(?!08|53|57|58|XX)[0-9A-Z]{5}$/; // bağlantı / kapanış / iç hata sınıfları "reddedildi" sayılmaz
async function commit(client, mark) {
  if (mark && mark.state !== 'committed') mark.state = 'unknown';
  let done;
  try {
    done = await client.query('COMMIT');
  } catch (error) {
    if (mark && mark.state === 'unknown' && COMMIT_REJECTED.test(error.code ?? '')) mark.state = null;
    throw error;
  }
  if (done?.command === 'ROLLBACK') {
    if (mark && mark.state === 'unknown') mark.state = null;
    throw new Error('İşlem kaydedilemedi: işlem içindeki bir sorgu hata almış ve hata yutulmuş (COMMIT → ROLLBACK).');
  }
  if (mark) mark.state = 'committed';
}

export async function tx(fn) {
  // İşletme sahibi mali isteği (finance_actor) ayrı finans bağlantısından yürür (migration 130 guard'ı yalnızca onu kabul eder).
  const client = await (currentFinanceActor() ? financeDb() : db()).connect();
  // Havuzdan ALINMIŞ bağlantıda 'error' olayını dinleyen olmazsa Node süreci ÇÖKER (havuzun kendi dinleyicisi yalnızca boştaki
  // bağlantıları kapsar). Veritabanı bağlantıyı kapatabilir: açık işlem süre sınırı (DB_IDLE_TX_TIMEOUT_MS), yeniden başlatma,
  // ağ kopması. Bu durumda işlem normal bir hatayla geri döner ve bozuk bağlantı havuza GERİ KONMAZ (atılır).
  let broken = null;
  const onError = (error) => { broken = error; console.error('PostgreSQL işlem bağlantısı koptu:', error.message); };
  client.on('error', onError);
  // İşlem içindeki sorgular da ölçülür. Yavaş SQL'lerin çoğu işlem içindedir (kilit bekleme),
  // ölçüm yalnızca havuz üzerinden gidenleri saysaydı en önemli kısmı kaçırırdı.
  const raw = client.query.bind(client);
  // Tüm argümanlar olduğu gibi geçirilir: pg'nin query(text, values, callback) biçimi de
  // çalışsın. Yalnızca metin sorgular ölçülür; nesne/akış biçimleri dokunulmadan geçer.
  const mark = moneyMark(); // tek seferlik anahtarlı para isteği (bkz. money_commit.js)
  let ledger = false;
  client.query = (...args) => {
    if (typeof args[0] !== 'string') return raw(...args);
    if (mark && !ledger && writesLedger(args[0])) ledger = true;
    return timed(args[0], () => raw(...args));
  };
  try {
    await client.query('BEGIN');
    const actor = currentFinanceActor();
    if (actor) await client.query(`SELECT set_config('trlive.finance_actor', $1, true)`, [actor]);
    const result = await fn(client);
    await commit(client, ledger ? mark : null);
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) { /* bağlantı zaten kopmuş olabilir */ }
    throw error;
  } finally {
    // Yama SÖKÜLMEK ZORUNDA: bağlantı havuza geri döner ve aynı nesne yeniden kullanılır.
    // Sökülmezse her tx() bir öncekinin sarmalayıcısını sarar; sarmalayıcı zinciri büyür,
    // her sorgu birden çok kez sayılır ve bellek sızar.
    client.query = raw;
    client.removeListener('error', onError);
    client.release(broken ?? undefined);
  }
}

export async function closeDb() {
  if (pool) { await pool.end(); pool = undefined; }
}
