// Alarmlar: bir şey bozulduğunda haber veren kısım.
//
// Denetimdeki boşluk (I-02) aynen şuydu: "alarm yok — bir şey bozulduğunda kimse haber
// almıyor". Panelde sayı vardı ama panele bakan kimse yoksa sayı bir işe yaramıyordu.
//
// Tasarım kararları:
//  - Kurallar BURADA, tek yerde ve veriyle birlikte okunur halde. Eşikler ortam
//    değişkeniyle değiştirilebilir ama varsayılanları makul olmalı, çünkü kimse
//    ayarlamayacak.
//  - Her kural AÇILIR ve KAPANIR. Açık alarm tekrar tetiklenirse yeni satır açılmaz,
//    hit_count artar (alerts_open_key tekil dizini). Durum düzelince kendiliğinden
//    kapanır (resolved_at). Böylece panelde "şu an bozuk olan" listesi doğru kalır.
//  - Bildirim yalnızca alarm AÇILIRKEN (ve uyarı kritiğe dönerken) gider. Her turda gönderilseydi 5 dakikada bir
//    bildirim yağar, iki günde kimse bakmaz olurdu (alarm yorgunluğu).
//  - Kuralın kendisi patlarsa tüm tur çökmemeli: her kural ayrı try içinde.
import fs from 'node:fs';
import { poolStats, query } from '../../infrastructure/database/database.js';
import { errorWindow, snapshot } from '../../infrastructure/observability/metrics.js';
import { log } from '../../infrastructure/observability/log.js';
import { notifyUser } from './notify.service.js';
import { livekitHealth } from '../../infrastructure/livekit/livekit.js';
import { ownerIds } from '../../middleware/authentication/privilege.js';

const num = (key, fallback) => Number(process.env[key] ?? fallback);

// Dış bağımlılıklar testte değiştirilebilsin diye tek nesnede.
export const deps = {
  livekitHealth,
  // Sunucudaki /opt/trlive/state (compose ile bağlı): boş alanı ana diskin boş alanıdır. Klasör yoksa (geliştirme) kural sessizdir.
  stateDir: '/srv/state',
  diskFree(dir) { const s = fs.statfsSync(dir); return s.bavail * s.bsize; },
};
let mediaFails = 0;
export function _resetAlertState() { mediaFails = 0; }

/** Kurallar: her biri {key, severity, title, detail} döndürür ya da sorun yoksa null. */
const RULES = [
  {
    key: 'api_error_rate',
    async check() {
      const w = errorWindow();
      // En az 50 istek görülmeden oran anlamlı değil: 2 istekten 1'i hata ise %50 çıkar
      // ve her gecede boş yere alarm çalardı.
      const min = num('ALERT_MIN_REQUESTS', 50);
      const limit = num('ALERT_ERROR_RATE', 0.05);
      if (w.count < min || w.rate <= limit) return null;
      return {
        severity: w.rate > limit * 3 ? 'critical' : 'warn',
        title: `API hata oranı %${(w.rate * 100).toFixed(1)} (son ${w.minutes} dk)`,
        detail: { requests: w.count, errors: w.errors, rate: Number(w.rate.toFixed(4)), limit },
      };
    },
  },
  {
    key: 'db_pool',
    async check() {
      const p = poolStats();
      // Bekleyen istek varsa havuz yetmiyor demektir: istekler sıraya giriyor,
      // kullanıcı "uygulama dondu" diyor ama CPU boş görünüyor.
      if (p.waiting < num('ALERT_POOL_WAITING', 3)) return null;
      return {
        severity: p.waiting >= p.max ? 'critical' : 'warn',
        title: `Veritabanı havuzunda ${p.waiting} istek bekliyor`,
        detail: p,
      };
    },
  },
  {
    key: 'api_latency',
    async check() {
      const limit = num('ALERT_P95_MS', 3000);
      // En az 20 örnek: açılıştaki ilk birkaç yavaş istek alarm çalmasın.
      const slow = snapshot({ limit: 200 }).routes.filter((r) => r.count >= 20 && r.p95 > limit);
      if (!slow.length) return null;
      return {
        severity: 'warn',
        title: `${slow.length} uçta p95 gecikmesi ${limit} ms üstünde`,
        detail: { limit, routes: slow.slice(0, 10).map((r) => ({ route: `${r.method} ${r.route}`, p95: r.p95, count: r.count })) },
      };
    },
  },
  {
    key: 'reconcile_mismatch',
    async check() {
      // Mutabakat farkı = bakiye ile defter tutmuyor. Bu para meselesidir; eşik yok,
      // bir tane bile fark varsa alarm.
      const r = await query(
        `SELECT id, finished_at, mismatches, coin_diff, diamond_diff, usd_diff, dealer_mismatches, dealer_diff
           FROM wallet_recon_runs WHERE finished_at IS NOT NULL ORDER BY id DESC LIMIT 1`,
      );
      const run = r.rows[0];
      // Kullanıcı farkı (Coin, Elmas, Fasulye) ve bayi stok farkı aynı alarmda.
      if (!run || (Number(run.mismatches) === 0 && Number(run.dealer_mismatches) === 0)) return null;
      const parts = [];
      if (Number(run.mismatches)) parts.push(`${run.mismatches} kullanıcı`);
      if (Number(run.dealer_mismatches)) parts.push(`${run.dealer_mismatches} bayi`);
      return {
        severity: 'critical',
        title: `Mutabakatta fark var: ${parts.join(', ')}`,
        detail: { runId: String(run.id), coinDiff: String(run.coin_diff), diamondDiff: String(run.diamond_diff),
          usdDiff: String(run.usd_diff), dealerMismatches: Number(run.dealer_mismatches), dealerDiff: String(run.dealer_diff),
          finishedAt: run.finished_at },
      };
    },
  },
  {
    key: 'reconcile_stale',
    async check() {
      // Mutabakat hiç çalışmıyorsa "fark yok" demek anlamsızdır: sessizlik, iyi haber değil.
      const hours = num('ALERT_RECONCILE_HOURS', 36);
      const r = await query(`SELECT MAX(finished_at) AS last FROM wallet_recon_runs WHERE failed = false`);
      const last = r.rows[0]?.last;
      if (last && Date.now() - new Date(last).getTime() < hours * 3600e3) return null;
      return { severity: 'warn', title: `Mutabakat ${hours} saattir çalışmadı`, detail: { lastRun: last ?? null } };
    },
  },
  {
    key: 'unpaid_statements',
    async check() {
      // Ödenmemiş kazanç birikiyorsa yayıncı/ajans parasını alamıyor demektir.
      const limit = num('ALERT_UNPAID_DAYS', 14);
      const r = await query(
        `SELECT 'host' AS kind, COUNT(*)::int AS n FROM host_statements s JOIN payout_periods p ON p.id = s.period_id
           WHERE s.status = 'pending' AND p.closed_at < NOW() - ($1 || ' days')::interval
         UNION ALL
         SELECT 'agency', COUNT(*)::int FROM agency_statements s JOIN payout_periods p ON p.id = s.period_id
           WHERE s.status = 'pending' AND p.closed_at < NOW() - ($1 || ' days')::interval
         UNION ALL
         SELECT 'assistant', COUNT(*)::int FROM assistant_statements s JOIN payout_periods p ON p.id = s.period_id
           WHERE s.status = 'pending' AND p.closed_at < NOW() - ($1 || ' days')::interval`,
        [String(limit)],
      );
      const total = r.rows.reduce((s, x) => s + x.n, 0);
      if (!total) return null;
      return {
        severity: 'warn',
        title: `${total} hak ediş ${limit} gündür ödenmedi`,
        detail: Object.fromEntries(r.rows.map((x) => [x.kind, x.n])),
      };
    },
  },
  {
    key: 'media_server',
    async check() {
      // Ses/görüntü sunucusu (LiveKit) yanıt vermiyorsa odalara kimse bağlanamaz; API sağlıklı görünse bile.
      // Tek seferlik gecikme alarm çalmasın: art arda iki başarısız denetimde açılır.
      const h = await deps.livekitHealth();
      if (!h.configured || h.ok) { mediaFails = 0; return null; }
      mediaFails += 1;
      if (mediaFails < num('ALERT_MEDIA_FAILS', 2)) return null;
      return { severity: 'critical', title: 'Ses/görüntü sunucusuna ulaşılamıyor', detail: { error: h.error, latencyMs: h.latencyMs, fails: mediaFails } };
    },
  },
  {
    key: 'disk_space',
    async check() {
      // Disk dolarsa veritabanı durur ve uygulama hiç açılmaz; sunucu 3 GB'ın altında kendisi yer açar, haber ondan önce gider.
      if (!fs.existsSync(deps.stateDir)) return null;
      const freeGb = deps.diskFree(deps.stateDir) / 1024 ** 3;
      if (freeGb >= num('ALERT_DISK_GB', 5)) return null;
      return {
        severity: freeGb < num('ALERT_DISK_CRITICAL_GB', 2) ? 'critical' : 'warn',
        title: `Sunucu diskinde yer azaldı: ${freeGb.toFixed(1)} GB kaldı`,
        detail: { freeGb: Number(freeGb.toFixed(2)) },
      };
    },
  },
  {
    key: 'update_blocked',
    async check() {
      // GitHub'a yüklenen sürüm kurulamadıysa eski sürüm çalışmayı sürdürür; haber verilmezse güncellendi sanılır (update.sh yazar).
      const has = (f) => fs.existsSync(`${deps.stateDir}/${f}`);
      if (has('too-big')) return { severity: 'warn', title: 'Yeni sürüm diske sığmayacak kadar büyük, kurulmadı', detail: { file: 'too-big' } };
      if (has('bad-commit')) return { severity: 'warn', title: 'Yeni sürüm kurulamadı, önceki sürüm çalışıyor', detail: { file: 'bad-commit' } };
      return null;
    },
  },
  {
    key: 'media_abuse',
    async check() {
      // Saatlik indirme sınırına takılan hesaplar: hediye/efekt dosyalarını toplu çekme denemesi olabilir.
      const r = await query(
        `SELECT user_id::text, SUM(hits)::bigint AS hits, SUM(denied)::bigint AS denied
           FROM media_access_stats WHERE hour >= date_trunc('hour', NOW()) - interval '1 hour' AND denied > 0
          GROUP BY user_id ORDER BY SUM(denied) DESC LIMIT 10`,
      );
      if (!r.rows.length) return null;
      return {
        severity: 'warn',
        title: `${r.rows.length} hesap medya indirme sınırına takıldı`,
        detail: { users: r.rows.map((x) => ({ userId: x.user_id, hits: Number(x.hits), denied: Number(x.denied) })) },
      };
    },
  },
];

async function openAlert(key, { severity, title, detail }) {
  // Açıksa güncelle, değilse aç. Tekil dizin yarışı da burada çözülür (ON CONFLICT).
  const r = await query(
    `INSERT INTO alerts(alert_key, severity, title, detail)
     VALUES($1,$2,$3,$4::jsonb)
     ON CONFLICT (alert_key) WHERE resolved_at IS NULL
     DO UPDATE SET last_seen_at = NOW(), hit_count = alerts.hit_count + 1,
                   severity = EXCLUDED.severity, title = EXCLUDED.title, detail = EXCLUDED.detail
     RETURNING id, hit_count, (SELECT o.severity FROM alerts o WHERE o.alert_key = $1 AND o.resolved_at IS NULL) AS was`,
    [key, severity, title, JSON.stringify(detail ?? {})],
  );
  const row = r.rows[0];
  const isNew = Number(row.hit_count) === 1;
  log[severity === 'critical' ? 'error' : 'warn']('alert_open', { key, severity, title, hit: row.hit_count, isNew });
  // Alt sorgu güncellemeden önceki hâli görür: uyarı kritiğe dönerse bir kez daha haber verilir.
  if (isNew || (row.was === 'warn' && severity === 'critical')) await notifyAdmins(severity, title);
  return row;
}

async function notifyAdmins(severity, title) {
  try {
    // İşletme sahibi (OWNER_USER_IDS) veritabanında yönetici olmayabilir; uyarı ona da gider.
    const admins = (await query(
      `SELECT id FROM users WHERE (system_role = 'admin' OR id = ANY($1::uuid[])) AND account_status = 'active'
        ORDER BY id = ANY($1::uuid[]) DESC LIMIT 20`,
      [[...await ownerIds()]],
    )).rows;
    for (const a of admins) {
      await notifyUser(a.id, 'system_alert', severity === 'critical' ? 'Sistem alarmı' : 'Sistem uyarısı', title, { severity });
    }
  } catch (error) {
    // Bildirim gidemezse alarmın kendisi yine de kayıtlı: sessizce yutulmaz, kayda düşer.
    log.error('alert_notify_failed', { error });
  }
}

/** Tüm kuralları değerlendirir; açılanı açar, düzeleni kapatır. */
export async function runAlertChecks() {
  const open = new Set();
  for (const rule of RULES) {
    try {
      const hit = await rule.check();
      if (hit) { open.add(rule.key); await openAlert(rule.key, hit); }
    } catch (error) {
      // Bir kuralın hatası diğerlerini durdurmaz. Durdursaydı tek bozuk sorgu yüzünden
      // bütün alarm sistemi sessizce kapanırdı — en tehlikeli hata biçimi.
      log.error('alert_rule_failed', { key: rule.key, error });
    }
  }
  const keys = RULES.map((r) => r.key).filter((k) => !open.has(k));
  if (keys.length) {
    const r = await query(
      `UPDATE alerts SET resolved_at = NOW() WHERE resolved_at IS NULL AND alert_key = ANY($1::text[]) RETURNING alert_key`,
      [keys],
    );
    for (const row of r.rows) log.info('alert_resolved', { key: row.alert_key });
  }
  return { open: [...open] };
}

export async function listAlerts({ includeResolved = false, limit = 50 } = {}) {
  const r = await query(
    `SELECT a.id, a.alert_key, a.severity, a.title, a.detail, a.started_at, a.last_seen_at,
            a.hit_count, a.resolved_at, a.acked_at, u.username AS acked_by
       FROM alerts a LEFT JOIN users u ON u.id = a.acked_by
      WHERE ($1 OR a.resolved_at IS NULL)
      ORDER BY a.resolved_at IS NOT NULL, a.started_at DESC LIMIT $2`,
    [includeResolved, Math.min(Math.max(limit, 1), 200)],
  );
  return r.rows.map((x) => ({
    id: String(x.id), key: x.alert_key, severity: x.severity, title: x.title, detail: x.detail,
    startedAt: x.started_at, lastSeenAt: x.last_seen_at, hitCount: x.hit_count,
    resolvedAt: x.resolved_at, ackedAt: x.acked_at, ackedBy: x.acked_by,
  }));
}

export async function ackAlert(id, userId) {
  const r = await query(`UPDATE alerts SET acked_by = $2, acked_at = NOW() WHERE id = $1 RETURNING id`, [id, userId]);
  return r.rowCount > 0;
}
