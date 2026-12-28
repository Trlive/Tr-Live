import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'app_theme.dart';

// Alt barın, bölge şeridinin ve ortadaki tacın özgün simgeleri. Hepsi 24×24 birimlik alanda çizilir; ekran ölçüsüne göre
// keskin kalır, dosya eklemez.

enum NavGlyph { voice, feed, crown, messages, profile }

/// Seçili değilken ince çizgili ve soluk; seçilince altınla dolar ve hafifçe büyür.
class NavIcon extends StatelessWidget {
  final NavGlyph glyph;
  final bool selected;
  final double size;
  const NavIcon(this.glyph, {super.key, required this.selected, this.size = 30});

  @override
  Widget build(BuildContext context) {
    final still = MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    final crown = glyph == NavGlyph.crown;
    return TweenAnimationBuilder<double>(
      tween: Tween(end: selected ? 1 : 0),
      duration: still ? Duration.zero : Duration(milliseconds: crown ? 520 : 240),
      curve: crown ? Curves.easeOutBack : Curves.easeOutCubic,
      builder: (_, v, _) => CustomPaint(size: Size.square(crown ? size * 1.5 : size), painter: crown ? CrownPainter(v) : _GlyphPainter(glyph, v)),
    );
  }
}

const _gold = LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFFFFF1B8), Color(0xFFF7C63E), Color(0xFFD98A12)]);

class _GlyphPainter extends CustomPainter {
  final NavGlyph glyph;
  final double v;
  _GlyphPainter(this.glyph, this.v);

  @override
  void paint(Canvas canvas, Size size) {
    final k = v.clamp(0.0, 1.0);
    canvas.save();
    canvas.scale(size.width / 24);
    canvas.translate(12, 12);
    canvas.scale(1 + 0.06 * k);
    canvas.translate(-12, -12);
    const box = Rect.fromLTWH(0, 2, 24, 20);
    if (k > 0) canvas.drawCircle(const Offset(12, 12), 12, Paint()..shader = RadialGradient(colors: [const Color(0xFFF2B92A).withValues(alpha: 0.30 * k), const Color(0x00F2B92A)]).createShader(const Rect.fromLTWH(0, 0, 24, 24)));
    final line = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.7
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round
      ..color = Color.lerp(Pal.textDim, const Color(0xFFF7C63E), k)!;
    final fill = Paint()..shader = _gold.createShader(box)..color = Colors.white.withValues(alpha: k);
    // Dolu parçanın üstündeki ayrıntı: koyu zemin rengi.
    final cut = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.6
      ..strokeCap = StrokeCap.round
      ..color = Color.lerp(Pal.textDim, const Color(0xFF3A2503), k)!;
    void part(Path p) {
      if (k > 0) canvas.drawPath(p, fill);
      if (k < 1) canvas.drawPath(p, line);
    }

    switch (glyph) {
      case NavGlyph.voice:
        // Mikrofon + iki yanda ses dalgası.
        part(Path()..addRRect(RRect.fromRectAndRadius(const Rect.fromLTWH(8.6, 2.6, 6.8, 11.6), const Radius.circular(3.4))));
        canvas.drawPath(Path()..moveTo(6, 11.4)..arcToPoint(const Offset(18, 11.4), radius: const Radius.circular(6), clockwise: false), line);
        canvas.drawLine(const Offset(12, 17.4), const Offset(12, 20.8), line);
        canvas.drawLine(const Offset(9, 20.9), const Offset(15, 20.9), line);
        canvas.drawLine(const Offset(10.7, 6.4), const Offset(13.3, 6.4), cut);
        canvas.drawLine(const Offset(10.7, 9.2), const Offset(13.3, 9.2), cut);
        for (final x in const [2.6, 21.4]) {
          canvas.drawLine(Offset(x, 7.4 - k), Offset(x, 11.4 + k), line);
        }
      case NavGlyph.feed:
        // Üst üste iki kart; öndekinde manzara.
        final back = Path()
          ..moveTo(6.6, 5.2)
          ..lineTo(6.6, 5)
          ..arcToPoint(const Offset(9, 2.8), radius: const Radius.circular(2.4))
          ..lineTo(18.6, 2.8)
          ..arcToPoint(const Offset(21.2, 5.4), radius: const Radius.circular(2.6))
          ..lineTo(21.2, 15)
          ..arcToPoint(const Offset(18.9, 17.4), radius: const Radius.circular(2.4));
        canvas.drawPath(back, line);
        part(Path()..addRRect(RRect.fromRectAndRadius(const Rect.fromLTWH(2.8, 6.8, 14.4, 14.4), const Radius.circular(3.2))));
        canvas.drawCircle(const Offset(7.2, 11.2), 1.25, Paint()..color = cut.color);
        canvas.drawPath(Path()..moveTo(4.6, 18.2)..lineTo(8.6, 14.4)..lineTo(10.8, 16.4)..lineTo(13.2, 13.4)..lineTo(15.6, 16), cut..strokeJoin = StrokeJoin.round);
      case NavGlyph.messages:
        // Konuşma balonu + arkasında ikincisi.
        final b = Path()
          ..moveTo(10, 3)
          ..cubicTo(14.8, 3, 18, 6, 18, 9.8)
          ..cubicTo(18, 13.6, 14.8, 16.6, 10, 16.6)
          ..cubicTo(9, 16.6, 8, 16.45, 7.1, 16.2)
          ..lineTo(3.4, 17.8)
          ..lineTo(4.2, 14.4)
          ..cubicTo(2.7, 13.2, 2, 11.6, 2, 9.8)
          ..cubicTo(2, 6, 5.2, 3, 10, 3)
          ..close();
        canvas.drawPath(
            Path()
              ..moveTo(20.4, 10.4)
              ..cubicTo(21.6, 11.5, 22.1, 12.7, 22.1, 14.1)
              ..cubicTo(22.1, 15.5, 21.5, 16.7, 20.4, 17.7)
              ..lineTo(21, 20.6)
              ..lineTo(17.9, 19.3)
              ..cubicTo(15.9, 19.9, 13.8, 19.7, 12.1, 18.9),
            line);
        part(b);
        for (final x in const [6.5, 10.0, 13.5]) {
          canvas.drawCircle(Offset(x, 9.9), 1.15, Paint()..color = cut.color);
        }
      case NavGlyph.profile:
        part(Path()..addOval(Rect.fromCircle(center: const Offset(12, 7.6), radius: 4.7)));
        part(Path()
          ..moveTo(3.4, 20.2)
          ..cubicTo(3.8, 16.6, 7.2, 14.5, 12, 14.5)
          ..cubicTo(16.8, 14.5, 20.2, 16.6, 20.6, 20.2)
          ..cubicTo(20.7, 20.9, 20.2, 21.4, 19.5, 21.4)
          ..lineTo(4.5, 21.4)
          ..cubicTo(3.8, 21.4, 3.3, 20.9, 3.4, 20.2)
          ..close());
        // Gülümseme.
        canvas.drawPath(Path()..moveTo(10.2, 8.6)..quadraticBezierTo(12, 10.4, 13.8, 8.6), cut);
      case NavGlyph.crown:
        break;
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(_GlyphPainter o) => o.v != v || o.glyph != glyph;
}

/// Ortadaki taç. [open] 0: kapalı, dik duran taç. 1: yaprakları açılmış, içinden ışık saçan, hafif eğik taç.
/// (Yay hareketi 1'i biraz aşabilir.)
class CrownPainter extends CustomPainter {
  final double open;
  CrownPainter(this.open);

  @override
  void paint(Canvas canvas, Size size) {
    final o = open;
    final k = o.clamp(0.0, 1.0);
    canvas.save();
    canvas.scale(size.width / 40);
    if (k > 0) {
      const glow = Rect.fromLTWH(0, 0, 40, 40);
      canvas.drawCircle(const Offset(20, 20), 20, Paint()..shader = RadialGradient(colors: [const Color(0xFFFFC93C).withValues(alpha: 0.42 * k), const Color(0x00F2B92A)]).createShader(glow));
    }
    // Eğilme: tabanın ortasından.
    canvas.translate(20, 30.5);
    canvas.rotate(-0.21 * o);
    const rx = 10.2, ry = 2.9;
    // İçeriden çıkan ışık.
    if (k > 0) {
      final light = Paint()
        ..blendMode = BlendMode.plus
        ..shader = RadialGradient(colors: [const Color(0xFFFFD45A).withValues(alpha: 0.55 * k), const Color(0x00FFD45A)], stops: const [0.35, 1]).createShader(Rect.fromCircle(center: Offset.zero, radius: 27));
      for (var i = -2; i <= 2; i++) {
        final a = -math.pi / 2 + (i + 0.5 * i.sign) * 0.27;
        final d = Offset(math.cos(a), math.sin(a)), q = Offset(-d.dy, d.dx);
        canvas.drawPath(Path()..addPolygon([const Offset(0, -4) - q * 0.8, const Offset(0, -4) + q * 0.8, d * 27 + q * 2.4, d * 27 - q * 2.4], true), light);
      }
    }
    final rim = Rect.fromCenter(center: const Offset(0, -4.6), width: rx * 2, height: ry * 2);
    // Arka yapraklar (yalnız açılınca görünür), sonra tacın içi, sonra ön yapraklar.
    for (final s in const [-1.0, 1.0]) {
      _petal(canvas, Offset(s * 4.6, -5.6), s * (0.10 + 0.16 * o), 13.6 + 1.2 * o, 3.4, back: true);
    }
    canvas.drawOval(rim, Paint()..shader = RadialGradient(colors: [Color.lerp(const Color(0xFF7A1022), const Color(0xFFFFE27A), k)!, const Color(0xFF5A0713)]).createShader(rim));
    for (final s in const [-1.0, 1.0]) {
      _petal(canvas, Offset(s * 7.3, -4.2), s * (0.12 + 0.50 * o), 13.2 + 0.8 * o, 3.6);
    }
    for (final s in const [-1.0, 1.0]) {
      _petal(canvas, Offset(s * 4.5, -3.0), s * (0.05 + 0.24 * o), 14.6 + 1.0 * o, 4.3);
    }
    _petal(canvas, const Offset(0, -2.4), 0, 18.4 + 1.4 * o, 4.8);
    // Bant: önü kavisli.
    final band = Path()
      ..moveTo(-rx - 0.3, -5.6)
      ..quadraticBezierTo(0, -5.6 + ry * 2.1, rx + 0.3, -5.6)
      ..lineTo(rx - 0.7, 0.4)
      ..quadraticBezierTo(0, 0.4 + ry * 2.1, -rx + 0.7, 0.4)
      ..close();
    const bandBox = Rect.fromLTWH(-rx, -6, rx * 2, 10);
    canvas.drawPath(band, Paint()..shader = const LinearGradient(begin: Alignment.centerLeft, end: Alignment.centerRight, colors: [Color(0xFFC57A0C), Color(0xFFFFE58E), Color(0xFFF2B92A), Color(0xFFFFEDB0), Color(0xFFB66A08)], stops: [0, 0.28, 0.55, 0.74, 1]).createShader(bandBox));
    canvas.drawPath(band, Paint()..style = PaintingStyle.stroke..strokeWidth = 0.7..color = const Color(0xFF7A4B00));
    void gem(Offset c, double r, Color a, Color b) {
      final rect = Rect.fromCircle(center: c, radius: r);
      canvas.drawCircle(c, r + 0.45, Paint()..color = const Color(0xFF7A4B00));
      canvas.drawCircle(c, r, Paint()..shader = RadialGradient(center: const Alignment(-0.4, -0.5), colors: [Colors.white, a, b], stops: const [0, 0.35, 1]).createShader(rect));
    }

    gem(const Offset(-6.6, -0.8), 1.25, const Color(0xFF7DC4FF), const Color(0xFF1246B8));
    gem(const Offset(6.6, -0.8), 1.25, const Color(0xFF7DC4FF), const Color(0xFF1246B8));
    gem(const Offset(0, 0.7), 1.95, const Color(0xFFFF6B7E), const Color(0xFFB00820));
    canvas.restore();
    // Açılınca iki parıltı.
    if (k > 0.4) {
      final a = (k - 0.4) / 0.6, u = size.width / 40;
      for (final (x, y, s) in const [(33.0, 9.0, 3.4), (6.5, 14.0, 2.4)]) {
        final c = Offset(x, y) * u, r = s * a * u;
        canvas.drawPath(
          Path()
            ..moveTo(c.dx, c.dy - r)
            ..quadraticBezierTo(c.dx, c.dy, c.dx + r, c.dy)
            ..quadraticBezierTo(c.dx, c.dy, c.dx, c.dy + r)
            ..quadraticBezierTo(c.dx, c.dy, c.dx - r, c.dy)
            ..quadraticBezierTo(c.dx, c.dy, c.dx, c.dy - r),
          Paint()..color = Colors.white.withValues(alpha: a),
        );
      }
    }
  }

  /// Sivri yaprak: tabanı [at], [angle] kadar dışa yatık, ucunda inci.
  void _petal(Canvas canvas, Offset at, double angle, double h, double w, {bool back = false}) {
    canvas.save();
    canvas.translate(at.dx, at.dy);
    canvas.rotate(angle);
    final p = Path()
      ..moveTo(-w, 1.5)
      ..cubicTo(-w * 1.05, -h * 0.36, -w * 0.34, -h * 0.56, 0, -h)
      ..cubicTo(w * 0.34, -h * 0.56, w * 1.05, -h * 0.36, w, 1.5)
      ..close();
    final box = Rect.fromLTRB(-w, -h, w, 1.5);
    canvas.drawPath(p, Paint()..shader = LinearGradient(begin: Alignment.centerLeft, end: Alignment.centerRight, colors: back ? const [Color(0xFF9A5C06), Color(0xFFD9971B), Color(0xFF8A4F04)] : const [Color(0xFFFFE27A), Color(0xFFFFF6CF), Color(0xFFF2B92A), Color(0xFFC47A0A)], stops: back ? null : const [0, 0.36, 0.55, 1]).createShader(box));
    canvas.drawPath(p, Paint()..style = PaintingStyle.stroke..strokeWidth = 0.65..strokeJoin = StrokeJoin.round..color = const Color(0xFF7A4B00));
    final tip = Offset(0, -h - 0.7);
    canvas.drawCircle(tip, back ? 1.15 : 1.55, Paint()..color = const Color(0xFF7A4B00));
    canvas.drawCircle(tip, back ? 0.8 : 1.2, Paint()..shader = const RadialGradient(center: Alignment(-0.4, -0.5), colors: [Colors.white, Color(0xFFFFE27A), Color(0xFFD08A12)]).createShader(Rect.fromCircle(center: tip, radius: 1.3)));
    canvas.restore();
  }

  @override
  bool shouldRepaint(CrownPainter o) => o.open != open;
}

// ---------------------------------------------------------------- Bölge şeridi

/// Global: okyanus mavisi küre, altın halka yörünge. Diğer: katlı harita üstünde konum iğnesi.
class RegionIcon extends StatelessWidget {
  final bool global;
  final double size;
  const RegionIcon.global({super.key, this.size = 20}) : global = true;
  const RegionIcon.other({super.key, this.size = 20}) : global = false;

  @override
  Widget build(BuildContext context) => CustomPaint(size: Size.square(size), painter: _RegionPainter(global));
}

class _RegionPainter extends CustomPainter {
  final bool global;
  _RegionPainter(this.global);

  @override
  void paint(Canvas canvas, Size size) {
    canvas.save();
    canvas.scale(size.width / 24);
    global ? _globe(canvas) : _map(canvas);
    canvas.restore();
  }

  void _globe(Canvas canvas) {
    const c = Offset(12, 12);
    const r = 8.6;
    final ball = Rect.fromCircle(center: c, radius: r);
    // Yörünge halkasının arkada kalan yarısı.
    void ring(bool front) {
      canvas.save();
      canvas.translate(12, 12);
      canvas.rotate(-0.42);
      final e = Rect.fromCenter(center: Offset.zero, width: 23.2, height: 7.4);
      canvas.drawArc(e, front ? 0 : math.pi, math.pi, false, Paint()..style = PaintingStyle.stroke..strokeWidth = 1.7..strokeCap = StrokeCap.round..shader = const LinearGradient(colors: [Color(0xFFD98A12), Color(0xFFFFF1B8), Color(0xFFF2B92A)]).createShader(e));
      canvas.restore();
    }

    ring(false);
    canvas.drawCircle(c, r, Paint()..shader = const RadialGradient(center: Alignment(-0.45, -0.5), radius: 1.1, colors: [Color(0xFF9BE3FF), Color(0xFF2B8BFF), Color(0xFF0B2F9E)]).createShader(ball));
    canvas.save();
    canvas.clipPath(Path()..addOval(ball));
    final land = Paint()..shader = const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFF9BF2A0), Color(0xFF22A861)]).createShader(ball);
    canvas.drawPath(Path()..moveTo(4, 7)..cubicTo(6, 3.4, 10, 3, 11.6, 4.6)..cubicTo(12.4, 6.4, 9.6, 6.8, 9.4, 8.6)..cubicTo(9.2, 10.4, 6.6, 9.4, 5.6, 11)..cubicTo(4.6, 11.6, 3, 9.6, 4, 7)..close(), land);
    canvas.drawPath(Path()..moveTo(14.4, 8.2)..cubicTo(16.4, 6.4, 20, 7.4, 21, 10)..cubicTo(21.4, 13, 18.6, 14.4, 17.8, 17)..cubicTo(16.6, 18.4, 15.2, 16.4, 15.4, 14.4)..cubicTo(15.4, 12.6, 12.8, 11.4, 14.4, 8.2)..close(), land);
    canvas.drawPath(Path()..moveTo(7.6, 14)..cubicTo(9.6, 13.4, 11.4, 15, 10.6, 17)..cubicTo(10, 19, 8.4, 19.6, 7.6, 17.8)..cubicTo(7, 16.4, 6.4, 14.6, 7.6, 14)..close(), land);
    canvas.drawOval(const Rect.fromLTWH(6, 4.4, 6, 3.6), Paint()..color = Colors.white.withValues(alpha: 0.35));
    canvas.restore();
    ring(true);
  }

  void _map(Canvas canvas) {
    // Üç kanatlı katlı harita.
    const wings = [
      ([Offset(1.6, 8.4), Offset(8.4, 6), Offset(8.4, 19.6), Offset(1.6, 22)], Color(0xFFFFE7A6)),
      ([Offset(8.4, 6), Offset(15.6, 8.4), Offset(15.6, 22), Offset(8.4, 19.6)], Color(0xFFE9B63A)),
      ([Offset(15.6, 8.4), Offset(22.4, 6), Offset(22.4, 19.6), Offset(15.6, 22)], Color(0xFFFFDD86)),
    ];
    for (final (p, col) in wings) {
      canvas.drawPath(Path()..addPolygon(p, true), Paint()..color = col);
    }
    final road = Paint()..style = PaintingStyle.stroke..strokeWidth = 1.3..strokeCap = StrokeCap.round..color = const Color(0xFF2B8BFF);
    canvas.drawPath(Path()..moveTo(3.4, 17.6)..cubicTo(6, 14.4, 8.4, 18.4, 11, 17), road);
    canvas.drawPath(Path()..moveTo(17.4, 18)..lineTo(20.6, 14.6), road..color = const Color(0xFF22A861));
    // İğne.
    final pin = Path()
      ..moveTo(13.4, 17.4)
      ..cubicTo(9.6, 12.6, 8, 10.2, 8, 7.4)
      ..arcToPoint(const Offset(18.8, 7.4), radius: const Radius.circular(5.4))
      ..cubicTo(18.8, 10.2, 17.2, 12.6, 13.4, 17.4)
      ..close();
    const box = Rect.fromLTWH(8, 1.4, 11, 16);
    canvas.drawPath(pin, Paint()..shader = const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFFFF7A8A), Color(0xFFE0162E), Color(0xFF8E0719)]).createShader(box));
    canvas.drawCircle(const Offset(13.4, 7.3), 2.2, Paint()..color = Colors.white);
  }

  @override
  bool shouldRepaint(_RegionPainter o) => o.global != global;
}

/// Ülke bayrağı, ince altın halkalı yuvarlak içinde.
class RoundFlag extends StatelessWidget {
  final String emoji;
  final double size;
  const RoundFlag(this.emoji, {super.key, this.size = 20});

  @override
  Widget build(BuildContext context) => Container(
        width: size,
        height: size,
        padding: const EdgeInsets.all(1.2),
        decoration: const BoxDecoration(shape: BoxShape.circle, gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: kGoldLight)),
        child: ClipOval(
          child: OverflowBox(
            maxWidth: size * 2.4,
            maxHeight: size * 2.4,
            child: Text(emoji, textScaler: TextScaler.noScaling, style: TextStyle(fontSize: size * 1.28, height: 1.0)),
          ),
        ),
      );
}
