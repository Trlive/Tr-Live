import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../l10n/l10n.dart';
import 'crown_icon.dart';

/// Açılış marka gösterimi: logo + "TR Live" yazısı, en fazla 5 sn, "Geç" ile hemen kapanır.
///
/// Açılışı YAVAŞLATMAZ: ana sayfanın üstüne bindirilen bir katmandır; ana sayfa altta yüklenmeye devam eder.
/// İşletim sisteminin kendi açılış ekranının yerine geçmez (Android 12+ / iOS kuralları), ondan sonra gelir.
/// Sıklık yönetim panelinden (`brandIntroMode`): first = yalnız ilk kurulumda (varsayılan), daily, always, off.
/// Ağı beklememek için son bilinen ayar telefonda saklanır; ilk kurulumda varsayılan (first) kullanılır.
/// Görselleri kodla çizilir; APK'ya dosya eklenmez. "Animasyonları azalt" açıksa gösterilmez.
class BrandIntro {
  static const _kLast = 'brand_intro_last_ms';
  static const _kMode = 'brand_intro_mode';
  static const _kSecs = 'brand_intro_secs';
  static const modes = {'first', 'daily', 'always', 'off'};

  /// Şimdi gösterilmeli mi? [lastMs]: son gösterim (yoksa hiç gösterilmemiş).
  static bool due(String mode, int? lastMs, DateTime now) {
    switch (mode) {
      case 'off':
        return false;
      case 'always':
        return true;
      case 'daily':
        if (lastMs == null) return true;
        final l = DateTime.fromMillisecondsSinceEpoch(lastMs);
        return l.year != now.year || l.month != now.month || l.day != now.day;
      default: // first
        return lastMs == null;
    }
  }

  static int clampSeconds(Object? v) => ((v is num ? v.toInt() : int.tryParse('$v') ?? 5)).clamp(2, 5).toInt();

  /// `/api/app/config` yanıtındaki `brandIntro` bir sonraki açılış için saklanır.
  static Future<void> remember(Map<String, dynamic>? config) async {
    final b = config?['brandIntro'];
    if (b is! Map) return;
    try {
      final sp = await SharedPreferences.getInstance();
      final mode = '${b['mode']}';
      if (modes.contains(mode)) await sp.setString(_kMode, mode);
      await sp.setInt(_kSecs, clampSeconds(b['seconds']));
    } catch (_) {}
  }

  /// Zamanı geldiyse [overlay] üstünde gösterir. Önce "gösterildi" kaydedilir: gösterim sırasında
  /// uygulama kapanırsa bir sonraki açılış yine takılmaz.
  static Future<bool> maybeShow(OverlayState overlay, {DateTime Function() now = DateTime.now}) async {
    try {
      if (MediaQuery.maybeDisableAnimationsOf(overlay.context) ?? false) return false;
      final sp = await SharedPreferences.getInstance();
      final mode = sp.getString(_kMode) ?? 'first';
      final t = now();
      if (!due(mode, sp.getInt(_kLast), t)) return false;
      await sp.setInt(_kLast, t.millisecondsSinceEpoch);
      if (!overlay.mounted) return false;
      show(overlay, seconds: clampSeconds(sp.getInt(_kSecs) ?? 5));
      return true;
    } catch (_) {
      return false;
    }
  }

  static void show(OverlayState overlay, {int seconds = 5}) {
    late final OverlayEntry entry;
    entry = OverlayEntry(builder: (_) => BrandIntroView(seconds: seconds, onDone: () {
      if (entry.mounted) entry.remove();
    }));
    overlay.insert(entry);
  }
}

class BrandIntroView extends StatefulWidget {
  final int seconds;
  final VoidCallback onDone;
  const BrandIntroView({super.key, this.seconds = 5, required this.onDone});

  @override
  State<BrandIntroView> createState() => _BrandIntroViewState();
}

class _BrandIntroViewState extends State<BrandIntroView> with TickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: Duration(seconds: widget.seconds))..forward();
  late final AnimationController _out = AnimationController(vsync: this, duration: const Duration(milliseconds: 320));
  bool _closing = false;

  @override
  void initState() {
    super.initState();
    _c.addStatusListener((s) {
      if (s == AnimationStatus.completed) _close();
    });
  }

  Future<void> _close() async {
    if (_closing) return;
    _closing = true;
    await _out.forward();
    if (mounted) widget.onDone();
  }

  @override
  void dispose() {
    _c.dispose();
    _out.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final total = widget.seconds * 1000.0;
    return AnimatedBuilder(
      animation: Listenable.merge([_c, _out]),
      builder: (context, _) {
        final ms = _c.value * total;
        double seg(double a, double b) => ((ms - a) / (b - a)).clamp(0.0, 1.0);
        final crown = Curves.easeOutBack.transform(seg(0, 700));
        final title = Curves.easeOutCubic.transform(seg(350, 1050));
        final tag = Curves.easeOut.transform(seg(900, 1500));
        final shine = seg(1100, 2300);
        final left = (widget.seconds - (ms / 1000)).ceil().clamp(1, widget.seconds);
        return Opacity(
          opacity: 1 - _out.value,
          child: Material(
            color: Colors.transparent,
            child: Container(
              decoration: const BoxDecoration(
                gradient: RadialGradient(center: Alignment(0, -0.2), radius: 1.1, colors: [Color(0xFF2A2110), Color(0xFF0B0907), Color(0xFF000000)], stops: [0, 0.55, 1]),
              ),
              child: SafeArea(
                child: Stack(children: [
                  Positioned.fill(child: CustomPaint(painter: _RaysPainter(_c.value))),
                  Center(
                    child: Column(mainAxisSize: MainAxisSize.min, children: [
                      Transform.scale(scale: 0.4 + 0.6 * crown, child: Opacity(opacity: crown.clamp(0.0, 1.0), child: const CrownIcon(size: 120))),
                      const SizedBox(height: 18),
                      Opacity(
                        opacity: title,
                        child: Transform.translate(
                          offset: Offset(0, 16 * (1 - title)),
                          child: ShaderMask(
                            blendMode: BlendMode.srcIn,
                            shaderCallback: (r) => LinearGradient(
                              colors: const [Color(0xFFB87408), Color(0xFFFFE27A), Color(0xFFFFFFFF), Color(0xFFFFE27A), Color(0xFFB87408)],
                              stops: [0, (shine - 0.15).clamp(0.0, 1.0), shine, (shine + 0.15).clamp(0.0, 1.0), 1],
                            ).createShader(r),
                            child: const Text('TR Live', style: TextStyle(fontSize: 46, fontWeight: FontWeight.w900, letterSpacing: 2, color: Colors.white)),
                          ),
                        ),
                      ),
                      const SizedBox(height: 10),
                      Opacity(
                        opacity: tag,
                        child: Text(tx('Sesli ve görüntülü sohbet'), style: TextStyle(color: Colors.white.withValues(alpha: 0.72), fontSize: 15, letterSpacing: 1.2)),
                      ),
                    ]),
                  ),
                  Positioned(
                    top: 12,
                    right: 16,
                    child: GestureDetector(
                      key: const ValueKey('brand_intro_skip'),
                      behavior: HitTestBehavior.opaque,
                      onTap: _close,
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 7),
                        decoration: BoxDecoration(color: Colors.white.withValues(alpha: 0.14), borderRadius: BorderRadius.circular(18), border: Border.all(color: Colors.white24)),
                        child: Text(tx('Geç {n}', {'n': '$left'}), style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700, fontSize: 13)),
                      ),
                    ),
                  ),
                ]),
              ),
            ),
          ),
        );
      },
    );
  }
}

/// Logonun arkasında yavaşça dönen altın ışık hüzmeleri.
class _RaysPainter extends CustomPainter {
  final double t;
  _RaysPainter(this.t);

  @override
  void paint(Canvas canvas, Size size) {
    final c = Offset(size.width / 2, size.height * 0.40);
    final r = size.longestSide * 0.7;
    final p = Paint()..color = const Color(0xFFFFD36B).withValues(alpha: 0.05);
    for (var i = 0; i < 12; i++) {
      final a = i * math.pi / 6 + t * 0.8;
      final path = Path()
        ..moveTo(c.dx, c.dy)
        ..lineTo(c.dx + r * math.cos(a - 0.08), c.dy + r * math.sin(a - 0.08))
        ..lineTo(c.dx + r * math.cos(a + 0.08), c.dy + r * math.sin(a + 0.08))
        ..close();
      canvas.drawPath(path, p);
    }
  }

  @override
  bool shouldRepaint(_RaysPainter o) => o.t != t;
}
