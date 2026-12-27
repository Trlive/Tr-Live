// GitHub'daki Android denemesi (android_derleme.yml): şifreli hediye, gerçek Android'in çözücüsünde oynuyor mu?
// Uygulamaya girmez: bu giriş noktasıyla ayrı, dağıtılmayan bir APK derlenir. Dosyaları içindeki küçük sunucudan, sunucumuzun
// verdiği biçimde alır ve uygulamanın kendi oynatıcısıyla oynatır. Sonucu kayda yazar; ci_sifreli_oynatma.sh okur.
// ignore_for_file: avoid_print, invalid_use_of_visible_for_testing_member
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/services/media_cache.dart';
import 'package:tr_live/services/media_vault.dart';
import 'package:tr_live/widgets/anim_asset.dart';
import 'package:tr_live/widgets/net_image.dart';

import '../test/support/sealed.dart';

/// test/fixtures/klip.mp4: kendi dönüştürücümüzün ürettiği 1,2 saniyelik saydam ve sesli video.
final Uint8List _clip = base64Decode(const String.fromEnvironment('KLIP'));

final Map<String, List<int>> _files = {
  for (final n in ['duz', 'hediye', 'cerceve', 'kare']) '$n.mp4': _clip,
  // 100×50, saniyede 20 kare, 2 kare; çizimsiz SVGA.
  'efekt.svga': ZLibCodec().encode([10, 3, 50, 46, 48, 18, 14, 13, 0, 0, 200, 66, 21, 0, 0, 72, 66, 24, 20, 32, 2]),
  'efekt.json': utf8.encode('{"v":"5.7.4","fr":30,"ip":0,"op":30,"w":100,"h":50,"nm":"x","ddd":0,"assets":[],"layers":[]}'),
  'rozet.png': base64Decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='),
};

String _url(String name) => '${Api.baseUrl}/media/$name';

Future<void> _serve() async {
  final server = await HttpServer.bind(InternetAddress.loopbackIPv4, Uri.parse(Api.baseUrl).port);
  server.listen((r) async {
    final name = r.uri.pathSegments.last, plain = _files[name];
    if (r.uri.path == '/api/media/key') {
      r.response
        ..headers.contentType = ContentType.json
        ..write(jsonEncode(keyReply()));
    } else if (name == 'duz.mp4') {
      r.response.add(_clip);
    } else if (plain != null && r.headers.value('x-media-seal') == '1') {
      r.response
        ..headers.set('x-media-seal', '1')
        ..add(sealMedia(plain, pack: name.endsWith('.json')));
    } else {
      r.response.statusCode = 404;
    }
    await r.response.close();
  });
}

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await _serve();
  Api.token = 'deneme';
  runApp(const MaterialApp(debugShowCheckedModeBanner: false, home: _Trial()));
}

class _Trial extends StatefulWidget {
  const _Trial();

  @override
  State<_Trial> createState() => _TrialState();
}

class _TrialState extends State<_Trial> {
  Widget _now = const SizedBox.shrink();
  int _bad = 0;

  @override
  void initState() {
    super.initState();
    _run();
  }

  void _say(String what, bool ok, [Object note = '']) {
    if (!ok) _bad++;
    print('SIFRELI ${ok ? 'GEÇTİ' : 'KALDI'}: $what $note');
  }

  Future<void> _step(String what, Future<void> Function() run) async {
    try {
      await run();
    } catch (e, st) {
      _say(what, false, '$e ${'$st'.split('\n').take(4).join(' | ')}');
    }
  }

  Future<List<String>> _in(String folder) async {
    final d = Directory(folder);
    return await d.exists() ? [for (final f in await d.list().toList()) if (f is File) f.path] : const [];
  }

  Future<void> _run() async {
    await _step('izleyen araç', () async {
      final on = await const MethodChannel('trlive/device').invokeMethod<bool>('watched');
      _say('temiz telefonda izleyen araç görülmüyor', on == false, '$on');
    });
    await _step('ilk kare', () async {
      final f = await MediaCache.get(_url('kare.mp4'));
      final copy = await f.plainCopy();
      const vap = MethodChannel('flutter_vap_kit');
      final a = await vap.invokeMethod<Uint8List>('poster', {'path': f.path, 'key': f.key});
      final b = await vap.invokeMethod<Uint8List>('poster', {'path': copy});
      PlainCopy.drop(copy);
      _say('şifreli videonun ilk karesi düz videonunkiyle aynı', f.sealed && a != null && listEquals(a, b), '${a?.length} / ${b?.length} bayt');
    });
    await _play('karşılaştırma: aynı video şifresiz', 'duz.mp4', once: true, sealed: false);
    await _play('hediye videosu baştan sona', 'hediye.mp4', once: true);
    await _play('döngülü çerçeve videosu', 'cerceve.mp4');
    await _play('SVGA', 'efekt.svga');
    await _play('Lottie', 'efekt.json');
    await _play('resim', 'rozet.png');
    await _step('telefondaki dosyalar', () async {
      _say('simge açılıyor', listEquals(await ImageDiskCache.load(_url('rozet.png')), _files['rozet.png']));
      await Future<void>.delayed(const Duration(seconds: 1));
      final kept = [...await _in(MediaCache.folder), ...await _in(ImageDiskCache.folder)];
      var plain = 0;
      for (final p in kept) {
        if (p.contains('_duz.mp4')) continue; // karşılaştırma videosu ve yanına çıkarılan sesi
        if (!hasBytes((await File(p).readAsBytes()).sublist(0, 4), 'TRLB'.codeUnits)) plain++;
      }
      _say('saklanan dosyaların hepsi şifreli', kept.length == 9 && plain == 0, '${kept.length} dosya, karşılaştırma dışında $plain düz');
      _say('geçici kopya kalmadı', (await _in(PlainCopy.folder)).isEmpty);
    });
    print('SIFRELI OYNATMA: ${_bad == 0 ? 'GEÇTİ' : 'KALDI'}');
  }

  /// [once]: sesiyle bir kez oynar ve biter; değilse başlar ve iki saniye hatasız sürer. Şifresiz videonun ([sealed] değil)
  /// sesi saklandığı dosyadan çalar, geçici kopya çıkmaz.
  Future<void> _play(String what, String name, {bool once = false, bool sealed = true}) => _step(what, () async {
        final w = Stopwatch()..start();
        int? shown;
        var done = false, sound = false;
        String? fail;
        setState(() => _now = AnimAsset(
              key: ValueKey(name),
              url: _url(name),
              repeat: !once,
              sound: once,
              onShow: (_) => shown = w.elapsedMilliseconds,
              onDone: once ? () => done = true : null,
              onFail: (m) => fail = m,
            ));
        while (fail == null && !(once ? done : shown != null) && w.elapsed < const Duration(seconds: 20)) {
          await Future<void>.delayed(const Duration(milliseconds: 100));
          sound |= once && (await _in(PlainCopy.folder)).any((p) => p.endsWith('.aac'));
        }
        if (!once) await Future<void>.delayed(const Duration(seconds: 2));
        _say(what, fail == null && shown != null && (!once || (done && sound == sealed)),
            fail ?? 'ilk kare ${shown ?? '-'} ms${once ? ' · bitti: $done · geçici ses dosyası: $sound' : ''}');
        setState(() => _now = const SizedBox.shrink());
      });

  @override
  Widget build(BuildContext context) => Scaffold(backgroundColor: const Color(0xFF123456), body: Center(child: SizedBox.square(dimension: 300, child: _now)));
}
