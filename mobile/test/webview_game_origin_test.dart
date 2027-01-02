import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/hybrid/js_bridge/bridge_policy.dart';
import 'package:tr_live/hybrid/webview/navigation_policy.dart';
import 'package:tr_live/services/api.dart';

/// Oyun dosyaları ve ayrı oyun kökeni (v2.174.0): oturum bileti yalnızca kendi sayfalarımıza verilir.
void main() {
  final own = Uri.parse(Api.baseUrl);
  String ownUrl(String path) => own.replace(path: path).toString();

  setUp(() {
    WebViewPolicy.allowlist = const [];
    WebViewPolicy.gameOrigin = null;
  });

  test('kendi sunucumuzdaki oyun dosyaları kendi sayfamız sayılmaz', () {
    expect(WebViewPolicy.isTrustedPage(ownUrl('/room-activities')), isTrue);
    expect(WebViewPolicy.isTrustedPage(ownUrl('/room-game/tek')), isTrue);
    expect(WebViewPolicy.isTrustedPage(ownUrl('/g/deneme/')), isFalse);
    expect(WebViewPolicy.isTrustedPage(ownUrl('/games/abc/v2/index.html')), isFalse);
    // Bilet verilen pencere oyun dosyasını açmaz; oyun penceresi açar.
    expect(WebViewPolicy.canLoadInternal(ownUrl('/g/deneme/')), isFalse);
    expect(WebViewPolicy.canLoadExternal(ownUrl('/g/deneme/')), isTrue);
  });

  test('köprü: oyun dosyası yalnızca close çağırabilir', () {
    for (final t in ['getToken', 'refreshBalance', 'open', 'openActivity', 'openExternal', 'share', 'title']) {
      expect(BridgePolicy.allows(ownUrl('/room-activities'), t), isTrue, reason: t);
      expect(BridgePolicy.allows(ownUrl('/g/deneme/'), t), isFalse, reason: t);
      expect(BridgePolicy.allows(ownUrl('/games/a/v1/index.html'), t), isFalse, reason: t);
      expect(BridgePolicy.allows('https://oyun.example.com/g/deneme/', t), isFalse, reason: t);
    }
    expect(BridgePolicy.allows(ownUrl('/g/deneme/'), 'close'), isTrue);
  });

  test('oyun kökeni yapılandırmadan okunur; yalnız https kabul edilir', () {
    WebViewPolicy.applyConfig({'gameOrigin': 'https://oyun.1-2-3-4.sslip.io', 'webviewAllowlist': <dynamic>[]});
    expect(WebViewPolicy.gameOrigin, 'https://oyun.1-2-3-4.sslip.io');
    WebViewPolicy.applyConfig({'gameOrigin': 'http://oyun.example.com'});
    expect(WebViewPolicy.gameOrigin, isNull);
    WebViewPolicy.applyConfig({'gameOrigin': null});
    expect(WebViewPolicy.gameOrigin, isNull);
    // Anahtarı hiç göndermeyen eski sunucu eldeki değeri silmez.
    WebViewPolicy.gameOrigin = 'https://oyun.example.com';
    WebViewPolicy.applyConfig({'webviewAllowlist': <dynamic>[]});
    expect(WebViewPolicy.gameOrigin, 'https://oyun.example.com');
  });

  test('oyun kökeni oyun penceresinde açılır, izin listesi doluyken de; ama asla bilet almaz', () {
    WebViewPolicy.gameOrigin = 'https://oyun.example.com';
    WebViewPolicy.allowlist = const ['saglayici.example.org'];
    expect(WebViewPolicy.canLoadExternal('https://oyun.example.com/g/deneme/'), isTrue);
    expect(WebViewPolicy.canLoadExternal('http://oyun.example.com/g/deneme/'), isFalse);
    expect(WebViewPolicy.canLoadExternal('https://oyun.example.com.evil.net/'), isFalse);
    expect(WebViewPolicy.canLoadExternal('https://baska.example.net/'), isFalse);
    expect(WebViewPolicy.canLoadInternal('https://oyun.example.com/room-activities'), isFalse);
    expect(WebViewPolicy.isTrustedPage('https://oyun.example.com/room-activities'), isFalse);
  });

  test('oyun penceresi: üst sayfa yalnız oyunun kendi kökenlerinde kalır; izin listesi boşken başka site uygulama içinde açılmaz', () {
    WebViewPolicy.gameOrigin = 'https://oyun.example.com';
    final session = {WebViewPolicy.originOf('https://saglayici.example.org/oyun/?t=1')!};
    expect(WebViewPolicy.canNavigateGameWindow('https://saglayici.example.org/oyun/2', session), isTrue);
    expect(WebViewPolicy.canNavigateGameWindow('https://oyun.example.com/g/deneme/', session), isTrue);
    expect(WebViewPolicy.canNavigateGameWindow(ownUrl('/room-activities'), session), isTrue);
    expect(WebViewPolicy.canNavigateGameWindow('https://phishing.example.net/login', session), isFalse);
    expect(WebViewPolicy.canNavigateGameWindow('http://saglayici.example.org/oyun/2', session), isFalse);
    expect(WebViewPolicy.canNavigateGameWindow('about:blank', session), isTrue);
    // İzin listesi doluysa listedeki adres de açılır, listede olmayan açılmaz.
    WebViewPolicy.allowlist = const ['*.example.net'];
    expect(WebViewPolicy.canNavigateGameWindow('https://cdn.example.net/x', session), isTrue);
    expect(WebViewPolicy.canNavigateGameWindow('https://baska.example.com/x', session), isFalse);
    expect(WebViewPolicy.originOf('https://A.Example.org:8443/x?y'), 'https://a.example.org:8443');
    expect(WebViewPolicy.originOf('kotu adres'), isNull);
  });
}
