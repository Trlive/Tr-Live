import 'dart:math' as math;
import 'dart:ui' show Offset, Rect, Size;

import 'package:flutter/painting.dart' show BoxFit;
import 'package:flutter_vap_kit/flutter_vap_kit.dart' show VapClip;

/// Bir efekt dosyasının tuvali ve (dosya söylüyorsa) çizimin tuvaldeki yeri.
///
/// Hediye dosyalarında tuval ekran boyundadır ama nesnenin çevresi boştur. Yalnız tuvali bilen uygulama nesneyi
/// yerleştiremez: görünen kısmın ortada mı altta mı olduğunu, sahnenin tuval kenarında kesilip kesilmediğini bilmez.
/// Bu bilgiyi video dosyaları kendi içinde taşır (sunucu dönüştürürken ölçüp yazar).
class FxCanvas {
  const FxCanvas(
    this.width,
    this.height, {
    this.box = whole,
    Rect? body,
    this.known = false,
    this.left = false,
    this.top = false,
    this.right = false,
    this.bottom = false,
  }) : body = body ?? box;

  static const Rect whole = Rect.fromLTRB(0, 0, 1, 1);

  final double width;
  final double height;

  /// Çizimin bir an bile göründüğü kutu (0..1). [known] false ise tuvalin tamamı varsayılır.
  final Rect box;

  /// Asıl gövdenin kutusu: uçuşan parçalar, kıvılcımlar dışarıda. Yayında yüzü örtüp örtmediğine buna bakılır.
  final Rect body;
  final bool known;

  /// Çizim tuvalin bu kenarına kadar uzanıyor ve orada kesiliyor: ekranın kenarına denk gelmezse düz bir kesik görünür.
  final bool left, top, right, bottom;

  /// Şeffaf videonun kendi bilgisinden; ölçü yoksa null.
  static FxCanvas? ofVap(VapClip c) {
    if (c.width <= 0 || c.height <= 0) return null;
    final p = c.placement;
    if (p == null) return FxCanvas(c.width, c.height);
    return FxCanvas(
      c.width,
      c.height,
      box: p.box,
      body: p.body,
      known: true,
      left: p.bleedLeft,
      top: p.bleedTop,
      right: p.bleedRight,
      bottom: p.bleedBottom,
    );
  }
}

/// Efektin oynadığı ekran: hediye mi oda girişi mi ve ekranın hangi kısmı açık kalmalı.
class FxStage {
  const FxStage({this.entrance = false, this.keepTop = 0, this.keepBottom = 0});

  /// Oda girişi: geniş ve basık dosyalar sohbetin üstünde şerit olarak geçer.
  final bool entrance;

  /// Görüntülü yayında ekranın üstünden açık kalacak kısım (dp): yayıncının yüzü. 0: sesli oda, hediye ortada oynar.
  final double keepTop;

  /// Alt çubuğun yüksekliği (dp).
  final double keepBottom;

  bool get live => keepTop > 0;

  FxStage forEntrance() => FxStage(entrance: true, keepTop: keepTop, keepBottom: keepBottom);
}

/// Ekranın ölçüsüne göre efekt alanı (oda ekranı verir).
typedef FxStageOf = FxStage Function(Size screen);

/// Efektin ekrandaki yeri ve o yere nasıl sığacağı.
class FxSpot {
  const FxSpot(this.rect, this.fit);
  final Rect rect;
  final BoxFit fit;

  /// Tam ekran pikseline oturtur: kesirli konumda video her karede yeniden örneklenir ve hafif bulanıklaşır.
  FxSpot snap(double pixelRatio) {
    double at(double v) => (v * pixelRatio).roundToDouble() / pixelRatio;
    return FxSpot(Rect.fromLTRB(at(rect.left), at(rect.top), at(rect.right), at(rect.bottom)), fit);
  }
}

/// Tam ekran efektlerin (hediye, oda girişi) ekrandaki yerini hesaplar.
///
///  * Sesli oda: tasarlandığı gibi, ortada. İki yana ya da alta ve üste uzanan sahne ekranı doldurur; yalnız üstte (ya da
///    altta) kesilen sahne o kenara yaslanır. Böylece boşlukta duran düz kesik kenar görünmez.
///  * Görüntülü yayın: yayıncının yüzüne ([FxStage.keepTop]) giren hediye gerektiği kadar aşağı iner. Çizimin tamamı yüzün
///    altına sığıyorsa tamamı, sığmıyorsa en azından gövdesi; gövde de sığmıyorsa en çok [minScale] kadar küçülür. Bütün
///    ekrana yayılan sahne (kapı, konfeti, çerçeve) olduğu gibi oynar: kaydırılırsa düzeni bozulur.
///  * Oda girişi: basık dosya sohbetin üst kenarında, tam genişlikte şerittir.
abstract final class FxPlace {
  /// Sahne ekranı doldursun diye en çok bu kadar büyütülür (fazlası kenarlardan çok keser).
  static const double maxZoom = 1.35;

  /// Görüntülü yayında uzun nesnenin en küçük hali.
  static const double minScale = 0.8;

  /// Bundan basık tuval (yükseklik / genişlik) giriş şerididir.
  static const double stripRatio = 0.6;

  static FxSpot place(Size screen, FxCanvas? c, FxStage stage) {
    final w = screen.width, h = screen.height;
    if (c == null || c.width <= 0 || c.height <= 0) {
      // Ölçüsü bilinmeyen dosya (resim, gif): sesli odada tam ekrana, yayında yüzün altındaki alana sığar.
      final area = stage.live ? Rect.fromLTRB(0, stage.keepTop, w, math.max(stage.keepTop + 1, h - stage.keepBottom)) : Offset.zero & screen;
      return FxSpot(area, BoxFit.contain);
    }
    final ratio = c.height / c.width;
    if (stage.entrance && ratio < stripRatio) {
      final sh = w * ratio;
      return FxSpot(Rect.fromLTWH(0, math.min(h * 0.5, h - stage.keepBottom - sh), w, sh), BoxFit.fill);
    }

    final contain = math.min(w / c.width, h / c.height);
    var full = contain;
    if (c.left && c.right) full = math.max(full, w / c.width);
    if (c.top && c.bottom) full = math.max(full, h / c.height);
    if (full > contain * 1.001 && full <= contain * maxZoom) return FxSpot(Offset.zero & screen, BoxFit.cover);

    var ch = c.height * contain;
    // Ölçülmemiş uzun dosya: yayında sahne büyük olasılıkla aşağıdadır (tasarımlar öyle hazırlanır).
    final low = c.known ? c.bottom && !c.top : stage.live && ratio >= 1.5;
    var y = low ? h - ch : (c.known && c.top && !c.bottom ? 0.0 : (h - ch) / 2);
    // Üst kenardan sarkan sahne (perde, fener) aşağı inmez: kesik kenarı görünürdü.
    if (stage.live && !(c.known ? c.top : low)) {
      final end = h - 8, space = end - stage.keepTop;
      final part = c.box.height * ch <= space ? c.box : c.body;
      final down = stage.keepTop - (y + part.top * ch); // yüzün ne kadar içinde
      if (down > 0 && y + down + part.bottom * ch <= end) {
        y += down;
      } else if (down > 0 && part.height * ch * minScale <= space) {
        ch *= math.min(1, space / (part.height * ch));
        y = end - part.bottom * ch;
      }
    }
    final cw = ch / ratio;
    return FxSpot(Rect.fromLTWH((w - cw) / 2, y, cw, ch), BoxFit.fill);
  }

  /// Görüntü penceresinin üstünde oynayan koltuk hediyesi: çizimin kendisi [size] kutusuna sığar (tuvalin boş kısmı
  /// taşar). Ölçülmemiş ya da kenara dayanan dosyada tuvalin tamamı [other] ile yerleşir.
  static FxSpot seat(Size size, FxCanvas? c, BoxFit other) {
    if (c == null || !c.known || c.left || c.top || c.right || c.bottom) return FxSpot(Offset.zero & size, other);
    final s = math.min(size.width / (c.box.width * c.width), size.height / (c.box.height * c.height));
    // Çok küçük bir çizim koca bir video yüzeyi istemesin.
    final k = math.min(s, 3 * size.longestSide / math.max(c.width, c.height));
    final cw = c.width * k, ch = c.height * k;
    return FxSpot(Rect.fromLTWH(size.width / 2 - c.box.center.dx * cw, size.height / 2 - c.box.center.dy * ch, cw, ch), BoxFit.fill);
  }

  /// Animasyon açılamadığında gösterilen hediye simgesi: ekranı kaplamaz (küçük resim büyütülünce bulanıklaşır).
  static Rect icon(Size screen, FxStage stage) {
    final side = screen.width * 0.42;
    final bottom = stage.live ? screen.height - stage.keepBottom : screen.height;
    return Rect.fromCenter(center: Offset(screen.width / 2, (stage.keepTop + bottom) / 2), width: side, height: side);
  }
}
