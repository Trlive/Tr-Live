import 'dart:math';

/// Game Center veri modelleri ve saf kurallar (Flutter'a bağımlı değil; birim testli).
///
/// Oyun listesi uygulamada SABİT DEĞİLDİR: katalog sunucudan gelir (owner'ın yayınladığı sürüm). Yeni oyun eklemek
/// uygulama güncellemesi gerektirmez; her oyun için ayrı Flutter kodu yoktur — HTML5/sağlayıcı oyunları ortak
/// başlatıcıda (WebView), Ludo/TEK odadaki mevcut oyun penceresinde açılır.

int _int(dynamic v, [int d = 0]) => v is num ? v.toInt() : int.tryParse('${v ?? ''}') ?? d;
List<String> _strs(dynamic v) => v is List ? [for (final x in v) if (x != null) '$x'] : const [];
Map<String, dynamic>? _map(dynamic v) => v is Map ? Map<String, dynamic>.from(v) : null;

class GcCategory {
  final String id;
  final String name;
  const GcCategory(this.id, this.name);
  factory GcCategory.fromJson(Map<String, dynamic> j) => GcCategory('${j['id']}', '${j['name']}');
}

class GcGame {
  final String id;
  final String slug;
  final String title;
  final String subtitle;
  final String description;
  final String icon;
  final String cover;
  final String category;
  final List<String> tags;
  final String engine;
  final String providerKind; // internal_room | internal_html5 | external
  final String openMode; // overlay | full
  final String orientation;
  final List<String> playModes; // room | lobby | solo
  final int minPlayers;
  final int maxPlayers;
  final String economy; // free | fee | pool
  final String mechanic;
  final List<String> entryOptions;
  final int houseFeeBps;
  final List<int> payoutBps;
  final bool featured;
  final bool favorite;
  final int version;

  const GcGame({
    required this.id, required this.slug, required this.title, this.subtitle = '', this.description = '', this.icon = '',
    this.cover = '', this.category = '', this.tags = const [], this.engine = '', this.providerKind = 'internal_html5',
    this.openMode = 'overlay', this.orientation = 'portrait', this.playModes = const [], this.minPlayers = 1, this.maxPlayers = 1,
    this.economy = 'free', this.mechanic = 'skill', this.entryOptions = const [], this.houseFeeBps = 0, this.payoutBps = const [10000],
    this.featured = false, this.favorite = false, this.version = 0,
  });

  factory GcGame.fromJson(Map<String, dynamic> j) => GcGame(
        id: '${j['id']}', slug: '${j['slug'] ?? ''}', title: '${j['title'] ?? ''}', subtitle: '${j['subtitle'] ?? ''}',
        description: '${j['description'] ?? ''}', icon: '${j['icon'] ?? ''}', cover: '${j['cover'] ?? ''}',
        category: '${j['category'] ?? ''}', tags: _strs(j['tags']), engine: '${j['engine'] ?? ''}',
        providerKind: '${j['providerKind'] ?? 'internal_html5'}', openMode: '${j['openMode'] ?? 'overlay'}',
        orientation: '${j['orientation'] ?? 'portrait'}', playModes: _strs(j['playModes']), minPlayers: _int(j['minPlayers'], 1),
        maxPlayers: _int(j['maxPlayers'], 1), economy: '${j['economy'] ?? 'free'}', mechanic: '${j['mechanic'] ?? 'skill'}',
        entryOptions: _strs(j['entryOptions']), houseFeeBps: _int(j['houseFeeBps']),
        payoutBps: j['payoutBps'] is List ? [for (final x in j['payoutBps'] as List) _int(x)] : const [10000],
        featured: j['featured'] == true, favorite: j['favorite'] == true, version: _int(j['version']),
      );

  bool get isRoomEngine => providerKind == 'internal_room';
  bool get paid => economy != 'free';
  bool get canRoom => playModes.contains('room');
  bool get canLobby => playModes.contains('lobby');
  bool get canSolo => playModes.contains('solo');

  /// Uygulamanın ana Game Center ekranından başlatılabilir mi (oda oyunları yalnız odadan başlar).
  bool get startableOutsideRoom => canLobby || canSolo;
}

class GcPlayer {
  final String userId;
  final String name;
  final String avatar;
  final int seat;
  final int? rank;
  final String payout;
  const GcPlayer({required this.userId, required this.name, this.avatar = '', this.seat = 0, this.rank, this.payout = '0'});
  factory GcPlayer.fromJson(Map<String, dynamic> j) {
    final u = _map(j['user']) ?? const {};
    return GcPlayer(
      userId: '${u['id'] ?? ''}', name: '${u['displayName'] ?? ''}', avatar: '${u['avatarUrl'] ?? ''}', seat: _int(j['seat']),
      rank: j['rank'] == null ? null : _int(j['rank']), payout: '${j['payout'] ?? '0'}',
    );
  }
}

class GcSession {
  final String id;
  final String mode;
  final String? roomId;
  final String hostId;
  final String status; // waiting | playing | settling | finished | cancelled
  final String gameId;
  final String gameTitle;
  final String gameIcon;
  final String engine;
  final String providerKind;
  final String economy;
  final String entryCoins;
  final String pool;
  final int minPlayers;
  final int maxPlayers;
  final String? engineRef;
  final List<GcPlayer> players;
  final String? cancelReason;
  final Map<String, dynamic>? result;
  final Map<String, dynamic>? me;

  const GcSession({
    required this.id, required this.mode, this.roomId, this.hostId = '', required this.status, this.gameId = '', this.gameTitle = '',
    this.gameIcon = '', this.engine = '', this.providerKind = '', this.economy = 'free', this.entryCoins = '0', this.pool = '0',
    this.minPlayers = 1, this.maxPlayers = 1, this.engineRef, this.players = const [], this.cancelReason, this.result, this.me,
  });

  factory GcSession.fromJson(Map<String, dynamic> j) {
    final g = _map(j['game']) ?? const {};
    return GcSession(
      id: '${j['id']}', mode: '${j['mode'] ?? ''}', roomId: j['roomId']?.toString(), hostId: '${j['hostId'] ?? ''}',
      status: '${j['status'] ?? ''}', gameId: '${g['id'] ?? ''}', gameTitle: '${g['title'] ?? ''}', gameIcon: '${g['icon'] ?? ''}',
      engine: '${g['engine'] ?? ''}', providerKind: '${g['providerKind'] ?? ''}', economy: '${j['economy'] ?? 'free'}',
      entryCoins: '${j['entryCoins'] ?? '0'}', pool: '${j['pool'] ?? '0'}', minPlayers: _int(j['minPlayers'], 1),
      maxPlayers: _int(j['maxPlayers'], 1), engineRef: j['engineRef']?.toString(),
      players: [for (final p in (j['players'] is List ? j['players'] as List : const [])) if (p is Map) GcPlayer.fromJson(Map<String, dynamic>.from(p))],
      cancelReason: j['cancelReason']?.toString(), result: _map(j['result']), me: _map(j['me']),
    );
  }

  bool get open => status == 'waiting' || status == 'playing' || status == 'settling';
  bool get joined => me?['joined'] == true;
  bool isHost(String? userId) => userId != null && userId == hostId;
  bool get full => players.length >= maxPlayers;
  bool get canStart => status == 'waiting' && players.length >= minPlayers;

  /// Doğrulanmış sonuçtaki ödüller: [(kullanıcı kimliği, sıra, tutar)].
  List<({String userId, String name, int rank, String amount})> get payouts {
    final list = result?['payouts'];
    if (list is! List) return const [];
    return [
      for (final p in list)
        if (p is Map) (userId: '${p['userId']}', name: '${_map(p['user'])?['displayName'] ?? ''}', rank: _int(p['rank']), amount: '${p['amount']}'),
    ];
  }
}

class GcLaunch {
  final String kind; // webview | room
  final String url;
  final List<String> allowedOrigins;
  final String openMode;
  final String orientation;
  final String title;
  final String? engine;
  final String? engineRef;
  const GcLaunch({required this.kind, this.url = '', this.allowedOrigins = const [], this.openMode = 'overlay', this.orientation = 'portrait', this.title = '', this.engine, this.engineRef});
  factory GcLaunch.fromJson(Map<String, dynamic> j) => GcLaunch(
        kind: '${j['kind'] ?? 'webview'}', url: '${j['url'] ?? ''}', allowedOrigins: _strs(j['allowedOrigins']),
        openMode: '${j['openMode'] ?? 'overlay'}', orientation: '${j['orientation'] ?? 'portrait'}', title: '${j['title'] ?? ''}',
        engine: j['engine']?.toString(), engineRef: j['engineRef']?.toString(),
      );
}

/// Oyun penceresinin gidebileceği adresler: YALNIZ oyunun izinli kökenleri (https, şema+ana makine+port birebir).
/// İzin listesi boşsa hiçbir adres açılmaz. Uygulamanın kendi sunucusu dahil başka hiçbir yere gidilmez.
class GcOriginPolicy {
  GcOriginPolicy._();

  static String? originOf(String url) {
    final u = Uri.tryParse(url);
    if (u == null || !u.hasScheme || u.host.isEmpty) return null;
    final port = u.hasPort ? ':${u.port}' : '';
    return '${u.scheme.toLowerCase()}://${u.host.toLowerCase()}$port';
  }

  static bool allows(String url, List<String> allowed) {
    final u = Uri.tryParse(url);
    if (u == null) return false;
    // Sayfanın kendi içindeki çerçeveler (gezinme değil).
    if (u.scheme == 'about' && url == 'about:blank') return true;
    if (u.scheme != 'https') return false;
    final o = originOf(url);
    if (o == null) return false;
    return allowed.map((x) => x.toLowerCase().replaceAll(RegExp(r'/+$'), '')).contains(o);
  }
}

/// Oyun sayfası ↔ uygulama köprüsü. Sayfa yalnız şunları isteyebilir: hazırım, yükleme yüzdesi, titreşim, kapat.
/// Hiçbir komut Coin, bakiye, oturum bileti ya da kişisel bilgi vermez. Her mesaj açılışta üretilen tek seferlik
/// [nonce]'u taşımalıdır (başka bir çerçevenin/sayfanın taklit mesajı düşer).
class GcBridge {
  GcBridge._();
  static const allowed = {'ready', 'progress', 'haptic', 'close', 'error'};

  static String newNonce([Random? rnd]) {
    final r = rnd ?? Random.secure();
    const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    return List.generate(24, (_) => chars[r.nextInt(chars.length)]).join();
  }

  /// Açılış adresine köprü nonce'unu ekler (parça içinde; sunucuya gitmez).
  static String withNonce(String url, String nonce) => url.contains('#') ? '$url&n=$nonce' : '$url#n=$nonce';

  /// Mesaj geçerliyse türünü döner, değilse null.
  static String? accept(Map<String, dynamic>? msg, String nonce) {
    if (msg == null) return null;
    final t = '${msg['type'] ?? ''}';
    if (!allowed.contains(t)) return null;
    if (msg['nonce'] != nonce) return null;
    return t;
  }
}

/// "1500" → "1.500" (Coin gösterimi).
String gcCoins(String v) {
  final neg = v.startsWith('-');
  final d = neg ? v.substring(1) : v;
  final b = StringBuffer();
  for (var i = 0; i < d.length; i++) {
    if (i > 0 && (d.length - i) % 3 == 0) b.write('.');
    b.write(d[i]);
  }
  return '${neg ? '-' : ''}$b';
}

/// Havuzlu oyunda birincinin alacağı tahmini pay (tam masa; platform payı düşülmüş).
String gcTopPrize(GcGame g, String entry, [int? players]) {
  final e = int.tryParse(entry) ?? 0;
  final n = players ?? g.maxPlayers;
  final pool = e * n;
  final dist = pool - (pool * g.houseFeeBps) ~/ 10000;
  final share = g.payoutBps.isEmpty ? 10000 : g.payoutBps.first;
  return '${dist * share ~/ 10000}';
}
