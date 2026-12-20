import 'package:livekit_client/livekit_client.dart' as lk;
import 'package:shared_preferences/shared_preferences.dart';

/// Mikrofon ses işleme ayarı ve kullanıcıya gösterilen TEK anahtar: **Gürültü engelleme**.
///
/// - **Standart gürültü bastırma (WebRTC) her zaman ve kendiliğinden açıktır**: gürültü bastırma + yankı giderme +
///   otomatik ses düzeyi + süzgeç + tık bastırma + ses izolasyonu. Bu, sesin kaliteli olduğu v2.163.6'daki
///   "gürültü engelleme açık" ayarıyla BİREBİR aynıdır ([capture]).
/// - **Anahtar yalnız yapay zekâyı açar** (Android, RNNoise; bkz. Denoiser). Yapay zekâ etkinken WebRTC gürültü
///   bastırması onun yerine geçer (iki gürültü bastırıcı üst üste çalışmaz); yankı giderme ve otomatik ses düzeyi
///   açık kalır. Yapay zekâ çalışamazsa standart bastırma kendiliğinden geri gelir.
/// - Varsayılan: anahtar KAPALI (yapay zekâ kapalı, standart bastırma açık). Eski sürümlerin kayıtlı "gürültü
///   engelleme" ayarları (audio_profile / noise_cancel) yapay zekâ tercihi sayılmaz; herkes KAPALI'dan başlar.
class AudioProfiles {
  AudioProfiles._();

  static const _aiKey = 'ai_noise_suppression';

  /// LiveKit mikrofon yakalama ayarları. Saf fonksiyon (yan etkisiz).
  ///
  /// [aiDenoise] = true: yapay zekâ gürültü azaltma WebRTC gürültü bastırmasının yerini aldı. Yalnız gürültü bastırma
  /// (ve ona bağlı ses izolasyonu) kapanır; yankı giderme, otomatik ses düzeyi ve süzgeç aynı kalır.
  static lk.AudioCaptureOptions capture({bool aiDenoise = false}) {
    // ÖNEMLİ: v2.163.6'daki _audioOptions (noiseCancel=true) ile birebir aynı olmalı.
    const base = lk.AudioCaptureOptions(
      noiseSuppression: true,
      echoCancellation: true,
      autoGainControl: true,
      highPassFilter: true,
      typingNoiseDetection: true,
      voiceIsolation: true,
    );
    if (!aiDenoise) return base;
    return base.copyWith(noiseSuppression: false, voiceIsolation: false);
  }

  /// Kayıtlı yapay zekâ tercihini yükler (yoksa KAPALI).
  static Future<bool> loadAi() async {
    try {
      final sp = await SharedPreferences.getInstance();
      return sp.getBool(_aiKey) ?? false;
    } catch (_) {
      return false;
    }
  }

  /// Yapay zekâ tercihini kaydeder (uygulama kapanıp açılınca hatırlanır).
  static Future<void> saveAi(bool on) async {
    try {
      final sp = await SharedPreferences.getInstance();
      await sp.setBool(_aiKey, on);
    } catch (_) {}
  }

  /// Anahtarın durum etiketi.
  static String label(bool on) => on ? 'AÇIK' : 'KAPALI';

  /// Anahtarın altındaki açıklama (Türkçe kaynak; arayüz tx() ile çevirir).
  static String description(bool on) => on
      ? 'Yapay zekâ ile fan, klima, trafik, klavye gibi arka plan seslerini bastırır; ortamı kendisi algılar.'
      : 'Standart gürültü bastırma her zaman açık. Açarsan yapay zekâ da devreye girer.';
}
