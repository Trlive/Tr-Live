import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/services/denoiser.dart';

/// RNNoise varsayılan AÇIK (2.164.1). Android dışında hiçbir yolu değiştirmemeli; Android'de desteklenir.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  SharedPreferences.setMockInitialValues({});

  test('varsayılan derlemede özellik açık; Android desteklenir', () {
    expect(Denoiser.featureFlag, isTrue);
    expect(Denoiser.supported, isTrue); // flutter_test varsayılan platformu Android
  });

  test('Android dışında: desteklenmez, WebRTC NS değiştirilmez, işleme çağrılmaz', () async {
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    addTearDown(() => debugDefaultTargetPlatformOverride = null);
    expect(Denoiser.supported, isFalse);
    var calls = 0;
    await Denoiser.roomStarted(applyProcessing: (_) async {
      calls++;
      return true;
    });
    await Denoiser.setEnabled(true);
    await Denoiser.profileChanged(profileAllows: true);
    await Denoiser.trackRecreated();
    await Denoiser.roomStopped();
    expect(calls, 0);
    expect(Denoiser.webRtcNsReplaced, isFalse);
    expect(Denoiser.state.name, 'off');
  });
}
