// Yükleme: Fasulye Coin'e kendi oranıyla çevrilir; başkasına gönderirken kişi seçilmeden ve onay verilmeden istek çıkmaz.
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/screens/usd_wallet_screen.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/services/session.dart';
import 'support/secure_root.dart';

http.Response _json(Object o, [int code = 200]) => http.Response.bytes(utf8.encode(jsonEncode(o)), code, headers: {'content-type': 'application/json'});

void main() {
  final sent = <Map<String, dynamic>>[];

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    sent.clear();
    Session.me.value = {'id': 'u1', 'displayName': 'Deniz', 'username': 'deniz', 'publicId': '10482231'};
    Api.client = MockClient((r) async {
      if (r.url.path == '/api/usd/coin-exchanges') {
        sent.add({...jsonDecode(r.body) as Map<String, dynamic>, 'key': r.headers['Idempotency-Key'] != null});
        return _json({'ok': true}, 201);
      }
      if (r.url.path == '/api/users/search') return _json({'users': [{'id': 'u2', 'displayName': 'Lara', 'username': 'lara', 'publicId': '10482299'}]});
      if (r.url.path == '/api/usd/me') return _json({'transactions': [{'id': 't', 'type': 'salary', 'amountCents': '5000', 'note': '', 'createdAt': '2026-12-31T10:00:00Z'}]});
      return _json({});
    });
  });
  tearDown(() => Session.me.value = null);

  Future<void> open(WidgetTester t, {bool toOther = false}) async {
    t.view.physicalSize = const Size(390, 844);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    final page = BeanTopUpScreen(balance: 4900, min: 100, selfRate: 10000, otherRate: 9000, toOther: toOther);
    await t.pumpWidget(MaterialApp(builder: secureAssetsBuilder, home: Builder(builder: (c) => TextButton(onPressed: () => Navigator.of(c).push(MaterialPageRoute<void>(builder: (_) => page)), child: const Text('aç')))));
    await t.tap(find.text('aç'));
    await t.pumpAndSettle();
  }

  bool ready(WidgetTester t) => t.widget<FilledButton>(find.widgetWithText(FilledButton, 'Sonraki')).onPressed != null;
  Future<void> type(WidgetTester t, String v) async {
    await t.enterText(find.byType(TextField).first, v);
    await t.pump();
  }

  /// Bilgi yazısı birkaç saniye ekranda durur: test bitmeden kapansın.
  Future<void> toastGone(WidgetTester t) async {
    await t.pump(const Duration(seconds: 5));
    await t.pumpAndSettle();
  }

  testWidgets('kendim için: tutar yazılınca karşılığı görünür, onaydan sonra bir kez gönderilir', (t) async {
    await open(t);
    expect(find.text('49'), findsOneWidget);
    expect(find.text('Hesabım'), findsOneWidget);
    expect(find.text('ID: 10482231'), findsOneWidget);
    expect(ready(t), isFalse, reason: 'tutar yazılmadı');
    await type(t, '0,5');
    expect(find.text('En az 1 Fasulye çevirebilirsin.'), findsOneWidget);
    expect(ready(t), isFalse);
    await type(t, '50');
    expect(find.text('Bakiyen yetersiz.'), findsOneWidget);
    expect(ready(t), isFalse);
    await type(t, '12,5');
    expect(find.textContaining('125.000 Coin', findRichText: true), findsOneWidget);
    await t.tap(find.text('Sonraki'));
    await t.pumpAndSettle();
    await t.tap(find.text('Vazgeç'));
    await t.pumpAndSettle();
    expect(sent, isEmpty, reason: 'onay verilmedi');
    await t.tap(find.text('Sonraki'));
    await t.pumpAndSettle();
    await t.tap(find.text('Çevir'));
    await t.pumpAndSettle();
    expect(sent, [{'amountCents': 1250, 'key': true}]);
    expect(find.text('Sonraki'), findsNothing, reason: 'sayfa kapanır');
    await toastGone(t);
  });

  testWidgets('diğerleri için: kişi seçilmeden ilerlenmez; oran başkasına gönderme oranıdır; onayda ID yazar', (t) async {
    await open(t);
    await t.tap(find.text('Diğerleri için'));
    await t.pump();
    await type(t, '10');
    expect(find.textContaining('90.000 Coin', findRichText: true), findsOneWidget);
    expect(find.text('Hesabım'), findsNothing);
    expect(ready(t), isFalse, reason: 'alıcı seçilmedi');
    await t.tap(find.text('Alıcıyı seç'));
    await t.pumpAndSettle();
    await t.enterText(find.byType(TextField).last, 'lara');
    await t.pump(const Duration(milliseconds: 400));
    await t.pumpAndSettle();
    await t.tap(find.text('Lara'));
    await t.pumpAndSettle();
    expect(ready(t), isTrue);
    await t.tap(find.text('Sonraki'));
    await t.pumpAndSettle();
    expect(find.textContaining('Lara (ID: 10482299)'), findsOneWidget);
    await t.tap(find.text('Gönder'));
    await t.pumpAndSettle();
    expect(sent, [{'amountCents': 1000, 'targetUserId': 'u2', 'key': true}]);
    await toastGone(t);
  });

  testWidgets('kişi seçilip "Kendim için"e dönülürse Coin kendi hesabına gider', (t) async {
    await open(t, toOther: true);
    await t.tap(find.text('Alıcıyı seç'));
    await t.pumpAndSettle();
    await t.enterText(find.byType(TextField).last, 'lara');
    await t.pump(const Duration(milliseconds: 400));
    await t.pumpAndSettle();
    await t.tap(find.text('Lara'));
    await t.pumpAndSettle();
    await t.tap(find.text('Kendim için'));
    await t.pump();
    await t.tap(find.text('Tümü'));
    await t.pump();
    expect(find.textContaining('490.000 Coin', findRichText: true), findsOneWidget);
    await t.tap(find.text('Sonraki'));
    await t.pumpAndSettle();
    await t.tap(find.text('Çevir'));
    await t.pumpAndSettle();
    expect(sent, [{'amountCents': 4900, 'key': true}]);
    await toastGone(t);
  });

  testWidgets('geçmiş simgesi hareketleri açar', (t) async {
    await open(t);
    await t.tap(find.byTooltip('Hareketler'));
    await t.pumpAndSettle();
    expect(find.text('Maaş'), findsOneWidget);
    expect(find.text('+50'), findsOneWidget);
  });
}
