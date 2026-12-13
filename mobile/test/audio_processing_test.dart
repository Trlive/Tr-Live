import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/services/audio_processing.dart';

/// C.12 (v2.171.1 raporu): gürültü engelleme KAPALI artık kayıt yolunu değiştirmez. Eski sürümlerin KAPALI ile
/// kaydettiği "sonraki açılışta bypassVoiceProcessing (MIC + stereo)" tercihi ilk açılışta silinir.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  tearDown(() => debugDefaultTargetPlatformOverride = null);

  test('Android: eski KAPALI tercihi (false) silinir, kayıt yolu değişmez', () async {
    debugDefaultTargetPlatformOverride = TargetPlatform.android;
    SharedPreferences.setMockInitialValues({AudioProcessing.legacyKey: false, 'audio_profile': 'light'});
    await AudioProcessing.init();
    final sp = await SharedPreferences.getInstance();
    expect(sp.containsKey(AudioProcessing.legacyKey), isFalse);
    expect(sp.getString('audio_profile'), 'light', reason: 'kullanıcının AÇIK/KAPALI tercihi korunur');
  });

  test('tercih yoksa hiçbir şey yazılmaz', () async {
    debugDefaultTargetPlatformOverride = TargetPlatform.android;
    SharedPreferences.setMockInitialValues({});
    await AudioProcessing.init();
    final sp = await SharedPreferences.getInstance();
    expect(sp.getKeys(), isEmpty);
  });

  test('Android dışı: dokunulmaz', () async {
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    SharedPreferences.setMockInitialValues({AudioProcessing.legacyKey: false});
    await AudioProcessing.init();
    final sp = await SharedPreferences.getInstance();
    expect(sp.containsKey(AudioProcessing.legacyKey), isTrue);
  });
}
