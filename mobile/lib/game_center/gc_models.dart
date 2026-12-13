import 'dart:convert';
import 'dart:math';

/// Game Center veri modelleri ve saf kurallar (Flutter'a bağımlı değil; birim testli).
///
/// Oyun listesi uygulamada SABİT DEĞİLDİR: katalog sunucudan gelir (owner'ın yayınladığı sürüm). Yeni oyun eklemek
/// uygulama güncellemesi gerektirmez; her oyun için ayrı Flutter kodu yoktur — HTML5/sağlayıcı oyunları ortak
/// başlatıcıda (WebView), Ludo/TEK odadaki mevcut oyun penceresinde açılır.

int _int(dynamic v, [int d = 0]) => v is num ? v.toInt() : int.tryParse('${v ?? ''}') ?? d;
DateTime? _date(dynamic v) => v == null ? null : DateTime.tryParse('$v');
List<String> _strs(dynamic v) => v is List ? [for (final x in v) if (x != null) '$x'] : const [];
Map<String, dynamic>? _map(dynamic v) => v is Map ? Map<String, dynamic>.from(v) : null;

class GcCategory {
  final String id;
  final String name;
  const GcCategory(this.id, this.name);
  factory GcCategory.fromJson(Map<String, dynamic> j) => GcCategory('${j['id']}', '${j['name']}');
}

/// Oyun türünün desteklediği lobi düğmeleri (sunucu `capabilities`). Hepsi sunucuda da denetlenir; bu yalnız hangi
/// düğmenin gösterileceğini söyler. Eski sunucu alanı göndermezse hepsi kapalıdır (eski davranış).
class GcCaps {
  final String adapter; // internal_room | internal_html5 | external
  final bool table;
  final bool matchmaking;
  final bool ready;
  final bool countdown;
  final bool invite;
  final bool kick;
  final bool spectate;
  const GcCaps({this.adapter = '', this.table = false, this.matchmaking = false, this.ready = false, this.countdown = false, this.invite = false, this.kick = false, this.spectate = false});
  static const none = GcCaps();
  factory GcCaps.fromJson(Map<String, dynamic>? j) => j == null
      ? none
      : GcCaps(
          adapter: '${j['adapter'] ?? ''}', table: j['table'] == true, matchmaking: j['matchmaking'] == true, ready: j['ready'] == true,
          countdown: j['countdown'] == true, invite: j['invite'] == true, kick: j['kick'] == true, spectate: j['spectate'] == true,
        );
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
  final List<String> playModes; // room | lobby | solo | direct
  final int minPlayers;
  final int maxPlayers;
  final String economy; // free | fee | pool | outcome
  final String mechanic;
  final List<String> entryOptions;

  /// Sağlayıcı sonuçlu (outcome) oyunda tek harcamanın sunucuda denetlenen aralığı (Coin). Diğer oyunlarda boş.
  final String spendMin;
  final String spendMax;
  final int houseFeeBps;
  final List<int> payoutBps;
  final bool featured;
  final bool favorite;
  final int version;

  /// Bakımda: kart görünür ama yeni masa / eşleşme / açılış yapılamaz (süren oyunlar sürer).
  final bool maintenance;
  final String maintenanceNote;
  final GcCaps caps;

  const GcGame({
    required this.id, required this.slug, required this.title, this.subtitle = '', this.description = '', this.icon = '',
    this.cover = '', this.category = '', this.tags = const [], this.engine = '', this.providerKind = 'internal_html5',
    this.openMode = 'overlay', this.orientation = 'portrait', this.playModes = const [], this.minPlayers = 1, this.maxPlayers = 1,
    this.economy = 'free', this.mechanic = 'skill', this.entryOptions = const [], this.houseFeeBps = 0, this.payoutBps = const [10000],
    this.spendMin = '', this.spendMax = '', this.featured = false, this.favorite = false, this.version = 0, this.maintenance = false, this.maintenanceNote = '', this.caps = GcCaps.none,
  });

  factory GcGame.fromJson(Map<String, dynamic> j) => GcGame(
        id: '${j['id']}', slug: '${j['slug'] ?? ''}', title: '${j['title'] ?? ''}', subtitle: '${j['subtitle'] ?? ''}',
        description: '${j['description'] ?? ''}', icon: '${j['icon'] ?? ''}', cover: '${j['cover'] ?? ''}',
        category: '${j['category'] ?? ''}', tags: _strs(j['tags']), engine: '${j['engine'] ?? ''}',
        providerKind: '${j['providerKind'] ?? 'internal_html5'}', openMode: '${j['openMode'] ?? 'overlay'}',
        orientation: '${j['orientation'] ?? 'portrait'}', playModes: _strs(j['playModes']), minPlayers: _int(j['minPlayers'], 1),
        maxPlayers: _int(j['maxPlayers'], 1), economy: '${j['economy'] ?? 'free'}', mechanic: '${j['mechanic'] ?? 'skill'}',
        entryOptions: _strs(j['entryOptions']), houseFeeBps: _int(j['houseFeeBps']),
        spendMin: '${_map(j['spendRange'])?['min'] ?? ''}', spendMax: '${_map(j['spendRange'])?['max'] ?? ''}',
        payoutBps: j['payoutBps'] is List ? [for (final x in j['payoutBps'] as List) _int(x)] : const [10000],
        featured: j['featured'] == true, favorite: j['favorite'] == true, version: _int(j['version']),
        maintenance: j['maintenance'] == true, maintenanceNote: '${j['maintenanceNote'] ?? ''}', caps: GcCaps.fromJson(_map(j['capabilities'])),
      );

  bool get isRoomEngine => providerKind == 'internal_room';
  bool get paid => economy != 'free';

  /// Sonucu sağlayıcının belirlediği tur (slot, fishing benzeri): harcama ve kazanç oyun içinde, TR Live Coin geçidinden.
  bool get outcome => economy == 'outcome';
  bool get canRoom => playModes.contains('room');
  bool get canLobby => playModes.contains('lobby');
  bool get canSolo => playModes.contains('solo');

  /// Masasız oyun (King, Kedi): dokununca doğrudan açılır; odada alttan pencere, oda dışında tam ekran. Masa ve
  /// giriş seçimi yoktur; Coin'i oyun içindeki tura katılınca TR Live sunucusu düşer (oyun sunucusunun imzalı talebiyle).
  bool get canDirect => playModes.contains('direct');

  /// Etkinlikler sistemindeki oyun (Kedi Çarkı vb.): Game Center yalnız giriş kapısıdır; Coin ve sonuç etkinlik sistemindedir.
  bool get isActivity => providerKind == 'activity';

  /// Uygulamanın ana Game Center ekranından başlatılabilir mi (oda oyunları yalnız odadan başlar).
  bool get startableOutsideRoom => canLobby || canSolo || canDirect;
}

class GcPlayer {
  final String userId;
  final String name;
  final String avatar;
  final int seat;
  final int? rank;
  final String payout;

  /// Lobide "Hazırım" demiş mi (masa sahibi her zaman hazır sayılır).
  final bool ready;
  final bool host;
  const GcPlayer({required this.userId, required this.name, this.avatar = '', this.seat = 0, this.rank, this.payout = '0', this.ready = false, this.host = false});
  factory GcPlayer.fromJson(Map<String, dynamic> j) {
    final u = _map(j['user']) ?? const {};
    return GcPlayer(
      userId: '${u['id'] ?? ''}', name: '${u['displayName'] ?? ''}', avatar: '${u['avatarUrl'] ?? ''}', seat: _int(j['seat']),
      rank: j['rank'] == null ? null : _int(j['rank']), payout: '${j['payout'] ?? '0'}', ready: j['ready'] == true, host: j['host'] == true,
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
  final bool direct;

  /// Durum sürümü: her değişiklikte sunucu artırır. Eski sürümlü olay yeni durumu ezmez ([gcIsNewer]).
  final int rev;

  /// Sunucu geri sayımı: bu anda sunucu oyunu başlatır. Kalan süre cihaz saatinden değil [serverTime] farkından hesaplanır.
  final DateTime? startsAt;
  final DateTime? serverTime;
  final int readyCount;
  final bool allReady;
  final int pendingInvites;
  final GcCaps caps;

  const GcSession({
    required this.id, required this.mode, this.roomId, this.hostId = '', required this.status, this.gameId = '', this.gameTitle = '',
    this.gameIcon = '', this.engine = '', this.providerKind = '', this.economy = 'free', this.entryCoins = '0', this.pool = '0',
    this.minPlayers = 1, this.maxPlayers = 1, this.engineRef, this.players = const [], this.cancelReason, this.result, this.me, this.direct = false,
    this.rev = 0, this.startsAt, this.serverTime, this.readyCount = 0, this.allReady = false, this.pendingInvites = 0, this.caps = GcCaps.none,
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
      cancelReason: j['cancelReason']?.toString(), result: _map(j['result']), me: _map(j['me']), direct: j['direct'] == true,
      rev: _int(j['rev']), startsAt: _date(j['startsAt']), serverTime: _date(j['serverTime']), readyCount: _int(j['readyCount']),
      allReady: j['allReady'] == true, pendingInvites: _int(j['pendingInvites']), caps: GcCaps.fromJson(_map(j['capabilities'])),
    );
  }

  /// Geri sayım sürüyor (masa bekliyor ve sunucu başlama anı belirledi).
  bool get countingDown => status == 'waiting' && startsAt != null;
  bool get meReady => me?['ready'] == true;
  bool get kicked => me?['kicked'] == true;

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

  /// Ham kanal mesajının en büyük boyu. Köprünün izinli mesajları birkaç yüz baytı geçmez; sınır, sayfanın
  /// megabaytlık dizeyle belleği şişirmesini ve JSON çözümünü ana iş parçacığında uzatmasını engeller.
  static const maxRawLength = 4096;

  /// Oyun sayfası bu sürede 'ready' demezse açılış başarısız sayılır (yeniden dene ekranı).
  static const readyTimeout = Duration(seconds: 25);

  /// Ham mesajı çözer; boş, aşırı büyük, bozuk ya da nesne olmayan mesaj null döner.
  static Map<String, dynamic>? parse(String raw) {
    if (raw.isEmpty || raw.length > maxRawLength) return null;
    try {
      final d = jsonDecode(raw);
      if (d is Map) return Map<String, dynamic>.from(d);
    } catch (_) {}
    return null;
  }

  /// Mesaj geçerliyse türünü döner, değilse null.
  static String? accept(Map<String, dynamic>? msg, String nonce) {
    if (msg == null) return null;
    final t = '${msg['type'] ?? ''}';
    if (!allowed.contains(t)) return null;
    if (msg['nonce'] != nonce) return null;
    return t;
  }
}

/// Köprü mesaj hız sınırı (pencere başına). Meşru oyun sayfası saniyede birkaç mesaj gönderir; hatalı ya da kötü
/// niyetli sayfanın aynı mesajı döngüde göndermesi (ör. 'haptic' ile sürekli titreşim, 'progress' ile her karede
/// yeniden çizim) burada kesilir. 'ready', 'close' ve 'error' sınırsızdır: bunlar zaten tek seferlik etkidir ve
/// düşürülmeleri pencerenin kapanmamasına yol açar.
class GcBridgeGate {
  GcBridgeGate({DateTime Function()? clock}) : _now = clock ?? DateTime.now;
  final DateTime Function() _now;

  /// Tür başına iki mesaj arasındaki en kısa süre.
  static const minGap = {'haptic': Duration(milliseconds: 150), 'progress': Duration(milliseconds: 50)};

  /// Bir saniyelik pencerede kabul edilen en çok mesaj (tüm türler).
  static const maxPerSecond = 40;

  final Map<String, DateTime> _last = {};
  DateTime? _windowStart;
  int _inWindow = 0;
  int dropped = 0;

  bool allow(String type) {
    final now = _now();
    if (_windowStart == null || now.difference(_windowStart!) >= const Duration(seconds: 1)) {
      _windowStart = now;
      _inWindow = 0;
    }
    final unlimited = type == 'ready' || type == 'close' || type == 'error';
    if (!unlimited) {
      if (_inWindow >= maxPerSecond) {
        dropped++;
        return false;
      }
      final gap = minGap[type];
      final prev = _last[type];
      if (gap != null && prev != null && now.difference(prev) < gap) {
        dropped++;
        return false;
      }
      _last[type] = now;
    }
    _inWindow++;
    return true;
  }
}

/// Şu an oyun oynanan herkese açık oda (Game Center ana ekranı, `/api/game-center/live`).
class GcLiveRoom {
  final String id;
  final String name;
  final String cover;
  final bool locked;
  final Map<String, dynamic> owner;
  final int memberCount;
  final String engine; // ludo | tek
  final String status; // waiting | playing
  final int players;
  final int maxPlayers;
  const GcLiveRoom({
    required this.id, required this.name, this.cover = '', this.locked = false, this.owner = const {}, this.memberCount = 0,
    this.engine = 'ludo', this.status = 'waiting', this.players = 0, this.maxPlayers = 4,
  });
  factory GcLiveRoom.fromJson(Map<String, dynamic> j) {
    final g = _map(j['game']) ?? const {};
    return GcLiveRoom(
      id: '${j['id']}', name: '${j['name'] ?? ''}', cover: '${j['cover'] ?? ''}', locked: j['locked'] == true,
      owner: _map(j['owner']) ?? const {}, memberCount: _int(j['memberCount']), engine: '${g['engine'] ?? 'ludo'}',
      status: '${g['status'] ?? 'waiting'}', players: _int(g['players']), maxPlayers: _int(g['maxPlayers'], 4),
    );
  }
  bool get waiting => status == 'waiting';
  bool get hasSeat => waiting && players < maxPlayers;
}

class GcLive {
  final List<GcLiveRoom> rooms;
  final Map<String, int> byEngine;
  final Map<String, int> byGame;
  const GcLive({this.rooms = const [], this.byEngine = const {}, this.byGame = const {}});
  static Map<String, int> _counts(dynamic v) => v is Map ? {for (final e in v.entries) '${e.key}': _int(e.value)} : const {};
  factory GcLive.fromJson(Map<String, dynamic> j) {
    final p = _map(j['playing']) ?? const {};
    return GcLive(
      rooms: [for (final r in (j['rooms'] is List ? j['rooms'] as List : const [])) if (r is Map) GcLiveRoom.fromJson(Map<String, dynamic>.from(r))],
      byEngine: _counts(p['byEngine']), byGame: _counts(p['byGame']),
    );
  }

  /// Bu oyunu şu an oynayan kişi sayısı (oda oyunlarında motor türüne göre).
  int playing(GcGame g) => (g.isRoomEngine ? byEngine[g.engine] : byGame[g.id]) ?? 0;
}

/// Uygulamayla gelen kapak (sunucu kapak adresi vermezse): Ludo ve TEK için hazır görsel, diğerleri için null.
String? gcCoverAsset(String engine) => switch (engine) {
      'ludo' => 'assets/images/gc_cover_ludo.webp',
      'tek' => 'assets/images/gc_cover_tek.webp',
      _ => null,
    };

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

/// Gelen oturum görünümü elimizdekinden yeni mi? Gerçek zamanlı olay ile yoklama yanıtı farklı sırayla gelebilir:
/// daha eski sürüm (rev) yeni durumu ezmez. Sunucu sürüm göndermiyorsa (eski sunucu, rev = 0) her zaman kabul edilir.
bool gcIsNewer(GcSession? current, GcSession next) {
  if (current == null || current.id != next.id) return true;
  if (current.rev == 0 || next.rev == 0) return true;
  return next.rev >= current.rev;
}

/// Sunucu saati ile cihaz saati farkı (sunucu − cihaz). Geri sayım cihaz saati yanlış olsa da doğru sayar.
Duration gcClockOffset(GcSession s, DateTime receivedAt) => s.serverTime == null ? Duration.zero : s.serverTime!.difference(receivedAt);

/// Geri sayımda kalan tam saniye (yukarı yuvarlanır; 0'ın altına inmez). Geri sayım yoksa null.
int? gcCountdownLeft(GcSession s, DateTime now, Duration offset) {
  if (!s.countingDown) return null;
  final ms = s.startsAt!.difference(now.add(offset)).inMilliseconds;
  if (ms <= 0) return 0;
  return (ms + 999) ~/ 1000;
}

/// Lobide kime hangi düğme görünür (saf; ekran ve test aynı kuralı kullanır). Sunucu her birini ayrıca denetler.
class GcLobbyActions {
  final bool join;
  final bool ready;
  final bool unready;
  final bool start;
  final bool startNeedsConfirm; // herkes hazır değil: "yine de başlat" onayı
  final bool cancelCountdown;
  final bool invite;
  final bool kick;
  final bool leave;
  final bool openGame;
  const GcLobbyActions({
    this.join = false, this.ready = false, this.unready = false, this.start = false, this.startNeedsConfirm = false, this.cancelCountdown = false,
    this.invite = false, this.kick = false, this.leave = false, this.openGame = false,
  });

  factory GcLobbyActions.of(GcSession s, String? meId) {
    final host = s.isHost(meId);
    final waiting = s.status == 'waiting';
    final counting = s.countingDown;
    final joined = s.joined;
    return GcLobbyActions(
      join: waiting && !counting && !joined && !s.full && !s.kicked,
      ready: waiting && !counting && joined && !host && s.caps.ready && !s.meReady,
      unready: waiting && !counting && joined && !host && s.caps.ready && s.meReady,
      start: waiting && !counting && host && s.mode == 'room' && s.canStart,
      startNeedsConfirm: s.caps.ready && !s.allReady,
      cancelCountdown: counting && host,
      invite: waiting && !counting && joined && s.caps.invite && !s.full,
      kick: waiting && !counting && host && s.caps.kick,
      leave: waiting && joined,
      openGame: s.status == 'playing' && (joined || (s.providerKind == 'internal_room' && s.caps.spectate)),
    );
  }
}

/// Bekleyen masa daveti (`GET /api/game-center/invites`, ya da gerçek zamanlı `gc_invite` olayının `invite` alanı).
class GcInvite {
  final String id;
  final String fromName;
  final String fromAvatar;
  final DateTime? expiresAt;
  final GcSession session;
  const GcInvite({required this.id, required this.session, this.fromName = '', this.fromAvatar = '', this.expiresAt});

  factory GcInvite.fromJson(Map<String, dynamic> j) {
    final from = _map(j['from']) ?? const {};
    return GcInvite(
      id: '${j['id']}', fromName: '${from['displayName'] ?? ''}', fromAvatar: '${from['avatarUrl'] ?? ''}', expiresAt: _date(j['expiresAt']),
      session: GcSession.fromJson(_map(j['session']) ?? const {}),
    );
  }

  /// Gerçek zamanlı olaydan: yeni sunucu `invite` alanını ekler; eski sunucu eklemez → null (yalnız bildirim gösterilir).
  static GcInvite? fromEvent(Map<String, dynamic> e) {
    final inv = _map(e['invite']);
    final s = _map(e['session']);
    if (inv == null || s == null || inv['id'] == null) return null;
    return GcInvite.fromJson({...inv, 'from': e['from'], 'session': s});
  }

  bool expired(DateTime now) => expiresAt != null && !expiresAt!.isAfter(now);
}
