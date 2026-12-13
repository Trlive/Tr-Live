import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Mikrofon kayıt yolu (Android): HER ZAMAN standart sesli iletişim yolu — `VOICE_COMMUNICATION` kaynağı, tek kanal,
/// telefonun yankı gidericisi (varsa) ve WebRTC'nin yazılım işlemesi (AEC3, AGC, süzgeç). flutter_webrtc varsayılanı.
///
/// v2.172.0'a kadar gürültü engelleme KAPALI seçilince uygulama bir SONRAKİ açılışta `bypassVoiceProcessing` ile
/// başlıyordu: `MIC` kaynağı, iki kanallı (stereo) kayıt, donanım AEC/NS istenmez. Bu, kayıt biçimini ve yankı giderme
/// mimarisini anahtara bağlıyordu ve aynı oturumda AÇIK'a dönülünce yapay zekâ motoru iki kanallı sesi işleyemediği
/// için ("format") WebRTC NS'ye düşüyordu (v2.171.1 raporu C.12). Artık anahtar yalnız denetlenebilen gürültü
/// bastırıcıları açar/kapatır (bkz. Denoiser); kayıt yolu değişmez.
///
/// [init]: eski sürümlerin KAPALI ile kaydettiği "telefonun ses işlemesini kullanma" tercihini siler (tek seferlik
/// geçiş). LiveKit / WebRTC kullanılmadan önce bir kez çağrılır.
class AudioProcessing {
  AudioProcessing._();

  /// v2.100.3 - v2.171.x: false = sonraki açılışta bypassVoiceProcessing. Yalnız gürültü engelleme anahtarı yazıyordu.
  static const legacyKey = 'audio_platform_processing_v2';

  static bool get supported => !kIsWeb && defaultTargetPlatform == TargetPlatform.android;

  static Future<void> init() async {
    if (!supported) return;
    try {
      final sp = await SharedPreferences.getInstance();
      if (sp.containsKey(legacyKey)) await sp.remove(legacyKey);
    } catch (_) {/* tercih okunamadı: zaten kullanılmıyor */}
  }
}
