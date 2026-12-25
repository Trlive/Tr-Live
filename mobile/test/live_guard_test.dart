import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/services/live_guard.dart';
import 'package:trlive_voice/trlive_voice.dart';

/// Canlı yayın denetimi: küçük kare kendi eklentimizden istenir (yayını durduran flutter_webrtc captureFrame'inden değil).
/// Karenin yerel tarafı: yerel/trlive_voice/native/tests/jni/FrameGrabberTest.java
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  const ch = MethodChannel('test/trlive_voice_frames');
  final calls = <MethodCall>[];
  Object? answer;
  setUp(() {
    calls.clear();
    LiveGuard.frames = MethodChannelVoiceEngine(ch);
    messenger.setMockMethodCallHandler(ch, (c) async {
      calls.add(c);
      return answer is Future ? await (answer as Future) : answer;
    });
  });

  test('kamera izinden 224 px kare istenir; iz yoksa hiç istenmez', () async {
    answer = Uint8List.fromList([1, 2, 3]);
    expect(await LiveGuard.smallFrame('iz-1'), [1, 2, 3]);
    expect(calls.single.method, 'grabFrame');
    expect(calls.single.arguments, {'track': 'iz-1', 'width': 224});
    expect(await LiveGuard.smallFrame(null), isNull);
    expect(await LiveGuard.smallFrame(''), isNull);
    expect(calls.length, 1);
  });

  testWidgets('kare hiç gelmezse 5 sn sonra o tur atlanır (denetim durmaz)', (t) async {
    answer = Completer<void>().future;
    Object? got = 'bekliyor';
    unawaited(LiveGuard.smallFrame('iz-1').then((v) => got = v));
    await t.pump(const Duration(milliseconds: 4900));
    expect(got, 'bekliyor');
    await t.pump(const Duration(milliseconds: 200));
    expect(got, isNull);
  });
}
