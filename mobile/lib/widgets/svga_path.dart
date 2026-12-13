import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' as ui;

/// SVG yol verisi ("d") ayrıştırıcısı — SVGA şekilleri ve kırpma yolları için.
///
/// Ayrıştırma saf Dart'tır (dosya ayrı iş parçacığında açılırken çalışır); çıktı mutlak koordinatlı, düz bir
/// komut dizisidir. `ui.Path` yalnızca çizim sırasında ana iş parçacığında [buildSvgPath] ile kurulur.
///
/// Komut kodları: 0 moveTo(x,y) · 1 lineTo(x,y) · 2 cubicTo(x1,y1,x2,y2,x,y) · 3 quadTo(x1,y1,x,y) ·
/// 4 arcTo(x,y,rx,ry,dönüş,büyükYay,saatYönü) · 5 close.
/// Desteklenen SVG komutları: M L H V C S Q T A Z (büyük harf mutlak, küçük harf göreli).
abstract final class SvgPathOps {
  static const int move = 0, line = 1, cubic = 2, quad = 3, arc = 4, close = 5;

  /// Bozuk veride o noktaya kadar okunan kısım döner (yol yarım çizilir, oynatma durmaz).
  /// [maxOps]: tek yolda en çok bu kadar komut (bozuk ya da kötü niyetli dosya belleği doldurmasın).
  static Float64List parse(String d, {int maxOps = 20000}) {
    final out = <double>[];
    final t = _Tokens(d);
    var cx = 0.0, cy = 0.0; // geçerli nokta
    var sx = 0.0, sy = 0.0; // alt yolun başlangıcı
    var lcx = 0.0, lcy = 0.0; // son kontrol noktası (S / T yansıması için)
    var prev = ''; // önceki komut (büyük harf)
    var cmd = '';
    var ops = 0;
    try {
      while (true) {
        final c = t.command();
        if (c != null) {
          cmd = c;
        } else if (cmd.isEmpty || !t.hasNumber()) {
          break;
        }
        if (ops++ >= maxOps) break;
        final rel = cmd == cmd.toLowerCase();
        final up = cmd.toUpperCase();
        final bx = rel ? cx : 0.0, by = rel ? cy : 0.0;
        switch (up) {
          case 'M':
            cx = bx + t.number();
            cy = by + t.number();
            sx = cx;
            sy = cy;
            out..add(move.toDouble())..add(cx)..add(cy);
            // M'den sonra gelen sayı çiftleri L (m'den sonra l) sayılır.
            cmd = rel ? 'l' : 'L';
          case 'L':
            cx = bx + t.number();
            cy = by + t.number();
            out..add(line.toDouble())..add(cx)..add(cy);
          case 'H':
            cx = (rel ? cx : 0.0) + t.number();
            out..add(line.toDouble())..add(cx)..add(cy);
          case 'V':
            cy = (rel ? cy : 0.0) + t.number();
            out..add(line.toDouble())..add(cx)..add(cy);
          case 'C':
            final x1 = bx + t.number(), y1 = by + t.number();
            final x2 = bx + t.number(), y2 = by + t.number();
            cx = bx + t.number();
            cy = by + t.number();
            out.addAll([cubic.toDouble(), x1, y1, x2, y2, cx, cy]);
            lcx = x2;
            lcy = y2;
          case 'S':
            final rx = prev == 'C' || prev == 'S' ? 2 * cx - lcx : cx;
            final ry = prev == 'C' || prev == 'S' ? 2 * cy - lcy : cy;
            final x2 = bx + t.number(), y2 = by + t.number();
            cx = bx + t.number();
            cy = by + t.number();
            out.addAll([cubic.toDouble(), rx, ry, x2, y2, cx, cy]);
            lcx = x2;
            lcy = y2;
          case 'Q':
            final x1 = bx + t.number(), y1 = by + t.number();
            cx = bx + t.number();
            cy = by + t.number();
            out.addAll([quad.toDouble(), x1, y1, cx, cy]);
            lcx = x1;
            lcy = y1;
          case 'T':
            final x1 = prev == 'Q' || prev == 'T' ? 2 * cx - lcx : cx;
            final y1 = prev == 'Q' || prev == 'T' ? 2 * cy - lcy : cy;
            cx = bx + t.number();
            cy = by + t.number();
            out.addAll([quad.toDouble(), x1, y1, cx, cy]);
            lcx = x1;
            lcy = y1;
          case 'A':
            final rx = t.number().abs(), ry = t.number().abs();
            final rot = t.number();
            final large = t.flag();
            final sweep = t.flag();
            cx = bx + t.number();
            cy = by + t.number();
            out.addAll([arc.toDouble(), cx, cy, rx, ry, rot, large ? 1 : 0, sweep ? 1 : 0]);
          case 'Z':
            out.add(close.toDouble());
            cx = sx;
            cy = sy;
          default:
            return Float64List.fromList(out); // bilinmeyen komut: okunan kadarı
        }
        prev = up;
      }
    } on FormatException {
      // Eksik sayı: o noktaya kadar okunan kısım.
    }
    return Float64List.fromList(out);
  }
}

/// [SvgPathOps.parse] çıktısından `ui.Path` kurar (ana iş parçacığında, çizim sırasında; sonuç önbelleğe alınır).
ui.Path buildSvgPath(Float64List ops) {
  final p = ui.Path();
  var i = 0;
  while (i < ops.length) {
    switch (ops[i].toInt()) {
      case SvgPathOps.move:
        p.moveTo(ops[i + 1], ops[i + 2]);
        i += 3;
      case SvgPathOps.line:
        p.lineTo(ops[i + 1], ops[i + 2]);
        i += 3;
      case SvgPathOps.cubic:
        p.cubicTo(ops[i + 1], ops[i + 2], ops[i + 3], ops[i + 4], ops[i + 5], ops[i + 6]);
        i += 7;
      case SvgPathOps.quad:
        p.quadraticBezierTo(ops[i + 1], ops[i + 2], ops[i + 3], ops[i + 4]);
        i += 5;
      case SvgPathOps.arc:
        final rx = ops[i + 3], ry = ops[i + 4];
        if (rx == 0 || ry == 0) {
          p.lineTo(ops[i + 1], ops[i + 2]); // SVG kuralı: yarıçap 0 ise düz çizgi
        } else {
          p.arcToPoint(
            ui.Offset(ops[i + 1], ops[i + 2]),
            radius: ui.Radius.elliptical(rx, ry),
            rotation: ops[i + 5],
            largeArc: ops[i + 6] != 0,
            clockwise: ops[i + 7] != 0, // ekran koordinatında (y aşağı) SVG sweep=1 saat yönüdür
          );
        }
        i += 8;
      case SvgPathOps.close:
        p.close();
        i += 1;
      default:
        return p;
    }
  }
  return p;
}

/// Kesikli çizgi: yolun üzerinde [dash] uzunlukta parça, [gap] boşluk; [phase] kadar kaydırılmış.
ui.Path dashSvgPath(ui.Path src, double dash, double gap, double phase) {
  final period = dash + gap;
  if (dash <= 0 || period <= 0.01) return src;
  final out = ui.Path();
  for (final m in src.computeMetrics()) {
    var start = -(phase % period);
    var n = 0;
    while (start < m.length && n++ < 5000) {
      final a = math.max(0.0, start), b = math.min(m.length, start + dash);
      if (b > a) out.addPath(m.extractPath(a, b), ui.Offset.zero);
      start += period;
    }
  }
  return out;
}

class _Tokens {
  _Tokens(this.s);
  final String s;
  int i = 0;

  bool _sep(int c) => c == 0x20 || c == 0x2C || c == 0x09 || c == 0x0A || c == 0x0D;

  void _skip() {
    while (i < s.length && _sep(s.codeUnitAt(i))) {
      i++;
    }
  }

  /// Sıradaki karakter komut harfiyse onu verir.
  String? command() {
    _skip();
    if (i >= s.length) return null;
    final c = s[i];
    if ('MmLlHhVvCcSsQqTtAaZz'.contains(c)) {
      i++;
      return c;
    }
    return null;
  }

  bool hasNumber() {
    _skip();
    if (i >= s.length) return false;
    final c = s.codeUnitAt(i);
    return (c >= 0x30 && c <= 0x39) || c == 0x2D || c == 0x2B || c == 0x2E;
  }

  /// Yay bayrakları tek hanedir ve ayırıcısız yazılabilir ("a1 1 0 00 10 10").
  bool flag() {
    _skip();
    if (i >= s.length) throw const FormatException('flag');
    final c = s[i];
    if (c != '0' && c != '1') throw const FormatException('flag');
    i++;
    return c == '1';
  }

  double number() {
    _skip();
    final start = i;
    if (i < s.length && (s[i] == '-' || s[i] == '+')) i++;
    var digits = false, dot = false;
    while (i < s.length) {
      final c = s.codeUnitAt(i);
      if (c >= 0x30 && c <= 0x39) {
        digits = true;
        i++;
      } else if (c == 0x2E && !dot) {
        dot = true; // "1.5.5" → 1.5 ve .5
        i++;
      } else {
        break;
      }
    }
    if (digits && i < s.length && (s[i] == 'e' || s[i] == 'E')) {
      var j = i + 1;
      if (j < s.length && (s[j] == '-' || s[j] == '+')) j++;
      final expStart = j;
      while (j < s.length && s.codeUnitAt(j) >= 0x30 && s.codeUnitAt(j) <= 0x39) {
        j++;
      }
      if (j > expStart) i = j;
    }
    if (!digits) throw const FormatException('number');
    final v = double.tryParse(s.substring(start, i));
    if (v == null || !v.isFinite) throw const FormatException('number');
    return v;
  }
}
