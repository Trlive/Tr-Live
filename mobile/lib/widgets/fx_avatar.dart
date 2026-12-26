import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter_vap_kit/flutter_vap_kit.dart' show VapFusion;

import '../services/media_cache.dart';
import 'common.dart' show paintHiddenAvatar, trUpper;

/// Animasyonun içine yerleştirilecek avatar resimleri (kodlanmış bayt).
abstract final class FxAvatar {
  static const int _side = VapFusion.maxImageSide;

  /// Kişinin fotoğrafı. Sınırdan büyük dosya (oynatıcı kabul etmez) küçültülür; eskiden büyük fotoğraf boş kalıyordu.
  static Future<Uint8List?> load(String url) async {
    final bytes = await (await MediaCache.get(url)).readAsBytes();
    if (bytes.length <= VapFusion.maxImageBytes) return bytes;
    final codec = await ui.instantiateImageCodec(bytes, targetWidth: _side);
    try {
      return await _png((await codec.getNextFrame()).image);
    } finally {
      codec.dispose();
    }
  }

  /// Fotoğrafı olmayan kişi: uygulamadaki gibi baş harfi; gizli kullanıcıda altın maske.
  static Future<Uint8List?> draw(String name, bool hidden) {
    const size = Size(_side + 0.0, _side + 0.0);
    final rec = ui.PictureRecorder();
    final canvas = Canvas(rec);
    if (hidden) {
      paintHiddenAvatar(canvas, size);
    } else {
      canvas.drawOval(
        Offset.zero & size,
        Paint()..shader = const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFF7E57C2), Color(0xFFEC407A)]).createShader(Offset.zero & size),
      );
      final tp = TextPainter(
        text: TextSpan(text: name.isEmpty ? '?' : trUpper(name.characters.first), style: const TextStyle(color: Colors.white, fontSize: _side * 0.5, height: 1, fontWeight: FontWeight.w700)),
        textDirection: TextDirection.ltr,
      )..layout();
      tp.paint(canvas, Offset((size.width - tp.width) / 2, (size.height - tp.height) / 2));
      tp.dispose();
    }
    final picture = rec.endRecording();
    return picture.toImage(_side, _side).then(_png).whenComplete(picture.dispose);
  }

  static Future<Uint8List?> _png(ui.Image image) async {
    try {
      return (await image.toByteData(format: ui.ImageByteFormat.png))?.buffer.asUint8List();
    } finally {
      image.dispose();
    }
  }
}
