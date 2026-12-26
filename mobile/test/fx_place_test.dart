import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;
import 'dart:ui';

import 'package:flutter/painting.dart' show BoxFit;
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_vap_kit/flutter_vap_kit.dart';
import 'package:tr_live/services/fx_place.dart';

// Tuval ve kutular gerçek hediye dosyalarından ölçüldü (docs/HEDIYE_MEDYA.md).
FxCanvas canvas(double w, double h, List<int> box, List<int> body, [String cut = '']) {
  Rect r(List<int> v) => Rect.fromLTRB(v[0] / 1000, v[1] / 1000, v[2] / 1000, v[3] / 1000);
  return FxCanvas(w, h, box: r(box), body: r(body), known: true, left: cut.contains('l'), top: cut.contains('t'), right: cut.contains('r'), bottom: cut.contains('b'));
}

final bag = canvas(750, 1624, [141, 115, 902, 960], [250, 470, 772, 825]); // Noel çuvalı: gövde aşağıda, kıvılcımlar yukarıda
final chime = canvas(750, 1624, [87, 265, 978, 765], [207, 345, 815, 685]); // rüzgâr çanı
final medal = canvas(500, 500, [45, 100, 955, 930], [135, 195, 865, 845]);
final rocket = canvas(750, 1334, [9, 5, 991, 995], [152, 150, 821, 860], 'l');
final wings = canvas(750, 1624, [11, 10, 1000, 875], [43, 30, 957, 855], 'r'); // bütün ekrana yayılan süsleme
final butterfly = canvas(750, 1624, [0, 185, 1000, 1000], [109, 370, 891, 720], 'lr');
final strip = canvas(750, 200, [5, 132, 995, 849], [95, 283, 725, 698], 'l');

const phone = Size(360, 800);
const shortPhone = Size(360, 640);
const live = FxStage(keepTop: 288, keepBottom: 46); // yüz ekranın üst %36'sında

double topOf(FxSpot s, Rect part) => s.rect.top + part.top * s.rect.height;
double bottomOf(FxSpot s, Rect part) => s.rect.top + part.bottom * s.rect.height;

void main() {
  group('sesli oda', () {
    test('hediye tasarlandığı ölçüyle ortada, en boy oranı bozulmadan', () {
      final s = FxPlace.place(phone, bag, const FxStage());
      expect(s.rect.width, closeTo(360, 0.01));
      expect(s.rect.height / s.rect.width, closeTo(1624 / 750, 0.0001));
      expect(s.rect.center.dy, closeTo(400, 0.01));
      expect(FxPlace.place(phone, medal, const FxStage()).rect, const Rect.fromLTWH(0, 220, 360, 360));
    });

    test('iki yana uzanan sahne kısa ekranda da kenardan kenara (boşlukta kesik çizgi yok)', () {
      final s = FxPlace.place(shortPhone, butterfly, const FxStage());
      expect((s.rect, s.fit), (Offset.zero & shortPhone, BoxFit.cover));
      // Büyütme çok fazla kesecekse yapılmaz.
      final wide = canvas(600, 1600, [0, 0, 1000, 1000], [0, 0, 1000, 1000], 'lr');
      expect(FxPlace.place(const Size(600, 700), wide, const FxStage()).fit, BoxFit.fill);
    });

    test('üstten sarkan sahne üst kenara, alttan çıkan alt kenara yaslanır', () {
      final curtain = canvas(750, 1000, [50, 0, 950, 600], [50, 0, 950, 500], 't');
      expect(FxPlace.place(phone, curtain, const FxStage()).rect.top, 0);
      final ground = canvas(750, 1000, [50, 300, 950, 1000], [50, 400, 950, 1000], 'b');
      expect(FxPlace.place(phone, ground, const FxStage()).rect.bottom, closeTo(800, 0.01));
    });

    test('ölçüsü bilinmeyen dosya bütün ekrana sığdırılır', () {
      final s = FxPlace.place(phone, null, const FxStage());
      expect((s.rect, s.fit), (Offset.zero & phone, BoxFit.contain));
    });
  });

  group('görüntülü yayın: yayıncının yüzü açık kalır', () {
    test('yüzün altına sığan çizimin tamamı aşağı iner', () {
      for (final c in [chime, medal]) {
        final s = FxPlace.place(phone, c, live);
        expect(topOf(s, c.box), closeTo(288, 0.01));
        expect(bottomOf(s, c.box), lessThanOrEqualTo(792));
        expect(s.rect.width, closeTo(360, 0.01), reason: 'küçülmez');
      }
    });

    test('uzun çizimde gövde yüzün altında başlar; zaten aşağıdaysa yeri değişmez', () {
      final s = FxPlace.place(phone, rocket, live);
      expect(topOf(s, rocket.body), closeTo(288, 0.01));
      expect(FxPlace.place(phone, bag, live).rect, FxPlace.place(phone, bag, const FxStage()).rect);
    });

    test('kısa ekranda gerektiği kadar küçülür ama %80 altına inmez', () {
      const stage = FxStage(keepTop: 230.4, keepBottom: 46);
      final s = FxPlace.place(shortPhone, rocket, stage);
      expect(topOf(s, rocket.body), closeTo(230.4, 0.01));
      expect(bottomOf(s, rocket.body), closeTo(632, 0.01));
      expect(s.rect.height / 640, inInclusiveRange(FxPlace.minScale, 1));
    });

    test('bütün ekrana yayılan ya da üstten sarkan sahne kaydırılmaz', () {
      expect(FxPlace.place(phone, wings, live).rect, FxPlace.place(phone, wings, const FxStage()).rect);
      final lantern = canvas(750, 1000, [50, 0, 950, 600], [50, 0, 950, 500], 't');
      expect(FxPlace.place(phone, lantern, live).rect.top, 0);
    });

    test('ölçülmemiş uzun dosya alta yaslanır, ölçüsüz dosya yüzün altındaki alana sığar', () {
      final s = FxPlace.place(phone, const FxCanvas(750, 1334), live);
      expect(s.rect.bottom, closeTo(800, 0.01));
      expect(FxPlace.place(phone, null, live).rect, const Rect.fromLTRB(0, 288, 360, 754));
    });
  });

  test('oda girişi: basık dosya tam genişlikte şerit, alt çubuğun üstünde', () {
    final s = FxPlace.place(phone, strip, live.forEntrance());
    expect(s.rect, const Rect.fromLTWH(0, 400, 360, 96));
    final low = FxPlace.place(const Size(360, 200), strip, live.forEntrance());
    expect(low.rect.bottom, closeTo(154, 0.01));
    // Uzun giriş dosyası hediye gibi yerleşir.
    expect(FxPlace.place(phone, bag, live.forEntrance()).rect, FxPlace.place(phone, bag, live).rect);
  });

  // Paneldeki ön izleme aynı kuralı kullanır (web/panel/test/fx-place.test.mjs); sunucu ayar kutusunu bu düzende yazar
  // (backend/test/media_vap.test.js). Üçü de aynı dosyayı okur.
  test('ortak örnekler: panelle aynı yer', () {
    final cases = jsonDecode(File('test/fixtures/fx_place_cases.json').readAsStringSync()) as List;
    expect(cases.length, greaterThan(50));
    for (final c in cases.cast<Map<String, dynamic>>()) {
      final screen = Size((c['screen'][0] as num).toDouble(), (c['screen'][1] as num).toDouble());
      final st = c['stage'] as Map<String, dynamic>;
      double dp(String k) => (st[k] as num? ?? 0).toDouble();
      final stage = FxStage(entrance: st['entrance'] == true, keepTop: dp('keepTop'), keepBottom: dp('keepBottom'));
      final file = FxCanvas.ofVap(VapFusionReader.parseConfig(jsonEncode(c['vapc'])));
      final s = FxPlace.place(screen, file, stage);
      var r = s.rect;
      if (s.fit == BoxFit.cover) {
        final k = math.max(screen.width / file!.width, screen.height / file.height);
        r = Rect.fromCenter(center: r.center, width: file.width * k, height: file.height * k);
      }
      final want = [for (final v in c['rect'] as List) (v as num).toDouble()];
      for (final (i, v) in [r.left, r.top, r.width, r.height].indexed) {
        expect(v, closeTo(want[i], 0.01), reason: '${c['name']}: $r');
      }
    }
  });

  test('koltuk: görüntü penceresinde çizimin kendisi pencereye sığar, boş tuval taşar', () {
    const box = Size(100, 100);
    final s = FxPlace.seat(box, chime, BoxFit.cover);
    final art = Rect.fromLTRB(
      s.rect.left + chime.box.left * s.rect.width,
      s.rect.top + chime.box.top * s.rect.height,
      s.rect.left + chime.box.right * s.rect.width,
      s.rect.top + chime.box.bottom * s.rect.height,
    );
    expect(art.center.dx, closeTo(50, 0.01));
    expect(art.center.dy, closeTo(50, 0.01));
    expect(art.height, closeTo(100, 0.01));
    expect(art.width, lessThanOrEqualTo(100.01));
    // Kenarda kesilen ya da ölçülmemiş dosyada tuvalin tamamı.
    expect(FxPlace.seat(box, rocket, BoxFit.contain).fit, BoxFit.contain);
    expect(FxPlace.seat(box, null, BoxFit.cover).rect, Offset.zero & box);
    // Tuvalin küçük bir köşesindeki çizim dev bir yüzey istemez.
    final dot = canvas(1000, 1000, [490, 490, 510, 510], [490, 490, 510, 510]);
    expect(FxPlace.seat(box, dot, BoxFit.cover).rect.width, lessThanOrEqualTo(300.01));
  });

  test('yedek simge küçük ve görünen alanın ortasında', () {
    final r = FxPlace.icon(phone, live);
    expect(r.width, closeTo(151.2, 0.01));
    expect(r.center.dy, closeTo((288 + 754) / 2, 0.01));
    expect(FxPlace.icon(phone, const FxStage()).center.dy, 400);
  });

  test('yer tam ekran pikseline oturur', () {
    final r = const FxSpot(Rect.fromLTRB(0.4, 81.3, 359.7, 861.2), BoxFit.fill).snap(3).rect;
    for (final v in [r.left, r.top, r.right, r.bottom]) {
      expect(v * 3, closeTo((v * 3).roundToDouble(), 1e-9));
    }
  });

  test('dosyadaki yer bilgisi okunur; bozuksa yok sayılır', () {
    VapClip clip(Object? tr) => VapFusionReader.parseConfig(jsonEncode({'info': {'w': 750, 'h': 1624}, 'tr': tr}));
    final c = FxCanvas.ofVap(clip({'b': [87, 265, 978, 765], 'm': [207, 345, 815, 685], 'e': 'lb', 'c': 13}))!;
    expect((c.width, c.height, c.known, c.left, c.top, c.right, c.bottom), (750, 1624, true, true, false, false, true));
    expect(c.box, const Rect.fromLTRB(.087, .265, .978, .765));
    expect(c.body, const Rect.fromLTRB(.207, .345, .815, .685));
    expect(FxCanvas.ofVap(clip({'b': [87, 265, 978, 765]}))!.body, const Rect.fromLTRB(.087, .265, .978, .765));
    for (final bad in [null, 'x', {'b': [1, 2]}, {'b': [500, 500, 500, 500]}, {'b': ['a', 1, 2, 3]}]) {
      final x = FxCanvas.ofVap(clip(bad))!;
      expect((x.known, x.box), (false, FxCanvas.whole));
    }
    expect(FxCanvas.ofVap(VapClip.none), isNull);
  });
}
