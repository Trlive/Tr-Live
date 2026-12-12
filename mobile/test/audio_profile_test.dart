// AudioProcessingMode bu SDK sürümünde deneysel; testte bilinçli doğrulanıyor.
// ignore_for_file: experimental_member_use
import 'package:flutter_test/flutter_test.dart';
import 'package:livekit_client/livekit_client.dart' as lk;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/services/audio_profile.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized(); // SharedPreferences mock'u için gerekli

  test('Dengeli profili eski "gürültü engelleme açık" ayarıyla BİREBİR aynı (regresyon koruması)', () {
    final o = AudioProfiles.capture(AudioProfile.balanced);
    expect(o.noiseSuppression, true);
    expect(o.echoCancellation, true);
    expect(o.autoGainControl, true);
    expect(o.highPassFilter, true);
    expect(o.typingNoiseDetection, true);
    expect(o.voiceIsolation, true);
    // Mod alanları varsayılan (otomatik) kalmalı — eski davranışla aynı.
    expect(o.noiseSuppressionMode, lk.AudioProcessingMode.automatic);
    expect(o.echoCancellationMode, lk.AudioProcessingMode.automatic);
  });

  test('Hafif profili eski "gürültü engelleme kapalı" ayarıyla aynı', () {
    final o = AudioProfiles.capture(AudioProfile.light);
    expect(o.noiseSuppression, false);
    expect(o.echoCancellation, true); // yankı ve otomatik ses düzeyi hep açık
    expect(o.autoGainControl, true);
    expect(o.highPassFilter, false);
    expect(o.typingNoiseDetection, false);
    expect(o.voiceIsolation, false);
  });

  test('tek anahtar: AÇIK = Dengeli, KAPALI = Hafif (ikisi arasında başka kademe yok)', () {
    expect(AudioProfile.values, [AudioProfile.light, AudioProfile.balanced]);
    expect(AudioProfiles.fromOn(true), AudioProfile.balanced);
    expect(AudioProfiles.fromOn(false), AudioProfile.light);
    expect(AudioProfiles.isOn(AudioProfile.balanced), isTrue);
    expect(AudioProfiles.isOn(AudioProfile.light), isFalse);
    expect(AudioProfiles.label(AudioProfile.balanced), 'AÇIK');
    expect(AudioProfiles.label(AudioProfile.light), 'KAPALI');
  });

  test('KAPALI: gizli gürültü bastırma yok — NS, ses izolasyonu, tık bastırma kapalı; AEC ve AGC açık', () {
    final o = AudioProfiles.capture(AudioProfiles.fromOn(false));
    expect(o.noiseSuppression, isFalse);
    expect(o.voiceIsolation, isFalse);
    expect(o.typingNoiseDetection, isFalse);
    expect(o.echoCancellation, isTrue);
    expect(o.autoGainControl, isTrue);
    // Yapay zekâ durumundan bağımsız: KAPALI'da da hiçbir NS açılmaz.
    expect(AudioProfiles.capture(AudioProfile.light, aiDenoise: true).noiseSuppression, isFalse);
  });

  test('aiDenoise: yalnız WebRTC gürültü bastırma kapanır; AEC/AGC/süzgeç profildeki gibi kalır', () {
    for (final p in AudioProfile.values) {
      final b = AudioProfiles.capture(p);
      final a = AudioProfiles.capture(p, aiDenoise: true);
      expect(a.noiseSuppression, false, reason: '$p: iki gürültü bastırıcı üst üste çalışmasın');
      expect(a.voiceIsolation, false, reason: '$p: ses izolasyonu da WebRTC NS kısıtına bağlı');
      expect(a.echoCancellation, b.echoCancellation, reason: '$p: AEC korunur');
      expect(a.autoGainControl, b.autoGainControl, reason: '$p: AGC bağımsız (profil ayarı)');
      expect(a.highPassFilter, b.highPassFilter);
      expect(a.echoCancellationMode, b.echoCancellationMode);
      expect(a.autoGainControlMode, b.autoGainControlMode);
      expect(a.typingNoiseDetection, b.typingNoiseDetection);
      expect(a.processing.noiseSuppression, false);
      expect(a.processing.echoCancellation, true);
    }
  });

  test('aiDenoise=false (varsayılan) çağrı eski sonuçla birebir aynı', () {
    for (final p in AudioProfile.values) {
      expect(AudioProfiles.capture(p, aiDenoise: false).toMap(), AudioProfiles.capture(p).toMap());
      expect(AudioProfiles.capture(p).toMediaConstraintsMap(), AudioProfiles.capture(p, aiDenoise: false).toMediaConstraintsMap());
    }
  });

  test('fromName eşlemesi ve bilinmeyen değerde varsayılan Dengeli', () {
    expect(AudioProfiles.fromName('light'), AudioProfile.light);
    expect(AudioProfiles.fromName('balanced'), AudioProfile.balanced);
    expect(AudioProfiles.fromName('strong'), AudioProfile.balanced, reason: 'kaldırılan Güçlü kademesi AÇIK\'a taşınır');
    expect(AudioProfiles.fromName(null), AudioProfile.balanced);
    expect(AudioProfiles.fromName('xyz'), AudioProfile.balanced);
  });

  test('yükleme: yeni anahtar varsa onu kullanır', () async {
    SharedPreferences.setMockInitialValues({'audio_profile': 'balanced', 'noise_cancel': false});
    expect(await AudioProfiles.load(), AudioProfile.balanced, reason: 'yeni anahtar eski ikili ayarı ezer');
    SharedPreferences.setMockInitialValues({'audio_profile': 'light', 'noise_cancel': true});
    expect(await AudioProfiles.load(), AudioProfile.light);
  });

  test('yükleme: eski "Güçlü" kaydı AÇIK olarak yüklenir, kaydedilince yeni değer yazılır', () async {
    SharedPreferences.setMockInitialValues({'audio_profile': 'strong'});
    final p = await AudioProfiles.load();
    expect(p, AudioProfile.balanced);
    await AudioProfiles.save(p);
    expect((await SharedPreferences.getInstance()).getString('audio_profile'), 'balanced');
  });

  test('yükleme: eski ikili ayardan geçiş (açık→Dengeli, kapalı→Hafif)', () async {
    SharedPreferences.setMockInitialValues({'noise_cancel': true});
    expect(await AudioProfiles.load(), AudioProfile.balanced);
    SharedPreferences.setMockInitialValues({'noise_cancel': false});
    expect(await AudioProfiles.load(), AudioProfile.light);
  });

  test('yükleme: hiç ayar yoksa varsayılan Dengeli', () async {
    SharedPreferences.setMockInitialValues({});
    expect(await AudioProfiles.load(), AudioProfile.balanced);
  });

  test('kaydetme: yeni anahtarı ve geriye uyumlu eski anahtarı yazar', () async {
    SharedPreferences.setMockInitialValues({});
    await AudioProfiles.save(AudioProfile.light);
    final sp = await SharedPreferences.getInstance();
    expect(sp.getString('audio_profile'), 'light');
    expect(sp.getBool('noise_cancel'), false, reason: 'Hafif = eski ayar kapalı');
    await AudioProfiles.save(AudioProfile.balanced);
    final sp2 = await SharedPreferences.getInstance();
    expect(sp2.getString('audio_profile'), 'balanced');
    expect(sp2.getBool('noise_cancel'), true, reason: 'AÇIK (Dengeli) = eski ayar açık');
  });

  test('etiket ve açıklamalar boş değil', () {
    for (final p in AudioProfile.values) {
      expect(AudioProfiles.label(p), isNotEmpty);
      expect(AudioProfiles.description(p), isNotEmpty);
    }
  });
}
