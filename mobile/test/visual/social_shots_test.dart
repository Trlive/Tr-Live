// Sosyal özellik önizlemeleri: `flutter test test/visual --dart-define=SHOTS=<klasör> ...`
import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/widgets/app_theme.dart';
import 'package:tr_live/widgets/brand_intro.dart';
import 'package:tr_live/widgets/hourly_rank.dart';
import '../support/secure_root.dart';
import 'shot.dart';

Future<void> _capture(WidgetTester tester, GlobalKey key, String name) async {
  final png = await tester.runAsync(() async {
    final ui.Image im = await (key.currentContext!.findRenderObject()! as RenderRepaintBoundary).toImage(pixelRatio: 2);
    return (await im.toByteData(format: ui.ImageByteFormat.png))!.buffer.asUint8List();
  });
  Directory(shotsDir).createSync(recursive: true);
  File('$shotsDir/$name.png').writeAsBytesSync(png!);
}

Widget _app(GlobalKey key, Widget home) => RepaintBoundary(
      key: key,
      child: MaterialApp(debugShowCheckedModeBanner: false, theme: buildAppTheme(), builder: secureAssetsBuilder, home: home),
    );

void main() {
  testWidgets('açılış gösterimi', (tester) async {
    if (!shotsOn) return;
    await tester.runAsync(loadShotFonts);
    tester.view.physicalSize = const Size(390, 844) * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final key = GlobalKey();
    await tester.pumpWidget(_app(key, BrandIntroView(onDone: () {})));
    await tester.pump(const Duration(milliseconds: 1700));
    await _capture(tester, key, 'brand_intro');
    await tester.pump(const Duration(seconds: 5));
  });

  testWidgets('saatlik sıralama başlığı ve rozetler', (tester) async {
    if (!shotsOn) return;
    await tester.runAsync(loadShotFonts);
    tester.view.physicalSize = const Size(390, 520) * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final now = DateTime.now().toUtc();
    Map<String, dynamic> data(bool on) => {
          'kind': 'receivers',
          'endsAt': now.add(const Duration(minutes: 23, seconds: 41)).toIso8601String(),
          'serverTime': now.toIso8601String(),
          'rewardsEnabled': on,
          'tiers': [
            {'from': 1, 'to': 1, 'badgeHours': 24, 'items': [{'name': 'Altın Çerçeve', 'hours': 24}]},
            {'from': 2, 'to': 3, 'badgeHours': 12, 'items': []},
            {'from': 4, 'to': 10, 'badgeHours': 6, 'items': []},
          ],
        };
    final key = GlobalKey();
    await tester.pumpWidget(_app(
      key,
      Scaffold(
        body: Container(
          decoration: const BoxDecoration(gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFF6A3BD8), Color(0xFF2B1466)])),
          child: SafeArea(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const Padding(padding: EdgeInsets.fromLTRB(16, 12, 16, 0), child: Text('Yalnız görüntü (varsayılan)', style: TextStyle(color: Colors.white70, fontSize: 12))),
              HourlyHeader(data: data(false), accent: Colors.amber, onHourEnd: () {}),
              const Padding(padding: EdgeInsets.fromLTRB(16, 16, 16, 0), child: Text('Ödül panelden açılırsa', style: TextStyle(color: Colors.white70, fontSize: 12))),
              HourlyHeader(data: data(true), accent: Colors.amber, onHourEnd: () {}),
              const Padding(padding: EdgeInsets.fromLTRB(16, 16, 16, 6), child: Text('Profil / üye listesi rozeti (yalnız ödül açıkken verilir)', style: TextStyle(color: Colors.white70, fontSize: 12))),
              const Padding(
                padding: EdgeInsets.symmetric(horizontal: 16),
                child: Wrap(spacing: 8, runSpacing: 8, children: [
                  HourlyBadgeChip(badge: {'rank': 1, 'kind': 'receivers'}, height: 22),
                  HourlyBadgeChip(badge: {'rank': 2, 'kind': 'senders'}, height: 22),
                  HourlyBadgeChip(badge: {'rank': 3, 'kind': 'receivers'}, height: 22),
                  HourlyBadgeChip(badge: {'rank': 7, 'kind': 'senders'}, height: 22),
                ]),
              ),
            ]),
          ),
        ),
      ),
    ));
    await tester.pump(const Duration(milliseconds: 300));
    await _capture(tester, key, 'hourly_header');
  });
}
