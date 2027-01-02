import 'style_cosmetics.dart';
import 'dart:async';
import '../l10n/l10n.dart';
import 'dart:convert' show latin1;
import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' as ui;
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_vap_kit/flutter_vap_kit.dart';
import 'package:just_audio/just_audio.dart';
import 'package:lottie/lottie.dart';
import '../services/call_guard.dart';
import '../services/effect_prefs.dart';
import '../services/fx_load.dart';
import '../services/fx_place.dart';
import '../services/fx_sound.dart';
import '../services/error_log.dart';
import '../services/media_cache.dart';
import '../services/media_vault.dart';
import '../services/room_audio.dart';
import 'common.dart' show kFrameScale, frameScaleOf;
import 'fx_avatar.dart';
import 'gift_fusion.dart';
import 'net_image.dart';
import 'svga_lite.dart';

/// Adresin uzantısına göre doğru oynatıcıyı seçer: svga, Lottie (json), şeffaf mp4 (VAP), webp/gif/png.
/// [repeat] true ise döngüde oynar (avatar çerçevesi); false ise bir kez oynar ve [onDone] çağrılır.
class AnimAsset extends StatefulWidget {
  final String url;
  final BoxFit fit;
  final bool repeat;
  final VoidCallback? onDone;
  final String? format;

  /// Animasyon açılamazsa gösterilecek durağan görsel (hediyenin simgesi).
  ///
  /// Bu olmadan, animasyon hata verdiğinde `SizedBox.shrink()` dönüyordu: kullanıcı
  /// hediyeyi gönderiyor, coin'i gidiyor ve ekranda HİÇBİR ŞEY görmüyordu. Hediyenin
  /// simgesini göstermek, hiç göstermemekten her zaman iyidir.
  final String? fallbackUrl;
  /// Oynatılamazsa nedenini bildirir (ekranda gösterilir; sorun bulmak için).
  final ValueChanged<String>? onFail;
  /// true: dosya telefon belleğine indirilir (hediyeler). false: doğrudan internetten oynar (çerçeveler).
  final bool cache;
  /// true: dosyanın (mp4, svga) sesi de çalınır (hediye ve giriş efektleri; "Hediye ve araç sesleri" ayarı açıksa).
  final bool sound;
  /// true: ikincil efekt (koltuk içi animasyon). MP4 çözücülerinden biri her zaman tam ekran hediyeye ayrılır.
  final bool lowPriority;
  /// Dosyada (mp4, svga) avatar / ad alanı varsa gönderenin (ve tek alıcının) avatarı ve adı yerleştirilir.
  /// Yalnızca telefona indirilen (cache: true) dosyalarda; fotoğraf yetişmezse baş harfi çizilir.
  final GiftFusionInfo? fusion;

  /// Tam ekran efekt (hediye, oda girişi): verilen alanın tamamı değil, dosyanın kendi ölçüsü ve çizimin yeri esas
  /// alınır ([FxPlace]). Boşsa kutu [fit] ile doldurulur.
  final FxStageOf? stage;

  /// Görüntü penceresinin üstünde oynayan koltuk hediyesi: çizimin kendisi kutuya sığar ([FxPlace.seat]).
  final bool seat;

  /// Efektin ilk karesi ekranda. Değer true ise kişinin adı animasyonun içinde yazıyor.
  final ValueChanged<bool>? onShow;
  const AnimAsset({
    super.key,
    required this.url,
    this.fit = BoxFit.contain,
    this.repeat = false,
    this.onDone,
    this.format,
    this.fallbackUrl,
    this.onFail,
    this.cache = true,
    this.sound = false,
    this.lowPriority = false,
    this.fusion,
    this.stage,
    this.seat = false,
    this.onShow,
  });

  static String extOf(String url) {
    final path = url.toLowerCase().split('?').first;
    final i = path.lastIndexOf('.');
    return i < 0 ? '' : path.substring(i + 1);
  }

  /// Oynatıcının kendi bitişini bildirdiği türler (diğerleri için çağıran zamanlayıcı kullanır).
  static bool reportsEnd(String url, [String? format]) {
    final e = extOf(url);
    return e == 'svga' || e == 'mp4' || e == 'json' || format == 'svga' || format == 'mp4' || format == 'lottie';
  }

  @override
  State<AnimAsset> createState() => _AnimAssetState();
}

/// Dosya oynatılmadan önce okunanlar.
class _Parts {
  const _Parts({this.canvas, this.fusion, this.fill});
  final FxCanvas? canvas;
  final VapFusion? fusion;
  final SvgaFill? fill;

  bool get named => (fusion?.texts.isNotEmpty ?? false) || (fill?.texts.isNotEmpty ?? false);
}

class _AnimAssetState extends State<AnimAsset> {
  MediaFile? _file;

  // Şifreli video, oynatıcıya anahtarıyla verilir ve bellekte açılır. iOS'ta (oynatıcısı düz dosya ister) ve çözücüsü bunu
  // kabul etmeyen telefonda geçici düz kopya oynatılır; oynatma bitince silinir.
  static bool _plainOnly = defaultTargetPlatform == TargetPlatform.iOS;
  String? _plain;
  Object? _sealedError;
  _Parts _parts = const _Parts();

  // Oynarken yer değişmez: ölçü birkaç piksel oynasa da (sistem çubuğu, klavye) oynatıcı baştan başlatılmaz.
  FxSpot? _spot;

  bool _failed = false;
  bool _started = false;
  bool _done = false;
  Timer? _doneTimer;

  AudioPlayer? _audio;
  bool _soundSlot = false;
  Duration _soundDelay = Duration.zero;
  Timer? _soundTimer;
  String? _soundTemp;

  /// Açılamayan animasyonun yerine hediyenin simgesi bu kadar görünür, sonra sıra ilerler.
  static const _iconTime = Duration(seconds: 2);

  bool get _isMp4 => AnimAsset.extOf(widget.url) == 'mp4' || widget.format == 'mp4';

  /// Kalıcı saklanması istenmeyen resim ([AnimAsset.cache] false) görsel önbelleğinden gösterilir; gerisi dosyadan oynar.
  bool get _direct => !widget.cache && _kind == _Kind.image;

  // MP4 telefonun donanım video çözücüsünü kullanır; aynı anda oynayan sayısı sınırlıdır (FxLoad). Yer yoksa bu
  // animasyon oynatılmaz: tek seferlik olan hemen "bitti" sayılır (sıra ilerler), döngülü olan yer açılınca başlar.
  bool _mp4Slot = false;
  bool _mp4Denied = false;
  Timer? _slotTimer;

  void _claimMp4() {
    if (!_isMp4 || _mp4Slot) return;
    if (FxLoad.acquireMp4(loop: widget.repeat, low: widget.lowPriority)) {
      _mp4Slot = true;
      _mp4Denied = false;
      return;
    }
    _mp4Denied = true;
    if (widget.repeat) {
      _slotTimer?.cancel();
      _slotTimer = Timer(const Duration(seconds: 4), () {
        if (!mounted) return;
        _claimMp4(); // yine yer yoksa kendini yeniden kurar
        if (!_mp4Slot) return;
        if (_file == null) {
          _resolve();
        } else {
          setState(() {});
        }
      });
    } else {
      WidgetsBinding.instance.addPostFrameCallback((_) => _finish());
    }
  }

  void _releaseMp4() {
    _slotTimer?.cancel();
    _slotTimer = null;
    if (_mp4Slot) {
      _mp4Slot = false;
      FxLoad.releaseMp4(loop: widget.repeat);
    }
  }

  /// Konuşma başlayınca / bitince hediye sesi kısılır / eski düzeyine döner.
  void _onSpeaking() => _audio?.setVolume(RoomAudio.effectVolume).catchError((_) {});

  /// Arama başlayınca çalan hediye / araç sesi hemen susar.
  void _onCall() {
    if (!_soundAllowed) _audio?.pause().catchError((_) {});
  }

  @override
  void initState() {
    super.initState();
    CallGuard.instance.inCall.addListener(_onCall);
    EffectPrefs.roomMuted.addListener(_onCall);
    RoomAudio.systemSilent.addListener(_onCall);
    RoomAudio.speaking.addListener(_onSpeaking);
    EffectPrefs.version.addListener(_onCall);
    // Kodla çizilen eşya ('style:'): indirilecek dosya yok.
    if (isStyleUrl(widget.url)) return;
    _claimMp4();
    if (!_mp4Denied && !_direct) _resolve();
  }

  /// Aynı parça başka bir dosyayla yeniden kurulursa (anahtarsız kullanım) yer, ses ve dosya baştan alınır.
  @override
  void didUpdateWidget(covariant AnimAsset old) {
    super.didUpdateWidget(old);
    if (old.url == widget.url && old.format == widget.format && old.repeat == widget.repeat && old.cache == widget.cache) return;
    _slotTimer?.cancel();
    _slotTimer = null;
    if (_mp4Slot) {
      _mp4Slot = false;
      FxLoad.releaseMp4(loop: old.repeat);
    }
    _dropSound();
    _dropPlain();
    _doneTimer?.cancel();
    _parts.fill?.dispose();
    _parts = const _Parts();
    _file = null;
    _sealedError = null;
    _spot = null;
    _done = false;
    _started = false;
    _failed = false;
    _mp4Denied = false;
    _claimMp4();
    if (!_mp4Denied && !_direct) _resolve();
  }

  @override
  void dispose() {
    CallGuard.instance.inCall.removeListener(_onCall);
    EffectPrefs.roomMuted.removeListener(_onCall);
    RoomAudio.systemSilent.removeListener(_onCall);
    RoomAudio.speaking.removeListener(_onSpeaking);
    EffectPrefs.version.removeListener(_onCall);
    _doneTimer?.cancel();
    _releaseMp4();
    _dropSound();
    _dropPlain();
    _parts.fill?.dispose();
    super.dispose();
  }

  void _dropPlain() {
    final p = _plain;
    _plain = null;
    if (p != null) PlainCopy.drop(p);
  }

  void _dropSound() {
    _soundTimer?.cancel();
    final temp = _soundTemp;
    _soundTemp = null;
    final closing = _audio?.dispose();
    _audio = null;
    if (temp != null) (closing ?? Future<void>.value()).whenComplete(() => PlainCopy.drop(temp)).ignore();
    _soundDelay = Duration.zero;
    if (_soundSlot) {
      _soundSlot = false;
      FxLoad.releaseSound();
    }
  }

  bool get _soundAllowed => !(EffectPrefs.giftSound == false || EffectPrefs.roomMuted.value || CallGuard.instance.inCall.value || RoomAudio.systemSilent.value);

  /// Animasyon oynatıcısı yalnızca görüntüyü çizer; dosyadaki ses ayrıca çalınır. Ses önceden yüklenir ve ilk kareyle
  /// birlikte başlar ([_onStart]). Sessiz dosyada oynatıcı hiç açılmaz. Arama sürerken ya da ayar kapalıysa çalınmaz.
  Future<void> _loadSound(Future<FxSound?> Function() find) async {
    if (!widget.sound || widget.repeat || _audio != null || !_soundAllowed) return;
    FxSound? s;
    try {
      s = await find();
    } catch (_) {
      // Ses okunamadı: animasyon sessiz oynar.
    }
    if (s == null) return;
    // Aynı anda en çok birkaç hediye sesi (her ses ayrı bir oynatıcıdır; hediye yağmurunda üst üste yığılmasın).
    if (!mounted || _audio != null || !FxLoad.acquireSound()) {
      if (s.temp) PlainCopy.drop(s.path);
      return;
    }
    _soundSlot = true;
    if (s.temp) _soundTemp = s.path;
    _soundDelay = s.delay;
    final p = _audio = AudioPlayer();
    p.setVolume(RoomAudio.effectVolume).catchError((_) {});
    try {
      await p.setFilePath(s.path, initialPosition: s.from).timeout(const Duration(milliseconds: 1500));
    } catch (_) {
      // Ses açılamadı ya da gecikti: animasyon beklemez.
    }
  }

  void _playSound() {
    final p = _audio;
    if (p == null || !mounted) return;
    // Yükleme sürerken ayar kapatıldıysa (eskiden bu durumda ses yine de başlıyordu) hiç başlamaz.
    if (!_soundAllowed) {
      p.pause().catchError((_) {});
      return;
    }
    p.play().catchError((_) {});
  }

  /// İlk kare ekranda: ses şimdi başlar (görüntüden önce ya da sonra değil).
  void _onStart() {
    if (_started || !mounted) return;
    _started = true;
    widget.onShow?.call(!_failed && _parts.named);
    if (_soundDelay > Duration.zero) {
      _soundTimer = Timer(_soundDelay, _playSound);
    } else {
      _playSound();
    }
  }

  /// Oynatma bitti: yalnızca bir kez ve bu parça hâlâ ekrandayken bildirilir
  /// (eski bir zamanlayıcı sıradaki hediyenin animasyonunu erken kesmesin).
  void _finish() {
    if (_done || !mounted) return;
    _done = true;
    widget.onDone?.call();
  }

  /// Hata bir kez ve çizim bittikten sonra bildirilir (build sırasında bildirim/kayıt açmak sorun çıkarır). Yedek simge
  /// kısa süre görünür, sonra efekt "bitti" sayılır: sıradaki hediye beklemez.
  void _fail(String message) {
    if (_failed) return;
    _failed = true;
    _dropSound();
    // Yedek görsel varsa gösterilebilsin diye yeniden çiziliyor. setState doğrudan
    // çağrılamaz: _fail çoğu zaman bir errorBuilder'ın İÇİNDEN, yani çizim sırasında
    // geliyor ve orada setState çağırmak Flutter'da hata.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      widget.onFail?.call(message);
      if (!mounted || !_failed) return;
      if ((widget.fallbackUrl ?? '').isEmpty) return _finish();
      setState(() {});
      _onStart();
      _doneTimer?.cancel();
      _doneTimer = Timer(_iconTime, _finish);
    });
    // Dosya inemediğinde ekranda kıpırdayan bir şey olmayabilir; o zaman yukarıdaki çağrı bir sonraki çizime, sıradaki
    // hediye de ona kalırdı.
    WidgetsBinding.instance.ensureVisualUpdate();
  }

  Future<void> _resolve() async {
    final url = widget.url;
    bool stale() => !mounted || widget.url != url;
    try {
      final f = await MediaCache.get(url);
      if (stale()) return;
      final parts = await _read(f);
      final plain = f.sealed && _plainOnly && _kind == _Kind.mp4 ? await f.plainCopy() : null;
      if (stale()) {
        parts.fill?.dispose();
        if (plain != null) PlainCopy.drop(plain);
        return;
      }
      setState(() {
        _parts = parts;
        _file = f;
        _plain = plain;
      });
      // Duran / hareketli resim ilk kareyi bildirmez: dosya hazır olunca başlamış sayılır.
      if (_kind == _Kind.image) WidgetsBinding.instance.addPostFrameCallback((_) => _onStart());
    } catch (e) {
      if (!stale()) _fail(tx('İndirilemedi: {v1}', {'v1': e}));
    }
  }

  _Kind get _kind {
    final ext = AnimAsset.extOf(widget.url);
    if (ext == 'svga' || widget.format == 'svga') return _Kind.svga;
    if (_isMp4) return _Kind.mp4;
    return ext == 'json' || widget.format == 'lottie' ? _Kind.lottie : _Kind.image;
  }

  /// Oynatmadan önce: tuval ve çizimin yeri, ad / avatar içeriği ve ses (üçü aynı anda; fotoğraf en çok
  /// [GiftFusionBuilder.timeout] bekletir). Okunamayan bilgi animasyonu durdurmaz.
  Future<_Parts> _read(MediaFile f) async {
    final w = widget;
    if (w.stage == null && !w.seat && w.fusion == null && (!w.sound || w.repeat)) return const _Parts();
    try {
      switch (_kind) {
        case _Kind.mp4:
          final clip = f.sealed ? await f.reading((r) => VapFusionReader.clipOf(f.path, readAt: r.read)) : await VapFusionReader.clipOf(f.path);
          final (fusion, _) = await (_fusion(clip.slots), _loadSound(() => Mp4Audio.of(f))).wait;
          return _Parts(canvas: FxCanvas.ofVap(clip), fusion: fusion);
        case _Kind.svga:
          final head = await SvgaMovie.headOf(f);
          Future<FxSound?> sound() async => f.sealed ? head.sound?.save(await PlainCopy.path('ses.mp3'), temp: true) : head.sound?.save('${f.path}.mp3');
          final (fusion, _) = await (_fusion(head.slots), _loadSound(sound)).wait;
          final own = w.fusion != null && head.slots.isNotEmpty;
          return _Parts(canvas: head.canvas, fill: own ? await SvgaFill.of(head.slots, images: fusion?.images ?? const {}, texts: fusion?.texts ?? const {}) : null);
        case _Kind.lottie:
          return _Parts(canvas: await _lottieCanvas(f));
        case _Kind.image:
          return const _Parts();
      }
    } catch (_) {
      return const _Parts();
    }
  }

  Future<VapFusion?> _fusion(List<VapFusionSlot> slots) async {
    final info = widget.fusion;
    if (info == null || slots.isEmpty) return null;
    try {
      return await GiftFusionBuilder.build(slots, info, loadImage: FxAvatar.load, drawImage: FxAvatar.draw);
    } catch (_) {
      return null;
    }
  }

  /// Lottie tuvali dosyanın başında yazar ("w", "h"); dosyanın tamamı bunun için ayrıştırılmaz.
  static Future<FxCanvas?> _lottieCanvas(MediaFile f) async {
    final all = f.packed ? await f.read() : await f.reading((r) => r.read(0, 2048));
    var head = latin1.decode(Uint8List.sublistView(all, 0, math.min(all.length, 2048)));
    for (final key in const ['"assets"', '"layers"']) {
      final i = head.indexOf(key);
      if (i >= 0) head = head.substring(0, i);
    }
    double? of(String key) => double.tryParse(RegExp('"$key"\\s*:\\s*([0-9.]+)').firstMatch(head)?.group(1) ?? '');
    final w = of('w'), h = of('h');
    return w == null || h == null ? null : FxCanvas(w, h);
  }

  /// Video başlamadan hata verdi. Şifreli dosyaysa bir kez de geçici düz kopyayla denenir.
  void _videoFailed(Object err) {
    final f = _file;
    if (f == null || !f.sealed || _plain != null || _started || _sealedError != null) return _fail(tx('MP4 oynatılamadı: {v1}', {'v1': err}));
    _sealedError = err;
    f.plainCopy().then((p) {
      if (!mounted || !identical(_file, f)) return PlainCopy.drop(p);
      setState(() => _plain = p);
    }, onError: (Object e) {
      if (mounted) _fail(tx('MP4 oynatılamadı: {v1}', {'v1': e}));
    });
  }

  void _videoStarted() {
    final err = _sealedError;
    if (err != null && !_plainOnly) {
      _plainOnly = true; // bu telefonda sonraki videolar beklemeden düz kopyayla açılır
      ErrorLog.add('Hediye · video şifreli açılamadı, düz kopyayla oynadı', err);
    }
    _onStart();
  }

  // Animasyon kendi katmanında çizilir: her karede çevresindeki ekran (koltuklar, sohbet, arka plan) yeniden çizilmez.
  @override
  Widget build(BuildContext context) {
    if (isStyleUrl(widget.url)) return StylePreview(url: widget.url);
    return RepaintBoundary(child: _placed());
  }

  /// Animasyon açılamadıysa hediyenin simgesi. Simge de açılamazsa boş kalır; orada yapacak bir şey yok.
  Widget? _icon(BoxFit fit) {
    final fb = widget.fallbackUrl ?? '';
    if (!_failed || fb.isEmpty) return null;
    return NetImg(fb, fit: fit, gaplessPlayback: true, errorBuilder: (_, __, ___) => const SizedBox.shrink());
  }

  /// Kutuyu dolduran animasyon ya da ekrana, çizimin yerine göre yerleştirilen efekt.
  Widget _placed() {
    final w = widget;
    final stage = w.stage;
    if (stage == null && !w.seat) return _icon(w.fit) ?? _player(w.fit);
    final icon = _icon(BoxFit.contain);
    if (icon == null && _file == null) return const SizedBox.shrink();
    return LayoutBuilder(builder: (context, box) {
      final size = box.biggest;
      final FxSpot spot;
      if (icon != null) {
        spot = FxSpot(stage == null ? Offset.zero & size : FxPlace.icon(size, stage(size)), BoxFit.contain);
      } else {
        final dpr = MediaQuery.devicePixelRatioOf(context);
        spot = _spot ??= (stage == null ? FxPlace.seat(size, _parts.canvas, w.fit) : FxPlace.place(size, _parts.canvas, stage(size))).snap(dpr);
      }
      final stack = Stack(clipBehavior: Clip.none, children: [Positioned.fromRect(rect: spot.rect, child: icon ?? _player(spot.fit))]);
      // Odada hediye üst ve alt barın üstüne taşmaz.
      return stage == null ? stack : ClipRect(clipper: _AreaClip(stage(size).area(size)), child: stack);
    });
  }

  Widget _player(BoxFit fit) {
    final w = widget;
    final kind = _kind;
    if (kind == _Kind.mp4 && !_mp4Slot) return const SizedBox.shrink();
    if (_direct) {
      return NetImg(w.url, fit: fit, gaplessPlayback: true, errorBuilder: (_, err, ___) {
        _fail(tx('Görsel açılamadı: {v1}', {'v1': err}));
        return const SizedBox.shrink();
      });
    }
    final file = _file;
    if (file == null) return const SizedBox.shrink();
    switch (kind) {
      case _Kind.svga:
        return SvgaLite(file: file, fit: fit, repeat: w.repeat, fill: _parts.fill, onStart: _onStart, onDone: w.onDone == null ? null : _finish, onFail: _fail);
      case _Kind.mp4:
        return VapPlayer.file(
          _plain ?? file.path,
          secret: _plain == null ? file.key : null,
          fit: fit,
          loop: w.repeat,
          fusion: _parts.fusion,
          // İlk karenin resmi ayrı bir video çözücüsüyle çıkarılır; yalnızca ekranda kalan (döngülü) eşyada değer.
          showPoster: w.repeat,
          onStart: _videoStarted,
          onComplete: w.repeat ? null : _finish,
          onError: _videoFailed,
        );
      case _Kind.lottie:
        return LottieBuilder(
          lottie: _FileLottie(file),
          fit: fit,
          repeat: w.repeat,
          onLoaded: (c) {
            _onStart();
            if (!w.repeat && w.onDone != null) {
              _doneTimer?.cancel();
              _doneTimer = Timer(c.duration + const Duration(milliseconds: 300), _finish);
            }
          },
          errorBuilder: (_, err, ___) {
            _fail(tx('Lottie açılamadı: {v1}', {'v1': err}));
            return const SizedBox.shrink();
          },
        );
      case _Kind.image:
        return Image(image: _FileImage(file), fit: fit, gaplessPlayback: true, errorBuilder: (_, err, ___) {
          _fail(tx('Görsel açılamadı: {v1}', {'v1': err}));
          return const SizedBox.shrink();
        });
    }
  }
}

class _AreaClip extends CustomClipper<Rect> {
  const _AreaClip(this.area);
  final Rect area;
  @override
  Rect getClip(Size size) => area;
  @override
  bool shouldReclip(_AreaClip old) => old.area != area;
}

enum _Kind { svga, mp4, lottie, image }

/// Telefondaki Lottie dosyası; şifreliyse bellekte açılır. Aynı dosya bir kez ayrıştırılır (kitaplığın önbelleği).
@immutable
class _FileLottie extends LottieProvider {
  _FileLottie(this.file);
  final MediaFile file;

  @override
  Future<LottieComposition> load({BuildContext? context}) => Lottie.cache.putIfAbsent(this, () async {
        final plain = MemoryLottie(await file.read());
        try {
          return await plain.load();
        } finally {
          Lottie.cache.evict(plain); // açılmış metin önbellekte kalmasın, ayrıştırılmış hâli yeter
        }
      });

  @override
  bool operator ==(Object other) => other is _FileLottie && other.file.path == file.path;

  @override
  int get hashCode => file.path.hashCode;
}

/// Telefondaki resim dosyası; şifreliyse bellekte açılır.
@immutable
class _FileImage extends ImageProvider<_FileImage> {
  const _FileImage(this.file);
  final MediaFile file;

  @override
  Future<_FileImage> obtainKey(ImageConfiguration configuration) => SynchronousFuture<_FileImage>(this);

  @override
  ImageStreamCompleter loadImage(_FileImage key, ImageDecoderCallback decode) => MultiFrameImageStreamCompleter(
        codec: key.file.read().then(ui.ImmutableBuffer.fromUint8List).then(decode),
        scale: 1,
        debugLabel: key.file.path,
      );

  @override
  bool operator ==(Object other) => other is _FileImage && other.file.path == file.path;

  @override
  int get hashCode => file.path.hashCode;
}

/// Avatar çerçevesi: düzende her zaman avatar çapı × [kFrameScale] yer kaplar; çerçevenin kendi oranı
/// daha büyükse taşarak çizilir (yerleşim kaymaz), avatarla aynı merkezde.
class FrameBox extends StatelessWidget {
  final String url;
  final double avatarRadius;
  const FrameBox({super.key, required this.url, required this.avatarRadius});

  @override
  Widget build(BuildContext context) {
    final base = avatarRadius * 2 * kFrameScale;
    final size = avatarRadius * 2 * frameScaleOf(url);
    return IgnorePointer(
      child: SizedBox(
        width: base,
        height: base,
        child: OverflowBox(
          minWidth: size,
          maxWidth: size,
          minHeight: size,
          maxHeight: size,
          child: isStyleUrl(url) ? StyleFrame(url: url, avatarRadius: avatarRadius) : AnimAsset(key: ValueKey(url), url: url, repeat: true, cache: false),
        ),
      ),
    );
  }
}
