// Yayın (mikrofon/kamera) izni kuralı — tek kaynak. Bağımlılık yok, test edilebilir.
//
// LiveKit anahtarı, koltuğa oturma, koltuk susturma ve LiveKit webhook'u (izinsiz yayını kesme) AYNI kuralı kullanır;
// böylece "uygulama ne gösteriyor" ile "ses sunucusu neye izin veriyor" ayrışmaz. Eskiden koltuk susturma yalnızca
// istemcide uygulanıyordu: değiştirilmiş bir uygulama susturulmuş koltukta konuşmaya devam edebiliyordu.
import { TrackSource } from 'livekit-server-sdk';
import { publisherRestricted } from '../publisher/publisher_guard.rules.js';

/**
 * room: { room_type, muted_seats } · member: { seat_index } | null
 * Dönüş: { canPublish, sources } — sources null ise tüm kaynaklar serbest; dizi ise yalnızca onlar.
 *  - Koltukta değil (ya da odada değil): yayın yok.
 *  - Yayın yasağı süren (member.live_banned_until, moderation/live_moderation.rules.js): yayın yok.
 *  - Yayıncılığı güvenlik nedeniyle kısıtlanmış (member.publisher_restricted_until): yayın yok.
 *  - Susturulmuş koltuk: sesli odada yayın yok; görüntülü odada yalnızca kamera (görüntü sürer, ses kapanır).
 *  - Diğer: tam izin.
 */
export function publishPolicy(room, member) {
  if (!room || !member || member.seat_index === null || member.seat_index === undefined) return { canPublish: false, sources: null };
  if (liveBanned(member) || publisherRestricted(member)) return { canPublish: false, sources: null };
  const muted = (room.muted_seats ?? []).includes(member.seat_index);
  if (!muted) return { canPublish: true, sources: null };
  if (room.room_type === 'video') return { canPublish: true, sources: [TrackSource.CAMERA] };
  return { canPublish: false, sources: null };
}

/** Bu kaynaktan yayın bu izinle serbest mi? source: TrackSource (sayı). */
export function sourceAllowed(policy, source) {
  if (!policy.canPublish) return false;
  return !policy.sources || policy.sources.includes(source);
}

/**
 * Ses sunucusundaki izin (livekit ParticipantPermission) kurala uyuyor mu? İzin bilgisi gelmediyse karşılaştırılacak bir şey
 * yoktur (true). canPublishSources boş dizi = kısıt yok.
 */
export function samePermission(policy, permission) {
  if (!permission) return true;
  if (Boolean(permission.canPublish) !== policy.canPublish) return false;
  if (!policy.canPublish) return true;
  const a = [...(policy.sources ?? [])].sort();
  const b = [...(permission.canPublishSources ?? [])].sort();
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** Kural ihlali nedeniyle yayın yasağı sürüyor mu? x: users satırı ya da live_banned_until taşıyan üye kaydı. */
export function liveBanned(x, now = Date.now()) {
  return Boolean(x?.live_banned_until && new Date(x.live_banned_until).getTime() > now);
}

/** Yasaklı kullanıcının mikrofona çıkma / oda açma isteğine verilen yanıt metni (TSİ). */
export function liveBanText(until) {
  const t = new Date(new Date(until).getTime() + 3 * 3600e3);
  const p = (n) => String(n).padStart(2, '0');
  const when = `${p(t.getUTCDate())}.${p(t.getUTCMonth() + 1)} ${p(t.getUTCHours())}:${p(t.getUTCMinutes())}`;
  return `Kural ihlali nedeniyle ${when} tarihine kadar yayın yapamazsınız (mikrofon, kamera, oda açma).`;
}
