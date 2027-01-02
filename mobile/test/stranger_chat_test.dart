// Arkadaş olmayana mesaj: ücret ve kalan hak yazı kutusunun üstünde durur, ilk mesajdan önce sorulur, sunucuya ekrandaki ücret
// gönderilir; hak bitince kutu kapanır, arkadaş olunca ücretsizdir.
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/screens/messages_screen.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/services/session.dart';

http.Response _json(Object o, [int code = 200]) => http.Response.bytes(utf8.encode(jsonEncode(o)), code, headers: {'content-type': 'application/json'});

void main() {
  final sent = <Map<String, dynamic>>[];
  final keys = <String?>[];
  final asked = <String>[];
  late int left;
  late bool friends, closed;
  late String request;
  (int, String, String)? refuse; // durum, kod, metin

  Map<String, dynamic> access() => friends ? {'friends': true} : {'friends': false, 'cost': 1000, 'max': 3, 'left': closed ? 0 : left, 'closed': closed, 'request': request};

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    sent.clear();
    keys.clear();
    asked.clear();
    left = 3;
    friends = closed = false;
    request = 'none';
    refuse = null;
    Session.me.value = {'id': 'ben', 'coins': '5000', 'displayName': 'Ben'};
    Api.client = MockClient((r) async {
      final p = r.url.path;
      if (r.method == 'GET' && p == '/api/messages/with/o') return _json({'messages': [], 'more': false, 'access': access()});
      if (r.method == 'POST' && p == '/api/messages/with/o') {
        final body = jsonDecode(r.body) as Map<String, dynamic>;
        sent.add(body);
        keys.add(r.headers['Idempotency-Key']);
        final x = refuse;
        if (x != null) return _json({'error': x.$3, 'code': x.$2}, x.$1);
        if (!friends) left--;
        return _json({
          'message': {'id': 'm${sent.length}', 'senderId': 'ben', 'text': body['text'], 'createdAt': '2027-01-02T10:00:0${sent.length}Z'},
          if (!friends) 'balance': '${5000 - 1000 * sent.length}',
          if (!friends) 'access': access(),
        }, 201);
      }
      if (r.method == 'POST' && p.startsWith('/api/friends/')) {
        asked.add(p);
        if (p.contains('/accept/')) {
          friends = true;
        } else {
          request = 'sent';
        }
        return _json({'ok': true});
      }
      return _json({});
    });
  });
  tearDown(() => Session.me.value = null);

  Future<void> settle(WidgetTester t) async {
    for (var i = 0; i < 8; i++) {
      await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
      await t.pump(const Duration(milliseconds: 120));
    }
  }

  Future<void> open(WidgetTester t) async {
    t.view.physicalSize = const Size(360, 720);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(const MaterialApp(home: ChatScreen(peer: {'id': 'o', 'displayName': 'Öteki'})));
    await settle(t);
  }

  Future<void> write(WidgetTester t, String text, {bool? agree}) async {
    await t.enterText(find.byType(TextField), text);
    await t.pump();
    await t.tap(find.byIcon(Icons.send_rounded));
    await settle(t);
    if (agree != null) {
      expect(find.textContaining('her mesaj 1.000 Coin'), findsOneWidget);
      await t.tap(find.descendant(of: find.byType(AlertDialog), matching: find.text(agree ? 'Gönder' : 'Vazgeç')));
      await settle(t);
    }
  }

  testWidgets('ücret bir kez sorulur, üç mesajdan sonra kutu kapanır', (t) async {
    await open(t);
    expect(find.text('Arkadaş değilsiniz: mesaj başına 1.000 Coin · kalan 3/3'), findsOneWidget);
    expect(find.byIcon(Icons.image_outlined), findsNothing, reason: 'fotoğraf yalnız arkadaşlara');
    await write(t, 'selam', agree: true);
    expect(sent.single, {'text': 'selam', 'payCoins': 1000});
    expect(Session.coins, '4000');
    expect(find.textContaining('kalan 2/3'), findsOneWidget);
    await write(t, 'iki');
    await write(t, 'üç');
    expect(sent.length, 3);
    expect(Session.coins, '2000');
    expect(find.textContaining('Mesaj hakkın bitti.'), findsOneWidget);
    expect(t.widget<TextField>(find.byType(TextField)).enabled, isFalse);
    expect(t.takeException(), isNull);
  });

  testWidgets('ücret kabul edilmezse hiçbir şey gönderilmez ve yazı kutuda kalır', (t) async {
    await open(t);
    await write(t, 'vazgeçtim', agree: false);
    expect(sent, isEmpty);
    expect(Session.coins, '5000');
    expect(find.text('vazgeçtim'), findsOneWidget);
  });

  testWidgets('Coin yetmezse mesaj "gönderilemedi" olur, hak düşmez', (t) async {
    await open(t);
    refuse = (402, 'dm_coins', 'Mesaj için 1.000 Coin gerekiyor.');
    await write(t, 'selam', agree: true);
    expect(find.text('Gönderilemedi · tekrar dene'), findsOneWidget);
    expect(find.textContaining('kalan 3/3'), findsOneWidget);
    // Tekrar dene aynı anahtarla gider: sunucu yazmış olsaydı ikinci kez ücret alınmazdı.
    refuse = null;
    await t.tap(find.text('Gönderilemedi · tekrar dene'));
    await settle(t);
    expect(keys.toSet().length, 1);
    expect(find.textContaining('kalan 2/3'), findsOneWidget);
    await t.pump(const Duration(seconds: 5));
  });

  testWidgets('arkadaş ekle düğmesi istek gönderir; gelen istek buradan kabul edilir ve ücret kalkar', (t) async {
    await open(t);
    await t.tap(find.text('Arkadaş ekle'));
    await settle(t);
    expect(asked, ['/api/friends/request/o']);
    expect(find.text('İstek gönderildi'), findsOneWidget);
    request = 'received';
    await t.pumpWidget(const SizedBox());
    await open(t);
    await t.tap(find.text('Kabul Et'));
    await settle(t);
    expect(asked.last, '/api/friends/accept/o');
    expect(find.textContaining('Arkadaş değilsiniz'), findsNothing);
    await write(t, 'merhaba');
    expect(sent.single, {'text': 'merhaba'}, reason: 'arkadaşa ücretsiz');
    expect(find.byIcon(Icons.image_outlined), findsOneWidget);
  });

  testWidgets('yalnız arkadaşlarından mesaj alan kişiye yazılamaz; eski sunucuda ekran eskisi gibi çalışır', (t) async {
    closed = true;
    await open(t);
    expect(find.text('Bu kullanıcı yalnızca arkadaşlarından mesaj alıyor.'), findsOneWidget);
    expect(t.widget<TextField>(find.byType(TextField)).enabled, isFalse);
    await t.pumpWidget(const SizedBox());
    final base = Api.client;
    Api.client = MockClient((r) async => r.method == 'GET' && r.url.path == '/api/messages/with/o'
        ? _json({'messages': [], 'more': false})
        : http.Response.fromStream(await base.send(http.Request(r.method, r.url)..headers.addAll(r.headers)..body = r.body)));
    friends = true;
    await open(t);
    expect(find.textContaining('Arkadaş değilsiniz'), findsNothing);
    await write(t, 'eski');
    expect(sent.single, {'text': 'eski'});
  });
}
