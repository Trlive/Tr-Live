// Roket patlama gösterisinin kareleri: `flutter test test/visual --dart-define=SHOTS=<klasör> ...`
import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/widgets/app_theme.dart';
import 'package:tr_live/widgets/room_rocket.dart';
import 'shot.dart';
import '../support/secure_root.dart';

void main() {
  testWidgets('roket patlama kareleri', (tester) async {
    if (!shotsOn) return;
    await tester.runAsync(loadShotFonts);
    tester.view.physicalSize = const Size(390, 844) * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    for (final lv in [1, 5]) {
      final key = GlobalKey();
      await tester.pumpWidget(RepaintBoundary(
        key: key,
        child: MaterialApp(
          debugShowCheckedModeBanner: false,
          theme: buildAppTheme(),
          builder: secureAssetsBuilder,
          home: Scaffold(
            body: Stack(children: [
              Container(decoration: const BoxDecoration(gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFF2A1450), Color(0xFF0B0718)]))),
              RocketBoomShow(level: lv, mvp: 'Ayşe Yıldız', onDone: () {}),
            ]),
          ),
        ),
      ));
      await tester.runAsync(() async {
        for (final e in find.byType(Image).evaluate()) {
          try {
            await precacheImage((e.widget as Image).image, e);
          } catch (_) {}
        }
      });
      var t = 0;
      for (final ms in [600, 1150, 1700]) {
        await tester.pump(Duration(milliseconds: ms - t));
        t = ms;
        final png = await tester.runAsync(() async {
          final ui.Image im = await (key.currentContext!.findRenderObject()! as RenderRepaintBoundary).toImage(pixelRatio: 2);
          return (await im.toByteData(format: ui.ImageByteFormat.png))!.buffer.asUint8List();
        });
        Directory(shotsDir).createSync(recursive: true);
        File('$shotsDir/rocket_boom_lv${lv}_$ms.png').writeAsBytesSync(png!);
      }
      await tester.pump(const Duration(seconds: 2));
    }
  });
}
