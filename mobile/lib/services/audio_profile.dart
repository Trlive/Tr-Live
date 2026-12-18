import 'package:livekit_client/livekit_client.dart' as lk;
import 'package:shared_preferences/shared_preferences.dart';

/// Mikrofon ses işleme profili. v2.171.0'dan itibaren kullanıcıya TEK anahtar gösterilir:
/// **Gürültü engelleme: AÇIK / KAPALI** (bkz. [AudioProfiles.isOn], [AudioProfiles.fromOn]).
///
/// - **AÇIK = Dengeli** ([AudioProfile.balanced], varsayılan): Android'de yapay zekâ gürültü engelleme (RNNoise,
///   bkz. Denoiser) ve otomatik sahne analizi devrededir; yapay zekâ etkinken WebRTC gürültü bastırması ve WebRTC'nin
///   denetleyebildiği yerleşik NS efekti KAPALIDIR (uygulamanın açtığı tek NS RNNoise'tur). Yapay zekâ çalışamazsa (yükleme hatası, cihaz yetişemedi...)
///   bu profilin WebRTC ayarları devreye girer: gürültü bastırma + yankı + otomatik ses düzeyi + süzgeç + tık
///   bastırma + ses izolasyonu (eski anahtar AÇIK durumuyla BİREBİR aynı).
/// - **KAPALI = Hafif** ([AudioProfile.light]): yapay zekâ kapalı, WebRTC gürültü bastırması kapalı, WebRTC'nin
///   denetleyebildiği yerleşik NS efekti kapalı. Yankı giderme (AEC) ve otomatik ses düzeyi (AGC) AÇIK kalır.
///   Müzik/şarkı ve telefondan uzakta konuşma için en doğal ses. Üreticinin ses katmanının (HAL) kendiliğinden
///   uyguladığı işleme uygulamaya görünmez; "telefonda hiçbir NS yok" garanti edilmez (bkz. Denoiser, "Sınır").
///
/// Eski üçüncü kademe "Güçlü" (AGC kapalı + yazılım NS) v2.171.0'da kaldırıldı: kayıtlı 'strong' değeri AÇIK'a
/// (Dengeli) taşınır — güçlü bastırmayı artık yapay zekâ motoru sağlar.
enum AudioProfile { light, balanced }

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
    }
  }

  static AudioProfile fromName(String? s) {
    switch (s) {
      case 'light':
        return AudioProfile.light;
      case 'strong': // kaldırılan üçüncü kademe (v2.171.0): AÇIK'a taşınır
      case 'balanced':
      default:
        return AudioProfile.balanced;
    }
  }

  /// Gürültü engelleme anahtarı açık mı (Dengeli = AÇIK, Hafif = KAPALI).
  static bool isOn(AudioProfile p) => p != AudioProfile.light;

  /// Anahtar değerinden profil.
  static AudioProfile fromOn(bool on) => on ? AudioProfile.balanced : AudioProfile.light;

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

  /// Anahtarın durum etiketi.
  static String label(AudioProfile p) => isOn(p) ? 'AÇIK' : 'KAPALI';

  /// [ai]: yapay zekâ gürültü engelleme bu oturumda kullanılabilir mi (sunucu bayrağı; bkz. Denoiser.aiAllowed).
  static String description(AudioProfile p, {bool ai = false}) {
    switch (p) {
      case AudioProfile.light:
        return 'Gürültü engelleme kapalı: sesin doğal iletilir (müzik/şarkı için). Yankı giderme ve otomatik ses düzeyi açık kalır.';
      case AudioProfile.balanced:
        if (!ai) return 'Fan, klima, trafik gibi sabit arka plan seslerini azaltır. Yankı giderme ve otomatik ses düzeyi açık.';
        return 'Yapay zekâ ile fan, klima, trafik, klavye gibi arka plan seslerini bastırır; ortamı kendisi algılar.';
    }
  }
}
