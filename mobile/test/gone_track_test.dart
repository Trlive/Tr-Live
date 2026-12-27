import 'dart:async';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_webrtc/src/native/media_stream_track_impl.dart';
import 'package:tr_live/services/error_log.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('bırakılmış ize giden komutun hatası bölgeye düşer ve tanınır; başka hata tanınmaz', () async {
    const ch = MethodChannel('FlutterWebRTC.Method');
    final m = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    m.setMockMethodCallHandler(ch, (call) async {
      if (call.method != 'mediaStreamTrackSetEnable') return null;
      throw PlatformException(code: 'error', message: 'MediaStreamTrack has been disposed.');
    });
    addTearDown(() => m.setMockMethodCallHandler(ch, null));
    final seen = <Object>[];
    await runZonedGuarded(() async {
      try {
        MediaStreamTrackNative('t', 't', 'audio', true, 'pc').enabled = false;
      } catch (_) {
        fail('hata çağıran yerde yakalanabiliyor');
      }
      await Future<void>.delayed(const Duration(milliseconds: 50));
    }, (e, _) => seen.add(e));
    expect(seen, hasLength(1));
    expect(ErrorLog.isGoneTrack(seen.single), isTrue);
    expect(ErrorLog.isGoneTrack(PlatformException(code: 'error', message: 'camera failed')), isFalse);
    expect(ErrorLog.isGoneTrack(StateError('MediaStreamTrack has been disposed.')), isFalse);
  });
}
