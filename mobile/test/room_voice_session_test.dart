import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:livekit_client/livekit_client.dart' as lk;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/screens/room_screen.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/services/media_cache.dart';
import 'package:tr_live/services/room_audio.dart';

/// Oda ses oturumu: odaya girince bir kez alınır, süren odada kapanmaz, çıkınca kesin bırakılır.
/// (Oturumun Android'deki gerçek etkisi yalnız telefonda ölçülür; burada sahiplik ve sayım denetlenir.)
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  var tokens = 0;
  Completer<void>? tokenGate;

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    tokens = 0;
    tokenGate = null;
    for (final n in ['com.ryanheise.audio_session', 'com.ryanheise.android_audio_manager', 'trlive/device']) {
      messenger.setMockMethodCallHandler(MethodChannel(n), (c) async => switch (c.method) { 'requestAudioFocus' => true, 'headsetConnected' => false, _ => null });
    }
    Api.client = MockClient((r) async {
      http.Response j(Object o) => http.Response(jsonEncode(o), 200, headers: {'content-type': 'application/json'});
      final p = r.url.path;
      if (p.endsWith('/livekit-token')) {
        tokens++;
        await tokenGate?.future;
        return j({'url': 'ws://127.0.0.1:9', 'token': 'x'}); // ses sunucusuna bağlanılamaz: her deneme başarısız
      }
      if (p.endsWith('/join')) {
        return j({
          'room': {'id': 'r1', 'name': 'Oda', 'type': 'audio', 'seatCount': 8, 'ownerId': 'o1'},
          'me': {'role': 'user'},
        });
      }
      if (p.endsWith('/members')) return j({'members': [], 'seats': []});
      return j({});
    });
  });

  Future<void> run(WidgetTester t, int ms) async {
    for (var i = 0; i < ms ~/ 250; i++) {
      await t.pump(const Duration(milliseconds: 250));
      await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 2)));
    }
  }

  bool ours() => lk.AudioManager.instance.managementMode == lk.AudioSessionManagementMode.manual;  // ignore: experimental_member_use

  test('iki oda üst üste: eski oda kapanınca yeni odanın oturumu sürer', () async {
    await RoomAudio.enter();
    await RoomAudio.enter(); // oda değiştirirken yenisi, eskisi kapanmadan açılır
    expect(ours(), isTrue, reason: 'oturumu LiveKit değil uygulama yönetir');
    await RoomAudio.leave();
    expect((RoomAudio.inRoom, RoomAudio.voicePath.value), (true, true));
    await RoomAudio.leave();
    expect((RoomAudio.inRoom, RoomAudio.voicePath.value), (false, false));
  });

  test('çıkış sürerken yeni odaya girilirse oturum açık kalır', () async {
    await RoomAudio.enter();
    final leaving = RoomAudio.leave();
    final entering = RoomAudio.enter();
    await Future.wait([leaving, entering]);
    expect((RoomAudio.inRoom, RoomAudio.voicePath.value), (true, true));
    await RoomAudio.leave();
    expect(RoomAudio.voicePath.value, isFalse);
  });

  testWidgets('ses bağlantısı defalarca denense de odadan çıkınca oturum bırakılır', (t) async {
    final onError = FlutterError.onError;
    FlutterError.onError = (_) {}; // çıplak deneme ekranındaki yerleşim uyarıları konu dışı
    await t.pumpWidget(const MaterialApp(home: RoomScreen(roomId: 'r1')));
    await run(t, 15000);
    expect(tokens, greaterThan(2), reason: 'yeniden denemeler çalıştı');
    expect(RoomAudio.inRoom, isTrue);
    await t.pumpWidget(const MaterialApp(home: SizedBox()));
    await run(t, 25000);
    FlutterError.onError = onError;
    t.takeException();
    expect(RoomAudio.inRoom, isFalse);
    expect(RoomAudio.voicePath.value, isFalse);
    expect(MediaCache.roomActive(), isFalse, reason: 'indirmeler yeniden tam hızda');
  });

  testWidgets('bağlantı anahtarı odadan çıktıktan sonra gelirse ses oturumu açılmaz', (t) async {
    final onError = FlutterError.onError;
    FlutterError.onError = (_) {};
    tokenGate = Completer<void>();
    await t.pumpWidget(const MaterialApp(home: RoomScreen(roomId: 'r1')));
    await run(t, 1000);
    expect(tokens, 1);
    await t.pumpWidget(const MaterialApp(home: SizedBox()));
    await run(t, 250);
    tokenGate!.complete();
    await run(t, 25000);
    FlutterError.onError = onError;
    t.takeException();
    expect((tokens, RoomAudio.inRoom, RoomAudio.voicePath.value), (1, false, false));
  });
}
