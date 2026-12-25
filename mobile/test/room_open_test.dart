// Başka bir sayfanın üstünden açılan oda görünür olmalı: oda, ana sayfanın içinde çizilir; açık sayfa kapanmazsa
// kişi odaya (sesi ve mikrofonuyla) girer ama ekranda hâlâ eski sayfayı görür.
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/screens/home_screen.dart';
import 'package:tr_live/screens/notification_screens.dart';
import 'package:tr_live/screens/room_screen.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/services/push_service.dart';
import 'package:tr_live/services/room_dock.dart';
import 'package:tr_live/services/session.dart';
import 'package:tr_live/widgets/app_theme.dart';
import 'support/secure_root.dart';

http.Response _json(Object o, [int c = 200]) => http.Response.bytes(utf8.encode(jsonEncode(o)), c, headers: {'content-type': 'application/json'});

Future<void> _wait(WidgetTester t, int ms) async {
  for (var i = 0; i < ms; i += 100) {
    await t.pump(const Duration(milliseconds: 100));
  }
}

Future<void> _openHome(WidgetTester t, {Map<String, dynamic> me = const {}}) async {
  SharedPreferences.setMockInitialValues({});
  t.view.physicalSize = const Size(400, 860);
  t.view.devicePixelRatio = 1;
  addTearDown(t.view.reset);
  final old = FlutterError.onError;
  FlutterError.onError = (d) {
    if (!'${d.exception}'.contains('overflowed')) old?.call(d); // deneme yazı tipi geniş: taşma bu testin konusu değil
  };
  addTearDown(() => FlutterError.onError = old);
  Api.client = MockClient((rq) async {
    final p = rq.url.path;
    if (p == '/api/me/notifications') {
      return _json({
        'notifications': [
          {'id': '1', 'kind': 'room_open', 'title': 'Ayşe oda açtı', 'text': 'Sohbet odası', 'createdAt': DateTime.now().toIso8601String(), 'data': {'roomId': 'r1', 'roomName': 'Sohbet'}},
        ],
      });
    }
    if (p.startsWith('/api/rooms/r') && p.endsWith('/join')) {
      final id = p.split('/')[3];
      return _json({
        'room': {'id': id, 'name': 'Sohbet', 'roomType': 'audio', 'seatCount': 8, 'owner': {'id': 'o1', 'displayName': 'Ayşe'}},
        'me': {'role': 'user'},
        'joined': true,
      });
    }
    if (p.contains('checkin')) return _json({'message': 'yok'}, 500);
    return _json({});
  });
  Session.me.value = {'id': 'u1', 'displayName': 'Ben', 'coins': '5', ...me};
  await t.pumpWidget(MaterialApp(theme: buildAppTheme(), builder: secureAssetsBuilder, home: const HomeScreen()));
  await _wait(t, 300);
}

Future<void> _finish(WidgetTester t) async {
  RoomDock.close();
  await t.pump();
  await t.pumpWidget(const SizedBox());
  await t.pump(const Duration(seconds: 60));
  Session.me.value = null;
}

void main() {
  testWidgets('bildirim satırından açılan oda ekranda görünür', (t) async {
    await _openHome(t);
    Navigator.of(t.element(find.byType(HomeScreen))).push(MaterialPageRoute(builder: (_) => const NotificationsPage()));
    await _wait(t, 1200);
    await t.tap(find.text('Ayşe oda açtı'));
    await _wait(t, 1500);
    expect(RoomDock.request.value?.roomId, 'r1');
    expect(find.byType(RoomScreen), findsOneWidget, reason: 'oda ekranda değil');
    expect(find.byType(NotificationsPage), findsNothing, reason: 'eski sayfa odanın üstünde kaldı');
    await _finish(t);
  });

  testWidgets('telefon bildirimine dokununca açılan oda ekranda görünür', (t) async {
    await _openHome(t);
    Navigator.of(t.element(find.byType(HomeScreen))).push(MaterialPageRoute(builder: (_) => const NotificationsPage()));
    await _wait(t, 1200);
    PushService.onOpen!('room_open', {'roomId': 'r2', 'roomName': 'İkinci'});
    await _wait(t, 1500);
    expect(RoomDock.request.value?.roomId, 'r2');
    expect(find.byType(RoomScreen), findsOneWidget);
    expect(find.byType(NotificationsPage), findsNothing);
    await _finish(t);
  });
}
