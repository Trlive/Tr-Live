// Alt bar simgeleri, açılan taç ve bölge şeridi (bkz. shot.dart).
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/widgets/app_theme.dart';
import 'package:tr_live/widgets/nav_icons.dart';
import 'shot.dart';

Widget _bar(NavGlyph sel) => Container(
      height: 60,
      decoration: const BoxDecoration(color: Pal.surface, border: Border(top: BorderSide(color: Pal.outline, width: 0.6))),
      child: Row(children: [
        for (final g in NavGlyph.values) Expanded(child: Center(child: NavIcon(g, selected: g == sel))),
      ]),
    );

void main() {
  testWidgets('alt bar ve bölge simgeleri', (tester) async {
    if (!shotsOn) return;
    await shot(
      tester,
      'alt_bar',
      Scaffold(
        backgroundColor: Pal.bg,
        body: ListView(padding: EdgeInsets.zero, children: [
          for (final g in NavGlyph.values) Padding(padding: const EdgeInsets.only(bottom: 14), child: _bar(g)),
          Row(mainAxisAlignment: MainAxisAlignment.spaceEvenly, children: [
            for (final v in [0.0, 0.35, 0.7, 1.0]) CustomPaint(size: const Size.square(92), painter: CrownPainter(v)),
          ]),
          const SizedBox(height: 14),
          const Row(mainAxisAlignment: MainAxisAlignment.spaceEvenly, children: [
            RegionIcon.global(size: 21), RoundFlag('🇹🇷', size: 21), RoundFlag('🇦🇿', size: 21), RegionIcon.other(size: 21),
            RegionIcon.global(size: 64), RoundFlag('🇹🇷', size: 64), RegionIcon.other(size: 64),
          ]),
        ]),
      ),
      size: const Size(390, 570),
      dpr: 3,
    );
  });
}
