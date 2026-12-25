import 'package:flutter/services.dart';

/// Kapatılmış mikrofon / kamera izni.
///
/// Kişi izni iki kez reddederse Android soru penceresini bir daha göstermez: "Tekrar dene" hiçbir zaman işe yaramaz, izin
/// yalnız telefonun ayarlarından açılabilir. Eskiden bunun yolu uygulamada yoktu.
class AppPermission {
  AppPermission._();
  static const _ch = MethodChannel('trlive/device');

  /// Android artık sormuyor mu? Yalnız izin istenip geri çevrildikten SONRA sorulur ([which]: 'mic' ya da 'camera').
  static Future<bool> blocked(String which) async {
    try {
      return await _ch.invokeMethod<bool>('permissionBlocked', which) ?? false;
    } catch (_) {
      return false; // eski derleme ya da Android dışı
    }
  }

  /// Uygulamanın telefon ayarlarındaki sayfasını açar.
  static Future<void> openSettings() async {
    try {
      await _ch.invokeMethod<bool>('openAppSettings');
    } catch (_) {/* ayarlar açılamadı: kişi elle açar */}
  }
}
