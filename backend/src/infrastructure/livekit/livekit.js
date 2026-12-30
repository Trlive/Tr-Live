import { AccessToken, RoomServiceClient, WebhookReceiver } from 'livekit-server-sdk';
import { retry } from './retry.js';
import { log } from '../observability/log.js';
import { recordCall } from '../observability/metrics.js';

const configured = () => Boolean(process.env.LIVEKIT_API_KEY && process.env.LIVEKIT_API_SECRET && process.env.LIVEKIT_URL);
// Sunucudan LiveKit'e (oda yönetimi) giden adres. Aynı makinede kuruluysa iç adres (LIVEKIT_API_URL) kullanılır;
// yoksa uygulamalara verilen genel adresten türetilir.
const httpUrl = () => (process.env.LIVEKIT_API_URL || (process.env.LIVEKIT_URL || '').replace(/^wss:/, 'https:').replace(/^ws:/, 'http:'));
// requestTimeout (saniye): oda yönetimi isteği kullanıcının bekleyen isteği içinde yapılır; SDK'nin varsayılanı 10 sn'dir.
const client = () => new RoomServiceClient(httpUrl(), process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET, { requestTimeout: Number(process.env.LIVEKIT_API_TIMEOUT_SECONDS) || 5 });

// Anahtar ömrü KISA tutulur (varsayılan 15 dk). Sebep: mikrofon yetkisi anahtarın içindedir; koltuktan indirilen biri
// setCanPublish ile kapatılır, ama o çağrı ulaşamazsa eski anahtar süresi dolana kadar yayın yetkisi taşırdı. LiveKit sunucusu
// bağlı katılımcıya anahtarı kendisi yeniler; yeniden katılımda uygulama zaten yeni anahtar ister (rooms_media.routes.js).
export const TOKEN_TTL = '15m';

// hidden: katılımcı odadakilere görünmez (görüntülü PK'da rakip yayını izleyenler). ttl: anahtar ömrü.
// sources: yayın serbest olan kaynaklar (TrackSource dizisi; null = hepsi). Susturulmuş görüntülü koltuk = yalnızca kamera.
export async function token({ identity, name, room, canPublish = true, sources = null, metadata = '', hidden = false, ttl = TOKEN_TTL }) {
  if (!configured()) throw Object.assign(new Error('LiveKit yapılandırılmamış.'), { status: 503 });
  const t = new AccessToken(process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET, { identity, name, metadata, ttl });
  // canPublishData kapalı: uygulama LiveKit veri kanalını kullanmaz (olaylar kendi WebSocket'imizden gider). Açık kalsaydı
  // değiştirilmiş bir istemci odadaki herkese sınırsız veri paketi yollayabilirdi.
  t.addGrant({
    roomJoin: true, room, canPublish, canSubscribe: true, canPublishData: false,
    ...(canPublish && sources ? { canPublishSources: sources } : {}), ...(hidden ? { hidden: true } : {}),
  });
  return t.toJwt();
}

// Aşağıdaki çağrılar "en iyi çaba"dır: LiveKit'e ulaşılamasa da oda işlemleri bozulmaz.
const notConnected = (e) => e?.status === 404 || e?.code === 'not_found';
// İstek LiveKit'e ulaşmış olabilir (yanıt gelmedi ya da bağlantı yarıda koptu).
const unsure = (e) => e?.name === 'TimeoutError' || e?.code === 'deadline_exceeded' || ['ECONNRESET', 'UND_ERR_SOCKET'].includes(e?.cause?.code);
const reason = (e) => String(e?.name === 'TimeoutError' ? 'timeout' : e?.code ?? e?.cause?.code ?? e?.name ?? 'hata');

/**
 * LiveKit yönetim çağrısı: en çok 3 deneme (150 + 300 ms ara), sonuç ölçümlere (Yönetim → Ölçümler), kalıcı hata yapılandırılmış kayda yazılır.
 * Hata FIRLATMAZ. Katılımcı / oda zaten yoksa (404) iş olmuş sayılır; yetki ve geçersiz istek hatası (4xx) yinelenmez, çünkü sonucu değişmez.
 */
async function manage(op, fn, { room, identity, repeatUnsure = false, ...info }) {
  const r = await retry(fn, { attempts: 3, baseMs: 150, shouldRetry: (e) => !(e?.status >= 400 && e?.status < 500 && e?.status !== 429) && (repeatUnsure || !unsure(e)) });
  const ok = r.ok || notConnected(r.error);
  recordCall(`livekit.${op}`, { attempts: r.attempts, error: ok ? null : reason(r.error) });
  if (!ok) log.warn(op === 'updateParticipant' ? 'livekit_permission_update_failed' : 'livekit_call_failed', { op, room, identity, ...info, attempts: r.attempts, reason: reason(r.error), error: r.error });
  return ok;
}

/**
 * Katılımcının yayın (mikrofon) yetkisini açar/kapatır. Geçici hatada 3 kez dener; yine olmazsa SESSİZCE yutmaz, kayda yazar.
 * Katılımcı odada değilse (404) yapılacak bir şey yoktur: yetki bir sonraki anahtarda veritabanından zaten hesaplanır.
 * Dönüş: true = uygulandı ya da katılımcı bağlı değil; false = uygulanamadı (yetki iptali eksik kalmış olabilir).
 */
export function setCanPublish(room, identity, canPublish) {
  return setPublishPermission(room, identity, { canPublish, sources: null });
}

/**
 * setCanPublish'in kaynak kısıtlı hâli (bkz. rooms/publish_policy.rules.js). sources null = tüm kaynaklar.
 * İzin daraltılınca LiveKit, artık izinsiz olan izleri kendisi yayından kaldırır.
 */
export async function setPublishPermission(room, identity, { canPublish, sources = null }) {
  if (!configured()) return true;
  // canPublishSources boş dizi = "kısıt yok" (LiveKit kuralı); kısıt yalnızca izin varken anlamlıdır.
  const permission = { canPublish, canSubscribe: true, canPublishData: false, canPublishSources: canPublish && sources ? sources : [] };
  return manage('updateParticipant', () => client().updateParticipant(room, identity, undefined, permission), { room, identity, canPublish, sources, repeatUnsure: true });
}

/**
 * LiveKit webhook'larını doğrulayan alıcı (imza = API anahtarıyla imzalı JWT + gövdenin sha256'sı). LiveKit
 * yapılandırılmamışsa null. Webhook ayarı: deploy/oracle/install.sh (livekit.yaml → webhook).
 */
let receiver = null;
export function webhookReceiver() {
  if (!configured()) return null;
  receiver ??= new WebhookReceiver(process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET);
  return receiver;
}

/**
 * Kişiyi ses/görüntü odasından çıkarır. Dönüş: false = çıkarılamadı (kayıtta ve ölçümlerde görünür).
 * İstek ulaşmış olabilirse YİNELENMEZ: kişi bu arada odaya yeniden girdiyse ikinci deneme onu haksız yere çıkarırdı.
 */
export async function removeParticipant(room, identity) {
  if (!configured()) return true;
  return manage('removeParticipant', () => client().removeParticipant(room, identity), { room, identity });
}

/** Kapanan odayı LiveKit'te de kapatır. Dönüş: false = kapatılamadı. */
export async function deleteRoom(room) {
  if (!configured()) return true;
  return manage('deleteRoom', () => client().deleteRoom(room), { room });
}

/** Yönetim paneli için: LiveKit'e ulaşılabiliyor mu, kaç oda/katılımcı var. 4 sn'de yanıt yoksa "ulaşılamıyor". */
export async function livekitHealth() {
  if (!configured()) return { configured: false, ok: false };
  const started = Date.now();
  try {
    const rooms = await Promise.race([
      client().listRooms(),
      new Promise((_, reject) => { setTimeout(() => reject(new Error('zaman aşımı')), 4000).unref?.(); }),
    ]);
    return {
      configured: true, ok: true, latencyMs: Date.now() - started,
      rooms: rooms.length, participants: rooms.reduce((s, r) => s + Number(r.numParticipants ?? 0), 0),
    };
  } catch (e) {
    return { configured: true, ok: false, latencyMs: Date.now() - started, error: String(e?.message ?? e).slice(0, 120) };
  }
}
