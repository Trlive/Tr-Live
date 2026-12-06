import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:webview_flutter/webview_flutter.dart';
import '../l10n/l10n.dart';
import '../widgets/app_theme.dart';
import '../widgets/common.dart';
import 'gc_api.dart';
import 'gc_models.dart';

/// Tüm HTML5 / sağlayıcı oyunları için TEK başlatıcı (oyun başına Flutter kodu yok).
///
/// Güvenlik:
///  * Yalnız oyunun izinli kökenleri yüklenir ([GcOriginPolicy]); yönlendirme ve başka adres engellenir.
///  * Kamera, mikrofon ve diğer cihaz izinleri her zaman REDDEDİLİR (oyun penceresi oda sesini dinleyemez).
///  * Uygulamanın oturum bileti oyun sayfasına HİÇBİR koşulda verilmez. Sayfa, adresin # parçasındaki 60 sn'lik tek
///    kullanımlık kodu kendi sunucusuna/bizim /play/exchange ucumuza değiştirerek yalnız o oyuna ve o oturuma özel,
///    kişisel bilgi içermeyen (takma kimlikli) kısa ömürlü bilet alır.
///  * Köprü yalnız 'ready', 'progress', 'haptic', 'close', 'error' kabul eder; mesaj açılışta üretilen nonce'u taşımalı.
///  * Coin işlemi köprüde yoktur; sonuç sunucuda doğrulanır.
class GcLauncherScreen extends StatefulWidget {
  final GcSession session;
  final GcLaunch launch;
  const GcLauncherScreen({super.key, required this.session, required this.launch});

  @override
  State<GcLauncherScreen> createState() => _GcLauncherScreenState();
}

class _GcLauncherScreenState extends State<GcLauncherScreen> with WidgetsBindingObserver {
  late final WebViewController _wv;
  late final String _nonce = GcBridge.newNonce();
  late GcLaunch _launch = widget.launch;
  final ValueNotifier<int> _progress = ValueNotifier<int>(0);
  bool _failed = false;
  bool _ready = false;
  bool _closing = false;
  Timer? _readyTimeout;

  bool _allowed(String url) => GcOriginPolicy.allows(url, _launch.allowedOrigins);

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    if (_launch.orientation == 'landscape') {
      SystemChrome.setPreferredOrientations([DeviceOrientation.landscapeLeft, DeviceOrientation.landscapeRight]);
    }
    _wv = WebViewController(onPermissionRequest: (req) => req.deny())
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setBackgroundColor(Colors.black)
      ..addJavaScriptChannel('TRGameCenter', onMessageReceived: _onMessage)
      ..setNavigationDelegate(NavigationDelegate(
        onNavigationRequest: (r) => _allowed(r.url) ? NavigationDecision.navigate : NavigationDecision.prevent,
        onProgress: (p) => _progress.value = p,
        onPageFinished: (_) => _progress.value = 100,
        onWebResourceError: (e) {
          if (e.isForMainFrame != false && mounted) setState(() => _failed = true);
        },
      ));
    _load();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _readyTimeout?.cancel();
    _progress.dispose();
    SystemChrome.setPreferredOrientations(DeviceOrientation.values);
    super.dispose();
  }

  /// Uygulama arka plana geçince oyuna haber verilir (ses/zamanlayıcı durdurulsun); öne gelince devam.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.paused) {
      _wv.runJavaScript('window.TRGC&&TRGC.onPause&&TRGC.onPause()').catchError((_) {});
    } else if (state == AppLifecycleState.resumed) {
      _wv.runJavaScript('window.TRGC&&TRGC.onResume&&TRGC.onResume()').catchError((_) {});
    }
  }

  Future<void> _load() async {
    if (!_allowed(_launch.url)) {
      setState(() => _failed = true);
      return;
    }
    setState(() {
      _failed = false;
      _ready = false;
    });
    _progress.value = 0;
    _readyTimeout?.cancel();
    // Zayıf ağ: sayfa 25 sn içinde "hazırım" demezse yeniden dene düğmesi gösterilir.
    _readyTimeout = Timer(const Duration(seconds: 25), () {
      if (mounted && !_ready) setState(() => _failed = true);
    });
    await _wv.loadRequest(Uri.parse(GcBridge.withNonce(_launch.url, _nonce)));
  }

  /// Yeniden dene: açılış kodu tek kullanımlık olduğu için sunucudan yeni açılış istenir.
  Future<void> _retry() async {
    try {
      final l = await GcApi.launch(widget.session.id);
      if (!mounted) return;
      _launch = l;
      await _load();
    } catch (e) {
      if (mounted) toast(context, '$e', error: true);
    }
  }

  Future<void> _onMessage(JavaScriptMessage m) async {
    final url = await _wv.currentUrl();
    if (url == null || !_allowed(url)) return;
    Map<String, dynamic>? msg;
    try {
      final d = jsonDecode(m.message.length > 4096 ? '{}' : m.message);
      if (d is Map) msg = Map<String, dynamic>.from(d);
    } catch (_) {}
    switch (GcBridge.accept(msg, _nonce)) {
      case 'ready':
        _readyTimeout?.cancel();
        if (mounted) setState(() => _ready = true);
      case 'progress':
        final p = msg?['value'];
        if (p is num) _progress.value = p.clamp(0, 100).toInt();
      case 'haptic':
        HapticFeedback.selectionClick();
      case 'close':
        await _close();
      case 'error':
        break; // sayfa hatası sunucuya oyun biletiyle kendisi bildirir (/play/event)
      default:
        break;
    }
  }

  Future<void> _close() async {
    if (_closing) return;
    final s = widget.session;
    // Çok oyunculu, Coin'li oyunda çıkış girişin kaybı demektir: kullanıcıya açıkça sorulur.
    if (s.mode != 'solo' && s.economy != 'free' && s.status == 'playing') {
      final ok = await confirm(context, tx('Oyundan çıkarsan bu oyundaki girişin iade edilmez. Çıkılsın mı?'), action: tx('Çık'), destructive: true);
      if (!ok) return;
    }
    _closing = true;
    try {
      await GcApi.leave(s.id);
    } catch (_) {/* sunucu zamanlayıcısı süre sonunda kurala göre kapatır */}
    if (mounted) Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _close();
      },
      child: Scaffold(
        backgroundColor: Colors.black,
        body: SafeArea(
          child: Stack(children: [
            if (!_failed) WebViewWidget(controller: _wv),
            if (_failed)
              Center(
                child: Column(mainAxisSize: MainAxisSize.min, children: [
                  const Icon(Icons.wifi_off, color: Pal.textDim, size: 40),
                  const SizedBox(height: 10),
                  Text(tx('Oyun açılamadı. Bağlantını kontrol edip yeniden dene.'), style: const TextStyle(color: Pal.text), textAlign: TextAlign.center),
                  const SizedBox(height: 12),
                  FilledButton(onPressed: _retry, child: Text(tx('Yeniden dene'))),
                ]),
              ),
            if (!_failed && !_ready)
              ValueListenableBuilder<int>(
                valueListenable: _progress,
                builder: (ctx, p, child) => Positioned(
                  left: 0, right: 0, top: 0,
                  child: LinearProgressIndicator(value: p >= 100 ? null : p / 100, minHeight: 3, color: Pal.cyan, backgroundColor: Colors.transparent),
                ),
              ),
            Positioned(
              right: 6, top: 6,
              child: Material(
                color: Colors.black54,
                shape: const CircleBorder(),
                child: IconButton(tooltip: tx('Kapat'), icon: const Icon(Icons.close, color: Colors.white, size: 20), onPressed: _close),
              ),
            ),
          ]),
        ),
      ),
    );
  }
}
