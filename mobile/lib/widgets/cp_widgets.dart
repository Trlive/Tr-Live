import '../l10n/l10n.dart';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../services/api.dart';
import 'common.dart';
import 'level_badge.dart';

/// CP (yakınlık) sistemi: iki kişi arasındaki puan, 5 kademe, 3. kademeden itibaren Arkadaş / CP ilişkisi,
/// 5. kademede odada yan yana oturan CP'ler arasında kalp efekti.
const kCpPink = Color(0xFFFF4F9A);
const kCpRose = Color(0xFFFF7EB3);
const kCpMaxLevel = 5;
const kCpEffectLevel = 5; // odada kalp efekti

String cpRelationLabel(String? r) => switch (r) { 'cp' => 'CP', 'friend' => tx('En İyi Arkadaş'), 'kanka' => tx('Kanka'), _ => '' };

/// İlişki renkleri (profildeki ilişki duvarıyla aynı anlam): CP pembe, En İyi Arkadaş mor, Kanka mavi.
const kRelPurple = Color(0xFFB36BFF);
const kRelBlue = Color(0xFF3FA9FF);
Color relationColor(String? kind) => switch (kind) { 'cp' => kCpPink, 'kanka' => kRelBlue, _ => kRelPurple };

/// CP'nin fotoğrafı pembe kalbin içinde.
class HeartAvatar extends StatelessWidget {
  final Map<String, dynamic>? user;
  final double size;
  const HeartAvatar({super.key, required this.user, this.size = 60});

  @override
  Widget build(BuildContext context) {
    final s = size;
    return SizedBox(
      width: s,
      height: s,
      child: Stack(alignment: Alignment.center, children: [
        CustomPaint(size: Size(s, s), painter: const _HeartPainter(border: false)),
        ClipPath(
          clipper: const _HeartClipper(0.8),
          child: SizedBox(width: s, height: s, child: Center(child: UserAvatar(user: user, radius: s * 0.48))),
        ),
        IgnorePointer(child: CustomPaint(size: Size(s, s), painter: const _HeartPainter(border: true))),
      ]),
    );
  }
}

class _HeartPainter extends CustomPainter {
  final bool border;
  const _HeartPainter({required this.border});

  @override
  void paint(Canvas canvas, Size size) {
    final c = size.center(Offset.zero);
    if (border) {
      canvas.drawPath(
        heartPath(c, size.width * 0.8),
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = size.width * 0.025
          ..color = Colors.white70,
      );
      return;
    }
    final p = heartPath(c, size.width);
    canvas.drawShadow(p, kCpPink, 4, false);
    canvas.drawPath(
      p,
      Paint()..shader = const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFFFF9CCF), kCpPink]).createShader(Offset.zero & size),
    );
  }

  @override
  bool shouldRepaint(_HeartPainter old) => old.border != border;
}

class _HeartClipper extends CustomClipper<Path> {
  final double scale;
  const _HeartClipper(this.scale);

  @override
  Path getClip(Size size) => heartPath(size.center(Offset.zero), size.width * scale);

  @override
  bool shouldReclip(_HeartClipper old) => old.scale != scale;
}

/// En İyi Arkadaş (mor) / Kanka (mavi) çerçeveli avatar.
class RelationAvatar extends StatelessWidget {
  final Map<String, dynamic>? user;
  final String kind;
  final double radius;
  const RelationAvatar({super.key, required this.user, required this.kind, this.radius = 24});

  @override
  Widget build(BuildContext context) {
    final c = relationColor(kind);
    return Container(
      padding: const EdgeInsets.all(2.5),
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color.lerp(c, Colors.white, 0.35)!, c]),
        boxShadow: [BoxShadow(color: c.withValues(alpha: 0.45), blurRadius: 6)],
      ),
      child: Container(
        padding: const EdgeInsets.all(1.5),
        decoration: const BoxDecoration(shape: BoxShape.circle, color: Color(0xFF1B1B20)),
        child: UserAvatar(user: user, radius: radius),
      ),
    );
  }
}

/// İlişki adı (renkli küçük etiket).
class RelationTag extends StatelessWidget {
  final String kind;
  const RelationTag(this.kind, {super.key});

  @override
  Widget build(BuildContext context) {
    final c = relationColor(kind);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 1.5),
      decoration: BoxDecoration(color: c.withValues(alpha: 0.22), borderRadius: BorderRadius.circular(8), border: Border.all(color: c.withValues(alpha: 0.7), width: 0.8)),
      child: Text(cpRelationLabel(kind), style: TextStyle(color: Color.lerp(c, Colors.white, 0.25), fontSize: 10.5, fontWeight: FontWeight.w800)),
    );
  }
}

/// Kalp şekli: [c] merkez, [s] genişlik.
Path heartPath(Offset c, double s) {
  final w = s, h = s * 0.92;
  final x = c.dx - w / 2, y = c.dy - h / 2;
  return Path()
    ..moveTo(x + w / 2, y + h * 0.28)
    ..cubicTo(x + w / 2, y + h * 0.05, x + w * 0.08, y - h * 0.02, x + w * 0.04, y + h * 0.32)
    ..cubicTo(x, y + h * 0.58, x + w * 0.3, y + h * 0.76, x + w / 2, y + h)
    ..cubicTo(x + w * 0.7, y + h * 0.76, x + w, y + h * 0.58, x + w * 0.96, y + h * 0.32)
    ..cubicTo(x + w * 0.92, y - h * 0.02, x + w / 2, y + h * 0.05, x + w / 2, y + h * 0.28)
    ..close();
}

/// Kademe kalpleri (dolu / boş).
class CpHearts extends StatelessWidget {
  final int level;
  final double size;
  const CpHearts({super.key, required this.level, this.size = 16});

  @override
  Widget build(BuildContext context) => Row(mainAxisSize: MainAxisSize.min, children: [
        for (var i = 1; i <= kCpMaxLevel; i++)
          Padding(
            padding: EdgeInsets.symmetric(horizontal: size * 0.08),
            child: Icon(i <= level ? Icons.favorite : Icons.favorite_border, size: size, color: i <= level ? kCpPink : Colors.white38),
          ),
      ]);
}

/// Profilde CP eşi: iki avatar arasında kalp ve kademe.
class CpPartnerCard extends StatelessWidget {
  final Map<String, dynamic> cp;
  final VoidCallback? onTap;
  const CpPartnerCard({super.key, required this.cp, this.onTap});

  @override
  Widget build(BuildContext context) {
    final partner = mapOf(cp['partner']);
    final level = (cp['level'] as num?)?.toInt() ?? 0;
    return InkWell(
      borderRadius: BorderRadius.circular(18),
      onTap: onTap,
      child: Container(
        height: 66,
        padding: const EdgeInsets.symmetric(horizontal: 14),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(18),
          gradient: const LinearGradient(colors: [Color(0xFF5A1240), Color(0xFF2B1446)]),
          border: Border.all(color: kCpPink.withValues(alpha: 0.5)),
        ),
        child: Row(children: [
          UserAvatar(user: partner, radius: 21),
          const SizedBox(width: 10),
          Expanded(
            child: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text((partner?['displayName'] ?? '').toString(), maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
              const SizedBox(height: 3),
              if (level >= 1) CpLevelPill(level: level, height: 16) else CpHearts(level: level, size: 13),
            ]),
          ),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
            decoration: BoxDecoration(color: kCpPink, borderRadius: BorderRadius.circular(12)),
            child: const Row(mainAxisSize: MainAxisSize.min, children: [
              Icon(Icons.favorite, size: 14, color: Colors.white),
              SizedBox(width: 3),
              Text('CP', style: TextStyle(fontWeight: FontWeight.w900, color: Colors.white)),
            ]),
          ),
        ]),
      ),
    );
  }
}

/// Odada yan yana oturan 5. kademe CP'ler: ortada kalp atışı gibi büyüyüp küçülen kalp ve iki avatarın
/// dairesinin çevresinden çıkan küçük kalpler. Yalnızca çizim yapar (dokunmaları geçirir, koltuk düzenini değiştirmez).
/// [a] ve [b] avatar merkezleri, [r] avatar yarıçapı; hepsi bu widget'ın kendi koordinatlarında.
class CpSeatHearts extends StatefulWidget {
  final Offset a;
  final Offset b;
  final double r;
  /// true: yalnızca [a] avatarının çevresinde kalpler uçuşur, ortada kalp çizilmez (yan yana olmayan CP'ler için).
  final bool solo;
  const CpSeatHearts({super.key, required this.a, required this.b, required this.r, this.solo = false});

  @override
  State<CpSeatHearts> createState() => _CpSeatHeartsState();
}

class _CpSeatHeartsState extends State<CpSeatHearts> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 4800))..repeat();

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => IgnorePointer(
        child: RepaintBoundary(child: CustomPaint(painter: _CpHeartsPainter(_c, widget.a, widget.b, widget.r, widget.solo), size: Size.infinite)),
      );
}

class _CpHeartsPainter extends CustomPainter {
  final Animation<double> t;
  final Offset a;
  final Offset b;
  final double r;
  final bool solo;
  _CpHeartsPainter(this.t, this.a, this.b, this.r, this.solo) : super(repaint: t);

  static const _perSeat = 9;
  static const _tints = [kCpRose, Color(0xFFFF9AC8), Color(0xFFFFFFFF), Color(0xFFFF6FA8)];

  @override
  void paint(Canvas canvas, Size size) {
    final v = t.value;
    // Çevreden süzülen kalpler: her avatarda 9 tane; yukarı doğru salınarak yükselir, büyüyüp sonra solar,
    // renkleri gül / açık pembe / beyaz arasında değişir, ikisi arada parıltı bırakır.
    for (final (center, seed) in solo ? [(a, 0)] : [(a, 0), (b, 3)]) {
      for (var i = 0; i < _perSeat; i++) {
        final life = (v * 2 + i / _perSeat + seed * 0.07) % 1.0;
        final cycle = (v * 2 + i / _perSeat).floor();
        final ang = (i * 137.5 + seed * 40 + cycle * 53) * math.pi / 180;
        final dir = Offset(math.cos(ang), math.sin(ang));
        final sway = math.sin(life * math.pi * 2 + i) * r * 0.18;
        final p = center + dir * (r * (0.95 + 0.5 * life)) + Offset(sway, -r * 0.9 * life);
        final fade = math.sin(math.pi * life);
        final s = r * (0.17 + 0.17 * fade) * (i.isEven ? 1.0 : 0.78);
        final tint = _tints[(i + cycle) % _tints.length];
        canvas.drawPath(heartPath(p, s), Paint()
          ..color = tint.withValues(alpha: 0.28 * fade)
          ..maskFilter = MaskFilter.blur(BlurStyle.normal, s * 0.45));
        canvas.drawPath(heartPath(p, s), Paint()..color = tint.withValues(alpha: 0.92 * fade));
        if (i % 3 == 0 && fade > 0.55) {
          canvas.drawCircle(p + Offset(s * 0.9, -s * 0.9), s * 0.16, Paint()..color = Colors.white.withValues(alpha: 0.9 * fade));
        }
      }
    }
    if (solo) return; // yan yana değiller: aradaki kalp çizilmez
    // Ortadaki kalp: kalp atışı (iki hızlı vuruş, sonra dinlenme).
    final beat = (v * 4) % 1.0;
    double k;
    if (beat < 0.12) {
      k = math.sin(beat / 0.12 * math.pi);
    } else if (beat > 0.2 && beat < 0.34) {
      k = 0.7 * math.sin((beat - 0.2) / 0.14 * math.pi);
    } else {
      k = 0;
    }
    final mid = Offset.lerp(a, b, 0.5)!;
    final gap = (b - a).distance - 2 * r;
    final base = math.max(r * 0.55, math.min(r * 0.8, gap + r * 0.35));
    final hs = base * (0.88 + 0.22 * k);
    final path = heartPath(mid, hs);
    canvas.drawPath(path, Paint()
      ..color = kCpPink.withValues(alpha: 0.45 + 0.35 * k)
      ..maskFilter = MaskFilter.blur(BlurStyle.normal, hs * 0.18));
    canvas.drawPath(
      path,
      Paint()
        ..shader = const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFFFF9AC8), kCpPink, Color(0xFFE0115F)])
            .createShader(Rect.fromCenter(center: mid, width: hs, height: hs)),
    );
    canvas.drawPath(
      path,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = math.max(1.0, hs * 0.05)
        ..color = Colors.white.withValues(alpha: 0.85),
    );
  }

  @override
  bool shouldRepaint(_CpHeartsPainter old) => old.a != a || old.b != b || old.r != r || old.t != t || old.solo != solo;
}
