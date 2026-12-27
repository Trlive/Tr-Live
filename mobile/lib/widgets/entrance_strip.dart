import 'dart:async';
import '../l10n/l10n.dart';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../services/api.dart';
import 'anim_asset.dart';
import 'level_badge.dart';
import 'common.dart';
import 'fig.dart';
import 'ornaments.dart';

/// Giriş şeridinin ekranda kalma süresi: WIP kademesine göre, WIP yoksa kısa.
int entranceHoldMs(Map<String, dynamic> user) => WipStyle.of(wipLevelOf(user['wipEntrance'] ?? user['wipLevel']))?.entranceMs ?? 2200;

/// Gelen girişleri sıraya alır; aynı anda yalnızca bir şerit gösterilir. Herkes için (WIP olmayanlar sade şeritle).
class EntranceQueue extends ChangeNotifier {
  final List<Map<String, dynamic>> _q = [];
  Map<String, dynamic>? current;
  bool _busy = false;
  bool _dead = false;

  @override
  void dispose() {
    _dead = true;
    super.dispose();
  }

  void add(Map<String, dynamic> user) {
    if (_dead) return;
    final wip = WipStyle.of(wipLevelOf(user['wipEntrance'] ?? user['wipLevel'])) != null;
    // Kalabalık odada sıra uzamasın: WIP olmayan girişler sıra doluysa atlanır, WIP'ler öne geçer.
    if (_q.length >= 6) {
      if (!wip) return;
      final i = _q.indexWhere((u) => WipStyle.of(wipLevelOf(u['wipEntrance'] ?? u['wipLevel'])) == null);
      if (i < 0) return;
      _q.removeAt(i);
    }
    _q.add(user);
    _next();
  }

  void _next() {
    if (_dead || _busy || _q.isEmpty) return; // oda kapandıktan sonra gecikmeli çağrı gelebilir
    _busy = true;
    current = _q.removeAt(0);
    notifyListeners();
    Timer(Duration(milliseconds: 600 + entranceHoldMs(current!) + 600), () {
      if (_dead) return;
      current = null;
      _busy = false;
      notifyListeners();
      Future.delayed(const Duration(milliseconds: 150), _next);
    });
  }
}

/// Odanın ortasından geçen giriş şeridi: çerçeveli fotoğraf, rozetler, ad ve "odaya girdi".
/// (Araç burada yok: araç, mağazadan alınan ayrı "giriş aracı" efektidir ve yalnızca onu takanlarda odada belirir.)
class EntranceStrip extends StatelessWidget {
  final EntranceQueue queue;
  const EntranceStrip({super.key, required this.queue});

  @override
  Widget build(BuildContext context) {
    return IgnorePointer(
      child: AnimatedBuilder(
        animation: queue,
        builder: (context, _) {
          final u = queue.current;
          if (u == null) return const SizedBox.shrink();
          return EntranceBanner(key: ValueKey(u.hashCode), user: u);
        },
      ),
    );
  }
}

/// Tek giriş şeridi. [loop] verilirse (WIP ekranındaki önizleme) sürekli tekrar eder.
class EntranceBanner extends StatefulWidget {
  final Map<String, dynamic> user;
  final bool loop;
  const EntranceBanner({super.key, required this.user, this.loop = false});
  @override
  State<EntranceBanner> createState() => _EntranceBannerState();
}

class _EntranceBannerState extends State<EntranceBanner> with SingleTickerProviderStateMixin {
  late final AnimationController _c;
  int _hold = 2200;

  int get _total => 600 + _hold + 600;

  @override
  void initState() {
    super.initState();
    _hold = entranceHoldMs(widget.user);
    _c = AnimationController(vsync: this, duration: Duration(milliseconds: _total));
    if (widget.loop) {
      _c.repeat();
    } else {
      _c.forward();
    }
  }

  @override
  void didUpdateWidget(EntranceBanner old) {
    super.didUpdateWidget(old);
    final h = entranceHoldMs(widget.user);
    if (h != _hold) {
      _hold = h;
      _c.duration = Duration(milliseconds: _total);
      if (widget.loop) _c.repeat();
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    // Kendi katmanında: şerit kayarken odanın geri kalanı yeniden çizilmez.
    return RepaintBoundary(child: _banner());
  }

  /// Bandın içinden geçen parıltı ve yıldızlar (yalnız WIP).
  Widget _barFx(int lvl, double barH, double k) => AnimatedBuilder(
        animation: _c,
        builder: (_, _) {
          final sec = _c.value * _total / 1000;
          return Stack(fit: StackFit.expand, children: [
            CapsuleShine(t: sec * (lvl >= 8 ? 0.9 : 0.6), width: barH * 1.6, opacity: lvl >= 8 ? 0.5 : 0.32),
            // WIP 4+: bandın üstünde parıldayan yıldızlar
            if (lvl >= 4)
              for (var i = 0; i < (lvl >= 8 ? 9 : 5); i++)
                () {
                  final v = math.sin((((sec * 0.8) + i * 0.37) % 1.0) * math.pi);
                  return Align(
                    alignment: Alignment(((i * 0.618 + 0.15) % 1.0) * 1.7 - 0.8, i.isEven ? -0.92 : 0.9),
                    child: Opacity(
                      opacity: (v * v).clamp(0.0, 1.0),
                      child: Transform.scale(scale: 0.5 + 0.7 * v, child: Icon(Icons.auto_awesome, size: 7.5 * k, color: lvl >= 10 ? const Color(0xFFFFF59D) : Colors.white)),
                    ),
                  );
                }(),
          ]);
        },
      );

  Widget _banner() {
    return LayoutBuilder(builder: (context, box) {
      final w = box.maxWidth.isFinite ? box.maxWidth : MediaQuery.sizeOf(context).width;
      final u = widget.user;
      final s = WipStyle.of(wipLevelOf(u['wipEntrance'] ?? u['wipLevel']));
      final lvl = s?.level ?? 0;
      final total = _total;
      final inEnd = 600 / total, outStart = (600 + _hold) / total;
      final name = (u['displayName'] ?? '').toString();
      final k = (w / 400).clamp(0.82, 1.15).toDouble();
      final barH = 34 * k;
      final avR = 21 * k;
      final stripH = avR * 2 * 1.3;
      // WIP 6+: fotoğrafın arkasında altın kanatlar (soldan taşmasın diye fotoğraf biraz içeride durur).
      final wings = lvl >= 6;
      final lead = avR * (wings ? 1.05 : 0.3);
      final barLeft = lead + avR; // kapsül fotoğrafın ortasından başlar
      // Kapsülün ucundaki taşlı süs (yalnız WIP): ametist, 6+ safir, 10+ yakut.
      final tip = s == null ? null : (lvl >= 10 ? 'uc_yakut' : (lvl >= 6 ? 'uc_safir' : 'uc_ametist'));
      final tipW = barH * 1.8;
      final tipOut = tip == null ? 0.0 : tipW * 0.48;
      final maxBar = w * 0.985 - barLeft - tipOut;
      // Kapsül rengi: WIP kademesinin koyu tonu; WIP yoksa lacivert.
      final dark = s?.bubble ?? const [Color(0xFF1A2F6B), Color(0xFF0C1740)];
      final frameUrl = Api.absoluteUrl(u['frameUrl'] as String?);
      final coin = (u['coinLevel'] as num?)?.toInt();
      final gift = (u['giftLevel'] as num?)?.toInt();
      final nameStyle = TextStyle(fontWeight: FontWeight.w900, fontSize: 14 * k + math.min(lvl, 10) * 0.15, shadows: const [Shadow(blurRadius: 4, color: Colors.black87)]);
      final actionStyle = TextStyle(color: Colors.white, fontSize: 12.5 * k, fontWeight: FontWeight.w700, shadows: const [Shadow(blurRadius: 3, color: Colors.black54)]);
      final action = tx('odaya girdi');
      // Ad her şeyden önce gelir: yer dar ise hediye seviyesi rozeti gösterilmez (sohbetteki giriş satırında zaten var).
      final padL = avR * 1.2, padR = tip == null ? 14 * k : barH * 0.9;
      final pill = 40 * k;
      final used = padL + padR + (s != null ? pill : 0) + (coin != null ? pill : 0) + 14 * k + textWidth(name, nameStyle) + textWidth(action, actionStyle);
      final showGift = gift != null && gift > 1 && used + pill <= maxBar;
      final bar = Stack(clipBehavior: Clip.none, alignment: Alignment.centerLeft, children: [
        CustomPaint(
          painter: GemCapsulePainter(colors: [dark.first, dark.last], gold: s != null),
          child: SizedBox(
            height: barH,
            child: Padding(
              padding: EdgeInsets.only(left: padL, right: padR),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                if (s != null) WipChip(level: u['wipBadge'] ?? u['wipLevel'], height: 15 * k),
                if (coin != null) Padding(padding: EdgeInsets.only(left: 4 * k), child: LevelPill(level: coin, send: true, height: 15 * k)),
                if (showGift) Padding(padding: EdgeInsets.only(left: 3 * k), child: LevelPill(level: gift, send: false, height: 15 * k)),
                SizedBox(width: 6 * k),
                Flexible(child: WipNameText(name, level: s?.level, color: s == null ? const Color(0xFFFFE9A8) : const Color(0xFFFFE082), style: nameStyle)),
                SizedBox(width: 5 * k),
                Text(action, style: actionStyle),
              ]),
            ),
          ),
        ),
        if (s != null) Positioned.fill(child: ClipRRect(borderRadius: BorderRadius.circular(barH / 2), child: _barFx(lvl, barH, k))),
        // WIP 8+: kenarda dolaşan ışık
        if (lvl >= 8)
          Positioned.fill(
            child: AnimatedBuilder(
              animation: _c,
              builder: (_, _) => CustomPaint(
                painter: CapsuleFlowPainter(
                  _c.value * _total / 1000 * 0.7,
                  lvl >= kSwipLevel ? const [Color(0xFFFF4F9A), Color(0xFFFFE082), Color(0xFF7DD3FC), Color(0xFFB388FF)] : const [Color(0xFFFFE082), Color(0xFFFFFFFF), Color(0xFFFFE082)],
                ),
              ),
            ),
          ),
        if (tip != null) Positioned(right: -tipOut, top: (barH - tipW) / 2, child: Fig(tip, width: tipW, height: tipW)),
      ]);
      final strip = SizedBox(
        width: w,
        height: stripH,
        child: Stack(clipBehavior: Clip.none, alignment: Alignment.centerLeft, children: [
          if (wings) Positioned(left: lead + avR - avR * 2.05, top: stripH / 2 - avR * 1.5, child: Fig('kanat', width: avR * 4.1, height: avR * 2.05)),
          Padding(padding: EdgeInsets.only(left: barLeft), child: ConstrainedBox(constraints: BoxConstraints(maxWidth: maxBar), child: bar)),
          // Çerçeveli fotoğraf
          Positioned(
            left: lead,
            child: SizedBox(
              width: avR * 2,
              height: avR * 2,
              child: Stack(clipBehavior: Clip.none, children: [
                Container(
                  padding: EdgeInsets.all(1.8 * k),
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    gradient: LinearGradient(
                      begin: Alignment.topCenter,
                      end: Alignment.bottomCenter,
                      colors: s == null ? const [Color(0xFFF4F7FF), Color(0xFF8C9CC0)] : const [Color(0xFFFFF6C2), Color(0xFFF2B92A), Color(0xFFA8680F)],
                    ),
                    boxShadow: const [BoxShadow(color: Color(0x80000000), blurRadius: 4, offset: Offset(0, 1))],
                  ),
                  child: UserAvatar(user: u, radius: avR - 1.8 * k),
                ),
                if (frameUrl == null) WipFrame.around(wipLevelOf(u['wipFrame'] ?? u['wipLevel']), avR),
                if (frameUrl != null)
                  Positioned(
                    left: -(avR * kFrameScale - avR),
                    top: -(avR * kFrameScale - avR),
                    width: avR * 2 * kFrameScale,
                    height: avR * 2 * kFrameScale,
                    child: FrameBox(url: frameUrl, avatarRadius: avR),
                  ),
              ]),
            ),
          ),
        ]),
      );
      final ms = _total.toDouble();
      return AnimatedBuilder(
        animation: _c,
        child: strip,
        builder: (context, child) {
          final t = _c.value;
          double dx;
          if (t < inEnd) {
            dx = (1 - Curves.easeOutCubic.transform(t / inEnd)) * w; // sağdan gelir
          } else if (t > outStart) {
            dx = -Curves.easeInCubic.transform((t - outStart) / (1 - outStart)) * w; // soldan çıkar
          } else {
            dx = 0;
          }
          // Süreden bağımsız akan zaman (saniye): parıltı, yıldız ve ışınlar bununla döner.
          final sec = t * ms / 1000;
          final pulse = 0.5 + 0.5 * math.sin(sec * math.pi * 2 * 1.2);
          final c = s?.color ?? const Color(0xFFFFD54F);
          final banner = SizedBox(
            width: w,
            height: stripH,
            child: Stack(clipBehavior: Clip.none, alignment: Alignment.centerLeft, children: [
              // WIP 6+: fotoğrafın arkasında dönen ışınlar
              if (lvl >= 6)
                Positioned(
                  left: lead + avR - avR * 1.9,
                  top: stripH / 2 - avR * 1.9,
                  width: avR * 3.8,
                  height: avR * 3.8,
                  child: CustomPaint(painter: RayBurstPainter(color: c.withValues(alpha: 0.55 + 0.3 * pulse), count: lvl >= 10 ? 16 : 10, angle: sec * (lvl >= 10 ? 1.4 : 0.9))),
                ),
              // WIP: fotoğrafın çevresinde atan ışık
              if (s != null)
                Positioned(
                  left: lead,
                  child: Container(
                    width: avR * 2,
                    height: avR * 2,
                    decoration: BoxDecoration(shape: BoxShape.circle, boxShadow: [
                      BoxShadow(color: c.withValues(alpha: 0.35 + 0.45 * pulse), blurRadius: 8 + 10 * pulse * (lvl >= 8 ? 1.6 : 1), spreadRadius: 1 + 2 * pulse),
                    ]),
                  ),
                ),
              child!,
              // WIP 10+: fotoğrafın üstünde sallanan taç
              if (lvl >= 10)
                Positioned(
                  left: lead + avR - avR * 0.62,
                  top: stripH / 2 - avR * 1.86 + 1.5 * math.sin(sec * math.pi * 2),
                  child: Transform.rotate(angle: 0.08 * math.sin(sec * math.pi * 2 * 0.8), child: Fig('tac_kral', width: avR * 1.24, height: avR * 1.24)),
                ),
              // WIP 8+: giriş sırasında arkasında bıraktığı yıldız tozu
              if (lvl >= 8 && t < inEnd + 0.08)
                for (var i = 0; i < 7; i++)
                  Positioned(
                    left: avR * 2.6 + i * 16 * k,
                    top: stripH / 2 + (i.isEven ? -1 : 1) * (4 + i * 1.5) * k,
                    child: Opacity(
                      opacity: ((1 - i / 7) * (1 - (t / (inEnd + 0.08)))).clamp(0.0, 1.0),
                      child: Icon(Icons.star_rounded, size: (10 - i) * k, color: c),
                    ),
                  ),
            ]),
          );
          return Transform.translate(offset: Offset(dx, 0), child: Align(alignment: Alignment.centerLeft, child: banner));
        },
      );
    });
  }
}
