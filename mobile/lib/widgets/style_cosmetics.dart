import 'dart:async';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../services/fx_load.dart';
import '../l10n/l10n.dart';

// Kodla çizilen kozmetikler: sunucuda image_url = 'style:<anahtar>' (migration 160). Görsel dosyası yoktur: APK'ya resim
// eklenmez, indirme yapılmaz; her çizim ekran ölçüsüne göre keskin kalır. Animasyonlar "hareketi azalt" açıkken durur.
//
//  wave_blue / wave_pink           mikrofon dalgası (konuşurken, ses seviyesine göre büyüyen halkalar + ses çubukları)
//  card_aurora / card_royal         oda içi açılır profil kartı arka planı
//  room_neon / room_gold            oda kartı (dışarıdan oda listesi + oda bilgisi)
//  frame_champ_* / bubble_champ_* / badge_champ_*   saatlik şampiyon seti (mavi / pembe)

bool isStyleUrl(String? url) => url != null && url.startsWith('style:');

/// 'style:wave_pink' → 'wave_pink' (style değilse null).
String? styleKeyOf(String? url) => isStyleUrl(url) ? url!.substring(6) : null;

/// Çizim paleti: [ana, açık, koyu/geçiş].
class StylePalette {
  final Color main;
  final Color light;
  final Color deep;
  const StylePalette(this.main, this.light, this.deep);
  List<Color> get sweep => [main, light, deep, main];
}

const kStyleBlue = StylePalette(Color(0xFF2E9BFF), Color(0xFF7DF9FF), Color(0xFF6C4DFF));
const kStylePink = StylePalette(Color(0xFFFF3FA4), Color(0xFFFFA6E0), Color(0xFFB04DFF));
const kStyleGold = StylePalette(Color(0xFFF2B92A), Color(0xFFFFF3B0), Color(0xFFB8740E));
const kStyleNeon = StylePalette(Color(0xFFB14DFF), Color(0xFFFF5FD2), Color(0xFF3DD9FF));

StylePalette stylePaletteOf(String? key) {
  final k = key ?? '';
  if (k.endsWith('pink') || k == 'card_aurora') return kStylePink;
  if (k == 'room_gold' || k == 'card_royal') return kStyleGold;
  if (k == 'room_neon') return kStyleNeon;
  return kStyleBlue;
}

bool _still(BuildContext context) => MediaQuery.maybeDisableAnimationsOf(context) ?? false;

/// Tek denetleyicili sonsuz döngü (her çizim kendi katmanında: çevresi yeniden çizilmez).
/// Telefon yükü gözetilir: bellek baskısında (FxLoad.pressure / soğuma) tüm döngüler durur ve sabit kare çizilir;
/// zayıf telefonda (FxLoad.tier 0) yalnız [lowTierAnimates] olanlar (konuşma dalgası) oynar, çerçeve/kart sabit kalır.
/// 20 koltuklu odada 20 sürekli animasyon düşük RAM'li telefonu kasıyordu.
abstract class _LoopState<T extends StatefulWidget> extends State<T> with SingleTickerProviderStateMixin {
  Duration get period;
  bool get lowTierAnimates => false;
  late final AnimationController loop = AnimationController(vsync: this, duration: period);
  Timer? _resume;

  @override
  void initState() {
    super.initState();
    FxLoad.pressure.addListener(_sync);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _sync();
  }

  void _sync() {
    if (!mounted) return;
    final still = _still(context) || (FxLoad.tier == 0 && !lowTierAnimates) || FxLoad.cooling;
    if (still) {
      loop.stop();
      loop.value = 0.35;
      // Soğuma bitince döngü kendiliğinden geri gelir.
      _resume?.cancel();
      if (FxLoad.cooling) _resume = Timer(const Duration(seconds: 13), _sync);
    } else if (!loop.isAnimating) {
      loop.repeat();
    }
  }

  @override
  void dispose() {
    _resume?.cancel();
    FxLoad.pressure.removeListener(_sync);
    loop.dispose();
    super.dispose();
  }
}

// ---------------------------------------------------------------- Mikrofon dalgası

/// Konuşurken avatarın çevresinde: dışa yayılan ışıltılı halkalar + avatarın çevresinde dans eden ses çubukları.
/// [level] 0..1 (LiveKit ses seviyesi): yüksek sesle halkalar hızlanır, çubuklar uzar.
/// [levelOf] verilirse seviye her karede oradan okunur (koltuğun/odanın yeniden kurulmasına gerek kalmaz) ve yumuşatılır.
class StyleMicWave extends StatefulWidget {
  final String url;
  final double level;
  final double Function()? levelOf;
  const StyleMicWave({super.key, required this.url, this.level = 0.5, this.levelOf});

  @override
  State<StyleMicWave> createState() => _StyleMicWaveState();
}

class _StyleMicWaveState extends _LoopState<StyleMicWave> {
  @override
  Duration get period => const Duration(milliseconds: 1600);
  @override
  bool get lowTierAnimates => true;
  double _lv = 0.5;

  /// Hedef seviyeye yumuşak yaklaşım: yükselişte hızlı, düşüşte yavaş (VU göstergesi gibi; titremez).
  double _level() {
    final target = (widget.levelOf?.call() ?? widget.level).clamp(0.0, 1.0).toDouble();
    _lv += (target - _lv) * (target > _lv ? 0.35 : 0.08);
    return _lv;
  }

  @override
  Widget build(BuildContext context) {
    final pal = stylePaletteOf(styleKeyOf(widget.url));
    return IgnorePointer(
      child: RepaintBoundary(
        child: AnimatedBuilder(
          animation: loop,
          builder: (_, _) => CustomPaint(painter: _WavePainter(pal, loop.value, _level()), size: Size.infinite),
        ),
      ),
    );
  }
}

class _WavePainter extends CustomPainter {
  final StylePalette pal;
  final double t;
  final double level;
  _WavePainter(this.pal, this.t, this.level);

  @override
  void paint(Canvas canvas, Size size) {
    final c = size.center(Offset.zero);
    final outer = size.shortestSide / 2;
    // Avatar, kutunun 1/1.5'i (room_stage: seatR·2·1.5).
    final inner = outer / 1.5;
    final energy = 0.35 + level * 0.65;
    // 1) Dışa yayılan 3 halka.
    for (var i = 0; i < 3; i++) {
      final p = (t + i / 3) % 1.0;
      final r = inner + (outer - inner) * p;
      final a = (1 - p) * 0.85 * energy;
      canvas.drawCircle(
        c,
        r,
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = (1 - p) * outer * 0.07 + 1
          ..color = Color.lerp(pal.light, pal.main, p)!.withValues(alpha: a)
          ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 2.5),
      );
    }
    // 2) Ses çubukları (36 adet, dönen dalga deseni).
    const n = 36;
    final barPaint = Paint()
      ..strokeCap = StrokeCap.round
      ..strokeWidth = math.max(1.6, outer * 0.035);
    for (var i = 0; i < n; i++) {
      final ang = i / n * math.pi * 2 - math.pi / 2;
      final wobble = (math.sin(ang * 3 + t * math.pi * 4) + math.sin(ang * 5 - t * math.pi * 6) * 0.6 + 1.6) / 3.2;
      final len = (outer - inner) * (0.22 + 0.7 * wobble * energy);
      final dir = Offset(math.cos(ang), math.sin(ang));
      barPaint.shader = null;
      barPaint.color = Color.lerp(pal.main, pal.deep, (math.sin(ang + t * math.pi * 2) + 1) / 2)!.withValues(alpha: 0.95);
      canvas.drawLine(c + dir * (inner + 2), c + dir * (inner + 2 + len), barPaint);
    }
    // 3) İç ışık halkası.
    canvas.drawCircle(
      c,
      inner + 1.5,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2.4
        ..shader = SweepGradient(colors: pal.sweep, transform: GradientRotation(t * math.pi * 2)).createShader(Rect.fromCircle(center: c, radius: inner))
        ..maskFilter = const MaskFilter.blur(BlurStyle.solid, 3),
    );
  }

  @override
  bool shouldRepaint(_WavePainter o) => o.t != t || o.level != level || o.pal != pal;
}

// ---------------------------------------------------------------- Şampiyon çerçevesi

/// Dönen ışıltılı halka + üstte taç + yörüngede parıltılar (FrameBox'ın kutusunda, avatarla aynı merkez).
class StyleFrame extends StatefulWidget {
  final String url;
  final double avatarRadius;
  const StyleFrame({super.key, required this.url, required this.avatarRadius});

  @override
  State<StyleFrame> createState() => _StyleFrameState();
}

class _StyleFrameState extends _LoopState<StyleFrame> {
  @override
  Duration get period => const Duration(seconds: 4);

  @override
  Widget build(BuildContext context) {
    final pal = stylePaletteOf(styleKeyOf(widget.url));
    return IgnorePointer(
      child: RepaintBoundary(
        child: AnimatedBuilder(
          animation: loop,
          builder: (_, _) => CustomPaint(painter: _FramePainter(pal, loop.value, widget.avatarRadius), size: Size.infinite),
        ),
      ),
    );
  }
}

void _crown(Canvas canvas, Offset top, double w, StylePalette pal) {
  final h = w * 0.62;
  final l = top.dx - w / 2;
  final y = top.dy;
  final path = Path()
    ..moveTo(l, y + h)
    ..lineTo(l, y + h * 0.35)
    ..lineTo(l + w * 0.25, y + h * 0.62)
    ..lineTo(l + w * 0.5, y)
    ..lineTo(l + w * 0.75, y + h * 0.62)
    ..lineTo(l + w, y + h * 0.35)
    ..lineTo(l + w, y + h)
    ..close();
  final rect = Rect.fromLTWH(l, y, w, h);
  canvas.drawPath(path, Paint()..color = Colors.black.withValues(alpha: 0.35)..maskFilter = const MaskFilter.blur(BlurStyle.normal, 2));
  canvas.drawPath(path, Paint()..shader = const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFFFFF6C2), Color(0xFFF2B92A), Color(0xFFB8740E)]).createShader(rect));
  canvas.drawPath(path, Paint()..style = PaintingStyle.stroke..strokeWidth = math.max(0.8, w * 0.04)..color = const Color(0xFF7A4B00));
  for (final dx in [0.0, 0.5, 1.0]) {
    canvas.drawCircle(Offset(l + w * dx, y + (dx == 0.5 ? 0 : h * 0.35)), w * 0.08, Paint()..color = pal.light);
  }
  canvas.drawCircle(Offset(l + w * 0.5, y + h * 0.72), w * 0.1, Paint()..color = pal.main);
}

class _FramePainter extends CustomPainter {
  final StylePalette pal;
  final double t;
  final double avatarR;
  _FramePainter(this.pal, this.t, this.avatarR);

  @override
  void paint(Canvas canvas, Size size) {
    final c = size.center(Offset.zero);
    final r = avatarR * 1.07;
    final w = avatarR * 0.16;
    final rect = Rect.fromCircle(center: c, radius: r);
    canvas.drawCircle(c, r, Paint()..style = PaintingStyle.stroke..strokeWidth = w * 1.8..color = pal.main.withValues(alpha: 0.35)..maskFilter = MaskFilter.blur(BlurStyle.normal, w));
    canvas.drawCircle(c, r, Paint()..style = PaintingStyle.stroke..strokeWidth = w..shader = SweepGradient(colors: [...pal.sweep, pal.light], transform: GradientRotation(t * math.pi * 2)).createShader(rect));
    canvas.drawCircle(c, r - w / 2, Paint()..style = PaintingStyle.stroke..strokeWidth = 1..color = Colors.white.withValues(alpha: 0.7));
    canvas.drawCircle(c, r + w / 2, Paint()..style = PaintingStyle.stroke..strokeWidth = 1..color = const Color(0xFFF2B92A));
    // Yörüngede 6 parıltı.
    for (var i = 0; i < 6; i++) {
      final a = (t + i / 6) * math.pi * 2;
      final p = c + Offset(math.cos(a), math.sin(a)) * (r + w * 0.2);
      final s = w * (0.45 + 0.35 * math.sin(t * math.pi * 6 + i));
      _sparkle(canvas, p, s, Colors.white);
    }
    _crown(canvas, Offset(c.dx, c.dy - r - avatarR * 0.42), avatarR * 0.62, pal);
  }

  @override
  bool shouldRepaint(_FramePainter o) => o.t != t || o.pal != pal || o.avatarR != avatarR;
}

void _sparkle(Canvas canvas, Offset p, double s, Color color) {
  if (s <= 0) return;
  final path = Path()
    ..moveTo(p.dx, p.dy - s)
    ..quadraticBezierTo(p.dx, p.dy, p.dx + s, p.dy)
    ..quadraticBezierTo(p.dx, p.dy, p.dx, p.dy + s)
    ..quadraticBezierTo(p.dx, p.dy, p.dx - s, p.dy)
    ..quadraticBezierTo(p.dx, p.dy, p.dx, p.dy - s)
    ..close();
  canvas.drawPath(path, Paint()..color = color);
}

// ---------------------------------------------------------------- Şampiyon sohbet balonu

class StyleBubble extends StatelessWidget {
  final String url;
  final Widget child;
  final BoxConstraints? constraints;
  const StyleBubble({super.key, required this.url, required this.child, this.constraints});

  @override
  Widget build(BuildContext context) {
    final pal = stylePaletteOf(styleKeyOf(url));
    return Stack(clipBehavior: Clip.none, children: [
      Container(
        constraints: constraints,
        padding: const EdgeInsets.fromLTRB(14, 9, 18, 9),
        decoration: BoxDecoration(
          gradient: LinearGradient(colors: [Color.lerp(pal.deep, Colors.black, 0.45)!, Color.lerp(pal.main, Colors.black, 0.35)!]),
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: pal.light.withValues(alpha: 0.9), width: 1.3),
          boxShadow: [BoxShadow(color: pal.main.withValues(alpha: 0.55), blurRadius: 10)],
        ),
        child: child,
      ),
      Positioned(right: -6, top: -11, child: IgnorePointer(child: CustomPaint(size: const Size(20, 14), painter: _CrownPainter(pal)))),
    ]);
  }
}

class _CrownPainter extends CustomPainter {
  final StylePalette pal;
  _CrownPainter(this.pal);
  @override
  void paint(Canvas canvas, Size size) => _crown(canvas, Offset(size.width / 2, 0), size.width, pal);
  @override
  bool shouldRepaint(_CrownPainter o) => o.pal != pal;
}

// ---------------------------------------------------------------- Profil kartı arka planı (oda içi açılır kart)

/// card_aurora: koyu mor zeminde akan pembe-mor-turkuaz aurora + yıldız tozu.
/// card_royal: lacivert-siyah zeminde dönen altın ışınlar, altın kenar ve köşe süsleri.
class StyleCardBackdrop extends StatefulWidget {
  final String url;
  const StyleCardBackdrop({super.key, required this.url});

  @override
  State<StyleCardBackdrop> createState() => _StyleCardBackdropState();
}

class _StyleCardBackdropState extends _LoopState<StyleCardBackdrop> {
  @override
  Duration get period => const Duration(seconds: 9);

  @override
  Widget build(BuildContext context) {
    final key = styleKeyOf(widget.url) ?? '';
    return IgnorePointer(
      child: RepaintBoundary(
        child: AnimatedBuilder(
          animation: loop,
          builder: (_, _) => CustomPaint(painter: key == 'card_royal' ? _RoyalPainter(loop.value) : _AuroraPainter(loop.value), size: Size.infinite),
        ),
      ),
    );
  }
}

final _stars = List.generate(46, (i) {
  final r = math.Random(i * 7919 + 13);
  return (r.nextDouble(), r.nextDouble(), 0.6 + r.nextDouble() * 1.4, r.nextDouble());
});

void _starDust(Canvas canvas, Size size, double t, Color color) {
  for (final (x, y, s, ph) in _stars) {
    final a = (math.sin((t + ph) * math.pi * 2) + 1) / 2;
    canvas.drawCircle(Offset(x * size.width, y * size.height), s, Paint()..color = color.withValues(alpha: 0.25 + a * 0.6));
  }
}

class _AuroraPainter extends CustomPainter {
  final double t;
  _AuroraPainter(this.t);

  @override
  void paint(Canvas canvas, Size size) {
    final rect = Offset.zero & size;
    canvas.drawRect(rect, Paint()..shader = const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFF2A0F4A), Color(0xFF16082B), Color(0xFF0C0618)]).createShader(rect));
    final blobs = [
      (const Color(0xFFFF3FA4), 0.25, 0.18, 0.55),
      (const Color(0xFFB04DFF), 0.75, 0.12, 0.6),
      (const Color(0xFF3DD9FF), 0.55, 0.36, 0.45),
    ];
    for (var i = 0; i < blobs.length; i++) {
      final (color, bx, by, br) = blobs[i];
      final a = (t + i / 3) * math.pi * 2;
      final center = Offset((bx + math.sin(a) * 0.12) * size.width, (by + math.cos(a) * 0.06) * size.height);
      final radius = br * size.width;
      canvas.drawCircle(center, radius, Paint()..shader = RadialGradient(colors: [color.withValues(alpha: 0.55), color.withValues(alpha: 0)]).createShader(Rect.fromCircle(center: center, radius: radius)));
    }
    // Aurora şeridi.
    final band = Path()..moveTo(0, size.height * 0.2);
    for (var x = 0.0; x <= size.width; x += size.width / 24) {
      band.lineTo(x, size.height * (0.2 + 0.05 * math.sin(x / size.width * math.pi * 3 + t * math.pi * 2)));
    }
    band
      ..lineTo(size.width, size.height * 0.32)
      ..lineTo(0, size.height * 0.32)
      ..close();
    canvas.drawPath(band, Paint()..shader = LinearGradient(colors: [const Color(0x00FF3FA4), const Color(0x66FF8AD8), const Color(0x663DD9FF), const Color(0x00B04DFF)], transform: GradientRotation(t * math.pi * 2)).createShader(rect)..maskFilter = const MaskFilter.blur(BlurStyle.normal, 12));
    _starDust(canvas, size, t, Colors.white);
    canvas.drawRRect(RRect.fromRectAndCorners(rect.deflate(1), topLeft: const Radius.circular(22), topRight: const Radius.circular(22)),
        Paint()..style = PaintingStyle.stroke..strokeWidth = 1.6..shader = const LinearGradient(colors: [Color(0xFFFF3FA4), Color(0xFFB04DFF), Color(0xFF3DD9FF)]).createShader(rect));
  }

  @override
  bool shouldRepaint(_AuroraPainter o) => o.t != t;
}

class _RoyalPainter extends CustomPainter {
  final double t;
  _RoyalPainter(this.t);

  @override
  void paint(Canvas canvas, Size size) {
    final rect = Offset.zero & size;
    canvas.drawRect(rect, Paint()..shader = const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFF1B1F4B), Color(0xFF0E1030), Color(0xFF07081A)]).createShader(rect));
    final top = Offset(size.width / 2, size.height * 0.08);
    // Dönen altın ışınlar.
    final rays = Paint()..shader = RadialGradient(colors: [const Color(0x80F2B92A), const Color(0x00F2B92A)]).createShader(Rect.fromCircle(center: top, radius: size.width * 0.9));
    for (var i = 0; i < 14; i++) {
      final a = i / 14 * math.pi * 2 + t * math.pi * 2 / 3;
      final p = Path()
        ..moveTo(top.dx, top.dy)
        ..lineTo(top.dx + math.cos(a - 0.08) * size.width, top.dy + math.sin(a - 0.08) * size.width)
        ..lineTo(top.dx + math.cos(a + 0.08) * size.width, top.dy + math.sin(a + 0.08) * size.width)
        ..close();
      canvas.drawPath(p, rays);
    }
    canvas.drawCircle(top, size.width * 0.28, Paint()..shader = RadialGradient(colors: [const Color(0x66FFF3B0), const Color(0x00FFF3B0)]).createShader(Rect.fromCircle(center: top, radius: size.width * 0.28)));
    _starDust(canvas, size, t, const Color(0xFFFFE08A));
    // Altın kenar + köşe süsleri.
    final gold = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2
      ..shader = LinearGradient(colors: const [Color(0xFFB8740E), Color(0xFFFFF3B0), Color(0xFFF2B92A), Color(0xFFB8740E)], transform: GradientRotation(t * math.pi * 2)).createShader(rect);
    canvas.drawRRect(RRect.fromRectAndCorners(rect.deflate(3), topLeft: const Radius.circular(20), topRight: const Radius.circular(20)), gold);
    for (final (x, sx) in [(10.0, 1.0), (size.width - 10, -1.0)]) {
      final p = Path()
        ..moveTo(x, 44)
        ..quadraticBezierTo(x, 10, x + 34 * sx, 10)
        ..moveTo(x + 6 * sx, 40)
        ..quadraticBezierTo(x + 8 * sx, 18, x + 28 * sx, 16);
      canvas.drawPath(p, Paint()..style = PaintingStyle.stroke..strokeWidth = 1.4..color = const Color(0xFFF2B92A));
      _sparkle(canvas, Offset(x + 10 * sx, 20), 4, const Color(0xFFFFF3B0));
    }
  }

  @override
  bool shouldRepaint(_RoyalPainter o) => o.t != t;
}

// ---------------------------------------------------------------- Oda kartı

/// Oda kartı (dışarıdan oda listesi): kartın üstüne çizilen ışıklı çerçeve.
/// room_neon: dönen neon (mor-pembe-turkuaz) kenar + köşe parıltıları. room_gold: altın kenar, akan parıltı, üstte taç.
class StyleRoomFrame extends StatefulWidget {
  final String url;
  final double radius;
  const StyleRoomFrame({super.key, required this.url, this.radius = 10});

  @override
  State<StyleRoomFrame> createState() => _StyleRoomFrameState();
}

class _StyleRoomFrameState extends _LoopState<StyleRoomFrame> {
  @override
  Duration get period => const Duration(milliseconds: 3200);

  @override
  Widget build(BuildContext context) {
    final key = styleKeyOf(widget.url) ?? '';
    return IgnorePointer(
      child: RepaintBoundary(
        child: AnimatedBuilder(
          animation: loop,
          builder: (_, _) => CustomPaint(painter: _RoomFramePainter(key == 'room_gold', loop.value, widget.radius), size: Size.infinite),
        ),
      ),
    );
  }
}

class _RoomFramePainter extends CustomPainter {
  final bool gold;
  final double t;
  final double radius;
  _RoomFramePainter(this.gold, this.t, this.radius);

  @override
  void paint(Canvas canvas, Size size) {
    final rect = Offset.zero & size;
    final rr = RRect.fromRectAndRadius(rect.deflate(1.5), Radius.circular(radius));
    final pal = gold ? kStyleGold : kStyleNeon;
    final w = size.shortestSide * 0.022 + 1.2;
    final shader = SweepGradient(colors: [...pal.sweep, pal.light], transform: GradientRotation(t * math.pi * 2)).createShader(rect);
    canvas.drawRRect(rr, Paint()..style = PaintingStyle.stroke..strokeWidth = w * 2.4..shader = shader..maskFilter = MaskFilter.blur(BlurStyle.normal, w * 1.6));
    canvas.drawRRect(rr, Paint()..style = PaintingStyle.stroke..strokeWidth = w..shader = shader);
    // İç köşe vinyeti (renk kartın içine hafifçe vurur).
    canvas.drawRRect(rr.deflate(w), Paint()..style = PaintingStyle.stroke..strokeWidth = w * 3..color = pal.main.withValues(alpha: 0.16)..maskFilter = MaskFilter.blur(BlurStyle.normal, w * 3));
    final s = size.shortestSide * 0.05;
    final blink = (math.sin(t * math.pi * 4) + 1) / 2;
    // Parıltılar kenar çizgisinin üstünde (köşelerdeki etiketlerin üstüne binmez).
    for (final p in [Offset(size.width * 0.28, 1.5), Offset(size.width * 0.72, 1.5), Offset(size.width * 0.5, size.height - 1.5), Offset(1.5, size.height * 0.5), Offset(size.width - 1.5, size.height * 0.5)]) {
      _sparkle(canvas, p, s * (0.5 + 0.45 * blink), pal.light);
    }
    if (gold) _crown(canvas, Offset(size.width / 2, -size.shortestSide * 0.02), size.shortestSide * 0.16, kStyleGold);
  }

  @override
  bool shouldRepaint(_RoomFramePainter o) => o.t != t || o.gold != gold || o.radius != radius;
}

/// Oda bilgi kartının (oda içinden açılan) arka plan degradesi.
Gradient styleRoomSheetGradient(String url) => styleKeyOf(url) == 'room_gold'
    ? const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFF4A3410), Color(0xFF1C140A), Color(0xFF0B0906)])
    : const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFF3B1366), Color(0xFF1A0B33), Color(0xFF0B1A33)]);

// ---------------------------------------------------------------- Saatlik 1 şeridi

/// Oda kartında "Saatlik 1" şeridi (saatin 1. yayıncısının odası, 15 dk).
class HourlyTopRibbon extends StatelessWidget {
  final double height;
  const HourlyTopRibbon({super.key, this.height = 18});

  @override
  Widget build(BuildContext context) {
    return Container(
      height: height,
      padding: EdgeInsets.symmetric(horizontal: height * 0.45),
      decoration: BoxDecoration(
        gradient: const LinearGradient(colors: [Color(0xFFFFE27A), Color(0xFFF2B92A), Color(0xFFFF8A00)]),
        borderRadius: BorderRadius.circular(height / 2),
        boxShadow: const [BoxShadow(color: Color(0x99F2B92A), blurRadius: 8)],
        border: Border.all(color: const Color(0xFFFFF6C2), width: 0.8),
      ),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Icon(Icons.emoji_events_rounded, size: height * 0.78, color: const Color(0xFF5A3300)),
        SizedBox(width: height * 0.15),
        Text(tx('Saatlik 1'), style: TextStyle(color: const Color(0xFF3D2200), fontSize: height * 0.62, height: 1, fontWeight: FontWeight.w900)),
      ]),
    );
  }
}

// ---------------------------------------------------------------- Küçük önizleme (mağaza, çanta, rozet listesi, panel)

class StylePreview extends StatelessWidget {
  final String url;
  const StylePreview({super.key, required this.url});

  @override
  Widget build(BuildContext context) {
    final key = styleKeyOf(url) ?? '';
    return LayoutBuilder(builder: (context, box) {
      final s = (box.hasBoundedWidth && box.hasBoundedHeight ? math.min(box.maxWidth, box.maxHeight) : 64.0).clamp(16.0, 400.0).toDouble();
      final Widget child;
      if (key.startsWith('wave_')) {
        child = Stack(alignment: Alignment.center, children: [
          StyleMicWave(url: url, level: 0.8),
          CircleAvatar(radius: s / 3 - 1, backgroundColor: const Color(0xFF2A2340), child: Icon(Icons.mic_rounded, size: s * 0.28, color: stylePaletteOf(key).light)),
        ]);
      } else if (key.startsWith('frame_')) {
        child = Stack(alignment: Alignment.center, children: [
          CircleAvatar(radius: s * 0.3, backgroundColor: const Color(0xFF2A2340), child: Icon(Icons.person_rounded, size: s * 0.36, color: Colors.white38)),
          StyleFrame(url: url, avatarRadius: s * 0.3),
        ]);
      } else if (key.startsWith('bubble_')) {
        child = Center(child: StyleBubble(url: url, child: Text(tx('Merhaba'), style: TextStyle(color: Colors.white, fontSize: s * 0.14, fontWeight: FontWeight.w700))));
      } else if (key.startsWith('badge_')) {
        child = CustomPaint(painter: _BadgePainter(stylePaletteOf(key)));
      } else if (key.startsWith('card_')) {
        child = ClipRRect(borderRadius: BorderRadius.circular(s * 0.1), child: StyleCardBackdrop(url: url));
      } else if (key.startsWith('room_')) {
        child = Stack(fit: StackFit.expand, children: [
          ClipRRect(borderRadius: BorderRadius.circular(s * 0.08), child: DecoratedBox(decoration: BoxDecoration(gradient: styleRoomSheetGradient(url)))),
          StyleRoomFrame(url: url, radius: s * 0.08),
        ]);
      } else {
        child = const SizedBox.shrink();
      }
      return Center(child: SizedBox.square(dimension: s, child: child));
    });
  }
}

/// Şampiyon rozeti: renkli madalya, ortasında taç ve "1".
class _BadgePainter extends CustomPainter {
  final StylePalette pal;
  _BadgePainter(this.pal);

  @override
  void paint(Canvas canvas, Size size) {
    final c = size.center(Offset.zero);
    final r = size.shortestSide * 0.38;
    // Kurdele.
    for (final sx in [-1.0, 1.0]) {
      final p = Path()
        ..moveTo(c.dx + sx * r * 0.25, c.dy + r * 0.6)
        ..lineTo(c.dx + sx * r * 0.75, c.dy + r * 1.3)
        ..lineTo(c.dx + sx * r * 0.35, c.dy + r * 1.15)
        ..lineTo(c.dx + sx * r * 0.05, c.dy + r * 1.3)
        ..close();
      canvas.drawPath(p, Paint()..color = pal.deep);
    }
    final rect = Rect.fromCircle(center: c, radius: r);
    canvas.drawCircle(c, r * 1.12, Paint()..color = pal.main.withValues(alpha: 0.45)..maskFilter = const MaskFilter.blur(BlurStyle.normal, 4));
    canvas.drawCircle(c, r, Paint()..shader = const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFFFFF6C2), Color(0xFFF2B92A), Color(0xFFB8740E)]).createShader(rect));
    canvas.drawCircle(c, r * 0.8, Paint()..shader = RadialGradient(colors: [pal.light, pal.main, pal.deep]).createShader(rect));
    _crown(canvas, Offset(c.dx, c.dy - r * 0.62), r * 0.7, pal);
    final tp = TextPainter(
      text: TextSpan(text: '1', style: TextStyle(fontFamily: 'Roboto', color: Colors.white, fontSize: r * 0.9, fontWeight: FontWeight.w900, shadows: const [Shadow(color: Colors.black54, blurRadius: 3)])),
      textDirection: TextDirection.ltr,
    )..layout();
    tp.paint(canvas, c - Offset(tp.width / 2, tp.height / 2 - r * 0.12));
  }

  @override
  bool shouldRepaint(_BadgePainter o) => o.pal != pal;
}
