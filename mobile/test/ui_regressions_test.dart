// Ekranlarda bulunan hataların geri gelmemesi için: kayıt ekranında takılan düğme, bağlantı gelince silinen sohbet geçmişi,
// profil gönderilerinin hepsinin birden inmesi, kısa ekranda ulaşılamayan diller, oyun kapanınca kalkan dikey kilit,
// bildirime dokununca açılmayan sayfa, şifresi sorulmayan oda.
import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:webview_flutter_platform_interface/webview_flutter_platform_interface.dart';
import 'package:tr_live/game_center/gc_launcher.dart';
import 'package:tr_live/game_center/gc_models.dart';
import 'package:tr_live/l10n/l10n.dart';
import 'package:tr_live/screens/feed_screen.dart';
import 'package:tr_live/screens/messages_screen.dart';
import 'package:tr_live/screens/profile_setup_screen.dart';
import 'package:tr_live/screens/room_screen.dart';
import 'package:tr_live/screens/settings_screens.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/services/push_service.dart';
import 'package:tr_live/services/room_dock.dart';
import 'package:tr_live/services/session.dart';
import 'package:tr_live/services/socket_service.dart';
import 'package:tr_live/widgets/app_theme.dart';
import 'package:tr_live/widgets/chat_merge.dart';
import 'support/secure_root.dart';

http.Response _json(Object o, [int c = 200]) => http.Response.bytes(utf8.encode(jsonEncode(o)), c, headers: {'content-type': 'application/json'});

Map<String, dynamic> _msg(int i) =>
    {'id': 'm$i', 'senderId': i.isEven ? 'u1' : 'u2', 'text': 'mesaj no $i', 'createdAt': DateTime.utc(2026, 7, 1).add(Duration(minutes: i)).toIso8601String()};

Map<String, dynamic> _post(int i) => {
      'id': 'p$i', 'text': 'gönderi $i', 'likeCount': 0, 'liked': false, 'commentCount': 0, 'following': false, 'mine': false,
      'createdAt': DateTime.utc(2026, 7, 1).subtract(Duration(minutes: i)).toIso8601String(),
      'user': {'id': 'x$i', 'displayName': 'Kişi $i', 'username': 'kisi$i'},
    };

void _phone(WidgetTester t, Size size) {
  SharedPreferences.setMockInitialValues({});
  t.view.physicalSize = size;
  t.view.devicePixelRatio = 1;
  addTearDown(t.view.reset);
  addTearDown(() => Session.me.value = null);
}

Future<void> _steps(WidgetTester t, int n, [int ms = 50]) async {
  for (var i = 0; i < n; i++) {
    await t.pump(Duration(milliseconds: ms));
  }
}

/// Deneme yazı tipi geniş olduğundan satır taşmaları bu testlerin konusu değil.
void _ignoreOverflow() {
  final old = FlutterError.onError;
  FlutterError.onError = (d) {
    if (!'${d.exception}'.contains('overflowed')) old?.call(d);
  };
  addTearDown(() => FlutterError.onError = old);
}

void main() {
  testWidgets('kayıt bitti ama profil yenilenemedi: ekran kapanır, düğme takılı kalmaz', (t) async {
    _phone(t, const Size(400, 1400));
    Api.client = MockClient((rq) async {
      if (rq.method == 'PATCH') return _json({'user': {'id': 'u1', 'displayName': 'Deniz', 'setupDone': true}});
      return _json({'message': 'Sunucu hatası'}, 502);
    });
    Session.me.value = {'id': 'u1', 'displayName': 'Deniz', 'gender': 'male', 'birthDate': '1995-05-05', 'countryCode': 'TR', 'hasPassword': true, 'setupDone': false, 'coins': '7'};
    await t.pumpWidget(MaterialApp(theme: buildAppTheme(), home: const Scaffold(body: Text('ana sayfa'))));
    unawaited(Navigator.of(t.element(find.text('ana sayfa'))).push(MaterialPageRoute<void>(fullscreenDialog: true, builder: (_) => const ProfileSetupScreen())));
    await t.pumpAndSettle();
    await t.tap(find.text('Devam et'));
    await _steps(t, 30, 100);
    expect(find.byType(ProfileSetupScreen), findsNothing);
    expect(Session.me.value?['setupDone'], isTrue);
    expect(Session.me.value?['coins'], '7', reason: 'yanıtta olmayan alanlar korunur');
    await t.pump(const Duration(seconds: 40));
  });

  group('özel sohbet: bağlantı geri gelince', () {
    test('yüklenmiş eski mesajlar kalır, yeniler eklenir, bekleyenler sonda', () {
      final now = [for (var i = 100; i < 200; i++) _msg(i), {'id': 'local-1', 'pending': true, 'text': 'x'}];
      final page = [for (var i = 153; i < 203; i++) _msg(i)];
      final r = mergeDmHistory(now, page, serverMore: true);
      expect(r.keptOlder, isTrue);
      expect(r.messages.map((m) => m['id']), [for (var i = 100; i < 203; i++) 'm$i', 'local-1']);
    });
    test('arada 50\'den çok mesaj biriktiyse boşluk bırakılmaz', () {
      final r = mergeDmHistory([for (var i = 0; i < 50; i++) _msg(i)], [for (var i = 150; i < 200; i++) _msg(i)], serverMore: true);
      expect(r.keptOlder, isFalse);
      expect(r.messages.first['id'], 'm150');
      expect(r.messages.length, 50);
    });
    test('sohbet silindiyse eskiler geri gelmez; istek sürerken gelen mesaj kaybolmaz', () {
      expect(mergeDmHistory([_msg(1), _msg(2)], [], serverMore: false).messages, isEmpty);
      final r = mergeDmHistory([_msg(1), _msg(2), _msg(3)], [_msg(2)], serverMore: false);
      expect(r.messages.map((m) => m['id']), ['m2', 'm3']);
    });

    testWidgets('eski mesajları okuyan kişi yerinden oynamaz; istek hata verirse mesajlar ekranda kalır', (t) async {
      _phone(t, const Size(400, 800));
      Session.me.value = {'id': 'u1', 'displayName': 'Deniz'};
      var fail = false;
      Api.client = MockClient((rq) async {
        if (rq.url.path == '/api/messages/with/u2' && rq.method == 'GET') {
          if (fail) return _json({'message': 'Sunucu hatası'}, 502);
          final b = rq.url.queryParameters['before'];
          final hi = b == null ? 200 : DateTime.parse(b).difference(DateTime.utc(2026, 7, 1)).inMinutes;
          return _json({'messages': [for (var i = hi - 50; i < hi; i++) if (i >= 0) _msg(i)], 'more': hi > 50});
        }
        return _json({});
      });
      await t.pumpWidget(MaterialApp(theme: buildAppTheme(), builder: secureAssetsBuilder, home: const ChatScreen(peer: {'id': 'u2', 'displayName': 'Ada'})));
      await _steps(t, 3, 100);
      ScrollPosition pos() => t.state<ScrollableState>(find.byType(Scrollable).first).position;
      for (var k = 0; k < 2; k++) {
        pos().jumpTo(50);
        await _steps(t, 3, 100);
      }
      pos().jumpTo(400);
      await _steps(t, 1, 100);
      final before = (pos().pixels, pos().maxScrollExtent);
      SocketService.instance.emitLocal({'type': 'connected'});
      await _steps(t, 3, 100);
      expect((pos().pixels, pos().maxScrollExtent), before);
      fail = true;
      SocketService.instance.emitLocal({'type': 'connected'});
      await _steps(t, 3, 100);
      expect(find.textContaining('mesaj no'), findsWidgets);
      expect(find.text('Sunucu hatası'), findsNothing);
      await t.pumpWidget(const SizedBox());
      await t.pump(const Duration(seconds: 30));
    });
  });

  testWidgets('profildeki gönderiler: kaydırmadan yalnız ilk sayfa iner, sona gelince devamı', (t) async {
    _phone(t, const Size(400, 800));
    Session.me.value = {'id': 'u1', 'displayName': 'Deniz'};
    var pages = 0;
    Api.client = MockClient((rq) async {
      if (rq.url.path != '/api/posts') return _json({});
      final start = pages++ * 20;
      return _json({'posts': [for (var i = start; i < start + 20; i++) _post(i)], 'hasMore': pages < 10});
    });
    final outer = ScrollController();
    addTearDown(outer.dispose);
    await t.pumpWidget(MaterialApp(
      theme: buildAppTheme(),
      builder: secureAssetsBuilder,
      home: Scaffold(body: ListView(controller: outer, children: const [FeedList(userId: 'x', shrink: true)])),
    ));
    await _steps(t, 40);
    expect(pages, 1);
    outer.jumpTo(outer.position.maxScrollExtent);
    await _steps(t, 20);
    expect(pages, 2);
    expect(find.byType(PostCard, skipOffstage: false), findsNWidgets(40));
    await t.pumpWidget(const SizedBox());
    await t.pump(const Duration(seconds: 5));
  });

  testWidgets('dil listesi: kısa ekranda son dile de ulaşılır', (t) async {
    _phone(t, const Size(360, 640));
    _ignoreOverflow();
    Session.me.value = {'id': 'u1', 'displayName': 'Deniz'};
    Api.client = MockClient((rq) async => _json({}));
    Future<void> none() async {}
    await t.pumpWidget(MaterialApp(
      theme: buildAppTheme(),
      builder: secureAssetsBuilder,
      home: SettingsScreen(profile: const {'id': 'u1'}, onChangePassword: none, onLogout: none, onDeleteAccount: none, onNotifyPrefs: none),
    ));
    await _steps(t, 3, 100);
    await t.tap(find.text(tx('Dil')).first);
    await _steps(t, 8, 100);
    final last = find.text(L10n.names[L10n.supported.last]!);
    await t.scrollUntilVisible(last, 80, scrollable: find.byType(Scrollable).last);
    await _steps(t, 3, 100);
    expect(t.getRect(last.last).bottom, lessThanOrEqualTo(640));
    expect(last.hitTestable(), findsWidgets);
    await t.pumpWidget(const SizedBox());
    await t.pump(const Duration(seconds: 2));
  });

  testWidgets('web oyunu kapanınca uygulama dikey kilitli kalır; bağlantı yokken pencere hemen kapanır', (t) async {
    WebViewPlatform.instance = _FakeWebViewPlatform();
    final calls = <String>[];
    t.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, (c) async {
      if (c.method == 'SystemChrome.setPreferredOrientations') calls.add('${c.arguments}');
      return null;
    });
    addTearDown(() => t.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, null));
    final leave = Completer<http.Response>(); // yanıt hiç gelmez
    Api.client = MockClient((r) async => r.url.path.endsWith('/leave') ? leave.future : _json({}));
    late BuildContext ctx;
    await t.pumpWidget(MaterialApp(home: Builder(builder: (c) {
      ctx = c;
      return const Scaffold(body: Text('oda'));
    })));
    final session = GcSession.fromJson({'id': 's1', 'mode': 'solo', 'economy': 'free', 'status': 'playing', 'gameTitle': 'Panel Oyunu'});
    const launch = GcLaunch(kind: 'web', url: 'https://oyun.example/', allowedOrigins: ['https://oyun.example'], orientation: 'portrait', title: 'Panel Oyunu');
    unawaited(openGcLauncher(ctx, session, launch, inRoom: true));
    await _steps(t, 10, 100);
    expect(find.byType(GcLauncherScreen), findsOneWidget);
    await t.tap(find.byIcon(Icons.close));
    await _steps(t, 30, 100);
    expect(find.byType(GcLauncherScreen), findsNothing);
    expect(calls.last, '[DeviceOrientation.portraitUp]');
    await t.pump(const Duration(seconds: 60));
  });

  testWidgets('uygulama bildirimle açıldı: dokunuş, ana sayfa hazır olunca bir kez işlenir', (t) async {
    await t.pumpWidget(const SizedBox());
    final got = <String>[];
    PushService.openTapped('dm', {'userId': 'u9'});
    PushService.onOpen = (k, d) => got.add('$k:${d['userId']}');
    await t.pump();
    expect(got, ['dm:u9']);
    PushService.onOpen = null;
    PushService.onOpen = (k, d) => got.add('ikinci');
    await t.pump();
    expect(got, ['dm:u9']);
    PushService.openTapped('follow', {'userId': 'u3'}); // ana sayfa hazırken hemen
    expect(got.last, 'ikinci');
    PushService.onOpen = null;
  });

  for (final (label, answer) in [('şifre yazılınca girilir', '1234'), ('vazgeçilince oda kapanır', null)]) {
    testWidgets('bildirimden açılan şifreli oda: şifre sorulur, $label', (t) async {
      _phone(t, const Size(400, 860));
      _ignoreOverflow();
      Session.me.value = {'id': 'u1', 'displayName': 'Ben', 'coins': '5'};
      final sent = <Object?>[];
      Api.client = MockClient((rq) async {
        if (rq.url.path == '/api/rooms/r7/join') {
          final pw = (jsonDecode(rq.body) as Map)['password'];
          sent.add(pw);
          if (pw == null) return _json({'message': 'Bu oda şifreli; oda şifresi gerekli.', 'code': 'room_password'}, 403);
          return _json({'room': {'id': 'r7', 'name': 'Kilitli', 'roomType': 'audio', 'seatCount': 8, 'owner': {'id': 'o1', 'displayName': 'Ayşe'}}, 'me': {'role': 'user'}, 'joined': true});
        }
        return _json({});
      });
      RoomDock.open(const RoomRequest(roomId: 'r7', name: 'Kilitli'));
      await t.pumpWidget(MaterialApp(
        theme: buildAppTheme(),
        builder: secureAssetsBuilder,
        home: ValueListenableBuilder<RoomRequest?>(
          valueListenable: RoomDock.request,
          builder: (_, r, child) => r == null ? const Text('ana sayfa') : RoomScreen(key: ValueKey(r.roomId), roomId: r.roomId, initialName: r.name, locked: r.locked, code: r.code),
        ),
      ));
      await _steps(t, 10, 100);
      expect(find.byType(AlertDialog), findsOneWidget, reason: 'şifre sorulmadı');
      if (answer != null) {
        await t.enterText(find.byType(TextField).last, answer);
        await t.tap(find.text(tx('Tamam')));
      } else {
        await t.tap(find.text(tx('Vazgeç')));
      }
      await _steps(t, 10, 100);
      // Sahte sunucu üye listesi vermediği için oda ardından kendiliğinden yeniden katılır (yine şifreyle).
      expect(sent.first, isNull);
      expect(sent.skip(1).toSet(), answer == null ? <Object?>{} : {'1234'});
      expect(RoomDock.isOpen, answer != null);
      RoomDock.close();
      await t.pump();
      await t.pumpWidget(const SizedBox());
      await t.pump(const Duration(seconds: 60));
    });
  }
}

class _FakeWebViewPlatform extends WebViewPlatform {
  @override
  PlatformWebViewController createPlatformWebViewController(PlatformWebViewControllerCreationParams params) => _FakeController(params);
  @override
  PlatformNavigationDelegate createPlatformNavigationDelegate(PlatformNavigationDelegateCreationParams params) => _FakeDelegate(params);
  @override
  PlatformWebViewWidget createPlatformWebViewWidget(PlatformWebViewWidgetCreationParams params) => _FakeWidget(params);
}

class _FakeController extends PlatformWebViewController {
  _FakeController(super.params) : super.implementation();
  @override
  Future<void> setJavaScriptMode(JavaScriptMode javaScriptMode) async {}
  @override
  Future<void> setBackgroundColor(Color color) async {}
  @override
  Future<void> addJavaScriptChannel(JavaScriptChannelParams javaScriptChannelParams) async {}
  @override
  Future<void> removeJavaScriptChannel(String javaScriptChannelName) async {}
  @override
  Future<void> setPlatformNavigationDelegate(PlatformNavigationDelegate handler) async {}
  @override
  Future<void> setOnPlatformPermissionRequest(void Function(PlatformWebViewPermissionRequest request) onPermissionRequest) async {}
  @override
  Future<void> loadRequest(LoadRequestParams params) async {}
  @override
  Future<void> loadHtmlString(String html, {String? baseUrl}) async {}
  @override
  Future<void> runJavaScript(String javaScript) async {}
  @override
  Future<String?> currentUrl() async => 'https://oyun.example/';
}

class _FakeDelegate extends PlatformNavigationDelegate {
  _FakeDelegate(super.params) : super.implementation();
  @override
  Future<void> setOnNavigationRequest(NavigationRequestCallback onNavigationRequest) async {}
  @override
  Future<void> setOnPageFinished(PageEventCallback onPageFinished) async {}
  @override
  Future<void> setOnPageStarted(PageEventCallback onPageStarted) async {}
  @override
  Future<void> setOnProgress(ProgressCallback onProgress) async {}
  @override
  Future<void> setOnWebResourceError(WebResourceErrorCallback onWebResourceError) async {}
  @override
  Future<void> setOnUrlChange(UrlChangeCallback onUrlChange) async {}
}

class _FakeWidget extends PlatformWebViewWidget {
  _FakeWidget(super.params) : super.implementation();
  @override
  Widget build(BuildContext context) => const ColoredBox(color: Colors.green, child: SizedBox.expand());
}
