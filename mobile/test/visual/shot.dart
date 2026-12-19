// Ekran görüntüsü düzeneği: bileşeni gerçek yazı tipi ve görsellerle çizer, PNG olarak yazar.
// Yalnız `--dart-define=SHOTS=<klasör>` verilince çalışır (CI'da atlanır).
//   flutter test test/visual --dart-define=SHOTS=/tmp/shots --dart-define=FLUTTER_ROOT=$(dirname $(dirname $(which flutter)))
import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/widgets/app_theme.dart';
import '../support/secure_root.dart';

const shotsDir = String.fromEnvironment('SHOTS');
const _flutterRoot = String.fromEnvironment('FLUTTER_ROOT');
bool get shotsOn => shotsDir.isNotEmpty;

bool _fontsLoaded = false;

Future<ByteData> _bytes(String path) async => ByteData.view(Uint8List.fromList(await File(path).readAsBytes()).buffer);

Future<void> loadShotFonts() async {
  if (_fontsLoaded) return;
  final dir = '$_flutterRoot/bin/cache/artifacts/material_fonts';
  final roboto = FontLoader('Roboto');
  for (final w in ['Regular', 'Medium', 'Bold', 'Black', 'Light']) {
    roboto.addFont(_bytes('$dir/Roboto-$w.ttf'));
  }
  await roboto.load();
  await (FontLoader('MaterialIcons')..addFont(_bytes('$dir/MaterialIcons-Regular.otf'))).load();
  _fontsLoaded = true;
}

/// [child]'ı telefon boyutunda (varsayılan 390x844 dp, 2x) çizer ve `<SHOTS>/<name>.png` olarak yazar.
Future<void> shot(WidgetTester tester, String name, Widget child, {Size size = const Size(390, 844), double dpr = 2}) async {
  await tester.runAsync(loadShotFonts);
  tester.view.physicalSize = size * dpr;
  tester.view.devicePixelRatio = dpr;
  addTearDown(tester.view.reset);
  final key = GlobalKey();
  await tester.pumpWidget(RepaintBoundary(
    key: key,
    child: MaterialApp(debugShowCheckedModeBanner: false, theme: buildAppTheme(), builder: secureAssetsBuilder, home: child),
  ));
  await tester.pump();
  // Görselleri çöz (test ortamında gerçek zamanlı bekleme gerekir).
  await tester.runAsync(() async {
    for (final e in find.byType(Image).evaluate()) {
      final img = e.widget as Image;
      try {
        await precacheImage(img.image, e);
      } catch (_) {}
    }
    await Future<void>.delayed(const Duration(milliseconds: 50));
  });
  await tester.pump(const Duration(milliseconds: 400));
  await tester.pump(const Duration(milliseconds: 400));
  final boundary = key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
  final png = await tester.runAsync(() async {
    final ui.Image im = await boundary.toImage(pixelRatio: dpr);
    final b = await im.toByteData(format: ui.ImageByteFormat.png);
    return b!.buffer.asUint8List();
  });
  Directory(shotsDir).createSync(recursive: true);
  File('$shotsDir/$name.png').writeAsBytesSync(png!);
}
