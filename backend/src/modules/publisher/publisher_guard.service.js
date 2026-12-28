// Yayıncı Güvenliği — tek yetkilendirme noktası. Yayıncı yapan HER yol claimPublisher'dan geçer (ajans daveti, ajans sahibinin
// kendisi, yönetim paneli); hiçbirinden geçmeyen yol veritabanında durur (trg_broadcasters_publisher_guard, migration 171).
// Yayın açma, koltuğa çıkma ve LiveKit anahtarı assertBroadcast'ten geçer. Kararlar: publisher_guard.rules.js.
//
// Kipler (publisher_guard_settings.mode): 'off' hiçbir şey yapmaz · 'observe' kimseyi engellemez, sahipliği ve olayları kaydeder ·
// 'enforce' engeller. Yönetimin koyduğu kısıtlama (users.publisher_restricted_until) her kipte geçerlidir.
//
// Normal hesaplar etkilenmez: aynı telefonda birden çok hesap açılabilir, oda açılabilir, mikrofona çıkılabilir. Kısıtlanan
// yalnız yayıncılık hakkıdır (ajansa bağlı, maaş alan hesap).
import crypto from 'node:crypto';
import { query, tx } from '../../infrastructure/database/database.js';
import { fail } from '../../shared/errors/http.js';
import { log } from '../../infrastructure/observability/log.js';
import { jwtSecret } from '../../config.js';
import { cleanDevice } from '../../shared/rules/device.rules.js';
import { pushClientConfig } from '../../shared/utils/firebase_config.js';
import { finCryptoReady, finHash } from '../finance/fin_crypto.js';
import { decode, playSigners } from '../system/app_check.service.js';
import { judgeGoogle } from '../system/app_check.rules.js';
import { MESSAGES, PURPOSES, androidRef, decide, genuineDevice, installRef, proofHash, publisherRestricted } from './publisher_guard.rules.js';

const runOf = (c) => (s, p) => c.query(s, p);

// ---------- Ayar ----------
let cached = { v: null, at: 0 };
export function clearGuardCache() { cached = { v: null, at: 0 }; okUntil.clear(); }
/** Ayar (10 sn önbellek; karar işleminin içinde taze okunur). */
export async function guardSettings(run = null) {
  if (!run && cached.v && Date.now() - cached.at < 10e3) return cached.v;
  const r = (await (run ?? query)(`SELECT mode, attestation, person_enabled, person_required, pilot_user_ids, updated_at FROM publisher_guard_settings WHERE id = 1`)).rows[0];
  if (!run) cached = { v: r, at: Date.now() };
  return r;
}

/** Bu hesap için engelleme çalışıyor mu? 'observe' kipinde yalnız deneme hesapları için (gerçek telefon denemesi). */
export const enforces = (cfg, userId) => cfg.mode === 'enforce' || (cfg.mode === 'observe' && cfg.pilot_user_ids.includes(userId));

// ---------- Olay günlüğü ----------
/** Olayda gösterilecek telefon kimliği: uygulama silinip kurulunca değişmeyen Android kimliği, yoksa kurulum kimliği. */
export const mainRef = (refs) => (refs.find((r) => r.kind === 'android') ?? refs[0])?.ref ?? null;
export const recordEvent = (run, { userId = null, actorId = null, type, level = 'low', ref = null, details = {} }) => run(
  `INSERT INTO publisher_security_events(user_id, actor_id, event_type, risk_level, device_ref, details) VALUES($1,$2,$3,$4,$5,$6)`,
  [userId, actorId, type, level, ref, JSON.stringify(details)],
);

/** Hata + işlem geri alındıktan SONRA yazılacak kayıt (withGuard). */
export const guardError = (code, guard = null) => Object.assign(fail(MESSAGES[code], 403), { appCode: code, guard });

/**
 * Yayıncılık veren işlemi çalıştırır. Karar "hayır" ise işlem geri alınır; ret olayı ve inceleme isteği ondan sonra ayrıca
 * yazılır (yoksa geri alınan işlemle birlikte silinirdi).
 */
export async function withGuard(work) {
  try { return await work(); } catch (e) {
    if (e?.guard) await recordRefusal(e.guard).catch((x) => log.error('publisher_guard_record_failed', { message: x.message }));
    throw e;
  }
}

async function recordRefusal(g) {
  // Aynı ret (düğmeye tekrar tekrar basma) 1 dakikada bir yazılır: günlük şişmesin, deneme sayısı da haksız artmasın.
  const again = await query(
    `SELECT 1 FROM publisher_security_events WHERE user_id = $1 AND event_type = $2 AND details->>'code' = $3 AND device_ref IS NOT DISTINCT FROM $4 AND created_at > NOW() - INTERVAL '1 minute' LIMIT 1`,
    [g.userId, g.type, g.code, mainRef(g.refs)]);
  if (!again.rowCount) await recordEvent(query, { userId: g.userId, actorId: g.actorId, type: g.type, level: g.level, ref: mainRef(g.refs), details: { code: g.code, reasons: g.reasons, via: g.via, google: g.google } });
  if (g.action === 'review') await openRequest(query, { ...g, kind: g.kind ?? 'application' });
}

/** İnceleme isteği açar (aynı türden bekleyen istek varsa onu günceller). Dönüş: istek kimliği. */
export async function openRequest(run, { userId, kind, level = 'high', reasons = [], refs = [], oldRefs = [], device = {}, message = null }) {
  return (await run(
    `INSERT INTO publisher_requests(user_id, kind, risk_level, reasons, old_device_refs, new_device_refs, device, message) VALUES($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (user_id, kind) WHERE status = 'pending' DO UPDATE SET reasons = EXCLUDED.reasons, new_device_refs = EXCLUDED.new_device_refs,
       device = EXCLUDED.device, message = COALESCE(EXCLUDED.message, publisher_requests.message) RETURNING id`,
    [userId, kind, level, reasons, oldRefs, refs.map((r) => r.ref), JSON.stringify(device), message],
  )).rows[0].id;
}

// ---------- Cihaz ----------
/**
 * İsteği yapan telefon. Asıl kaynak girişte sunucuya yazılan oturumdur; istek gövdesindeki bilgi yalnız EKLENİR: başka cihaz
 * bildirerek oturumdaki cihazın sahipliğinden kurtulunamaz. Oturuma Android kimliği bir kez yazılır, sonra değiştirilemez.
 * Dönüş: { refs: [{ref, kind}], platform, label, emulator, installs, ip }
 */
export async function phoneOf(run, user, raw) {
  const s = user.session_id
    ? (await run(`SELECT device_id, device_ref, device_name, platform, emulator, ip FROM user_sessions WHERE id = $1 AND user_id = $2`, [user.session_id, user.id])).rows[0]
    : null;
  if (!s) return { refs: [], platform: null, label: null, emulator: false, installs: [] };
  const d = cleanDevice(raw);
  const refs = new Map();
  if (s.device_id) refs.set(installRef(s.device_id), 'install');
  // Gövdedeki kimlik yalnız uygulama oturumunda sayılır (tarayıcı oturumunun cihazı yoktur).
  if (s.device_id && d.id) refs.set(installRef(d.id), 'install');
  const key = d.key ? androidRef(d.key) : null;
  if (s.device_ref) refs.set(s.device_ref, 'android');
  if (s.device_id && key) {
    refs.set(key, 'android');
    if (!s.device_ref) await run(`UPDATE user_sessions SET device_ref = $2 WHERE id = $1 AND device_ref IS NULL`, [user.session_id, key]);
  }
  return {
    refs: [...refs].map(([ref, kind]) => ({ ref, kind })).sort((a, b) => (a.ref < b.ref ? -1 : 1)), // sabit sıra: aynı anda gelen iki istek kilitlenmesin
    platform: s.platform ?? d.platform, label: s.device_name ?? d.name, emulator: s.emulator === true || d.emulator,
    installs: [s.device_id, d.id].filter(Boolean), ip: s.ip,
  };
}

/** Yönetici işleminde kişinin son kullandığı telefon (varsa). */
async function lastPhone(run, userId) {
  const s = (await run(
    `SELECT device_id, device_ref, device_name, platform, emulator FROM user_sessions WHERE user_id = $1 AND device_id IS NOT NULL ORDER BY last_used_at DESC LIMIT 1`, [userId])).rows[0];
  if (!s) return { refs: [], platform: null, label: null, emulator: false, installs: [] };
  return {
    refs: [{ ref: installRef(s.device_id), kind: 'install' }, ...(s.device_ref ? [{ ref: s.device_ref, kind: 'android' }] : [])].sort((a, b) => (a.ref < b.ref ? -1 : 1)),
    platform: s.platform, label: s.device_name, emulator: s.emulator === true, installs: [s.device_id],
  };
}

/** Bu cihazlar kimin? { mine, taken }: benimki olan kayıt varsa taken yalnız benim olmayan cihazlar için sayılır. */
export async function ownership(run, userId, refs) {
  const rows = refs.length ? (await run(
    `SELECT device_ref, user_id, status FROM publisher_devices WHERE device_ref = ANY($1) AND status IN ('bound','conflict')`, [refs.map((r) => r.ref)])).rows : [];
  const mine = new Set(rows.filter((r) => r.user_id === userId).map((r) => r.device_ref));
  return { owned: mine, mine: mine.size > 0, taken: rows.some((r) => r.user_id !== userId && !mine.has(r.device_ref)), free: refs.filter((r) => !rows.some((x) => x.device_ref === r.ref)) };
}

/**
 * Bu TELEFON kimin? Telefonu Android kimliği belirler; kurulum kimliği uygulamanın verisiyle birlikte kopyalanabilir.
 * Android kimliği yayıncınınki değilse kurulum kimliğinin tutması yetmez: kimlik başkasınınsa telefon başkasınındır, daha önce
 * başka bir Android kimliğiyle görülmüşse uygulama verisi kopyalanmıştır (doğrulama istenir). Hiç görülmemişse öğrenilir.
 */
export async function phoneState(run, userId, phone) {
  const own = await ownership(run, userId, phone.refs);
  const androids = phone.refs.filter((r) => r.kind === 'android');
  const strange = androids.filter((r) => !own.owned.has(r.ref));
  if (!strange.length) return own;
  if (strange.some((r) => !own.free.includes(r))) return { ...own, mine: false, taken: true };
  if (!own.mine) return own;
  const copied = androids.length > 1 || (await run(
    `SELECT 1 FROM user_sessions WHERE user_id = $1 AND device_id = ANY($2::text[]) AND device_ref IS NOT NULL AND device_ref <> ALL($3::text[]) LIMIT 1`,
    [userId, phone.installs, androids.map((r) => r.ref)])).rowCount > 0;
  return copied ? { ...own, mine: false } : own;
}

/** Cihazları yayıncıya bağlar. Aynı anda başka hesap aldıysa (benzersiz indeks bekletir) 'enforce'ta ret, 'observe'da çakışma yazılır. */
export async function bindDevices(c, userId, phone, { source, attestation = 'none', enforce = true }) {
  for (const r of phone.refs) {
    const ok = await c.query(
      `INSERT INTO publisher_devices(user_id, device_ref, ref_kind, platform, label, attestation_status, source) SELECT $1,$2,$3,$4,$5,$6,$7
        WHERE NOT EXISTS (SELECT 1 FROM publisher_devices WHERE device_ref = $2 AND status = 'conflict')
       ON CONFLICT (device_ref) WHERE status = 'bound' DO NOTHING RETURNING id`,
      [userId, r.ref, r.kind, phone.platform, phone.label, attestation, source]);
    if (ok.rowCount) continue;
    const up = await c.query(
      `UPDATE publisher_devices SET last_verified_at = NOW(), attestation_status = CASE WHEN $3 = 'none' THEN attestation_status ELSE $3 END
        WHERE device_ref = $1 AND user_id = $2 AND status IN ('bound','conflict') RETURNING id`, [r.ref, userId, attestation]);
    if (up.rowCount) continue;
    if (enforce) throw guardError('publisher_device_taken', { action: 'reject', type: 'application_rejected', code: 'publisher_device_taken', level: 'high', reasons: ['device_taken_race'], userId, refs: phone.refs, via: source });
    await c.query(
      `INSERT INTO publisher_devices(user_id, device_ref, ref_kind, platform, label, status, attestation_status, source) VALUES($1,$2,$3,$4,$5,'conflict',$6,$7)
       ON CONFLICT (device_ref, user_id) WHERE status = 'conflict' DO NOTHING`, [userId, r.ref, r.kind, phone.platform, phone.label, attestation, source]);
  }
}

// ---------- İletişim izi ----------
/** Telefon / e-posta / sosyal hesabın anahtarlı özeti: hesap silinip aynı numarayla yeniden açılırsa tanınır. Numara saklanmaz. */
const contactHashes = (kind, value) => [
  `j:${crypto.createHmac('sha256', jwtSecret()).update(`publisher:${kind}:${value}`).digest('hex')}`,
  ...(finCryptoReady() ? [`f:${finHash(`publisher:${kind}:${value}`)}`] : []), // anahtar sonradan tanımlanırsa ikisi de aranır
];

export async function contactsOf(run, userId) {
  const u = (await run(`SELECT phone, lower(email) AS email, phone_verified_at, email_verified_at, created_at, account_status FROM users WHERE id = $1`, [userId])).rows[0];
  const social = (await run(`SELECT provider, subject FROM user_identities WHERE user_id = $1`, [userId])).rows;
  return {
    user: u,
    verified: Boolean((u?.phone && u.phone_verified_at) || (u?.email && u.email_verified_at) || social.length),
    hashes: [
      ...(u?.phone ? contactHashes('phone', u.phone) : []),
      ...(u?.email && u.email_verified_at ? contactHashes('email', u.email) : []),
      ...social.flatMap((s) => contactHashes(s.provider, s.subject)),
    ],
  };
}

const addContacts = (run, userId, hashes) => run(
  `UPDATE publisher_accounts SET contact_hashes = ARRAY(SELECT DISTINCT unnest(contact_hashes || $2::text[])) WHERE user_id = $1 RETURNING user_id`, [userId, hashes]);

// ---------- Google belgesi ----------
/** Tek kullanımlık değer (10 dk). Belge buna bağlanır: eski ya da başka istek için alınmış belge geçmez. */
export async function newChallenge(userId, purpose = null) {
  const secret = crypto.randomBytes(24).toString('base64url');
  await query(`DELETE FROM publisher_challenges WHERE expires_at < NOW() - INTERVAL '1 day'`);
  await query(`INSERT INTO publisher_challenges(user_id, secret, purpose, expires_at) VALUES($1,$2,$3, NOW() + INTERVAL '10 minutes')`, [userId, secret, PURPOSES.includes(purpose) ? purpose : null]);
  return { challenge: secret, project: pushClientConfig()?.senderId ?? null };
}

/**
 * İstekle gelen belgenin sonucu: { status: 'ok'|'unknown'|'bad'|'none', note, google }. 'ok' yalnız Google'ın kendisi o anda
 * onaylayınca döner. Uygulama ve cihaz sonucu ayrı taşınır (google.app, google.device). Hata, zaman aşımı ve deneme cevabı
 * "belirsiz"dir. Ağ isteği yapar: veritabanı işleminin DIŞINDA çağrılır. purpose: belgenin istendiği iş.
 */
export async function readProof(user, body, purpose) {
  const p = body?.proof;
  const token = typeof p?.token === 'string' ? p.token.slice(0, 60000) : null;
  if (!token) return { status: 'none', note: 'belge yok' };
  const secret = typeof p.challenge === 'string' ? p.challenge.slice(0, 64) : '';
  const used = await query(`UPDATE publisher_challenges SET used_at = NOW() WHERE secret = $1 AND user_id = $2 AND used_at IS NULL AND expires_at > NOW() RETURNING purpose`, [secret, user.id]);
  if (!used.rowCount) return { status: 'bad', note: 'tek kullanımlık değer geçersiz' };
  if (used.rows[0].purpose === null) return { status: 'unknown', note: 'işlem belirtilmemiş' }; // 2.197.1 öncesi uygulama
  if (used.rows[0].purpose !== purpose) return { status: 'bad', note: 'belge başka işlem için' };
  if (!pushClientConfig()) return { status: 'unknown', note: 'proje yok' };
  let payload;
  try { payload = await decode(token); } catch (e) {
    // Google "bu belge geçersiz" dediyse (400) belge sahtedir; ulaşılamadıysa kişi suçlanmaz.
    return /^Google 400/.test(e.message) ? { status: 'bad', note: 'Google belgeyi tanımadı' } : { status: 'unknown', note: String(e.message).slice(0, 60) };
  }
  const j = judgeGoogle(payload, { userId: user.id, play: await playSigners(), hash: proofHash(user.id, secret, cleanDevice(body.device).key) });
  const list = payload?.deviceIntegrity?.deviceRecognitionVerdict;
  const google = { app: String(payload?.appIntegrity?.appRecognitionVerdict ?? 'boş').slice(0, 40), device: (Array.isArray(list) ? list : []).slice(0, 5).map((v) => String(v).slice(0, 40)) };
  const out = (status, note) => ({ status, note, google });
  if (j.state === 'modified' || j.note === 'belge başka istek için' || j.note === 'belge eski') return out('bad', j.note);
  if (j.state !== 'ok') return out('unknown', j.note);
  if (payload.testingDetails?.isTestingResponse === true) return out('unknown', 'Play Console deneme cevabı');
  return genuineDevice(payload) ? out('ok', 'google') : out('bad', 'cihaz doğrulanamadı');
}

// ---------- Yayıncılık hakkı ----------
/**
 * Hesaba yayıncılık verilmeden hemen önce, AYNI işlemde çağrılır. İzin yoksa fırlatır (withGuard ile sarılmalı).
 * user: { id, session_id } · proof: readProof sonucu · byAdmin: yönetici işlemi (actorId) — cihaz ve kişi kuralı yine geçerlidir.
 */
export async function claimPublisher(c, { user, device = null, proof = { status: 'none' }, via, actorId = null }) {
  const run = runOf(c);
  const cfg = await guardSettings(run);
  if (publisherRestricted((await run(`SELECT publisher_restricted_until FROM users WHERE id = $1`, [user.id])).rows[0])) {
    throw guardError('publisher_restricted', { action: 'reject', type: 'application_rejected', code: 'publisher_restricted', level: 'confirmed', reasons: ['restricted'], userId: user.id, actorId, refs: [], via });
  }
  if (cfg.mode === 'off') return;
  const enforce = enforces(cfg, user.id);
  const byAdmin = actorId !== null;
  const phone = byAdmin ? await lastPhone(run, user.id) : await phoneOf(run, user, device);
  const own = await phoneState(run, user.id, phone);
  const acc = (await run(`SELECT status FROM publisher_accounts WHERE user_id = $1 FOR UPDATE`, [user.id])).rows[0];
  const bound = acc ? (await run(`SELECT COUNT(*)::int AS n FROM publisher_devices WHERE user_id = $1 AND status IN ('bound','conflict')`, [user.id])).rows[0].n : 0;
  const person = (await run(`SELECT identity_fingerprint AS fp FROM publisher_identity_claims WHERE user_id = $1 AND verification_status = 'verified'`, [user.id])).rows[0];
  const contact = await contactsOf(run, user.id);
  const refs = phone.refs.map((r) => r.ref);
  const f = (await run(
    `SELECT
       EXISTS (SELECT 1 FROM publisher_accounts WHERE identity_fingerprint = $2 AND user_id <> $1) AS person_taken,
       EXISTS (SELECT 1 FROM publisher_accounts WHERE contact_hashes && $3::text[] AND user_id <> $1) AS contact_match,
       EXISTS (SELECT 1 FROM kyc_profiles k JOIN kyc_profiles o ON o.legal_name_hash = k.legal_name_hash AND o.user_id <> k.user_id AND o.status = 'approved'
                 JOIN publisher_accounts p ON p.user_id = o.user_id WHERE k.user_id = $1 AND k.status = 'approved') AS name_match,
       (SELECT COUNT(*)::int FROM publisher_security_events WHERE user_id = $1 AND event_type = 'application_rejected' AND created_at > NOW() - INTERVAL '30 days'
          AND details->>'code' IN ('publisher_device_taken','publisher_person_taken')) AS attempts,
       (SELECT COUNT(DISTINCT user_id)::int FROM user_sessions WHERE device_id = ANY($4::text[]) AND created_at > NOW() - INTERVAL '30 days') AS signups,
       EXISTS (SELECT 1 FROM publisher_requests WHERE user_id = $1 AND kind = 'application' AND status = 'approved' AND used_at IS NULL
                 AND decided_at > NOW() - INTERVAL '30 days' AND (new_device_refs && $5::text[] OR cardinality(new_device_refs) = 0 OR $6)) AS reviewed`,
    [user.id, person?.fp ?? null, contact.hashes, phone.installs, refs, byAdmin])).rows[0];
  const past = (await run(
    `SELECT DISTINCT device_id, device_ref FROM user_sessions WHERE user_id = $1 AND created_at > NOW() - INTERVAL '180 days' AND device_id IS NOT NULL ORDER BY 1 LIMIT 50`, [user.id])).rows
    .flatMap((s) => [{ ref: installRef(s.device_id) }, ...(s.device_ref ? [{ ref: s.device_ref }] : [])]);
  // Fabrika ayarı kesin anlaşılamaz (iki kimlik de değişir). Güçlü benzerlik incelemeye gider: başka yayıncının telefonuyla aynı
  // model, aynı internet bağlantısı VE o telefon bu telefon ortaya çıktığından beri hiç kullanılmamış. Tek başına hiçbiri yetmez.
  const reset = byAdmin || own.mine || !phone.ip || !phone.label ? false : (await run(
    `SELECT 1 FROM publisher_devices d JOIN user_sessions s ON s.device_ref = d.device_ref AND s.user_id = d.user_id
      WHERE d.status IN ('bound','conflict') AND d.user_id <> $1 AND d.label = $2 AND s.ip = $3 AND s.last_used_at > NOW() - INTERVAL '30 days'
        AND NOT EXISTS (SELECT 1 FROM user_sessions n WHERE n.device_ref = d.device_ref
              AND n.last_used_at > (SELECT MIN(m.created_at) FROM user_sessions m WHERE m.device_id = ANY($4::text[]))) LIMIT 1`,
    [user.id, phone.label, phone.ip, phone.installs])).rowCount > 0;
  const d = decide({
    // Android'de uygulamaya özel kimlik de istenir: uygulamanın verisini silip yeni kurulum gibi görünen telefon tanınsın.
    hasDevice: phone.platform === 'ios' ? refs.length > 0 : phone.refs.some((r) => r.kind === 'android'), platform: phone.platform, deviceTaken: own.taken, personTaken: f.person_taken, personVerified: Boolean(person), personRequired: cfg.person_required,
    contactVerified: contact.verified, contactMatch: f.contact_match, nameMatch: f.name_match, emulator: phone.emulator,
    attestation: proof.status, attestationMode: cfg.attestation, pastDevice: (await ownership(run, user.id, past)).taken,
    attempts: f.attempts, signups: f.signups, newAccount: Date.now() - new Date(contact.user.created_at).getTime() < 24 * 3600e3,
    possibleReset: reset, closed: acc?.status === 'closed', reviewed: f.reviewed, owner: acc?.status === 'active', unknownDevice: bound > 0 && !own.mine, byAdmin,
  });
  if (d.action !== 'allow' && enforce) {
    throw guardError(d.code, {
      action: d.action, code: d.code, level: d.level, reasons: d.reasons, userId: user.id, actorId, via, refs: phone.refs,
      google: proof.google, type: d.action === 'review' ? 'application_held' : 'application_rejected', device: { platform: phone.platform, label: phone.label },
    });
  }
  const fp = f.person_taken ? null : person?.fp ?? null; // yalnız 'observe'da: çakışan kişi yazılmaz, incelemeye düşer
  // Kişi özeti benzersizdir: aynı kişinin aynı anda iki hesapla başvurusunda ikincisi burada bekler ve kaybeder.
  try {
    await run(
      `INSERT INTO publisher_accounts(user_id, source, identity_fingerprint, contact_hashes) VALUES($1,$2,$3,$4)
       ON CONFLICT (user_id) DO UPDATE SET status = 'active', closed_at = NULL, identity_fingerprint = COALESCE(publisher_accounts.identity_fingerprint, EXCLUDED.identity_fingerprint),
         contact_hashes = ARRAY(SELECT DISTINCT unnest(publisher_accounts.contact_hashes || EXCLUDED.contact_hashes))`,
      [user.id, via, fp, contact.hashes]);
  } catch (e) {
    if (e.code !== '23505') throw e;
    throw guardError('publisher_person_taken', { action: 'reject', type: 'application_rejected', code: 'publisher_person_taken', level: 'high', reasons: ['person_taken_race'], userId: user.id, actorId, via, refs: phone.refs });
  }
  await bindDevices(c, user.id, phone, { source: via, attestation: byAdmin ? 'none' : proof.status, enforce });
  await run(`UPDATE publisher_requests SET used_at = NOW() WHERE user_id = $1 AND kind = 'application' AND status = 'approved' AND used_at IS NULL`, [user.id]);
  await recordEvent(run, {
    userId: user.id, actorId, type: d.action === 'allow' ? 'publisher_claimed' : 'publisher_claimed_observed', level: d.level, ref: mainRef(phone.refs),
    details: { via, reasons: d.reasons, wouldBe: d.action === 'allow' ? undefined : d.code, attestation: proof.status, note: proof.note, google: proof.google },
  });
  // Yalnız izlerken bulunan çakışma kimseyi engellemez; engelleme açılmadan önce yönetim baksın.
  if (d.level === 'high' && d.action !== 'allow') await openRequest(run, { userId: user.id, kind: 'conflict', level: d.level, reasons: d.reasons, refs: phone.refs, device: { platform: phone.platform, label: phone.label } });
}

// ---------- Yayın ----------
const okUntil = new Map(); // oturum -> son geçerlilik (30 sn): art arda koltuk değiştirmede veritabanı yorulmasın
const remember = (k) => { if (okUntil.size > 20000) okUntil.clear(); okUntil.set(k, Date.now() + 30e3); };

/** Yayın açma / koltuğa çıkma / koltuktayken ses anahtarı alma. Yalnız YAYINCI hesabın cihazı denetlenir. */
export async function assertBroadcast(user, device = null) {
  if (publisherRestricted(user)) throw guardError('publisher_restricted');
  const cfg = await guardSettings();
  if (cfg.mode === 'off') return;
  const key = user.session_id ?? `u:${user.id}`;
  if ((okUntil.get(key) ?? 0) > Date.now()) return;
  const b = (await query(
    `SELECT a.reverify_reason FROM broadcasters b JOIN publisher_accounts a ON a.user_id = b.user_id WHERE b.user_id = $1 AND b.status = 'approved' AND a.status = 'active'`, [user.id])).rows[0];
  if (!b) return remember(key);
  const enforce = enforces(cfg, user.id);
  const refuse = (code, reasons, level) => withGuard(async () => {
    throw guardError(code, { action: 'reject', type: 'broadcast_rejected', code, level, reasons, userId: user.id, refs: phone.refs, via: 'broadcast' });
  });
  const phone = await phoneOf(query, user, device);
  const own = await phoneState(query, user.id, phone);
  if (own.mine && !b.reverify_reason) {
    // Aynı telefonun yeni öğrenilen kimliği (uygulama güncellenince Android kimliği gelir) kendiliğinden eklenir.
    if (own.free.length) await tx((c) => bindDevices(c, user.id, { ...phone, refs: own.free }, { source: 'learned', enforce: false }));
    return remember(key);
  }
  if (!enforce) {
    // İzlerken yayıncının kullandığı telefonlar öğrenilir; engelleme açılınca kimse kendi telefonunda takılmaz.
    const rest = own.taken ? phone.refs.filter((r) => !own.owned.has(r.ref)) : own.free;
    if (rest.length) await tx((c) => bindDevices(c, user.id, { ...phone, refs: rest }, { source: 'observed', enforce: false }));
    // Başka yayıncının telefonunu kullanan yayıncı: kimse engellenmez, engelleme açılmadan önce yönetim görsün.
    if (own.taken) await openRequest(query, { userId: user.id, kind: 'conflict', reasons: ['shared_device'], refs: phone.refs, device: { platform: phone.platform, label: phone.label } });
    return remember(key);
  }
  if (!phone.refs.length) return refuse('publisher_app_required', ['no_device'], 'medium');
  if (own.taken) return refuse('publisher_device_taken', ['device_taken'], 'high');
  if (b.reverify_reason) return refuse('publisher_device_verify', [`reverify_${b.reverify_reason}`], 'medium');
  const any = (await query(`SELECT 1 FROM publisher_devices WHERE user_id = $1 AND status IN ('bound','conflict') LIMIT 1`, [user.id])).rowCount;
  if (any) return refuse('publisher_device_verify', ['unknown_device'], 'medium');
  // Hiç cihazı bilinmeyen yayıncı (yönetim onayladı ya da eski kayıt): ilk kullandığı boş telefon onun olur.
  await tx(async (c) => {
    await bindDevices(c, user.id, phone, { source: 'first_use' });
    await recordEvent(runOf(c), { userId: user.id, type: 'device_first_use', ref: mainRef(phone.refs) });
  });
  remember(key);
}

// ---------- Hesap olayları ----------
/** Hesap silinirken, kişisel bilgiler boşaltılmadan ÖNCE aynı işlemde: sahiplik kalır, kişi yeni hesapla sıfırdan başlayamaz. */
export async function closePublisher(c, userId) {
  const run = runOf(c);
  if (!(await run(`SELECT 1 FROM publisher_accounts WHERE user_id = $1`, [userId])).rowCount) return;
  await addContacts(run, userId, (await contactsOf(run, userId)).hashes);
  await run(`UPDATE publisher_accounts SET status = 'closed', closed_at = NOW() WHERE user_id = $1`, [userId]);
  await recordEvent(run, { userId, type: 'publisher_closed' });
}

/** Yayıncının telefon numarası değişti: eski ve yeni numara iz olarak eklenir, yayın için cihaz yeniden doğrulanır. newPhone null: kaldırıldı. */
export async function phoneChanged(run, userId, oldPhone, newPhone, actorId = null) {
  if (oldPhone === newPhone || (await guardSettings()).mode === 'off') return;
  const hashes = newPhone ? contactHashes('phone', newPhone) : [];
  const mine = await addContacts(run, userId, [...hashes, ...(oldPhone ? contactHashes('phone', oldPhone) : [])]);
  if (!mine.rowCount) return;
  if (oldPhone) {
    await run(`UPDATE publisher_accounts SET reverify_reason = 'phone' WHERE user_id = $1`, [userId]);
    clearGuardCache();
  }
  await recordEvent(run, { userId, actorId, type: 'phone_changed', level: 'medium' });
  if ((await run(`SELECT 1 FROM publisher_accounts WHERE contact_hashes && $2::text[] AND user_id <> $1`, [userId, hashes])).rowCount) {
    await openRequest(run, { userId, kind: 'conflict', reasons: ['contact_of_other_publisher'] });
  }
}
