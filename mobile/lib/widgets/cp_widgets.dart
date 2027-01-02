import '../l10n/l10n.dart';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../services/api.dart';
import 'common.dart';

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

/// İlişki kartı (kare): CP pembe, En İyi Arkadaş mor, Kanka mavi. Yuvarlak fotoğraf, altında koyu şeritte tür ve seviye.
/// Kenarı seviyeyle değerlenir: 3'ten itibaren gümüş, en yüksek seviyede altın. [named]: şeritte türün yerine kişinin adı
/// ve gün sayısı yazar (tür başlıkta zaten yazıyorsa). Genişliği ne verilirse o kadar; bütün ölçüler ona oranlıdır.
class RelationCard extends StatelessWidget {
  final Map<String, dynamic>? user;
  final String kind;
  final int level;
  final int? days;
  final bool named;
  final VoidCallback? onTap;
  const RelationCard({super.key, required this.user, required this.kind, this.level = 0, this.days, this.named = false, this.onTap});

  static const _gold = [Color(0xFFFFF3B0), Color(0xFFF2B92A), Color(0xFFB9770E), Color(0xFFFFE08A)];
  static const _silver = [Color(0xFFFFFFFF), Color(0xFFC3CCDA), Color(0xFF8792A5), Color(0xFFEEF2F8)];

  @override
  Widget build(BuildContext context) {
    final c = relationColor(kind);
    final name = '${user?['displayName'] ?? ''}';
    final edge = level >= kCpMaxLevel ? _gold : level >= 3 ? _silver : [Color.lerp(c, Colors.white, 0.55)!, Color.lerp(c, Colors.white, 0.15)!];
    final lower = ['Lv.$level', if (named && days != null) tx('{v1} Gün', {'v1': days})].join(' · ');
    return Semantics(
      button: onTap != null,
      label: '$name, ${cpRelationLabel(kind)}, $lower',
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: AspectRatio(
          aspectRatio: 1,
          // Yazılar kartın boyuna göre ölçülür: telefonun yazı boyutu ayarı kartı taşırmasın.
          child: MediaQuery.withNoTextScaling(
            child: LayoutBuilder(builder: (context, box) {
              final s = box.maxWidth;
              Widget line(String text, double size, FontWeight w) => SizedBox(
                    height: size * s * 1.28,
                    child: FittedBox(
                      fit: BoxFit.scaleDown,
                      child: Text(text, maxLines: 1, style: TextStyle(color: Colors.white, fontSize: size * s, height: 1.1, fontWeight: w)),
                    ),
                  );
              return Container(
                padding: EdgeInsets.all(s * 0.024),
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(s * 0.13),
                  gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: edge),
                  boxShadow: [BoxShadow(color: c.withValues(alpha: 0.28), blurRadius: s * 0.06, offset: Offset(0, s * 0.02))],
                ),
                child: Container(
                  clipBehavior: Clip.antiAlias,
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(s * 0.11),
                    gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color.lerp(c, Colors.white, 0.30)!, c, Color.lerp(c, Colors.black, 0.28)!]),
                  ),
                  child: Column(children: [
                    Expanded(
                      child: Center(
                        child: Container(
                          padding: EdgeInsets.all(s * 0.018),
                          decoration: BoxDecoration(shape: BoxShape.circle, gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: edge)),
                          child: UserAvatar(user: user, radius: s * 0.235),
                        ),
                      ),
                    ),
                    Container(
                      width: double.infinity,
                      padding: EdgeInsets.fromLTRB(s * 0.05, s * 0.018, s * 0.05, s * 0.025),
                      color: const Color(0x4D000000),
                      child: Column(mainAxisSize: MainAxisSize.min, children: [
                        line(named ? name : cpRelationLabel(kind), 0.135, FontWeight.w800),
                        line(lower, 0.115, FontWeight.w700),
                      ]),
                    ),
                  ]),
                ),
              );
            }),
          ),
        ),
      ),
    );
  }
}

/// "İlişkilerim": kare kartlar yan yana (önce CP, sonra En İyi Arkadaş ve Kanka); sığmazsa yana kayar. İlişki yoksa yer kaplamaz.
class RelationStrip extends StatelessWidget {
  /// `/api/cp/wall/:kişi` cevabı.
  final Map<String, dynamic>? wall;
  final void Function(Map<String, dynamic> user) onUser;
  const RelationStrip({super.key, required this.wall, required this.onUser});

  static const double card = 74;

  static List<(String, Map<String, dynamic>)> itemsOf(Map<String, dynamic>? wall) => [
        if (mapOf(wall?['cp']) case final cp? when mapOf(cp['user']) != null) ('cp', cp),
        for (final kind in const ['friend', 'kanka'])
          for (final it in listOf(mapOf(wall?[kind])?['items']))
            if (mapOf(it['user']) != null) (kind, it),
      ];

  @override
  Widget build(BuildContext context) {
    final items = itemsOf(wall);
    if (items.isEmpty) return const SizedBox.shrink();
    return Column(mainAxisSize: MainAxisSize.min, children: [
      Text(tx('İlişkilerim'), style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w700)),
      const SizedBox(height: 7),
      SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        clipBehavior: Clip.none, // yana kayarken ekranın kenarına kadar görünür
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          for (final (i, (kind, it)) in items.indexed)
            Padding(
              padding: EdgeInsetsDirectional.only(start: i == 0 ? 0 : 8),
              child: SizedBox.square(
                dimension: card,
                child: RelationCard(user: mapOf(it['user']), kind: kind, level: (it['level'] as num?)?.toInt() ?? 0, onTap: () => onUser(mapOf(it['user'])!)),
              ),
            ),
        ]),
      ),
    ]);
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
