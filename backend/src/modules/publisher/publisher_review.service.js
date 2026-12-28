// Yayıncı Güvenliği — cihaz değişikliği, itiraz, yönetim kararları, kişi kaydı ve mevcut yayıncıların ön incelemesi.
// Hiçbir işlem sahiplik geçmişini silmez; her karar gerekçesi ve kararı verenle olay günlüğüne yazılır.
import { query, tx } from '../../infrastructure/database/database.js';
import { fail } from '../../shared/errors/http.js';
import { pushClientConfig } from '../../shared/utils/firebase_config.js';
import { finCryptoReady, finHash } from '../finance/fin_crypto.js';
import { notifyUser } from '../notifications/notify.service.js';
import { FOREVER, LIMITS, decideTransfer, installRef, publisherRestricted, trustedSince } from './publisher_guard.rules.js';
import { bindDevices, clearGuardCache, contactsOf, enforces, guardError, guardSettings, mainRef, openRequest, ownership, phoneOf, phoneState, recordEvent } from './publisher_guard.service.js';

const runOf = (c) => (s, p) => c.query(s, p);
const short = (ref) => String(ref).slice(0, 8).toUpperCase();

// ---------- Kişinin kendi durumu ----------
/** Uygulamanın gösterdiği durum. Başka hesap hakkında hiçbir bilgi içermez. */
export async function myStatus(user, device) {
  const cfg = await guardSettings();
  const phone = await phoneOf(query, user, device);
  const [acc, open, last, contact] = await Promise.all([
    query(`SELECT a.status, a.reverify_reason, a.claimed_at, b.status AS host FROM publisher_accounts a LEFT JOIN broadcasters b ON b.user_id = a.user_id WHERE a.user_id = $1`, [user.id]).then((r) => r.rows[0]),
    query(`SELECT kind, status, created_at FROM publisher_requests WHERE user_id = $1 AND kind <> 'conflict' AND status = 'pending'`, [user.id]).then((r) => r.rows),
    query(`SELECT details->>'code' AS code FROM publisher_security_events WHERE user_id = $1 AND event_type IN ('application_rejected','broadcast_rejected') AND created_at > NOW() - INTERVAL '30 days' ORDER BY id DESC LIMIT 1`, [user.id]).then((r) => r.rows[0]),
    query(`SELECT phone, phone_verified_at, email, email_verified_at, totp_enabled_at FROM users WHERE id = $1`, [user.id]).then((r) => r.rows[0]),
  ]);
  const own = await phoneState(query, user.id, phone);
  const active = enforces(cfg, user.id);
  const since = acc?.claimed_at ?? 0;
  const restricted = publisherRestricted(user);
  let deviceState = 'ok';
  if (acc?.host === 'approved' && active) {
    if (!phone.refs.length) deviceState = 'app_required';
    else if (own.taken && !own.mine) deviceState = 'taken';
    else if (acc.reverify_reason || (!own.mine && (await query(`SELECT 1 FROM publisher_devices WHERE user_id = $1 AND status IN ('bound','conflict') LIMIT 1`, [user.id])).rowCount)) deviceState = 'verify';
  }
  return {
    active, publisher: acc?.host === 'approved', deviceState, restricted,
    restrictedUntil: restricted && new Date(user.publisher_restricted_until).getTime() < Date.parse(FOREVER) ? user.publisher_restricted_until : null,
    methods: [
      ...(trustedSince(contact.totp_enabled_at, since) ? ['totp'] : []),
      ...(contact.email && trustedSince(contact.email_verified_at, since) ? ['email'] : []),
      ...(contact.phone && trustedSince(contact.phone_verified_at, since) && acc?.reverify_reason !== 'phone' ? ['phone'] : []),
    ],
    pending: open.map((r) => ({ kind: r.kind, createdAt: r.created_at })),
    canAppeal: (restricted || Boolean(last)) && !open.some((r) => r.kind === 'appeal'),
  };
}

// ---------- Cihaz değişikliği ----------
/**
 * Yayıncı yeni telefonunu bağlar. strong: kişi iki adımlı kod, e-posta kodu ya da SMS ile doğrulandı. Eski telefon bağlı KALIR
 * (geçmiş silinmez). Yeni hesap yayıncı yapılamaz: yalnız zaten yayıncı olan hesap içindir.
 */
export async function transferDevice(user, { device, proof, strong, method, message = null }) {
  const out = await tx(async (c) => {
    const run = runOf(c);
    const cfg = await guardSettings(run);
    const acc = (await run(
      `SELECT a.user_id FROM publisher_accounts a JOIN broadcasters b ON b.user_id = a.user_id AND b.status = 'approved' WHERE a.user_id = $1 AND a.status = 'active' FOR UPDATE OF a`, [user.id])).rows[0];
    if (!acc) throw fail('Bu işlem yalnızca yayıncı hesapları içindir.', 403);
    if (publisherRestricted(user)) throw guardError('publisher_restricted');
    const phone = await phoneOf(run, user, device);
    if (!phone.refs.length) throw guardError('publisher_app_required');
    const own = await phoneState(run, user.id, phone);
    const old = (await run(`SELECT device_ref FROM publisher_devices WHERE user_id = $1 AND status IN ('bound','conflict') ORDER BY first_claimed_at`, [user.id])).rows.map((r) => r.device_ref);
    const transfers = (await run(`SELECT COUNT(*)::int AS n FROM publisher_requests WHERE user_id = $1 AND kind = 'device_transfer' AND status = 'approved' AND created_at > NOW() - INTERVAL '30 days'`, [user.id])).rows[0].n;
    const d = decideTransfer({ deviceTaken: own.taken && !own.mine, emulator: phone.emulator, transfers: own.mine ? 0 : transfers, attestation: proof.status, attestationMode: cfg.attestation, strong });
    const info = { platform: phone.platform, label: phone.label, method, attestation: proof.status, google: proof.google };
    if (d.action === 'reject') return { refuse: d, phone };
    if (d.action === 'review') {
      await openRequest(run, { userId: user.id, kind: 'device_transfer', level: d.level, reasons: d.reasons, refs: phone.refs, oldRefs: old, device: info, message });
      await recordEvent(run, { userId: user.id, type: 'device_transfer_held', level: d.level, ref: mainRef(phone.refs), details: { ...info, reasons: d.reasons } });
      return { status: 'pending' };
    }
    await bindDevices(c, user.id, phone, { source: 'transfer', attestation: proof.status });
    await run(`UPDATE publisher_accounts SET reverify_reason = NULL WHERE user_id = $1`, [user.id]);
    if (!own.mine) {
      await run(`UPDATE publisher_requests SET status = 'approved', decided_at = NOW(), decision_note = 'Güçlü doğrulama geçildi' WHERE user_id = $1 AND kind = 'device_transfer' AND status = 'pending'`, [user.id]);
      await run(
        `INSERT INTO publisher_requests(user_id, kind, status, risk_level, old_device_refs, new_device_refs, device, decided_at, decision_note) VALUES($1,'device_transfer','approved','low',$2,$3,$4,NOW(),'Kendiliğinden: güçlü doğrulama')`,
        [user.id, old, phone.refs.map((r) => r.ref), JSON.stringify(info)]);
    }
    await recordEvent(run, { userId: user.id, type: 'device_transfer_approved', ref: mainRef(phone.refs), details: info });
    return { status: 'approved', added: !own.mine };
  });
  if (out.refuse) {
    await recordEvent(query, { userId: user.id, type: 'device_transfer_rejected', level: 'high', ref: mainRef(out.phone.refs), details: { code: out.refuse.code } });
    throw guardError(out.refuse.code);
  }
  clearGuardCache();
  // Hesap çalındıysa sahibi hemen görsün.
  if (out.added) await notifyUser(user.id, 'publisher_guard', 'Yayıncı güvenliği', 'Yayıncı hesabınıza yeni bir telefon bağlandı. Bunu siz yapmadıysanız hemen şifrenizi değiştirin ve destekle iletişime geçin.');
  return { status: out.status };
}

/** İtiraz: yalnız ret ya da kısıtlama almış kişi, aynı anda bir tane. */
export async function appeal(user, message, device) {
  const s = await myStatus(user, device);
  if (s.pending.some((p) => p.kind === 'appeal')) throw fail('Bekleyen bir itirazınız var; sonuçlanınca bildirim gelir.', 409);
  if (!s.canAppeal) throw fail('İtiraz edilecek bir güvenlik kararı yok.', 409);
  const phone = await phoneOf(query, user, device);
  await openRequest(query, { userId: user.id, kind: 'appeal', level: 'medium', refs: phone.refs, device: { platform: phone.platform, label: phone.label }, message });
  await recordEvent(query, { userId: user.id, type: 'appeal_opened', level: 'medium', ref: mainRef(phone.refs) });
}

// ---------- Yönetim ----------
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const REASON_KEEP = (note) => { if (!note || note.trim().length < 5) throw fail('Gerekçe en az 5 karakter olmalı.'); return note.trim(); };

/** Bekleyen isteği karara bağlar. releaseDevices (yalnız işletme sahibi): itirazda telefonun eski yayıncıyla bağı kaldırılır. */
export async function decideRequest(actor, id, { approve, note, releaseDevices = false }) {
  const why = REASON_KEEP(note);
  const r = await tx(async (c) => {
    const run = runOf(c);
    const q = (await run(`SELECT * FROM publisher_requests WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!q) throw fail('İstek bulunamadı.', 404);
    if (q.status !== 'pending') throw fail('Bu istek zaten karara bağlanmış.', 409);
    if (q.user_id === actor.id && !actor.is_owner) throw fail('Kendi isteğinize karar veremezsiniz.', 403);
    // Sahipliği değiştiren kararlar (cihaz bağlama, cihaz bırakma) işletme sahibinindir.
    if (!actor.is_owner && (q.kind === 'device_transfer' || q.kind === 'conflict' || releaseDevices)) throw fail('Bu karar yalnızca işletme sahibinindir.', 403);
    if (releaseDevices && !(approve && q.kind === 'appeal')) throw fail('Cihaz bağı yalnız kabul edilen itirazda kaldırılır.');
    if (approve && q.kind === 'device_transfer') {
      const refs = q.new_device_refs.map((ref) => ({ ref, kind: 'install' }));
      if ((await ownership(run, q.user_id, refs)).taken) throw fail('Bu cihaz başka bir yayıncıya bağlı. Önce o bağ incelenmeli.', 409);
      const kinds = (await run(`SELECT device_ref FROM user_sessions WHERE user_id = $1 AND device_ref = ANY($2)`, [q.user_id, q.new_device_refs])).rows.map((x) => x.device_ref);
      await bindDevices(c, q.user_id, { refs: refs.map((x) => ({ ref: x.ref, kind: kinds.includes(x.ref) ? 'android' : 'install' })), platform: q.device.platform ?? null, label: q.device.label ?? null }, { source: 'admin' });
      await run(`UPDATE publisher_accounts SET reverify_reason = NULL WHERE user_id = $1`, [q.user_id]);
    }
    if (releaseDevices) {
      const rel = await run(
        `UPDATE publisher_devices SET status = 'released', released_by = $2, released_at = NOW(), release_reason = $3 WHERE device_ref = ANY($1) AND user_id <> $4 AND status IN ('bound','conflict') RETURNING user_id, device_ref`,
        [q.new_device_refs, actor.id, why, q.user_id]);
      for (const x of rel.rows) await recordEvent(run, { userId: x.user_id, actorId: actor.id, type: 'device_released', level: 'high', ref: x.device_ref, details: { note: why, requestId: id } });
    }
    await run(`UPDATE publisher_requests SET status = $2, decided_by = $3, decided_at = NOW(), decision_note = $4 WHERE id = $1`, [id, approve ? 'approved' : 'rejected', actor.id, why]);
    await recordEvent(run, { userId: q.user_id, actorId: actor.id, type: `${q.kind}_${approve ? 'approved' : 'rejected'}_by_admin`, level: 'medium', ref: q.new_device_refs[0] ?? null, details: { note: why, requestId: id, releaseDevices } });
    return q;
  });
  clearGuardCache();
  const T = {
    application: approve ? 'Yayıncı başvurunuz onaylandı. Mesajlar bölümündeki ajans davetini yeniden kabul edebilirsiniz.' : 'Yayıncı başvurunuz güvenlik incelemesinde reddedildi.',
    device_transfer: approve ? 'Yeni cihazınız yayıncı hesabınıza bağlandı.' : 'Yeni cihaz isteğiniz reddedildi.',
    appeal: approve ? 'İtirazınız kabul edildi.' : 'İtirazınız incelendi ve reddedildi.',
  }[r.kind];
  if (T) await notifyUser(r.user_id, 'publisher_guard', 'Yayıncı güvenliği', T);
  return { id, status: approve ? 'approved' : 'rejected' };
}

/** Yayıncılığı geçici (yönetici, en çok 30 gün) ya da süresiz (yalnız işletme sahibi) kısıtlar. Bakiye, ajans ve geçmiş değişmez. */
export async function restrictPublisher(actor, userId, { days, note }) {
  const why = REASON_KEEP(note);
  if (days === null && !actor.is_owner) throw fail('Süresiz kısıtlama yalnızca işletme sahibinindir.', 403);
  if (days !== null && (!Number.isInteger(days) || days < 1 || days > LIMITS.maxTempRestrictDays)) throw fail(`Süre 1-${LIMITS.maxTempRestrictDays} gün olmalı.`);
  const until = days === null ? FOREVER : new Date(Date.now() + days * 86400e3).toISOString();
  await tx(async (c) => {
    const u = (await c.query(`SELECT publisher_restricted_until FROM users WHERE id = $1 FOR UPDATE`, [userId])).rows[0];
    if (!u) throw fail('Kullanıcı bulunamadı.', 404);
    if (!actor.is_owner && publisherRestricted(u) && new Date(u.publisher_restricted_until) > new Date(until)) throw fail('Bu hesapta daha uzun bir kısıtlama var; yalnızca işletme sahibi kısaltabilir.', 403);
    await c.query(`UPDATE users SET publisher_restricted_until = $2 WHERE id = $1`, [userId, until]);
    await recordEvent(runOf(c), { userId, actorId: actor.id, type: 'publisher_restricted', level: days === null ? 'confirmed' : 'high', details: { days, note: why } });
  });
  return { restrictedUntil: until };
}

export async function liftRestriction(actor, userId, note) {
  const why = REASON_KEEP(note);
  await tx(async (c) => {
    const r = await c.query(`UPDATE users SET publisher_restricted_until = NULL WHERE id = $1 AND publisher_restricted_until > NOW() RETURNING id`, [userId]);
    if (!r.rowCount) throw fail('Süren bir kısıtlama yok.', 409);
    await recordEvent(runOf(c), { userId, actorId: actor.id, type: 'publisher_restriction_lifted', level: 'medium', details: { note: why } });
  });
}

/** Yanlış eşleşme / el değiştirmiş telefon: cihazın yayıncıyla bağı kaldırılır; satır geçmiş olarak kalır. */
export async function releaseDevice(actor, deviceId, note) {
  const why = REASON_KEEP(note);
  await tx(async (c) => {
    const r = (await c.query(
      `UPDATE publisher_devices SET status = 'released', released_by = $2, released_at = NOW(), release_reason = $3 WHERE id = $1 AND status IN ('bound','conflict') RETURNING user_id, device_ref`, [deviceId, actor.id, why])).rows[0];
    if (!r) throw fail('Bağlı cihaz bulunamadı.', 404);
    await recordEvent(runOf(c), { userId: r.user_id, actorId: actor.id, type: 'device_released', level: 'high', ref: r.device_ref, details: { note: why } });
  });
  clearGuardCache();
}

// ---------- Doğrulanmış kişi ----------
/**
 * Doğrulama sağlayıcısının (ya da belgeyi gören işletme sahibinin) sonucu. subject: sağlayıcının kişiye özel değişmez kimliği ya
 * da belge numarası — yalnız anahtarlı özeti saklanır, kendisi hiçbir yere yazılmaz (kayıt, günlük, yanıt dahil).
 */
export async function recordIdentity(actor, userId, { provider, subject, country, reference = null }) {
  const cfg = await guardSettings(query);
  if (!cfg.person_enabled) throw fail('Kişi doğrulaması kapalı. Hukuki değerlendirme (KVKK) tamamlanınca ayarlardan açın.', 409);
  if (!finCryptoReady()) throw fail('Kişi özeti için FIN_HASH_KEY anahtarı sunucuda tanımlı olmalı.', 409);
  const clean = String(subject ?? '').normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');
  if (clean.length < 5) throw fail('Kişi referansı en az 5 karakter olmalı.');
  if (!/^[A-Z]{2}$/.test(country ?? '')) throw fail('Ülke kodu iki harf olmalı.');
  const fp = finHash(`publisher-person:${country}:${clean}`);
  const out = await tx(async (c) => {
    const run = runOf(c);
    if (!(await run(`SELECT 1 FROM users WHERE id = $1 AND account_status = 'active' FOR UPDATE`, [userId])).rowCount) throw fail('Kullanıcı bulunamadı.', 404);
    // Üzerine yazmak eski kişiyi iz bırakmadan serbest bırakırdı: önce gerekçeli kaldırma.
    if ((await run(`SELECT 1 FROM publisher_identity_claims WHERE user_id = $1 AND verification_status = 'verified' AND identity_fingerprint <> $2`, [userId, fp])).rowCount) throw fail('Bu hesapta başka bir kişi kayıtlı. Önce o kaydı gerekçesiyle kaldırın.', 409);
    await run(
      `INSERT INTO publisher_identity_claims(user_id, identity_fingerprint, verification_provider, provider_reference, verification_status, verified_by) VALUES($1,$2,$3,$4,'verified',$5)
       ON CONFLICT (user_id) DO UPDATE SET identity_fingerprint = EXCLUDED.identity_fingerprint, verification_provider = EXCLUDED.verification_provider,
         provider_reference = EXCLUDED.provider_reference, verification_status = 'verified', verified_by = EXCLUDED.verified_by, updated_at = NOW()`,
      [userId, fp, provider, reference, actor.id]);
    // Zaten yayıncıysa kişi sahipliği hemen yazılır. Başka yayıncıda aynı kişi varsa hesap KAPATILMAZ, incelemeye düşer.
    await run(`UPDATE publisher_accounts a SET identity_fingerprint = $2 WHERE user_id = $1 AND NOT EXISTS (SELECT 1 FROM publisher_accounts o WHERE o.identity_fingerprint = $2 AND o.user_id <> $1)`, [userId, fp]);
    const other = (await run(`SELECT 1 FROM publisher_accounts o WHERE o.identity_fingerprint = $2 AND o.user_id <> $1 AND EXISTS (SELECT 1 FROM publisher_accounts WHERE user_id = $1)`, [userId, fp])).rowCount > 0;
    if (other) await openRequest(run, { userId, kind: 'conflict', reasons: ['person_taken'] });
    await recordEvent(run, { userId, actorId: actor.id, type: 'identity_verified', details: { provider, country, conflict: other } });
    return { conflict: other };
  });
  return out;
}

export async function revokeIdentity(actor, userId, note) {
  const why = REASON_KEEP(note);
  await tx(async (c) => {
    const r = await c.query(`UPDATE publisher_identity_claims SET verification_status = 'revoked', updated_at = NOW() WHERE user_id = $1 AND verification_status = 'verified' RETURNING user_id`, [userId]);
    if (!r.rowCount) throw fail('Doğrulanmış kişi kaydı yok.', 404);
    await c.query(`UPDATE publisher_accounts SET identity_fingerprint = NULL WHERE user_id = $1`, [userId]);
    await recordEvent(runOf(c), { userId, actorId: actor.id, type: 'identity_revoked', level: 'high', details: { note: why } });
  });
}

// ---------- Mevcut yayıncılar ----------
/** Ön inceleme: hiçbir şey yazmaz. Bugüne kadar yayıncı onayı almış hesapların telefonlarını ve çakışmaları çıkarır. */
async function survey(run) {
  const hosts = (await run(
    `SELECT b.user_id, b.status, u.account_status, u.username, u.display_name, (a.user_id IS NOT NULL) AS registered
       FROM broadcasters b JOIN users u ON u.id = b.user_id LEFT JOIN publisher_accounts a ON a.user_id = b.user_id AND (a.status = 'active' OR u.account_status = 'deleted')
      WHERE b.status = 'approved' OR b.approved_at IS NOT NULL ORDER BY b.approved_at NULLS LAST, b.user_id`)).rows;
  const sess = (await run(
    `SELECT user_id, device_id, device_ref, MAX(device_name) AS label, MAX(platform) AS platform FROM user_sessions
      WHERE user_id = ANY($1::uuid[]) AND device_id IS NOT NULL AND last_used_at > NOW() - INTERVAL '180 days' GROUP BY 1,2,3`, [hosts.map((h) => h.user_id)])).rows;
  // İşletme sahibinin kaldırdığı bağ, eski oturum kaydından yeniden doğmaz.
  const released = new Set((await run(`SELECT user_id || ':' || device_ref AS k FROM publisher_devices WHERE status = 'released'`)).rows.map((x) => x.k));
  const by = new Map(); // cihaz -> { kind, users: Map(user -> satır) }
  for (const s of sess) {
    for (const [ref, kind] of [[installRef(s.device_id), 'install'], ...(s.device_ref ? [[s.device_ref, 'android']] : [])]) {
      if (released.has(`${s.user_id}:${ref}`)) continue;
      if (!by.has(ref)) by.set(ref, { ref, kind, users: new Map() });
      by.get(ref).users.set(s.user_id, s);
    }
  }
  return { hosts, devices: [...by.values()] };
}

export async function previewExisting(run = query) {
  const { hosts, devices } = await survey(run);
  const name = new Map(hosts.map((h) => [h.user_id, { id: h.user_id, username: h.username, displayName: h.display_name, status: h.status }]));
  const seen = new Set(devices.flatMap((d) => [...d.users.keys()]));
  const names = (await run(
    `SELECT k.legal_name_hash AS h, array_agg(k.user_id::text) AS ids FROM kyc_profiles k WHERE k.status = 'approved' AND k.user_id = ANY($1::uuid[]) GROUP BY 1 HAVING COUNT(*) > 1`, [hosts.map((h) => h.user_id)])).rows;
  return {
    total: hosts.length, registered: hosts.filter((h) => h.registered).length,
    approved: hosts.filter((h) => h.status === 'approved').length,
    unregisteredApproved: hosts.filter((h) => h.status === 'approved' && !h.registered && h.account_status !== 'deleted').length,
    withoutDevice: hosts.filter((h) => h.status === 'approved' && !seen.has(h.user_id)).length,
    inactiveApproved: hosts.filter((h) => h.status === 'approved' && h.account_status !== 'active').map((h) => name.get(h.user_id)),
    sharedDevices: devices.filter((d) => d.users.size > 1).slice(0, 100).map((d) => ({ device: short(d.ref), label: [...d.users.values()][0].label, users: [...d.users.keys()].map((u) => name.get(u)) })),
    sameLegalName: names.map((n) => n.ids.map((u) => name.get(u))),
  };
}

/** Mevcut yayıncıları kaydeder. Kimsenin hakkını değiştirmez; paylaşılan telefon kimseye bağlanmaz, incelemeye düşer. Tekrarlanabilir. */
export async function registerExisting(actor) {
  return tx(async (c) => {
    const run = runOf(c);
    await run(`SELECT pg_advisory_xact_lock(171001)`);
    const { hosts, devices } = await survey(run);
    let added = 0;
    for (const h of hosts) {
      const { hashes } = await contactsOf(run, h.user_id);
      const closed = h.account_status === 'deleted';
      added += (await run(
        `INSERT INTO publisher_accounts(user_id, status, source, contact_hashes, closed_at) VALUES($1, CASE WHEN $2::boolean THEN 'closed' ELSE 'active' END, 'existing', $3, CASE WHEN $2::boolean THEN NOW() END)
         ON CONFLICT (user_id) DO UPDATE SET status = 'active', closed_at = NULL WHERE publisher_accounts.status = 'closed' AND NOT $2::boolean`,
        [h.user_id, closed, hashes])).rowCount;
    }
    let bound = 0; const conflicts = new Map();
    for (const d of devices) {
      const users = new Set([...d.users.keys(), ...(await run(`SELECT user_id FROM publisher_devices WHERE device_ref = $1 AND status IN ('bound','conflict')`, [d.ref])).rows.map((x) => x.user_id)]);
      const shared = users.size > 1;
      if (shared) await run(`UPDATE publisher_devices SET status = 'conflict' WHERE device_ref = $1 AND status = 'bound'`, [d.ref]);
      for (const [userId, s] of d.users) {
        const has = await run(`SELECT 1 FROM publisher_devices WHERE device_ref = $1 AND user_id = $2`, [d.ref, userId]);
        if (!has.rowCount) {
          await run(`INSERT INTO publisher_devices(user_id, device_ref, ref_kind, platform, label, status, source) VALUES($1,$2,$3,$4,$5,$6,'existing')`,
            [userId, d.ref, d.kind, s.platform, s.label, shared ? 'conflict' : 'bound']);
          bound += 1;
          if (shared) conflicts.set(userId, [...(conflicts.get(userId) ?? []), d.ref]);
        }
      }
    }
    for (const [userId, refs] of conflicts) await openRequest(run, { userId, kind: 'conflict', reasons: ['shared_device'], refs: refs.map((ref) => ({ ref })) });
    await recordEvent(run, { actorId: actor.id, type: 'existing_registered', details: { added, devices: bound, conflicts: conflicts.size } });
    return { added, devices: bound, conflicts: conflicts.size };
  });
}

// ---------- Hazırlık ----------
/**
 * Engelleme açılmadan önce tamamlanması gerekenler. Hiçbiri elle işaretlenmez: deneme hesaplarıyla yapılan gerçek işlemlerin
 * bıraktığı kayıttan okunur. Eksik varken 'enforce' reddedilir; 'observe' ve 'off'a dönmek her zaman serbesttir.
 */
export async function readiness(run = query) {
  const r = (await run(
    `SELECT NOT EXISTS (SELECT 1 FROM broadcasters b JOIN users u ON u.id = b.user_id WHERE b.status = 'approved' AND u.account_status <> 'deleted'
                          AND NOT EXISTS (SELECT 1 FROM publisher_accounts a WHERE a.user_id = b.user_id AND a.status = 'active')) AS existing,
            EXISTS (SELECT 1 FROM publisher_security_events WHERE event_type IN ('publisher_claimed','publisher_claimed_observed','device_transfer_approved')
                      AND details->>'attestation' = 'ok' AND details ? 'google') AS google,
            (SELECT COUNT(DISTINCT device_ref) FROM publisher_security_events WHERE event_type = 'application_rejected' AND details->>'code' = 'publisher_device_taken') >= 2 AS second_account,
            EXISTS (SELECT 1 FROM publisher_requests WHERE kind = 'device_transfer' AND status = 'approved' AND cardinality(old_device_refs) > 0
                      AND device->>'method' IN ('email','phone','totp')) AS transfer,
            EXISTS (SELECT 1 FROM publisher_requests WHERE kind = 'appeal' AND status <> 'pending') AS appeal`)).rows[0];
  return ['existing', 'google', 'second_account', 'transfer', 'appeal'].map((key) => ({ key, ok: r[key] }));
}

// ---------- Ayar ----------
export async function saveSettings(actor, b) {
  const next = await tx(async (c) => {
    const run = runOf(c);
    const cur = (await run(`SELECT * FROM publisher_guard_settings WHERE id = 1 FOR UPDATE`)).rows[0];
    const n = {
      mode: b.mode ?? cur.mode, attestation: b.attestation ?? cur.attestation,
      person_enabled: b.personEnabled ?? cur.person_enabled, person_required: b.personRequired ?? cur.person_required, pilot_user_ids: b.pilotUsers ?? cur.pilot_user_ids,
    };
    if (!['off', 'observe', 'enforce'].includes(n.mode) || !['off', 'review', 'required'].includes(n.attestation) || typeof n.person_enabled !== 'boolean' || typeof n.person_required !== 'boolean') throw fail('Ayar geçersiz.');
    if (b.pilotUsers !== undefined) {
      const ids = n.pilot_user_ids;
      if (!Array.isArray(ids) || ids.length > LIMITS.pilots || !ids.every((x) => typeof x === 'string' && UUID.test(x))) throw fail(`Deneme hesapları geçersiz (en çok ${LIMITS.pilots}).`);
      if ((await run(`SELECT COUNT(*)::int AS n FROM users WHERE id = ANY($1::uuid[]) AND account_status = 'active'`, [ids])).rows[0].n !== new Set(ids).size) throw fail('Deneme hesaplarından biri bulunamadı.');
    }
    if (n.person_enabled && !cur.person_enabled && b.legalApproved !== true) throw fail('Kişi doğrulamasını açmak için hukuki değerlendirmenin (KVKK) tamamlandığını onaylayın.');
    if (n.person_enabled && !finCryptoReady()) throw fail('Kişi özeti için FIN_HASH_KEY anahtarı sunucuda tanımlı olmalı.', 409);
    if (n.person_required && !n.person_enabled) throw fail('Önce kişi doğrulamasını açın.');
    if (n.attestation === 'required' && !pushClientConfig()) throw fail('Google bağlantısı kurulmadan cihaz belgesi zorunlu yapılamaz.', 409);
    if (n.mode === 'enforce' && cur.mode !== 'enforce' && (await readiness(run)).some((x) => !x.ok)) throw fail('Engelleme açılamaz: hazırlık listesinde tamamlanmamış madde var.', 409);
    await run(`UPDATE publisher_guard_settings SET mode = $1, attestation = $2, person_enabled = $3, person_required = $4, pilot_user_ids = $6, updated_by = $5, updated_at = NOW() WHERE id = 1`,
      [n.mode, n.attestation, n.person_enabled, n.person_required, actor.id, n.pilot_user_ids]);
    await recordEvent(run, { actorId: actor.id, type: 'settings_changed', level: 'medium', details: { from: { mode: cur.mode, attestation: cur.attestation, person: cur.person_enabled, required: cur.person_required, pilots: cur.pilot_user_ids }, to: n } });
    return n;
  });
  clearGuardCache();
  return next;
}

// ---------- Panel listeleri ----------
const person = (r, p = 'u_') => ({ id: r[`${p}id`], username: r[`${p}username`], displayName: r[`${p}name`], avatarUrl: r[`${p}avatar`] ?? null });
const U = `u.id AS u_id, u.username AS u_username, u.display_name AS u_name, u.avatar_url AS u_avatar`;

export async function guardOverview() {
  const [cfg, ready, pilots, n] = await Promise.all([
    guardSettings(query),
    readiness(),
    query(`SELECT ${U} FROM publisher_guard_settings g JOIN users u ON u.id = ANY(g.pilot_user_ids) WHERE g.id = 1 ORDER BY u.username`),
    query(`SELECT (SELECT COUNT(*)::int FROM publisher_requests WHERE status = 'pending') AS pending,
                  (SELECT COUNT(*)::int FROM publisher_accounts WHERE status = 'active') AS accounts,
                  (SELECT COUNT(*)::int FROM users WHERE publisher_restricted_until > NOW()) AS restricted,
                  (SELECT COUNT(*)::int FROM publisher_security_events WHERE event_type IN ('application_rejected','application_held') AND created_at > NOW() - INTERVAL '30 days') AS refused30`),
  ]);
  return {
    settings: { mode: cfg.mode, attestation: cfg.attestation, personEnabled: cfg.person_enabled, personRequired: cfg.person_required, updatedAt: cfg.updated_at },
    readiness: ready, pilots: pilots.rows.map((r) => person(r)),
    ready: { google: Boolean(pushClientConfig()), hashKey: finCryptoReady() }, counts: n.rows[0],
  };
}

export async function listRequests(status) {
  const r = await query(
    `SELECT q.*, ${U}, m.display_name AS by_name,
            (SELECT json_agg(DISTINCT jsonb_build_object('id', o.id, 'username', o.username, 'displayName', o.display_name)) FROM publisher_devices d JOIN users o ON o.id = d.user_id
              WHERE d.device_ref = ANY(q.new_device_refs) AND d.user_id <> q.user_id AND d.status IN ('bound','conflict')) AS others
       FROM publisher_requests q JOIN users u ON u.id = q.user_id LEFT JOIN users m ON m.id = q.decided_by
      WHERE ($1 = 'pending') = (q.status = 'pending') ORDER BY q.created_at DESC LIMIT 200`, [status]);
  return r.rows.map((q) => ({
    id: q.id, kind: q.kind, status: q.status, risk: q.risk_level, reasons: q.reasons, user: person(q), device: q.device, message: q.message,
    newDevices: q.new_device_refs.map(short), oldDevices: q.old_device_refs.map(short), linked: q.others ?? [],
    createdAt: q.created_at, decidedAt: q.decided_at, decidedBy: q.by_name, note: q.decision_note,
  }));
}

export async function listAccounts(search) {
  const s = String(search ?? '').trim().slice(0, 60);
  const like = `%${s.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const r = await query(
    `SELECT a.*, ${U}, u.publisher_restricted_until, b.status AS host, ag.name AS agency,
            (a.identity_fingerprint IS NOT NULL) AS person, (SELECT COUNT(*)::int FROM publisher_devices d WHERE d.user_id = a.user_id AND d.status = 'bound') AS bound,
            (SELECT COUNT(*)::int FROM publisher_devices d WHERE d.user_id = a.user_id AND d.status = 'conflict') AS conflict
       FROM publisher_accounts a JOIN users u ON u.id = a.user_id LEFT JOIN broadcasters b ON b.user_id = a.user_id LEFT JOIN agencies ag ON ag.id = b.agency_id
      WHERE $1 = '' OR u.username ILIKE $2 OR u.display_name ILIKE $2 OR u.public_id::text = $1 OR u.id::text = lower($1)
      ORDER BY a.claimed_at DESC LIMIT 100`, [s, like]);
  return r.rows.map((a) => ({
    user: person(a), status: a.status, host: a.host, agency: a.agency, personVerified: a.person, devices: a.bound, conflicts: a.conflict,
    restrictedUntil: publisherRestricted(a) ? a.publisher_restricted_until : null, claimedAt: a.claimed_at,
  }));
}

export async function accountDetail(userId) {
  const [u, acc, dev, events, linked, idc] = await Promise.all([
    query(`SELECT ${U}, u.publisher_restricted_until, b.status AS host FROM users u LEFT JOIN broadcasters b ON b.user_id = u.id WHERE u.id = $1`, [userId]).then((r) => r.rows[0]),
    query(`SELECT * FROM publisher_accounts WHERE user_id = $1`, [userId]).then((r) => r.rows[0]),
    query(`SELECT d.*, m.display_name AS by_name FROM publisher_devices d LEFT JOIN users m ON m.id = d.released_by WHERE d.user_id = $1 ORDER BY d.first_claimed_at DESC LIMIT 100`, [userId]).then((r) => r.rows),
    query(`SELECT e.*, m.display_name AS by_name FROM publisher_security_events e LEFT JOIN users m ON m.id = e.actor_id WHERE e.user_id = $1 ORDER BY e.id DESC LIMIT 100`, [userId]).then((r) => r.rows),
    // Aynı telefonu kullanmış başka hesaplar (yalnız bilgi: aile de olabilir).
    query(
      `SELECT DISTINCT o.id AS u_id, o.username AS u_username, o.display_name AS u_name, o.avatar_url AS u_avatar, (p.user_id IS NOT NULL) AS publisher
         FROM user_sessions s JOIN user_sessions x ON x.user_id <> s.user_id AND (x.device_id = s.device_id OR x.device_ref = s.device_ref) JOIN users o ON o.id = x.user_id
         LEFT JOIN publisher_accounts p ON p.user_id = o.id WHERE s.user_id = $1 AND s.device_id IS NOT NULL LIMIT 50`, [userId]).then((r) => r.rows),
    query(`SELECT verification_provider, provider_reference, verification_status, updated_at FROM publisher_identity_claims WHERE user_id = $1`, [userId]).then((r) => r.rows[0]),
  ]);
  if (!u) throw fail('Kullanıcı bulunamadı.', 404);
  return {
    user: person(u), host: u.host, restrictedUntil: publisherRestricted(u) ? u.publisher_restricted_until : null,
    account: acc ? { status: acc.status, source: acc.source, claimedAt: acc.claimed_at, closedAt: acc.closed_at, reverify: acc.reverify_reason } : null,
    identity: idc ? { provider: idc.verification_provider, reference: idc.provider_reference, status: idc.verification_status, at: idc.updated_at } : null,
    devices: dev.map((d) => ({ id: d.id, device: short(d.device_ref), kind: d.ref_kind, label: d.label, platform: d.platform, status: d.status, attestation: d.attestation_status, source: d.source,
      claimedAt: d.first_claimed_at, lastAt: d.last_verified_at, releasedAt: d.released_at, releasedBy: d.by_name, releaseReason: d.release_reason })),
    linked: linked.map((x) => ({ ...person(x), publisher: x.publisher })),
    events: events.map(eventJson),
  };
}

const eventJson = (e) => ({ id: String(e.id), type: e.event_type, risk: e.risk_level, device: e.device_ref ? short(e.device_ref) : null, details: e.details, by: e.by_name ?? null, at: e.created_at, ...(e.u_id ? { user: person(e) } : {}) });
export async function listEvents() {
  const r = await query(`SELECT e.*, ${U}, m.display_name AS by_name FROM publisher_security_events e LEFT JOIN users u ON u.id = e.user_id LEFT JOIN users m ON m.id = e.actor_id ORDER BY e.id DESC LIMIT 200`);
  return r.rows.map(eventJson);
}
