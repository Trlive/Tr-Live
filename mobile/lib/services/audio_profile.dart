import 'package:livekit_client/livekit_client.dart' as lk;
import 'package:shared_preferences/shared_preferences.dart';

/// Mikrofon ses işleme profili — tek merkezden, üç kademe. Önceki tek
/// "Gürültü engelleme" anahtarının yerini alır; **Dengeli**, o anahtar
/// açıkken uygulanan ayarların BİREBİR aynısıdır (geriye dönük uyum).
///
/// - **Hafif:** en az işleme. Yankı giderme + otomatik ses düzeyi açık;
///   gürültü bastırma, süzgeç, tık/ses-izolasyonu kapalı. Müzik/şarkı ve
///   telefondan uzakta konuşma için (eski anahtar KAPALI durumuyla aynı).
/// - **Dengeli (varsayılan):** tüm bastırma açık (gürültü bastırma + yankı +
///   otomatik ses düzeyi + düşük frekans süzgeci + tık bastırma + ses
///   izolasyonu). Eski anahtar AÇIK durumuyla BİREBİR aynı.
/// - **Güçlü:** en agresif. Dengeli'nin üstüne (a) otomatik ses düzeyi
///   KAPALI — arka plandaki kalabalık sesini ~9 dB yükseltmesin, (b) gürültü
///   bastırma **yazılım (WebRTC) moduna** zorlanır: her cihazda aynı, güçlü
///   işleme. Donanım işlemesi zayıf cihazlarda belirgin fark için.
enum AudioProfile { light, balanced, strong }

class AudioProfiles {
  AudioProfiles._();

  static const _key = 'audio_profile';
  static const _legacyKey = 'noise_cancel'; // eski ikili ayar (true=Dengeli, false=Hafif)

  /// Profilin LiveKit mikrofon yakalama ayarları. Saf fonksiyon (yan etkisiz).
  ///
  /// [aiDenoise] = true: yapay zekâ gürültü azaltma (RNNoise, bkz. Denoiser) WebRTC gürültü bastırmasının yerini aldı.
  /// Yalnız gürültü bastırma (ve ona bağlı ses izolasyonu) kapanır; yankı giderme, otomatik ses düzeyi ve süzgeç
  /// profildeki gibi kalır. İki gürültü bastırıcı üst üste çalışmasın diye.
  static lk.AudioCaptureOptions capture(AudioProfile p, {bool aiDenoise = false}) {
    final base = _capture(p);
    if (!aiDenoise) return base;
    return base.copyWith(noiseSuppression: false, voiceIsolation: false);
  }

  static lk.AudioCaptureOptions _capture(AudioProfile p) {
    switch (p) {
      case AudioProfile.light:
        return const lk.AudioCaptureOptions(
          noiseSuppression: false,
          echoCancellation: true,
          autoGainControl: true,
          highPassFilter: false,
          typingNoiseDetection: false,
          voiceIsolation: false,
        );
      case AudioProfile.balanced:
        // ÖNEMLİ: eski _audioOptions (noiseCancel=true) ile birebir aynı olmalı.
        return const lk.AudioCaptureOptions(
          noiseSuppression: true,
          echoCancellation: true,
          autoGainControl: true,
          highPassFilter: true,
          typingNoiseDetection: true,
          voiceIsolation: true,
        );
      case AudioProfile.strong:
        return const lk.AudioCaptureOptions(
          noiseSuppression: true,
          echoCancellation: true,
          autoGainControl: false, // kalabalık sesini yükseltmesin
          highPassFilter: true,
          typingNoiseDetection: true,
          voiceIsolation: true,
          // Gürültü bastırma yazılım (WebRTC APM) motoruna zorlanır — donanımdan
          // bağımsız, her cihazda tutarlı ve güçlü. Yankı/süzgeç moduna
          // dokunulmaz (otomatik): yankı hassas, cihaz donanımı daha iyidir.
          // AudioProcessingMode bu SDK sürümünde deneysel; bilinçli kullanılıyor.
          noiseSuppressionMode: lk.AudioProcessingMode.software, // ignore: experimental_member_use
        );
    }
  }

  static AudioProfile fromName(String? s) {
    switch (s) {
      case 'light':
        return AudioProfile.light;
      case 'strong':
        return AudioProfile.strong;
      case 'balanced':
      default:
        return AudioProfile.balanced;
    }
  }

  /// Kayıtlı profili yükler. Yeni anahtar yoksa eski ikili ayardan geçiş:
  /// açık→Dengeli, kapalı→Hafif. Hiçbiri yoksa Dengeli (varsayılan).
  static Future<AudioProfile> load() async {
    try {
      final sp = await SharedPreferences.getInstance();
      final v = sp.getString(_key);
      if (v != null) return fromName(v);
      final legacy = sp.getBool(_legacyKey);
      if (legacy != null) return legacy ? AudioProfile.balanced : AudioProfile.light;
    } catch (_) {}
    return AudioProfile.balanced;
  }

  /// Profili kaydeder. Eski ikili anahtarı da uyumlu tutar (açık = Hafif değil),
  /// böylece eski sürüme dönülse bile davranış tutarlı kalır.
  static Future<void> save(AudioProfile p) async {
    try {
      final sp = await SharedPreferences.getInstance();
      await sp.setString(_key, p.name);
      await sp.setBool(_legacyKey, p != AudioProfile.light);
    } catch (_) {}
  }

  static String label(AudioProfile p) {
    switch (p) {
      case AudioProfile.light:
        return 'Hafif';
      case AudioProfile.balanced:
        return 'Dengeli';
      case AudioProfile.strong:
        return 'Güçlü';
    }
  }

  static String description(AudioProfile p) {
    switch (p) {
      case AudioProfile.light:
        return 'En az işleme. Müzik/şarkı veya telefondan uzakta konuşma için; ses en doğal biçimde iletilir.';
      case AudioProfile.balanced:
        return 'Dengeli (önerilen). Fan, klima, trafik, klavye gibi arka plan seslerini bastırır; çoğu oda için uygun.';
      case AudioProfile.strong:
        return 'En güçlü gürültü engelleme. Kalabalık/gürültülü ortam için; otomatik ses yükseltme kapanır, bastırma yazılım motoruna zorlanır. Ses biraz boğuklaşabilir.';
    }
  }
}
