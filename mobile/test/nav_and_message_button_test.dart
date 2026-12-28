// Oda içi Mesajlar düğmesi (dokunma alanı, tek pencere) ve alt bar simgeleri.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/widgets/common.dart';
import 'package:tr_live/widgets/nav_icons.dart';

void main() {
  Future<int> tapsAt(WidgetTester t, int count, List<Offset> at) async {
    var n = 0;
    await t.pumpWidget(MaterialApp(
      home: Center(child: SizedBox.square(dimension: 40, child: CountedButton(count: count, child: Material(child: InkWell(onTap: () => n++, child: const Icon(Icons.mail_outline)))))),
    ));
    final box = t.getRect(find.byType(CountedButton));
    expect(box.size, const Size.square(40));
    for (final o in at) {
      await t.tapAt(box.topLeft + o);
      await t.pump();
    }
    return n;
  }

  testWidgets('Mesajlar düğmesi: okunmamış mesaj varken de düğmenin tamamı ve sayının üstü dokunulur', (t) async {
    const points = [Offset(3, 3), Offset(37, 37), Offset(3, 37), Offset(20, 20), Offset(36, 4)];
    expect(await tapsAt(t, 0, points), points.length);
    expect(await tapsAt(t, 7, points), points.length);
    expect(find.text('7'), findsOneWidget);
    expect(await tapsAt(t, 250, points), points.length);
    expect(find.text('99+'), findsOneWidget);
  });

  double open(WidgetTester t) => (t.widget<CustomPaint>(find.descendant(of: find.byType(NavIcon), matching: find.byType(CustomPaint))).painter! as CrownPainter).open;

  testWidgets('taç: seçilince açılır, başka sekmede kapanır; hareket azaltma açıkken anında', (t) async {
    Widget app(bool sel, {bool still = false}) => MaterialApp(home: Builder(builder: (c) => MediaQuery(data: MediaQuery.of(c).copyWith(disableAnimations: still), child: Center(child: NavIcon(NavGlyph.crown, selected: sel)))));
    await t.pumpWidget(app(false));
    expect(open(t), 0);
    await t.pumpWidget(app(true));
    await t.pump(const Duration(milliseconds: 120));
    expect(open(t), greaterThan(0));
    await t.pumpAndSettle();
    expect(open(t), 1);
    await t.pumpWidget(app(false));
    await t.pumpAndSettle();
    expect(open(t), 0);
    await t.pumpWidget(app(true, still: true));
    await t.pump();
    await t.pump();
    expect(open(t), 1);
  });
}
