import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/services/audio_profile.dart';
import 'package:tr_live/services/denoiser.dart';
import 'package:trlive_voice/trlive_voice.dart';

/// v2.179.0: yapay zekâ gürültü engelleme sunucu bayrağı (trlive_ai_noise_suppression) VARSAYILAN KAPALI.
/// Kapalıyken ses zinciri v2.163.6 ile birebir aynı olmalı: yerel motora hiçbir çağrı gitmez, mikrofon izine çalışma
/// anında işleme ayarı uygulanmaz, telefonun yerleşik NS'sine dokunulmaz, durum satırı gösterilmez.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  SharedPreferences.setMockInitialValues({});
  const ch = MethodChannel('test/trlive_voice_flag_off');
  final calls = <MethodCall>[];

  setUpAll(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(ch, (c) async {
      calls.add(c);
      return c.method == 'start' ? {'ok': true} : true;
    });
    Denoiser.channel = MethodChannelVoiceEngine(ch);
  });
  tearDownAll(() => TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(ch, null));

  Future<void> settle() async {
    for (var i = 0; i < 6; i++) {
      await Future<void>.delayed(Duration.zero);
    }
  }

  test('bayrak sunucuda yok = kapalı (varsayılan)', () {
    Denoiser.aiFlagOverride = null;
    expect(Denoiser.supported, isTrue); // flutter_test varsayılan platformu Android
    expect(Denoiser.aiAllowed, isFalse);
  });

  for (final on in [true, false]) {
    test('bayrak kapalı, anahtar ${on ? 'AÇIK' : 'KAPALI'}: ses zincirine hiçbir dokunuş yok', () async {
      Denoiser.aiFlagOverride = false;
      calls.clear();
      final applied = <bool>[];
      Future<bool> apply(bool ai) async {
        applied.add(ai);
        return true;
      }

      await Denoiser.roomStarted(applyProcessing: apply, profileAllows: on);
      await Denoiser.trackRecreated();
      await Denoiser.profileChanged(profileAllows: !on);
      await Denoiser.applyNow();
      await settle();
      expect(calls, isEmpty, reason: 'yerel motora (RNNoise, yerleşik NS, müzik koruma) çağrı gitmemeli');
      expect(applied, isEmpty, reason: 'mikrofon izine çalışma anında işleme ayarı uygulanmamalı');
      expect(Denoiser.webRtcNsReplaced, isFalse);
      expect(Denoiser.status.value, isNull, reason: 'durum satırı gösterilmez');
      expect(Denoiser.musicWanted, isFalse);
      await Denoiser.roomStopped();
      await settle();
      expect(calls, isEmpty);
    });
  }

  test('bayrak kapalı: yakalama ayarı v2.163.6 ile aynı (AÇIK = noiseCancel true, KAPALI = false)', () {
    Denoiser.aiFlagOverride = false;
    for (final on in [true, false]) {
      final o = AudioProfiles.capture(AudioProfiles.fromOn(on), aiDenoise: Denoiser.webRtcNsReplaced);
      expect([o.noiseSuppression, o.highPassFilter, o.typingNoiseDetection, o.voiceIsolation], everyElement(on));
      expect(o.echoCancellation, isTrue);
      expect(o.autoGainControl, isTrue);
    }
  });

  test('açıklama: bayrak kapalıyken yapay zekâ vaat edilmez', () {
    expect(AudioProfiles.description(AudioProfile.balanced).contains('Yapay zekâ'), isFalse);
    expect(AudioProfiles.description(AudioProfile.balanced, ai: true).contains('Yapay zekâ'), isTrue);
  });
}
