import 'package:flutter/material.dart';
import '../services/api.dart';
import 'anim_asset.dart';
import 'net_image.dart';
import 'style_cosmetics.dart';

/// Mağazadan alınıp takılan sohbet balonu: görsel, mesajın arkasına balonu dolduracak şekilde gerilir.
class StoreBubble extends StatelessWidget {
  final String url;
  final BoxConstraints? constraints;
  final Widget child;
  const StoreBubble({super.key, required this.url, required this.child, this.constraints});

  @override
  Widget build(BuildContext context) {
    if (isStyleUrl(url)) return StyleBubble(url: url, constraints: constraints, child: child);
    return Container(
      constraints: constraints,
      child: Stack(children: [
        Positioned.fill(
          child: IgnorePointer(
            child: NetImg(url, fit: BoxFit.fill, errorBuilder: (_, __, ___) => Container(decoration: BoxDecoration(color: const Color(0x8C13285A), borderRadius: BorderRadius.circular(14)))),
          ),
        ),
        Padding(padding: const EdgeInsets.fromLTRB(16, 10, 16, 10), child: child),
      ]),
    );
  }
}

/// Mağazadan alınan mikrofon dalgası: konuşurken avatarın çevresinde oynar. [level] 0..1 (LiveKit ses seviyesi):
/// sesi yükseldikçe dalga büyür ve arkasındaki ışık halkası güçlenir. Kodla çizilen dalgalar ('style:') kendi çizimini kullanır.
class MicWave extends StatelessWidget {
  final String url;
  final double level;

  /// Verilirse seviye her karede buradan okunur (kodla çizilen dalgalar): oda yeniden kurulmadan dalga sesle oynar.
  final double Function()? levelOf;
  const MicWave({super.key, required this.url, this.level = 0.5, this.levelOf});

  @override
  Widget build(BuildContext context) {
    // Kodla çizilen dalga kendi tek denetleyicisini kullanır (eskiden ikinci, boşa dönen bir denetleyici daha açılıyordu).
    if (isStyleUrl(url)) return StyleMicWave(url: url, level: level, levelOf: levelOf);
    return _ImageMicWave(url: url, level: level);
  }
}

class _ImageMicWave extends StatefulWidget {
  final String url;
  final double level;
  const _ImageMicWave({required this.url, required this.level});

  @override
  State<_ImageMicWave> createState() => _ImageMicWaveState();
}

class _ImageMicWaveState extends State<_ImageMicWave> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 700))..repeat(reverse: true);

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final lv = widget.level.clamp(0.0, 1.0).toDouble();
    return IgnorePointer(
      child: RepaintBoundary(
        child: AnimatedBuilder(
          animation: _c,
          builder: (_, child) {
            final v = Curves.easeInOut.transform(_c.value);
            return Stack(alignment: Alignment.center, children: [
              // Sesle güçlenen yumuşak ışık halkası (görselin rengine karışır).
              FractionallySizedBox(
                widthFactor: 0.8 + 0.2 * v,
                heightFactor: 0.8 + 0.2 * v,
                child: DecoratedBox(
                  decoration: BoxDecoration(shape: BoxShape.circle, boxShadow: [BoxShadow(color: Colors.white.withValues(alpha: 0.10 + 0.25 * lv), blurRadius: 10 + 10 * lv)]),
                ),
              ),
              Transform.scale(scale: 0.9 + (0.1 + 0.12 * lv) * v, child: child),
            ]);
          },
          child: AnimAsset(key: ValueKey(widget.url), url: widget.url, repeat: true, cache: false),
        ),
      ),
    );
  }
}

/// Profil kartı / oda kartı arka planı: görsel kartı kaplar, üstüne yazılar okunsun diye hafif karartma.
DecorationImage? cardBackground(String? url) => url == null || isStyleUrl(url)
    ? null
    : DecorationImage(
        image: NetworkImage(url, headers: Api.mediaHeaders(url)),
        fit: BoxFit.cover,
        colorFilter: ColorFilter.mode(Colors.black.withValues(alpha: 0.35), BlendMode.darken),
        onError: (_, __) {},
      );


/// Profil kartı arka planı: görsel kartın üstüne GENİŞLİĞİNCE oturur (yan yana kanatlı / geniş kartlar kırpılıp küçülmez, istatistiklerin
/// üstüne taşmaz); altı kart rengine yumuşakça geçer, yazılar okunsun diye hafif karartılır. Boy uzunsa üstten kırpılır.
class CardBackdrop extends StatelessWidget {
  final String? url;
  final Color base;
  const CardBackdrop({super.key, required this.url, this.base = const Color(0xFF26262B)});

  @override
  Widget build(BuildContext context) {
    final u = url;
    if (u == null) return const SizedBox.shrink();
    if (isStyleUrl(u)) return StyleCardBackdrop(url: u);
    return IgnorePointer(
      child: ClipRect(
        child: Stack(fit: StackFit.expand, children: [
          Align(
            alignment: Alignment.topCenter,
            child: Image.network(
              u,
              headers: Api.mediaHeaders(u),
              width: double.infinity,
              fit: BoxFit.fitWidth,
              alignment: Alignment.topCenter,
              errorBuilder: (_, __, ___) => const SizedBox.shrink(),
            ),
          ),
          DecoratedBox(
            decoration: BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topCenter,
                end: Alignment.bottomCenter,
                colors: [Colors.black.withValues(alpha: 0.10), base.withValues(alpha: 0.55), base],
                stops: const [0.0, 0.45, 0.8],
              ),
            ),
          ),
        ]),
      ),
    );
  }
}
