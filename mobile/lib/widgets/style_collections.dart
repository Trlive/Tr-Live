import 'dart:math' as math;
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'fig.dart';
import 'style_cosmetics.dart';

// Mağazanın iki koleksiyonu: "Safir Taç" (safir + altın + gümüş) ve "Kızıl Hilal" (kızıl + altın, ay yıldız). Her dalda birer
// eşya vardır; anahtarlar 'style:<dal>_sapphire' ve 'style:<dal>_crescent' (migration 174):
//   frame_ profil çerçevesi · bubble_ sohbet balonu · entry_ giriş efekti · card_ profil kartı · wave_ mikrofon dalgası
//   ride_ araç · room_ oda kartı · live_ yayın çerçevesi (son ikisi ornaments.dart'ta)
// Kabartma parçalar assets/figma/ altındaki görsellerdir; ışık, parıltı ve hareket burada çizilir.

enum StyleSet {
  sapphire('safir', StylePalette(Color(0xFF2F7BFF), Color(0xFFBFE4FF), Color(0xFF0B2A86))),
  crescent('hilal', StylePalette(Color(0xFFF0283C), Color(0xFFFFD98A), Color(0xFF7A0714)));

  /// Görsel adlarındaki ek (cerceve_safir, amblem_hilal …).
  final String art;
  final StylePalette pal;
  const StyleSet(this.art, this.pal);

  static StyleSet? of(String? key) => key == null
      ? null
      : key.endsWith('_sapphire')
          ? sapphire
          : key.endsWith('_crescent')
              ? crescent
              : null;

  /// Koyu zemin geçişi (balon, kart).
  List<Color> get ground => this == sapphire ? const [Color(0xFF16409E), Color(0xFF0A1D5C), Color(0xFF050B2B)] : const [Color(0xFF9C1022), Color(0xFF540713), Color(0xFF1F0207)];
}

const _goldLine = [Color(0xFFB8740E), Color(0xFFFFF3B0), Color(0xFFF2B92A), Color(0xFFFFE9A3), Color(0xFFB8740E)];

/// Hilal ve yıldız (ağzı sağda), merkezi [c], hilal yarıçapı [r].
void paintCrescentStar(Canvas canvas, Offset c, double r, {required Color moon, required Color star, double turn = 0}) {
  canvas.save();
  canvas.translate(c.dx, c.dy);
  canvas.rotate(turn);
  final path = Path.combine(
    PathOperation.difference,
    Path()..addOval(Rect.fromCircle(center: Offset.zero, radius: r)),
    Path()..addOval(Rect.fromCircle(center: Offset(r * 0.36, 0), radius: r * 0.80)),
  );
  canvas.drawPath(path, Paint()..color = moon);
  canvas.drawPath(starPath(Offset(r * 0.60, 0), r * 0.42, turn: math.pi / 2), Paint()..color = star);
  canvas.restore();
}

Path starPath(Offset c, double r, {double turn = 0}) {
  final p = Path();
  for (var i = 0; i < 10; i++) {
    final a = turn - math.pi / 2 + i * math.pi / 5;
    final q = c + Offset(math.cos(a), math.sin(a)) * (i.isEven ? r : r * 0.42);
    i == 0 ? p.moveTo(q.dx, q.dy) : p.lineTo(q.dx, q.dy);
  }
  return p..close();
}

/// Kesme taş (sekizgen): üst yüzler açık, alt yüzler koyu.
void paintGem(Canvas canvas, Offset c, double r, StylePalette pal, {double turn = 0, double alpha = 1}) {
  final o = [for (var i = 0; i < 8; i++) c + Offset.fromDirection(turn + math.pi / 8 + i * math.pi / 4, r)];
  final n = [for (var i = 0; i < 8; i++) c + Offset.fromDirection(turn + math.pi / 8 + i * math.pi / 4, r * 0.52)];
  for (var i = 0; i < 8; i++) {
    final j = (i + 1) % 8;
    final mid = turn + math.pi / 4 + i * math.pi / 4;
    final k = (1 - math.sin(mid + 0.7)) / 2; // sol üst yüz parlak
    canvas.drawPath(Path()..addPolygon([o[i], o[j], n[j], n[i]], true), Paint()..color = Color.lerp(pal.deep, pal.light, k)!.withValues(alpha: alpha));
  }
  canvas.drawPath(Path()..addPolygon(n, true), Paint()..color = Color.lerp(pal.main, pal.light, 0.35)!.withValues(alpha: alpha));
}

// ---------------------------------------------------------------- Profil çerçevesi

/// Kabartma çerçeve görseli + taşların üstünde gezinen parıltı. Fotoğrafın kenarı görselde yarıçapın 1/1,42'sindedir.
class SetFrame extends StatefulWidget {
  final StyleSet set;
  final double avatarRadius;
  const SetFrame({super.key, required this.set, required this.avatarRadius});

  @override
  State<SetFrame> createState() => _SetFrameState();
}

class _SetFrameState extends StyleLoopState<SetFrame> {
  @override
  Duration get period => const Duration(milliseconds: 4200);

  @override
  Widget build(BuildContext context) {
    final d = widget.avatarRadius * 2.84;
    return IgnorePointer(
      child: OverflowBox(
        minWidth: d,
        maxWidth: d,
        minHeight: d,
        maxHeight: d,
        child: RepaintBoundary(
          child: Stack(fit: StackFit.expand, children: [
            Fig('cerceve_${widget.set.art}', fit: BoxFit.fill),
            CustomPaint(painter: _FrameSparkle(loop)),
          ]),
        ),
      ),
    );
  }
}

class _FrameSparkle extends CustomPainter {
  final Animation<double> loop;
  _FrameSparkle(this.loop) : super(repaint: loop);

  // Parıltının durduğu yerler (kutunun merkezine göre, yarı kenarın oranı): taç / ay, alt taş, iki yan taş, iki tüy ucu.
  static const _spots = [Offset(-0.10, -0.80), Offset(-0.03, 0.75), Offset(0.58, 0.46), Offset(-0.60, 0.46), Offset(0.80, -0.30), Offset(-0.80, -0.30)];

  @override
  void paint(Canvas canvas, Size size) {
    final h = size.shortestSide / 2;
    final c = size.center(Offset.zero);
    for (var i = 0; i < _spots.length; i++) {
      final p = (loop.value + i / _spots.length) % 1;
      if (p > 0.3) continue;
      final k = math.sin(math.pi * p / 0.3);
      styleSparkle(canvas, c + _spots[i] * h, h * 0.17 * k, Colors.white.withValues(alpha: 0.95 * k));
    }
  }

  @override
  bool shouldRepaint(_FrameSparkle o) => o.loop != loop;
}

// ---------------------------------------------------------------- Mikrofon dalgası

/// safir: çevrede dizili mavi-beyaz kristaller sese göre uzar. hilal: altın uçlu kızıl alevler + dönen iki ay yıldız.
class SetWavePainter extends CustomPainter {
  final StyleSet set;
  final double t;
  final double level;
  SetWavePainter(this.set, this.t, this.level);

  @override
  void paint(Canvas canvas, Size size) {
    final c = size.center(Offset.zero);
    final outer = size.shortestSide / 2;
    final inner = outer / 1.5;
    final gap = outer - inner;
    final pal = set.pal;
    final energy = 0.35 + level * 0.65;
    // Dışa açılan iki ince halka.
    for (var i = 0; i < 2; i++) {
      final p = (t + i / 2) % 1;
      canvas.drawCircle(
        c,
        inner + gap * p,
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1 + (1 - p) * outer * 0.035
          ..color = Color.lerp(pal.light, pal.main, p)!.withValues(alpha: (1 - p) * 0.8 * energy),
      );
    }
    final n = set == StyleSet.sapphire ? 28 : 24;
    for (var i = 0; i < n; i++) {
      final a = i / n * math.pi * 2 - math.pi / 2;
      final wob = (math.sin(a * 4 + t * math.pi * 4) + math.sin(a * 7 - t * math.pi * 2) * 0.6 + 1.6) / 3.2;
      final len = gap * (0.24 + 0.70 * wob * energy);
      final d = Offset(math.cos(a), math.sin(a));
      final q = Offset(-d.dy, d.dx);
      final base = c + d * (inner + 1);
      final tip = base + d * len;
      if (set == StyleSet.sapphire) {
        // Kristal: iki yüzlü eşkenar dörtgen, bir yüzü açık bir yüzü koyu.
        final w = outer * (i.isEven ? 0.052 : 0.036);
        final m = base + d * len * 0.38;
        final light = i.isEven ? pal.light : Colors.white;
        canvas.drawPath(Path()..addPolygon([base, m + q * w, tip], true), Paint()..color = light.withValues(alpha: 0.95));
        canvas.drawPath(Path()..addPolygon([base, m - q * w, tip], true), Paint()..color = (i.isEven ? pal.main : const Color(0xFF9CC4FF)).withValues(alpha: 0.95));
      } else {
        // Alev: dibi kızıl, ucu altın.
        final w = outer * 0.060;
        final bend = q * (math.sin(a * 3 + t * math.pi * 4) * outer * 0.045);
        final flame = Path()
          ..moveTo((base + q * w).dx, (base + q * w).dy)
          ..quadraticBezierTo((base + d * len * 0.55 + q * w * 0.9 + bend).dx, (base + d * len * 0.55 + q * w * 0.9 + bend).dy, (tip + bend).dx, (tip + bend).dy)
          ..quadraticBezierTo((base + d * len * 0.55 - q * w * 0.9 + bend).dx, (base + d * len * 0.55 - q * w * 0.9 + bend).dy, (base - q * w).dx, (base - q * w).dy)
          ..close();
        canvas.drawPath(flame, Paint()..shader = ui.Gradient.linear(base, tip, [pal.main, pal.light]));
      }
    }
    // İç halka: altın.
    canvas.drawCircle(
      c,
      inner + 1.5,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = math.max(2, outer * 0.045)
        ..shader = SweepGradient(colors: _goldLine, transform: GradientRotation(t * math.pi * 2)).createShader(Rect.fromCircle(center: c, radius: inner)),
    );
    // Halkanın üstünde dönen süsler.
    final orbit = inner + outer * 0.02;
    for (var i = 0; i < (set == StyleSet.sapphire ? 3 : 2); i++) {
      final a = t * math.pi * 2 + i * math.pi * 2 / (set == StyleSet.sapphire ? 3 : 2);
      final p = c + Offset(math.cos(a), math.sin(a)) * orbit;
      if (set == StyleSet.sapphire) {
        canvas.drawCircle(p, outer * 0.085, Paint()..color = const Color(0xFFF2B92A));
        paintGem(canvas, p, outer * 0.066, pal);
      } else {
        canvas.drawCircle(p, outer * 0.105, Paint()..color = const Color(0xFFF2B92A));
        canvas.drawCircle(p, outer * 0.085, Paint()..color = const Color(0xFFB40F20));
        paintCrescentStar(canvas, p - Offset(outer * 0.014, 0), outer * 0.056, moon: Colors.white, star: Colors.white);
      }
    }
  }

  @override
  bool shouldRepaint(SetWavePainter o) => o.t != t || o.level != level || o.set != set;
}

// ---------------------------------------------------------------- Sohbet balonu

class SetBubble extends StatelessWidget {
  final StyleSet set;
  final Widget child;
  final BoxConstraints? constraints;
  const SetBubble({super.key, required this.set, required this.child, this.constraints});

  @override
  Widget build(BuildContext context) {
    return Stack(clipBehavior: Clip.none, children: [
      CustomPaint(
        painter: _BubblePainter(set),
        child: Container(constraints: constraints, padding: const EdgeInsets.fromLTRB(15, 10, 20, 10), child: child),
      ),
      Positioned(right: -7, top: -13, child: IgnorePointer(child: Fig('amblem_${set.art}', width: 46, height: 23))),
    ]);
  }
}

class _BubblePainter extends CustomPainter {
  final StyleSet set;
  _BubblePainter(this.set);

  @override
  void paint(Canvas canvas, Size size) {
    final rect = Offset.zero & size;
    final rr = RRect.fromRectAndRadius(rect.deflate(1), const Radius.circular(15));
    canvas.drawRRect(rr.shift(const Offset(0, 1.5)), Paint()..color = set.pal.main.withValues(alpha: 0.45)..maskFilter = const MaskFilter.blur(BlurStyle.normal, 5));
    canvas.drawRRect(rr, Paint()..shader = LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [set.ground[0], set.ground[1]]).createShader(rect));
    canvas.save();
    canvas.clipRRect(rr);
    // Üst yarıda cam parlaklığı.
    canvas.drawRect(Rect.fromLTWH(0, 0, size.width, size.height * 0.46),
        Paint()..shader = LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Colors.white.withValues(alpha: 0.20), Colors.white.withValues(alpha: 0.02)]).createShader(Rect.fromLTWH(0, 0, size.width, size.height * 0.46)));
    // Köşede soluk desen: yazıyı örtmez.
    final p = Offset(size.width - 16, size.height - 6);
    if (set == StyleSet.sapphire) {
      paintGem(canvas, p, 15, set.pal, alpha: 0.28);
    } else {
      paintCrescentStar(canvas, p - const Offset(6, 2), 14, moon: Colors.white.withValues(alpha: 0.16), star: Colors.white.withValues(alpha: 0.16));
    }
    canvas.restore();
    final gold = const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: _goldLine).createShader(rect);
    canvas.drawRRect(rr, Paint()..style = PaintingStyle.stroke..strokeWidth = 1.8..shader = gold);
    canvas.drawRRect(rr.deflate(3), Paint()..style = PaintingStyle.stroke..strokeWidth = 0.6..color = set.pal.light.withValues(alpha: 0.55));
    // Kenarda üç küçük taş.
    for (final o in [Offset(1, size.height / 2), Offset(size.width - 1, size.height / 2), Offset(18, size.height - 1)]) {
      canvas.drawCircle(o, 3.2, Paint()..shader = gold);
      canvas.drawCircle(o, 2, Paint()..color = set == StyleSet.sapphire ? set.pal.light : Colors.white);
    }
  }

  @override
  bool shouldRepaint(_BubblePainter o) => o.set != set;
}

// ---------------------------------------------------------------- Profil kartı zemini

class SetCard extends StatelessWidget {
  final StyleSet set;
  final Animation<double> loop;
  const SetCard({super.key, required this.set, required this.loop});

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(builder: (_, box) {
      final w = box.maxWidth;
      return Stack(fit: StackFit.expand, clipBehavior: Clip.hardEdge, children: [
        CustomPaint(painter: _CardPainter(set, loop)),
        // Amblem, içeriğin arkasında soluk filigran.
        Align(alignment: const Alignment(0, 0.55), child: Opacity(opacity: 0.26, child: Fig('amblem_${set.art}', width: w * 0.92, height: w * 0.46))),
        CustomPaint(painter: _CardRim(set)),
      ]);
    });
  }
}

/// Kartın kenarı: altın şeritli bant, aşağı doğru söner. Kart odanın altına yapışık durur ve üst köşelerinde düğmeler vardır;
/// bu yüzden köşe süsü ve alt kenar yoktur.
class _CardRim extends CustomPainter {
  final StyleSet set;
  _CardRim(this.set);

  @override
  void paint(Canvas canvas, Size size) {
    final r = math.min(20.0, size.shortestSide * 0.18), k = math.min(1.0, size.shortestSide / 160);
    Path rim(double d) => Path()
      ..moveTo(d, size.height)
      ..lineTo(d, r)
      ..arcToPoint(Offset(r, d), radius: Radius.circular(r - d))
      ..lineTo(size.width - r, d)
      ..arcToPoint(Offset(size.width - d, r), radius: Radius.circular(r - d))
      ..lineTo(size.width - d, size.height);
    canvas.saveLayer(Offset.zero & size, Paint());
    void line(double d, double w, Shader shader) => canvas.drawPath(rim(d), Paint()..style = PaintingStyle.stroke..strokeWidth = w..shader = shader);
    final gold = const LinearGradient(begin: Alignment.centerLeft, end: Alignment.centerRight, colors: _goldLine).createShader(Offset.zero & size);
    line(4 * k, 5 * k, LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [set.pal.main, set.pal.deep]).createShader(Offset.zero & size));
    line(1 * k, 2 * k, gold);
    line(7 * k, 1.6 * k, gold);
    for (var i = 1; i < 12; i++) {
      canvas.drawCircle(Offset(size.width * i / 12, 4 * k), 1.3 * k, Paint()..color = Colors.white.withValues(alpha: 0.9));
    }
    // Aşağı doğru sönme.
    canvas.drawRect(Offset.zero & size, Paint()..blendMode = BlendMode.dstIn..shader = const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Colors.white, Colors.white, Color(0x00FFFFFF)], stops: [0, 0.45, 0.95]).createShader(Offset.zero & size));
    canvas.restore();
  }

  @override
  bool shouldRepaint(_CardRim o) => o.set != set;
}

class _CardPainter extends CustomPainter {
  final StyleSet set;
  final Animation<double> loop;
  _CardPainter(this.set, this.loop) : super(repaint: loop);

  @override
  void paint(Canvas canvas, Size size) {
    final t = loop.value;
    final rect = Offset.zero & size;
    canvas.drawRect(rect, Paint()..shader = LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: set.ground).createShader(rect));
    final top = Offset(size.width / 2, size.height * 0.10);
    final glow = Rect.fromCircle(center: top, radius: size.width * 0.75);
    canvas.drawCircle(top, glow.width / 2, Paint()..shader = RadialGradient(colors: [set.pal.main.withValues(alpha: 0.65), set.pal.main.withValues(alpha: 0)]).createShader(glow));
    // Yukarıdan inen ışık huzmeleri, yavaşça salınır.
    for (var i = 0; i < 5; i++) {
      final a = math.pi / 2 + (i - 2) * 0.34 + math.sin((t + i * 0.2) * math.pi * 2) * 0.05;
      final d = Offset(math.cos(a), math.sin(a)), q = Offset(-d.dy, d.dx), far = size.height * 0.95;
      final from = Offset(size.width / 2, -size.height * 0.10);
      canvas.drawPath(
        Path()..addPolygon([from + q * 6, from - q * 6, from + d * far - q * size.width * 0.10, from + d * far + q * size.width * 0.10], true),
        Paint()..shader = ui.Gradient.linear(from, from + d * far, [set.pal.light.withValues(alpha: 0.20), set.pal.light.withValues(alpha: 0)]),
      );
    }
    // Süzülen küçük taşlar / ay yıldızlar.
    for (var i = 0; i < 16; i++) {
      final r = math.Random(i * 4241 + 7);
      final x = r.nextDouble() * size.width, sp = r.nextDouble(), s = 2.5 + r.nextDouble() * 4;
      final y = (1 - (t + sp) % 1) * size.height;
      final a = math.sin(((t + sp) % 1) * math.pi) * 0.7;
      if (set == StyleSet.sapphire) {
        i.isEven ? paintGem(canvas, Offset(x, y), s, set.pal, turn: t * math.pi * 2, alpha: a) : styleSparkle(canvas, Offset(x, y), s * 1.2, Colors.white.withValues(alpha: a));
      } else {
        i % 3 == 0 ? paintCrescentStar(canvas, Offset(x, y), s * 1.2, moon: const Color(0xFFFFD98A).withValues(alpha: a), star: Colors.white.withValues(alpha: a)) : styleSparkle(canvas, Offset(x, y), s, const Color(0xFFFFE9A3).withValues(alpha: a));
      }
    }
  }

  @override
  bool shouldRepaint(_CardPainter o) => o.set != set || o.loop != loop;
}

// ---------------------------------------------------------------- Giriş efekti ve araç (odaya girerken bir kez oynar)

/// 'style:entry_*' giriş efekti ve 'style:ride_*' aracı.
bool isStyleEntrance(String? url) {
  final k = styleKeyOf(url);
  return k != null && (k.startsWith('entry_') || k.startsWith('ride_')) && StyleSet.of(k) != null;
}

/// Bir kez oynayan giriş sahnesi. [repeat]: mağaza önizlemesinde baştan oynar. "Hareketi azalt" açıkken sabit kare durur.
class StyleEntrance extends StatefulWidget {
  final String url;
  final int durationMs;
  final bool repeat;
  const StyleEntrance({super.key, required this.url, this.durationMs = 5000, this.repeat = false});

  @override
  State<StyleEntrance> createState() => _StyleEntranceState();
}

class _StyleEntranceState extends State<StyleEntrance> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, animationBehavior: AnimationBehavior.preserve, duration: Duration(milliseconds: widget.durationMs));

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.maybeDisableAnimationsOf(context) ?? false) {
      _c.stop();
      _c.value = 0.5;
    } else if (!_c.isAnimating && _c.value == 0) {
      widget.repeat ? _c.repeat() : _c.forward();
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final key = styleKeyOf(widget.url) ?? '';
    final set = StyleSet.of(key);
    if (set == null) return const SizedBox.shrink();
    return RepaintBoundary(
      child: LayoutBuilder(builder: (_, box) => key.startsWith('ride_') ? _ride(set, box.biggest) : _entry(set, box.biggest)),
    );
  }

  /// Girişte açılır, sonda söner.
  static double _fade(double t) => math.min(1, math.min(t / 0.08, (1 - t) / 0.12)).clamp(0.0, 1.0).toDouble();

  Widget _entry(StyleSet set, Size box) {
    final w = math.min(box.width * 0.86, box.height * 0.9);
    return AnimatedBuilder(
      animation: _c,
      child: RepaintBoundary(child: Fig('amblem_${set.art}', width: w, height: w / 2)),
      builder: (_, art) {
        final t = _c.value;
        final pop = t < 0.22 ? Curves.elasticOut.transform((t / 0.22).clamp(0.0, 1.0)) : 1.0;
        final leave = t > 0.88 ? (t - 0.88) / 0.12 : 0.0;
        return Stack(fit: StackFit.expand, children: [
          CustomPaint(painter: _EntryPainter(set, t, _fade(t))),
          Align(
            alignment: const Alignment(0, -0.12),
            child: Opacity(
              opacity: _fade(t),
              child: Transform.translate(
                offset: Offset(0, math.sin(t * math.pi * 6) * 4 - leave * 60),
                child: Transform.scale(scale: (0.3 + 0.7 * pop) * (1 + leave * 0.15), child: art),
              ),
            ),
          ),
        ]);
      },
    );
  }

  Widget _ride(StyleSet set, Size box) {
    final s = math.min(box.width * 0.88, box.height * 0.9);
    return AnimatedBuilder(
      animation: _c,
      child: RepaintBoundary(child: Fig('arac_${set.art}', width: s, height: s)),
      builder: (_, art) {
        final t = _c.value;
        const a = 0.26, b = 0.76;
        final travel = (box.width + s) / 2 + 20;
        final dx = t < a
            ? (1 - Curves.easeOutCubic.transform(t / a)) * travel
            : t > b
                ? -Curves.easeInCubic.transform((t - b) / (1 - b)) * travel
                : 0.0;
        final ship = set == StyleSet.crescent;
        final bob = ship ? math.sin(t * math.pi * 5) * s * 0.022 : math.sin(t * math.pi * 34) * s * 0.0035;
        // Dururken tekerlekler durur; giderken yol kadar döner.
        final roll = -(travel - dx) / (s * 0.138);
        return Stack(fit: StackFit.expand, clipBehavior: Clip.none, children: [
          CustomPaint(painter: _RidePainter(set, t, _fade(t), dx, s)),
          Align(
            alignment: const Alignment(0, -0.05),
            child: Transform.translate(
              offset: Offset(dx, bob),
              child: Transform.rotate(
                angle: ship ? math.sin(t * math.pi * 4) * 0.035 : 0,
                child: SizedBox.square(
                  dimension: s,
                  child: ship
                      ? art
                      : Stack(clipBehavior: Clip.none, children: [
                          ?art,
                          // Tekerlekler görselin aynı yerinden kesilip döndürülür (araçlar/yeni.py: merkez ve yarıçap).
                          _wheel(set, s, const Offset(0.62, 0.56), 0.36, roll),
                          _wheel(set, s, const Offset(-0.68, 0.64), 0.28, roll * 0.36 / 0.28),
                        ]),
                ),
              ),
            ),
          ),
        ]);
      },
    );
  }

  static Widget _wheel(StyleSet set, double s, Offset at, double r, double turn) {
    const half = 1.30; // çizimin yarı genişliği (birim)
    final c = Offset((at.dx + half) / (2 * half), (at.dy + half) / (2 * half)) * s;
    final rr = r * 0.90 / (2 * half) * s;
    return Positioned(
      left: c.dx - rr,
      top: c.dy - rr,
      width: rr * 2,
      height: rr * 2,
      child: Transform.rotate(
        angle: turn,
        child: ClipOval(
          child: OverflowBox(
            alignment: Alignment.topLeft,
            minWidth: s,
            maxWidth: s,
            minHeight: s,
            maxHeight: s,
            child: Transform.translate(offset: Offset(rr - c.dx, rr - c.dy), child: Fig('arac_${set.art}', width: s, height: s)),
          ),
        ),
      ),
    );
  }
}

/// Amblemin arkası: kararan zemin, dönen ışınlar, açılan halka, yağan taşlar / ay yıldızlar.
class _EntryPainter extends CustomPainter {
  final StyleSet set;
  final double t;
  final double fade;
  _EntryPainter(this.set, this.t, this.fade);

  @override
  void paint(Canvas canvas, Size size) {
    final c = Offset(size.width / 2, size.height * 0.44);
    final R = size.shortestSide;
    final pal = set.pal;
    canvas.drawRect(Offset.zero & size, Paint()..shader = RadialGradient(center: const Alignment(0, -0.12), radius: 1.1, colors: [pal.deep.withValues(alpha: 0.62 * fade), Colors.black.withValues(alpha: 0.30 * fade)]).createShader(Offset.zero & size));
    // Işınlar.
    final far = R * 0.95;
    final rays = Paint()..shader = RadialGradient(colors: [pal.light.withValues(alpha: 0.55 * fade), pal.main.withValues(alpha: 0.18 * fade), pal.main.withValues(alpha: 0)], stops: const [0, 0.45, 1]).createShader(Rect.fromCircle(center: c, radius: far));
    for (var i = 0; i < 16; i++) {
      final a = i / 16 * math.pi * 2 + t * 1.4, h = i.isEven ? 0.085 : 0.045;
      canvas.drawPath(Path()..addPolygon([c, c + Offset.fromDirection(a - h, far), c + Offset.fromDirection(a + h, far)], true), rays);
    }
    final glow = Rect.fromCircle(center: c, radius: R * 0.42);
    canvas.drawCircle(c, R * 0.42, Paint()..shader = RadialGradient(colors: [const Color(0xFFFFF3B0).withValues(alpha: 0.55 * fade), const Color(0x00F2B92A)]).createShader(glow));
    // Çarpma anında açılan altın halkalar.
    for (final at in const [0.06, 0.12]) {
      final p = (t - at) / 0.26;
      if (p <= 0 || p >= 1) continue;
      canvas.drawCircle(c, R * (0.12 + 0.62 * Curves.easeOut.transform(p)), Paint()..style = PaintingStyle.stroke..strokeWidth = 5 * (1 - p) + 1..color = const Color(0xFFFFE9A3).withValues(alpha: (1 - p) * 0.9));
    }
    // Yağan parçalar.
    for (var i = 0; i < 34; i++) {
      final r = math.Random(i * 7919 + 3);
      final sp = 0.7 + r.nextDouble() * 0.7, x = r.nextDouble() * size.width, ph = r.nextDouble();
      final p = (t * sp * 1.5 + ph) % 1;
      final o = Offset(x + math.sin((p + ph) * math.pi * 3) * 14, p * size.height * 1.05 - 10);
      final s = 4.0 + r.nextDouble() * 6, a = math.sin(p * math.pi) * fade;
      switch (i % 3) {
        case 0 when set == StyleSet.sapphire:
          paintGem(canvas, o, s, pal, turn: p * 6, alpha: a);
        case 0:
          paintCrescentStar(canvas, o, s * 1.15, moon: const Color(0xFFFFD98A).withValues(alpha: a), star: Colors.white.withValues(alpha: a), turn: math.sin(p * 6) * 0.5);
        case 1:
          styleSparkle(canvas, o, s, Colors.white.withValues(alpha: a));
        default:
          canvas.drawCircle(o, s * 0.28, Paint()..color = const Color(0xFFFFE08A).withValues(alpha: a));
      }
    }
  }

  @override
  bool shouldRepaint(_EntryPainter o) => o.t != t || o.set != set;
}

/// Aracın arkası: ışık havuzu ve arkada kalan ışıltı izi (araç sola gider, iz sağda kalır).
class _RidePainter extends CustomPainter {
  final StyleSet set;
  final double t;
  final double fade;
  final double dx;
  final double art;
  _RidePainter(this.set, this.t, this.fade, this.dx, this.art);

  @override
  void paint(Canvas canvas, Size size) {
    final c = Offset(size.width / 2 + dx, (size.height - art) / 2 * 0.95 + art / 2);
    final pal = set.pal;
    final glow = Rect.fromCenter(center: c, width: art * 1.35, height: art * 1.1);
    canvas.drawOval(glow, Paint()..shader = RadialGradient(colors: [pal.main.withValues(alpha: 0.55 * fade), pal.main.withValues(alpha: 0)]).createShader(glow));
    // Yer ışığı.
    final road = Rect.fromCenter(center: c + Offset(0, art * 0.385), width: art * 0.95, height: art * 0.11);
    canvas.drawOval(road, Paint()..shader = RadialGradient(colors: [const Color(0xFFFFE9A3).withValues(alpha: 0.55 * fade), const Color(0x00F2B92A)]).createShader(road));
    for (var i = 0; i < 30; i++) {
      final r = math.Random(i * 6101 + 5);
      final p = (t * (1.6 + r.nextDouble()) + r.nextDouble()) % 1;
      final o = c + Offset(art * (0.10 + 0.62 * p), art * (0.36 - 0.60 * r.nextDouble() * (0.4 + p)) + p * p * art * 0.10);
      final a = (1 - p) * fade, s = (3 + r.nextDouble() * 6) * (1 - p * 0.5);
      if (i % 4 == 0) {
        set == StyleSet.sapphire ? paintGem(canvas, o, s, pal, turn: p * 5, alpha: a) : paintCrescentStar(canvas, o, s * 1.2, moon: const Color(0xFFFFD98A).withValues(alpha: a), star: Colors.white.withValues(alpha: a));
      } else {
        styleSparkle(canvas, o, s, (i.isEven ? Colors.white : const Color(0xFFFFE08A)).withValues(alpha: a));
      }
    }
  }

  @override
  bool shouldRepaint(_RidePainter o) => o.t != t || o.dx != dx || o.set != set;
}

/// Mağaza ve çantadaki küçük örnek: sabit görsel + ışık (listede sürekli dönen sahne telefonu yormasın).
class StyleEntranceThumb extends StatelessWidget {
  final String url;
  const StyleEntranceThumb({super.key, required this.url});

  @override
  Widget build(BuildContext context) {
    final key = styleKeyOf(url) ?? '';
    final set = StyleSet.of(key)!;
    final ride = key.startsWith('ride_');
    return LayoutBuilder(builder: (_, box) {
      final s = box.biggest.shortestSide;
      return ClipRRect(
        borderRadius: BorderRadius.circular(s * 0.1),
        child: Stack(alignment: Alignment.center, children: [
          Positioned.fill(child: CustomPaint(painter: ride ? _RidePainter(set, 0.5, 1, 0, s * 0.96) : _EntryPainter(set, 0.4, 1))),
          ride ? Fig('arac_${set.art}', width: s * 0.96, height: s * 0.96) : Transform.translate(offset: Offset(0, -s * 0.06), child: Fig('amblem_${set.art}', width: s * 0.94, height: s * 0.47)),
        ]),
      );
    });
  }
}
