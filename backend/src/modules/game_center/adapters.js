// Game Center oyun bağdaştırıcıları (Adapter / Provider).
//
// Farklı çalışan oyun yolları ortak oturum motoruna (sessions.service.js) bu katmandan bağlanır. Bağdaştırıcı oyunun
// KURALLARINI değiştirmez ve oyunu yeniden yazmaz; yalnız ortak motorun sorduğu üç şeyi o oyun türüne göre yanıtlar:
//
//   assertAvailable(snap)       oyun şu an açılabilir mi (ör. TEK için uygulama ayarı)
//   start(c, s, snap, players)  masa başlarken oyun tarafında ne kurulur (Ludo/TEK: room_games satırı; diğerleri: yok)
//   playMinutes(snap)           başlamış oturumun üst süresi
//   launch(...)                 oyuncu oyunu nasıl açar (oda penceresi ya da tek kullanımlık kodlu WebView)
//
// Yetenekler (capabilities) istemciye de gider: Flutter ekranı oyun türüne göre ayrı kod yazmadan hazır durumu, geri
// sayım, davet, izleme gibi düğmeleri yalnız destekleyen oyunda gösterir.
//
// Bağdaştırıcılar:
//   internal_room   Ludo ve TEK. Kurallar ve sıra yönetimi mevcut oda motorundadır (games.service.js, ludo.rules.js,
//                   tek.rules.js). Sonuç motordan gelir (result_source = 'engine').
//   internal_html5  TR Live'ın ayrı kökendeki HTML5 oyunları (game_host). Sonuç kaynağı yoksa Coin dağıtılmaz.
//   external        Lisanslı sağlayıcı oyunları. Sonuç yalnız imzalı sunucu bildirimiyle (provider_signed) gelir.
//                   Motoru kendi sunucusunda çalışan oyun panelden buraya masasız (direct) bağlanır (docs/OYUN_EKLEME.md).
//   activity        Eski Etkinlikler sistemindeki oyunlar: Game Center yalnız giriş kapısıdır (oturum yok).
import { fail } from '../../shared/errors/http.js';
import { getConfig } from '../system/app_config.service.js';
import * as games from '../games/games.service.js';

/** Oturum açılmadan önce oyun türüne özgü açıklık denetimi. */
const noop = async () => {};

const ROOM = Object.freeze({
  kind: 'internal_room',
  label: 'Oda oyunu (Ludo / TEK motoru)',
  async assertAvailable(snap) {
    if (snap.engine === 'tek' && (await getConfig()).cardGameEnabled === false) throw fail('Bu oyun şu an kapalı.', 403);
  },
  /** Odada mevcut motorla oyun kurar; room_games kimliğini döner (gc_sessions.engine_ref). */
  async start(c, s, snap, players) {
    return games.createLinkedGame(c, { roomId: s.room_id, type: snap.engine, hostId: s.host_id, userIds: players.map((p) => p.user_id) });
  },
  playMinutes: (snap) => Math.max(snap.max_minutes ?? 30, 120),
  launchKind: 'room',
});

const HTML5 = Object.freeze({
  kind: 'internal_html5',
  label: 'TR Live HTML5 oyunu (ayrı oyun kökeni)',
  assertAvailable: noop,
  start: async () => null,
  playMinutes: (snap) => snap.max_minutes ?? 30,
  launchKind: 'webview',
});

const EXTERNAL = Object.freeze({
  kind: 'external',
  label: 'Sağlayıcı oyunu (imzalı sunucu sonucu)',
  assertAvailable: noop,
  start: async () => null,
  playMinutes: (snap) => snap.max_minutes ?? 30,
  launchKind: 'webview',
});

export const ADAPTERS = Object.freeze({ internal_room: ROOM, internal_html5: HTML5, external: EXTERNAL });

/** Oyunun bağdaştırıcısı; bilinmeyen tür sessizce varsayılana düşmez (yanlış yola Coin'li oturum açılmasın). */
export function adapterFor(snap) {
  const a = ADAPTERS[snap?.provider_kind];
  if (!a) throw fail('Bu oyun türü desteklenmiyor.', 400);
  return a;
}

/**
 * İstemciye giden yetenekler (oyun kartı ve oturum görünümü). Hepsi sunucuda da denetlenir; bu liste yalnız hangi
 * düğmenin gösterileceğini söyler.
 */
export function capabilitiesOf(snap) {
  const modes = snap?.play_modes ?? [];
  const multi = (snap?.max_players ?? 1) > 1;
  const table = modes.includes('room'); // odada masa (sahibi olan, davetli)
  return {
    adapter: snap?.provider_kind ?? null,
    table,
    matchmaking: modes.includes('lobby'),
    solo: modes.includes('solo'),
    direct: modes.includes('direct'),
    ready: table && multi, // hazır durumu: yalnız sahibi olan masada (eşleştirme dolunca kendiliğinden başlar)
    countdown: table && multi,
    invite: multi && (table || modes.includes('lobby')),
    kick: table && multi,
    spectate: snap?.provider_kind === 'internal_room',
    resultSource: snap?.result_source ?? 'none',
  };
}

/** Geri sayım üst sınırı (sn). İstemci 0 gönderirse eski davranış: anında başlar. */
export const MAX_COUNTDOWN_SEC = 10;
