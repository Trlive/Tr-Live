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
          return {'running': true, 'framesIn': 7, 'framesProcessed': 3, 'maxUs': 120, 'avgUs': 80.5};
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
}
