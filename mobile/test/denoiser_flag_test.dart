import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/services/denoiser.dart';

/// Özellik bayrağı (TRLIVE_RNNOISE) kapalı derlemede RNNoise hiçbir yolu değiştirmemeli.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  SharedPreferences.setMockInitialValues({});
  test('bayrak kapalı: desteklenmez, WebRTC NS değiştirilmez, işleme çağrılmaz', () async {
    expect(Denoiser.featureFlag, isFalse);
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
