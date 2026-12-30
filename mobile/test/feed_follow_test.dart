import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/screens/feed_screen.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/services/follow_state.dart';

Map<String, dynamic> post(String id, String user) => {
      'id': id,
      'createdAt': '2026-11-12T10:00:00Z',
      'text': 'gönderi $id',
      'following': false,
      'mine': false,
      'user': {'id': user, 'displayName': 'Kişi $user'},
    };

void main() {
  testWidgets('takip edince aynı kişinin bütün gönderilerinde "Takip ediliyor" yazar', (t) async {
    SharedPreferences.setMockInitialValues({});
    final old = Api.client;
    addTearDown(() => Api.client = old);
    var follows = 0;
    Api.client = MockClient((req) async {
      if (req.method == 'POST' && req.url.path.endsWith('/follow')) follows++;
      return http.Response(jsonEncode(req.method == 'GET' ? {'posts': [post('1', 'a'), post('2', 'a'), post('3', 'b')], 'hasMore': false} : {'ok': true}), 200,
          headers: {'content-type': 'application/json; charset=utf-8'});
    });
    t.view.physicalSize = const Size(400, 2000);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(const MaterialApp(home: Scaffold(body: FeedList())));
    await t.pumpAndSettle();
    expect(find.text('Takip et'), findsNWidgets(3));

    await t.tap(find.text('Takip et').first);
    await t.pumpAndSettle();
    expect(follows, 1);
    expect(find.text('Takip ediliyor'), findsNWidgets(2));
    expect(find.text('Takip et'), findsOneWidget);

    // Profilden takibi bırakma akışa da yansır.
    followChange.value = (userId: 'a', following: false);
    await t.pumpAndSettle();
    expect(find.text('Takip et'), findsNWidgets(3));
  });

  testWidgets('sunucu takibi reddederse düğme "Takip et" olarak kalır', (t) async {
    SharedPreferences.setMockInitialValues({});
    final old = Api.client;
    addTearDown(() => Api.client = old);
    Api.client = MockClient((req) async => http.Response(
        jsonEncode(req.method == 'GET' ? {'posts': [post('1', 'a'), post('2', 'a')], 'hasMore': false} : {'error': true, 'message': 'Bu kullanıcıyı takip edemezsiniz.'}),
        req.method == 'GET' ? 200 : 403,
        headers: {'content-type': 'application/json; charset=utf-8'}));
    t.view.physicalSize = const Size(400, 2000);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(const MaterialApp(home: Scaffold(body: FeedList())));
    await t.pumpAndSettle();
    await t.tap(find.text('Takip et').first);
    await t.pump(const Duration(milliseconds: 100));
    expect(find.text('Takip et'), findsNWidgets(2));
    expect(find.text('Takip ediliyor'), findsNothing);
    await t.pump(const Duration(seconds: 10)); // hata bildirimi kapansın
    await t.pumpAndSettle();
  });
}
