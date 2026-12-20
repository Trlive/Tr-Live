import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/widgets/room_rocket.dart';
import 'support/secure_root.dart';

void main() {
  test('seviye teması: 5 seviye, sınır dışı seviye güvenli', () {
    expect(kRocketThemes.length, 5);
    expect(rocketTheme(0).accent, rocketTheme(1).accent);
    expect(rocketTheme(9).accent, rocketTheme(5).accent);
    expect(rocketColor(3), rocketTheme(3).accent);
  });

  test('her seviyenin şeffaf roket görseli pakette', () {
    for (var i = 1; i <= 5; i++) {
      expect(File(RocketArt.asset(i)).existsSync(), isTrue, reason: 'rocket_lv$i.webp');
    }
    expect(RocketArt.asset(0), RocketArt.asset(1));
    expect(RocketArt.asset(9), RocketArt.asset(5));
  });

  testWidgets('roket görseli (animasyonlu ve kilitli), köşe görünümü ve diyalog çizilir', (tester) async {
    final r = {
      'enabled': true,
      'level': 2,
      'fuel': '500',
      'target': '1500000',
      'myFuel': '0',
      'levels': [
        for (var i = 1; i <= 5; i++) {'level': i, 'state': i < 2 ? 'done' : (i == 2 ? 'active' : 'locked'), 'fuel': '0', 'target': '1000000', 'rewards': {}},
      ],
      'top': const [],
    };
    await tester.pumpWidget(MaterialApp(builder: secureAssetsBuilder,
      home: Scaffold(
        body: SingleChildScrollView(
          child: Column(children: [
            const RocketArt(level: 1, size: 60),
            const RocketArt(level: 5, size: 60, dim: true),
            RocketDockView(rocket: r),
            SizedBox(height: 900, child: RocketPanel(rocket: r, onClose: () {})),
          ]),
        ),
      ),
    ));
    await tester.pump(const Duration(milliseconds: 100));
    expect(find.byType(RocketArt), findsWidgets);
    expect(find.text('Lv2'), findsOneWidget);
    expect(find.textContaining('Lv.2/5'), findsOneWidget);
  });

  test('kaynak: rozet vaadi yok, Coin yalnızca sunucudaki ödül listesinden gösterilir; roket odanın sağ altında, olaylar ve küresel şerit bağlı', () {
    final src = File('lib/widgets/room_rocket.dart').readAsStringSync();
    expect(src.contains('Rozet'), isFalse, reason: 'rozet bu sürümde yok');
    expect(src.contains("'coin'"), isTrue, reason: 'Coin ödülü sunucudan gelen kind ile gösterilir');
    expect(src.contains('Coin ver'), isFalse, reason: 'sabit Coin vaadi metni yok');
    final room = File('lib/screens/room_screen.dart').readAsStringSync();
    expect(room.contains('RoomRocketDock(key: _rocketKey'), isTrue);
    expect(room.contains('right: 8'), isTrue);
    final ev = File('lib/screens/room/room_events.dart').readAsStringSync();
    expect(ev.contains("case 'room_rocket_boom'"), isTrue);
    final ribbon = File('lib/widgets/gift_ribbon.dart').readAsStringSync();
    expect(ribbon.contains('rocket_boom_global'), isTrue);
    expect(ribbon.contains('RocketArt('), isTrue);
  });

  testWidgets('roket patladı gösterisi: tam ekran açılır, dokunmayı engellemez, ~2.6 sn sonra kendini kaldırır', (tester) async {
    var taps = 0;
    await tester.pumpWidget(MaterialApp(builder: secureAssetsBuilder,
      home: Scaffold(body: Builder(builder: (ctx) => Center(child: ElevatedButton(onPressed: () { taps++; showRocketBoom(ctx, level: 3, mvp: 'Ayşe'); }, child: const Text('x'))))),
    ));
    await tester.tap(find.text('x'));
    await tester.pump();
    expect(find.byType(RocketBoomShow), findsOneWidget);
    await tester.pump(const Duration(milliseconds: 1400));
    expect(find.text('LV3 PATLADI!'), findsOneWidget);
    expect(find.text('MVP: Ayşe'), findsOneWidget);
    // Gösteri sürerken alttaki düğmeye dokunulabilir; ikinci gösteri birincinin yerini alır (üst üste binmez).
    await tester.tap(find.text('x'), warnIfMissed: false);
    await tester.pump();
    expect(taps, 2);
    expect(find.byType(RocketBoomShow), findsOneWidget);
    await tester.pump(RocketBoomShow.duration + const Duration(milliseconds: 100));
    await tester.pump();
    expect(find.byType(RocketBoomShow), findsNothing);
  });

  testWidgets('animasyonları azalt açıksa gösteri açılmaz', (tester) async {
    await tester.pumpWidget(MaterialApp(builder: secureAssetsBuilder,
      home: MediaQuery(data: const MediaQueryData(disableAnimations: true),
        child: Scaffold(body: Builder(builder: (ctx) => Center(child: ElevatedButton(onPressed: () => showRocketBoom(ctx, level: 1), child: const Text('x')))))),
    ));
    await tester.tap(find.text('x'));
    await tester.pump();
    expect(find.byType(RocketBoomShow), findsNothing);
  });
}
