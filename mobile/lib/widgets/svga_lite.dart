import 'dart:async';
import '../l10n/l10n.dart';
import 'dart:io' show File, ZLibCodec;
import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' as ui;
import '../services/api.dart';
import '../services/fx_load.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'svga_path.dart';

// SVGA 2.x oynatıcısı (dış paket gerektirmez). Görsel katmanlar (konum, ölçek, dönüş, saydamlık), vektör şekiller
// (yol / dikdörtgen / elips / önceki kareyi koru; dolgu, çizgi, uç, birleşim, kesikli çizgi), kırpma yolu ve
// matte maskeleri (görsel ya da şekil maskesi) oynatılır.
// Desteklenmeyenler: gömülü ses (hediye sesi ayrı oynatılır) ve SVGA 1.x (ZIP + JSON) biçimi — bu dosyalarda
// hediyenin durağan simgesi gösterilir.

class _Reader {
  final Uint8List d;
  int p;
  final int end;
  _Reader(this.d, [int start = 0, int? stop])
      : p = start,
        end = stop ?? d.length;
  bool get more => p < end;
  int varint() {
    var r = 0;
    var shift = 0;
    while (p < end) {
      final b = d[p++];
      r |= (b & 0x7f) << shift;
      if (b & 0x80 == 0) break;
      shift += 7;
    }
    return r;
  }

  double f32() {
    final v = ByteData.sublistView(d, p, p + 4).getFloat32(0, Endian.little);
    p += 4;
    return v;
  }

  /// Uzunluk-önekli alanın içeriği için alt okuyucu.
  _Reader sub() {
    final len = varint();
    final r = _Reader(d, p, p + len);
    p += len;
    return r;
  }

  Uint8List bytes() {
    final len = varint();
    final v = Uint8List.sublistView(d, p, p + len);
    p += len;
    return v;
  }

  String str() => String.fromCharCodes(bytes());

  void skip(int wire) {
    if (wire == 0) {
      varint();
    } else if (wire == 1) {
      p += 8;
    } else if (wire == 2) {
      // `p += varint()` YANLIŞ: Dart sol tarafı (eski p) önce okur, varint()'in ilerlettiği p kaybolur;
      // atlanan her uzunluk önekli alan (ör. dosya başındaki sürüm dizgesi) ayrıştırmayı kaydırırdı.
      final len = varint();
      p += len;
    } else if (wire == 5) {
      p += 4;
    } else {
      p = end;
    }
  }
}

/// a b c d tx ty → 4×4 dönüşüm matrisi (çizimde her karede yeniden kurulmaz).
Float64List _m4(List<double> m) => Float64List.fromList(<double>[m[0], m[1], 0, 0, m[2], m[3], 0, 0, 0, 0, 1, 0, m[4], m[5], 0, 1]);

class _SvgaFrame {
  final double alpha;
  final double w;
  final double h;
  final Float64List m4;
  /// Kırpma yolu (SVG "d", katman koordinatında); null ise kırpma yok.
  final Float64List? clip;
  /// Vektör şekiller (KEEP çözülmüş: önceki karenin şekilleri buraya kopyalanmış olarak gelir).
  final List<_SvgaShape> shapes;
  _SvgaFrame(this.alpha, this.w, this.h, List<double> m, {this.clip, this.shapes = const []}) : m4 = _m4(m);
}

/// SVGA ShapeEntity. Tür: 0 yol, 1 dikdörtgen, 2 elips, 3 KEEP (önceki karenin şekilleri).
class _SvgaShape {
  _SvgaShape({
    required this.type,
    this.d,
    this.x = 0,
    this.y = 0,
    this.w = 0,
    this.h = 0,
    this.r = 0,
    this.fill,
    this.stroke,
    this.strokeWidth = 0,
    this.cap = 0,
    this.join = 0,
    this.miter = 0,
    this.dash = const [0, 0, 0],
    this.m4,
  });
  final int type;
  final Float64List? d;
  final double x, y, w, h, r;
  /// ARGB (0xAARRGGBB) ya da null (yok).
  final int? fill;
  final int? stroke;
  final double strokeWidth;
  final int cap, join;
  final double miter;
  final List<double> dash;
  final Float64List? m4;

  static const keep = 3;
}

/// Ayrıştırılmış SVGA (görseller henüz çözülmemiş). Ayrı iş parçacığında üretilir ve bellekte kısa süre saklanır.
class _SvgaData {
  final double vw;
  final double vh;
  final int fps;
  final int frames;
  final List<_SvgaSprite> sprites;
  final Map<String, Uint8List> rawImages;
  _SvgaData(this.vw, this.vh, this.fps, this.frames, this.sprites, this.rawImages);

  int get bytes => rawImages.values.fold(0, (a, b) => a + b.length);
}

/// Ayrı iş parçacığında: zlib açma + protobuf ayrıştırma (büyük dosyada ana iş parçacığını yüzlerce ms kilitliyordu).
_SvgaData _inflateAndParse(Uint8List raw) => SvgaMovie._parseData(Uint8List.fromList(ZLibCodec().decode(raw)));

class _SvgaSprite {
  final String key;
  /// Bu katmanı maskeleyen katmanın anahtarı (SVGA `matteKey`). Boşsa maske yok.
  ///
  /// Maske, "şu katman yalnızca maskenin opak olduğu yerde görünsün" demek. Eskiden bu
  /// alan hiç okunmuyordu ve maskelenecek katman MASKESİZ çiziliyordu: hediyede
  /// gizlenmesi gereken parçalar olduğu gibi görünüyor, görsel tanınmaz hale geliyordu.
  final String matteKey;
  final List<_SvgaFrame?> frames;
  _SvgaSprite(this.key, this.matteKey, this.frames);
}

/// Açılmış (görselleri çözülmüş) SVGA. Aynı dosyayı kullanan bütün oynatıcılar TEK kopyayı paylaşır: on beş koltukta
/// aynı çerçeve ya da art arda on kez oynayan aynı hediye görselleri bir kez çözer (eskiden her biri kendi kopyasını
/// çözüyordu; hediye yağmurunda bellek tükenip uygulama kapanabiliyordu). Kullanım: [acquire] ile alınır, iş bitince
/// [release] ile bırakılır; son kullanıcı bırakınca kısa süre bekletilir, sonra bellekten atılır.
class SvgaMovie {
  final double vw;
  final double vh;
  final int fps;
  final int frames;
  final List<_SvgaSprite> sprites;
  final Map<String, ui.Image> images;
  final String _key;
  /// Maske olarak KULLANILAN katman anahtarları. Bunlar kendi başına çizilmez.
  final Set<String> matteKeys;

  /// Anahtara göre katman: maskelenecek grubun maskesini bulmak için.
  final Map<String, _SvgaSprite> spriteByKey;

  SvgaMovie(this.vw, this.vh, this.fps, this.frames, this.sprites, this.images, [this._key = ''])
      : bytes = images.values.fold<int>(0, (a, i) => a + i.width * i.height * 4),
        // Hangi katmanların maske olduğu, `.matte` son ekine bakarak DEĞİL, gerçekten
        // matteKey ile gösterilip gösterilmediklerine bakarak belirleniyor: son ek bir
        // adlandırma geleneği, kural değil. Son eki olup kimse göstermiyorsa da maske
        // sayıyoruz, çünkü eski oynatıcı onu atlıyordu ve çizmek görüntüyü bozardı.
        matteKeys = {
          for (final sp in sprites)
            if (sp.matteKey.isNotEmpty) sp.matteKey,
          for (final sp in sprites)
            if (sp.key.endsWith('.matte')) sp.key,
        },
        spriteByKey = {for (final sp in sprites) sp.key: sp};

  Duration get duration => Duration(milliseconds: (frames * 1000 / (fps <= 0 ? 20 : fps)).round().clamp(100, 600000));

  /// Katmanın görseli. Maske katmanları çoğu zaman `xxx.matte` adını taşır ama görseli `xxx` anahtarıyla saklanır
  /// (SVGA oynatıcıları `.matte` son ekini atarak arar). Eskiden yalnızca tam ad aranıyordu: maske boş çıkıyor ve
  /// maskelenen katman TAMAMEN kayboluyordu.
  ui.Image? imageOf(String key) {
    final hit = images[key];
    if (hit != null || !key.endsWith('.matte')) return hit;
    return images[key.substring(0, key.length - 6)];
  }

  // Yollar ilk çizimde bir kez kurulur (aynı şekil yüzlerce karede tekrar eder).
  final Map<Float64List, ui.Path> _paths = Map.identity();
  final Expando<ui.Path> _shapePaths = Expando();
  final Expando<ui.Path> _dashPaths = Expando();

  ui.Path pathOf(Float64List ops) => _paths[ops] ??= buildSvgPath(ops);

  ui.Path? _shapePath(_SvgaShape sh) {
    final hit = _shapePaths[sh];
    if (hit != null) return hit;
    final ui.Path p;
    switch (sh.type) {
      case 0:
        final d = sh.d;
        if (d == null || d.isEmpty) return null;
        p = pathOf(d);
      case 1:
        if (sh.w <= 0 || sh.h <= 0) return null;
        final rect = Rect.fromLTWH(sh.x, sh.y, sh.w, sh.h);
        p = ui.Path()..addRRect(RRect.fromRectAndRadius(rect, Radius.circular(sh.r.clamp(0, math.min(sh.w, sh.h) / 2))));
      case 2:
        if (sh.w <= 0 || sh.h <= 0) return null;
        p = ui.Path()..addOval(Rect.fromLTRB(sh.x - sh.w, sh.y - sh.h, sh.x + sh.w, sh.y + sh.h));
      default:
        return null;
    }
    _shapePaths[sh] = p;
    return p;
  }

  /// Kesikli çizgi tanımlıysa (SVGA lineDashI/II/III) kesikli yol, değilse yolun kendisi.
  ui.Path _strokePath(_SvgaShape sh, ui.Path path) {
    final d = sh.dash;
    if (d[0] <= 0 && d[1] <= 0) return path;
    return _dashPaths[sh] ??= dashSvgPath(path, math.max(1, d[0]), math.max(0.1, d[1]), d[2]);
  }

  int _refs = 0;
  bool _disposed = false;

  /// Açılmış görsellerin kapladığı bellek (bayt, yaklaşık: genişlik × yükseklik × 4).
  final int bytes;

  void _destroy() {
    if (_disposed) return;
    _disposed = true;
    for (final i in images.values) {
      i.dispose();
    }
  }

  // Kullanımdaki ve az önce bırakılmış (bekletilen) açılmış animasyonlar.
  static final Map<String, SvgaMovie> _live = {};
  static final Map<String, Future<SvgaMovie>> _decoding = {};
  static final Map<String, SvgaMovie> _idle = {};
  static final Map<String, DateTime> _idleAt = {};
  static Timer? _sweepTimer;
  static bool _purgerAdded = false;

  /// Açılmış animasyonu verir (yoksa açar). Her [acquire] için bir kez [release] çağrılmalıdır.
  static Future<SvgaMovie> acquire({File? file, String? url}) async {
    final key = file?.path ?? url!;
    if (!_purgerAdded) {
      _purgerAdded = true;
      FxLoad.addPurger(purgeIdle);
    }
    for (var attempt = 0; attempt < 3; attempt++) {
      var m = _live[key] ?? _idle[key];
      m ??= await _decodeOnce(key, file: file, url: url);
      // Beklerken başka bir kullanıcı alıp bırakmış ve bellekten atılmış olabilir: yeniden aç.
      if (m._disposed) continue;
      if (identical(_idle[key], m)) {
        _idle.remove(key);
        _idleAt.remove(key);
      }
      _live[key] = m;
      m._refs++;
      return m;
    }
    throw Exception(tx('svga açılamadı'));
  }

  /// Kullanım bitti. Son kullanıcıysa animasyon kısa süre bekletilir (hemen yeniden oynarsa tekrar çözülmesin).
  void release() {
    if (_disposed || _refs <= 0) return;
    _refs--;
    if (_refs > 0) return;
    if (identical(_live[_key], this)) _live.remove(_key);
    if (_key.isEmpty || bytes > FxLoad.svgaIdleBytes || FxLoad.cooling) {
      _destroy();
      return;
    }
    final old = _idle.remove(_key);
    if (old != null && !identical(old, this)) old._destroy();
    _idle[_key] = this; // en son bırakılan sona
    _idleAt[_key] = DateTime.now();
    _trimIdle();
    _sweepTimer ??= Timer.periodic(const Duration(seconds: 15), (_) => _sweep());
  }

  static void _trimIdle() {
    var total = _idle.values.fold<int>(0, (a, m) => a + m.bytes);
    while (total > FxLoad.svgaIdleBytes && _idle.isNotEmpty) {
      final first = _idle.keys.first;
      final m = _idle.remove(first)!;
      _idleAt.remove(first);
      total -= m.bytes;
      m._destroy();
    }
  }

  /// 30 sn'dir kullanılmayan bekletilenler atılır.
  static void _sweep() {
    final now = DateTime.now();
    for (final k in _idleAt.keys.toList()) {
      if (now.difference(_idleAt[k]!) > const Duration(seconds: 30)) {
        _idle.remove(k)?._destroy();
        _idleAt.remove(k);
      }
    }
    if (_idle.isEmpty) {
      _sweepTimer?.cancel();
      _sweepTimer = null;
    }
  }

  /// Bekletilen bütün animasyonları ve ayrıştırılmış dosya önbelleğini boşaltır (bellek azaldığında).
  static void purgeIdle() {
    for (final m in _idle.values) {
      m._destroy();
    }
    _idle.clear();
    _idleAt.clear();
    _memo.clear();
  }

  static Future<SvgaMovie> _decodeOnce(String key, {File? file, String? url}) {
    final running = _decoding[key];
    if (running != null) return running;
    final f = _decode(key, file: file, url: url);
    _decoding[key] = f;
    f.whenComplete(() => _decoding.remove(key)).ignore();
    return f;
  }

  // Son açılan birkaç SVGA'nın ayrıştırılmış hali: aynı çerçeve birden çok koltukta ya da aynı hediye art arda
  // gelince dosya yeniden indirilip açılmaz.
  static final Map<String, _SvgaData> _memo = {};
  static final Map<String, Future<_SvgaData>> _pending = {};
  static const int _memoMaxBytes = 24 * 1024 * 1024;

  static Future<_SvgaData> _data({File? file, String? url}) {
    final key = file?.path ?? url!;
    final hit = _memo.remove(key);
    if (hit != null) {
      _memo[key] = hit; // en son kullanılan sona
      return SynchronousFuture<_SvgaData>(hit);
    }
    final running = _pending[key];
    if (running != null) return running;
    final f = _fetch(key, file: file, url: url);
    _pending[key] = f;
    f.whenComplete(() => _pending.remove(key)).ignore();
    return f;
  }

  static Future<_SvgaData> _fetch(String key, {File? file, String? url}) async {
    final Uint8List raw;
    if (file != null) {
      raw = await file.readAsBytes();
    } else {
      final r = await Api.client.get(Uri.parse(url!), headers: await Api.freshMediaHeaders(url)).timeout(const Duration(seconds: 60));
      if (r.statusCode != 200) throw Exception('svga indirilemedi (${r.statusCode})');
      raw = r.bodyBytes;
    }
    final d = await compute(_inflateAndParse, raw, debugLabel: 'svga');
    _memo[key] = d;
    var total = _memo.values.fold<int>(0, (a, b) => a + b.bytes);
    while (total > _memoMaxBytes && _memo.length > 1) {
      final first = _memo.keys.first;
      total -= _memo.remove(first)!.bytes;
    }
    return d;
  }

  /// Görselleri çözer. Toplam bellek [FxLoad.svgaBudgetBytes] bütçesini aşacaksa (kare kare çizilmiş büyük
  /// animasyonlar yüzlerce MB tutabilir) bütün görseller aynı oranda küçültülerek çözülür: animasyon biraz daha
  /// düşük çözünürlükte ama çökmeden oynar. Çizim hedef boyuta göre yapıldığı için yerleşim değişmez.
  static Future<SvgaMovie> _decode(String key, {File? file, String? url}) async {
    final d = await _data(file: file, url: url);
    final descs = <String, ui.ImageDescriptor>{};
    final bufs = <String, ui.ImmutableBuffer>{};
    var pixels = 0;
    for (final e in d.rawImages.entries) {
      ui.ImmutableBuffer? buf;
      try {
        buf = await ui.ImmutableBuffer.fromUint8List(e.value);
        final desc = await ui.ImageDescriptor.encoded(buf);
        descs[e.key] = desc;
        bufs[e.key] = buf;
        pixels += desc.width * desc.height;
      } catch (_) {
        buf?.dispose(); // görsel okunamazsa o katman çizilmez
      }
    }
    final total = pixels * 4;
    final budget = FxLoad.svgaBudgetBytes;
    final scale = total > budget ? math.sqrt(budget / total) : 1.0;
    final maxSide = FxLoad.svgaMaxSide;
    final images = <String, ui.Image>{};
    for (final e in descs.entries) {
      final desc = e.value;
      try {
        var s = scale;
        final longest = math.max(desc.width, desc.height);
        if (longest * s > maxSide) s = maxSide / longest;
        final ui.Codec codec;
        if (s < 0.999) {
          codec = await desc.instantiateCodec(
            targetWidth: math.max(1, (desc.width * s).round()),
            targetHeight: math.max(1, (desc.height * s).round()),
          );
        } else {
          codec = await desc.instantiateCodec();
        }
        final fr = await codec.getNextFrame();
        images[e.key] = fr.image;
        codec.dispose();
      } catch (_) {/* görsel çözülemezse o katman çizilmez */} finally {
        desc.dispose();
        bufs.remove(e.key)?.dispose();
      }
    }
    return SvgaMovie(d.vw, d.vh, d.fps, d.frames, d.sprites, images, key);
  }

  static _SvgaData _parseData(Uint8List data) {
    final rd = _Reader(data);
    double vw = 0, vh = 0;
    var fps = 20, frames = 0;
    final rawImages = <String, Uint8List>{};
    final sprites = <_SvgaSprite>[];
    while (rd.more) {
      final tag = rd.varint();
      final field = tag >> 3;
      final wire = tag & 7;
      if (field == 2 && wire == 2) {
        final s = rd.sub();
        while (s.more) {
          final t = s.varint();
          final f = t >> 3;
          final w = t & 7;
          if (f == 1 && w == 5) {
            vw = s.f32();
          } else if (f == 2 && w == 5) {
            vh = s.f32();
          } else if (f == 3 && w == 0) {
            fps = s.varint();
          } else if (f == 4 && w == 0) {
            frames = s.varint();
          } else {
            s.skip(w);
          }
        }
      } else if (field == 3 && wire == 2) {
        final e = rd.sub();
        String? key;
        Uint8List? val;
        while (e.more) {
          final t = e.varint();
          if (t >> 3 == 1 && t & 7 == 2) {
            key = e.str();
          } else if (t >> 3 == 2 && t & 7 == 2) {
            val = e.bytes();
          } else {
            e.skip(t & 7);
          }
        }
        if (key != null && val != null) rawImages[key] = val;
      } else if (field == 4 && wire == 2) {
        sprites.add(_parseSprite(rd.sub(), frames));
      } else {
        rd.skip(wire);
      }
    }
    if (vw <= 0 || vh <= 0 || frames <= 0) throw Exception(tx('svga başlığı geçersiz'));
    // Görsel baytları ana belleğin kopyası olarak taşınır (açılmış dosyanın tamamı tutulmasın).
    return _SvgaData(vw, vh, fps, frames, sprites, {for (final e in rawImages.entries) e.key: Uint8List.fromList(e.value)});
  }

  static _SvgaSprite _parseSprite(_Reader r, int total) {
    var key = '';
    var matte = '';
    final fr = <_SvgaFrame?>[];
    // KEEP: "önceki karenin şekillerini kullan". Önceki kare görünmez (alfa 0) olsa bile şekilleri devralınır.
    var lastShapes = const <_SvgaShape>[];
    while (r.more) {
      final t = r.varint();
      final f = t >> 3;
      final w = t & 7;
      if (f == 1 && w == 2) {
        key = r.str();
      } else if (f == 2 && w == 2) {
        final (frame, shapes) = _parseFrame(r.sub(), lastShapes);
        lastShapes = shapes;
        fr.add(frame);
      } else if (f == 3 && w == 2) {
        // SpriteEntity.matteKey — bu katmanı maskeleyen katmanın anahtarı.
        matte = r.str();
      } else {
        r.skip(w);
      }
    }
    return _SvgaSprite(key, matte, fr);
  }

  static (_SvgaFrame?, List<_SvgaShape>) _parseFrame(_Reader r, List<_SvgaShape> lastShapes) {
    double alpha = 0, lw = 0, lh = 0;
    var m = <double>[1, 0, 0, 1, 0, 0];
    Float64List? clip;
    var shapes = <_SvgaShape>[];
    while (r.more) {
      final t = r.varint();
      final f = t >> 3;
      final w = t & 7;
      if (f == 1 && w == 5) {
        alpha = r.f32();
      } else if (f == 2 && w == 2) {
        final l = r.sub();
        while (l.more) {
          final lt = l.varint();
          final lf = lt >> 3;
          if (lt & 7 == 5) {
            final v = l.f32();
            if (lf == 3) lw = v;
            if (lf == 4) lh = v;
          } else {
            l.skip(lt & 7);
          }
        }
      } else if (f == 3 && w == 2) {
        final tr = r.sub();
        m = <double>[0, 0, 0, 0, 0, 0];
        while (tr.more) {
          final tt = tr.varint();
          final tf = tt >> 3;
          if (tt & 7 == 5) {
            final v = tr.f32();
            if (tf >= 1 && tf <= 6) m[tf - 1] = v;
          } else {
            tr.skip(tt & 7);
          }
        }
      } else if (f == 4 && w == 2) {
        // FrameEntity.clipPath — SVG yol verisi.
        final d = r.str();
        if (d.trim().isNotEmpty) clip = SvgPathOps.parse(d);
      } else if (f == 5 && w == 2) {
        // FrameEntity.shapes — vektör şekiller (en çok 256; bozuk dosya belleği doldurmasın).
        final sh = _parseShape(r.sub());
        if (sh != null && shapes.length < 256) shapes.add(sh);
      } else {
        r.skip(w);
      }
    }
    if (shapes.isNotEmpty && shapes.first.type == _SvgaShape.keep) shapes = lastShapes;
    final List<_SvgaShape> resolved = shapes.where((x) => x.type != _SvgaShape.keep).toList(growable: false);
    if (alpha <= 0) return (null, resolved);
    // Görseli olmayan (yalnız şekil) katmanların yerleşim boyutu 0 olabilir; şekli varsa kare atılmaz.
    if ((lw <= 0 || lh <= 0) && resolved.isEmpty) return (null, resolved);
    return (_SvgaFrame(alpha, lw, lh, m, clip: clip, shapes: resolved), resolved);
  }

  /// SVGA rengi: bileşenler 0..1 (bazı dışa aktarıcılar 0..255 yazar; 1'den büyükse öyle kabul edilir).
  static int? _parseColor(_Reader r) {
    final c = <double>[0, 0, 0, 0];
    while (r.more) {
      final t = r.varint();
      if (t & 7 == 5 && (t >> 3) >= 1 && (t >> 3) <= 4) {
        c[(t >> 3) - 1] = r.f32();
      } else {
        r.skip(t & 7);
      }
    }
    if (c.any((v) => !v.isFinite)) return null;
    final scale = c.any((v) => v > 1) ? 1.0 : 255.0;
    int ch(double v) => (v * scale).round().clamp(0, 255);
    return (ch(c[3]) << 24) | (ch(c[0]) << 16) | (ch(c[1]) << 8) | ch(c[2]);
  }

  static List<double> _floats(_Reader r, int n) {
    final v = List<double>.filled(n, 0);
    while (r.more) {
      final t = r.varint();
      final f = t >> 3;
      if (t & 7 == 5 && f >= 1 && f <= n) {
        v[f - 1] = r.f32();
      } else {
        r.skip(t & 7);
      }
    }
    return v;
  }

  static _SvgaShape? _parseShape(_Reader r) {
    var type = 0;
    Float64List? d;
    var rect = const <double>[0, 0, 0, 0, 0];
    var ell = const <double>[0, 0, 0, 0];
    int? fill, stroke;
    double sw = 0, miter = 0;
    var cap = 0, join = 0;
    final dash = <double>[0, 0, 0];
    Float64List? m4;
    while (r.more) {
      final t = r.varint();
      final f = t >> 3;
      final w = t & 7;
      if (f == 1 && w == 0) {
        type = r.varint();
      } else if (f == 2 && w == 2) {
        final a = r.sub();
        while (a.more) {
          final at = a.varint();
          if (at >> 3 == 1 && at & 7 == 2) {
            d = SvgPathOps.parse(a.str());
          } else {
            a.skip(at & 7);
          }
        }
      } else if (f == 3 && w == 2) {
        rect = _floats(r.sub(), 5);
      } else if (f == 4 && w == 2) {
        ell = _floats(r.sub(), 4);
      } else if (f == 10 && w == 2) {
        final st = r.sub();
        while (st.more) {
          final tt = st.varint();
          final sf = tt >> 3;
          final sw2 = tt & 7;
          if (sf == 1 && sw2 == 2) {
            fill = _parseColor(st.sub());
          } else if (sf == 2 && sw2 == 2) {
            stroke = _parseColor(st.sub());
          } else if (sf == 3 && sw2 == 5) {
            sw = st.f32();
          } else if (sf == 4 && sw2 == 0) {
            cap = st.varint();
          } else if (sf == 5 && sw2 == 0) {
            join = st.varint();
          } else if (sf == 6 && sw2 == 5) {
            miter = st.f32();
          } else if (sf >= 7 && sf <= 9 && sw2 == 5) {
            dash[sf - 7] = st.f32();
          } else {
            st.skip(sw2);
          }
        }
      } else if (f == 11 && w == 2) {
        m4 = _m4(_floats(r.sub(), 6));
      } else {
        r.skip(w);
      }
    }
    if (type < 0 || type > 3) return null;
    final isEllipse = type == 2;
    final box = isEllipse ? ell : rect;
    return _SvgaShape(
      type: type,
      d: d,
      x: box[0],
      y: box[1],
      w: box[2],
      h: box[3],
      r: isEllipse ? 0 : rect[4],
      fill: fill,
      stroke: stroke,
      strokeWidth: sw.isFinite ? sw : 0,
      cap: cap,
      join: join,
      miter: miter.isFinite ? miter : 0,
      dash: [for (final v in dash) v.isFinite ? v : 0],
      m4: m4,
    );
  }
}

class _SvgaPainter extends CustomPainter {
  final SvgaMovie movie;
  final Animation<double> t;
  final BoxFit fit;
  _SvgaPainter(this.movie, this.t, this.fit) : super(repaint: t);

  @override
  void paint(Canvas canvas, Size size) {
    final idx = (t.value * movie.frames).floor().clamp(0, movie.frames - 1);
    final fitted = applyBoxFit(fit, Size(movie.vw, movie.vh), size);
    final dst = Alignment.center.inscribe(fitted.destination, Offset.zero & size);
    canvas.save();
    canvas.clipRect(Offset.zero & size);
    canvas.translate(dst.left, dst.top);
    canvas.scale(dst.width / movie.vw, dst.height / movie.vh);
    final paint = Paint()..filterQuality = FilterQuality.medium;
    final movieRect = Rect.fromLTWH(0, 0, movie.vw, movie.vh);

    // Tek katman çizimi: kırpma yolu → görsel → vektör şekiller (SVGA oynatıcılarıyla aynı sıra).
    void drawSprite(_SvgaSprite s) {
      if (idx >= s.frames.length) return;
      final f = s.frames[idx];
      if (f == null) return;
      final img = movie.imageOf(s.key);
      if (img == null && f.shapes.isEmpty) return;
      final alpha = f.alpha.clamp(0.0, 1.0);
      canvas.save();
      canvas.transform(f.m4);
      final clip = f.clip;
      if (clip != null) canvas.clipPath(movie.pathOf(clip));
      if (img != null && f.w > 0 && f.h > 0) {
        paint.color = Color.fromRGBO(255, 255, 255, alpha);
        canvas.drawImageRect(
          img,
          Rect.fromLTWH(0, 0, img.width.toDouble(), img.height.toDouble()),
          Rect.fromLTWH(0, 0, f.w, f.h),
          paint,
        );
      }
      for (final sh in f.shapes) {
        _drawShape(canvas, movie, sh, alpha);
      }
      canvas.restore();
    }

    // MASKE (matte).
    //
    // SVGA'da bir katman `matteKey` taşıyorsa, o anahtarla eşleşen katman onun MASKESİDİR:
    // katman yalnızca maskenin opak olduğu yerde görünür. Eskiden matteKey hiç okunmuyor,
    // maske katmanı atlanıyor ve maskelenecek katman OLDUĞU GİBİ çiziliyordu — hediyede
    // gizlenmesi gereken parçalar görünüyor, görsel tanınmaz hale geliyordu.
    //
    // Uygulama: maskelenecek katman(lar) bir ara katmana çizilir, sonra maske ÜSTÜNE
    // `dstIn` ile çizilir. dstIn "hedefi yalnızca kaynağın alfası olduğu yerde tut"
    // demek, yani tam olarak maskeleme.
    //
    // Aynı maskeyi paylaşan ARDIŞIK katmanlar tek grup olarak maskelenir: SVGA'da bir
    // maske birden çok katmanı birlikte kırpabiliyor.
    var i = 0;
    while (i < movie.sprites.length) {
      final s = movie.sprites[i];
      // Maske olarak kullanılan katmanlar kendi başına çizilmez; grubun içinde çizilir.
      if (movie.matteKeys.contains(s.key)) { i++; continue; }
      final mk = s.matteKey;
      if (mk.isEmpty) { drawSprite(s); i++; continue; }

      final matte = movie.spriteByKey[mk];
      if (matte == null) {
        // Maske katmanı dosyada yok: maskesiz çizmek, hiç çizmemekten iyidir.
        drawSprite(s);
        i++;
        continue;
      }
      canvas.saveLayer(movieRect, Paint());
      var j = i;
      while (j < movie.sprites.length && movie.sprites[j].matteKey == mk) {
        drawSprite(movie.sprites[j]);
        j++;
      }
      // Maske kendi katmanında çizilip tek seferde dstIn ile uygulanır: maske birden çok parçadan (görsel + şekiller)
      // oluşuyorsa parçaların BİRLEŞİMİ maske olur. (Parça parça dstIn uygulamak kesişimlerini alırdı.)
      canvas.saveLayer(movieRect, Paint()..blendMode = BlendMode.dstIn);
      drawSprite(matte);
      canvas.restore();
      canvas.restore();
      i = j;
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(covariant _SvgaPainter old) => old.movie != movie || old.fit != fit;

  static final Paint _shapePaint = Paint()..isAntiAlias = true;

  static Color _withAlpha(int argb, double alpha) =>
      Color.fromARGB(((argb >>> 24) * alpha).round().clamp(0, 255), (argb >> 16) & 0xff, (argb >> 8) & 0xff, argb & 0xff);

  static void _drawShape(Canvas canvas, SvgaMovie movie, _SvgaShape sh, double alpha) {
    final path = movie._shapePath(sh);
    if (path == null) return;
    final m = sh.m4;
    if (m != null) {
      canvas.save();
      canvas.transform(m);
    }
    final p = _shapePaint;
    final fill = sh.fill;
    if (fill != null && (fill >>> 24) != 0) {
      p
        ..style = PaintingStyle.fill
        ..color = _withAlpha(fill, alpha);
      canvas.drawPath(path, p);
    }
    final stroke = sh.stroke;
    if (stroke != null && sh.strokeWidth > 0 && (stroke >>> 24) != 0) {
      p
        ..style = PaintingStyle.stroke
        ..color = _withAlpha(stroke, alpha)
        ..strokeWidth = sh.strokeWidth
        ..strokeCap = const [StrokeCap.butt, StrokeCap.round, StrokeCap.square][sh.cap.clamp(0, 2)]
        ..strokeJoin = const [StrokeJoin.miter, StrokeJoin.round, StrokeJoin.bevel][sh.join.clamp(0, 2)]
        ..strokeMiterLimit = sh.miter > 0 ? sh.miter : 4;
      canvas.drawPath(movie._strokePath(sh, path), p);
    }
    if (m != null) canvas.restore();
  }
}

class SvgaLite extends StatefulWidget {
  final File? file;
  final String? url;
  final BoxFit fit;
  final bool repeat;
  final VoidCallback? onDone;
  final ValueChanged<String>? onFail;
  const SvgaLite({super.key, this.file, this.url, this.fit = BoxFit.contain, this.repeat = false, this.onDone, this.onFail});

  @override
  State<SvgaLite> createState() => _SvgaLiteState();
}

class _SvgaLiteState extends State<SvgaLite> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this);
  SvgaMovie? _movie;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final m = await SvgaMovie.acquire(file: widget.file, url: widget.url);
      if (!mounted) {
        m.release();
        return;
      }
      _c.duration = m.duration;
      setState(() => _movie = m);
      if (widget.repeat) {
        _c.repeat();
      } else {
        _c.forward().whenComplete(() {
          if (mounted) widget.onDone?.call();
        });
      }
    } catch (e) {
      if (mounted) {
        widget.onFail?.call(tx('SVGA açılamadı: {v1}', {'v1': e}));
        widget.onDone?.call();
      }
    }
  }

  @override
  void dispose() {
    _c.dispose();
    _movie?.release();
    _movie = null;
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final m = _movie;
    if (m == null) return const SizedBox.shrink();
    // Ayrı katman: her karede yalnızca animasyon yeniden çizilir, çevresindeki ekran değil.
    return RepaintBoundary(child: CustomPaint(painter: _SvgaPainter(m, _c, widget.fit), size: Size.infinite));
  }
}

/// Testler için: açılmış animasyonun [frame] numaralı karesini [size] boyutunda çizer.
@visibleForTesting
Future<ui.Image> svgaRenderFrame(SvgaMovie movie, int frame, Size size) {
  final rec = ui.PictureRecorder();
  final t = movie.frames <= 1 ? 0.0 : (frame + 0.5) / movie.frames;
  _SvgaPainter(movie, AlwaysStoppedAnimation<double>(t), BoxFit.fill).paint(Canvas(rec), size);
  return rec.endRecording().toImage(size.width.round(), size.height.round());
}
