// Ekran görüntüsü düzeneği: bileşeni gerçek yazı tipi ve görsellerle çizer, PNG olarak yazar.
// Yalnız `--dart-define=SHOTS=<klasör>` verilince çalışır (CI'da atlanır).
//   flutter test test/visual --dart-define=SHOTS=/tmp/shots --dart-define=FLUTTER_ROOT=$(dirname $(dirname $(which flutter)))
import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/l10n/delegates.dart';
import 'package:tr_live/l10n/l10n.dart';
import 'package:tr_live/widgets/app_theme.dart';
import 'package:tr_live/widgets/net_image.dart';
import 'package:tr_live/widgets/tr_localizations.dart';
import '../support/secure_root.dart';

const shotsDir = String.fromEnvironment('SHOTS');
const _flutterRoot = String.fromEnvironment('FLUTTER_ROOT');

/// `--dart-define=APP_LANG=ar`: ekran o dilde çizilir (Arapça sağdan sola).
const _lang = String.fromEnvironment('APP_LANG', defaultValue: 'tr');
bool get shotsOn => shotsDir.isNotEmpty;

bool _fontsLoaded = false;

Future<ByteData> _bytes(String path) async => ByteData.view(Uint8List.fromList(await File(path).readAsBytes()).buffer);

Future<void> loadShotFonts() async {
  if (_fontsLoaded) return;
  final dir = '$_flutterRoot/bin/cache/artifacts/material_fonts';
  final roboto = FontLoader('Roboto');
  for (final w in ['Regular', 'Medium', 'Bold', 'Black', 'Light']) {
    roboto.addFont(_bytes('$dir/Roboto-$w.ttf'));
  }
  await roboto.load();
  const emoji = '/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf';
  if (File(emoji).existsSync()) await (FontLoader('Noto Color Emoji')..addFont(_bytes(emoji))).load();
  const signs = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'; // ✓ gibi işaretler (telefonda sistem yazı tipinden gelir)
  if (File(signs).existsSync()) await (FontLoader('DejaVu Sans')..addFont(_bytes(signs))).load();
  const cjk = '/usr/share/fonts/truetype/fonts-japanese-gothic.ttf'; // 《 》 gibi işaretler (telefonda sistem yazı tipinden gelir)
  if (File(cjk).existsSync()) await (FontLoader('IPAGothic')..addFont(_bytes(cjk))).load();
  await (FontLoader('MaterialIcons')..addFont(_bytes('$dir/MaterialIcons-Regular.otf'))).load();
  _fontsLoaded = true;
}

/// [child]'ı telefon boyutunda (varsayılan 390x844 dp, 2x) çizer ve `<SHOTS>/<name>.png` olarak yazar.
/// [settle]: sonradan açılan pencerenin fotoğrafları da çözülsün diye kaç tur beklenir. [before]: resimden önce ekranda yapılacaklar.
Future<void> shot(WidgetTester tester, String name, Widget child, {Size size = const Size(390, 844), double dpr = 2, int settle = 16, Future<void> Function()? before}) async {
  debugDisableShadows = false; // gölgeler telefondaki gibi yumuşak çizilsin
  await tester.runAsync(loadShotFonts);
  tester.view.physicalSize = size * dpr;
  tester.view.devicePixelRatio = dpr;
  addTearDown(tester.view.reset);
  L10n.lang.value = _lang;
  addTearDown(() => L10n.lang.value = 'tr');
  final key = GlobalKey();
  final theme = buildAppTheme();
  await tester.pumpWidget(RepaintBoundary(
    key: key,
    child: MaterialApp(
      debugShowCheckedModeBanner: false,
      theme: theme.copyWith(
        textTheme: theme.textTheme.apply(fontFamilyFallback: const ['DejaVu Sans', 'Noto Color Emoji', 'IPAGothic']),
        // Başlık stili yazı tipi adı taşımaz: telefonda sistem yazı tipi, deneme ortamında kutucuk çizilirdi.
        appBarTheme: theme.appBarTheme.copyWith(titleTextStyle: theme.appBarTheme.titleTextStyle?.copyWith(fontFamily: 'Roboto')),
      ),
      locale: const Locale(_lang),
      supportedLocales: const [Locale(_lang)],
      localizationsDelegates: const [
        TrMaterialLocalizations.delegate,
        TrMaterialLocalizations.cupertinoDelegate,
        AppFallbackLocalizations.material,
        AppFallbackLocalizations.cupertino,
        AppFallbackLocalizations.widgets,
      ],
      builder: secureAssetsBuilder,
      home: child,
    ),
  ));
  await tester.pump();
  await before?.call();
  // Görselleri çöz (test ortamında gerçek zamanlı bekleme gerekir).
  await tester.runAsync(() async {
    for (final e in find.byType(Image).evaluate()) {
      final img = e.widget as Image;
      if (img.image is NetImage) continue; // yükleme test saatinde başladı: aşağıdaki döngü ilerletir
      try {
        // Hareketli görsel ilk karesini ancak ekran ilerleyince verir: sonsuza dek beklenmez, aşağıdaki döngü gösterir.
        await precacheImage(img.image, e).timeout(const Duration(seconds: 1));
      } catch (_) {}
    }
    await Future<void>.delayed(const Duration(milliseconds: 50));
  });
  // Dosyadan okunan görseller (NetImage) ve sonradan çözülen süsler: gerçek süre ile test saati sırayla ilerletilir.
  for (var i = 0; i < settle; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 15)));
    await tester.pump();
  }
  await tester.pump(const Duration(milliseconds: 400));
  await tester.pump(const Duration(milliseconds: 400));
  final boundary = key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
  debugDisableShadows = true;
  final png = await tester.runAsync(() async {
    final ui.Image im = await boundary.toImage(pixelRatio: dpr);
    final b = await im.toByteData(format: ui.ImageByteFormat.png);
    return b!.buffer.asUint8List();
  });
  Directory(shotsDir).createSync(recursive: true);
  File('$shotsDir/$name.png').writeAsBytesSync(png!);
}
