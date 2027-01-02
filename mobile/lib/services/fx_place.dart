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
  const FxStage({this.entrance = false, this.top = 0, this.keepTop = 0, this.chatTop = 0, this.keepBottom = 0});

  /// Oda girişi: geniş ve basık dosyalar sohbetin üstünde şerit olarak geçer.
  final bool entrance;

  /// Üst barın alt kenarı (dp). Hediye üst bar ile alt bar arasında oynar; ikisinin de üstüne çıkmaz.
  final double top;

  /// Görüntülü yayında ekranın üstünden açık kalacak kısım (dp): yayıncının yüzü. 0: sesli oda.
  final double keepTop;

  /// Sohbet bölümünün üst kenarı (dp). Küçük hediyeler burada, sohbetin içinde oynar. 0: oda dışı.
  final double chatTop;

  /// Alt barın yüksekliği (dp).
  final double keepBottom;

  bool get live => keepTop > 0;

  FxStage forEntrance() => FxStage(entrance: true, top: top, keepTop: keepTop, chatTop: chatTop, keepBottom: keepBottom);

  /// Üst bar ile alt bar arası.
  Rect area(Size screen) => Rect.fromLTRB(0, top, screen.width, math.max(top + 1, screen.height - keepBottom));

  /// Küçük hediyelerin yeri: sohbet bölümü. Koltuklar sohbete çok az yer bırakmışsa biraz yukarı taşar (yüze değil).
  Rect chat(Size screen) {
    final a = area(screen);
    return Rect.fromLTRB(0, math.max(math.min(chatTop, a.bottom - a.height * FxPlace.minChat), math.max(top, keepTop)), a.right, a.bottom);
  }

  /// Uçan yazının satırı (üst kenarı): sohbetin içinde, ekranın ortasının az altında.
  double flyTop(Size screen) {
    final line = screen.height * 0.56;
    if (chatTop <= 0) return line;
    return math.max(chatTop + 2, math.min(math.max(chatTop + 2, line), screen.height - keepBottom - 96));
  }

  /// Şanslı çanta şeridinin satırı: uçan yazının hemen altı, ikisi birbirini örtmez.
  double bagTop(Size screen) => flyTop(screen) + 44;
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

/// Hediye ve oda girişinin ekrandaki yerini hesaplar. Panelin ön izlemesi aynı kuralı kullanır (fx-place.ts); biri
/// değişirse öteki de değişmeli.
///
///  * Oda: hediye üst bar ile alt bar arasında oynar, barların üstüne çıkmaz. Çizimi küçük olan hediye (bu alanın
///    [small] oranına kadar) sohbet bölümünde, tamamı görünecek boyda oynar.
///  * Büyük hediye alanın ortasındadır. İki yana ya da alta ve üste uzanan sahne alanı doldurur; yalnız üstte (ya da
///    altta) kesilen sahne o bara yaslanır. Böylece boşlukta duran düz kesik kenar görünmez.
///  * Görüntülü yayın: yayıncının yüzüne ([FxStage.keepTop]) giren hediye gerektiği kadar aşağı iner. Çizimin tamamı yüzün
///    altına sığıyorsa tamamı, sığmıyorsa en azından gövdesi; gövde de sığmıyorsa en çok [minScale] kadar küçülür. Bütün
///    alana yayılan sahne (kapı, konfeti, çerçeve) olduğu gibi oynar: kaydırılırsa düzeni bozulur.
///  * Oda girişi: basık dosya sohbetin üst kenarında, tam genişlikte şerittir.
abstract final class FxPlace {
  /// Sahne alanı doldursun diye en çok bu kadar büyütülür (fazlası kenarlardan çok keser).
  static const double maxZoom = 1.35;

  /// Görüntülü yayında uzun nesnenin en küçük hali.
  static const double minScale = 0.8;

  /// Bundan basık tuval (yükseklik / genişlik) giriş şerididir.
  static const double stripRatio = 0.6;

  /// Çizimi, barların arasındaki alanın en çok bu kadarını kaplayan hediye küçüktür: sohbet bölümünde oynar.
  static const double small = 0.55;

  /// Küçük hediyeye ayrılan en az yükseklik (aynı alanın oranı): çok koltuklu odada sohbet dar kalır.
  static const double minChat = 0.38;

  static FxSpot place(Size screen, FxCanvas? c, FxStage stage) {
    final w = screen.width, h = screen.height;
    final area = stage.area(screen);
    if (c == null || c.width <= 0 || c.height <= 0) {
      // Ölçüsü bilinmeyen dosya (resim, gif): sesli odada barların arasına, yayında yüzün altındaki alana sığar.
      return FxSpot(stage.live ? Rect.fromLTRB(0, stage.keepTop, w, math.max(stage.keepTop + 1, area.bottom)) : area, BoxFit.contain);
    }
    final ratio = c.height / c.width;
    if (stage.entrance && ratio < stripRatio) {
      final sh = w * ratio;
      return FxSpot(Rect.fromLTWH(0, math.min(h * 0.5, h - stage.keepBottom - sh), w, sh), BoxFit.fill);
    }

    final contain = math.min(w / c.width, area.height / c.height);
    var full = contain;
    if (c.left && c.right) full = math.max(full, w / c.width);
    if (c.top && c.bottom) full = math.max(full, area.height / c.height);
    if (full > contain * 1.001 && full <= contain * maxZoom) return FxSpot(area, BoxFit.cover);

    // Alana sığması gereken, tuvalin boş kenarları değil çizimin kendisidir.
    final art = c.box.height * c.height;
    final k = math.min(w / c.width, area.height / art);
    var ch = c.height * k;
    final part0 = c.box.top, part1 = c.box.bottom;
    if (stage.chatTop > 0 && !c.top && !c.bottom && art * k <= area.height * small) {
      final chat = stage.chat(screen);
      final fit = math.min(1.0, chat.height / (art * k));
      if (fit == 1 || !(c.left || c.right)) {
        ch *= fit;
        final cw = ch / ratio;
        return FxSpot(Rect.fromLTWH((w - cw) / 2, chat.center.dy - (part0 + part1) / 2 * ch, cw, ch), BoxFit.fill);
      }
    }

    // Ölçülmemiş uzun dosya: yayında sahne büyük olasılıkla aşağıdadır (tasarımlar öyle hazırlanır).
    final low = c.known ? c.bottom && !c.top : stage.live && ratio >= 1.5;
    var y = low
        ? area.bottom - ch
        : c.known && c.top && !c.bottom
            ? area.top
            : math.max(area.top - part0 * ch, math.min(area.bottom - part1 * ch, area.center.dy - ch / 2));
    // Üst kenardan sarkan sahne (perde, fener) aşağı inmez: kesik kenarı görünürdü.
    if (stage.live && !(c.known ? c.top : low)) {
      final end = area.bottom, space = end - stage.keepTop;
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

  /// Animasyon açılamadığında gösterilen hediye simgesi: küçüktür (büyütülünce bulanıklaşır), sohbet bölümünde durur.
  static Rect icon(Size screen, FxStage stage) {
    final side = screen.width * 0.42;
    final a = stage.chatTop > 0 ? stage.chat(screen) : stage.area(screen);
    return Rect.fromCenter(center: a.center, width: side, height: side);
  }
}
