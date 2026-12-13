import 'dart:async';
import '../hybrid/webview/webview_release.dart';
import 'dart:convert';
import '../hybrid/webview/navigation_policy.dart';
import '../hybrid/js_bridge/bridge_policy.dart';
import 'package:flutter/material.dart';
import 'package:webview_flutter/webview_flutter.dart';
import '../services/api.dart';
import '../services/session.dart';
import '../version.dart';
import 'app_theme.dart';
import '../l10n/l10n.dart';
import '../screens/usd_wallet_screen.dart';
import '../screens/user_screens.dart';
import 'external_webview.dart';
import 'package:url_launcher/url_launcher.dart';
import '../services/play_billing.dart';

/// Kendi sunucumuzdaki bir H5 sayfasını uygulama içinde gösteren genel pencere.
///
/// Güvenlik kuralları (herkes için aynı, istisna yok):
///  * Yalnızca [Api.baseUrl] ile aynı kaynağa (şema + sunucu + kapı) gidilir; başka adrese yönlendirme engellenir.
///  * Oturum bileti adrese yazılmaz: ilk istekte `Authorization` başlığıyla gider; sayfanın kendi API çağrıları için
///    sayfa `TRLive` kanalından {"type":"getToken"} ister ve token yalnızca aynı kaynaktaki sayfaya verilir.
///  * Kanal mesajları yalnızca sayfa aynı kaynaktayken dinlenir.
///
/// Sayfanın kullanabileceği kanal mesajları (JSON):
///  {"type":"getToken"}        → uygulama `window.TRLiveAuth.set(token)` çağırır
///  {"type":"refreshBalance"}  → bakiye yenilenir ([onRefreshBalance] ve oturum)
///  {"type":"close"}           → pencere kapanır
///  {"type":"open","screen":"usd_wallet"}            → Fasulye cüzdanı açılır
///  {"type":"open","screen":"profile","userId":"…"}  → kullanıcının profili açılır
///  {"type":"openExternal","url":"https://…"}        → yalnızca ödeme sağlayıcısının sayfası dış tarayıcıda açılır
///                                                     (WebView yeni pencere açamaz; bkz. [_externalHosts])
class AppWebViewModal extends StatefulWidget {
  final String url;
  final String title;

  /// Sayfa bakiyenin değiştiğini bildirdiğinde (ve pencere kapanırken) çağrılır.
  final Future<void> Function()? onRefreshBalance;

  /// Tam sayfa (alt pencere değil): üstteki tutamak gizlenir.
  final bool fullPage;

  const AppWebViewModal({super.key, required this.url, required this.title, this.onRefreshBalance, this.fullPage = false});

  @override
  State<AppWebViewModal> createState() => _AppWebViewModalState();
}

/// Sayfanın dış tarayıcıda açtırabileceği adresler: yalnızca kart ödeme sağlayıcısı (bayi stok siparişi ödeme sayfası).
const _externalHosts = {'www.paytr.com', 'paytr.com'};

class _AppWebViewModalState extends State<AppWebViewModal> {
  late final WebViewController _controller;
  final ValueNotifier<int> _progress = ValueNotifier<int>(0);
  bool _trusted = false; // şu an gösterilen sayfa bizim sunucumuzdan mı
  bool _failed = false;
  bool _pageUsed = false; // sayfa oturum bileti istedi (içeride işlem yapılmış olabilir)

  /// Karar WebViewPolicy'ye devredildi: üç ayrı pencerenin üç ayrı kuralı olmasın.
  bool _sameOrigin(String url) => WebViewPolicy.canLoadInternal(url);

  @override
  void initState() {
    super.initState();
    // Kamera, mikrofon ve konum izinleri sayfaya verilmez (oda mikrofonu yalnız uygulamanındır).
    _controller = WebViewController(onPermissionRequest: (req) => req.deny())
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setBackgroundColor(Pal.bg)
      ..addJavaScriptChannel('TRLive', onMessageReceived: _onMessage)
      ..setNavigationDelegate(NavigationDelegate(
        onNavigationRequest: (r) => _sameOrigin(r.url) ? NavigationDecision.navigate : NavigationDecision.prevent,
        onPageStarted: (url) {
          _trusted = _sameOrigin(url);
          if (mounted) setState(() => _failed = false);
        },
        onUrlChange: (c) => _trusted = c.url != null && _sameOrigin(c.url!),
        onProgress: (p) => _progress.value = p,
        onPageFinished: (_) => _progress.value = 100,
        onWebResourceError: (e) {
          if (e.isForMainFrame != false) {
            _progress.value = 100;
            if (mounted) setState(() => _failed = true);
          }
        },
      ));
    _load();
  }

  Future<void> _load() async {
    if (!_sameOrigin(widget.url)) {
      if (mounted) setState(() => _failed = true);
      return;
    }
    if (mounted) setState(() => _failed = false);
    _progress.value = 0;
    try {
      await Api.ensureFreshToken();
    } catch (_) {/* ağ hatasında eldeki token ile denenir */}
    await _controller.loadRequest(
      Uri.parse(widget.url),
      headers: {
        'X-App-Version': kAppVersion,
        if (Api.token != null) 'Authorization': 'Bearer ${Api.token}',
      },
    );
  }

  Future<void> _onMessage(JavaScriptMessage m) async {
    if (!_trusted) return;
    // Her çağrı tek bir denetimden geçer ve kaydedilir: hangi sayfa ne istedi, izin verildi mi.
    await BridgePolicy.handle(widget.url, m.message, _dispatch);
  }

  Future<void> _dispatch(BridgeMessage msg) async {
    final type = msg.type;
    final Map? data = msg.data.isEmpty ? null : msg.data;
    switch (type) {
      case 'getToken':
        await _sendToken();
      case 'refreshBalance':
        await _refreshBalance();
      case 'close':
        if (mounted) Navigator.of(context).maybePop();
      case 'open':
        _openScreen(data);
      case 'openExternal':
        final u = Uri.tryParse(data?['url']?.toString() ?? '');
        if (u != null && u.scheme == 'https' && _externalHosts.contains(u.host)) {
          await launchUrl(u, mode: LaunchMode.externalApplication).catchError((_) => false);
        }
      case 'openActivity':
        // Yönetimin bağlantı yapıştırdığı etkinlik: sunucudan dolu bağlantı alınır, ayrı (dış) pencerede açılır.
        final id = data?['id']?.toString() ?? '';
        final room = data?['roomId']?.toString();
        if (mounted && RegExp(r'^[0-9a-fA-F-]{36}$').hasMatch(id)) {
          await openActivity(context, id, roomId: room != null && RegExp(r'^[0-9a-fA-F-]{36}$').hasMatch(room) ? room : null);
        }
    }
  }

  /// Sayfanın açmak istediği uygulama ekranı (yalnızca izin verilen ekranlar).
  void _openScreen(Map? d) {
    if (!mounted || d == null) return;
    final screen = d['screen']?.toString();
    Widget? page;
    if (screen == 'usd_wallet') page = const UsdWalletScreen();
    if (screen == 'profile') {
      final id = d['userId']?.toString() ?? '';
      if (RegExp(r'^[0-9a-fA-F-]{36}$').hasMatch(id)) page = UserProfileScreen(userId: id);
    }
    if (page != null) Navigator.of(context).push(MaterialPageRoute(builder: (_) => page!));
  }

  Future<void> _sendToken() async {
    try {
      await Api.ensureFreshToken();
    } catch (_) {}
    final t = Api.token;
    if (t == null || !_trusted || !mounted) return;
    // jsonEncode metni güvenle tırnaklar (JWT zaten yalnızca güvenli karakterler içerir).
    _pageUsed = true;
    await _controller.runJavaScript('window.TRLiveAuth&&window.TRLiveAuth.set(${jsonEncode(t)});');
  }

  Future<void> _refreshBalance() async {
    try {
      await Session.refresh();
      await widget.onRefreshBalance?.call();
    } catch (_) {/* bakiye bir sonraki ekran yenilemesinde güncellenir */}
  }

  @override
  void dispose() {
    _progress.dispose();
    // Sayfa hemen boşaltılır: sesi ve zamanlayıcıları yerel WebView silinene kadar sürmesin.
    unawaited(releaseWebView(_controller, channels: const ['TRLive']));
    // Sayfa açıldıysa içeride coin harcanmış olabilir: kapanırken bakiye bir kez yenilenir.
    if (_pageUsed) _refreshBalance();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Column(children: [
      if (!widget.fullPage) ...[
        const SizedBox(height: 8),
        Container(width: 38, height: 4, decoration: BoxDecoration(color: Pal.outline, borderRadius: BorderRadius.circular(2))),
      ],
      Padding(
        padding: const EdgeInsets.fromLTRB(16, 6, 6, 0),
        child: Row(children: [
          Expanded(child: Text(widget.title, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700, color: Pal.text))),
          IconButton(
            tooltip: tx('Yenile'),
            icon: const Icon(Icons.refresh, size: 20, color: Pal.textDim),
            onPressed: _load,
          ),
          IconButton(
            tooltip: tx('Kapat'),
            icon: const Icon(Icons.close, size: 22, color: Pal.text),
            onPressed: () => Navigator.of(context).maybePop(),
          ),
        ]),
      ),
      ValueListenableBuilder<int>(
        valueListenable: _progress,
        builder: (_, p, __) => SizedBox(
          height: 2,
          child: p >= 100
              ? null
              : LinearProgressIndicator(value: p <= 0 ? null : p / 100, minHeight: 2, backgroundColor: Pal.surface, color: Pal.cyan),
        ),
      ),
      Expanded(
        child: _failed
            ? Center(
                child: Column(mainAxisSize: MainAxisSize.min, children: [
                  const Icon(Icons.wifi_off, size: 34, color: Pal.textDim),
                  const SizedBox(height: 8),
                  Text(tx('Sayfa yüklenemedi.'), style: TextStyle(color: Pal.textDim)),
                  const SizedBox(height: 10),
                  FilledButton(onPressed: _load, child: const Text('Tekrar dene')),
                ]),
              )
            : WebViewWidget(controller: _controller),
      ),
    ]);
  }
}

/// Alt pencere olarak açar: ekranın alt %[heightFactor]'ini kaplar, koyu tema uyumludur. Arkadaki ekran (ör. canlı oda)
/// ve ses bağlantısı olduğu gibi çalışmaya devam eder; yalnızca pencere kapanır.
Future<void> showAppWebViewSheet(
  BuildContext context, {
  required String url,
  required String title,
  Future<void> Function()? onRefreshBalance,
  double heightFactor = 0.55,
}) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    enableDrag: false, // sayfanın kendi kaydırmasıyla çakışmasın; kapatma düğmesi var
    backgroundColor: Colors.transparent,
    builder: (sheet) => Container(
      height: MediaQuery.sizeOf(sheet).height * heightFactor,
      decoration: const BoxDecoration(
        color: Pal.bg,
        borderRadius: BorderRadius.vertical(top: Radius.circular(22)),
      ),
      clipBehavior: Clip.antiAlias,
      child: AppWebViewModal(url: url, title: title, onRefreshBalance: onRefreshBalance),
    ),
  );
}


/// Sunucudaki bir sayfayı tam ekran açar (Ajans Merkezi, Yayıncı Merkezi). Dil uygulamanın diliyle aynıdır.
class AppWebPage extends StatelessWidget {
  final String path; // ör. /yonetim/m/agency/
  final String title;
  final String? tab;
  const AppWebPage({super.key, required this.path, required this.title, this.tab});

  @override
  Widget build(BuildContext context) {
    // Kanal ve Google Play ülkesi sayfaya iletilir: sayfa bunları sunucuya başlık olarak gönderir, sunucu Play sürümünde
    // hangi bölümlerin görüneceğine buna göre karar verir (bkz. backend payments/billing_choice.rules.js).
    final cc = Api.playCountry;
    final url = '${Api.baseUrl}$path?lang=${L10n.lang.value}&ch=$kAppChannel${cc != null ? '&cc=$cc' : ''}${tab != null ? '#$tab' : ''}';
    return Scaffold(
      backgroundColor: Pal.bg,
      body: SafeArea(child: AppWebViewModal(url: url, title: title, fullPage: true)),
    );
  }
}

/// Ajans Merkezi (sunucudan).
AppWebPage agencyCenterPage() => AppWebPage(path: '/yonetim/m/agency/', title: tx('Ajans Merkezi'));

/// Coins Bayisi Merkezi (sunucudan). Google Play ülkesi önce alınır: stok alımı bölümü ülkeye göre gösterilir.
Future<AppWebPage> dealerCenterPage() async {
  await PlayBilling.instance.country();
  return AppWebPage(path: '/yonetim/m/dealer/', title: tx('Coins Bayisi Merkezi'));
}

/// Yayıncı Merkezi (sunucudan). tab: 'home' | 'history' | 'paytable'.
AppWebPage hostCenterPage({String? tab}) => AppWebPage(path: '/yonetim/m/host/', title: tx('Yayıncı Merkezi'), tab: tab);
