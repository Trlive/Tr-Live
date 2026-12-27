// Telefonun ses oynatıcısı (just_audio) ile şeffaf video görünümünün (flutter_vap_kit) taklidi: hangi dosyanın ne zaman
// çalındığı sorulabilsin diye çağrıları kaydeder. Görüntünün ve sesin kendisi burada ölçülmez.
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/services/media_cache.dart';

class FakeFx {
  FakeFx(this.t) {
    _on('com.ryanheise.just_audio.methods', _player);
    _on('com.ryanheise.audio_session', (_) async => null);
    _on('flutter_vap_kit', (c) async {
      log.add('video:${c.method}');
      return null;
    });
    _on(SystemChannels.platform_views.name, _view, SystemChannels.platform_views.codec);
    addTearDown(() {
      for (final (name, codec) in _channels) {
        _m.setMockMethodCallHandler(MethodChannel(name, codec), null);
      }
      for (final f in _files) {
        for (final x in [f, File('${f.path}.aac'), File('${f.path}.mp3')]) {
          if (x.existsSync()) x.deleteSync();
        }
      }
    });
  }

  final WidgetTester t;

  /// Sırasıyla olanlar: 'ses:init', 'ses:load dosya', 'ses:play', 'video:play', …
  final List<String> log = [];

  /// Video görünümüne gönderilen oynatma istekleri.
  final List<Map<dynamic, dynamic>> plays = [];

  /// Ses oynatıcısına verilen dosyalar (tam yol).
  final List<String> sounds = [];
  int? _viewId;
  final List<File> _files = [];
  final List<(String, MethodCodec)> _channels = [];

  TestDefaultBinaryMessenger get _m => t.binding.defaultBinaryMessenger;

  void _on(String name, Future<Object?> Function(MethodCall) f, [MethodCodec codec = const StandardMethodCodec()]) {
    _channels.add((name, codec));
    _m.setMockMethodCallHandler(MethodChannel(name, codec), f);
  }

  Future<Object?> _player(MethodCall c) async {
    log.add('ses:${c.method}');
    if (c.method != 'init') return <String, Object?>{};
    final id = (c.arguments as Map)['id'];
    for (final e in ['events', 'data']) {
      _on('com.ryanheise.just_audio.$e.$id', (_) async => null);
    }
    _on('com.ryanheise.just_audio.methods.$id', (c) async {
      if (c.method == 'load') {
        final path = Uri.parse(RegExp(r'file://[^,}\s]+').firstMatch('${c.arguments}')!.group(0)!).toFilePath();
        sounds.add(path);
        log.add('ses:load ${path.split('/').last}');
        await _m.handlePlatformMessage('com.ryanheise.just_audio.events.$id', const StandardMethodCodec().encodeSuccessEnvelope({
          'processingState': 3, // hazır
          'updateTime': 0,
          'updatePosition': 0,
          'bufferedPosition': 0,
          'duration': 5000000,
          'currentIndex': 0,
        }), (_) {});
        return {'duration': 5000000};
      }
      if (c.method == 'play' || c.method == 'pause') log.add('ses:${c.method}');
      return <String, Object?>{};
    });
    return null;
  }

  Future<Object?> _view(MethodCall c) async {
    if (c.method == 'create') {
      final id = _viewId = (c.arguments as Map)['id'] as int;
      _on('flutter_vap_kit/view_$id', (c) async {
        log.add('video:${c.method}');
        if (c.method == 'play') plays.add(c.arguments as Map);
        return null;
      });
      return id;
    }
    if (c.method == 'resize') return {'width': (c.arguments as Map)['width'], 'height': (c.arguments as Map)['height']};
    return null;
  }

  /// Video oynatıcısından gelen bildirim (onStart, onComplete, onError).
  Future<void> video(String method, [Map<String, Object?> extra = const {}]) async {
    final data = const StandardMethodCodec().encodeMethodCall(MethodCall(method, {'ticket': plays.last['ticket'], ...extra}));
    await _m.handlePlatformMessage('flutter_vap_kit/view_$_viewId', data, (_) {});
    await t.pump();
  }

  /// [url] adresinin dosyasını telefonda inmiş gibi hazırlar (indirme yapılmaz).
  void file(String url, List<int> bytes) {
    final path = url.split('?').first;
    final f = File('${MediaCache.folder}/${path.hashCode.toUnsigned(32).toRadixString(16)}_${path.split('/').last}');
    f.parent.createSync(recursive: true);
    f.writeAsBytesSync(bytes);
    _files.add(f);
  }

  /// Gerçek dosya işlemleri bitip [done] olana kadar bekler.
  Future<void> until(bool Function() done, {String? reason}) async {
    for (var i = 0; i < 150 && !done(); i++) {
      await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
      await t.pump();
    }
    expect(done(), isTrue, reason: reason ?? 'beklenen olmadı; olanlar: $log');
  }

  /// Ekranı kapatır, oynatıcıların kapanmasını bekler (kapanış arka planda sürer).
  Future<void> close() async {
    await t.pumpWidget(const SizedBox());
    if (log.contains('ses:init')) await until(() => log.contains('ses:disposePlayer') || log.contains('ses:disposeAllPlayers'));
    await quiet(60);
  }

  /// Kısa süre bekler: olmaması gereken bir şeyin olmadığını görmek için.
  Future<void> quiet([int ms = 120]) async {
    for (var i = 0; i < ms ~/ 20; i++) {
      await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
      await t.pump();
    }
  }
}

/// Telefon ekranı ölçüsü (mantıksal piksel).
void phoneScreen(WidgetTester t, {Size size = const Size(360, 800), double ratio = 3}) {
  t.view
    ..devicePixelRatio = ratio
    ..physicalSize = size * ratio;
  addTearDown(t.view.reset);
}
