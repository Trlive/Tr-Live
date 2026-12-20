import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/services/audio_profile.dart';
import 'package:tr_live/services/denoiser.dart';
import 'package:trlive_voice/trlive_voice.dart';

/// Gürültü engelleme anahtarı KAPALI (varsayılan): ses zinciri v2.163.6 ile birebir aynı olmalı. WebRTC NS açık,
/// yerel motora hiçbir çağrı gitmez, mikrofon izine çalışma anında işleme ayarı uygulanmaz, telefonun yerleşik NS'sine
/// dokunulmaz. Sunucu bayrağı yoktur.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  SharedPreferences.setMockInitialValues({});
  const ch = MethodChannel('test/trlive_voice_switch_off');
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

  test('sunucu bayrağı yok: yerel motor varsa yapay zekâ anahtarı sunulur', () {
    expect(Denoiser.supported, isTrue); // flutter_test varsayılan platformu Android
    expect(Denoiser.aiAllowed, isTrue);
  });

  test('anahtar KAPALI: ses zincirine hiçbir dokunuş yok', () async {
    calls.clear();
    final applied = <bool>[];
    Future<bool> apply(bool ai) async {
      applied.add(ai);
      return true;
    }

    await Denoiser.roomStarted(applyProcessing: apply, profileAllows: false);
    await Denoiser.trackRecreated();
    await Denoiser.applyNow();
    await settle();
    expect(calls, isEmpty, reason: 'yerel motora (RNNoise, yerleşik NS, müzik koruma) çağrı gitmemeli');
    expect(applied, isEmpty, reason: 'mikrofon izine çalışma anında işleme ayarı uygulanmamalı');
    expect(Denoiser.webRtcNsReplaced, isFalse);
    expect(Denoiser.musicWanted, isFalse);
    await Denoiser.roomStopped();
    await settle();
    expect(calls, isEmpty);
  });

  test('anahtar KAPALI: yakalama ayarı v2.163.6 ile aynı (WebRTC NS açık)', () {
    final o = AudioProfiles.capture(aiDenoise: Denoiser.webRtcNsReplaced);
    expect([o.noiseSuppression, o.highPassFilter, o.typingNoiseDetection, o.voiceIsolation], everyElement(isTrue));
    expect(o.echoCancellation, isTrue);
    expect(o.autoGainControl, isTrue);
  });
}
