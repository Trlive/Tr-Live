import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/painting.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_vap_kit/flutter_vap_kit.dart';
import 'package:tr_live/services/media_vault.dart';
import 'package:tr_live/widgets/svga_lite.dart';
import 'package:tr_live/widgets/svga_path.dart';

// ── Küçük protobuf yazıcı: gerçek bir SVGA 2.x dosyası (zlib + protobuf) üretmek için ───────────────────────
List<int> _varint(int v) {
  final out = <int>[];
  while (v >= 0x80) {
    out.add((v & 0x7f) | 0x80);
    v >>= 7;
  }
  out.add(v);
  return out;
}

List<int> _f32(int field, double v) => [..._varint(field << 3 | 5), ...(ByteData(4)..setFloat32(0, v, Endian.little)).buffer.asUint8List()];
List<int> _vi(int field, int v) => [..._varint(field << 3), ..._varint(v)];
List<int> _ld(int field, List<int> body) => [..._varint(field << 3 | 2), ..._varint(body.length), ...body];
List<int> _str(int field, String s) => _ld(field, utf8.encode(s));

List<int> _transform(List<double> m) => [for (var i = 0; i < 6; i++) ..._f32(i + 1, m[i])];
const _id = <double>[1, 0, 0, 1, 0, 0];

List<int> _frame({double alpha = 1, double w = 0, double h = 0, List<double> m = _id, String? clip, List<List<int>> shapes = const []}) => [
      ..._f32(1, alpha),
      ..._ld(2, [..._f32(3, w), ..._f32(4, h)]),
      ..._ld(3, _transform(m)),
      if (clip != null) ..._str(4, clip),
      for (final s in shapes) ..._ld(5, s),
    ];

List<int> _rgba(double r, double g, double b, double a) => [..._f32(1, r), ..._f32(2, g), ..._f32(3, b), ..._f32(4, a)];

List<int> _shape({int type = 0, String? d, List<double>? rect, List<double>? ellipse, List<int>? fill, List<int>? stroke, double strokeWidth = 0}) => [
      ..._vi(1, type),
      if (d != null) ..._ld(2, _str(1, d)),
      if (rect != null) ..._ld(3, [for (var i = 0; i < rect.length; i++) ..._f32(i + 1, rect[i])]),
      if (ellipse != null) ..._ld(4, [for (var i = 0; i < ellipse.length; i++) ..._f32(i + 1, ellipse[i])]),
      if (fill != null || stroke != null)
        ..._ld(10, [if (fill != null) ..._ld(1, fill), if (stroke != null) ..._ld(2, stroke), if (strokeWidth > 0) ..._f32(3, strokeWidth)]),
    ];

List<int> _sprite(String key, List<List<int>> frames, {String? matte}) => [
      ..._str(1, key),
      for (final f in frames) ..._ld(2, f),
      if (matte != null) ..._str(3, matte),
    ];

/// Ses izi: baytları görsel tablosunda [key] adıyla durur, [start]..[end] kareleri arasında çalar.
List<int> _audio(String key, int start, int end, {int from = 0}) => [..._str(1, key), ..._vi(2, start), ..._vi(3, end), ..._vi(4, from), ..._vi(5, 900)];

Uint8List _svga({required int frames, Map<String, List<int>> images = const {}, required List<List<int>> sprites, List<List<int>> audios = const []}) {
  final movie = <int>[
    ..._str(1, '2.0.0'),
    ..._ld(2, [..._f32(1, 100), ..._f32(2, 100), ..._vi(3, 20), ..._vi(4, frames)]),
    for (final e in images.entries) ..._ld(3, [..._str(1, e.key), ..._ld(2, e.value)]),
    for (final s in sprites) ..._ld(4, s),
    for (final a in audios) ..._ld(5, a),
  ];
  return Uint8List.fromList(ZLibCodec().encode(movie));
}

Future<List<int>> _png(int w, int h, Color c) async {
  final rec = ui.PictureRecorder();
  Canvas(rec).drawRect(Rect.fromLTWH(0, 0, w.toDouble(), h.toDouble()), Paint()..color = c);
  final img = await rec.endRecording().toImage(w, h);
  final data = await img.toByteData(format: ui.ImageByteFormat.png);
  img.dispose();
  return data!.buffer.asUint8List();
}

/// [frame] karesindeki (x, y) pikselinin RGBA değeri (100×100 tuval).
Future<List<int> Function(int x, int y)> _render(File f, int frame, {SvgaFill? fill}) async {
  final m = await SvgaMovie.acquire(MediaFile(f));
  final img = await svgaRenderFrame(m, frame, const Size(100, 100), fill: fill);
  final data = (await img.toByteData(format: ui.ImageByteFormat.rawRgba))!;
  img.dispose();
  m.release();
  return (x, y) {
    final o = (y * 100 + x) * 4;
    return [data.getUint8(o), data.getUint8(o + 1), data.getUint8(o + 2), data.getUint8(o + 3)];
  };
}

const red = [255, 0, 0, 255];
const green = [0, 255, 0, 255];
const blue = [0, 0, 255, 255];
const white = [255, 255, 255, 255];
const clear = [0, 0, 0, 0];

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late Directory dir;
  var n = 0;
  setUp(() async => dir = await Directory.systemTemp.createTemp('svga'));
  tearDown(() => dir.delete(recursive: true));

  Future<File> write(Uint8List bytes) async {
    final f = File('${dir.path}/t${n++}.svga');
    await f.writeAsBytes(bytes);
    return f;
  }

  group('SVGA vektör şekiller', () {
    testWidgets('dikdörtgen, elips ve yol dolgusu çizilir; KEEP karesi önceki şekilleri korur', (tester) async {
      await tester.runAsync(() async {
        final shapes = [
          _shape(type: 1, rect: [0, 0, 50, 50, 0], fill: _rgba(1, 0, 0, 1)),
          _shape(type: 2, ellipse: [75, 25, 10, 10], fill: _rgba(0, 1, 0, 1)),
          _shape(d: 'M0 60 L40 60 l0 40 H0 Z', fill: _rgba(0, 0, 1, 1)),
        ];
        final f = await write(_svga(frames: 2, sprites: [
          _sprite('vec', [
            _frame(shapes: shapes), // yerleşim 0×0: yalnız şekil katmanı da çizilmeli
            _frame(shapes: [_shape(type: 3)]), // KEEP
          ]),
        ]));
        for (final frame in [0, 1]) {
          final px = await _render(f, frame);
          expect(px(10, 10), red, reason: 'kare $frame dikdörtgen');
          expect(px(75, 25), green, reason: 'kare $frame elips');
          expect(px(20, 80), blue, reason: 'kare $frame yol');
          expect(px(80, 80), clear, reason: 'kare $frame boş alan');
        }
      });
    });

    testWidgets('çizgi (stroke) ve 0..255 ölçekli renk', (tester) async {
      await tester.runAsync(() async {
        final f = await write(_svga(frames: 1, sprites: [
          _sprite('line', [
            _frame(shapes: [_shape(d: 'M10 50 L90 50', stroke: _rgba(255, 255, 255, 255), strokeWidth: 10)]),
          ]),
        ]));
        final px = await _render(f, 0);
        expect(px(50, 50), white);
        expect(px(50, 30), clear);
      });
    });

    testWidgets('kare saydamlığı şekil rengine uygulanır', (tester) async {
      await tester.runAsync(() async {
        final f = await write(_svga(frames: 1, sprites: [
          _sprite('half', [
            _frame(alpha: 0.5, shapes: [_shape(type: 1, rect: [0, 0, 100, 100, 0], fill: _rgba(1, 0, 0, 1))]),
          ]),
        ]));
        final px = await _render(f, 0);
        expect(px(50, 50)[3], inInclusiveRange(120, 135));
      });
    });
  });

  group('SVGA kırpma ve maske', () {
    testWidgets('kırpma yolu (clipPath) yalnızca yolun içini gösterir', (tester) async {
      await tester.runAsync(() async {
        final f = await write(_svga(frames: 1, images: {'pic': await _png(10, 10, const Color(0xFFFFFFFF))}, sprites: [
          _sprite('pic', [_frame(w: 100, h: 100, clip: 'M50 50 L100 50 L100 100 L50 100 Z')]),
        ]));
        final px = await _render(f, 0);
        expect(px(75, 75), white);
        expect(px(25, 25), clear);
      });
    });

    testWidgets('".matte" adlı maske katmanının görseli son eksiz anahtardan bulunur', (tester) async {
      await tester.runAsync(() async {
        final f = await write(_svga(frames: 1, images: {
          'content': await _png(10, 10, const Color(0xFFFF0000)),
          'mask': await _png(10, 10, const Color(0xFFFFFFFF)),
        }, sprites: [
          _sprite('content', [_frame(w: 100, h: 100)], matte: 'mask.matte'),
          _sprite('mask.matte', [_frame(w: 100, h: 50)]), // üst yarı
        ]));
        final px = await _render(f, 0);
        expect(px(50, 25), red, reason: 'maskenin opak olduğu yerde içerik görünür');
        expect(px(50, 75), clear, reason: 'maskenin dışında içerik görünmez');
      });
    });

    testWidgets('birden çok şekilden oluşan maske, şekillerin BİRLEŞİMİ olarak uygulanır', (tester) async {
      await tester.runAsync(() async {
        final f = await write(_svga(frames: 1, images: {'content': await _png(10, 10, const Color(0xFFFF0000))}, sprites: [
          _sprite('content', [_frame(w: 100, h: 100)], matte: 'm.matte'),
          _sprite('m.matte', [
            _frame(shapes: [
              _shape(type: 1, rect: [0, 0, 40, 40, 0], fill: _rgba(1, 1, 1, 1)),
              _shape(type: 1, rect: [60, 60, 40, 40, 0], fill: _rgba(1, 1, 1, 1)),
            ]),
          ]),
        ]));
        final px = await _render(f, 0);
        expect(px(20, 20), red);
        expect(px(80, 80), red);
        expect(px(50, 50), clear);
      });
    });
  });

  group('SVGA içindeki ses, ad ve avatar', () {
    testWidgets('ses izi okunur, resim sanılmaz; en uzun iz ve başlama anı seçilir', (tester) async {
      await tester.runAsync(() async {
        final long = List.generate(400, (i) => i & 255), short = List.filled(300, 7);
        final f = await write(_svga(
          frames: 40,
          images: {'pic': await _png(10, 10, const Color(0xFFFF0000)), 'ding': short, 'muzik': long},
          sprites: [_sprite('pic', [_frame(w: 100, h: 100)])],
          audios: [_audio('ding', 0, 5), _audio('muzik', 10, 40, from: 250), _audio('yok', 0, 40)],
        ));
        final head = await SvgaMovie.headOf(MediaFile(f));
        expect(head.sound!.bytes, long);
        expect(head.sound!.delay, const Duration(milliseconds: 500), reason: '10. kare, saniyede 20 kare');
        expect(head.sound!.from, const Duration(milliseconds: 250));
        final path = '${dir.path}/s.mp3';
        final s = await head.sound!.save(path);
        expect((s.path, s.delay, s.from), (path, const Duration(milliseconds: 500), const Duration(milliseconds: 250)));
        expect(await File(path).readAsBytes(), long);
        expect((await _render(f, 0))(50, 50), red);
        final silent = await write(_svga(frames: 1, images: {'pic': await _png(4, 4, const Color(0xFFFF0000))}, sprites: [_sprite('pic', [_frame(w: 9, h: 9)])]));
        expect((await SvgaMovie.headOf(MediaFile(silent))).sound, isNull);
      });
    });

    testWidgets('avatar daire içinde, ad yazıyla çizilir; içeriği olmayan alanda örnek kişi görünmez', (tester) async {
      await tester.runAsync(() async {
        final sample = await _png(10, 10, const Color(0xFF00FF00));
        final f = await write(_svga(frames: 1, images: {'avatar_left': sample, 'avatar_right': sample, '昵称': sample, 'pic': sample}, sprites: [
          _sprite('avatar_left', [_frame(w: 40, h: 40)]),
          _sprite('avatar_right', [_frame(w: 40, h: 40, m: const [1, 0, 0, 1, 60, 0])]),
          _sprite('昵称', [_frame(w: 100, h: 30, m: const [1, 0, 0, 1, 0, 60])]),
          _sprite('pic', [_frame(w: 10, h: 10, m: const [1, 0, 0, 1, 45, 45])]),
        ]));
        final slots = (await SvgaMovie.headOf(MediaFile(f))).slots;
        expect(slots, const [
          VapFusionSlot('avatar_left', VapFusionKind.image),
          VapFusionSlot('avatar_right', VapFusionKind.image),
          VapFusionSlot('昵称', VapFusionKind.text),
        ]);
        final fill = await SvgaFill.of(slots, images: {'avatar_left': Uint8List.fromList(await _png(8, 8, const Color(0xFFFF0000)))}, texts: const {'昵称': 'Ayşe'});
        final px = await _render(f, 0, fill: fill);
        expect(px(20, 20), red, reason: 'avatar');
        expect(px(1, 1), clear, reason: 'daire dışı');
        expect(px(80, 20), clear, reason: 'alıcı yok: örnek resim gizlenir');
        expect(px(50, 50), green, reason: 'süsleme aynen');
        expect(px(2, 62), clear, reason: 'örnek yazı resmi gizlenir');
        var ink = 0;
        for (var x = 0; x < 100; x++) {
          for (var y = 60; y < 90; y++) {
            if (px(x, y)[3] > 128) ink++;
          }
        }
        expect(ink, greaterThan(60), reason: 'ad yazılmalı');
        fill.dispose();
        expect((await _render(f, 0))(80, 20), green, reason: 'kişi bilgisi yoksa dosya olduğu gibi');
      });
    });

    testWidgets('bozuk avatar animasyonu durdurmaz', (tester) async {
      await tester.runAsync(() async {
        const slots = [VapFusionSlot('avatar', VapFusionKind.image)];
        final fill = await SvgaFill.of(slots, images: {'avatar': Uint8List.fromList([1, 2, 3])});
        expect(fill.images, isEmpty);
        expect(fill.hidden, {'avatar'});
      });
    });

    testWidgets('çizimin yeri ölçülür; kenara değen ya da vektör dosyada bilinmiyor sayılır', (tester) async {
      await tester.runAsync(() async {
        final pic = {'pic': await _png(4, 4, const Color(0xFFFF0000))};
        final f = await write(_svga(frames: 2, images: pic, sprites: [
          _sprite('pic', [_frame(w: 20, h: 20, m: const [1, 0, 0, 1, 10, 30]), _frame(w: 20, h: 20, m: const [2, 0, 0, 2, 40, 50])]),
          _sprite('pic', [_frame(alpha: 0, w: 100, h: 100), _frame(alpha: 0, w: 100, h: 100)]), // görünmeyen katman
        ]));
        final c = (await SvgaMovie.headOf(MediaFile(f))).canvas;
        expect((c.width, c.height, c.known), (100, 100, true));
        expect([c.box.left, c.box.top, c.box.right, c.box.bottom], [for (final v in const [.1, .3, .8, .9]) closeTo(v, 1e-6)]);
        final edge = await write(_svga(frames: 1, images: pic, sprites: [_sprite('pic', [_frame(w: 100, h: 20)])]));
        expect((await SvgaMovie.headOf(MediaFile(edge))).canvas.known, isFalse);
        final vector = await write(_svga(frames: 1, sprites: [_sprite('v', [_frame(shapes: [_shape(type: 1, rect: [10, 10, 9, 9, 0], fill: _rgba(1, 0, 0, 1))])])]));
        expect((await SvgaMovie.headOf(MediaFile(vector))).canvas.known, isFalse);
      });
    });
  });

  group('SVG yol ayrıştırıcısı', () {
    List<double> ops(String d) => SvgPathOps.parse(d).toList();

    test('göreli komutlar, H/V ve kapatma mutlak koordinata çevrilir', () {
      expect(ops('m10 10 l5 0 v5 h-5 z'), [0, 10, 10, 1, 15, 10, 1, 15, 15, 1, 10, 15, 5]);
    });

    test('M sonrasındaki sayı çiftleri çizgi sayılır; ayırıcısız sayılar ayrışır', () {
      expect(ops('M0,0 10,0 10-10'), [0, 0, 0, 1, 10, 0, 1, 10, -10]);
      expect(ops('M.5.5L1e1-1.5e0'), [0, 0.5, 0.5, 1, 10, -1.5]);
    });

    test('S ve T önceki kontrol noktasını yansıtır', () {
      expect(ops('M0 0 C0 10 10 10 10 0 S20 -10 20 0'), [0, 0, 0, 2, 0, 10, 10, 10, 10, 0, 2, 10, -10, 20, -10, 20, 0]);
      expect(ops('M0 0 Q5 10 10 0 T20 0'), [0, 0, 0, 3, 5, 10, 10, 0, 3, 15, -10, 20, 0]);
    });

    test('yay bayrakları ayırıcısız yazılabilir', () {
      expect(ops('M0 0 a5 5 0 1010 0'), [0, 0, 0, 4, 10, 0, 5, 5, 0, 1, 0]);
    });

    test('bozuk veri: okunabilen kısım döner, sınır aşılmaz', () {
      expect(ops('M0 0 L10'), [0, 0, 0]);
      expect(ops('M0 0 X5 5'), [0, 0, 0]);
      expect(ops(''), isEmpty);
      final long = 'M0 0${' L1 1' * 30000}';
      expect(SvgPathOps.parse(long, maxOps: 100).length, lessThanOrEqualTo(3 * 100));
    });

    testWidgets('yay ve kesikli çizgi geçerli yol üretir', (tester) async {
      final p = buildSvgPath(SvgPathOps.parse('M0 50 A50 50 0 0 1 100 50'));
      expect(p.getBounds().top, closeTo(0, 0.5));
      final dashed = dashSvgPath(buildSvgPath(SvgPathOps.parse('M0 0 L100 0')), 10, 10, 0);
      final total = dashed.computeMetrics().fold<double>(0, (a, m) => a + m.length);
      expect(total, closeTo(50, 0.5));
    });
  });
}
