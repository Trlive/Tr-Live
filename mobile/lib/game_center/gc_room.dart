import 'dart:async';
import 'package:flutter/material.dart';
import '../l10n/l10n.dart';
import '../services/api.dart';
import '../services/session.dart';
import '../services/socket_service.dart';
import '../widgets/app_theme.dart';
import '../widgets/common.dart';
import 'game_center_screen.dart';
import 'gc_api.dart';
import 'gc_launcher.dart';
import 'gc_models.dart';

/// Odadaki Game Center: masasız oyunlar (King, Kedi), odanın açık masası (varsa) ve oda yetkilisinin Ludo/TEK masası açması.
///
/// * Oda sesi (LiveKit) bu pencereden ETKİLENMEZ: pencere odanın üstünde açılır, oda bağlantısına dokunulmaz.
/// * Masasız oyunlar dokununca alttan pencerede açılır (eski Etkinlikler gibi); masa ve giriş seçimi yoktur. Coin'i oyun
///   içinde tura katılınca TR Live sunucusu düşer.
/// * Coin'li masa yoktur: oda masası yalnız ücretsiz Ludo/TEK içindir ve masayı yalnız oda sahibi / yardımcı sahip /
///   moderatör açar ([canManage]; sunucu da denetler). Ludo/TEK başlayınca odadaki mevcut oyun penceresi açılır ([onOpenDock]).
Future<void> showRoomGameCenter(
  BuildContext context, {
  required String roomId,
  required bool canManage,
  required void Function(String engine) onOpenDock,
}) {
  return showModalBottomSheet(
    context: context,
    isScrollControlled: true,
    backgroundColor: Pal.surface,
    builder: (_) => _RoomGc(roomId: roomId, canManage: canManage, onOpenDock: onOpenDock),
  );
}

class _RoomGc extends StatefulWidget {
  final String roomId;
  final bool canManage;
  final void Function(String engine) onOpenDock;
  const _RoomGc({required this.roomId, required this.canManage, required this.onOpenDock});

  @override
  State<_RoomGc> createState() => _RoomGcState();
}

class _RoomGcState extends State<_RoomGc> {
  GcSession? _session;
  List<GcGame> _games = const [];
  List<GcGame> _direct = const [];
  List<GcGame> _acts = const [];
  bool _loading = true;
  bool _busy = false;
  String? _error;
  StreamSubscription? _sub;

  @override
  void initState() {
    super.initState();
    _load();
    _sub = SocketService.instance.events.listen((e) {
      if (e['type'] != 'gc_session') return;
      final m = mapOf(e['session']);
      if (m == null || '${m['roomId']}' != widget.roomId) return;
      _reloadSession();
    });
  }

  @override
  void dispose() {
    _sub?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final c = await GcApi.catalog();
      final s = await GcApi.roomSession(widget.roomId);
      List<GcGame> acts = const [];
      try {
        acts = await GcApi.activities();
      } catch (_) {/* etkinlik izni yok ya da alınamadı: liste boş */}
      if (!mounted) return;
      setState(() {
        _acts = acts;
        _games = [for (final g in c.games) if (g.canRoom && !g.paid) g];
        _direct = [for (final g in c.games) if (g.canDirect) g];
        _session = s;
        _loading = false;
        _error = null;
      });
    } catch (e) {
      if (mounted) setState(() {
        _loading = false;
        _error = e is ApiException ? e.message : '$e';
      });
    }
  }

  Future<void> _reloadSession() async {
    try {
      final s = await GcApi.roomSession(widget.roomId);
      if (mounted) setState(() => _session = s);
    } catch (_) {}
  }

  Future<void> _act(Future<GcSession> Function() f) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final s = await f();
      unawaited(Session.refresh().catchError((Object _) {}));
      if (mounted) setState(() => _session = s.open ? s : null);
      await _reloadSession();
    } on ApiException catch (e) {
      if (mounted) toast(context, e.message, error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<bool> _confirmEntry(GcSession s) async {
    if (s.economy == 'free') return true;
    return confirm(
      context,
      tx('Bu masaya katılınca bakiyenden {c} Coin düşülecek. Oyun başlamadan çıkarsan ya da masa iptal olursa iade edilir.', {'c': gcCoins(s.entryCoins)}),
      action: tx('Katıl'),
    );
  }

  Future<void> _join(GcSession s) async {
    if (!await _confirmEntry(s)) return;
    await _act(() => GcApi.join(s.id));
  }

  Future<void> _open(GcSession s) async {
    try {
      final l = await GcApi.launch(s.id);
      if (!mounted) return;
      if (l.kind == 'room') {
        Navigator.of(context).pop();
        widget.onOpenDock(l.engine ?? s.engine);
        return;
      }
      await openGcLauncher(context, s, l, inRoom: true);
      await _reloadSession();
    } on ApiException catch (e) {
      if (mounted) toast(context, e.message, error: true);
    }
  }

  /// Yeni masa (yalnız ücretsiz Ludo/TEK; Coin'li masa yoktur).
  Future<void> _newTable(GcGame g) async {
    final ok = await confirm(context, '${g.title} · ${tx('{a}-{b} oyuncu', {'a': g.minPlayers, 'b': g.maxPlayers})}', action: tx('Masa aç'));
    if (!ok) return;
    await _act(() => GcApi.roomTable(g.id, widget.roomId, null));
  }

  /// Masasız oyun: odanın üstünde alttan pencerede açılır (oda sesi sürer). Kapanınca bu listeye dönülür.
  Future<void> _openDirect(GcGame g) => g.isActivity ? openGcActivity(context, g, roomId: widget.roomId) : openGcDirect(context, g, inRoom: true);

  Widget _directList() => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text(tx('Oyunlar'), style: const TextStyle(color: Pal.text, fontWeight: FontWeight.w700)),
        const SizedBox(height: 4),
        for (final g in [..._direct, ..._acts])
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: ClipRRect(
              borderRadius: BorderRadius.circular(10),
              child: g.icon.startsWith('https://')
                  ? NetImg(g.icon, width: 40, height: 40, fit: BoxFit.cover)
                  : Container(width: 40, height: 40, color: Pal.surfaceHi, child: const Icon(Icons.sports_esports, color: Pal.cyan)),
            ),
            title: Text(g.title, style: const TextStyle(color: Pal.text, fontWeight: FontWeight.w700)),
            subtitle: g.subtitle.isEmpty ? null : Text(g.subtitle, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Pal.textDim, fontSize: 12)),
            trailing: FilledButton(onPressed: () => _openDirect(g), child: Text(tx('Oyna'))),
            onTap: () => _openDirect(g),
          ),
        const SizedBox(height: 12),
      ]);

  Widget _sessionBlock(GcSession s) {
    final me = Session.id;
    final host = s.isHost(me);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(s.gameTitle, style: const TextStyle(color: Pal.text, fontSize: 16, fontWeight: FontWeight.w800)),
      const SizedBox(height: 8),
      GcSessionCard(session: s),
      const SizedBox(height: 10),
      Wrap(spacing: 8, runSpacing: 8, children: [
        if (s.status == 'waiting' && !s.joined && !s.full)
          FilledButton(onPressed: _busy ? null : () => _join(s), child: Text(s.economy == 'free' ? tx('Katıl') : tx('{c} Coin ile katıl', {'c': gcCoins(s.entryCoins)}))),
        if (s.status == 'waiting' && host)
          FilledButton(onPressed: _busy || !s.canStart ? null : () => _act(() => GcApi.start(s.id)), child: Text(tx('Başlat'))),
        if (s.status == 'waiting' && s.joined)
          OutlinedButton(
            onPressed: _busy ? null : () => _act(() => GcApi.leave(s.id)),
            child: Text(host ? tx('Masayı kapat (girişler iade)') : tx('Masadan çık (giriş iade)')),
          ),
        if (s.status == 'playing' && s.joined) FilledButton(onPressed: () => _open(s), child: Text(tx('Oyunu aç'))),
        if (s.status == 'playing' && !s.joined && s.providerKind == 'internal_room')
          OutlinedButton(onPressed: () => _open(s), child: Text(tx('İzle'))),
      ]),
    ]);
  }

  @override
  Widget build(BuildContext context) {
    final s = _session;
    return SafeArea(
      child: ConstrainedBox(
        constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * 0.8),
        child: ListView(shrinkWrap: true, padding: const EdgeInsets.all(16), children: [
          Row(children: [
            const Icon(Icons.sports_esports, color: Pal.cyan),
            const SizedBox(width: 8),
            Expanded(child: Text(tx('Game Center'), style: const TextStyle(color: Pal.text, fontSize: 17, fontWeight: FontWeight.w800))),
            IconButton(icon: const Icon(Icons.close, color: Pal.textDim), onPressed: () => Navigator.pop(context)),
          ]),
          Text(tx('Oyun sırasında oda sesi devam eder.'), style: const TextStyle(color: Pal.textDim, fontSize: 12)),
          const SizedBox(height: 12),
          if (_loading)
            const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator()))
          else if (_error != null)
            LoadError(message: _error!, onRetry: () {
              setState(() => _loading = true);
              _load();
            })
          else ...[
            if (_direct.isNotEmpty || _acts.isNotEmpty) _directList(),
            if (s != null) _sessionBlock(s),
            if (s == null && widget.canManage) ...[
              if (_games.isNotEmpty) ...[
                Text(tx('Masa aç'), style: const TextStyle(color: Pal.text, fontWeight: FontWeight.w700)),
                const SizedBox(height: 8),
              ],
              if (_games.isEmpty && _direct.isEmpty && _acts.isEmpty) Text(tx('Odada oynanabilecek oyun yok.'), style: const TextStyle(color: Pal.textDim)),
              for (final g in _games)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: const Icon(Icons.casino_outlined, color: Pal.cyan),
                  title: Text(g.title, style: const TextStyle(color: Pal.text)),
                  subtitle: Text(tx('{a}-{b} oyuncu', {'a': g.minPlayers, 'b': g.maxPlayers}), style: const TextStyle(color: Pal.textDim, fontSize: 12)),
                  trailing: const Icon(Icons.chevron_right, color: Pal.textDim),
                  onTap: _busy ? null : () => _newTable(g),
                ),
            ],
            if (s == null && !widget.canManage && _games.isNotEmpty)
              Text(tx('Şu an açık masa yok. Masayı oda yetkilileri açar.'), style: const TextStyle(color: Pal.textDim)),
          ],
        ]),
      ),
    );
  }
}
