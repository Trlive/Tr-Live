import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:flutter/services.dart' show MethodChannel;
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/hybrid/asset_manager/asset_manifest.dart';
import 'package:tr_live/hybrid/asset_manager/asset_prefetch.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/services/media_cache.dart';

/// Arka plan indirmelerinin odadaki sesi kesmemesi: tek dosya, sınırlı hız, gerekince tam hız, mobil veride durma.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  var open = 0, peak = 0, metered = false, inRoom = false;
  final asked = <String>[];
  Map<String, dynamic>? manifest;
  var sizeOf = (String url) => 4000;
  final realRoom = MediaCache.roomActive;

  setUp(() {
    open = peak = 0;
    metered = inRoom = false;
    manifest = null;
    asked.clear();
    sizeOf = (_) => 4000;
    MediaCache.hold = false;
    MediaCache.networkChanged();
    MediaCache.takeDropped();
    MediaCache.roomActive = () => inRoom;
    SharedPreferences.setMockInitialValues({});
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('trlive/device'), (c) async => c.method == 'isMetered' ? metered : null);
    // Her dosya 20 ms gecikmeyle, 4 KB'lık parçalarla gelir. Sayaç: aynı anda kaç dosya iniyor.
    Api.client = MockClient.streaming((req, _) async {
      final url = req.url.toString();
      if (url.contains('/api/')) {
        return http.StreamedResponse(Stream.value(utf8.encode(jsonEncode(manifest ?? {}))), 200);
      }
      asked.add(url);
      open++;
      if (open > peak) peak = open;
      final size = sizeOf(url);
      Stream<List<int>> body() async* {
        try {
          await Future<void>.delayed(const Duration(milliseconds: 20));
          for (var i = 0; i < size; i += 4000) {
            yield List.filled(size - i < 4000 ? size - i : 4000, 1);
          }
        } finally {
          open--;
        }
      }

      return http.StreamedResponse(body(), 200, contentLength: size);
    });
  });

  var n = 0;
  final run = DateTime.now().microsecondsSinceEpoch;
  String file() => 'https://ornek.test/g/$run-${n++}.webp';
  Future<void> until(bool Function() ok, {int ms = 8000}) async {
    final t = Stopwatch()..start();
    while (!ok()) {
      if (t.elapsedMilliseconds > ms) fail('beklenen durum $ms ms içinde oluşmadı');
      await Future<void>.delayed(const Duration(milliseconds: 5));
    }
  }

  test('odadayken önceden indirme TEK dosya, oda dışında en çok 3', () async {
    inRoom = true;
    MediaCache.prefetch([for (var i = 0; i < 8; i++) file()]);
    await until(() => asked.length == 8 && open == 0);
    expect(peak, 1);

    inRoom = false;
    peak = 0;
    MediaCache.prefetch([for (var i = 0; i < 12; i++) file()]);
    await until(() => asked.length == 20 && open == 0);
    expect(peak, 3);
  });

  test('varlık listesi odada 40 dosyayı aynı anda istemez (eskiden hepsi birden iniyordu, ses kesiliyordu)', () async {
    inRoom = true;
    manifest = {
      'version': 'v$run',
      'assets': [for (var i = 0; i < 40; i++) {'url': file(), 'kind': 'gift', 'priority': i < 20 ? 1 : 2, 'bytes': 4000}],
    };
    await AssetPrefetch.run(force: true);
    expect(AssetManifest.entries.length, 40);
    await until(() => asked.length == 40 && open == 0);
    expect(peak, 1);
    // Öncelik sırası korunur: 1. öncelikli dosyalar önce.
    final first = {for (final e in AssetManifest.entries) if (e.priority == 1) e.url};
    expect(asked.take(20).toSet(), first);
  });

  test('odadayken hız sınırı uygulanır; dosya gerekince kalanı tam hızla iner', () async {
    inRoom = true;
    sizeOf = (_) => 200000; // 2 Mbit/sn ile 0,8 sn
    final slow = file();
    final t = Stopwatch()..start();
    MediaCache.prefetch([slow]);
    await until(() => asked.length == 1 && open == 0);
    expect(t.elapsedMilliseconds, greaterThan(650));

    sizeOf = (_) => 2000000; // 2 Mbit/sn ile 8 sn
    final urgent = file();
    MediaCache.prefetch([urgent]);
    await until(() => asked.length == 2);
    t.reset();
    final f = await MediaCache.get(urgent); // hediye geldi: şimdi oynatılacak
    expect(t.elapsedMilliseconds, lessThan(3000));
    expect(await f.length(), 2000000);
    expect(asked.length, 2, reason: 'aynı dosya ikinci kez istenmez');
  });

  test('ses zayıfken arka plan indirmesi bekler, düzelince sürer', () async {
    inRoom = true;
    sizeOf = (_) => 40000;
    MediaCache.hold = true;
    MediaCache.prefetch([file()]);
    await until(() => asked.length == 1);
    await Future<void>.delayed(const Duration(milliseconds: 600)); // sınırsız olsa çoktan bitmişti
    expect(open, 1);
    MediaCache.hold = false;
    await until(() => open == 0);
  });

  test('mobil veride önceden indirme başlamaz; indirme sürerken mobil veriye geçilirse sıra bırakılır', () async {
    metered = true;
    MediaCache.prefetch([file(), file()]);
    await Future<void>.delayed(const Duration(milliseconds: 100));
    expect(asked, isEmpty);

    metered = false;
    MediaCache.networkChanged();
    inRoom = true;
    sizeOf = (_) => 50000;
    MediaCache.prefetch([for (var i = 0; i < 5; i++) file()]);
    await until(() => asked.length == 1);
    metered = true;
    MediaCache.networkChanged();
    await until(() => open == 0);
    await Future<void>.delayed(const Duration(milliseconds: 100));
    expect(asked.length, 1, reason: 'kalan 4 dosya kotadan inmez');
    expect(MediaCache.takeDropped(), isTrue, reason: 'Wi-Fi ile girilen sonraki odada yeniden denenir');
    expect(MediaCache.takeDropped(), isFalse);
  });

  test('yarım inen dosya önbelleğe girmez', () async {
    sizeOf = (_) => 10000;
    final u = file();
    await expectLater(MediaCache.get(u, expectedBytes: 10000).then((f) => f.length()), completion(10000));
    // Telefonda kalmış, boyutu tutmayan eski dosya silinip yeniden iner; tutan dosya yeniden istenmez.
    asked.clear();
    sizeOf = (_) => 12000;
    expect(await (await MediaCache.get(u, expectedBytes: 12000)).length(), 12000);
    expect(await (await MediaCache.get(u, expectedBytes: 12000)).length(), 12000);
    expect(asked, [u]);
    Api.client = MockClient.streaming((_, _) async => http.StreamedResponse(Stream.value(List.filled(500, 1)), 200, headers: {'content-length': '10000'}));
    await expectLater(MediaCache.get(file()), throwsException);
  });

  tearDownAll(() async {
    MediaCache.roomActive = realRoom;
    final d = Directory(MediaCache.folder);
    if (await d.exists()) {
      await for (final e in d.list()) {
        if (e.path.contains('$run-')) await e.delete();
      }
    }
  });
}
