// Kişinin kartından açılan hediye penceresi hediyeyi HER ZAMAN o kişiye gönderir. (Önceki hediyenin alıcısı geri
// yükleniyordu: karttan Bora seçilse de Coin'ler son seçilen koltuğa ya da bütün odaya gidiyordu.)
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/screens/gift_sheet.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/services/session.dart';
import 'package:tr_live/widgets/app_theme.dart';
import 'support/secure_root.dart';

http.Response _json(Object o, [int c = 200]) => http.Response.bytes(utf8.encode(jsonEncode(o)), c, headers: {'content-type': 'application/json'});

Map<String, dynamic> _m(String id, String n, int? seat) =>
    {'userId': id, 'role': 'user', 'microphone': seat != null, 'seatIndex': seat, 'user': {'id': id, 'displayName': n}};

final _members = [_m('A', 'Ada', 0), _m('B', 'Bora', 1), _m('me', 'Deniz', 2), _m('C', 'Can', null), _m('D', 'Derya', null)];

/// Pencereyi açar, "Gönder"e basar; sunucuya giden isteği döner.
Future<Map<String, dynamic>?> _send(WidgetTester t, {required Map<String, dynamic> last, String? recipientId, bool chosen = false}) async {
  final old = FlutterError.onError;
  FlutterError.onError = (d) {
    if (!'${d.exception}'.contains('overflowed')) old?.call(d);
  };
  addTearDown(() => FlutterError.onError = old);
  SharedPreferences.setMockInitialValues({'gift_last_selection': jsonEncode(last)});
  t.view.physicalSize = const Size(400, 900);
  t.view.devicePixelRatio = 1;
  addTearDown(t.view.reset);
  Session.me.value = {'id': 'me', 'displayName': 'Deniz', 'coins': '100000'};
  Map<String, dynamic>? body;
  Api.client = MockClient((rq) async {
    if (rq.url.path == '/api/gifts') {
      return _json({'gifts': [{'id': 'g1', 'name': 'Rose', 'category': 'popular', 'coinPrice': '500'}], 'globalMinCoins': '100000'});
    }
    if (rq.url.path.endsWith('/gifts/send')) {
      body = Map<String, dynamic>.from(jsonDecode(rq.body) as Map);
      return _json({'balance': '1', 'combo': 1});
    }
    return _json({});
  });
  await t.pumpWidget(MaterialApp(theme: buildAppTheme(), builder: secureAssetsBuilder, home: const Scaffold(body: Text('room'))));
  showGiftSheet(t.element(find.text('room')), roomId: 'r1', members: _members, recipientId: recipientId, chosen: chosen);
  for (var i = 0; i < 20; i++) {
    await t.pump(const Duration(milliseconds: 50));
  }
  await t.tap(find.text('Gönder'));
  for (var i = 0; i < 10; i++) {
    await t.pump(const Duration(milliseconds: 50));
  }
  await t.pumpWidget(const SizedBox());
  await t.pump(const Duration(seconds: 20));
  FlutterError.onError = old;
  Session.me.value = null;
  return body;
}

void main() {
  testWidgets('kişinin kartından: son hediye 1. koltuğa gitmiş olsa da alıcı kartın sahibi', (t) async {
    final b = await _send(t, last: {'giftId': 'g1', 'seats': [0], 'scope': null}, recipientId: 'B', chosen: true);
    expect(b, isNotNull);
    expect(b!['recipientId'], 'B', reason: '$b');
    expect(b['distribution'], isNot(anyOf('all_room', 'all_mic')), reason: '$b');
    expect(b['recipientIds'], isNull, reason: '$b');
  });

  testWidgets('kişinin kartından: son hediye bütün odaya gitmiş olsa da alıcı kartın sahibi', (t) async {
    final b = await _send(t, last: {'giftId': 'g1', 'seats': [], 'scope': 'room'}, recipientId: 'B', chosen: true);
    expect(b, isNotNull);
    expect(b!['recipientId'], 'B', reason: '$b');
    expect(b['distribution'], isNot(anyOf('all_room', 'all_mic')), reason: '$b');
  });

  testWidgets('hediye düğmesinden: son seçim eskisi gibi hatırlanır', (t) async {
    final b = await _send(t, last: {'giftId': 'g1', 'seats': [], 'scope': 'room'});
    expect(b, isNotNull);
    expect(b!['distribution'], 'all_room', reason: '$b');
  });
}
