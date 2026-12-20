// Paketli görsellerin şifreli taşınması: derlemede şifrelenen dosya uygulamada çözülüp gerçekten görüntüye dönüşmeli.
import 'dart:ui' as ui;

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:trlive_asset_cipher/asset_cipher.dart';
import 'package:tr_live/services/secure_assets.dart';

class _MemBundle extends CachingAssetBundle {
  _MemBundle(this.files);
  final Map<String, Uint8List> files;
  @override
  Future<ByteData> load(String key) async {
    final f = files[key];
    if (f == null) return rootBundle.load(key); // AssetManifest.bin gibi gerçek dosyalar
    return ByteData.sublistView(f);
  }
}

Future<Uint8List> _png() async {
  final rec = ui.PictureRecorder();
  Canvas(rec).drawRect(const Rect.fromLTWH(0, 0, 4, 3), Paint()..color = const Color(0xFFFF0000));
  final img = await rec.endRecording().toImage(4, 3);
  return (await img.toByteData(format: ui.ImageByteFormat.png))!.buffer.asUint8List();
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('şifreli görsel çözülür ve çizilir; düz dosya olduğu gibi geçer', (tester) async {
    await tester.runAsync(() async {
      final png = await _png();
      final sealed = sealAsset(png, assetKey(), Uint8List(12)..[3] = 9);
      expect(sealed.sublist(0, 4), [0x54, 0x52, 0x4c, 0x41]);
      expect(String.fromCharCodes(sealed.sublist(18, 21)) == 'PNG', isFalse, reason: 'şifreli dosyada PNG imzası görünmemeli');
      final bundle = SecureAssetBundle(_MemBundle({'a.png': sealed, 'plain.json': Uint8List.fromList('{"x":1}'.codeUnits)}));

      final buf = await bundle.loadBuffer('a.png');
      final codec = await ui.instantiateImageCodecFromBuffer(buf);
      final frame = await codec.getNextFrame();
      expect(frame.image.width, 4);
      expect(frame.image.height, 3);
      expect(await bundle.loadString('plain.json'), '{"x":1}');

      // Büyük dosya (arka iş parçacığı yolu)
      final big = Uint8List.fromList(List.generate(600 * 1024, (i) => i & 0xff));
      final bigBundle = SecureAssetBundle(_MemBundle({'b.bin': sealAsset(big, assetKey(), Uint8List(12))}));
      final out = Uint8List.sublistView(await bigBundle.load('b.bin'));
      expect(out.length, big.length);
      expect(out[123457], big[123457]);
    });
  });

  testWidgets('Image.asset kök paketten (DefaultAssetBundle) okuyunca şifreli görsel hatasız çizilir', (tester) async {
    late final Uint8List sealed;
    await tester.runAsync(() async => sealed = sealAsset(await _png(), assetKey(), Uint8List(12)));
    final bundle = SecureAssetBundle(_MemBundle({'assets/images/x.png': sealed}));
    await tester.pumpWidget(DefaultAssetBundle(
      bundle: bundle,
      child: const Directionality(textDirection: TextDirection.ltr, child: Image(image: AssetImage('assets/images/x.png'))),
    ));
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 300)));
    await tester.pump();
    expect(tester.takeException(), isNull);
    final RawImage raw = tester.widget(find.byType(RawImage));
    expect(raw.image?.width, 4);
  });
}
