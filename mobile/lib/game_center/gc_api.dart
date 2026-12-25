import '../services/api.dart';
import '../services/session.dart';
import 'gc_models.dart';

/// Game Center uç noktaları. Coin düşme/iade/ödül SUNUCUDA, mevcut yetkili Coin servisi üzerinden yapılır; uygulama
/// yalnız istek gönderir ve sonucu gösterir.
class GcApi {
  GcApi._();

  static ({List<GcCategory> categories, List<GcGame> games, List<String> recent})? _cache;
  static DateTime? _cachedAt;
  static String? _cachedFor; // oyunlar hesaba göre açılır (seviye, görünürlük): başka hesapla girilince liste yeniden okunur

  /// Katalog: 60 sn bellek önbelleği (ekranlar arası geçişte tekrar indirilmez).
  static Future<({List<GcCategory> categories, List<GcGame> games, List<String> recent})> catalog({bool force = false}) async {
    final c = _cache;
    final at = _cachedAt;
    final me = Session.id;
    if (!force && c != null && at != null && _cachedFor == me && DateTime.now().difference(at) < const Duration(seconds: 60)) return c;
    final r = await Api.get('/api/game-center/catalog');
    final out = (
      categories: [for (final x in listOf(r['categories'])) GcCategory.fromJson(x)],
      games: [for (final x in listOf(r['games'])) GcGame.fromJson(x)],
      recent: [for (final x in (r['recent'] is List ? r['recent'] as List : const [])) '$x'],
    );
    _cache = out;
    _cachedAt = DateTime.now();
    _cachedFor = me;
    return out;
  }

  static void invalidate() => _cache = null;

  /// Sunucu oyunu bu hesaba artık açmıyorsa (görünürlük daraltıldı, seviye yetmiyor, yayından kalktı) liste önbelleği
  /// boşaltılır; liste bir sonraki okumada sunucudan yeniden gelir. Karar sunucudadır, uygulama yalnız gösterir.
  static bool accessLost(Object e) {
    final lost = e is ApiException && (e.code == 'game_access' || e.statusCode == 404);
    if (lost) invalidate();
    return lost;
  }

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

  /// Yoklama: elimizdeki sürüm [rev] ise sunucu yalnız "değişmedi" der → null (oturum yeniden indirilmez).
  static Future<GcSession?> getIfChanged(String id, int rev) async {
    final r = await Api.get('/api/game-center/sessions/$id', query: rev > 0 ? {'rev': '$rev'} : null);
    if (r['unchanged'] == true) return null;
    return GcSession.fromJson(mapOf(r['session']) ?? const {});
  }

  static Future<GcSession> join(String id) => _s(Api.post('/api/game-center/sessions/$id/join'));
  static Future<GcSession> leave(String id) => _s(Api.post('/api/game-center/sessions/$id/leave'));

  /// Başlat. [countdownSec] > 0: sunucu geri sayımı (sunucu başlatır). [requireReady]: herkes hazır değilse sunucu
  /// 409 `not_ready` döner; masa sahibi "yine de başlat" derse false gönderilir.
  static Future<GcSession> start(String id, {int countdownSec = 0, bool requireReady = false}) => _s(Api.post(
        '/api/game-center/sessions/$id/start',
        {if (countdownSec > 0) 'countdownSec': countdownSec, if (requireReady) 'requireReady': true},
      ));
  static Future<GcSession> cancelCountdown(String id) => _s(Api.post('/api/game-center/sessions/$id/countdown/cancel'));
  static Future<GcSession> ready(String id, bool ready) => _s(Api.post('/api/game-center/sessions/$id/ready', {'ready': ready}));
  static Future<GcSession> kick(String id, String userId) => _s(Api.post('/api/game-center/sessions/$id/kick', {'userId': userId}));

  /// Bekleyen davetlerim (süresi dolmamış, masası hâlâ beklemede).
  static Future<List<GcInvite>> invites() async => [for (final x in listOf((await Api.get('/api/game-center/invites'))['items'])) GcInvite.fromJson(x)];
  static Future<GcSession> acceptInvite(String inviteId) => _s(Api.post('/api/game-center/invites/$inviteId/accept'));
  static Future<void> declineInvite(String inviteId) => Api.post('/api/game-center/invites/$inviteId/decline');

  /// Davet edilebilecek kişiler: oda masasında odadaki üyeler, eşleştirme lobisinde arkadaşlar. Sunucu ayrıca süzer
  /// (engel, zaten masada, çıkarılmış); bu liste yalnız seçim içindir.
  static Future<List<({String id, String name, String avatar})>> inviteCandidates(GcSession s) async {
    if (s.roomId != null) {
      final r = await Api.get('/api/rooms/${s.roomId}/members');
      return [
        for (final m in listOf(r['members']))
          (id: '${m['userId']}', name: '${mapOf(m['user'])?['displayName'] ?? ''}', avatar: '${mapOf(m['user'])?['avatarUrl'] ?? ''}'),
      ];
    }
    final r = await Api.get('/api/friends');
    return [for (final u in listOf(r['users'])) (id: '${u['id']}', name: '${u['displayName'] ?? ''}', avatar: '${u['avatarUrl'] ?? ''}')];
  }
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
