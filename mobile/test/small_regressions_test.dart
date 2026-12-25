// 2.191.0 denetiminde bulunan küçük ekran hatalarının geri gelmemesi için. Her test eski kodda başarısız oluyordu.
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/game_center/gc_api.dart';
import 'package:tr_live/hybrid/sdui/v2/renderer/sdui_renderer.dart';
import 'package:tr_live/hybrid/sdui/v2/schema/sdui_node.dart';
import 'package:tr_live/l10n/l10n.dart';
import 'package:tr_live/main.dart';
import 'package:tr_live/screens/family_screen.dart';
import 'package:tr_live/screens/feed_screen.dart';
import 'package:tr_live/screens/gift_sheet.dart';
import 'package:tr_live/screens/guardian_screens.dart';
import 'package:tr_live/screens/home_screen.dart';
import 'package:tr_live/screens/messages_screen.dart';
import 'package:tr_live/screens/relations_screens.dart';
import 'package:tr_live/screens/room_screen.dart';
import 'package:tr_live/screens/usd_wallet_screen.dart';
import 'package:tr_live/screens/user_screens.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/services/local_music.dart';
import 'package:tr_live/services/music_service.dart';
import 'package:tr_live/services/room_dock.dart';
import 'package:tr_live/services/room_playlist.dart';
import 'package:tr_live/services/session.dart';
import 'package:tr_live/widgets/app_theme.dart';
import 'package:tr_live/widgets/common.dart';
import 'package:tr_live/widgets/cp_widgets.dart';
import 'package:tr_live/widgets/fig.dart';
import 'package:tr_live/widgets/image_crop.dart';
import 'package:tr_live/widgets/room_pk.dart';
import 'support/secure_root.dart';

http.Response _json(Object o, [int c = 200]) => http.Response.bytes(utf8.encode(jsonEncode(o)), c, headers: {'content-type': 'application/json'});

void _phone(WidgetTester t, Size size, {double text = 1}) {
  SharedPreferences.setMockInitialValues({});
  t.view.physicalSize = size;
  t.view.devicePixelRatio = 1;
  t.platformDispatcher.textScaleFactorTestValue = text;
  addTearDown(t.view.reset);
  addTearDown(t.platformDispatcher.clearAllTestValues);
  addTearDown(() => Session.me.value = null);
  Session.me.value = {'id': 'u1', 'displayName': 'Deniz', 'coins': '100000', 'countryCode': 'TR'};
}

Future<void> _steps(WidgetTester t, int n, [int ms = 50]) async {
  for (var i = 0; i < n; i++) {
    await t.pump(Duration(milliseconds: ms));
  }
}

/// Ekrandaki taşmaları toplar (deneme yazı tipi geniş: yalnız adı geçen testlerde bakılır).
List<String> _overflows() {
  final out = <String>[];
  final old = FlutterError.onError;
  FlutterError.onError = (d) {
    final s = '${d.exception}';
    // "Taşma bekleniyordu/beklenmiyordu" diyen test hatasının metninde de aynı sözcük geçer: o yutulmaz.
    d.exception is! TestFailure && s.contains('overflowed') ? out.add(s.split('\n').first) : old?.call(d);
  };
  addTearDown(() => FlutterError.onError = old);
  return out;
}

// ------------------------------------------------------------------ oda
final _calls = <String>[];

Future<void> _openRoom(WidgetTester t, Map<String, dynamic> room, {int? mySeat}) async {
  _calls.clear();
  Api.client = MockClient((rq) async {
    _calls.add('${rq.method} ${rq.url.path}');
    switch (rq.url.path) {
      case '/api/me':
        return _json({'user': {'id': 'u1', 'displayName': 'Ben', 'coins': '5'}, 'id': 'u1', 'displayName': 'Ben', 'coins': '5'});
      case '/api/rooms/r1/join':
        return _json({'room': room, 'me': {'role': 'user', 'microphone': mySeat != null, 'seatIndex': mySeat}, 'joined': true});
      case '/api/rooms/r1/members':
        return _json({'members': [
          {'userId': 'o1', 'role': 'owner', 'microphone': true, 'seatIndex': 0, 'user': {'id': 'o1', 'displayName': 'Ayşe'}},
          {'userId': 'u1', 'role': 'user', 'microphone': mySeat != null, 'seatIndex': mySeat, 'user': {'id': 'u1', 'displayName': 'Ben'}},
        ]});
      case '/api/rooms/r1/messages':
        return _json({'messages': [
          for (var i = 0; i < 2; i++) {'id': 'm$i', 'text': 'mesaj $i', 'createdAt': DateTime.now().toIso8601String(), 'user': {'id': 'o1', 'displayName': 'Ayşe'}},
        ]});
      case '/api/users/o1':
        return _json({'profile': {'id': 'o1', 'displayName': 'Ayşe', 'isFollowing': false, 'followers': 3, 'following': 4, 'friends': 5}});
      case '/api/users/o1/follow':
        await Future<void>.delayed(const Duration(milliseconds: 300));
        return _json({'ok': true});
    }
    if (rq.url.path.contains('checkin')) return _json({'message': 'yok'}, 500);
    return _json({});
  });
  Session.me.value = {'id': 'u1', 'displayName': 'Ben', 'coins': '5'};
  await t.pumpWidget(MaterialApp(theme: buildAppTheme(), builder: (c, w) => secureAssetsBuilder(c, appFrame(c, w)), home: const HomeScreen()));
  await t.pump(const Duration(milliseconds: 300));
  RoomDock.open(const RoomRequest(roomId: 'r1', name: 'Sohbet'));
  await t.pump(const Duration(milliseconds: 300));
  await t.pump(const Duration(seconds: 1));
}

Future<void> _closeRoom(WidgetTester t) async {
  RoomDock.close();
  await t.pump();
  await t.pumpWidget(const SizedBox());
  await t.pump(const Duration(seconds: 60));
}

void main() {
  testWidgets('kişi arama: geç gelen eski yanıt, kutudaki aramanın sonucunu ezmez', (t) async {
    _phone(t, const Size(400, 800));
    Api.client = MockClient((rq) async {
      final q = rq.url.queryParameters['q'] ?? '';
      await Future<void>.delayed(Duration(milliseconds: q == 'al' ? 2000 : 200));
      return _json({'users': [{'id': 'x$q', 'displayName': 'SONUÇ-$q', 'username': 'n$q'}]});
    });
    await t.pumpWidget(MaterialApp(theme: buildAppTheme(), home: const UserSearchScreen()));
    await t.enterText(find.byType(TextField), 'al');
    await t.pump(const Duration(milliseconds: 400));
    await t.enterText(find.byType(TextField), 'ali');
    await t.pump(const Duration(milliseconds: 400));
    await t.pump(const Duration(seconds: 3));
    expect(find.text('SONUÇ-ali'), findsOneWidget);
    expect(find.text('SONUÇ-al'), findsNothing);
    await t.enterText(find.byType(TextField), 'al');
    await t.pump(const Duration(milliseconds: 400));
    await t.enterText(find.byType(TextField), '');
    await t.pump(const Duration(seconds: 3));
    expect(find.text('SONUÇ-al'), findsNothing, reason: 'kutu boşken eski arama görünmez');
    expect(find.byType(LinearProgressIndicator), findsNothing);
  });

  testWidgets('Coin alıcısı seçerken: yazılan kimliğin sahibi kalır, her harf için istek gitmez', (t) async {
    _phone(t, const Size(400, 800));
    var asked = 0;
    Api.client = MockClient((rq) async {
      asked++;
      final right = rq.url.queryParameters['q'] == '1000123';
      await Future<void>.delayed(Duration(milliseconds: right ? 200 : 2000));
      return _json({'users': [right ? {'id': 'r', 'displayName': 'DOĞRU KİŞİ', 'publicId': 1000123} : {'id': 'w', 'displayName': 'BAŞKA KİŞİ', 'publicId': 100012}]});
    });
    await t.pumpWidget(MaterialApp(theme: buildAppTheme(), home: const Scaffold(body: Text('x'))));
    unawaited(pickUser(t.element(find.text('x'))));
    await t.pumpAndSettle();
    const id = '1000123';
    for (var i = 1; i <= id.length; i++) {
      await t.enterText(find.byType(TextField), id.substring(0, i));
      await t.pump(const Duration(milliseconds: 120));
    }
    await t.pump(const Duration(seconds: 1));
    await t.pump(const Duration(seconds: 3));
    expect(find.text('DOĞRU KİŞİ'), findsOneWidget);
    expect(find.text('BAŞKA KİŞİ'), findsNothing);
    expect(asked, 1);
  });

  testWidgets('akış: beğeni, kart ekrandan çıkıp dönünce kaybolmaz; yenilemede sunucunun sayısı görünür', (t) async {
    _phone(t, const Size(400, 800));
    var likes = 5;
    var liked = false;
    Api.client = MockClient((rq) async {
      if (rq.url.path == '/api/posts') {
        return _json({
          'posts': [
            for (var i = 0; i < 20; i++)
              {
                'id': 'p$i', 'text': 'gönderi $i', 'likeCount': i == 0 ? likes : 0, 'liked': i == 0 && liked, 'commentCount': 0, 'following': false, 'mine': false,
                'createdAt': DateTime.utc(2026, 7, 1).subtract(Duration(minutes: i)).toIso8601String(),
                'user': {'id': 'x$i', 'displayName': 'Kişi $i'},
              },
          ],
          'hasMore': false,
        });
      }
      if (rq.url.path.endsWith('/like')) {
        liked = rq.method == 'POST';
        likes += liked ? 1 : -1;
        return _json({'likeCount': likes});
      }
      return _json({});
    });
    await t.pumpWidget(MaterialApp(theme: buildAppTheme(), home: const Scaffold(body: FeedList())));
    await _steps(t, 10);
    final card = find.byWidgetPredicate((w) => w is PostCard && w.post['id'] == 'p0');
    Finder inCard(Finder f) => find.descendant(of: card, matching: f);
    await t.tap(inCard(find.byIcon(Icons.favorite_border)).first);
    await _steps(t, 10, 200);
    expect(inCard(find.byIcon(Icons.favorite)), findsOneWidget);
    expect(inCard(find.text('6')), findsOneWidget);
    final pos = t.stateList<ScrollableState>(find.byType(Scrollable)).first.position;
    pos.jumpTo(pos.maxScrollExtent);
    await _steps(t, 2, 100);
    expect(card, findsNothing, reason: 'kart listeden çıktı');
    pos.jumpTo(0);
    await _steps(t, 2, 100);
    expect(inCard(find.byIcon(Icons.favorite)), findsOneWidget, reason: 'beğeni duruyor');
    expect(inCard(find.text('6')), findsOneWidget);
    likes = 99;
    await t.fling(find.byType(Scrollable).first, const Offset(0, 400), 1200);
    await _steps(t, 20, 100);
    expect(inCard(find.text('99')), findsOneWidget, reason: 'yenilemede yeni sayı');
  });

  testWidgets('sohbet: klavye açılınca son mesaj görünür kalır; eski mesajları okuyan yerinden oynatılmaz', (t) async {
    _phone(t, const Size(360, 740));
    Api.client = MockClient((rq) async => rq.url.path == '/api/messages/with/u2'
        ? _json({
            'messages': [
              for (var i = 0; i < 40; i++)
                {'id': 'm$i', 'senderId': i.isEven ? 'u1' : 'u2', 'text': 'mesaj no $i', 'createdAt': DateTime.utc(2026, 7, 1).add(Duration(minutes: i)).toIso8601String()},
            ],
            'more': false,
          })
        : _json({}));
    await t.pumpWidget(MaterialApp(theme: buildAppTheme(), builder: appFrame, home: const ChatScreen(peer: {'id': 'u2', 'displayName': 'Ada'})));
    await _steps(t, 4, 100);
    double bottomOf(String s) => t.getRect(find.text(s)).bottom;
    expect(bottomOf('mesaj no 39'), lessThan(740 - 40));
    t.view.viewInsets = const FakeViewPadding(bottom: 300);
    await t.pump();
    await _steps(t, 5, 100);
    expect(find.text('mesaj no 39'), findsOneWidget);
    expect(bottomOf('mesaj no 39'), lessThan(740 - 300 - 40), reason: 'son mesaj klavyenin üstünde');
    // Eski mesajları okurken klavye kapanıp açılırsa yer değişmez.
    final pos = t.state<ScrollableState>(find.byType(Scrollable).first).position;
    pos.jumpTo(600);
    await t.pump();
    t.view.viewInsets = FakeViewPadding.zero;
    await _steps(t, 5, 100);
    t.view.viewInsets = const FakeViewPadding(bottom: 300);
    await _steps(t, 5, 100);
    expect(pos.pixels, 600);
    await t.pump(const Duration(seconds: 30));
  });

  testWidgets('sohbet: yanıtı kaybolan mesaj "tekrar dene" ile aynı anahtarla gider, listede iki kez durmaz', (t) async {
    _phone(t, const Size(360, 740));
    _overflows();
    final keys = <String?>[];
    var lost = true;
    Api.client = MockClient((rq) async {
      if (rq.url.path == '/api/messages/with/u2' && rq.method == 'POST') {
        keys.add(rq.headers['Idempotency-Key']);
        if (lost) throw http.ClientException('Connection reset by peer'); // sunucu yazdı, yanıt gelmedi
        return _json({'message': {'id': 'srv1', 'senderId': 'u1', 'text': 'selam', 'createdAt': DateTime.utc(2026, 7, 1).toIso8601String()}}, 201);
      }
      if (rq.url.path == '/api/messages/with/u2') return _json({'messages': [], 'more': false});
      return _json({});
    });
    await t.pumpWidget(MaterialApp(theme: buildAppTheme(), builder: appFrame, home: const ChatScreen(peer: {'id': 'u2', 'displayName': 'Ada'})));
    await _steps(t, 4, 100);
    await t.enterText(find.byType(TextField), 'selam');
    await t.pump();
    await t.testTextInput.receiveAction(TextInputAction.send);
    await _steps(t, 40, 250);
    final failed = keys.length;
    expect(failed, greaterThanOrEqualTo(1));
    lost = false;
    await t.tap(find.textContaining('tekrar dene'));
    await _steps(t, 8, 250);
    expect(keys.length, failed + 1);
    expect(keys.toSet(), hasLength(1), reason: 'bütün denemeler aynı anahtarla: $keys');
    expect(keys.first, isNotNull);
    expect(find.text('selam'), findsOneWidget);
    await t.pump(const Duration(seconds: 30));
  });

  testWidgets('Fasulye gönder: yanıtı kaybolan gönderimden sonra BAŞKA bayi seçilirse yeni anahtar, aynı bayide aynı anahtar gider', (t) async {
    _phone(t, const Size(800, 900)); // deneme yazı tipi gerçeğinden geniş: ölçüler değil, giden anahtar sınanır
    final sent = <(String, String?)>[]; // (bayi, anahtar)
    var online = false;
    Api.client = MockClient((rq) async {
      switch (rq.url.path) {
        case '/api/usd/me':
          return _json({'balanceCents': '50000', 'settings': {'enabled': true, 'dealerMinCents': 100, 'withdrawMinCents': 100, 'coinsPerUsd': 100}});
        case '/api/usd/dealers':
          return _json({'dealers': [{'id': 'A', 'name': 'Bayi A', 'username': 'a'}, {'id': 'B', 'name': 'Bayi B', 'username': 'b'}]});
        case '/api/usd/dealer-transfers':
          sent.add(((jsonDecode(rq.body) as Map)['dealerId'] as String, rq.headers['Idempotency-Key'] ?? rq.headers['idempotency-key']));
          if (!online) throw http.ClientException('koptu');
          return _json({'ok': true});
      }
      return _json({});
    });
    await t.pumpWidget(MaterialApp(theme: buildAppTheme(), builder: (c, w) => secureAssetsBuilder(c, appFrame(c, w)), home: const Scaffold(body: SingleChildScrollView(child: UsdSendCard()))));
    await _steps(t, 6);
    await t.tap(find.text('Bayiye gönder'));
    await _steps(t, 10);
    await t.enterText(find.byType(TextField).first, '10');
    Future<void> sendTo(String name) async {
      await t.tap(find.text(name));
      await _steps(t, 2);
      await t.tap(find.widgetWithText(FilledButton, 'Gönder'));
      await _steps(t, 8);
      await t.tap(find.descendant(of: find.byType(AlertDialog), matching: find.text('Gönder')));
      await _steps(t, 60, 100); // kendiliğinden ikinci deneme dahil
    }

    await sendTo('Bayi A');
    final first = sent.last;
    expect(sent.toSet(), {('A', first.$2)}, reason: 'aynı işlem aynı anahtarla yeniden denenir');
    await sendTo('Bayi A');
    expect(sent.last, first, reason: 'kullanıcı yeniden denerse de anahtar aynıdır: ikinci kez ödenmez');
    online = true;
    await sendTo('Bayi B');
    expect(sent.last.$1, 'B');
    expect(sent.last.$2, isNot(first.$2), reason: 'başka bayi başka işlemdir; eski anahtarla sunucu ilk gönderimin yanıtını döndürürdü');
  });

  testWidgets('tarih seçici / kopyala-yapıştır: Almanca ve diğer dillerde Türkçe çıkmaz', (t) async {
    SharedPreferences.setMockInitialValues({});
    Api.client = MockClient((rq) async => _json({}, 502));
    Api.token = 'x';
    addTearDown(() {
      Api.token = null;
      L10n.lang.value = 'tr';
    });
    for (final l in ['tr', 'de', 'ru', 'id', 'pt', 'es']) {
      L10n.lang.value = l;
      await t.pumpWidget(const TRLiveApp(), duration: const Duration(milliseconds: 100));
      await t.pump(const Duration(seconds: 1));
      final m = MaterialLocalizations.of(t.element(find.byType(Scaffold).last));
      expect(m.pasteButtonLabel, l == 'tr' ? 'Yapıştır' : isNot('Yapıştır'), reason: l);
    }
    await t.pumpWidget(const SizedBox());
    await t.pump(const Duration(seconds: 30));
  });

  testWidgets('oda listesi: hemen kapatılan arama gizli süzgeç bırakmaz; sekme değişimi başarısızsa eski liste yenisi gibi durmaz', (t) async {
    _phone(t, const Size(400, 800));
    _overflows();
    var fail = false;
    Api.client = MockClient((rq) async {
      if (rq.url.path != '/api/rooms') return _json({});
      if (fail) return _json({'message': 'Sunucu hatası'}, 502);
      final q = rq.url.queryParameters['q'];
      return _json({'rooms': [{'id': 'r1', 'name': q == null ? 'POPÜLER ODA' : 'SÜZÜLMÜŞ $q', 'type': 'audio', 'memberCount': 3}]});
    });
    final key = GlobalKey<RoomsTabState>();
    await t.pumpWidget(MaterialApp(theme: buildAppTheme(), builder: secureAssetsBuilder, home: Scaffold(body: RoomsTab(key: key, type: 'audio'))));
    await _steps(t, 12);
    expect(find.text('POPÜLER ODA'), findsOneWidget);
    key.currentState!.toggleSearch();
    await t.pump();
    await t.enterText(find.byType(TextField), 'abc');
    await t.pump(const Duration(milliseconds: 150));
    key.currentState!.toggleSearch();
    await _steps(t, 20);
    expect(find.text('POPÜLER ODA'), findsOneWidget);
    expect(find.textContaining('SÜZÜLMÜŞ'), findsNothing);
    fail = true;
    await t.tap(find.text('Takip').last, warnIfMissed: false);
    await _steps(t, 12);
    expect(find.text('POPÜLER ODA'), findsNothing);
    await t.pumpWidget(const SizedBox());
    await t.pump(const Duration(seconds: 30));
  });

  testWidgets('oda: yazarken koyu boş alana dokununca yazı kutusu kapanır', (t) async {
    _phone(t, const Size(400, 860));
    _overflows();
    await _openRoom(t, {'id': 'r1', 'name': 'Sohbet', 'roomType': 'audio', 'layout': 'grid', 'seatCount': 9, 'ownerId': 'o1', 'owner': {'id': 'o1', 'displayName': 'Ayşe'}});
    await t.tap(find.text('Selam...'));
    await t.pump(const Duration(milliseconds: 300));
    t.view.viewInsets = const FakeViewPadding(bottom: 300);
    await t.pump(const Duration(milliseconds: 300));
    final field = find.descendant(of: find.byType(RoomScreen), matching: find.byType(TextField));
    expect(field, findsOneWidget);
    await t.tapAt(const Offset(380, 330));
    await t.pump(const Duration(milliseconds: 300));
    expect(field, findsNothing);
    t.view.viewInsets = FakeViewPadding.zero;
    await _closeRoom(t);
  });

  testWidgets('görüntülü oda, küçük ekran: kendi koltuk penceresinde "Koltuktan Kalk" ulaşılır', (t) async {
    _phone(t, const Size(360, 640));
    _overflows();
    await _openRoom(t, {'id': 'r1', 'name': 'Sohbet', 'roomType': 'video', 'layout': 'live', 'seatCount': 4, 'ownerId': 'o1', 'owner': {'id': 'o1', 'displayName': 'Ayşe'}}, mySeat: 1);
    await t.pump(const Duration(seconds: 12)); // giriş şeridi biter
    await t.pump(const Duration(seconds: 1));
    final tile = [for (final e in find.text('Ben').evaluate()) t.getRect(find.byElementPredicate((x) => x == e))].where((r) => r.left > 360 * 0.6 && r.right < 360).toList();
    expect(tile, isNotEmpty);
    await t.tapAt(tile.last.center - const Offset(0, 40));
    await _steps(t, 2, 500);
    await t.ensureVisible(find.text('Koltuktan Kalk'));
    await t.pump(const Duration(milliseconds: 300));
    expect(find.text('Koltuktan Kalk').hitTestable(), findsOneWidget);
    await _closeRoom(t);
  });

  testWidgets('üye kartı: "Takip Et"e çift dokunuş tek istek gönderir', (t) async {
    _phone(t, const Size(400, 860));
    _overflows();
    await _openRoom(t, {'id': 'r1', 'name': 'Sohbet', 'roomType': 'audio', 'layout': 'grid', 'seatCount': 9, 'ownerId': 'o1', 'owner': {'id': 'o1', 'displayName': 'Ayşe'}});
    await t.pump(const Duration(seconds: 12));
    // Oda sahibinin koltuğuna dokununca üye kartı açılır.
    await t.tap(find.descendant(of: find.byType(RoomScreen), matching: find.text('Ayşe')).first, warnIfMissed: false);
    await _steps(t, 6, 200);
    final follow = find.text('Takip Et');
    if (follow.evaluate().isEmpty) {
      fail('üye kartı açılmadı');
    }
    _calls.clear();
    await t.tap(follow);
    await t.pump(const Duration(milliseconds: 50));
    await t.tap(follow);
    await _steps(t, 8, 200);
    expect(_calls.where((c) => c.contains('/follow')).toList(), ['POST /api/users/o1/follow']);
    expect(find.text('Takipte'), findsOneWidget);
    await _closeRoom(t);
  });

  testWidgets('hediye: pencere gönderirken kapatılsa da reddedilen hediyenin Coin\'i geri görünür', (t) async {
    _phone(t, const Size(400, 900));
    _overflows();
    final answer = Completer<void>();
    var refreshed = 0;
    Api.client = MockClient((rq) async {
      if (rq.url.path == '/api/gifts') return _json({'gifts': [{'id': 'g1', 'name': 'Rose', 'category': 'popular', 'coinPrice': '500'}], 'globalMinCoins': '100000'});
      if (rq.url.path.endsWith('/gifts/send')) {
        await answer.future;
        return _json({'message': 'Oda kapandı.'}, 400);
      }
      if (rq.url.path == '/api/me') {
        refreshed++;
        return _json({'user': {'id': 'u1', 'displayName': 'Deniz', 'coins': '100000'}});
      }
      return _json({});
    });
    await t.pumpWidget(MaterialApp(theme: buildAppTheme(), builder: secureAssetsBuilder, home: const Scaffold(body: Text('oda'))));
    showGiftSheet(t.element(find.text('oda')), roomId: 'r1', members: [
      {'userId': 'B', 'role': 'user', 'microphone': true, 'seatIndex': 1, 'user': {'id': 'B', 'displayName': 'Bora'}},
    ], recipientId: 'B', chosen: true);
    await _steps(t, 20);
    await t.tap(find.text('Gönder'));
    await _steps(t, 4);
    expect(Session.me.value?['coins'], isNot('100000'), reason: 'bakiye yanıt gelmeden düşer');
    Navigator.of(t.element(find.text('oda'))).pop();
    await _steps(t, 10);
    answer.complete();
    await _steps(t, 20);
    expect(refreshed, greaterThan(0));
    expect('${Session.me.value?['coins']}', '100000');
    await t.pumpWidget(const SizedBox());
    await t.pump(const Duration(seconds: 20));
  });

  test('oyun listesi: başka hesapla girilince önbellekten değil sunucudan gelir', () async {
    var asked = 0;
    Api.client = MockClient((rq) async {
      asked++;
      return _json({'categories': [], 'games': [], 'recent': []});
    });
    GcApi.invalidate();
    Session.me.value = {'id': 'a'};
    await GcApi.catalog();
    await GcApi.catalog();
    expect(asked, 1);
    Session.me.value = {'id': 'b'};
    await GcApi.catalog();
    expect(asked, 2);
    Session.me.value = null;
    GcApi.invalidate();
  });

  group('sunucudan gelen ekran', () {
    const uid = '11111111-1111-4111-8111-111111111111';
    final asked = <String>[];
    Future<void> open(WidgetTester t, Map<String, dynamic> action, {int version = 0, String name = 'Ayşe'}) async {
      Api.client = MockClient((r) async {
        asked.add('${r.method} ${r.url.path}');
        if (r.url.path == '/api/friends') return _json({'users': [{'id': uid, 'displayName': name}]});
        return _json({'ok': true});
      });
      final root = SduiNode.from({
        'type': 'column',
        'children': [
          {'type': 'repeater', 'source': 'relations', 'children': [
            {'type': 'listItem', 'title': '{displayName}', 'trailingIcon': 'chat', 'trailingAction': action},
          ]},
        ],
      })!;
      await t.pumpWidget(MaterialApp(home: Scaffold(body: SduiRenderer(root: root, dataVersion: version))));
      await _steps(t, 3, 100);
    }

    setUp(() {
      SharedPreferences.setMockInitialValues({});
      asked.clear();
    });

    testWidgets('satırdaki "Mesaj" düğmesi satırın kişisine gider', (t) async {
      _overflows();
      await open(t, {'type': 'openChat', 'id': '{id}'});
      asked.clear();
      await t.tap(find.byType(IconButton));
      await _steps(t, 6, 200);
      expect(asked, contains('GET /api/users/$uid'));
      await t.pumpWidget(const SizedBox());
      await t.pump(const Duration(seconds: 30));
    });

    testWidgets('satırdaki "Takip et" gerçek adrese gider; kimliği belli olmayan düğme istek göndermez', (t) async {
      await open(t, {'type': 'api', 'name': 'followHost', 'arg': '{id}'});
      asked.clear();
      await t.tap(find.byType(IconButton));
      await _steps(t, 4, 100);
      expect(asked, ['POST /api/users/$uid/follow']);
      await open(t, {'type': 'api', 'name': 'followHost'});
      asked.clear();
      await t.tap(find.byType(IconButton));
      await _steps(t, 4, 100);
      expect(asked, isEmpty);
    });

    testWidgets('aşağı çekince listenin verisi de yenilenir', (t) async {
      await open(t, {'type': 'refresh'});
      expect(find.text('Ayşe'), findsOneWidget);
      await open(t, {'type': 'refresh'}, version: 1, name: 'Fatma');
      expect(find.text('Fatma'), findsOneWidget);
    });
  });

  testWidgets('PK kurulumu: 360x640 ve büyük yazıda "PK MODUNU AÇ" ulaşılır', (t) async {
    _phone(t, const Size(360, 640), text: 1.3);
    final over = _overflows();
    Api.client = MockClient((rq) async => _json({}));
    await t.pumpWidget(MaterialApp(theme: buildAppTheme(), builder: secureAssetsBuilder, home: const Scaffold(body: Text('oda'))));
    unawaited(showRoomPkSetup(t.element(find.text('oda')), roomId: 'r1', seatCount: 9));
    await _steps(t, 10, 100);
    await t.ensureVisible(find.text('PK MODUNU AÇ'));
    await _steps(t, 3, 100);
    expect(find.text('PK MODUNU AÇ').hitTestable(), findsOneWidget);
    expect(over.where((s) => s.contains('bottom')), isEmpty);
  });

  testWidgets('ilişki kartı ve yakınlık paneli dar ekranda / büyük yazıda taşmaz', (t) async {
    _phone(t, const Size(320, 640), text: 1.3);
    final over = _overflows();
    Api.client = MockClient((rq) async => rq.url.path == '/api/cp/with/u2'
        ? _json({'level': 12, 'exp': '1234567', 'levelStartExp': '1000000', 'nextLevelExp': '2500000', 'maxed': false, 'relation': 'friend', 'request': null})
        : _json({}));
    await t.pumpWidget(MaterialApp(
      theme: buildAppTheme(),
      builder: secureAssetsBuilder,
      home: const Scaffold(
        body: Column(children: [
          SizedBox(width: 101, child: RelCard(kind: 'friend', item: {'user': {'id': 'u2', 'displayName': 'Ayşegül Nur'}, 'level': 12, 'days': 365})),
          Padding(padding: EdgeInsets.symmetric(horizontal: 16), child: CpPanel(userId: 'u2', displayName: 'Ayşegül Nur')),
        ]),
      ),
    ));
    await _steps(t, 6, 100);
    expect(find.textContaining('Yakınlık'), findsOneWidget);
    expect(over, isEmpty);
  });

  testWidgets('açılamayan görsel seçilince söylenir', (t) async {
    _phone(t, const Size(400, 800));
    await t.pumpWidget(MaterialApp(theme: buildAppTheme(), home: const Scaffold(body: Text('x'))));
    await t.runAsync(() => cropImage(t.element(find.text('x')), Uint8List.fromList(List.filled(64, 7)), const CropSpec(1, 100, title: 'Kırp')));
    await t.pump();
    expect(find.text('Bu görsel açılamadı. Başka bir görsel seç.'), findsOneWidget);
    await t.pump(const Duration(seconds: 7));
  });

  // Çevrilen düğme yazıları Türkçesinden uzun olabiliyor: tek satırda ve düğmenin içinde kalmalı.
  for (final lang in ['de', 'en', 'ru', 'pt']) {
    testWidgets('dar ekran, $lang: koruyucu ödemesi ve ilişki seçimi kesilmez', (t) async {
      _phone(t, const Size(320, 568));
      L10n.lang.value = lang;
      addTearDown(() => L10n.lang.value = 'tr');
      final over = _overflows();
      Api.client = MockClient((rq) async => _json({}));
      const other = {'id': 'u2', 'displayName': 'Ayşegül Nur'};
      Future<void> show(Widget w) async {
        await t.pumpWidget(MaterialApp(theme: buildAppTheme(), builder: secureAssetsBuilder, home: Scaffold(body: w)));
        await _steps(t, 4, 100);
      }

      await show(const Center(child: GuardianJoinDialog(owner: other, cost: '3000')));
      final button = t.getRect(find.byType(FigButton));
      final label = find.descendant(of: find.byType(FigButton), matching: find.byType(Text));
      expect(t.renderObject<RenderParagraph>(find.descendant(of: label, matching: find.byType(RichText))).size.height, lessThan(button.height), reason: 'tek satır');
      final text = t.getRect(label);
      expect((text.left > button.left, text.right < button.right), (true, true), reason: 'yazı düğmenin içinde');
      await show(const RelationPickSheet(other: other, costs: {'cp': '1000', 'friend': '1000', 'kanka': '1000'}));
      expect(over, isEmpty);
    });
  }

  for (final (width, text) in [(320.0, 1.0), (360.0, 1.3)]) {
    testWidgets('aile sayfası ${width.toInt()} dp, yazı $text: oda kartları taşmaz', (t) async {
      _phone(t, Size(width, 1800), text: text);
      final over = _overflows();
      Api.client = MockClient((rq) async => rq.url.path == '/api/families/f1'
          ? _json({
              'family': {
                'id': 'f1', 'name': 'Yıldızlar', 'level': 2, 'memberCount': 3, 'capacity': 50, 'myRole': 'owner', 'members': [],
                'rooms': [for (final n in ['Gece Sohbeti', 'Şarkı Odası']) {'id': n, 'name': n, 'roomType': 'audio', 'online': 5}],
              },
            })
          : _json({}));
      await t.pumpWidget(MaterialApp(theme: buildAppTheme(), builder: secureAssetsBuilder, home: const FamilyPage(familyId: 'f1')));
      await _steps(t, 6, 100);
      expect(find.text('Şarkı Odası'), findsOneWidget);
      await t.pump(const Duration(seconds: 7)); // ödül balonunun süresi
      expect(over, isEmpty);
    });
  }

  test('toplu şarkı ekleme: sınır dolunca durur (uygulamanın dili ne olursa olsun)', () async {
    SharedPreferences.setMockInitialValues({});
    final dir = Directory.systemTemp.createTempSync('toplu');
    addTearDown(() => dir.deleteSync(recursive: true));
    var uploads = 0;
    Api.client = MockClient((rq) async {
      if (!rq.url.path.endsWith('/music/upload')) return _json({'track': null});
      uploads++;
      return _json({'message': 'You can have at most 5 uploaded tracks at a time. Try again when one finishes.'}, 409);
    });
    final r = await LocalMusic.instance.addTracksToRoom('r1', [
      for (var i = 0; i < 8; i++)
        LocalTrack(path: (File('${dir.path}/$i.mp3')..writeAsBytesSync(List.filled(2000, i))).path, title: 's$i', artist: '', durationMs: 60000, sizeBytes: 2000),
    ]);
    expect((uploads, r.added), (1, 0));
    expect(r.error, startsWith('You can have at most 5'));
  });

  test('25 MB üstü şarkılar sessizce atlanmaz', () async {
    SharedPreferences.setMockInitialValues({});
    LocalMusic.instance.tracks.value = [];
    final big = <String>[];
    DeviceAudio song(String n, int mb) => DeviceAudio(path: '/yok/$n.mp3', title: n, artist: '', durationMs: 1000, size: mb * 1024 * 1024, ext: 'mp3');
    expect(await LocalMusic.instance.addDevice([song('küçük', 3), song('büyük', 40)], tooBig: big), 1);
    expect(big, ['büyük']);
    LocalMusic.instance.tracks.value = [];
  });

  testWidgets('müzik listesi: sıradaki şarkının dosyası silinmişse liste durmaz, sonrakine geçer', (t) async {
    SharedPreferences.setMockInitialValues({});
    final dir = Directory.systemTemp.createTempSync('trl_liste');
    addTearDown(() => dir.deleteSync(recursive: true));
    LocalTrack song(String n, {bool exists = true}) {
      final f = File('${dir.path}/$n.mp3');
      if (exists) f.writeAsBytesSync(List.filled(2000, 1));
      return LocalTrack(path: f.path, title: n, artist: '', durationMs: 60000, sizeBytes: 2000);
    }

    // Çalar bu ortamda yok: çağrılar boş yanıtlanır.
    for (final ch in ['com.ryanheise.just_audio.methods', 'com.ryanheise.audio_session']) {
      t.binding.defaultBinaryMessenger.setMockMethodCallHandler(MethodChannel(ch), (_) async => <String, dynamic>{});
      addTearDown(() => t.binding.defaultBinaryMessenger.setMockMethodCallHandler(MethodChannel(ch), null));
    }
    final a = song('bir'), b = song('iki', exists: false), c = song('üç');
    final played = <String>[];
    Api.client = MockClient((rq) async {
      if (rq.url.path.endsWith('/music/reuse')) return _json({'track': {'id': 'id-${(jsonDecode(rq.body) as Map)['title']}'}});
      if (rq.url.path.endsWith('/music/play')) played.add((jsonDecode(rq.body) as Map)['trackId'].toString());
      return _json({});
    });
    await t.runAsync(() async {
      LocalMusic.instance.tracks.value = [a, b, c];
      final ms = MusicService.instance;
      ms.bind('r1');
      RoomPlaylist.instance.bind('r1');
      await RoomPlaylist.instance.playTrack(a);
      expect(played, ['id-bir']);
      ms.state.value = {'status': 'playing', 'track': {'id': 'id-bir'}};
      ms.state.value = {'status': 'stopped', 'track': null}; // şarkı bitti
      for (var i = 0; i < 40 && played.length < 2; i++) {
        await Future<void>.delayed(const Duration(milliseconds: 100));
      }
    });
    expect(played, ['id-bir', 'id-üç']);
    expect(RoomPlaylist.instance.currentPath.value, c.path);
    RoomPlaylist.instance.bind(null);
    MusicService.instance.unbind();
    LocalMusic.instance.tracks.value = [];
    await t.pump(const Duration(seconds: 30));
  });

  test('izin yönlendirmesi: Android tarafı bu iki çağrıyı tanır', () {
    final kt = File('android/app/src/main/kotlin/com/trlive/tr_live/MainActivity.kt').readAsStringSync();
    final dart = File('lib/services/app_permission.dart').readAsStringSync();
    for (final m in RegExp(r"invokeMethod<\w+>\('(\w+)'").allMatches(dart)) {
      expect(kt, contains('"${m.group(1)}" ->'), reason: m.group(1));
    }
  });
}
