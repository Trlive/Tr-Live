import 'dart:async';
import 'package:flutter/material.dart';
import '../l10n/l10n.dart';
import '../services/api.dart';
import '../services/socket_service.dart';
import '../widgets/app_theme.dart';
import '../widgets/common.dart';
import 'gc_api.dart';
import 'gc_home.dart' show GcPal;
import 'gc_models.dart';

/// Ortak oyun lobisi: oda masası (Ludo/TEK ve odada oynanan diğer oyunlar) ve eşleştirme lobisi aynı bileşenleri kullanır.
///
/// * [GcLobbyController] oturumu güncel tutar: gerçek zamanlı `gc_session` olayı + sürümlü yoklama (`?rev=`; değişmediyse
///   sunucu yalnız "değişmedi" der). Uygulama arka plandayken yoklama durur, öne gelince hemen tazelenir. Eski sürümlü
///   yanıt yeni durumu ezmez ([gcIsNewer]).
/// * Geri sayımı SUNUCU yürütür ve başlatır; ekran yalnız kalan süreyi sunucu saatine göre gösterir.
/// * Görsel parçalar ağ isteği yapmaz (yalnız veri + geri çağrı alır); bu yüzden widget testinde sahte veriyle çizilir.
/// * Lobi, oda sesine (LiveKit) DOKUNMAZ: mikrofon/hoparlör/oda bağlantısı bu dosyada hiç kullanılmaz.

/// Masa sahibinin "Başlat"ı: geri sayım süresi (sn). Sunucu en çok 10 sn kabul eder.
const kGcCountdownSec = 3;

class GcLobbyController extends ChangeNotifier with WidgetsBindingObserver {
  final String sessionId;
  final Duration pollEvery;
  GcSession? _s;
  Duration _offset = Duration.zero;
  StreamSubscription? _sub;
  Timer? _poll;
  Timer? _tick;
  bool _busy = false;
  bool _kicked = false;
  bool _disposed = false;
  bool _foreground = true;
  int _dueRefreshes = 0;

  GcLobbyController(this.sessionId, {GcSession? initial, this.pollEvery = const Duration(seconds: 4)}) {
    if (initial != null) _apply(initial, DateTime.now());
  }

  GcSession? get session => _s;
  bool get busy => _busy;

  /// Masa sahibi bu kullanıcıyı masadan çıkardı (gerçek zamanlı `gc_kicked` ya da oturum görünümü).
  bool get kicked => _kicked || (_s?.kicked ?? false) && !(_s?.joined ?? false);

  /// Geri sayımda kalan saniye (yoksa null).
  int? get countdownLeft => _s == null ? null : gcCountdownLeft(_s!, DateTime.now(), _offset);

  void start() {
    WidgetsBinding.instance.addObserver(this);
    _sub = SocketService.instance.events.listen(_onEvent);
    _poll = Timer.periodic(pollEvery, (_) {
      if (_foreground) refresh();
    });
    if (_s == null) refresh();
    _syncTicker();
  }

  void _onEvent(Map<String, dynamic> e) {
    final t = e['type'];
    if (t == 'gc_kicked' && '${e['sessionId']}' == sessionId) {
      _kicked = true;
      _notify();
      return;
    }
    if (t != 'gc_session') return;
    final m = mapOf(e['session']);
    if (m == null || m['id'] != sessionId) return;
    // Olay herkese aynı görünümü taşır ("me" yok): sürüm değiştiyse kişisel görünüm alınır.
    final rev = (m['rev'] as num?)?.toInt() ?? 0;
    if (rev == 0 || _s == null || rev > _s!.rev) refresh();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _foreground = state == AppLifecycleState.resumed;
    if (_foreground) refresh(); // arka plandan dönüşte kaçan olayları telafi et
  }

  void _apply(GcSession next, DateTime receivedAt) {
    if (!gcIsNewer(_s, next)) return;
    _s = next;
    _offset = gcClockOffset(next, receivedAt);
    if (!next.countingDown) _dueRefreshes = 0;
  }

  Future<void> refresh() async {
    try {
      final cur = _s;
      final next = cur == null ? await GcApi.get(sessionId) : await GcApi.getIfChanged(sessionId, cur.rev);
      if (_disposed || next == null) return;
      _apply(next, DateTime.now());
      _syncTicker();
      _notify();
    } catch (_) {/* ağ hatası: bir sonraki yoklamada yeniden denenir */}
  }

  /// Geri sayım sürerken saniyede bir ekranı yeniler; süre dolunca (sunucu başlatırken) kısa aralıkla durumu okur.
  void _syncTicker() {
    final counting = _s?.countingDown ?? false;
    if (!counting) {
      _tick?.cancel();
      _tick = null;
      return;
    }
    _tick ??= Timer.periodic(const Duration(milliseconds: 250), (_) {
      final left = countdownLeft;
      if (left == 0 && _dueRefreshes < 12) {
        _dueRefreshes++;
        refresh();
      }
      _notify();
    });
  }

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  /// Bir işlem çalıştırır; sonucu uygular. Hata [ApiException] olarak çağırana döner (ekran gösterir).
  Future<GcSession?> run(Future<GcSession> Function() f) async {
    if (_busy) return null;
    _busy = true;
    _notify();
    try {
      final s = await f();
      if (_disposed) return s;
      _apply(s, DateTime.now());
      _syncTicker();
      return s;
    } finally {
      _busy = false;
      _notify();
    }
  }

  Future<GcSession?> setReady(bool on) => run(() => GcApi.ready(sessionId, on));
  Future<GcSession?> cancelCountdown() => run(() => GcApi.cancelCountdown(sessionId));
  Future<GcSession?> kick(String userId) => run(() => GcApi.kick(sessionId, userId));
  Future<GcSession?> join() => run(() => GcApi.join(sessionId));
  Future<GcSession?> leave() => run(() => GcApi.leave(sessionId));

  /// Masa sahibi başlatır: oyun destekliyorsa 3 sn sunucu geri sayımı; [force] değilse ve hazır durumu varsa herkes hazır
  /// olmalı (değilse sunucu 409 `not_ready` döner → ekran "yine de başlat" onayı sorar).
  Future<GcSession?> startGame({bool force = false}) {
    final caps = _s?.caps ?? GcCaps.none;
    return run(() => GcApi.start(sessionId, countdownSec: caps.countdown ? kGcCountdownSec : 0, requireReady: caps.ready && !force));
  }

  @override
  void dispose() {
    _disposed = true;
    WidgetsBinding.instance.removeObserver(this);
    _sub?.cancel();
    _poll?.cancel();
    _tick?.cancel();
    super.dispose();
  }
}

/// Başlat akışı (oda paneli ve lobi ekranı aynı): hazır olmayan varsa onay sorar, sonra zorla başlatır.
Future<void> gcStartWithConfirm(BuildContext context, GcLobbyController c) async {
  try {
    await c.startGame();
  } on ApiException catch (e) {
    if (!context.mounted) return;
    if (e.code == 'not_ready') {
      final ok = await confirm(context, tx('Hazır olmayan oyuncular var. Yine de başlatılsın mı?'), action: tx('Yine de başlat'));
      if (!ok || !context.mounted) return;
      try {
        await c.startGame(force: true);
      } on ApiException catch (e2) {
        if (context.mounted) toast(context, e2.message, error: true);
      }
      return;
    }
    toast(context, e.message, error: true);
  }
}

/// Davet seçici: oda masasında odadakiler, lobide arkadaşlar. Masadakiler listede çıkmaz. Seçilenlerin kimlikleri döner.
Future<List<String>?> showGcInvitePicker(BuildContext context, GcSession s) {
  return showModalBottomSheet<List<String>>(
    context: context,
    isScrollControlled: true,
    backgroundColor: GcPal.card,
    builder: (_) => _InvitePicker(session: s),
  );
}

class _InvitePicker extends StatefulWidget {
  final GcSession session;
  const _InvitePicker({required this.session});

  @override
  State<_InvitePicker> createState() => _InvitePickerState();
}

class _InvitePickerState extends State<_InvitePicker> {
  late final Future<List<({String id, String name, String avatar})>> _f = GcApi.inviteCandidates(widget.session);
  final _picked = <String>{};

  @override
  Widget build(BuildContext context) {
    final seated = {for (final p in widget.session.players) p.userId};
    return SafeArea(
      child: ConstrainedBox(
        constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * 0.7),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 14, 8, 4),
            child: Row(children: [
              Expanded(
                child: Text(
                  widget.session.roomId != null ? tx('Odadakileri davet et') : tx('Arkadaşlarını davet et'),
                  style: const TextStyle(color: Colors.white, fontSize: 16, fontWeight: FontWeight.w800),
                ),
              ),
              IconButton(onPressed: () => Navigator.pop(context), icon: const Icon(Icons.close, color: Colors.white54)),
            ]),
          ),
          Flexible(
            child: FutureBuilder(
              future: _f,
              builder: (context, snap) {
                if (snap.hasError) return Padding(padding: const EdgeInsets.all(16), child: Text('${snap.error}', style: const TextStyle(color: Colors.white70)));
                final all = snap.data;
                if (all == null) return const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator()));
                final list = [for (final u in all) if (!seated.contains(u.id) && u.id.isNotEmpty) u];
                if (list.isEmpty) {
                  return Padding(padding: const EdgeInsets.all(24), child: Text(tx('Davet edilecek kimse yok.'), textAlign: TextAlign.center, style: const TextStyle(color: Colors.white60)));
                }
                return ListView(shrinkWrap: true, children: [
                  for (final u in list)
                    CheckboxListTile(
                      value: _picked.contains(u.id),
                      onChanged: (v) => setState(() {
                        if (v == true && _picked.length < 20) {
                          _picked.add(u.id);
                        } else {
                          _picked.remove(u.id);
                        }
                      }),
                      secondary: UserAvatar(user: {'avatarUrl': u.avatar, 'displayName': u.name}, radius: 18),
                      title: Text(u.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white)),
                      activeColor: GcPal.gold,
                      checkColor: Pal.onBright,
                    ),
                ]);
              },
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
            child: FilledButton(
              onPressed: _picked.isEmpty ? null : () => Navigator.pop(context, _picked.toList()),
              child: Text(_picked.isEmpty ? tx('Davet et') : tx('{n} kişiyi davet et', {'n': _picked.length})),
            ),
          ),
        ]),
      ),
    );
  }
}

// ------------------------------------------------------------------ görsel parçalar (ağ isteği yok)

String gcModeLabel(GcSession s) => switch (s.mode) { 'room' => tx('Oda masası'), 'lobby' => tx('Eşleşme'), 'solo' => tx('Tek kişi'), _ => s.mode };

String gcStatusLine(GcSession s) {
  if (s.countingDown) return tx('Oyun başlıyor');
  return switch (s.status) {
    'waiting' => s.caps.ready
        ? tx('Oyuncular bekleniyor ({n}/{m}) · Hazır {r}/{n}', {'n': s.players.length, 'm': s.maxPlayers, 'r': s.readyCount})
        : tx('Oyuncular bekleniyor ({n}/{m})', {'n': s.players.length, 'm': s.maxPlayers}),
    'playing' => tx('Oyun sürüyor'),
    'settling' => tx('Sonuç doğrulanıyor'),
    'finished' => tx('Oyun bitti'),
    'cancelled' => gcCancelText(s.cancelReason),
    _ => s.status,
  };
}

String gcCancelText(String? reason) => switch (reason) {
      'maintenance' => tx('Oyun bakıma alındı; masa kapandı, girişler iade edildi'),
      'host_left' => tx('Masa sahibi ayrıldı; masa kapandı, girişler iade edildi'),
      'room_closed' => tx('Oda kapandı; girişler iade edildi'),
      'timeout' => tx('Süre doldu; girişler iade edildi'),
      _ => tx('Oyun iptal edildi; girişler iade edildi'),
    };

/// Lobi görünümü: başlık, koltuklar (hazır rozeti, masa sahibi tacı, çıkar düğmesi), geri sayım, sonuç ve düğmeler.
class GcLobbyView extends StatelessWidget {
  final GcSession session;
  final String? meId;
  final int? countdownLeft;
  final bool busy;
  final bool compact; // oda paneli içinde (başlık küçük)
  final ValueChanged<bool>? onReady;
  final VoidCallback? onStart;
  final VoidCallback? onCancelCountdown;
  final VoidCallback? onInvite;
  final ValueChanged<GcPlayer>? onKick;
  final VoidCallback? onLeave;
  final VoidCallback? onJoin;
  final VoidCallback? onOpen;

  const GcLobbyView({
    super.key, required this.session, required this.meId, this.countdownLeft, this.busy = false, this.compact = false, this.onReady, this.onStart,
    this.onCancelCountdown, this.onInvite, this.onKick, this.onLeave, this.onJoin, this.onOpen,
  });

  @override
  Widget build(BuildContext context) {
    final s = session;
    final a = GcLobbyActions.of(s, meId);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
      _header(s),
      const SizedBox(height: 12),
      if (countdownLeft != null)
        GcCountdown(seconds: countdownLeft!)
      else
        Text(gcStatusLine(s), textAlign: TextAlign.center, style: const TextStyle(color: Colors.white70, fontSize: 13, fontWeight: FontWeight.w600)),
      const SizedBox(height: 12),
      if (s.status == 'finished') GcResultView(session: s, meId: meId) else _seats(s, a),
      const SizedBox(height: 14),
      _actions(context, s, a),
    ]);
  }

  Widget _header(GcSession s) => Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(color: GcPal.card, borderRadius: BorderRadius.circular(16), border: Border.all(color: GcPal.line)),
        child: Row(children: [
          ClipRRect(
            borderRadius: BorderRadius.circular(12),
            child: s.gameIcon.startsWith('https://')
                ? NetImg(s.gameIcon, width: compact ? 40 : 48, height: compact ? 40 : 48, fit: BoxFit.cover)
                : Container(width: compact ? 40 : 48, height: compact ? 40 : 48, color: GcPal.cardHi, child: const Icon(Icons.sports_esports, color: GcPal.gold)),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
              Text(s.gameTitle, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(color: Colors.white, fontSize: compact ? 15 : 17, fontWeight: FontWeight.w900)),
              const SizedBox(height: 2),
              Text(
                [
                  gcModeLabel(s),
                  if (s.economy == 'pool') '${tx('Giriş')} ${gcCoins(s.entryCoins)} · ${tx('Havuz')} ${gcCoins(s.pool)}',
                  if (s.economy == 'fee') '${tx('Giriş')} ${gcCoins(s.entryCoins)}',
                  if (s.economy == 'free') tx('Ücretsiz'),
                ].join(' · '),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(color: s.economy == 'free' ? Colors.white54 : GcPal.gold, fontSize: 12),
              ),
            ]),
          ),
          if (s.pendingInvites > 0)
            Tooltip(
              message: tx('Bekleyen davet'),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                decoration: BoxDecoration(color: Colors.white.withValues(alpha: 0.08), borderRadius: BorderRadius.circular(12)),
                child: Row(mainAxisSize: MainAxisSize.min, children: [
                  const Icon(Icons.mail_outline_rounded, color: Colors.white70, size: 14),
                  const SizedBox(width: 4),
                  Text('${s.pendingInvites}', style: const TextStyle(color: Colors.white70, fontSize: 12, fontWeight: FontWeight.w700)),
                ]),
              ),
            ),
        ]),
      );

  Widget _seats(GcSession s, GcLobbyActions a) {
    final bySeat = {for (final p in s.players) p.seat: p};
    // Koltuk sayısı masa kapasitesidir (çok büyükse ilk 12 koltuk + "+n" gösterilir; düşük cihazda uzun liste çizilmez).
    final total = s.maxPlayers.clamp(1, 12);
    final extra = s.players.where((p) => p.seat >= total).length;
    return Wrap(alignment: WrapAlignment.center, spacing: 10, runSpacing: 12, children: [
      for (var i = 0; i < total; i++)
        bySeat[i] != null
            ? _Seat(
                player: bySeat[i]!,
                showReady: s.caps.ready && s.status == 'waiting',
                me: bySeat[i]!.userId == meId,
                onKick: a.kick && bySeat[i]!.userId != meId && onKick != null && !busy ? () => onKick!(bySeat[i]!) : null,
              )
            : _EmptySeat(onTap: a.invite && onInvite != null && !busy ? onInvite : null),
      if (extra > 0) Text('+$extra', style: const TextStyle(color: Colors.white54, fontSize: 13)),
    ]);
  }

  Widget _actions(BuildContext context, GcSession s, GcLobbyActions a) {
    final buttons = <Widget>[
      if (a.join) _GoldButton(label: s.economy == 'free' ? tx('Katıl') : tx('{c} Coin ile katıl', {'c': gcCoins(s.entryCoins)}), onTap: busy ? null : onJoin),
      if (a.ready) _GoldButton(label: tx('Hazırım'), icon: Icons.check_circle_rounded, onTap: busy ? null : () => onReady?.call(true)),
      if (a.unready) _GhostButton(label: tx('Hazır değilim'), onTap: busy ? null : () => onReady?.call(false)),
      if (a.start)
        _GoldButton(
          label: a.startNeedsConfirm ? tx('Başlat ({r}/{n} hazır)', {'r': s.readyCount, 'n': s.players.length}) : tx('Başlat'),
          icon: Icons.play_arrow_rounded,
          onTap: busy ? null : onStart,
        ),
      if (a.cancelCountdown) _GhostButton(label: tx('Geri sayımı durdur'), onTap: busy ? null : onCancelCountdown),
      if (a.openGame) _GoldButton(label: s.joined ? tx('Oyunu aç') : tx('İzle'), icon: Icons.sports_esports_rounded, onTap: onOpen),
      if (a.invite) _GhostButton(label: tx('Davet et'), icon: Icons.person_add_alt_1_rounded, onTap: busy ? null : onInvite),
      if (a.leave)
        _GhostButton(
          label: s.isHost(meId) && s.mode == 'room'
              ? (s.economy == 'free' ? tx('Masayı kapat') : tx('Masayı kapat (girişler iade)'))
              : (s.economy == 'free' ? tx('Masadan çık') : tx('Masadan çık (giriş iade)')),
          onTap: busy ? null : onLeave,
        ),
    ];
    if (s.kicked && !s.joined) {
      buttons.insert(0, Text(tx('Masa sahibi seni bu masadan çıkardı.'), textAlign: TextAlign.center, style: const TextStyle(color: Pal.red, fontSize: 13)));
    }
    if (buttons.isEmpty) return const SizedBox.shrink();
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      for (var i = 0; i < buttons.length; i++) ...[if (i > 0) const SizedBox(height: 8), buttons[i]],
    ]);
  }
}

class _Seat extends StatelessWidget {
  final GcPlayer player;
  final bool showReady;
  final bool me;
  final VoidCallback? onKick;
  const _Seat({required this.player, required this.showReady, required this.me, this.onKick});

  @override
  Widget build(BuildContext context) {
    final p = player;
    final ready = p.ready || p.host;
    final ring = showReady ? (ready ? Pal.green : Colors.white24) : GcPal.gold.withValues(alpha: 0.6);
    return Semantics(
      label: '${p.name}${p.host ? ', ${tx('masa sahibi')}' : ''}${showReady ? ', ${ready ? tx('hazır') : tx('bekliyor')}' : ''}',
      child: SizedBox(
        width: 72,
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Stack(clipBehavior: Clip.none, children: [
            Container(
              padding: const EdgeInsets.all(2.5),
              decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: ring, width: 2.5)),
              child: UserAvatar(user: {'avatarUrl': p.avatar, 'displayName': p.name}, radius: 24),
            ),
            if (p.host)
              const Positioned(top: -10, left: 0, right: 0, child: Icon(Icons.workspace_premium_rounded, color: GcPal.gold, size: 18)),
            if (showReady && ready)
              Positioned(
                right: -2,
                bottom: -2,
                child: Container(
                  decoration: const BoxDecoration(color: GcPal.bottom, shape: BoxShape.circle),
                  child: const Icon(Icons.check_circle_rounded, color: Pal.green, size: 18),
                ),
              ),
            if (onKick != null)
              Positioned(
                right: -8,
                top: -8,
                child: SizedBox(
                  width: 28,
                  height: 28,
                  child: IconButton(
                    padding: EdgeInsets.zero,
                    tooltip: tx('Masadan çıkar'),
                    onPressed: onKick,
                    icon: Container(
                      decoration: BoxDecoration(color: Colors.black.withValues(alpha: 0.7), shape: BoxShape.circle, border: Border.all(color: Colors.white24)),
                      child: const Icon(Icons.close_rounded, color: Colors.white, size: 14),
                    ),
                  ),
                ),
              ),
          ]),
          const SizedBox(height: 5),
          Text(me ? tx('Sen') : p.name, maxLines: 1, overflow: TextOverflow.ellipsis, textAlign: TextAlign.center,
              style: TextStyle(color: me ? GcPal.gold : Colors.white, fontSize: 11.5, fontWeight: FontWeight.w700)),
          if (showReady)
            Text(p.host ? tx('Masa sahibi') : ready ? tx('Hazır') : tx('Bekliyor'),
                style: TextStyle(color: ready ? Pal.green : Colors.white38, fontSize: 10.5)),
        ]),
      ),
    );
  }
}

class _EmptySeat extends StatelessWidget {
  final VoidCallback? onTap;
  const _EmptySeat({this.onTap});

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: onTap != null,
      label: onTap != null ? tx('Boş koltuk, davet et') : tx('Boş koltuk'),
      child: GestureDetector(
        onTap: onTap,
        child: SizedBox(
          width: 72,
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Container(
              width: 58,
              height: 58,
              decoration: BoxDecoration(shape: BoxShape.circle, color: Colors.white.withValues(alpha: 0.04), border: Border.all(color: Colors.white24, width: 1.5)),
              child: Icon(onTap != null ? Icons.add_rounded : Icons.event_seat_outlined, color: Colors.white38, size: 24),
            ),
            const SizedBox(height: 5),
            Text(onTap != null ? tx('Davet et') : tx('Boş'), style: const TextStyle(color: Colors.white38, fontSize: 11)),
          ]),
        ),
      ),
    );
  }
}

/// Geri sayım rozeti. Sistem "animasyonları azalt" açıksa (ya da düşük cihazda) büyüme efekti yapılmaz.
class GcCountdown extends StatelessWidget {
  final int seconds;
  const GcCountdown({super.key, required this.seconds});

  @override
  Widget build(BuildContext context) {
    final still = MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    final label = seconds > 0 ? '$seconds' : tx('Başlıyor');
    final badge = Container(
      key: ValueKey(label),
      width: 84,
      height: 84,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        gradient: const LinearGradient(colors: [Color(0xFFFFE07A), GcPal.gold, GcPal.goldDeep], begin: Alignment.topCenter, end: Alignment.bottomCenter),
        boxShadow: [BoxShadow(color: GcPal.gold.withValues(alpha: 0.35), blurRadius: 18)],
      ),
      child: Text(label, style: TextStyle(color: Pal.onBright, fontSize: seconds > 0 ? 38 : 15, fontWeight: FontWeight.w900)),
    );
    return Semantics(
      liveRegion: true,
      label: seconds > 0 ? tx('Oyun {n} saniye içinde başlıyor', {'n': seconds}) : tx('Oyun başlıyor'),
      child: Center(
        child: still
            ? badge
            : AnimatedSwitcher(
                duration: const Duration(milliseconds: 220),
                transitionBuilder: (child, anim) => ScaleTransition(scale: Tween(begin: 0.8, end: 1.0).animate(anim), child: FadeTransition(opacity: anim, child: child)),
                child: badge,
              ),
      ),
    );
  }
}

/// Sonuç: sunucunun doğruladığı sıralama ve (havuzlu oyunda) Coin ödülleri. İstemci sonuç hesaplamaz.
class GcResultView extends StatelessWidget {
  final GcSession session;
  final String? meId;
  const GcResultView({super.key, required this.session, this.meId});

  @override
  Widget build(BuildContext context) {
    final s = session;
    final pays = {for (final p in s.payouts) p.userId: p.amount};
    final ranked = [...s.players]..sort((a, b) => (a.rank ?? 999).compareTo(b.rank ?? 999));
    if (ranked.every((p) => p.rank == null)) {
      return Text(tx('Bu oyunda sıralama yok.'), textAlign: TextAlign.center, style: const TextStyle(color: Colors.white54));
    }
    return Container(
      padding: const EdgeInsets.symmetric(vertical: 6),
      decoration: BoxDecoration(color: GcPal.card, borderRadius: BorderRadius.circular(16), border: Border.all(color: GcPal.line)),
      child: Column(children: [
        for (final p in ranked)
          ListTile(
            dense: true,
            leading: SizedBox(
              width: 36,
              child: Center(
                child: p.rank == 1
                    ? const Icon(Icons.emoji_events_rounded, color: GcPal.gold, size: 26)
                    : Text(p.rank == null ? '–' : '#${p.rank}', style: const TextStyle(color: Colors.white70, fontWeight: FontWeight.w800)),
              ),
            ),
            title: Text(p.userId == meId ? '${p.name} (${tx('Sen')})' : p.name, maxLines: 1, overflow: TextOverflow.ellipsis,
                style: TextStyle(color: p.rank == 1 ? GcPal.gold : Colors.white, fontWeight: FontWeight.w700)),
            trailing: (pays[p.userId] ?? '0') == '0'
                ? null
                : Text('+${gcCoins(pays[p.userId]!)} Coin', style: const TextStyle(color: GcPal.gold, fontWeight: FontWeight.w800)),
          ),
      ]),
    );
  }
}

/// Gelen masa daveti kartı (oda içinde açılır pencere ve Game Center ana ekranı).
class GcInviteCard extends StatelessWidget {
  final GcInvite invite;
  final bool busy;
  final VoidCallback? onAccept;
  final VoidCallback? onDecline;
  const GcInviteCard({super.key, required this.invite, this.busy = false, this.onAccept, this.onDecline});

  @override
  Widget build(BuildContext context) {
    final s = invite.session;
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(16),
        gradient: LinearGradient(colors: [GcPal.friendsA.withValues(alpha: 0.55), GcPal.friendsB.withValues(alpha: 0.4)]),
        border: Border.all(color: GcPal.line),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
        Row(children: [
          UserAvatar(user: {'avatarUrl': invite.fromAvatar, 'displayName': invite.fromName}, radius: 20),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
              Text(tx('{u} seni {g} masasına davet etti', {'u': invite.fromName, 'g': s.gameTitle}),
                  maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white, fontSize: 14, fontWeight: FontWeight.w800)),
              const SizedBox(height: 2),
              Text(
                s.economy == 'free'
                    ? tx('{n}/{m} oyuncu · ücretsiz', {'n': s.players.length, 'm': s.maxPlayers})
                    : tx('{n}/{m} oyuncu · giriş {c} Coin', {'n': s.players.length, 'm': s.maxPlayers, 'c': gcCoins(s.entryCoins)}),
                style: TextStyle(color: s.economy == 'free' ? Colors.white70 : GcPal.gold, fontSize: 12),
              ),
            ]),
          ),
        ]),
        const SizedBox(height: 10),
        Row(children: [
          Expanded(child: _GhostButton(label: tx('Reddet'), onTap: busy ? null : onDecline)),
          const SizedBox(width: 10),
          Expanded(child: _GoldButton(label: tx('Katıl'), onTap: busy ? null : onAccept)),
        ]),
      ]),
    );
  }
}

/// Davet kabulü: Coin'li masada tutarı gösterip onay alır (sunucu girişi oturmayla aynı işlemde düşer).
Future<GcSession?> gcAcceptInvite(BuildContext context, GcInvite inv) async {
  final s = inv.session;
  if (s.economy != 'free') {
    final ok = await confirm(
      context,
      tx('Bu masaya katılınca bakiyenden {c} Coin düşülecek. Oyun başlamadan çıkarsan ya da masa iptal olursa iade edilir.', {'c': gcCoins(s.entryCoins)}),
      action: tx('Katıl'),
    );
    if (!ok) return null;
  }
  try {
    return await GcApi.acceptInvite(inv.id);
  } on ApiException catch (e) {
    if (context.mounted) toast(context, e.message, error: true);
    return null;
  }
}

class _GoldButton extends StatelessWidget {
  final String label;
  final IconData? icon;
  final VoidCallback? onTap;
  const _GoldButton({required this.label, this.icon, this.onTap});

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      enabled: onTap != null,
      label: label,
      excludeSemantics: true,
      child: GestureDetector(
        onTap: onTap,
        child: Opacity(
          opacity: onTap == null ? 0.5 : 1,
          child: Container(
            height: 48,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(24),
              gradient: const LinearGradient(colors: [Color(0xFFFFE07A), GcPal.gold, GcPal.goldDeep], begin: Alignment.topCenter, end: Alignment.bottomCenter),
            ),
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              if (icon != null) ...[Icon(icon, color: Pal.onBright, size: 20), const SizedBox(width: 6)],
              Flexible(child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Pal.onBright, fontSize: 15, fontWeight: FontWeight.w900))),
            ]),
          ),
        ),
      ),
    );
  }
}

class _GhostButton extends StatelessWidget {
  final String label;
  final IconData? icon;
  final VoidCallback? onTap;
  const _GhostButton({required this.label, this.icon, this.onTap});

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      enabled: onTap != null,
      label: label,
      excludeSemantics: true,
      child: GestureDetector(
        onTap: onTap,
        child: Opacity(
          opacity: onTap == null ? 0.5 : 1,
          child: Container(
            height: 44,
            alignment: Alignment.center,
            decoration: BoxDecoration(borderRadius: BorderRadius.circular(22), color: Colors.white.withValues(alpha: 0.06), border: Border.all(color: Colors.white24)),
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              if (icon != null) ...[Icon(icon, color: Colors.white, size: 18), const SizedBox(width: 6)],
              Flexible(child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white, fontSize: 14, fontWeight: FontWeight.w700))),
            ]),
          ),
        ),
      ),
    );
  }
}
