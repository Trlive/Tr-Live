import 'dart:async';
import 'package:flutter/material.dart';
import '../l10n/l10n.dart';
import 'app_theme.dart';
import 'cp_widgets.dart' show heartPath;
import 'fig.dart';

// Onur unvanları: Saatlik 1-3, Haftalık Kral / Kraliçe / Yıldız ve Haftalık CP 1-3.
//   kapak            → [HonorRibbon]: ana sayfadaki oda kartının sol üst köşesindeki şerit
//   açılır profil,
//   Ben, kişi sayfası → [HonorPlates]: metal isim levhaları; dokununca [showHonorTitles] bütün unvanları anlatır
// Kimin hangi unvanı ne zamana kadar taşıdığını sunucu söyler (`honors: [{code, until}]`, önce en önemlisi).

/// Bir unvanın görünümü ve nasıl kazanıldığı.
@immutable
class HonorTitle {
  /// Sunucudaki adı; levha görselinin dosya adı da budur (assets/images/unvan/).
  final String code;

  /// Kapak şeridinin renkleri (soldan sağa).
  final List<Color> ribbon;
  const HonorTitle._(this.code, this.ribbon);

  static const _blue = [Color(0xFF0E4FD6), Color(0xFF2F8CFF)];
  static const _rose = [Color(0xFFD81B60), Color(0xFFFF6FA8)];

  /// Tanıtım penceresindeki sıra.
  static const all = [
    HonorTitle._('hourly1', _blue),
    HonorTitle._('hourly2', _blue),
    HonorTitle._('hourly3', _blue),
    HonorTitle._('king', [Color(0xFFA80F1E), Color(0xFFF0413F)]),
    HonorTitle._('queen', [Color(0xFFC2187F), Color(0xFFFF62B4)]),
    HonorTitle._('star', [Color(0xFF6A1FD0), Color(0xFFB45CFF)]),
    HonorTitle._('cp1', _rose),
    HonorTitle._('cp2', _rose),
    HonorTitle._('cp3', _rose),
  ];

  static HonorTitle? of(Object? code) {
    for (final t in all) {
      if (t.code == code) return t;
    }
    return null;
  }

  /// Unvanın sırası (Saatlik 2 → 2); sırasız unvanda 0.
  int get rank => int.tryParse(code.substring(code.length - 1)) ?? 0;
  bool get isCp => code.startsWith('cp');

  String get label => switch (code) {
        'hourly1' => tx('Saatlik 1'),
        'hourly2' => tx('Saatlik 2'),
        'hourly3' => tx('Saatlik 3'),
        'king' => tx('Haftalık Kral'),
        'queen' => tx('Haftalık Kraliçe'),
        'star' => tx('Haftalık Yıldız'),
        _ => tx('Haftalık CP {n}', {'n': rank}),
      };

  /// Nasıl kazanılır.
  String get how => switch (code) {
        'hourly1' || 'hourly2' || 'hourly3' => tx('Görüntülü yayında saatin en çok hediye alan {n}. yayıncısı', {'n': rank}),
        'king' => tx('Haftanın en çok hediye alan erkeği'),
        'queen' => tx('Haftanın en çok hediye alan kadını'),
        'star' => tx('Haftanın yıldız hediyelerinden birini en çok gönderen'),
        _ => tx('Haftanın en çok CP hediyesi gönderen {n}. çifti', {'n': rank}),
      };

  String get plate => 'assets/images/unvan/$code.webp';
}

/// Kazanılmış bir unvan ve bitişi.
typedef Honor = ({HonorTitle title, DateTime? until});

/// Sunucudan gelen listeyi okur: tanınmayan ve süresi dolan unvan çizilmez.
List<Honor> honorsOf(Object? raw) {
  final now = DateTime.now();
  final out = <Honor>[];
  for (final e in raw is List ? raw : const []) {
    if (e is! Map) continue;
    final t = HonorTitle.of(e['code']);
    final until = DateTime.tryParse('${e['until'] ?? ''}');
    if (t != null && (until == null || until.isAfter(now))) out.add((title: t, until: until));
  }
  return out;
}

/// Kalan süre: gün, saat ya da dakika.
String honorLeft(DateTime until) {
  final d = until.difference(DateTime.now());
  if (d.inDays >= 1) return tx('{n} gün kaldı', {'n': d.inDays});
  if (d.inHours >= 1) return tx('{n} saat kaldı', {'n': d.inHours});
  return tx('{n} dakika kaldı', {'n': d.inMinutes < 1 ? 1 : d.inMinutes});
}

// ---------------------------------------------------------------- Kapak şeridi

/// Birden çok unvanı olan kartların ortak saati: kaç kart olursa olsun tek zamanlayıcı; dinleyen yoksa durur.
class _Turn extends ChangeNotifier {
  _Turn._();
  static final instance = _Turn._();
  Timer? _timer;
  int n = 0;

  @override
  void addListener(VoidCallback listener) {
    super.addListener(listener);
    _timer ??= Timer.periodic(const Duration(seconds: 5), (_) {
      n++;
      notifyListeners();
    });
  }

  @override
  void removeListener(VoidCallback listener) {
    super.removeListener(listener);
    if (hasListeners) return;
    _timer?.cancel();
    _timer = null;
  }
}

/// Oda kartının sol üst köşesine oturan şerit: küçük simge ve eğik beyaz yazı. Birden çok unvan sırayla görünür.
class HonorRibbon extends StatelessWidget {
  final List<HonorTitle> titles;
  final double height;

  /// Yazı uzunsa (başka dil) bu genişliğe sığacak kadar küçülür.
  final double maxWidth;

  /// Kartın köşe yuvarlaklığı.
  final double corner;
  const HonorRibbon({super.key, required this.titles, required this.height, required this.maxWidth, this.corner = 10});

  @override
  Widget build(BuildContext context) {
    if (titles.isEmpty) return const SizedBox.shrink();
    if (titles.length == 1) return _ribbon(titles.first);
    return ListenableBuilder(
      listenable: _Turn.instance,
      builder: (_, _) => AnimatedSwitcher(
        duration: const Duration(milliseconds: 300),
        layoutBuilder: (cur, prev) => Stack(alignment: Alignment.topLeft, children: [...prev, ?cur]),
        child: _ribbon(titles[_Turn.instance.n % titles.length]),
      ),
    );
  }

  Widget _ribbon(HonorTitle t) {
    final h = height;
    return Directionality(
      key: ValueKey(t.code),
      textDirection: TextDirection.ltr, // şekil ve simge her dilde soldadır
      child: ConstrainedBox(
        constraints: BoxConstraints(maxWidth: maxWidth),
        child: CustomPaint(
          painter: _RibbonPainter(t.ribbon, corner),
          child: SizedBox(
            height: h,
            child: Padding(
              padding: EdgeInsets.only(left: h * 0.16, right: h * 0.62),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                SizedBox.square(dimension: h * 0.92, child: _emblem(t, h * 0.92)),
                SizedBox(width: h * 0.16),
                Flexible(
                  child: FittedBox(
                    fit: BoxFit.scaleDown,
                    child: Text(
                      t.label,
                      maxLines: 1,
                      style: TextStyle(
                        color: Colors.white,
                        fontSize: h * 0.56,
                        height: 1.1,
                        fontWeight: FontWeight.w800,
                        fontStyle: FontStyle.italic,
                        shadows: const [Shadow(color: Color(0x66000000), blurRadius: 2, offset: Offset(0, 1))],
                      ),
                    ),
                  ),
                ),
              ]),
            ),
          ),
        ),
      ),
    );
  }

  static Widget _emblem(HonorTitle t, double s) => switch (t.code) {
        'king' => Fig('tac_kral', width: s, height: s),
        'queen' => Fig('tac_kralice', width: s, height: s),
        'star' => Fig('rozet_hafta', width: s, height: s),
        _ when t.isCp => CustomPaint(size: Size.square(s), painter: const _PairPainter()),
        _ => Fig('rozet_saat', width: s, height: s),
      };
}

/// Şeridin zemini: sol üstü kartın köşesi gibi yuvarlak, sağ ucu eğik kesik; üstünde ince ışık.
class _RibbonPainter extends CustomPainter {
  final List<Color> colors;
  final double corner;
  const _RibbonPainter(this.colors, this.corner);

  @override
  void paint(Canvas canvas, Size size) {
    final w = size.width, h = size.height, r = corner.clamp(0.0, h).toDouble();
    final cut = h * 0.42;
    final p = Path()
      ..moveTo(0, r)
      ..quadraticBezierTo(0, 0, r, 0)
      ..lineTo(w - h * 0.12, 0)
      ..quadraticBezierTo(w, 0, w - h * 0.05, h * 0.12)
      ..lineTo(w - cut, h * 0.90)
      ..quadraticBezierTo(w - cut - h * 0.05, h, w - cut - h * 0.18, h)
      ..lineTo(0, h)
      ..close();
    final box = Offset.zero & size;
    canvas.drawPath(p.shift(const Offset(0, 1)), Paint()..color = const Color(0x59000000));
    canvas.drawPath(p, Paint()..shader = LinearGradient(colors: colors).createShader(box));
    canvas.drawPath(
      p,
      Paint()
        ..shader = const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0x59FFFFFF), Color(0x00FFFFFF), Color(0x26000000)], stops: [0, 0.5, 1])
            .createShader(box),
    );
  }

  @override
  bool shouldRepaint(_RibbonPainter old) => old.colors != colors || old.corner != corner;
}

/// CP şeridinin simgesi: iç içe iki kalp.
class _PairPainter extends CustomPainter {
  const _PairPainter();

  @override
  void paint(Canvas canvas, Size size) {
    final s = size.width;
    void heart(Offset c, double w, List<Color> colors) {
      final p = heartPath(c, w);
      canvas.drawPath(p, Paint()..shader = LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: colors).createShader(Rect.fromCircle(center: c, radius: w / 2)));
      canvas.drawPath(
        p,
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = s * 0.06
          ..color = Colors.white,
      );
    }

    heart(Offset(s * 0.66, s * 0.38), s * 0.50, const [Color(0xFFFFD0E4), Color(0xFFFF8FBF)]);
    heart(Offset(s * 0.38, s * 0.56), s * 0.62, const [Color(0xFFFF8FBF), Color(0xFFE0115F)]);
  }

  @override
  bool shouldRepaint(_PairPainter old) => false;
}

// ---------------------------------------------------------------- Metal levha

/// Unvan levhası: görselin ucu ve simgesi aynı kalır, ortası yazının boyuna göre uzar.
class HonorPlate extends StatelessWidget {
  final HonorTitle title;
  final double height;

  /// Kazanılmamış unvan: renksiz ve soluk.
  final bool dim;
  const HonorPlate(this.title, {super.key, this.height = 38, this.dim = false});

  /// Görselin ölçüleri: 360x120; 142-306 arası uzar. Yazı simgenin bittiği yerden başlar (madalyon dar, taç ve kanatlar geniş).
  static const _h = 120.0, _from = 142.0, _to = 306.0;

  static const _grey = ColorFilter.matrix([
    0.30, 0.42, 0.10, 0, 0, //
    0.30, 0.42, 0.10, 0, 0, //
    0.30, 0.42, 0.10, 0, 0, //
    0, 0, 0, 0.55, 0,
  ]);

  @override
  Widget build(BuildContext context) {
    final k = height / _h;
    final plate = MediaQuery.withNoTextScaling(
      child: Directionality(
        textDirection: TextDirection.ltr,
        child: SizedBox(
          height: height,
          child: Stack(children: [
            Positioned.fill(
              child: Image(
                image: ExactAssetImage(title.plate, scale: 1 / k),
                centerSlice: Rect.fromLTRB(_from * k, 1 * k, _to * k, (_h - 1) * k),
                fit: BoxFit.fill,
                filterQuality: FilterQuality.medium,
                errorBuilder: (_, _, _) => Padding(
                  padding: EdgeInsets.symmetric(vertical: height * 0.25),
                  child: DecoratedBox(decoration: BoxDecoration(gradient: LinearGradient(colors: title.ribbon), borderRadius: BorderRadius.circular(height))),
                ),
              ),
            ),
            Padding(
              padding: EdgeInsets.only(left: (title.code.startsWith('hourly') ? 124 : 143) * k, right: 50 * k),
              child: Center(
                widthFactor: 1,
                child: Text(
                  title.label,
                  maxLines: 1,
                  style: TextStyle(
                    color: Colors.white,
                    fontSize: height * 0.29,
                    height: 1.1,
                    fontWeight: FontWeight.w800,
                    shadows: const [Shadow(color: Color(0x8C000000), blurRadius: 2, offset: Offset(0, 1))],
                  ),
                ),
              ),
            ),
          ]),
        ),
      ),
    );
    return Semantics(label: title.label, excludeSemantics: true, child: dim ? ColorFiltered(colorFilter: _grey, child: plate) : plate);
  }
}

/// Kişinin süren unvanları: yan yana levhalar, sığmayan alt satıra iner. Unvanı yoksa yer kaplamaz.
class HonorPlates extends StatelessWidget {
  final List<Honor> honors;
  final double height;
  const HonorPlates(this.honors, {super.key, this.height = 38});

  @override
  Widget build(BuildContext context) {
    if (honors.isEmpty) return const SizedBox.shrink();
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: () => showHonorTitles(context, honors),
      child: Wrap(
        alignment: WrapAlignment.center,
        spacing: 2,
        children: [for (final h in honors) FittedBox(fit: BoxFit.scaleDown, child: HonorPlate(h.title, height: height))],
      ),
    );
  }
}

// ---------------------------------------------------------------- Onur Unvanı penceresi

/// Bütün unvanlar: [won] renkli ve kalan süresiyle, ötekiler soluk ve nasıl kazanıldığıyla.
Future<void> showHonorTitles(BuildContext context, List<Honor> won) => showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: const Color(0xFF17141F),
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(20))),
      builder: (_) => HonorTitlesSheet(won),
    );

class HonorTitlesSheet extends StatelessWidget {
  final List<Honor> won;
  const HonorTitlesSheet(this.won, {super.key});

  @override
  Widget build(BuildContext context) {
    final codes = {for (final h in won) h.title.code};
    Widget row(HonorTitle t, {Honor? mine}) => Padding(
          padding: const EdgeInsets.symmetric(vertical: 5),
          child: Row(children: [
            SizedBox(
              width: 158,
              child: Align(
                alignment: AlignmentDirectional.centerStart,
                child: FittedBox(fit: BoxFit.scaleDown, child: HonorPlate(t, height: 40, dim: mine == null)),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                Text(t.how, style: TextStyle(color: mine == null ? Colors.white60 : Colors.white, fontSize: 12.5, height: 1.25)),
                if (mine?.until != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 2),
                    child: Text(honorLeft(mine!.until!), style: const TextStyle(color: Pal.amber, fontSize: 12, fontWeight: FontWeight.w700)),
                  ),
              ]),
            ),
          ]),
        );
    return SafeArea(
      top: false,
      child: ConstrainedBox(
        constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * 0.8),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(48, 14, 48, 8),
            child: Text(tx('Onur Unvanı'), style: const TextStyle(color: Pal.amber, fontSize: 17, fontWeight: FontWeight.w800)),
          ),
          Flexible(
            child: ListView(shrinkWrap: true, padding: const EdgeInsets.fromLTRB(16, 0, 16, 16), children: [
              for (final h in won) row(h.title, mine: h),
              if (won.isNotEmpty) const Divider(height: 18, color: Colors.white12),
              for (final t in HonorTitle.all)
                if (!codes.contains(t.code)) row(t),
            ]),
          ),
        ]),
      ),
    );
  }
}
