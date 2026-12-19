// AudioProcessingMode bu SDK sürümünde deneysel; testte bilinçli doğrulanıyor.
// ignore_for_file: experimental_member_use
import 'package:flutter_test/flutter_test.dart';
import 'package:livekit_client/livekit_client.dart' as lk;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/services/audio_profile.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized(); // SharedPreferences mock'u için gerekli

  test('standart zincir v2.163.6 ile BİREBİR aynı: WebRTC NS her zaman açık (regresyon koruması)', () {
    final o = AudioProfiles.capture();
    expect(o.noiseSuppression, true);
    expect(o.echoCancellation, true);
    expect(o.autoGainControl, true);
    expect(o.highPassFilter, true);
    expect(o.typingNoiseDetection, true);
    expect(o.voiceIsolation, true);
    expect(o.noiseSuppressionMode, lk.AudioProcessingMode.automatic);
    expect(o.echoCancellationMode, lk.AudioProcessingMode.automatic);
  });

  test('aiDenoise: yalnız WebRTC gürültü bastırma kapanır (iki NS üst üste yok); AEC/AGC/süzgeç aynı', () {
    final b = AudioProfiles.capture();
    final a = AudioProfiles.capture(aiDenoise: true);
    expect(a.noiseSuppression, false);
    expect(a.voiceIsolation, false);
    expect(a.echoCancellation, b.echoCancellation);
    expect(a.autoGainControl, b.autoGainControl);
    expect(a.highPassFilter, b.highPassFilter);
    expect(a.typingNoiseDetection, b.typingNoiseDetection);
    expect(a.echoCancellationMode, b.echoCancellationMode);
    expect(a.autoGainControlMode, b.autoGainControlMode);
    expect(a.processing.noiseSuppression, false);
    expect(a.processing.echoCancellation, true);
  });

  test('aiDenoise=false çağrısı varsayılanla birebir aynı', () {
    expect(AudioProfiles.capture(aiDenoise: false).toMap(), AudioProfiles.capture().toMap());
    expect(AudioProfiles.capture(aiDenoise: false).toMediaConstraintsMap(), AudioProfiles.capture().toMediaConstraintsMap());
  });

  test('anahtar varsayılan KAPALI; eski "audio_profile" / "noise_cancel" kayıtları yapay zekâyı açmaz', () async {
    SharedPreferences.setMockInitialValues({});
    expect(await AudioProfiles.loadAi(), isFalse);
    SharedPreferences.setMockInitialValues({'audio_profile': 'balanced', 'noise_cancel': true});
    expect(await AudioProfiles.loadAi(), isFalse);
  });

  test('anahtar kalıcı: kaydedilen değer geri okunur', () async {
    SharedPreferences.setMockInitialValues({});
    await AudioProfiles.saveAi(true);
    expect(await AudioProfiles.loadAi(), isTrue);
    await AudioProfiles.saveAi(false);
    expect(await AudioProfiles.loadAi(), isFalse);
  });

  test('etiket ve açıklama', () {
    expect(AudioProfiles.label(true), 'AÇIK');
    expect(AudioProfiles.label(false), 'KAPALI');
    expect(AudioProfiles.description(true), contains('Yapay zekâ'));
    expect(AudioProfiles.description(false), contains('Standart gürültü bastırma her zaman açık'));
  });
}
