// Yayın açma ekranının kamera önizlemesi: kapalı izin ve hızlı sekme değişimi.
import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/screens/go_live_screen.dart';
import 'package:tr_live/services/api.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  void life(AppLifecycleState s) => TestWidgetsFlutterBinding.instance.handleAppLifecycleStateChanged(s);
  const screen = MaterialApp(home: GoLiveScreen(initialType: 'video', profiles: {'video': {'layout': 'live'}}));

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    Api.client = MockClient((r) async => http.Response(jsonEncode({}), 200, headers: {'content-type': 'application/json'}));
    life(AppLifecycleState.resumed);
  });

  Future<void> steps(WidgetTester t, int n, [int ms = 50]) async {
    for (var i = 0; i < n; i++) {
      await t.pump(Duration(milliseconds: ms));
      await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 1))); // SDK'nın kapanış adımları gerçek saatle işler
    }
  }

  /// Çıplak deneme ekranındaki yerleşim / görüntü uyarıları konu dışı: yalnız [body]'nin beklentileri sayılır.
  Future<void> quiet(WidgetTester t, Future<void> Function() body) async {
    final old = FlutterError.onError;
    FlutterError.onError = (_) {};
    try {
      await body();
      await t.pumpWidget(const SizedBox());
      await steps(t, 4, 250);
    } finally {
      FlutterError.onError = old;
    }
    t.takeException();
  }

  /// Açılan kameranın SDK'ya dönen karşılığı.
  Map<String, Object> stream(int n) => {
        'streamId': 's$n',
        'audioTracks': <Object>[],
        'videoTracks': [
          {'id': 'v$n', 'label': 'v$n', 'kind': 'video', 'enabled': true, 'settings': {'width': 540, 'height': 960}},
        ],
      };

  testWidgets('kamera izni kalıcı kapalı: bir kez denenir, ayarlardan açılıp dönülünce kendiliğinden yeniden denenir', (t) async {
    var asked = 0;
    var closed = true;
    messenger.setMockMethodCallHandler(const MethodChannel('trlive/device'), (c) async => c.method == 'permissionBlocked' ? closed : null);
    messenger.setMockMethodCallHandler(const MethodChannel('FlutterWebRTC.Method'), (c) async {
      if (c.method != 'getUserMedia') return null;
      asked++;
      if (!closed) return stream(asked);
      // Android: izin penceresi açılır ve kalıcı ret olduğu için hemen kapanır; önce sonuç, sonra pencere odağı gelir.
      life(AppLifecycleState.inactive);
      Timer(const Duration(milliseconds: 60), () => life(AppLifecycleState.resumed));
      await Future<void>.delayed(const Duration(milliseconds: 40));
      throw PlatformException(code: 'getUserMedia', message: 'getUserMedia(): DOMException, NotAllowedError');
    });
    await quiet(t, () async {
      await t.pumpWidget(screen);
      await steps(t, 60);
      expect(asked, 1);
      expect(find.text('Ayarları aç'), findsWidgets);
      await t.tap(find.text('Tamam')); // kural hatırlatması
      await steps(t, 10);
      // Ayarlara gidilip izin açılmadan dönülürse yine denenmez.
      life(AppLifecycleState.inactive);
      life(AppLifecycleState.resumed);
      await steps(t, 20);
      expect(asked, 1);
      // İlk izin penceresi yanıtlanmadan kapatılmış olabilir: elle yeniden denenebilir.
      await t.tap(find.text('Tekrar dene').first);
      await steps(t, 20);
      expect(asked, 2);
      closed = false;
      life(AppLifecycleState.inactive);
      life(AppLifecycleState.resumed);
      await steps(t, 20);
      expect(asked, 3);
    });
  });

  testWidgets('önceki kamera kapanırken görüntülü sekmeye dönülürse önizleme yeniden açılır', (t) async {
    var opened = 0;
    final first = Completer<void>();
    final closing = Completer<void>();
    messenger.setMockMethodCallHandler(const MethodChannel('trlive/device'), (c) async => c.method == 'permissionBlocked' ? false : null);
    messenger.setMockMethodCallHandler(const MethodChannel('FlutterWebRTC.Method'), (c) async {
      if (c.method == 'getUserMedia') {
        final n = ++opened;
        if (n == 1) await first.future;
        return stream(n);
      }
      if (const {'trackDispose', 'trackStop', 'streamDispose'}.contains(c.method)) await closing.future; // kapanması sürer
      return null;
    });
    addTearDown(() {
      if (!first.isCompleted) first.complete();
      if (!closing.isCompleted) closing.complete();
    });
    await quiet(t, () async {
      await t.pumpWidget(screen);
      await steps(t, 2);
      await t.tap(find.text('Tamam')); // kural hatırlatması
      await steps(t, 10);
      await t.tap(find.text('Sesli Yayın'));
      await steps(t, 2);
      first.complete(); // ilk kamera ancak şimdi açıldı: sesli sekmedeyiz, bırakılır
      await steps(t, 4);
      await t.tap(find.text('Canlı Yayın'));
      await steps(t, 2);
      expect(opened, 1);
      closing.complete();
      await steps(t, 20);
      expect(opened, 2);
    });
  });
}
