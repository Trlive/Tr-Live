/// Uygulama sürümü. pubspec.yaml'daki "version" ile AYNI olmalıdır (GitHub Actions bunu denetler).
/// Sunucu "en düşük sürüm" ayarını bu değerle karşılaştırır (X-App-Version başlığı).
const String kAppVersion = '2.170.3';

/// Dağıtım kanalı (derlemede verilir): `--dart-define=CHANNEL=play` Google Play sürümüdür, varsayılan "direct" (yan
/// yüklenen APK). Sunucuya X-App-Channel başlığıyla bildirilir: Play sürümünde uygulama içinden Play dışı ödeme yapılamaz.
const String kAppChannel = String.fromEnvironment('CHANNEL', defaultValue: 'direct');
