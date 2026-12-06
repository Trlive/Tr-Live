import '../services/api.dart';
import 'gc_models.dart';

/// Game Center uç noktaları. Coin düşme/iade/ödül SUNUCUDA, mevcut yetkili Coin servisi üzerinden yapılır; uygulama
/// yalnız istek gönderir ve sonucu gösterir.
class GcApi {
  GcApi._();

  static ({List<GcCategory> categories, List<GcGame> games, List<String> recent})? _cache;
  static DateTime? _cachedAt;

  /// Katalog: 60 sn bellek önbelleği (ekranlar arası geçişte tekrar indirilmez).
  static Future<({List<GcCategory> categories, List<GcGame> games, List<String> recent})> catalog({bool force = false}) async {
    final c = _cache;
    final at = _cachedAt;
    if (!force && c != null && at != null && DateTime.now().difference(at) < const Duration(seconds: 60)) return c;
    final r = await Api.get('/api/game-center/catalog');
    final out = (
      categories: [for (final x in listOf(r['categories'])) GcCategory.fromJson(x)],
      games: [for (final x in listOf(r['games'])) GcGame.fromJson(x)],
      recent: [for (final x in (r['recent'] is List ? r['recent'] as List : const [])) '$x'],
    );
    _cache = out;
    _cachedAt = DateTime.now();
    return out;
  }

  static void invalidate() => _cache = null;

  static Future<GcSession> _s(Future<Map<String, dynamic>> f) async => GcSession.fromJson(mapOf((await f)['session']) ?? const {});

  static Future<GcSession> solo(String gameId, String? entry) =>
      _s(Api.post('/api/game-center/sessions', {'gameId': gameId, 'mode': 'solo', if (entry != null) 'entry': entry}));
  static Future<GcSession> roomTable(String gameId, String roomId, String? entry) =>
      _s(Api.post('/api/game-center/sessions', {'gameId': gameId, 'mode': 'room', 'roomId': roomId, if (entry != null) 'entry': entry}));
  static Future<GcSession> match(String gameId, String? entry) => _s(Api.post('/api/game-center/match', {'gameId': gameId, if (entry != null) 'entry': entry}));
  /// Masasız oyunu açar: ziyaret oturumu + tek kullanımlık açılış. Bu adımda Coin hareketi yoktur.
  static Future<({GcSession session, GcLaunch launch})> open(String gameId) async {
    final r = await Api.post('/api/game-center/open', {'gameId': gameId});
    return (session: GcSession.fromJson(mapOf(r['session']) ?? const {}), launch: GcLaunch.fromJson(mapOf(r['launch']) ?? const {}));
  }

  /// Etkinlik oyunları (Kedi Çarkı vb.): yalnız giriş kapısı. Liste boşsa kullanıcının etkinlik izni yoktur.
  static Future<List<GcGame>> activities() async {
    final r = await Api.get('/api/game-center/activities');
    return [
      for (final m in listOf(r['items']))
        GcGame(
          id: '${m['id']}', slug: 'activity-${m['id']}', title: '${m['title']}', subtitle: '${m['subtitle'] ?? ''}',
          icon: '${m['icon'] ?? ''}', engine: 'activity', providerKind: 'activity', playModes: const ['direct'],
        ),
    ];
  }

  static Future<GcSession> get(String id) => _s(Api.get('/api/game-center/sessions/$id'));
  static Future<GcSession> join(String id) => _s(Api.post('/api/game-center/sessions/$id/join'));
  static Future<GcSession> leave(String id) => _s(Api.post('/api/game-center/sessions/$id/leave'));
  static Future<GcSession> start(String id) => _s(Api.post('/api/game-center/sessions/$id/start'));
  static Future<GcLaunch> launch(String id) async => GcLaunch.fromJson(mapOf((await Api.post('/api/game-center/sessions/$id/launch'))['launch']) ?? const {});
  static Future<int> invite(String id, List<String> userIds) async =>
      ((await Api.post('/api/game-center/sessions/$id/invite', {'userIds': userIds}))['invited'] as num?)?.toInt() ?? 0;

  static Future<GcSession?> roomSession(String roomId) async {
    final s = mapOf((await Api.get('/api/game-center/rooms/$roomId/session'))['session']);
    return s == null ? null : GcSession.fromJson(s);
  }

  static Future<List<GcSession>> active() async =>
      [for (final x in listOf((await Api.get('/api/game-center/status'))['active'])) GcSession.fromJson(x)];

  static Future<void> favorite(String gameId, bool on) async {
    await Api.put('/api/game-center/favorites/$gameId', {'favorite': on});
    invalidate();
  }

  /// Oyun oynanan odalar ve oyun başına oynayan sayısı.
  static Future<GcLive> live() async => GcLive.fromJson(await Api.get('/api/game-center/live'));

  static Future<List<Map<String, dynamic>>> history() async => listOf((await Api.get('/api/game-center/history'))['items']);

  static Future<({List<Map<String, dynamic>> rows, Map<String, dynamic>? me})> leaderboard([String? gameId]) async {
    final r = await Api.get('/api/game-center/leaderboard', query: {if (gameId != null) 'gameId': gameId});
    return (rows: listOf(r['rows']), me: mapOf(r['me']));
  }
}
