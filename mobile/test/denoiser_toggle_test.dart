import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/services/denoiser.dart';
import 'package:tr_live/services/headset_audio.dart';
import 'package:tr_live/services/music_service.dart';
import 'package:trlive_voice/trlive_voice.dart';

/// Tek "Gürültü engelleme: AÇIK / KAPALI" anahtarı (yalnız yapay zekâ; WebRTC NS her zaman açık): iki gürültü
/// bastırıcı üst üste çalışmamalı, geçiş mikrofonu yeniden başlatmamalı (yalnız çalışma anı ayarları), akıllı müzik
/// koruma yapay zekâ açıkken kendiliğinden çalışmalı ve sızıntı kuralına uymalı. Sunucu bayrağı yoktur.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  SharedPreferences.setMockInitialValues({});

  const ch = MethodChannel('test/trlive_voice_toggle');
  final calls = <MethodCall>[];

  Future<void> settle() async {
    for (var i = 0; i < 6; i++) {
      await Future<void>.delayed(Duration.zero);
    }
  }

  List<Object?> argsOf(String method, String key) =>
      [for (final c in calls) if (c.method == method) (c.arguments as Map)[key]];

  setUpAll(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(ch, (c) async {
      calls.add(c);
      switch (c.method) {
        case 'start':
          return {'ok': true};
        case 'stats':
          return {'running': true, 'framesIn': 0};
        case 'setPlatformNs':
          final on = (c.arguments as Map)['enabled'] == true;
          return {
            'ok': true,
            'supported': true,
            'applied': true,
            'ns': {'available': true, 'requested': on, 'active': on},
          };
        default:
          return true;
      }
    });
    Denoiser.channel = MethodChannelVoiceEngine(ch);
  });

  tearDownAll(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(ch, null);
  });

  setUp(calls.clear);

  test('müzik sızıntısı: yalnız müzik çalıyor + sesi açık + kulaklık yok', () {
    expect(Denoiser.musicBleeds(playing: true, muted: false, volume: 1, headset: false), isTrue);
    expect(Denoiser.musicBleeds(playing: false, muted: false, volume: 1, headset: false), isFalse);
    expect(Denoiser.musicBleeds(playing: true, muted: true, volume: 1, headset: false), isFalse);
    expect(Denoiser.musicBleeds(playing: true, muted: false, volume: 0, headset: false), isFalse);
    expect(Denoiser.musicBleeds(playing: true, muted: false, volume: 1, headset: true), isFalse);
  });

  test('KAPALI: yapay zekâ başlamaz, zincire dokunulmaz (WebRTC NS ve yerleşik NS olduğu gibi açık)', () async {
    final applied = <bool>[];
    await Denoiser.roomStarted(
      applyProcessing: (ai) async {
        applied.add(ai);
        return true;
      },
      profileAllows: false,
    );
    await settle();
    expect(calls.where((c) => c.method == 'start'), isEmpty, reason: 'KAPALI iken RNNoise başlatılmamalı');
    expect(applied, isEmpty, reason: 'v2.163.6 zinciri: çalışma anı ayarı değiştirilmez');
    expect(argsOf('setPlatformNs', 'enabled'), isEmpty, reason: 'yerleşik NS\'ye dokunulmaz');
    expect(Denoiser.webRtcNsReplaced, isFalse);
    await Denoiser.roomStopped();
    await settle();
  });

  test('AÇIK → KAPALI: yapay zekâ doğrulanana kadar WebRTC NS; KAPALI anında motor durur, WebRTC NS geri gelir', () async {
    final applied = <bool>[];
    await Denoiser.roomStarted(
      applyProcessing: (ai) async {
        applied.add(ai);
        return true;
      },
      profileAllows: true,
    );
    await settle();
    // Motor NS kapalı başlar (kanca doğrulanana kadar WebRTC'nin kendi NS'si çalışır; iki NS üst üste binmez).
    final start = calls.firstWhere((c) => c.method == 'start');
    expect((start.arguments as Map)['enabled'], isFalse);
    expect(Denoiser.state, AiNoiseState.verifying);
    expect(argsOf('setPlatformNs', 'enabled').last, isTrue);
    expect(applied.last, isFalse);

    calls.clear();
    applied.clear();
    await Denoiser.profileChanged(profileAllows: false);
    await Denoiser.applyNow();
    await settle();
    expect(calls.any((c) => c.method == 'stop'), isTrue, reason: 'RNNoise bırakılmalı');
    expect(Denoiser.state, AiNoiseState.off);
    expect(argsOf('setPlatformNs', 'enabled'), isNotEmpty);
    expect(argsOf('setPlatformNs', 'enabled').every((v) => v == true), isTrue, reason: 'standart NS geri açılır');
    expect(applied, isNotEmpty);
    expect(applied.every((ai) => ai == false), isTrue, reason: 'WebRTC NS açık (yapay zekâ yok)');
    expect(Denoiser.webRtcNsReplaced, isFalse);
    await Denoiser.roomStopped();
    await settle();
  });

  test('durum satırı: oda yokken gösterilmez; KAPALI -> kapalı; AÇIK doğrulanırken -> başlatılıyor', () async {
    expect(Denoiser.status.value, isNull);
    await Denoiser.roomStarted(applyProcessing: (_) async => true, profileAllows: false);
    await settle();
    expect(Denoiser.status.value, NsStatus.off);
    await Denoiser.profileChanged(profileAllows: true);
    await settle();
    expect(Denoiser.state, AiNoiseState.verifying);
    expect(Denoiser.status.value, NsStatus.aiStarting);
    expect(Denoiser.statusText(NsStatus.aiStarting), contains('standart gürültü engelleme açık'));
    await Denoiser.profileChanged(profileAllows: false);
    await settle();
    expect(Denoiser.status.value, NsStatus.off);
    await Denoiser.roomStopped();
    await settle();
    expect(Denoiser.status.value, isNull);
  });

  test('durum metinleri: yedek motor açıkça yazılır', () {
    for (final st in NsStatus.values) {
      final t = Denoiser.statusText(st);
      expect(t, startsWith('Durum: '));
      if (st == NsStatus.webRtcFallback || st == NsStatus.unsupportedFormat || st == NsStatus.devicePerformance) {
        expect(t, contains('(WebRTC)'));
      }
    }
  });

  test('akıllı müzik koruma: KAPALI iken yok; AÇIK iken kendiliğinden açık; sızıntı bildirilir', () async {
    MusicService.instance.state.value = {'status': 'playing'};
    HeadsetAudio.instance.connected.value = false;
    addTearDown(() {
      MusicService.instance.state.value = null;
      HeadsetAudio.instance.connected.value = false;
    });

    await Denoiser.roomStarted(applyProcessing: (_) async => true, profileAllows: false);
    await settle();
    expect(Denoiser.musicWanted, isFalse);
    expect(argsOf('setMusicMode', 'mode'), isEmpty, reason: 'KAPALI: yerel motora çağrı yok');
    expect(argsOf('setMusicBleed', 'on'), isEmpty);

    await Denoiser.profileChanged(profileAllows: true);
    await settle();
    expect(Denoiser.musicWanted, isTrue);
    expect(argsOf('setMusicMode', 'mode').last, 1);
    expect(argsOf('setMusicBleed', 'on').last, isTrue, reason: 'hoparlörden müzik mikrofona sızar');

    HeadsetAudio.instance.connected.value = true; // kulaklıkta sızıntı yok
    await settle();
    expect(argsOf('setMusicBleed', 'on').last, isFalse);

    await Denoiser.profileChanged(profileAllows: false); // KAPALI: koruma da kapalı
    await settle();
    expect(argsOf('setMusicMode', 'mode').last, 0);

    await Denoiser.roomStopped();
    await settle();
    expect(Denoiser.musicWanted, isFalse);
  });
}
