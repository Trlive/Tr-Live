import 'package:webview_flutter/webview_flutter.dart';

/// WebView kapanırken sayfayı HEMEN boşaltır.
///
/// webview_flutter'da denetleyicinin kendi `dispose`u yoktur; Android'deki yerel WebView, platform görünümü yok edilip
/// çöp toplayıcı onu silene kadar yaşar. O arada sayfanın sesi (oyun müziği), JavaScript zamanlayıcıları ve ağ istekleri
/// sürebilir: oda sesinin üstüne oyun sesi biner, pil ve işlemci boşa harcanır. Bu yardımcı:
///  1. köprü kanallarını kaldırır (kapanmış ekrana geç mesaj gelmez; Android'de bir sonraki yüklemede etkinleşir),
///  2. boş bir belge yükler (sayfa, sesi ve zamanlayıcılarıyla birlikte bırakılır).
/// Hatalar yutulur: yerel görünüm bu arada yok edilmişse yapılacak bir şey kalmamıştır.
Future<void> releaseWebView(WebViewController? c, {Iterable<String> channels = const []}) async {
  if (c == null) return;
  for (final ch in channels) {
    try {
      await c.removeJavaScriptChannel(ch);
    } catch (_) {/* kanal yok ya da görünüm kapanmış */}
  }
  try {
    await c.loadHtmlString(kBlankWebViewPage);
  } catch (_) {/* görünüm kapanmış */}
}

/// Boşaltma için yüklenen belge: betik, ağ isteği ve ses içermez.
const String kBlankWebViewPage = '<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>';
