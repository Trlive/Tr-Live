import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:trlive_voice/trlive_voice.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const ch = MethodChannel('trlive/voice');
  final calls = <MethodCall>[];

  setUp(() {
    calls.clear();
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(ch, (call) async {
      calls.add(call);
      switch (call.method) {
        case 'available':
          return {'library': true, 'controller': false, 'running': false};
        case 'start':
          return {'ok': false, 'reason': 'controller'};
        case 'setEnabled':
          return false;
        case 'stop':
          return true;
        case 'stats':
          return {
            'running': true, 'framesIn': 7, 'framesProcessed': 3, 'maxUs': 120, 'avgUs': 80.5, //
            'musicMode': 1, 'musicBleed': false, 'scene': 2, 'musicFloor': 0.5, 'meanGain': 0.42, 'framesMusic': 90,
          };
        case 'setMusicMode':
        case 'setMusicBleed':
          return true;
        case 'setPlatformNs':
          return {
            'ok': true, 'supported': true, 'applied': true, //
            'ns': {'available': true, 'requested': false, 'active': false},
          };
        case 'platformAudio':
          return {
            'ok': true,
            'aec': {'available': true, 'requested': true, 'active': true},
            'ns': {'available': true, 'requested': false, 'active': null},
          };
      }
      return null;
    });
  });

  tearDown(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(ch, null);
  });

  test('available: kütüphane VE WebRTC denetleyicisi birlikte gerekir', () async {
    expect(await MethodChannelVoiceEngine().isAvailable(), isFalse);
  });

  test('start: argümanlar yerel köprünün beklediği adlarla gider, hata nedeni döner', () async {
    final r = await MethodChannelVoiceEngine().start(model: 'little', budgetUs: 7000, overrunLimit: 20, enabled: false);
    expect(r.ok, isFalse);
    expect(r.reason, 'controller');
    expect(calls.single.arguments, {'model': 'little', 'budgetUs': 7000, 'limit': 20, 'enabled': false});
  });

  test('stats eşlemesi', () async {
    final s = await MethodChannelVoiceEngine().stats();
    expect(s.running, isTrue);
    expect(s.framesIn, 7);
    expect(s.framesProcessed, 3);
    expect(s.maxUs, 120);
    expect(s.avgUs, 80.5);
  });

  test('setEnabled ve stop', () async {
    expect(await MethodChannelVoiceEngine().setEnabled(true), isFalse);
    await MethodChannelVoiceEngine().stop();
    expect(calls.map((c) => c.method), ['setEnabled', 'stop']);
    expect(calls.first.arguments, {'enabled': true});
  });

  test('stats: müzik koruma ve sahne alanları', () async {
    final s = await MethodChannelVoiceEngine().stats();
    expect(s.musicMode, 1);
    expect(s.musicBleed, isFalse);
    expect(s.scene, 2);
    expect(s.sceneName, 'müzik');
    expect(s.musicFloor, 0.5);
    expect(s.meanGain, 0.42);
    expect(s.framesMusic, 90);
  });

  test('stats: eski yerel köprü (müzik alanları yok) -> sahne kapalı, koruma 0', () {
    final s = VoiceEngineStats.fromMap({'running': true, 'framesIn': 1});
    expect(s.scene, -1);
    expect(s.sceneName, 'kapalı');
    expect(s.musicMode, 0);
    expect(s.musicFloor, 0);
  });

  test('setMusicMode / setMusicBleed: argüman adları', () async {
    final ch = MethodChannelVoiceEngine();
    expect(await ch.setMusicMode(true), isTrue);
    expect(await ch.setMusicMode(false), isTrue);
    expect(await ch.setMusicBleed(true), isTrue);
    expect(calls.map((c) => c.arguments).toList(), [
      {'mode': 1},
      {'mode': 0},
      {'on': true},
    ]);
  });

  test('setPlatformNs: telefonun yerleşik NS isteği ve sonucu', () async {
    final r = await MethodChannelVoiceEngine().setPlatformNs(false);
    expect(calls.single.method, 'setPlatformNs');
    expect(calls.single.arguments, {'enabled': false});
    expect(r.ok, isTrue);
    expect(r.supported, isTrue);
    expect(r.applied, isTrue);
    expect(r.active, isFalse);
  });

  test('platformAudio: bileşen durumu (bilinmeyen = null)', () async {
    final m = await MethodChannelVoiceEngine().platformAudio();
    expect(m['aec'], {'available': true, 'requested': true, 'active': true});
    expect(m['ns']!['active'], isNull);
    expect(m.containsKey('agc'), isFalse);
  });

  test('PlatformNsResult: WebRTC başlatılmadıysa ok=false, neden adm', () {
    final r = PlatformNsResult.fromMap({'ok': false, 'reason': 'adm'});
    expect(r.ok, isFalse);
    expect(r.reason, 'adm');
    expect(r.applied, isFalse);
    expect(PlatformNsResult.fromMap(null).ok, isFalse);
  });
}
