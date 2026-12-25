import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:webview_flutter/webview_flutter.dart';
import '../hybrid/webview/webview_release.dart';
import '../l10n/l10n.dart';
import '../services/api.dart' show ApiException;
import '../services/session.dart';
import '../widgets/app_theme.dart';
import '../widgets/common.dart';
import '../widgets/external_webview.dart' show openActivity;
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
///
/// Görünüm (eski Etkinlikler gibi): odada alttan açılan pencere ([sheet], oda ve sesi üstte görünmeye devam eder),
/// oda dışında tam ekran. Açmak için [openGcLauncher] kullanılır.
class GcLauncherScreen extends StatefulWidget {
  final GcSession session;
  final GcLaunch launch;
  final bool sheet;
  const GcLauncherScreen({super.key, required this.session, required this.launch, this.sheet = false});

  @override
  State<GcLauncherScreen> createState() => _GcLauncherScreenState();
}

class _GcLauncherScreenState extends State<GcLauncherScreen> with WidgetsBindingObserver {
  late final WebViewController _wv;
  late final String _nonce = GcBridge.newNonce();
  final GcBridgeGate _gate = GcBridgeGate();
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
    if (_launch.orientation == 'landscape' && !widget.sheet) {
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
    // Uygulama dikey kilitlidir (main.dart). Buraya bütün yönler yazılınca, bir kez oyun açıp kapatan kişide kilit
    // kalkıyor, oda ve sohbet ekranları telefon yan yatınca dönüyordu.
    SystemChrome.setPreferredOrientations(const [DeviceOrientation.portraitUp]);
    // Oyun sayfası hemen boşaltılır: oyun sesi ve zamanlayıcıları oda sesinin üstünde sürmesin.
    unawaited(releaseWebView(_wv, channels: const ['TRGameCenter']));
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
    _readyTimeout = Timer(GcBridge.readyTimeout, () {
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
    final msg = GcBridge.parse(m.message);
    final type = GcBridge.accept(msg, _nonce);
    if (type == null || !_gate.allow(type)) return;
    switch (type) {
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
    // Masasız oyunda (King, Kedi) da açık turdaki giriş, oyunu kapatınca geri gelmez.
    if ((s.mode != 'solo' || s.direct) && s.economy != 'free' && s.status == 'playing') {
      final ok = await confirm(context, tx('Oyundan çıkarsan bu oyundaki girişin iade edilmez. Çıkılsın mı?'), action: tx('Çık'), destructive: true);
      if (!ok) return;
    }
    _closing = true;
    // Bağlantı yoksa pencere 20 sn kapanmıyordu: en çok 1,5 sn beklenir, istek arkada sürer.
    try {
      await GcApi.leave(s.id).timeout(const Duration(milliseconds: 1500));
    } catch (_) {/* sunucu zamanlayıcısı süre sonunda kurala göre kapatır */}
    if (mounted) Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final body = Stack(children: [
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
      if (!widget.sheet)
        Positioned(
          right: 6, top: 6,
          child: Material(
            color: Colors.black54,
            shape: const CircleBorder(),
            child: IconButton(tooltip: tx('Kapat'), icon: const Icon(Icons.close, color: Colors.white, size: 20), onPressed: _close),
          ),
        ),
    ]);
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _close();
      },
      child: widget.sheet
          ? Material(
              color: Colors.black,
              child: Column(children: [
                // Pencere başlığı: oyun adı + kapat (sayfanın kendi kaydırmasıyla çakışmasın diye sürükleme yok).
                Container(
                  height: 44,
                  padding: const EdgeInsets.only(left: 16, right: 4),
                  color: Pal.bg,
                  child: Row(children: [
                    const Icon(Icons.sports_esports, color: Pal.cyan, size: 20),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        _launch.title.isNotEmpty ? _launch.title : widget.session.gameTitle,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(color: Pal.text, fontWeight: FontWeight.w800, fontSize: 15),
                      ),
                    ),
                    IconButton(tooltip: tx('Kapat'), icon: const Icon(Icons.close, color: Pal.textDim), onPressed: _close),
                  ]),
                ),
                Expanded(child: body),
              ]),
            )
          : Scaffold(backgroundColor: Colors.black, body: SafeArea(child: body)),
    );
  }
}

/// Oyunu açar: [inRoom] ise odanın üstünde alttan açılan pencere (ekranın %70'i; oda üstte görünür, oda sesi sürer),
/// değilse tam ekran. Eski Etkinlikler ile aynı davranış; güvenlik kuralları ([GcLauncherScreen]) ikisinde de aynı.
/// Etkinlik oyununu (Kedi Çarkı vb.) açar: odadaysa alttan pencere (oda sesi sürer), değilse tam ekran. Coin ve sonuç
/// etkinlik sisteminde; Game Center yalnız kapıdır. Açılış adresinde kişisel bilgi yoktur (sunucu boş doldurur).
Future<void> openGcActivity(BuildContext context, GcGame game, {String? roomId}) => openActivity(
      context, game.id,
      roomId: roomId, path: '/api/game-center/activities/${game.id}/launch', mode: roomId != null ? 'sheet' : 'full', sheetHeight: 0.7,
    );

/// Masasız oyunu (King, Kedi) açar: odadaysa alttan pencere (oda sesi sürer), değilse tam ekran.
/// Masa, giriş seçimi ve Coin onayı yoktur; giriş oyun içinde tura katılınca sunucuda düşer.
/// Bu çalıştırmada onay verilen sağlayıcı sonuçlu oyunlar (uygulama yeniden açılınca yeniden sorulur). Onay hesaba aittir:
/// aynı telefonda başka hesapla girilirse yeniden sorulur.
final Set<String> _outcomeConsent = {};

/// Yavaş bağlantıda düğmeye iki kez dokunulursa ikinci oyun penceresi açılmasın.
bool _directOpening = false;

Future<void> openGcDirect(BuildContext context, GcGame game, {required bool inRoom, VoidCallback? onAccessLost}) async {
  if (_directOpening) return;
  _directOpening = true;
  try {
    await _openGcDirect(context, game, inRoom: inRoom, onAccessLost: onAccessLost);
  } finally {
    _directOpening = false;
  }
}

Future<void> _openGcDirect(BuildContext context, GcGame game, {required bool inRoom, VoidCallback? onAccessLost}) async {
  final consent = '${Session.id}:${game.id}';
  // Sağlayıcı sonuçlu oyun: oyun içindeki her tur Coin bakiyesinden harcanır. Oyuncu bunu açıkça onaylamadan oyun açılmaz.
  if (game.outcome && !_outcomeConsent.contains(consent)) {
    final range = game.spendMin.isNotEmpty && game.spendMax.isNotEmpty
        ? tx('Tur başına harcama {a}–{b} Coin.', {'a': gcCoins(game.spendMin), 'b': gcCoins(game.spendMax)})
        : '';
    final ok = await confirm(
      context,
      '${tx('Bu oyunda her tur Coin bakiyenden harcanır; kazancı oyunun sonucu belirler ve bakiyene eklenir. Harcanan Coin geri alınamaz (tur iptal olursa iade edilir).')}'
      '${range.isEmpty ? '' : '\n\n$range'}\n\n${tx('Bütün hareketler Coin geçmişinde görünür.')}',
      action: tx('Anladım, aç'),
    );
    if (!ok || !context.mounted) return;
    _outcomeConsent.add(consent);
  }
  try {
    final o = await GcApi.open(game.id);
    if (!context.mounted) return;
    await openGcLauncher(context, o.session, o.launch, inRoom: inRoom);
  } on ApiException catch (e) {
    if (context.mounted) toast(context, e.message, error: true);
    if (GcApi.accessLost(e)) onAccessLost?.call(); // gizlenen oyunun kartı listeden kalkar
  }
}

Future<void> openGcLauncher(BuildContext context, GcSession session, GcLaunch launch, {required bool inRoom}) {
  if (!inRoom) {
    return Navigator.of(context).push(MaterialPageRoute(builder: (_) => GcLauncherScreen(session: session, launch: launch)));
  }
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    isDismissible: false, // dışarı dokununca oyun kapanmasın; kapatma düğmesi ve geri tuşu çıkışı sorar
    enableDrag: false,
    backgroundColor: Colors.transparent,
    builder: (sheet) => Container(
      height: MediaQuery.sizeOf(sheet).height * 0.7,
      clipBehavior: Clip.antiAlias,
      decoration: const BoxDecoration(color: Colors.black, borderRadius: BorderRadius.vertical(top: Radius.circular(22))),
      child: GcLauncherScreen(session: session, launch: launch, sheet: true),
    ),
  );
}
