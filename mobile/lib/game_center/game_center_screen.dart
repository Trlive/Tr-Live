import 'dart:async';
import 'package:flutter/material.dart';
import '../l10n/l10n.dart';
import '../services/api.dart';
import '../services/error_log.dart';
import '../services/session.dart';
import '../services/socket_service.dart';
import '../widgets/app_theme.dart';
import '../widgets/common.dart';
import '../widgets/external_webview.dart';
import '../widgets/net_image.dart';
import 'gc_api.dart';
import 'gc_launcher.dart';
import 'gc_models.dart';

/// Game Center ana ekranı: kategoriler, öne çıkanlar, son oynananlar, oyun listesi; geçmiş ve sıralama sekmeleri.
/// Bayrak ('game_center') kapalıysa bu ekrana giriş hiç gösterilmez.
class GameCenterScreen extends StatefulWidget {
  const GameCenterScreen({super.key});

  @override
  State<GameCenterScreen> createState() => _GameCenterScreenState();
}

class _GameCenterScreenState extends State<GameCenterScreen> {
  String _cat = '';
  Future<({List<GcCategory> categories, List<GcGame> games, List<String> recent})>? _f;
  Future<List<Map<String, dynamic>>>? _acts;

  @override
  void initState() {
    super.initState();
    _f = GcApi.catalog();
    _acts = _loadActivities();
  }

  Future<List<Map<String, dynamic>>> _loadActivities() => GcApi.activities().catchError((Object e) {
        ErrorLog.add('Game Center · etkinlik oyunları', e);
        return <Map<String, dynamic>>[];
      });

  Future<void> _reload() async {
    setState(() {
      _f = GcApi.catalog(force: true);
      _acts = _loadActivities();
    });
    await _f;
  }

  @override
  Widget build(BuildContext context) {
    return DefaultTabController(
      length: 3,
      child: Scaffold(
        backgroundColor: Pal.bg,
        appBar: AppBar(
          backgroundColor: Pal.bg,
          title: Text(tx('Game Center')),
          bottom: TabBar(tabs: [Tab(text: tx('Oyunlar')), Tab(text: tx('Geçmiş')), Tab(text: tx('Sıralama'))]),
        ),
        body: TabBarView(children: [
          RefreshIndicator(onRefresh: _reload, child: _catalog()),
          const GcHistoryView(),
          const GcLeaderboardView(),
        ]),
      ),
    );
  }

  Widget _catalog() {
    return FutureBuilder(
      future: _f,
      builder: (context, snap) {
        if (snap.hasError) return ListView(children: [LoadError(message: '${snap.error}', onRetry: _reload)]);
        final d = snap.data;
        if (d == null) return const Center(child: CircularProgressIndicator());
        final games = d.games.where((g) => g.startableOutsideRoom || g.canRoom).toList();
        if (games.isEmpty) return ListView(padding: const EdgeInsets.all(12), children: [_activities(), EmptyState(icon: Icons.sports_esports, text: tx('Şu an oyun yok.'))]);
        final shown = _cat.isEmpty ? games : games.where((g) => g.category == _cat).toList();
        final recent = [for (final id in d.recent) ...games.where((g) => g.id == id)];
        return ListView(padding: const EdgeInsets.all(12), children: [
          SizedBox(
            height: 38,
            child: ListView(scrollDirection: Axis.horizontal, children: [
              _chip('', tx('Hepsi')),
              for (final c in d.categories) _chip(c.id, c.name),
            ]),
          ),
          if (_cat.isEmpty && recent.isNotEmpty) ...[
            const SizedBox(height: 12),
            Text(tx('Son oynananlar'), style: const TextStyle(color: Pal.text, fontWeight: FontWeight.w700)),
            const SizedBox(height: 8),
            SizedBox(
              height: 92,
              child: ListView(scrollDirection: Axis.horizontal, children: [for (final g in recent) _mini(g)]),
            ),
          ],
          _activities(),
          const SizedBox(height: 12),
          GridView.count(
            crossAxisCount: 2,
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            mainAxisSpacing: 10,
            crossAxisSpacing: 10,
            childAspectRatio: 0.82,
            children: [for (final g in shown) GcGameCard(game: g, onTap: () => _open(g))],
          ),
        ]);
      },
    );
  }

  /// Yönetimin bağladığı WebView oyunları (Etkinlikler): kendi hesabı ve Coin işlemi mevcut etkinlik servisindedir.
  Widget _activities() => FutureBuilder<List<Map<String, dynamic>>>(
        future: _acts,
        builder: (context, snap) {
          final items = snap.data ?? const <Map<String, dynamic>>[];
          if (items.isEmpty) return const SizedBox.shrink();
          return Padding(
            padding: const EdgeInsets.only(top: 12),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(tx('Etkinlik oyunları'), style: const TextStyle(color: Pal.text, fontWeight: FontWeight.w700)),
              const SizedBox(height: 8),
              SizedBox(
                height: 92,
                child: ListView(scrollDirection: Axis.horizontal, children: [for (final a in items) _activityTile(a)]),
              ),
            ]),
          );
        },
      );

  Widget _activityTile(Map<String, dynamic> a) {
    final icon = '${a['icon'] ?? ''}';
    final url = Api.absoluteUrl(icon);
    final Widget face = icon.startsWith('https://') || icon.startsWith('/')
        ? (url == null ? const Icon(Icons.sports_esports, color: Pal.gold) : NetImg(url, width: 56, height: 56, fit: BoxFit.cover))
        : Center(child: Text(icon.isEmpty ? '🎮' : icon, style: const TextStyle(fontSize: 28)));
    return GestureDetector(
      onTap: () async {
        await openActivity(context, '${a['id']}');
        _refreshMe();
      },
      child: SizedBox(
        width: 72,
        child: Column(children: [
          ClipRRect(borderRadius: BorderRadius.circular(14), child: Container(width: 56, height: 56, color: Pal.surface, child: face)),
          const SizedBox(height: 4),
          Text('${a['title'] ?? ''}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Pal.textDim, fontSize: 11)),
        ]),
      ),
    );
  }

  Widget _chip(String id, String label) => Padding(
        padding: const EdgeInsets.only(right: 6),
        child: ChoiceChip(label: Text(label), selected: _cat == id, onSelected: (_) => setState(() => _cat = id)),
      );

  Widget _mini(GcGame g) => GestureDetector(
        onTap: () => _open(g),
        child: SizedBox(
          width: 72,
          child: Column(children: [
            ClipRRect(borderRadius: BorderRadius.circular(14), child: _icon(g.icon, 56)),
            const SizedBox(height: 4),
            Text(g.title, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Pal.textDim, fontSize: 11)),
          ]),
        ),
      );

  void _open(GcGame g) => showGcGameDetail(context, g, onChanged: () => setState(() => _f = GcApi.catalog(force: true)));
}

/// Bakiye gösterimini tazeler (hata yutulur; bir sonraki açılışta zaten tazelenir).
void _refreshMe() => unawaited(Session.refresh().catchError((Object _) {}));

Widget _icon(String url, double size) => url.startsWith('https://')
    ? NetImg(url, width: size, height: size, fit: BoxFit.cover)
    : Container(width: size, height: size, color: Pal.surfaceHi, child: Icon(Icons.sports_esports, color: Pal.cyan, size: size * 0.5));

class GcGameCard extends StatelessWidget {
  final GcGame game;
  final VoidCallback onTap;
  const GcGameCard({super.key, required this.game, required this.onTap});

  @override
  Widget build(BuildContext context) {
    final g = game;
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(16),
      child: Ink(
        decoration: BoxDecoration(color: Pal.surface, borderRadius: BorderRadius.circular(16), border: Border.all(color: Pal.outline)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Expanded(
            child: ClipRRect(
              borderRadius: const BorderRadius.vertical(top: Radius.circular(16)),
              child: g.cover.startsWith('https://') ? NetImg(g.cover, fit: BoxFit.cover) : Center(child: _icon(g.icon, 64)),
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(10, 8, 10, 10),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Expanded(child: Text(g.title, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Pal.text, fontWeight: FontWeight.w700))),
                if (g.tags.contains('new')) _tag(tx('Yeni')),
                if (g.tags.contains('popular')) _tag(tx('Popüler')),
              ]),
              const SizedBox(height: 4),
              Text(
                g.paid ? '${tx('Giriş')}: ${gcCoins(g.entryOptions.isEmpty ? '0' : g.entryOptions.first)} Coin' : tx('Ücretsiz'),
                style: TextStyle(color: g.paid ? Pal.gold : Pal.green, fontSize: 12),
              ),
              Text(_modes(g), style: const TextStyle(color: Pal.textDim, fontSize: 11)),
            ]),
          ),
        ]),
      ),
    );
  }

  static Widget _tag(String t) => Container(
        margin: const EdgeInsets.only(left: 4),
        padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
        decoration: BoxDecoration(color: Pal.pink, borderRadius: BorderRadius.circular(6)),
        child: Text(t, style: const TextStyle(color: Pal.onBright, fontSize: 9, fontWeight: FontWeight.w700)),
      );
}

String _modes(GcGame g) => [
      if (g.canRoom) tx('Odada'),
      if (g.canLobby) tx('Eşleşme'),
      if (g.canSolo) tx('Tek kişi'),
    ].join(' · ') + (g.maxPlayers > 1 ? ' · ${g.minPlayers}–${g.maxPlayers} ${tx('oyuncu')}' : '');

/// Oyun ayrıntısı: açıklama, giriş tutarı seçimi, Coin onayı, oynama biçimi.
Future<void> showGcGameDetail(BuildContext context, GcGame g, {VoidCallback? onChanged}) {
  return showModalBottomSheet(
    context: context,
    isScrollControlled: true,
    backgroundColor: Pal.surface,
    builder: (_) => _GcDetail(game: g, onChanged: onChanged),
  );
}

class _GcDetail extends StatefulWidget {
  final GcGame game;
  final VoidCallback? onChanged;
  const _GcDetail({required this.game, this.onChanged});

  @override
  State<_GcDetail> createState() => _GcDetailState();
}

class _GcDetailState extends State<_GcDetail> {
  late String? _entry = widget.game.entryOptions.isEmpty ? null : widget.game.entryOptions.first;
  late bool _fav = widget.game.favorite;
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

  Future<void> _play(String mode) async {
    if (_busy) return;
    if (!await _confirmCoins()) return;
    setState(() => _busy = true);
    try {
      final s = mode == 'solo' ? await GcApi.solo(g.id, _entry) : await GcApi.match(g.id, _entry);
      _refreshMe();
      if (!mounted) return;
      final nav = Navigator.of(context);
      nav.pop();
      await nav.push(MaterialPageRoute(builder: (_) => GcLobbyScreen(sessionId: s.id, initial: s)));
    } on ApiException catch (e) {
      if (mounted) toast(context, e.message, error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 16),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            ClipRRect(borderRadius: BorderRadius.circular(14), child: _icon(g.icon, 56)),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(g.title, style: const TextStyle(color: Pal.text, fontSize: 18, fontWeight: FontWeight.w800)),
                if (g.subtitle.isNotEmpty) Text(g.subtitle, style: const TextStyle(color: Pal.textDim)),
              ]),
            ),
            IconButton(
              tooltip: tx('Favori'),
              icon: Icon(_fav ? Icons.favorite : Icons.favorite_border, color: Pal.pink),
              onPressed: () async {
                final next = !_fav;
                setState(() => _fav = next);
                try {
                  await GcApi.favorite(g.id, next);
                  widget.onChanged?.call();
                } catch (_) {
                  if (mounted) setState(() => _fav = !next);
                }
              },
            ),
          ]),
          if (g.description.isNotEmpty) ...[
            const SizedBox(height: 10),
            Text(g.description, style: const TextStyle(color: Pal.textDim)),
          ],
          const SizedBox(height: 10),
          Text(_modes(g), style: const TextStyle(color: Pal.textDim, fontSize: 12)),
          if (g.paid) ...[
            const SizedBox(height: 12),
            Text(tx('Giriş (Coin)'), style: const TextStyle(color: Pal.text, fontWeight: FontWeight.w700)),
            const SizedBox(height: 6),
            Wrap(spacing: 6, children: [
              for (final e in g.entryOptions)
                ChoiceChip(label: Text(gcCoins(e)), selected: _entry == e, onSelected: (_) => setState(() => _entry = e)),
            ]),
            const SizedBox(height: 4),
            Text('${tx('Bakiyen')}: ${gcCoins(Session.coins)} Coin', style: const TextStyle(color: Pal.gold, fontSize: 12)),
          ],
          const SizedBox(height: 16),
          if (g.isRoomEngine || (!g.startableOutsideRoom && g.canRoom))
            Text(tx('Bu oyun odada oynanır: bir odaya girip İnteraktif Özellikler → Game Center\'dan masa açın.'), style: const TextStyle(color: Pal.textDim))
          else
            Row(children: [
              if (g.canLobby)
                Expanded(child: FilledButton(onPressed: _busy ? null : () => _play('lobby'), child: Text(tx('Eşleş ve oyna')))),
              if (g.canLobby && g.canSolo) const SizedBox(width: 8),
              if (g.canSolo)
                Expanded(child: FilledButton.tonal(onPressed: _busy ? null : () => _play('solo'), child: Text(tx('Tek kişi oyna')))),
            ]),
        ]),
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
      await Navigator.of(context).push(MaterialPageRoute(builder: (_) => GcLauncherScreen(session: s, launch: l)));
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
