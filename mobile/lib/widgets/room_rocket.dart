import 'dart:async';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../l10n/l10n.dart';
import '../services/api.dart';
import '../services/effect_prefs.dart';
import '../services/error_log.dart';
import 'common.dart';
import 'net_image.dart';

/// Seviye teması: roket görselinin renkleriyle uyumlu vurgu ve diyalog zemini. LV1 zümrüt → LV5 altın.
class RocketTheme {
  final Color accent;
  final Color glow;
  final List<Color> panel;
  final List<Color> bar;
  const RocketTheme(this.accent, this.glow, this.panel, this.bar);
}

const List<RocketTheme> kRocketThemes = [
  RocketTheme(Color(0xFF2EE58A), Color(0xFF0FA968), [Color(0xFF0E3B2C), Color(0xFF07150F)], [Color(0xFF7CFFB2), Color(0xFF16C172)]),
  RocketTheme(Color(0xFF4FC3FF), Color(0xFF1E6FFF), [Color(0xFF0E2A5C), Color(0xFF060E22)], [Color(0xFF8BE3FF), Color(0xFF2B7BFF)]),
  RocketTheme(Color(0xFFD86BFF), Color(0xFF9C27E0), [Color(0xFF4A1170), Color(0xFF16061F)], [Color(0xFFF7A6FF), Color(0xFFA13BE8)]),
  RocketTheme(Color(0xFFFF6B4A), Color(0xFFE5243B), [Color(0xFF5E1212), Color(0xFF1C0606)], [Color(0xFFFFC36B), Color(0xFFFF3D3D)]),
  RocketTheme(Color(0xFFFFD54F), Color(0xFFF2A818), [Color(0xFF5A3D08), Color(0xFF1A1103)], [Color(0xFFFFF2B0), Color(0xFFF2A818)]),
];

RocketTheme rocketTheme(int level) => kRocketThemes[(level - 1).clamp(0, kRocketThemes.length - 1).toInt()];

/// Geriye uyum: seviyenin vurgu rengi.
Color rocketColor(int level) => rocketTheme(level).accent;

/// Alev renkleri (seviye): iç çekirdek → dış.
const List<List<Color>> _kFlame = [
  [Color(0xFFFFF6C8), Color(0xFFFFC23D), Color(0xFFFF7A00)],
  [Color(0xFFE6FCFF), Color(0xFF7FD8FF), Color(0xFF1E7BFF)],
  [Color(0xFFFFE6FF), Color(0xFFE08BFF), Color(0xFF9B2CFF)],
  [Color(0xFFFFF1C2), Color(0xFFFF9A3D), Color(0xFFFF2D00)],
  [Color(0xFFFFFFFF), Color(0xFFFFE27A), Color(0xFFFFA000)],
];

/// Motor çıkışının görsel yüksekliğine oranı (görselden ölçüldü): alev tam buradan başlar.
const List<double> _kNozzle = [0.834, 0.764, 0.707, 0.787, 0.73];

/// Seviyenin roket görseli (şeffaf zemin) + animasyonlu alev ve hafif süzülme.
/// [size] yüksekliktir; genişlik görsel oranındadır. [dim]: kilitli seviye (gri, alevsiz, hareketsiz).
class RocketArt extends StatefulWidget {
  final int level;
  final double size;
  final bool dim;
  final bool glow;
  final bool animate;
  const RocketArt({super.key, required this.level, this.size = 64, this.dim = false, this.glow = false, this.animate = true});

  static String asset(int level) => 'assets/images/rocket_lv${level.clamp(1, 5)}.webp';
  static const double aspect = 360 / 403;

  @override
  State<RocketArt> createState() => _RocketArtState();
}

class _RocketArtState extends State<RocketArt> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 1600));

  bool get _moving => widget.animate && !widget.dim && !EffectPrefs.powerSave.value;

  @override
  void initState() {
    super.initState();
    if (_moving) _c.repeat();
  }

  @override
  void didUpdateWidget(RocketArt old) {
    super.didUpdateWidget(old);
    if (_moving && !_c.isAnimating) _c.repeat();
    if (!_moving && _c.isAnimating) _c.stop();
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final h = widget.size;
    final w = h * RocketArt.aspect;
    final lv = widget.level.clamp(1, 5).toInt();
    final t = rocketTheme(lv);
    Widget img = Image.asset(RocketArt.asset(lv), width: w, height: h, fit: BoxFit.contain, filterQuality: FilterQuality.medium);
    if (widget.dim) {
      img = ColorFiltered(
        colorFilter: const ColorFilter.matrix([0.3, 0.4, 0.1, 0, 0, 0.3, 0.4, 0.1, 0, 0, 0.3, 0.4, 0.1, 0, 0, 0, 0, 0, 0.55, 0]),
        child: img,
      );
    }
    return RepaintBoundary(
      child: SizedBox(
        width: w,
        height: h * 1.2,
        child: AnimatedBuilder(
          animation: _c,
          builder: (_, child) {
            final v = _moving ? _c.value : 0.0;
            final bob = _moving ? math.sin(v * 2 * math.pi) * h * 0.025 : 0.0;
            return Stack(clipBehavior: Clip.none, alignment: Alignment.topCenter, children: [
              if (widget.glow && !widget.dim)
                Positioned(
                  top: -h * 0.08,
                  child: IgnorePointer(
                    child: Container(
                      width: h * 1.25,
                      height: h * 1.25,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        gradient: RadialGradient(colors: [t.glow.withValues(alpha: 0.5), t.glow.withValues(alpha: 0.16), t.glow.withValues(alpha: 0)], stops: const [0, 0.45, 1]),
                      ),
                    ),
                  ),
                ),
              if (_moving)
                Positioned.fill(
                  top: bob,
                  child: CustomPaint(painter: _FlamePainter(v, _kFlame[lv - 1], h, _kNozzle[lv - 1] - 0.025)),
                ),
              Positioned(top: bob, child: child!),
            ]);
          },
          child: img,
        ),
      ),
    );
  }
}

/// Titreşen alev: memeden aşağı damla biçimi, beyaz çekirdekten dış renge, bulanık ışıma.
class _FlamePainter extends CustomPainter {
  final double t;
  final List<Color> c;
  final double h;
  final double nozzle;
  const _FlamePainter(this.t, this.c, this.h, this.nozzle);

  @override
  void paint(Canvas canvas, Size s) {
    final cx = s.width / 2;
    final top = h * nozzle;
    final flick = 0.82 + 0.1 * math.sin(t * 2 * math.pi * 3) + 0.08 * math.sin(t * 2 * math.pi * 7 + 1.3);
    final len = h * 0.36 * flick;
    final wid = h * 0.075 * (0.92 + 0.08 * math.sin(t * 2 * math.pi * 5));
    Path drop(double l, double wd) => Path()
      ..moveTo(cx - wd, top)
      ..cubicTo(cx - wd * 1.15, top + l * 0.3, cx - wd * 0.35, top + l * 0.7, cx, top + l)
      ..cubicTo(cx + wd * 0.35, top + l * 0.7, cx + wd * 1.15, top + l * 0.3, cx + wd, top)
      ..close();
    final rect = Rect.fromLTWH(cx - wid, top, wid * 2, len);
    // Dış ışıma
    canvas.drawPath(drop(len * 1.15, wid * 1.35), Paint()
      ..color = c[2].withValues(alpha: 0.55)
      ..maskFilter = MaskFilter.blur(BlurStyle.normal, h * 0.04));
    // Gövde
    canvas.drawPath(drop(len, wid), Paint()
      ..shader = LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [c[0], c[1], c[2], c[2].withValues(alpha: 0)], stops: const [0, 0.3, 0.65, 1]).createShader(rect));
    // Çekirdek
    canvas.drawPath(drop(len * 0.5, wid * 0.45), Paint()..color = c[0].withValues(alpha: 0.9)..maskFilter = MaskFilter.blur(BlurStyle.normal, h * 0.01));
  }

  @override
  bool shouldRepaint(_FlamePainter o) => o.t != t;
}

BigInt _big(dynamic v) => BigInt.tryParse('${v ?? 0}') ?? BigInt.zero;

double rocketRatio(dynamic fuel, dynamic target) {
  final t = _big(target);
  if (t <= BigInt.zero) return 0;
  return (_big(fuel).toDouble() / t.toDouble()).clamp(0.0, 1.0).toDouble();
}

/// Degrade dolgulu, yuvarlak ilerleme çubuğu.
class RocketBar extends StatelessWidget {
  final double value;
  final List<Color> colors;
  final double height;
  const RocketBar({super.key, required this.value, required this.colors, this.height = 10});

  @override
  Widget build(BuildContext context) {
    return Container(
      height: height,
      decoration: BoxDecoration(color: Colors.white.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(height)),
      child: Align(
        alignment: Alignment.centerLeft,
        child: FractionallySizedBox(
          widthFactor: value <= 0 ? 0 : value.clamp(0.03, 1.0).toDouble(),
          child: Container(
            decoration: BoxDecoration(
              gradient: LinearGradient(colors: colors),
              borderRadius: BorderRadius.circular(height),
              boxShadow: [BoxShadow(color: colors.last.withValues(alpha: 0.6), blurRadius: 6)],
            ),
          ),
        ),
      ),
    );
  }
}

/// Odanın sağ altında duran roket: seviye görseli, "Lv" rozeti, ilerleme ve sayı. Dokununca [showRocketSheet] açılır.
/// Soket olayları oda ekranından [onEvent] ile verilir (`room_rocket`, `room_rocket_boom`).
class RoomRocketDock extends StatefulWidget {
  final String roomId;

  /// Odaya girişte gelen roket durumu; yoksa kısa süre sonra ayrıca istenir.
  final Map<String, dynamic>? initial;
  const RoomRocketDock({super.key, required this.roomId, this.initial});

  @override
  State<RoomRocketDock> createState() => RoomRocketDockState();
}

class RoomRocketDockState extends State<RoomRocketDock> {
  Map<String, dynamic>? _r;
  String? _boom;
  Timer? _boomTimer;
  Timer? _buffTimer;
  Timer? _retryTimer;
  int _failures = 0;

  /// Durum alınamazsa yeniden deneme aralıkları (sn). Bitince pes edilir; soket olayı gelirse roket yine görünür.
  static const retryDelays = [4, 12, 30];

  @override
  void initState() {
    super.initState();
    final initial = widget.initial;
    if (initial != null) {
      scheduleMicrotask(() {
        if (mounted) _apply(initial);
      });
      return;
    }
    // Odaya giriş anında üye listesi, sohbet ve ses bağlantısıyla yarışmasın: roket durumu giriş oturunca alınır.
    Future<void>.delayed(const Duration(milliseconds: 1800), () {
      if (mounted) refresh();
    });
  }

  @override
  void dispose() {
    _boomTimer?.cancel();
    _buffTimer?.cancel();
    _retryTimer?.cancel();
    super.dispose();
  }

  Future<void> refresh() async {
    try {
      final res = await Api.get('/api/rooms/${widget.roomId}/rocket');
      final r = mapOf(res['rocket']);
      _failures = 0;
      if (mounted && r != null) _apply(r);
    } catch (e) {
      if (!mounted) return;
      // Anlık ağ kesintisinde roket oda boyunca kaybolmasın: birkaç kez yeniden denenir, kayda yalnız hepsi başarısızsa düşer.
      if (_failures >= retryDelays.length) {
        ErrorLog.add('Roket · yükleme', e);
        return;
      }
      _retryTimer?.cancel();
      _retryTimer = Timer(Duration(seconds: retryDelays[_failures++]), () {
        if (mounted) refresh();
      });
    }
  }

  void _apply(Map<String, dynamic> r) {
    setState(() => _r = {...?_r, ...r});
    _buffTimer?.cancel();
    final until = (r['buffUntil'] as num?)?.toInt();
    if (until != null) {
      final ms = until - DateTime.now().millisecondsSinceEpoch;
      if (ms > 0) {
        _buffTimer = Timer(Duration(milliseconds: ms + 200), () {
          if (mounted) setState(() {});
        });
      }
    }
  }

  void onEvent(Map<String, dynamic> e) {
    if (!mounted) return;
    if (e['type'] == 'room_rocket') {
      _apply(e);
    } else if (e['type'] == 'room_rocket_boom') {
      final lv = (e['level'] as num?)?.toInt() ?? 1;
      final mvp = mapOf(e['mvp'])?['displayName'];
      setState(() => _boom = mvp == null ? tx('LV{n} roketi patladı!', {'n': lv}) : tx('LV{n} roketi patladı! MVP: {name}', {'n': lv, 'name': mvp}));
      showRocketBoom(context, level: lv, mvp: mvp?.toString());
      _boomTimer?.cancel();
      _boomTimer = Timer(const Duration(seconds: 6), () {
        if (mounted) setState(() => _boom = null);
      });
      refresh();
    }
  }

  @override
  Widget build(BuildContext context) {
    final r = _r;
    if (r == null || r['enabled'] == false) return const SizedBox.shrink();
    return RocketDockView(rocket: r, boom: _boom, onTap: () => showRocketSheet(context, widget.roomId));
  }
}

/// Oda içi "roket patladı" gösterisi: tam ekran, dokunmaları engellemez, ~2.6 sn sonra kendini kaldırır.
/// Roket alttan yükselir, seviye renklerinde parçacık patlaması ve "LV n PATLADI!" yazısı çıkar.
/// Sistemde "animasyonları azalt" açıksa gösterilmez (köşedeki yazılı bildirim yine görünür).
/// Aynı anda tek gösteri: yenisi gelirse eskisi kaldırılır.
OverlayEntry? _boomEntry;

void showRocketBoom(BuildContext context, {required int level, String? mvp}) {
  if (MediaQuery.maybeDisableAnimationsOf(context) ?? false) return;
  final overlay = Overlay.maybeOf(context);
  if (overlay == null) return;
  _boomEntry?.remove();
  late final OverlayEntry entry;
  entry = OverlayEntry(
    builder: (_) => RocketBoomShow(
      level: level,
      mvp: mvp,
      onDone: () {
        if (_boomEntry == entry) _boomEntry = null;
        if (entry.mounted) entry.remove();
      },
    ),
  );
  _boomEntry = entry;
  overlay.insert(entry);
}

class RocketBoomShow extends StatefulWidget {
  final int level;
  final String? mvp;
  final VoidCallback onDone;
  const RocketBoomShow({super.key, required this.level, this.mvp, required this.onDone});

  static const Duration duration = Duration(milliseconds: 2600);

  @override
  State<RocketBoomShow> createState() => _RocketBoomShowState();
}

class _RocketBoomShowState extends State<RocketBoomShow> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: RocketBoomShow.duration)
    ..addStatusListener((s) {
      if (s == AnimationStatus.completed) widget.onDone();
    })
    ..forward();
  late final List<_Spark> _sparks = _makeSparks(widget.level);

  static List<_Spark> _makeSparks(int level) {
    final rnd = math.Random(level * 7919);
    final t = rocketTheme(level);
    final colors = [t.accent, t.bar.first, t.bar.last, const Color(0xFFFFFFFF), const Color(0xFFFFD54F)];
    return List.generate(96, (i) {
      final a = (i / 96) * math.pi * 2 + rnd.nextDouble() * 0.3;
      return _Spark(a, 0.55 + rnd.nextDouble() * 0.6, 2.0 + rnd.nextDouble() * 3.5, colors[i % colors.length]);
    });
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = rocketTheme(widget.level);
    return IgnorePointer(
      child: AnimatedBuilder(
        animation: _c,
        builder: (context, _) {
          final v = _c.value;
          // 0–0.38 yükseliş, 0.38 patlama, 0.85–1 sönme.
          final rise = Curves.easeInCubic.transform((v / 0.38).clamp(0.0, 1.0));
          final burst = ((v - 0.38) / 0.62).clamp(0.0, 1.0);
          final fade = v < 0.85 ? 1.0 : (1 - (v - 0.85) / 0.15).clamp(0.0, 1.0);
          final flash = v < 0.38 ? 0.0 : (1 - ((v - 0.38) / 0.12)).clamp(0.0, 1.0);
          final textIn = Curves.elasticOut.transform(((v - 0.42) / 0.3).clamp(0.0, 1.0));
          return LayoutBuilder(builder: (context, box) {
            final w = box.maxWidth, h = box.maxHeight;
            final cy = h * 0.40;
            return Opacity(
              opacity: fade,
              child: Stack(children: [
                Positioned.fill(child: ColoredBox(color: Colors.black.withValues(alpha: 0.35 * (v < 0.38 ? v / 0.38 : 1)))),
                if (v < 0.38)
                  Positioned(
                    left: w / 2 - 50,
                    top: h - 40 - (h - 40 - cy) * rise - 60,
                    child: RocketArt(level: widget.level, size: 120, glow: true),
                  ),
                if (v >= 0.38)
                  Positioned.fill(child: CustomPaint(painter: _BoomPainter(_sparks, Offset(w / 2, cy), burst, flash, t.glow))),
                if (v >= 0.42)
                  Positioned(
                    left: 16,
                    right: 16,
                    top: cy + 70,
                    child: Transform.scale(
                      scale: 0.4 + 0.6 * textIn,
                      child: Column(mainAxisSize: MainAxisSize.min, children: [
                        Text(
                          tx('LV{n} PATLADI!', {'n': widget.level}),
                          textAlign: TextAlign.center,
                          style: TextStyle(
                            color: Colors.white,
                            fontSize: 34,
                            fontWeight: FontWeight.w900,
                            letterSpacing: 1.5,
                            shadows: [Shadow(color: t.glow, blurRadius: 18), Shadow(color: t.accent, blurRadius: 6)],
                          ),
                        ),
                        if (widget.mvp != null) ...[
                          const SizedBox(height: 8),
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
                            decoration: BoxDecoration(
                              borderRadius: BorderRadius.circular(20),
                              gradient: LinearGradient(colors: t.bar),
                            ),
                            child: Text(
                              tx('MVP: {name}', {'name': widget.mvp}),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(color: Colors.black, fontWeight: FontWeight.w800, fontSize: 14),
                            ),
                          ),
                        ],
                      ]),
                    ),
                  ),
              ]),
            );
          });
        },
      ),
    );
  }
}

class _Spark {
  final double angle, reach, radius;
  final Color color;
  const _Spark(this.angle, this.reach, this.radius, this.color);
}

class _BoomPainter extends CustomPainter {
  final List<_Spark> sparks;
  final Offset c;
  final double p, flash;
  final Color glow;
  _BoomPainter(this.sparks, this.c, this.p, this.flash, this.glow);

  @override
  void paint(Canvas canvas, Size size) {
    final maxR = size.shortestSide * 0.48;
    if (flash > 0) {
      canvas.drawCircle(c, maxR * (0.25 + 0.5 * (1 - flash)), Paint()
        ..shader = RadialGradient(colors: [Colors.white.withValues(alpha: flash), glow.withValues(alpha: 0.6 * flash), glow.withValues(alpha: 0)])
            .createShader(Rect.fromCircle(center: c, radius: maxR)));
    }
    // Halka şok dalgası.
    final ring = Curves.easeOutCubic.transform((p / 0.5).clamp(0.0, 1.0));
    if (ring < 1) {
      canvas.drawCircle(c, maxR * ring, Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 6 * (1 - ring)
        ..color = glow.withValues(alpha: 1 - ring));
    }
    final e = Curves.easeOutQuart.transform(p);
    final paint = Paint();
    for (final s in sparks) {
      final d = maxR * s.reach * e;
      final pos = c + Offset(math.cos(s.angle) * d, math.sin(s.angle) * d + 60 * p * p);
      final a = (1 - p).clamp(0.0, 1.0);
      paint.color = s.color.withValues(alpha: a);
      canvas.drawCircle(pos, s.radius * (1 - 0.5 * p), paint);
      paint.color = s.color.withValues(alpha: a * 0.35);
      canvas.drawCircle(pos - Offset(math.cos(s.angle) * 8 * e, math.sin(s.angle) * 8 * e), s.radius * 0.7, paint);
    }
  }

  @override
  bool shouldRepaint(_BoomPainter o) => o.p != p || o.flash != flash;
}

/// Köşe roketinin görünümü (veri dışarıdan): görsel + Lv rozeti + ilerleme + "0 / 1M".
class RocketDockView extends StatelessWidget {
  /// Kutunun ölçüsü sabittir (dp): oda ekranı müzik kutusunu ve konuk pencerelerini buna göre yerleştirir, üst üste binmezler.
  static const Size box = Size(58, 77);

  final Map<String, dynamic> rocket;
  final String? boom;
  final VoidCallback? onTap;
  const RocketDockView({super.key, required this.rocket, this.boom, this.onTap});

  @override
  Widget build(BuildContext context) {
    final r = rocket;
    final level = (r['level'] as num?)?.toInt() ?? 1;
    final done = r['done'] == true;
    final pct = done ? 1.0 : rocketRatio(r['fuel'], r['target']);
    final until = (r['buffUntil'] as num?)?.toInt() ?? 0;
    final buff = until > DateTime.now().millisecondsSinceEpoch;
    final t = rocketTheme(level);
    return Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.end, children: [
      if (boom != null)
        Container(
          margin: const EdgeInsets.only(bottom: 6),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
          constraints: const BoxConstraints(maxWidth: 230),
          decoration: BoxDecoration(
            gradient: LinearGradient(colors: t.panel),
            borderRadius: BorderRadius.circular(20),
            border: Border.all(color: t.accent, width: 1.2),
            boxShadow: [BoxShadow(color: t.glow.withValues(alpha: 0.5), blurRadius: 12)],
          ),
          child: Text(boom!, style: const TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w800)),
        ),
      GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: MediaQuery.withNoTextScaling(
          child: SizedBox.fromSize(
            size: box,
            child: Column(children: [
              Stack(clipBehavior: Clip.none, alignment: Alignment.center, children: [
                RocketArt(level: level, size: 50, glow: true),
                Positioned(
                  top: -2,
                  right: -5,
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 0.5),
                    decoration: BoxDecoration(
                      gradient: LinearGradient(colors: [t.accent, t.glow]),
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(color: Colors.white.withValues(alpha: 0.85), width: 1),
                    ),
                    child: Text(done ? 'MAX' : 'Lv$level', style: const TextStyle(color: Colors.white, fontSize: 9, fontWeight: FontWeight.w900, height: 1.3)),
                  ),
                ),
                if (buff)
                  Positioned(
                    bottom: 2,
                    left: -5,
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 0.5),
                      decoration: BoxDecoration(color: const Color(0xFFFF6A00), borderRadius: BorderRadius.circular(8), border: Border.all(color: Colors.white, width: 1)),
                      child: const Text('x2', style: TextStyle(color: Colors.white, fontSize: 9, fontWeight: FontWeight.w900, height: 1.2)),
                    ),
                  ),
              ]),
              const SizedBox(height: 3),
              RocketBar(value: pct, colors: t.bar, height: 4),
              const SizedBox(height: 2),
              Expanded(
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Text(
                    done ? tx('Tamamlandı') : '${fmtCompact(r['fuel'], decimals: 0)}/${fmtCompact(r['target'], trim: true)}',
                    maxLines: 1,
                    style: const TextStyle(color: Colors.white, fontSize: 9.5, height: 1.15, fontWeight: FontWeight.w800, shadows: [Shadow(color: Colors.black, blurRadius: 3)]),
                  ),
                ),
              ),
            ]),
          ),
        ),
      ),
    ]);
  }
}

Future<void> showRocketSheet(BuildContext context, String roomId) {
  return showDialog<void>(
    context: context,
    barrierColor: Colors.black.withValues(alpha: 0.6),
    builder: (_) => _RocketDialog(roomId: roomId),
  );
}

class _RocketDialog extends StatefulWidget {
  final String roomId;
  const _RocketDialog({required this.roomId});

  @override
  State<_RocketDialog> createState() => _RocketDialogState();
}

class _RocketDialogState extends State<_RocketDialog> {
  Map<String, dynamic>? _r;
  List<String> _rules = const [];
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final res = await Api.get('/api/rooms/${widget.roomId}/rocket');
      if (!mounted) return;
      setState(() {
        _r = mapOf(res['rocket']);
        _rules = (res['rules'] is List ? res['rules'] as List : const []).map((x) => '$x').toList();
        _error = null;
      });
    } catch (e) {
      ErrorLog.add('Roket · sayfa', e);
      if (mounted) setState(() => _error = errorText(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    final r = _r;
    if (r == null) {
      return Dialog(
        backgroundColor: const Color(0xFF16061F),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(28)),
        child: Padding(
          padding: const EdgeInsets.all(32),
          child: _error == null
              ? const SizedBox(height: 80, child: Center(child: CircularProgressIndicator()))
              : Column(mainAxisSize: MainAxisSize.min, children: [
                  Text(_error!, style: const TextStyle(color: Colors.white70)),
                  TextButton(onPressed: _load, child: Text(tx('Tekrar dene'))),
                ]),
        ),
      );
    }
    return RocketPanel(rocket: r, rules: _rules, onClose: () => Navigator.pop(context));
  }
}

/// Roket diyaloğu (veri dışarıdan): seviye seçici, büyük görsel, ilerleme, BUFF, ilk 3, ödüller, açıklama, Tamam.
class RocketPanel extends StatefulWidget {
  final Map<String, dynamic> rocket;
  final List<String> rules;
  final VoidCallback onClose;
  const RocketPanel({super.key, required this.rocket, this.rules = const [], required this.onClose});

  @override
  State<RocketPanel> createState() => _RocketPanelState();
}

class _RocketPanelState extends State<RocketPanel> {
  int? _sel;
  Timer? _tick;

  @override
  void initState() {
    super.initState();
    _tick = Timer.periodic(const Duration(seconds: 1), (_) {
      final until = (widget.rocket['buffUntil'] as num?)?.toInt() ?? 0;
      if (mounted && until > DateTime.now().millisecondsSinceEpoch) setState(() {});
    });
  }

  @override
  void dispose() {
    _tick?.cancel();
    super.dispose();
  }

  String _left(int ms) {
    final s = (ms / 1000).ceil().clamp(0, 359999).toInt();
    return '${(s ~/ 60).toString().padLeft(2, '0')}:${(s % 60).toString().padLeft(2, '0')}';
  }

  void _showRules() {
    final t = rocketTheme(_sel ?? 1);
    showDialog<void>(
      context: context,
      builder: (ctx) => Dialog(
        backgroundColor: t.panel.last,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24), side: BorderSide(color: t.accent.withValues(alpha: 0.6))),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 18, 20, 12),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Center(child: Text(tx('Kurallar'), style: const TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.w900))),
            const SizedBox(height: 12),
            Flexible(
              child: SingleChildScrollView(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  for (var i = 0; i < widget.rules.length; i++)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: Text('${i + 1}. ${tx(widget.rules[i])}', style: const TextStyle(color: Colors.white70, fontSize: 13, height: 1.4)),
                    ),
                ]),
              ),
            ),
            Align(alignment: Alignment.centerRight, child: TextButton(onPressed: () => Navigator.pop(ctx), child: Text(tx('Tamam'), style: TextStyle(color: t.accent)))),
          ]),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final r = widget.rocket;
    final levels = listOf(r['levels']);
    final cur = (r['level'] as num?)?.toInt() ?? 1;
    final sel = _sel ?? cur;
    final lv = levels.isEmpty ? <String, dynamic>{'level': cur, 'state': 'active', 'fuel': r['fuel'], 'target': r['target']} : levels.firstWhere((x) => x['level'] == sel, orElse: () => levels.first);
    final state = '${lv['state']}';
    final t = rocketTheme(sel);
    final pct = state == 'done' ? 1.0 : rocketRatio(lv['fuel'], lv['target']);
    final until = (r['buffUntil'] as num?)?.toInt() ?? 0;
    final buffMs = until - DateTime.now().millisecondsSinceEpoch;
    final top = listOf(r['top']);
    final rewards = mapOf(lv['rewards']) ?? const {};
    final mvp = listOf(rewards['mvp']);
    final pool = listOf(rewards['pool']);
    final total = levels.isEmpty ? 5 : levels.length;
    final maxH = MediaQuery.sizeOf(context).height * 0.86;

    return Dialog(
      backgroundColor: Colors.transparent,
      insetPadding: const EdgeInsets.symmetric(horizontal: 22, vertical: 24),
      child: ConstrainedBox(
        constraints: BoxConstraints(maxHeight: maxH, maxWidth: 380),
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 250),
          decoration: BoxDecoration(
            gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: t.panel),
            borderRadius: BorderRadius.circular(28),
            border: Border.all(color: t.accent.withValues(alpha: 0.7), width: 1.5),
            boxShadow: [BoxShadow(color: t.glow.withValues(alpha: 0.35), blurRadius: 30)],
          ),
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(20, 10, 20, 20),
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Row(children: [
                _roundIcon(Icons.question_mark_rounded, widget.rules.isEmpty ? null : _showRules, tx('Kurallar')),
                const Spacer(),
                _roundIcon(Icons.close_rounded, widget.onClose, tx('Kapat')),
              ]),
              // Seviye seçici: küçük roket görselleri.
              Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                for (final l in levels) _levelThumb(l, sel),
              ]),
              const SizedBox(height: 6),
              Center(
                child: Stack(alignment: Alignment.center, children: [
                  RocketArt(level: sel, size: 150, dim: state == 'locked', glow: true),
                  if (state == 'locked') const Icon(Icons.lock_rounded, color: Colors.white, size: 44),
                  if (state == 'done')
                    Positioned(
                      bottom: 10,
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
                        decoration: BoxDecoration(color: Colors.black.withValues(alpha: 0.55), borderRadius: BorderRadius.circular(14), border: Border.all(color: t.accent)),
                        child: Text(tx('Patladı'), style: TextStyle(color: t.accent, fontWeight: FontWeight.w900, fontSize: 12)),
                      ),
                    ),
                ]),
              ),
              const SizedBox(height: 6),
              Text('${tx('Oda Roketi')} · Lv.$sel/$total', textAlign: TextAlign.center, style: const TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.w900)),
              const SizedBox(height: 14),
              RocketBar(value: pct, colors: t.bar, height: 12),
              const SizedBox(height: 8),
              Text('${fmtCompact(lv['fuel'], decimals: 0)} / ${fmtCompact(lv['target'], trim: true)}', textAlign: TextAlign.center, style: const TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.w900)),
              if (state == 'active' && buffMs > 0) ...[
                const SizedBox(height: 10),
                Container(
                  padding: const EdgeInsets.symmetric(vertical: 7, horizontal: 10),
                  decoration: BoxDecoration(
                    gradient: const LinearGradient(colors: [Color(0xFFFF8A00), Color(0xFFFF3D00)]),
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                    const Icon(Icons.local_fire_department_rounded, color: Colors.white, size: 18),
                    const SizedBox(width: 6),
                    Text('${tx('BUFF aktif: yakıt 2 kat')} · ${_left(buffMs)}', style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w900, fontSize: 12.5)),
                  ]),
                ),
              ],
              const SizedBox(height: 12),
              _rewardsRow(mvp, pool, t),
              const SizedBox(height: 12),
              Text(
                state == 'locked'
                    ? tx('Önceki seviye patlayınca açılır.')
                    : tx('Bu odada gönderilen her hediye roketi doldurur. Roket patlayınca katkı verenlere ödüller dağıtılır.'),
                textAlign: TextAlign.center,
                style: const TextStyle(color: Colors.white70, fontSize: 13.5, height: 1.4),
              ),
              if (state == 'active' && top.isNotEmpty) ...[
                const SizedBox(height: 14),
                Row(mainAxisAlignment: MainAxisAlignment.center, children: [for (final x in top.take(3)) _topUser(x)]),
              ],
              if (state == 'active') ...[
                const SizedBox(height: 8),
                Text('${tx('Senin katkın')}: ${fmtCompact(r['myFuel'])}', textAlign: TextAlign.center, style: TextStyle(color: t.accent, fontSize: 12.5, fontWeight: FontWeight.w800)),
              ],
              const SizedBox(height: 16),
              GestureDetector(
                onTap: widget.onClose,
                child: Container(
                  height: 50,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    gradient: LinearGradient(colors: [t.bar.first, t.glow]),
                    borderRadius: BorderRadius.circular(25),
                    boxShadow: [BoxShadow(color: t.glow.withValues(alpha: 0.5), blurRadius: 14, offset: const Offset(0, 4))],
                  ),
                  child: Text(tx('Tamam'), style: const TextStyle(color: Colors.white, fontSize: 17, fontWeight: FontWeight.w900, shadows: [Shadow(color: Colors.black38, blurRadius: 3)])),
                ),
              ),
            ]),
          ),
        ),
      ),
    );
  }

  Widget _roundIcon(IconData icon, VoidCallback? onTap, String tip) => Tooltip(
        message: tip,
        child: InkResponse(
          onTap: onTap,
          radius: 22,
          child: Container(
            width: 34,
            height: 34,
            decoration: BoxDecoration(color: Colors.white.withValues(alpha: onTap == null ? 0.04 : 0.1), shape: BoxShape.circle),
            child: Icon(icon, color: Colors.white.withValues(alpha: onTap == null ? 0.3 : 0.85), size: 20),
          ),
        ),
      );

  Widget _levelThumb(Map<String, dynamic> l, int sel) {
    final n = (l['level'] as num?)?.toInt() ?? 1;
    final on = n == sel;
    final st = '${l['state']}';
    final t = rocketTheme(n);
    return GestureDetector(
      onTap: () => setState(() => _sel = n),
      child: Container(
        margin: const EdgeInsets.symmetric(horizontal: 4),
        padding: const EdgeInsets.all(2),
        decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: on ? t.accent : Colors.transparent, width: 2)),
        child: Stack(alignment: Alignment.center, children: [
          RocketArt(level: n, size: on ? 42 : 36, dim: st == 'locked', animate: false),
          if (st == 'done')
            Positioned(right: 0, bottom: 0, child: Icon(Icons.check_circle_rounded, color: t.accent, size: 14)),
          Positioned(
            bottom: -1,
            child: Text('$n', style: const TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.w900, shadows: [Shadow(color: Colors.black, blurRadius: 3)])),
          ),
        ]),
      ),
    );
  }

  Widget _rewardsRow(List<Map<String, dynamic>> mvp, List<Map<String, dynamic>> pool, RocketTheme t) {
    if (mvp.isEmpty && pool.isEmpty) {
      return Container(
        padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 12),
        decoration: BoxDecoration(color: Colors.white.withValues(alpha: 0.06), borderRadius: BorderRadius.circular(14)),
        child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          Icon(Icons.card_giftcard_rounded, color: t.accent, size: 18),
          const SizedBox(width: 8),
          Flexible(child: Text(tx('Ödüller yakında eklenecek'), style: const TextStyle(color: Colors.white70, fontSize: 13, fontWeight: FontWeight.w700))),
        ]),
      );
    }
    return SizedBox(
      height: 92,
      child: ListView(
        scrollDirection: Axis.horizontal,
        children: [
          for (final it in mvp) _RewardTile(item: it, mvp: true, theme: t),
          for (final it in pool) _RewardTile(item: it, mvp: false, theme: t),
        ],
      ),
    );
  }

  Widget _topUser(Map<String, dynamic> x) {
    final rank = (x['rank'] as num?)?.toInt() ?? 0;
    const medal = [Color(0xFFFFD54F), Color(0xFFCFD8DC), Color(0xFFE0A06A)];
    final c = medal[(rank - 1).clamp(0, 2).toInt()];
    final u = mapOf(x['user']);
    return Container(
      width: 84,
      margin: const EdgeInsets.symmetric(horizontal: 4),
      child: Column(children: [
        Stack(clipBehavior: Clip.none, alignment: Alignment.topCenter, children: [
          Container(
            padding: const EdgeInsets.all(2),
            decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: c, width: 2)),
            child: UserAvatar(user: u, radius: rank == 1 ? 22 : 19),
          ),
          Positioned(
            bottom: -6,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 6),
              decoration: BoxDecoration(color: c, borderRadius: BorderRadius.circular(8)),
              child: Text('$rank', style: const TextStyle(color: Color(0xFF2A1A00), fontSize: 10, fontWeight: FontWeight.w900)),
            ),
          ),
        ]),
        const SizedBox(height: 8),
        Text('${u?['displayName'] ?? ''}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white, fontSize: 11, fontWeight: FontWeight.w700)),
        Text(fmtCompact(x['fuel']), style: const TextStyle(color: Colors.white60, fontSize: 10.5)),
      ]),
    );
  }
}

class _RewardTile extends StatelessWidget {
  final Map<String, dynamic> item;
  final bool mvp;
  final RocketTheme theme;
  const _RewardTile({required this.item, required this.mvp, required this.theme});

  @override
  Widget build(BuildContext context) {
    final url = Api.absoluteUrl(item['imageUrl'] as String?);
    final kind = item['kind'];
    final isCoin = kind == 'coin';
    final isWip = kind == 'wip';
    final days = tx('{n} gün', {'n': item['days']});
    final fallback = Icon(isCoin ? Icons.monetization_on_rounded : (isWip ? Icons.workspace_premium_rounded : Icons.card_giftcard_rounded), color: isCoin ? const Color(0xFFFFD54F) : theme.accent);
    return Container(
      width: 76,
      margin: const EdgeInsets.only(right: 8),
      padding: const EdgeInsets.fromLTRB(4, 6, 4, 4),
      decoration: BoxDecoration(
        color: Colors.white.withValues(alpha: 0.07),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: mvp ? const Color(0xFFFFD54F) : Colors.white.withValues(alpha: 0.14)),
      ),
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        SizedBox(
          width: 42,
          height: 42,
          child: url == null ? fallback : NetImg(url, width: 42, height: 42, fit: BoxFit.contain, errorBuilder: (_, __, ___) => fallback),
        ),
        const SizedBox(height: 3),
        Text(isCoin ? 'X${item['coins']}' : '${item['name'] ?? ''}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.w700)),
        Text(isCoin ? (mvp ? 'MVP' : 'Coin') : (mvp ? 'MVP · $days' : days), style: TextStyle(color: mvp ? const Color(0xFFFFD54F) : Colors.white60, fontSize: 9.5)),
      ]),
    );
  }
}
