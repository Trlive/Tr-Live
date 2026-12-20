import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

/// Değiştirilmiş (yeniden paketlenmiş) APK tespiti.
///
/// Resmî APK kalıcı anahtarla imzalanır; derleme bu anahtarın sertifika parmak izini `TRLIVE_CERT_SHA256` olarak
/// uygulamaya gömer (.github/workflows/apk_build.yml). APK açılıp içeriği değiştirilirse yeniden imzalanmak ZORUNDADIR
/// ve imzalayan sertifika değişir: uygulama bunu görünce açılmaz.
///
/// Bilinçli sınırlar (dürüst not): kök erişimli bir cihazda kod da yamalanabilir, bu kontrol caydırıcıdır, mutlak değildir.
/// Asıl koruma sunucudadır (korumalı medya yalnız oturumla, süreli adresle, hız sınırıyla verilir).
/// Google Play derlemesine (CHANNEL=play) parmak izi gömülmez: Play, uygulamayı kendi anahtarıyla yeniden imzalar.
/// Yerel / hata ayıklama derlemelerinde de değer yoktur → kontrol yapılmaz.
class AppIntegrity {
  AppIntegrity._();

  static const String expected = String.fromEnvironment('TRLIVE_CERT_SHA256');

  static String norm(String s) => s.replaceAll(':', '').replaceAll(' ', '').toUpperCase();

  /// [certs]: cihazın bildirdiği imza sertifikası özetleri. Biri beklenenle aynıysa uygulama resmîdir.
  static bool matches(String want, List<String> certs) {
    final w = norm(want);
    return w.length == 64 && certs.any((c) => norm(c) == w);
  }

  /// true: resmî ya da kontrol uygulanmıyor. false: imza beklenenden farklı (değiştirilmiş APK).
  static Future<bool> check() async {
    if (!kReleaseMode || expected.isEmpty || defaultTargetPlatform != TargetPlatform.android) return true;
    try {
      final certs = await const MethodChannel('trlive/device').invokeListMethod<String>('signingCertSha256');
      if (certs == null || certs.isEmpty) return true; // cihaz bilgiyi veremedi: gerçek kullanıcıyı kilitleme
      return matches(expected, certs);
    } catch (_) {
      return true; // eski yerel kod / beklenmeyen hata: kullanıcıyı kilitleme
    }
  }
}
