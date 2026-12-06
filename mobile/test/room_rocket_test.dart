import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/widgets/app_theme.dart';
import 'package:tr_live/widgets/room_rocket.dart';

void main() {
  test('seviye renkleri uygulama paletinden; sınır dışı seviye güvenli', () {
    expect(rocketColor(1), Pal.green);
    expect(rocketColor(5), Pal.gold);
    expect(rocketColor(0), Pal.green);
    expect(rocketColor(9), Pal.gold);
    expect(kRocketColors.length, 5);
  });

  testWidgets('roket simgesi çizilir (alevli ve alevsiz)', (tester) async {
    await tester.pumpWidget(const MaterialApp(
      home: Column(children: [RocketIcon(size: 30), RocketIcon(size: 110, color: Pal.orange, flame: false)]),
    ));
    expect(find.byType(RocketIcon), findsNWidgets(2));
  });

  test('kaynak: ödül ekranında Coin/rozet vaadi yok; roket odanın sağ altında, olaylar bağlı', () {
    final src = File('lib/widgets/room_rocket.dart').readAsStringSync();
    expect(src.contains('Rozet'), isFalse, reason: 'rozet bu sürümde yok');
    expect(src.contains('Coin'), isFalse, reason: 'ödüller yalnız mağaza eşyası');
    final room = File('lib/screens/room_screen.dart').readAsStringSync();
    expect(room.contains('RoomRocketDock(key: _rocketKey'), isTrue);
    expect(room.contains('right: 8'), isTrue);
    final ev = File('lib/screens/room/room_events.dart').readAsStringSync();
    expect(ev.contains("case 'room_rocket_boom'"), isTrue);
    final ribbon = File('lib/widgets/gift_ribbon.dart').readAsStringSync();
    expect(ribbon.contains("rocket_boom_global"), isTrue);
  });
}
