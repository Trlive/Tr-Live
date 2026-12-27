import 'dart:async';
import 'dart:math' as math;
import 'dart:ui' as ui;
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import '../l10n/l10n.dart';
import '../services/api.dart';
import 'common.dart';
import 'fig.dart';
import 'style_cosmetics.dart';

// Altın + taş süsler: oda kartı çerçeveleri, görüntülü karelerin çerçeveleri, Kral & Kraliçe kartı ve odadaki sıra etiketi.
// Görseller assets/figma/ altındadır; dosya yoksa süs çizilmez, içerik görünmeye devam eder. Yazılar görselde değil burada
// çizilir (8 dil). Parıltılar StyleLoopState kurallarına uyar: zayıf telefonda ve "hareketi azalt" açıkken durur.

// ---------------------------------------------------------------- Oda kartı çerçevesi

/// Oda kartının süslü çerçevesi. Görsel kartın 1,14 katıdır: altın kenar kartın kenarında durur, köşe taşları ve taç dışarı taşar.
class RoomOrnament {
  final String asset;

  /// Üst levhadaki yazı (çeviri anahtarı); null: levhasız çerçeve.
  final String? title;
  const RoomOrnament._(this.asset, [this.title]);

  static const hourly = RoomOrnament._('oda_saat', 'Saatlik 1');
  static const weekStar = RoomOrnament._('oda_hafta', 'Haftalık Yıldız');
  static const king = RoomOrnament._('oda_kral');
  static const queen = RoomOrnament._('oda_kralice');
  static const gold = RoomOrnament._('oda_altin');
  static const crystal = RoomOrnament._('oda_kristal');

  /// Her kenardan taşma (kart genişliğine oran).
  static const overflow = 0.07;

  /// Odanın çerçevesi. Öncelik: Saatlik 1 > geçen haftanın Kralı / Kraliçesi / Yıldızı > sahibin takılı oda kartı.
  static RoomOrnament? ofRoom(Map<String, dynamic> room) {
    if (room['hourlyTopUntil'] != null) return hourly;
    return switch (room['ownerTitle']) {
      'king' => king,
      'queen' => queen,
      'star' => weekStar,
      _ => ofStyle(mapOf(room['owner'])?['roomCardUrl'] as String?),
    };
  }

  /// Mağazadaki oda kartı ('style:room_gold' / 'style:room_neon').
  static RoomOrnament? ofStyle(String? url) => switch (styleKeyOf(url)) {
        'room_gold' => gold,
        'room_neon' => crystal,
        _ => null,
      };
}

/// Çerçeveyi [size] kenarlı kartın tam üstüne koyar (Stack içinde; Stack'in clipBehavior'ı Clip.none olmalı).
class RoomOrnamentLayer extends StatelessWidget {
  final RoomOrnament ornament;
  final double size;
  const RoomOrnamentLayer({super.key, required this.ornament, required this.size});

  @override
  Widget build(BuildContext context) {
    final o = size * RoomOrnament.overflow;
    return Positioned(left: -o, top: -o, width: size + 2 * o, height: size + 2 * o, child: RoomOrnamentFrame(ornament: ornament));
  }
}

class RoomOrnamentFrame extends StatefulWidget {
  final RoomOrnament ornament;
  const RoomOrnamentFrame({super.key, required this.ornament});

  @override
  State<RoomOrnamentFrame> createState() => _RoomOrnamentFrameState();
}

class _RoomOrnamentFrameState extends StyleLoopState<RoomOrnamentFrame> {
  static const _native = 600; // görselin kenarı (piksel)

  @override
  Duration get period => const Duration(milliseconds: 5200);

  @override
  Widget build(BuildContext context) {
    final orn = widget.ornament;
    return IgnorePointer(
      child: LayoutBuilder(builder: (context, box) {
        final full = box.biggest.shortestSide; // çerçevenin tamamı
        final card = full / (1 + 2 * RoomOrnament.overflow);
        // Küçük önizlemede görsel küçük çözülür (bellek).
        final px = (full * MediaQuery.devicePixelRatioOf(context)).ceil();
        final image = Fig.provider(orn.asset);
        return Stack(children: [
          Positioned.fill(
            child: Image(
              image: px < _native ? ResizeImage(image, width: px) : image,
              fit: BoxFit.fill,
              filterQuality: FilterQuality.medium,
              gaplessPlayback: true,
              errorBuilder: (_, _, _) => const SizedBox.shrink(),
            ),
          ),
          if (orn.title != null)
            Positioned(
              left: full * 0.5 - card * 0.27,
              width: card * 0.54,
              top: (full - card) / 2 + card * 0.04 - card * 0.0425,
              height: card * 0.085,
              child: FittedBox(
                fit: BoxFit.scaleDown,
                child: Text(
                  tx(orn.title!),
                  maxLines: 1,
                  style: TextStyle(
                    color: const Color(0xFFFFF6D6),
                    fontSize: card * 0.071,
                    height: 1.1,
                    letterSpacing: card * 0.0015,
                    fontWeight: FontWeight.w900,
                    shadows: const [Shadow(color: Color(0xCC1A0633), blurRadius: 3, offset: Offset(0, 1))],
                  ),
                ),
              ),
            ),
          Positioned.fill(
            child: RepaintBoundary(
              child: AnimatedBuilder(animation: loop, builder: (_, _) => CustomPaint(painter: _TwinklePainter(loop.value))),
            ),
          ),
        ]);
      }),
    );
  }
}

/// Köşe taşlarında sırayla parlayan yıldızlar (bulanıklık yok: ucuz).
class _TwinklePainter extends CustomPainter {
  final double t;
  _TwinklePainter(this.t);

  static const _spots = [Offset(0.045, 0.045), Offset(0.955, 0.955), Offset(0.97, 0.5), Offset(0.955, 0.045), Offset(0.03, 0.5), Offset(0.045, 0.955), Offset(0.5, 0.965)];
  static const _len = 0.2;

  @override
  void paint(Canvas canvas, Size size) {
    final card = size.shortestSide / (1 + 2 * RoomOrnament.overflow);
    final o = card * RoomOrnament.overflow;
    for (var i = 0; i < _spots.length; i++) {
      final p = (t + i / _spots.length) % 1;
      if (p > _len) continue;
      final k = math.sin(math.pi * p / _len);
      final c = Offset(o + _spots[i].dx * card, o + _spots[i].dy * card);
      canvas.drawCircle(c, card * 0.035 * k, Paint()..color = Colors.white.withValues(alpha: 0.35 * k));
      styleSparkle(canvas, c, card * 0.085 * k, Colors.white.withValues(alpha: 0.95 * k));
    }
  }

  @override
  bool shouldRepaint(_TwinklePainter o) => o.t != t;
}

// ---------------------------------------------------------------- Görüntülü karenin çerçevesi

/// Görüntülü odadaki kare / konuk penceresi çerçevesinin rengi.
enum SquareTone {
  gold('altin'),
  blue('mavi'),
  pink('pembe'),
  violet('mor');

  final String key;
  const SquareTone(this.key);

  /// Kullanıcının zaten taktığı çerçevenin kare karşılığı: yuvarlak çerçevesi olan kişinin görüntüsü de çerçeveli görünür
  /// (yeni hak ya da ücret yok). Çerçevesi olmayan ve gizli kullanıcıda null.
  static SquareTone? of(Map<String, dynamic>? user) {
    if (user == null || user['isHidden'] == true) return null;
    final url = user['frameUrl'] as String?;
    switch (styleKeyOf(url)) {
      case 'frame_champ_blue':
        return blue;
      case 'frame_champ_pink':
        return pink;
    }
    final wip = ((user['wipFrame'] ?? user['wipLevel']) as num?)?.toInt() ?? 0;
    if (wip >= 7) return gold;
    return wip > 0 || (url != null && url.isNotEmpty) ? violet : null;
  }
}

/// Her en-boy oranına uyan süslü kare çerçeve: köşeler bozulmadan durur, kenarlar uzar (dokuz parçalı görsel).
class SquareFrame extends StatefulWidget {
  final SquareTone tone;

  /// Üst ortadaki taç / taş süsü (yalnız büyük karede).
  final bool crest;
  const SquareFrame({super.key, required this.tone, this.crest = false});

  @override
  State<SquareFrame> createState() => _SquareFrameState();
}

class _SquareFrameState extends State<SquareFrame> {
  ImageStream? _stream;
  ImageInfo? _info;
  late final _listener = ImageStreamListener(_onImage, onError: (_, _) {});

  void _onImage(ImageInfo info, bool _) {
    if (!mounted) return info.dispose();
    setState(() {
      _info?.dispose();
      _info = info;
    });
  }

  void _resolve() {
    final s = Fig.provider('kare_${widget.tone.key}').resolve(createLocalImageConfiguration(context));
    if (s.key == _stream?.key) return;
    _stream?.removeListener(_listener);
    _stream = s..addListener(_listener);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _resolve();
  }

  @override
  void didUpdateWidget(SquareFrame old) {
    super.didUpdateWidget(old);
    if (old.tone != widget.tone) _resolve();
  }

  @override
  void dispose() {
    _stream?.removeListener(_listener);
    _info?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final image = _info?.image;
    if (image == null) return const SizedBox.shrink();
    return IgnorePointer(
      child: LayoutBuilder(builder: (_, box) {
        final s = box.biggest.shortestSide;
        return Stack(children: [
          Positioned.fill(child: RepaintBoundary(child: CustomPaint(painter: _NinePainter(image)))),
          if (widget.crest)
            Positioned(top: 0, left: 0, right: 0, child: Center(child: Fig('kareust_${widget.tone.key}', width: s * 0.34, height: s * 0.17))),
        ]);
      }),
    );
  }
}

class _NinePainter extends CustomPainter {
  final ui.Image image;
  _NinePainter(this.image);

  static const _corner = 176.0; // köşe parçasının kenarı (piksel)
  static const _full = 590.0; // köşelerin doğru oranda durduğu çerçeve boyu (piksel)

  @override
  void paint(Canvas canvas, Size size) {
    if (size.shortestSide < 24) return;
    // Çerçeve görselinin saydam payı hücrenin dışında kalsın: altın kenar tam hücre kenarında durur.
    final rect = (Offset.zero & size).inflate(size.shortestSide * 0.028);
    final k = rect.shortestSide / _full;
    canvas.save();
    canvas.clipRect(Offset.zero & size);
    canvas.scale(k);
    canvas.drawImageNine(
      image,
      Rect.fromLTRB(_corner, _corner, image.width - _corner, image.height - _corner),
      Rect.fromLTRB(rect.left / k, rect.top / k, rect.right / k, rect.bottom / k),
      Paint()..filterQuality = FilterQuality.medium,
    );
    canvas.restore();
  }

  @override
  bool shouldRepaint(_NinePainter o) => !identical(o.image, image);
}

/// Kamerası kapalı karenin zemini: kişinin fotoğrafı bulanık ve koyu. Bulanıklık, fotoğrafı çok küçük çözüp büyütmekle elde
/// edilir (her karede yeniden hesaplanan ekran bulanıklığı yok: 12 kişilik görüntülü odada telefonu yormaz).
class SoftPhotoBackdrop extends StatelessWidget {
  final Map<String, dynamic>? user;
  const SoftPhotoBackdrop({super.key, this.user});

  @override
  Widget build(BuildContext context) {
    final url = Api.absoluteUrl(user?['avatarUrl'] as String?);
    return Stack(fit: StackFit.expand, children: [
      const DecoratedBox(decoration: BoxDecoration(gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFF3A1F66), Color(0xFF1B0F38)]))),
      if (url != null)
        Image(
          image: NetImage(url, targetW: 18, targetH: 18),
          fit: BoxFit.cover,
          filterQuality: FilterQuality.high,
          gaplessPlayback: true,
          errorBuilder: (_, _, _) => const SizedBox.shrink(),
        ),
      const DecoratedBox(decoration: BoxDecoration(gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0x59200F45), Color(0xA6120828)]))),
    ]);
  }
}

/// Kamerası kapalı kişi: bulanık fotoğraf zemini, ortada ince halkalı yuvarlak profil.
class CameraOff extends StatelessWidget {
  final Map<String, dynamic>? user;
  final double radius;
  final Widget? caption;
  final Alignment alignment;
  const CameraOff({super.key, required this.user, required this.radius, this.caption, this.alignment = Alignment.center});

  @override
  Widget build(BuildContext context) {
    return Stack(fit: StackFit.expand, children: [
      SoftPhotoBackdrop(user: user),
      Align(
        alignment: alignment,
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Container(
            padding: const EdgeInsets.all(1.5),
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              border: Border.all(color: Colors.white.withValues(alpha: 0.75), width: 1.5),
              boxShadow: [BoxShadow(color: Colors.black.withValues(alpha: 0.35), blurRadius: radius * 0.35, offset: Offset(0, radius * 0.08))],
            ),
            child: UserAvatar(user: user, radius: radius),
          ),
          ?caption,
        ]),
      ),
    ]);
  }
}

/// Görüntülü odada bir kişinin karesi: görüntüsü, konuşma ışığı, çerçevesi ve adı. Çerçevesi olan kişide ad, çerçevenin alt
/// kenarındaki levhada durur; olmayanda kare ince ışıklı kenarlıdır ve ad sol alttadır.
class SquareProfile extends StatelessWidget {
  final Map<String, dynamic>? user;
  final Size size;

  /// Görüntü ya da [CameraOff].
  final Widget content;
  final bool speaking;
  final bool host;

  /// Sağdaki küçük konuk penceresi (yuvarlak köşeli). Izgarada kareler birbirine bitişiktir, köşeleri düzdür.
  final bool pip;

  /// Puan yazısı (sayım açıkken) ve sağ üstteki simge (susturulmuş koltuk).
  final String? score;
  final Widget? badge;
  const SquareProfile({super.key, required this.user, required this.size, required this.content, this.speaking = false, this.host = false, this.pip = false, this.score, this.badge});

  static (List<Color>, Color) _plate(SquareTone t) => switch (t) {
        SquareTone.gold => (const [Color(0xF2611019), Color(0xF2240508)], const Color(0xFFF5CE6A)),
        SquareTone.blue => (const [Color(0xF21D55C4), Color(0xF20A2056)], const Color(0xFFF5CE6A)),
        SquareTone.pink => (const [Color(0xF2C02C7E), Color(0xF24E0C34)], const Color(0xFFFFD0A8)),
        SquareTone.violet => (const [Color(0xF26A3CC8), Color(0xF2280F5E)], const Color(0xFFD9C6FF)),
      };

  @override
  Widget build(BuildContext context) {
    final side = size.shortestSide;
    final tone = SquareTone.of(user);
    final edge = tone == null ? 0.0 : side * 0.062; // çerçeve kenarının kalınlığı
    final radius = BorderRadius.circular(pip ? 8 : 0);
    final fs = (side * 0.11).clamp(9.0, 12.0).toDouble();
    const shadow = [Shadow(color: Colors.black87, blurRadius: 3)];
    final name = Row(mainAxisSize: MainAxisSize.min, children: [
      if (host) Icon(Icons.star_rounded, size: fs + 2, color: Colors.amber, shadows: shadow),
      Flexible(
        child: WipNameText(
          (user?['displayName'] ?? '').toString(),
          level: (user?['wipLevel'] as num?)?.toInt(),
          color: parseColor(user?['nameColor'] as String?) ?? Colors.white,
          style: TextStyle(fontSize: fs, height: 1.15, fontWeight: FontWeight.w700, shadows: shadow),
        ),
      ),
    ]);
    final points = score == null ? null : Text(score!, maxLines: 1, style: TextStyle(fontSize: fs * 0.95, height: 1.2, fontWeight: FontWeight.w700, color: Colors.amberAccent, shadows: shadow));
    return ClipRRect(
      borderRadius: radius,
      clipBehavior: pip ? Clip.antiAlias : Clip.hardEdge,
      child: Stack(fit: StackFit.expand, children: [
        const ColoredBox(color: Color(0xFF2A1450)),
        content,
        // Ad okunaklı kalsın diye altta hafif karartı.
        Align(
          alignment: Alignment.bottomCenter,
          child: SizedBox(
            height: side * 0.42,
            width: double.infinity,
            child: const IgnorePointer(child: DecoratedBox(decoration: BoxDecoration(gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0x00000000), Color(0x8C0A0418)])))),
          ),
        ),
        // Konuşma ışığı: karenin (çerçevesi varsa çerçevenin iç) kenarında içe doğru sönen yeşil ışık; düzeni değiştirmez.
        Padding(
          padding: EdgeInsets.all(edge),
          child: IgnorePointer(
            child: AnimatedOpacity(
              duration: const Duration(milliseconds: 120),
              opacity: speaking ? 1 : 0,
              child: CustomPaint(painter: _SpeakGlowPainter(tone == null && pip ? 8 : 0)),
            ),
          ),
        ),
        if (tone != null)
          SquareFrame(tone: tone, crest: side >= 150)
        else
          IgnorePointer(child: CustomPaint(painter: _ThinEdgePainter(pip ? 8 : 0))),
        if (badge != null) Positioned(top: 4 + edge * 1.9, right: 4 + edge * 1.9, child: IgnorePointer(child: badge)),
        if (tone == null)
          Positioned(left: 5, right: 4, bottom: 3, child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [name, ?points]))
        else
          Positioned(
            left: 2,
            right: 2,
            bottom: side * 0.012,
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              if (points != null) Padding(padding: EdgeInsets.only(bottom: edge * 0.4), child: points),
              ConstrainedBox(
                constraints: BoxConstraints(maxWidth: size.width * (side >= 150 ? 0.62 : 0.86)),
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: _plate(tone).$1),
                    borderRadius: BorderRadius.circular(fs),
                    border: Border.all(color: _plate(tone).$2, width: 0.9),
                    boxShadow: const [BoxShadow(color: Color(0x80000000), blurRadius: 3, offset: Offset(0, 1))],
                  ),
                  child: Padding(padding: EdgeInsets.symmetric(horizontal: fs * 0.7, vertical: fs * 0.12), child: name),
                ),
              ),
            ]),
          ),
      ]),
    );
  }
}

/// Kenardan içe sönen yeşil ışık: iç içe ince çizgiler (ekran bulanıklığı kullanılmaz, 12 kişilik odada yük getirmez).
class _SpeakGlowPainter extends CustomPainter {
  final double radius;
  const _SpeakGlowPainter(this.radius);

  @override
  void paint(Canvas canvas, Size size) {
    for (final (w, a) in const [(14.0, 0.035), (12.0, 0.045), (10.0, 0.055), (8.0, 0.07), (6.0, 0.09), (4.0, 0.14), (1.8, 1.0)]) {
      final r = (Offset.zero & size).deflate(w / 2);
      canvas.drawRRect(
        RRect.fromRectAndRadius(r, Radius.circular(math.max(0, radius - w / 2))),
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = w
          ..color = const Color(0xFF5CF29B).withValues(alpha: a),
      );
    }
  }

  @override
  bool shouldRepaint(_SpeakGlowPainter o) => o.radius != radius;
}

/// Çerçevesi olmayan karenin ince kenarı: köşelerde parlayan, ortada sönen açık mor çizgi.
class _ThinEdgePainter extends CustomPainter {
  final double radius;
  const _ThinEdgePainter(this.radius);

  @override
  void paint(Canvas canvas, Size size) {
    final r = (Offset.zero & size).deflate(0.6);
    canvas.drawRRect(
      RRect.fromRectAndRadius(r, Radius.circular(radius)),
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.2
        ..shader = const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xE6FFFFFF), Color(0x66C9A9FF), Color(0x59FFFFFF), Color(0x66C9A9FF), Color(0xE6FFFFFF)]).createShader(r),
    );
  }

  @override
  bool shouldRepaint(_ThinEdgePainter o) => o.radius != radius;
}

// ---------------------------------------------------------------- Kral & Kraliçe

/// Geçen haftanın Kralı ve Kraliçesi. Ana sayfadaki banner, etkinlik özetini alınca burayı doldurur (ikinci istek yok).
final ValueNotifier<({Map<String, dynamic>? king, Map<String, dynamic>? queen})> crownedPair = ValueNotifier((king: null, queen: null));

void setCrowned(dynamic crowned) {
  final c = mapOf(crowned);
  crownedPair.value = (king: mapOf(c?['king']), queen: mapOf(c?['queen']));
}

/// Yan yana Kral ve Kraliçe kartı. Biri henüz yoksa yerinde boş taht görünür ve dokununca etkinlik sayfası açılır.
class RoyalPair extends StatelessWidget {
  final Map<String, dynamic>? king;
  final Map<String, dynamic>? queen;

  /// Bir kartın kenarı ve iki kart arası (oda ızgarasıyla aynı ölçü).
  final double side;
  final double gap;
  final void Function(Map<String, dynamic> user) onUser;
  final void Function(String kind) onEmpty;
  const RoyalPair({super.key, required this.king, required this.queen, required this.side, required this.gap, required this.onUser, required this.onEmpty});

  Widget _slot(String kind, Map<String, dynamic>? user, RoomOrnament orn, String title, List<Color> tones) {
    final hidden = user?['isHidden'] == true;
    final url = Api.absoluteUrl(user?['avatarUrl'] as String?);
    final name = (user?['displayName'] ?? '').toString();
    return Semantics(
      button: true,
      label: '$title $name',
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: user == null ? () => onEmpty(kind) : (hidden ? null : () => onUser(user)),
        child: SizedBox.square(
          dimension: side,
          child: Stack(clipBehavior: Clip.none, children: [
            Positioned.fill(
              child: ClipRRect(
                borderRadius: BorderRadius.circular(10),
                child: Stack(fit: StackFit.expand, children: [
                  DecoratedBox(decoration: BoxDecoration(gradient: RadialGradient(center: const Alignment(0, -0.2), radius: 0.95, colors: tones))),
                  if (url != null)
                    NetImg(url, box: Size.square(side), fit: BoxFit.cover)
                  else
                    Center(child: hidden ? HiddenAvatar(radius: side * 0.24) : Icon(Icons.person_rounded, size: side * 0.5, color: Colors.white24)),
                  const DecoratedBox(
                    decoration: BoxDecoration(
                      gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0x33000000), Color(0x00000000), Color(0x00000000), Color(0xD9100418)], stops: [0, 0.2, 0.52, 1]),
                    ),
                  ),
                ]),
              ),
            ),
            RoomOrnamentLayer(ornament: orn, size: side),
            Positioned(
              left: side * 0.17,
              right: side * 0.17,
              bottom: side * 0.115,
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                goldText(title, side * 0.088),
                if (name.isNotEmpty)
                  Text(
                    name,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(color: Colors.white, fontSize: side * 0.074, height: 1.2, fontWeight: FontWeight.w800, shadows: const [Shadow(color: Colors.black87, blurRadius: 3)]),
                  ),
              ]),
            ),
          ]),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final emblem = side * 0.34;
    return MediaQuery(
      data: MediaQuery.of(context).copyWith(textScaler: TextScaler.noScaling),
      child: Center(
        child: SizedBox(
          width: side * 2 + gap,
          height: side,
          child: Stack(clipBehavior: Clip.none, children: [
            Positioned(left: 0, top: 0, child: _slot('king', king, RoomOrnament.king, tx('KRAL'), const [Color(0xFF8E1F2C), Color(0xFF2A0A18)])),
            Positioned(right: 0, top: 0, child: _slot('queen', queen, RoomOrnament.queen, tx('KRALİÇE'), const [Color(0xFFB23A78), Color(0xFF34102C)])),
            Positioned(
              left: side + gap / 2 - emblem / 2,
              top: side * 0.5 - emblem / 2,
              width: emblem,
              height: emblem,
              child: const IgnorePointer(child: Fig('amblem')),
            ),
          ]),
        ),
      ),
    );
  }
}

/// Altın degrade yazı (levha ve unvanlar).
Widget goldText(String text, double size) => ShaderMask(
      blendMode: BlendMode.srcIn,
      shaderCallback: (r) => const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFFFFF7CF), Color(0xFFFFD35A), Color(0xFFE39A1C)]).createShader(r),
      child: Text(text, maxLines: 1, style: TextStyle(color: Colors.white, fontSize: size, height: 1.15, letterSpacing: size * 0.06, fontWeight: FontWeight.w900)),
    );

// ---------------------------------------------------------------- Odadaki sıra etiketi

/// Oda sahibinin süren saatteki sırası ve geçen haftadan gelen unvanı.
@immutable
class HostStanding {
  final int? rank;
  final DateTime? endsAt;

  /// 'king' | 'queen' | 'star' | null
  final String? title;
  const HostStanding({this.rank, this.endsAt, this.title});

  factory HostStanding.of(Map<String, dynamic> r) =>
      HostStanding(rank: (r['rank'] as num?)?.toInt(), endsAt: DateTime.tryParse('${r['endsAt'] ?? ''}'), title: r['title'] as String?);

  /// Canlı olay yalnız saatlik sırayı değiştirir.
  HostStanding withRank(Map<String, dynamic> e) => HostStanding(rank: (e['rank'] as num?)?.toInt(), endsAt: DateTime.tryParse('${e['endsAt'] ?? ''}'), title: title);

  bool get ranked => rank != null && (endsAt == null || endsAt!.isAfter(DateTime.now()));
}

/// Oda başlığındaki etiket: "Saatlik No.2" ile "Haftalık Yıldız" (ya da Kral / Kraliçe) aynı yerde sırayla görünür.
class StandingChip extends StatefulWidget {
  final HostStanding standing;
  final double height;
  final VoidCallback onHourly;
  final VoidCallback onWeekly;
  const StandingChip({super.key, required this.standing, required this.height, required this.onHourly, required this.onWeekly});

  @override
  State<StandingChip> createState() => _StandingChipState();
}

class _StandingChipState extends State<StandingChip> {
  Timer? _flip;
  Timer? _expire;
  int _i = 0;

  @override
  void initState() {
    super.initState();
    _sync();
  }

  @override
  void didUpdateWidget(StandingChip old) {
    super.didUpdateWidget(old);
    if (old.standing != widget.standing) _sync();
  }

  void _sync() {
    _flip?.cancel();
    _expire?.cancel();
    final s = widget.standing;
    _i = 0;
    if (!s.ranked) return;
    _flip = Timer.periodic(const Duration(seconds: 6), (_) {
      if (mounted) setState(() => _i = 1 - _i);
    });
    // Saat bitince sıra kendiliğinden kalkar (yeni sıra olayla gelir).
    if (s.endsAt != null) {
      _expire = Timer(s.endsAt!.difference(DateTime.now()) + const Duration(milliseconds: 200), () {
        if (mounted) setState(_sync);
      });
    }
  }

  @override
  void dispose() {
    _flip?.cancel();
    _expire?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.standing;
    final h = widget.height;
    final hourly = s.ranked && _i == 0;
    final (icon, label, colors) = hourly
        ? ('rozet_saat', tx('Saatlik No.{n}', {'n': '${s.rank}'}), const [Color(0xFF1F63D8), Color(0xFF0E2A6E)])
        : switch (s.title) {
            'king' => ('tac_kral', tx('Kral'), const [Color(0xFFB3261E), Color(0xFF4A0D16)]),
            'queen' => ('tac_kralice', tx('Kraliçe'), const [Color(0xFFC2408A), Color(0xFF511740)]),
            'star' => ('rozet_hafta', tx('Haftalık Yıldız'), const [Color(0xFF7B2FD0), Color(0xFF34105F)]),
            _ => ('rozet_hafta', tx('Haftalık Yıldız'), const [Color(0x61000000), Color(0x61000000)]),
          };
    final plain = !hourly && s.title == null;
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: hourly ? widget.onHourly : widget.onWeekly,
      child: AnimatedSwitcher(
        duration: const Duration(milliseconds: 320),
        transitionBuilder: (child, a) => FadeTransition(opacity: a, child: SlideTransition(position: Tween(begin: const Offset(0, 0.6), end: Offset.zero).animate(a), child: child)),
        layoutBuilder: (cur, prev) => Stack(alignment: AlignmentDirectional.centerStart, clipBehavior: Clip.none, children: [...prev, ?cur]),
        child: Container(
          key: ValueKey(label),
          height: h,
          padding: EdgeInsetsDirectional.only(start: h * 0.12, end: h * 0.45),
          decoration: BoxDecoration(
            gradient: LinearGradient(colors: colors),
            borderRadius: BorderRadius.circular(h / 2),
            border: Border.all(color: Color(plain ? 0x80F2B92A : 0xFFF2C75A), width: 0.8),
          ),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            SizedBox.square(dimension: h * 1.0, child: OverflowBox(maxWidth: h * 1.3, maxHeight: h * 1.3, child: Fig(icon, width: h * 1.25, height: h * 1.25))),
            SizedBox(width: h * 0.14),
            Text(label, maxLines: 1, style: TextStyle(color: const Color(0xFFFFF1C9), fontSize: h * 0.58, height: 1.0, fontWeight: FontWeight.w800)),
          ]),
        ),
      ),
    );
  }
}

/// Tek satır yazının genişliği (yer dar mı diye bakmak için).
double textWidth(String text, TextStyle style) {
  final p = TextPainter(text: TextSpan(text: text, style: style), maxLines: 1, textDirection: TextDirection.ltr)..layout();
  final w = p.width;
  p.dispose();
  return w;
}

// ---------------------------------------------------------------- Altın kenarlı kapsül

/// Altın (unvansız kullanıcıda gümüş) kenarlı, camsı kapsül: giriş bildirimi, araçla giriş yazısı ve şanslı çanta duyurusu.
class GemCapsulePainter extends CustomPainter {
  final List<Color> colors;
  final bool gold;
  const GemCapsulePainter({required this.colors, this.gold = true});

  static const _goldRim = [Color(0xFFFFF6C2), Color(0xFFF2B92A), Color(0xFFA8680F), Color(0xFFFFD976)];
  static const _silverRim = [Color(0xFFF4F7FF), Color(0xFFB9C6E0), Color(0xFF63739A), Color(0xFFD6E0F2)];

  @override
  void paint(Canvas canvas, Size size) {
    final rect = Offset.zero & size;
    final h = size.height;
    final rim = gold ? _goldRim : _silverRim;
    final rr = RRect.fromRectAndRadius(rect, Radius.circular(h / 2));
    canvas.drawRRect(rr.shift(const Offset(0, 2)), Paint()..color = const Color(0x80000000)..maskFilter = const MaskFilter.blur(BlurStyle.normal, 4));
    canvas.drawRRect(rr, Paint()..shader = LinearGradient(colors: colors).createShader(rect));
    // Üst yarıda cam parlaması.
    final gloss = Rect.fromLTRB(h * 0.2, h * 0.07, size.width - h * 0.2, h * 0.46);
    canvas.drawRRect(
      RRect.fromRectAndRadius(gloss, Radius.circular(h * 0.3)),
      Paint()..shader = const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0x3DFFFFFF), Color(0x05FFFFFF)]).createShader(gloss),
    );
    final w = (h * (gold ? 0.058 : 0.04)).clamp(1.0, 3.0).toDouble();
    canvas.drawRRect(
      rr.deflate(w / 2),
      Paint()..style = PaintingStyle.stroke..strokeWidth = w..shader = LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: rim).createShader(rect),
    );
    if (gold) canvas.drawRRect(rr.deflate(w * 1.9), Paint()..style = PaintingStyle.stroke..strokeWidth = 0.7..color = rim.first.withValues(alpha: 0.38));
  }

  @override
  bool shouldRepaint(GemCapsulePainter o) => o.gold != gold || !listEquals(o.colors, colors);
}

/// Kapsülün kenarında dolaşan ışık (yüksek WIP ve şanslı çanta duyurusu). [t] 0..1 bir tam geçiş.
class CapsuleFlowPainter extends CustomPainter {
  final double t;
  final List<Color> colors;
  const CapsuleFlowPainter(this.t, this.colors);

  @override
  void paint(Canvas canvas, Size size) {
    final h = size.height;
    final w = (h * 0.07).clamp(1.2, 3.4).toDouble();
    final x = (t % 1) * (size.width + h * 4) - h * 2;
    final rect = Rect.fromLTWH(x - h * 1.6, 0, h * 3.2, h);
    final clear = colors.first.withValues(alpha: 0);
    canvas.drawRRect(
      RRect.fromRectAndRadius(Offset.zero & size, Radius.circular(h / 2)).deflate(w / 2),
      Paint()..style = PaintingStyle.stroke..strokeWidth = w..shader = LinearGradient(colors: [clear, ...colors, clear]).createShader(rect),
    );
  }

  @override
  bool shouldRepaint(CapsuleFlowPainter o) => o.t != t;
}

/// Kapsülün üzerinden geçen eğik parıltı. ClipRRect içinde kullanılır; [t] 0..1 bir tam geçiş.
class CapsuleShine extends StatelessWidget {
  final double t;
  final double width;
  final double opacity;
  const CapsuleShine({super.key, required this.t, required this.width, this.opacity = 0.34});

  @override
  Widget build(BuildContext context) => Align(
        alignment: Alignment(-2.2 + 4.4 * (t % 1), 0),
        child: Transform(
          transform: Matrix4.skewX(-0.45),
          child: SizedBox(
            width: width,
            height: double.infinity,
            child: DecoratedBox(
              decoration: BoxDecoration(
                gradient: LinearGradient(colors: [Colors.white.withValues(alpha: 0), Colors.white.withValues(alpha: opacity), Colors.white.withValues(alpha: 0)]),
              ),
            ),
          ),
        ),
      );
}

/// Işın demeti (fotoğrafın ya da kesenin arkasında döner).
class RayBurstPainter extends CustomPainter {
  final Color color;
  final int count;

  /// Dönüş (radyan).
  final double angle;
  const RayBurstPainter({required this.color, this.count = 12, this.angle = 0});

  @override
  void paint(Canvas canvas, Size size) {
    final c = size.center(Offset.zero);
    final r = size.shortestSide / 2;
    final paint = Paint()..shader = RadialGradient(colors: [color, color.withValues(alpha: 0)]).createShader(Rect.fromCircle(center: c, radius: r));
    final half = math.pi / count * 0.42;
    final path = Path();
    for (var i = 0; i < count; i++) {
      final a = angle + i * math.pi * 2 / count;
      path
        ..moveTo(c.dx, c.dy)
        ..lineTo(c.dx + r * math.cos(a - half), c.dy + r * math.sin(a - half))
        ..lineTo(c.dx + r * math.cos(a + half), c.dy + r * math.sin(a + half))
        ..close();
    }
    canvas.drawPath(path, paint);
  }

  @override
  bool shouldRepaint(RayBurstPainter o) => o.angle != angle || o.color != color || o.count != count;
}
