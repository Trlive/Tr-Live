import 'dart:async';
import 'package:flutter/material.dart';
import '../l10n/l10n.dart';
import '../services/api.dart';
import '../services/session.dart';
import '../services/socket_service.dart';
import '../widgets/app_theme.dart';
import '../widgets/common.dart';
import '../screens/home_screen.dart' show openRoom, createOwnRoom;
import '../screens/misc_screens.dart' show WalletScreen;
import '../services/room_dock.dart' show RoomRequest;
import 'gc_api.dart';
import 'gc_detail.dart';
import 'gc_home.dart';
import 'gc_launcher.dart';
import 'gc_models.dart';

/// Game Center ana ekranı: profil + Coin, vitrin, "Arkadaşlarınla oyna", oyun kapakları ve şu an oyun oynanan odalar.
/// Bayrak ('game_center') kapalıysa bu ekrana giriş hiç gösterilmez. Görsel parçalar `gc_home.dart` içindedir.
class GameCenterScreen extends StatefulWidget {
  const GameCenterScreen({super.key});

  @override
  State<GameCenterScreen> createState() => _GameCenterScreenState();
}

class _GameCenterScreenState extends State<GameCenterScreen> {
  String _cat = '';
  Future<({List<GcCategory> categories, List<GcGame> games, List<String> recent})>? _f;
  GcLive _live = const GcLive();
  List<GcGame> _acts = const [];

  @override
  void initState() {
    super.initState();
    _f = GcApi.catalog();
    _loadActs();
    _loadLive();
    _refreshMe();
  }

  /// Canlı odalar ek bilgidir: alınamazsa ekran yine açılır (boş liste).
  Future<void> _loadLive() async {
    try {
      final l = await GcApi.live();
      if (mounted) setState(() => _live = l);
    } catch (_) {}
  }

  /// Etkinlik oyunları ek bilgidir: izin yoksa ya da alınamazsa liste boş kalır, ekran açılır.
  Future<void> _loadActs() async {
    try {
      final a = await GcApi.activities();
      if (mounted) setState(() => _acts = a);
    } catch (_) {}
  }

  Future<void> _reload() async {
    setState(() => _f = GcApi.catalog(force: true));
    await Future.wait([_f!, _loadLive(), _loadActs()]);
  }

  void _push(Widget page) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => page));

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: GcPal.bottom,
      body: FutureBuilder(
        future: _f,
        builder: (context, snap) {
          if (snap.hasError) return SafeArea(child: ListView(children: [const BackButton(color: Colors.white), LoadError(message: '${snap.error}', onRetry: _reload)]));
          final d = snap.data;
          if (d == null) return const Center(child: CircularProgressIndicator());
          return ValueListenableBuilder(
            valueListenable: Session.me,
            builder: (context, me, _) => GcHomeView(
              user: me,
              coins: Session.coins,
              categories: d.categories,
              games: [...d.games.where((g) => g.startableOutsideRoom || g.canRoom), ..._acts],
              live: _live,
              category: _cat,
              onCategory: (c) => setState(() => _cat = c),
              onGame: _open,
              onRoom: (r) => openRoom(context, RoomRequest(roomId: r.id, name: r.name, locked: r.locked)),
              onBack: () => Navigator.of(context).maybePop(),
              onTopUp: () => _push(const WalletScreen()),
              onFriends: () => createOwnRoom(context, 'audio'),
              onRanking: () => _push(Scaffold(backgroundColor: Pal.bg, appBar: AppBar(backgroundColor: Pal.bg, title: Text(tx('Sıralama'))), body: const GcLeaderboardView())),
              onHistory: () => _push(Scaffold(backgroundColor: Pal.bg, appBar: AppBar(backgroundColor: Pal.bg, title: Text(tx('Geçmiş'))), body: const GcHistoryView())),
              onRefresh: _reload,
            ),
          );
        },
      ),
    );
  }

  /// Masasız oyun dokununca doğrudan tam ekran açılır; diğerleri (Ludo/TEK) ayrıntı sayfasına gider.
  void _open(GcGame g) => g.isActivity ? openGcActivity(context, g) : g.canDirect ? openGcDirect(context, g, inRoom: false) : showGcGameDetail(context, g, live: _live, onChanged: () => setState(() => _f = GcApi.catalog(force: true)));
}

/// Bakiye gösterimini tazeler (hata yutulur; bir sonraki açılışta zaten tazelenir).
void _refreshMe() => unawaited(Session.refresh().catchError((Object _) {}));

Widget _icon(String url, double size) => url.startsWith('https://')
    ? NetImg(url, width: size, height: size, fit: BoxFit.cover)
    : Container(width: size, height: size, color: Pal.surfaceHi, child: Icon(Icons.sports_esports, color: Pal.cyan, size: size * 0.5));

/// Oyun ayrıntısı (tam sayfa): mod kartları, giriş seçimi, Coin onayı, odada oynananlar ve "Oyna".
Future<void> showGcGameDetail(BuildContext context, GcGame g, {VoidCallback? onChanged, GcLive live = const GcLive()}) {
  return Navigator.of(context).push(MaterialPageRoute(builder: (_) => GcGameDetailScreen(game: g, live: live, onChanged: onChanged)));
}

class GcGameDetailScreen extends StatefulWidget {
  final GcGame game;
  final GcLive live;
  final VoidCallback? onChanged;
  const GcGameDetailScreen({super.key, required this.game, this.live = const GcLive(), this.onChanged});

  @override
  State<GcGameDetailScreen> createState() => _GcGameDetailScreenState();
}

class _GcGameDetailScreenState extends State<GcGameDetailScreen> {
  late String? _entry = widget.game.entryOptions.isEmpty ? null : widget.game.entryOptions.first;
  late bool _fav = widget.game.favorite;
  late String _mode = () {
    final m = GcDetailView.modesOf(widget.game);
    return m.isEmpty ? 'room' : m.first;
  }();
  bool _busy = false;

  GcGame get g => widget.game;

  /// Coin'li oyunda açık onay: tutar, ödül/iade kuralı. Onaysız hiçbir istek gitmez.
  Future<bool> _confirmCoins() async {
    if (!g.paid || _entry == null) return true;
    final rule = g.economy == 'pool'
        ? tx('Girişler havuzda toplanır. Sonuç sunucu tarafından doğrulanır; birinci yaklaşık {p} Coin alır. Oyun başlamadan çıkarsan ya da oyun iptal olursa girişin iade edilir.', {'p': gcCoins(gcTopPrize(g, _entry!))})
        : tx('Bu bir katılım ücretidir; Coin ödülü yoktur. Oyun başlamadan iptal olursa iade edilir.');
    return confirm(context, '${tx('Bakiyenden {c} Coin düşülecek.', {'c': gcCoins(_entry!)})}\n\n$rule', action: tx('Onayla ve oyna'));
  }

  Future<void> _play() async {
    if (_busy) return;
    // Oda oyunu: kendi odanı aç; masa odadaki Ludo/TEK simgesinden kurulur (Coin hareketi yok).
    if (_mode == 'room') {
      await createOwnRoom(context, 'audio');
      return;
    }
    if (!await _confirmCoins()) return;
    setState(() => _busy = true);
    try {
      final s = _mode == 'solo' ? await GcApi.solo(g.id, _entry) : await GcApi.match(g.id, _entry);
      _refreshMe();
      if (!mounted) return;
      await Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => GcLobbyScreen(sessionId: s.id, initial: s)));
    } on ApiException catch (e) {
      if (mounted) toast(context, e.message, error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _toggleFav() async {
    final next = !_fav;
    setState(() => _fav = next);
    try {
      await GcApi.favorite(g.id, next);
      widget.onChanged?.call();
    } catch (_) {
      if (mounted) setState(() => _fav = !next);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: GcPal.bottom,
      body: ValueListenableBuilder(
        valueListenable: Session.me,
        builder: (context, me, child) => GcDetailView(
          game: g,
          mode: _mode,
          entry: _entry,
          coins: Session.coins,
          favorite: _fav,
          busy: _busy,
          playing: widget.live.playing(g),
          rooms: [for (final r in widget.live.rooms) if (r.engine == g.engine) r],
          onMode: (m) => setState(() => _mode = m),
          onEntry: (e) => setState(() => _entry = e),
          onPlay: _play,
          onBack: () => Navigator.of(context).maybePop(),
          onFavorite: _toggleFav,
          onRoom: (r) => openRoom(context, RoomRequest(roomId: r.id, name: r.name, locked: r.locked)),
        ),
      ),
    );
  }
}

/// Bekleme / oyun durumu ekranı (lobi ve tek kişilik). Gerçek zamanlı 'gc_session' olayıyla güncellenir;
/// oyun başlayınca başlatıcı açılır. Bağlantı koparsa 4 sn'de bir sunucudan durum okunur.
class GcLobbyScreen extends StatefulWidget {
  final String sessionId;
  final GcSession? initial;
  const GcLobbyScreen({super.key, required this.sessionId, this.initial});

  @override
  State<GcLobbyScreen> createState() => _GcLobbyScreenState();
}

class _GcLobbyScreenState extends State<GcLobbyScreen> {
  GcSession? _s;
  StreamSubscription? _sub;
  Timer? _poll;
  bool _launched = false;

  @override
  void initState() {
    super.initState();
    _s = widget.initial;
    _sub = SocketService.instance.events.listen((e) {
      if (e['type'] != 'gc_session') return;
      final m = mapOf(e['session']);
      if (m == null || m['id'] != widget.sessionId) return;
      _refresh(); // olay herkese aynı görünümü taşır; "me" alanı için kişisel görünüm alınır
    });
    _poll = Timer.periodic(const Duration(seconds: 4), (_) => _refresh());
    _maybeLaunch();
  }

  @override
  void dispose() {
    _sub?.cancel();
    _poll?.cancel();
    super.dispose();
  }

  Future<void> _refresh() async {
    try {
      final s = await GcApi.get(widget.sessionId);
      if (!mounted) return;
      setState(() => _s = s);
      _maybeLaunch();
    } catch (_) {}
  }

  Future<void> _maybeLaunch() async {
    final s = _s;
    if (s == null || _launched || s.status != 'playing' || !s.joined || s.providerKind == 'internal_room') return;
    _launched = true;
    try {
      final l = await GcApi.launch(s.id);
      if (!mounted) return;
      await openGcLauncher(context, s, l, inRoom: false);
      _refreshMe();
      await _refresh();
    } on ApiException catch (e) {
      _launched = false;
      if (mounted) toast(context, e.message, error: true);
    }
  }

  Future<void> _leave() async {
    final s = _s;
    if (s != null && s.status == 'waiting') {
      try {
        await GcApi.leave(s.id);
        _refreshMe();
      } catch (_) {}
    }
    if (mounted) Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final s = _s;
    return Scaffold(
      backgroundColor: Pal.bg,
      appBar: AppBar(backgroundColor: Pal.bg, title: Text(s?.gameTitle ?? tx('Oyun'))),
      body: s == null
          ? const Center(child: CircularProgressIndicator())
          : ListView(padding: const EdgeInsets.all(16), children: [
              GcSessionCard(session: s),
              const SizedBox(height: 16),
              if (s.status == 'waiting')
                OutlinedButton(onPressed: _leave, child: Text(s.economy == 'free' ? tx('Masadan çık') : tx('Masadan çık (giriş iade edilir)'))),
              if (s.status == 'playing' && s.providerKind != 'internal_room')
                FilledButton(onPressed: () { _launched = false; _maybeLaunch(); }, child: Text(tx('Oyuna dön'))),
              if (!s.open) FilledButton(onPressed: () => Navigator.of(context).pop(), child: Text(tx('Tamam'))),
            ]),
    );
  }
}

/// Oturum özeti: durum, oyuncular, havuz, sonuç (oda içinde ve lobide aynı kart).
class GcSessionCard extends StatelessWidget {
  final GcSession session;
  const GcSessionCard({super.key, required this.session});

  String _status(GcSession s) => switch (s.status) {
        'waiting' => tx('Oyuncular bekleniyor ({n}/{m})', {'n': s.players.length, 'm': s.maxPlayers}),
        'playing' => tx('Oyun sürüyor'),
        'settling' => tx('Sonuç doğrulanıyor'),
        'finished' => tx('Oyun bitti'),
        'cancelled' => tx('Oyun iptal edildi; girişler iade edildi'),
        _ => s.status,
      };

  @override
  Widget build(BuildContext context) {
    final s = session;
    final pays = s.payouts;
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(color: Pal.surface, borderRadius: BorderRadius.circular(16), border: Border.all(color: Pal.outline)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(_status(s), style: const TextStyle(color: Pal.text, fontWeight: FontWeight.w700)),
        if (s.economy != 'free') ...[
          const SizedBox(height: 4),
          Text(
            s.economy == 'pool'
                ? '${tx('Giriş')}: ${gcCoins(s.entryCoins)} · ${tx('Havuz')}: ${gcCoins(s.pool)} Coin'
                : '${tx('Giriş')}: ${gcCoins(s.entryCoins)} Coin',
            style: const TextStyle(color: Pal.gold, fontSize: 12),
          ),
        ],
        const SizedBox(height: 10),
        Wrap(spacing: 10, runSpacing: 8, children: [
          for (final p in s.players)
            Column(mainAxisSize: MainAxisSize.min, children: [
              CircleAvatar(
                radius: 20,
                backgroundColor: Pal.surfaceHi,
                backgroundImage: p.avatar.startsWith('https://') ? NetImage(p.avatar) : null,
                child: p.avatar.startsWith('https://') ? null : const Icon(Icons.person, color: Pal.textDim),
              ),
              SizedBox(width: 60, child: Text(p.name, maxLines: 1, overflow: TextOverflow.ellipsis, textAlign: TextAlign.center, style: const TextStyle(color: Pal.textDim, fontSize: 11))),
              if (p.rank != null) Text('#${p.rank}', style: const TextStyle(color: Pal.gold, fontSize: 11, fontWeight: FontWeight.w700)),
            ]),
        ]),
        if (pays.isNotEmpty) ...[
          const Divider(color: Pal.outline),
          for (final p in pays)
            Text('#${p.rank} ${p.name}: +${gcCoins(p.amount)} Coin', style: const TextStyle(color: Pal.gold)),
        ],
      ]),
    );
  }
}

class GcHistoryView extends StatefulWidget {
  const GcHistoryView({super.key});

  @override
  State<GcHistoryView> createState() => _GcHistoryViewState();
}

class _GcHistoryViewState extends State<GcHistoryView> {
  late Future<List<Map<String, dynamic>>> _f = GcApi.history();

  @override
  Widget build(BuildContext context) {
    return FutureBuilder(
      future: _f,
      builder: (context, snap) {
        if (snap.hasError) return LoadError(message: '${snap.error}', onRetry: () => setState(() => _f = GcApi.history()));
        final items = snap.data;
        if (items == null) return const Center(child: CircularProgressIndicator());
        if (items.isEmpty) return EmptyState(icon: Icons.history, text: tx('Henüz oyun oynamadın.'));
        return ListView.separated(
          itemCount: items.length,
          separatorBuilder: (ctx, i) => const Divider(height: 1, color: Pal.outline),
          itemBuilder: (_, i) {
            final x = items[i];
            final game = mapOf(x['game']) ?? const {};
            final net = '${x['net'] ?? '0'}';
            final st = '${x['status']}';
            return ListTile(
              leading: ClipRRect(borderRadius: BorderRadius.circular(10), child: _icon('${game['icon'] ?? ''}', 40)),
              title: Text('${game['title'] ?? ''}', style: const TextStyle(color: Pal.text)),
              subtitle: Text(
                st == 'cancelled' ? tx('İptal (iade)') : x['rank'] != null ? '${tx('Sıra')}: #${x['rank']}' : st == 'finished' ? tx('Bitti') : tx('Sürüyor'),
                style: const TextStyle(color: Pal.textDim, fontSize: 12),
              ),
              trailing: net == '0'
                  ? null
                  : Text('${net.startsWith('-') ? '' : '+'}${gcCoins(net)}', style: TextStyle(color: net.startsWith('-') ? Pal.red : Pal.green, fontWeight: FontWeight.w700)),
            );
          },
        );
      },
    );
  }
}

class GcLeaderboardView extends StatefulWidget {
  const GcLeaderboardView({super.key});

  @override
  State<GcLeaderboardView> createState() => _GcLeaderboardViewState();
}

class _GcLeaderboardViewState extends State<GcLeaderboardView> {
  late var _f = GcApi.leaderboard();

  @override
  Widget build(BuildContext context) {
    return FutureBuilder(
      future: _f,
      builder: (context, snap) {
        if (snap.hasError) return LoadError(message: '${snap.error}', onRetry: () => setState(() => _f = GcApi.leaderboard()));
        final d = snap.data;
        if (d == null) return const Center(child: CircularProgressIndicator());
        if (d.rows.isEmpty) return EmptyState(icon: Icons.emoji_events, text: tx('Sıralama henüz oluşmadı.'));
        return ListView(children: [
          Padding(
            padding: const EdgeInsets.all(12),
            child: Text(tx('Son 30 gün · yalnız sunucunun doğruladığı sonuçlar'), style: const TextStyle(color: Pal.textDim, fontSize: 12)),
          ),
          for (final r in d.rows)
            ListTile(
              leading: Text('#${r['place']}', style: const TextStyle(color: Pal.gold, fontWeight: FontWeight.w800)),
              title: Text('${mapOf(r['user'])?['displayName'] ?? ''}', style: const TextStyle(color: Pal.text)),
              trailing: Text(tx('{w} galibiyet · {p} oyun', {'w': r['wins'], 'p': r['played']}), style: const TextStyle(color: Pal.textDim, fontSize: 12)),
            ),
        ]);
      },
    );
  }
}
