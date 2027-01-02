import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/screens/room_screen.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/services/app_visibility.dart';
import 'package:tr_live/services/denoiser.dart';
import 'package:tr_live/services/room_audio.dart';
import 'package:trlive_voice/trlive_voice.dart';

/// Oda sesi kapalıyken hiçbir ses sızmaz; başka uygulamadan dönünce görüşme oturumu ve gürültü engelleme yerine gelir.
/// (Yankının gerçekten bittiği yalnız telefonda duyulur; burada onarım adımlarının ne zaman çalıştığı denetlenir.)
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  const voice = MethodChannel('test/oda_sesi');
  final calls = <MethodCall>[];
  final session = <String>[];
  var held = true; // telefon görüşme kipinde mi
  var frames = 0;
  var startOk = true;
  var slow = false;
  Object? aec;

  List<Object?> mutes() => [for (final c in calls) if (c.method == 'setOutputMute') (c.arguments as Map)['on']];
  int count(String m) => calls.where((c) => c.method == m).length;

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    calls.clear();
    session.clear();
    held = true;
    frames = 0;
    startOk = true;
    slow = false;
    aec = {'available': true, 'requested': true, 'active': true};
    AppVisibility.foreground.value = true;
    messenger.setMockMethodCallHandler(voice, (c) async {
      calls.add(c);
      switch (c.method) {
        case 'start':
          return {'ok': startOk, 'reason': startOk ? null : 'controller'};
        case 'stats':
          frames += 100;
          return {'running': true, 'framesIn': frames, 'framesProcessed': frames, 'autoDisabled': slow};
        case 'platformAudio':
          return {'ok': true, 'aec': aec};
        case 'setPlatformNs':
          return {'ok': true, 'supported': true, 'applied': true};
        default:
          return true;
      }
    });
    RoomAudio.voice = MethodChannelVoiceEngine(voice);
    Denoiser.channel = MethodChannelVoiceEngine(voice);
    RoomAudio.callModeHeld = () async => held;
    RoomAudio.onCallStep = session.add;
    Denoiser.debugReset();
    for (final n in ['com.ryanheise.audio_session', 'com.ryanheise.android_audio_manager', 'trlive/device']) {
      messenger.setMockMethodCallHandler(MethodChannel(n), (c) async {
        return switch (c.method) { 'requestAudioFocus' => true, 'headsetConnected' => false, _ => null };
      });
    }
    RoomAudio.debugReset();
  });

  group('oda sesi kapalı', () {
    test('çalma çıkışı kökten kapanır; açınca ve son odadan çıkınca geri açılır', () async {
      await RoomAudio.enter();
      expect(mutes(), isEmpty, reason: 'ses açıkken yerele boşuna çağrı gitmez');
      await RoomAudio.muteOutput(true);
      await RoomAudio.muteOutput(true); // yeniden bağlanma: altyapı yeni kurulmuş olabilir, istek yinelenir
      await RoomAudio.muteOutput(false);
      expect(mutes(), [true, true, false]);
      await RoomAudio.muteOutput(true);
      await RoomAudio.leave();
      expect(mutes().last, isFalse, reason: 'bir sonraki oda sessiz başlamasın');
    });

    test('oda değiştirirken eski odanın kapanması yeni odanın susturmasını kaldırmaz', () async {
      await RoomAudio.enter();
      await RoomAudio.enter();
      await RoomAudio.muteOutput(true);
      await RoomAudio.leave();
      expect(mutes(), [true]);
      await RoomAudio.leave();
      expect(mutes(), [true, false]);
    });
  });

  group('başka uygulamadan dönüş: ses oturumu', () {
    test('telefon hâlâ görüşme kipindeyse oturuma dokunulmaz (ses kesilmez)', () async {
      await RoomAudio.enter();
      session.clear();
      expect(await RoomAudio.resume(), isFalse);
      expect(session, isEmpty);
      await RoomAudio.leave();
    });

    test('kip bozulduysa oturum kapatılıp yeniden açılır (açık oturumu yeniden istemek etkisizdir)', () async {
      await RoomAudio.enter();
      session.clear();
      held = false;
      expect(await RoomAudio.resume(), isTrue);
      expect(session, ['kapat', 'aç']);
      await RoomAudio.leave();
    });

    test('odada değilken hiçbir şey yapılmaz', () async {
      expect(await RoomAudio.resume(), isFalse);
      expect(session, isEmpty);
    });

    test('yankı giderici: istendiği hâlde çalışmıyorsa düşmüş sayılır; bilinmiyorsa sayılmaz', () async {
      expect(await RoomAudio.echoCancellerLost(), isFalse);
      aec = {'available': true, 'requested': true, 'active': false};
      expect(await RoomAudio.echoCancellerLost(), isTrue);
      aec = {'available': false, 'requested': true, 'active': false}; // telefonda yok: yazılım giderici çalışır
      expect(await RoomAudio.echoCancellerLost(), isFalse);
      aec = null;
      expect(await RoomAudio.echoCancellerLost(), isFalse);
    });
  });

  group('başka uygulamadan dönüş: gürültü engelleme', () {
    Future<void> settle(WidgetTester t, [int seconds = 0]) async {
      for (var i = 0; i < 8; i++) {
        await t.pump();
      }
      for (var i = 0; i < seconds; i++) {
        await t.pump(const Duration(seconds: 1));
        await t.pump();
      }
    }

    testWidgets('anahtar AÇIK, yapay zekâ düşmüş: dönüşte yeniden çalışır', (t) async {
      startOk = false;
      await Denoiser.roomStarted(applyProcessing: (_) async => true, profileAllows: true);
      await settle(t);
      expect(Denoiser.state, AiNoiseState.fallback);
      startOk = true;
      await Denoiser.appResumed();
      await settle(t, 3);
      expect(Denoiser.state, AiNoiseState.active);
      expect(Denoiser.status.value, NsStatus.aiActive);
      await Denoiser.roomStopped();
      await settle(t, 5);
    });

    testWidgets('dönüş beklenmeden de kendiliğinden denenir; en çok üç kez', (t) async {
      startOk = false;
      await Denoiser.roomStarted(applyProcessing: (_) async => true, profileAllows: true);
      await settle(t);
      expect(count('start'), 1);
      await settle(t, 300);
      expect(count('start'), 1 + Denoiser.retryAfter.length);
      await Denoiser.roomStopped();
      await settle(t, 5);
    });

    testWidgets('arkadayken "yetişemedi" cihazın gücü sayılmaz: iki kez olsa da dönüşte yeniden çalışır', (t) async {
      await Denoiser.roomStarted(applyProcessing: (_) async => true, profileAllows: true);
      await settle(t, 3);
      expect(Denoiser.state, AiNoiseState.active);
      for (var i = 0; i < 3; i++) {
        AppVisibility.foreground.value = false;
        slow = true;
        await settle(t, 6);
        expect(Denoiser.state, AiNoiseState.fallback);
        final tries = count('start');
        await settle(t, 90);
        expect(count('start'), tries, reason: 'arkadayken yeniden denenmez');
        AppVisibility.foreground.value = true;
        slow = false;
        await Denoiser.appResumed();
        await settle(t, 3);
        expect(Denoiser.status.value, NsStatus.aiActive);
      }
      await Denoiser.roomStopped();
      await settle(t, 5);
    });

    testWidgets('anahtar KAPALI iken dönüşte ses zincirine dokunulmaz', (t) async {
      await Denoiser.roomStarted(applyProcessing: (_) async => true, profileAllows: false);
      await Denoiser.appResumed();
      await settle(t, 70);
      expect(calls, isEmpty);
      await Denoiser.roomStopped();
      await settle(t);
    });
  });

  testWidgets('oda ekranı: dönüşte oturum onarılır; bildirim perdesinden dönüşte dokunulmaz', (t) async {
    Api.client = MockClient((r) async {
      http.Response j(Object o) => http.Response(jsonEncode(o), 200, headers: {'content-type': 'application/json'});
      final p = r.url.path;
      if (p.endsWith('/livekit-token')) return j({'url': 'ws://127.0.0.1:9', 'token': 'x'});
      if (p.endsWith('/join')) {
        return j({
          'room': {'id': 'r1', 'name': 'Oda', 'type': 'audio', 'seatCount': 8, 'ownerId': 'o1'},
          'me': {'role': 'user'},
        });
      }
      if (p.endsWith('/members')) return j({'members': [], 'seats': []});
      return j({});
    });
    Future<void> run(int ms) async {
      for (var i = 0; i < ms ~/ 250; i++) {
        await t.pump(const Duration(milliseconds: 250));
        await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 2)));
      }
    }

    final onError = FlutterError.onError;
    FlutterError.onError = (_) {}; // çıplak deneme ekranındaki yerleşim uyarıları konu dışı
    await t.pumpWidget(const MaterialApp(home: RoomScreen(roomId: 'r1')));
    await run(3000);
    expect(RoomAudio.inRoom, isTrue);
    held = false;
    session.clear();
    // Bildirim perdesi: yalnız "inactive"
    t.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    t.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await run(1000);
    expect(session, isEmpty);
    // Başka uygulama
    for (final s in [AppLifecycleState.inactive, AppLifecycleState.hidden, AppLifecycleState.paused, AppLifecycleState.hidden, AppLifecycleState.inactive, AppLifecycleState.resumed]) {
      t.binding.handleAppLifecycleStateChanged(s);
    }
    await run(1000);
    expect(session, ['kapat', 'aç']);
    await t.pumpWidget(const MaterialApp(home: SizedBox()));
    await run(25000);
    FlutterError.onError = onError;
    t.takeException();
    expect(RoomAudio.inRoom, isFalse);
  });
}
