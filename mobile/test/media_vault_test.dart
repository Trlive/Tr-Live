import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';

import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/services/app_integrity.dart';
import 'package:tr_live/services/fx_sound.dart';
import 'package:tr_live/services/media_cache.dart';
import 'package:tr_live/services/media_vault.dart';
import 'package:tr_live/widgets/net_image.dart';

import 'support/fx_files.dart';
import 'support/sealed.dart';

/// Hediye, çerçeve ve efekt dosyaları telefonda şifreli durur, yalnız bellekte açılır (sunucu: media_seal.service.js).
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final fixture = jsonDecode(File('test/fixtures/media_seal.json').readAsStringSync()) as Map;
  Uint8List sample(int i, String part) => base64Decode((fixture['files'] as List)[i][part] as String);

  late Directory dir;
  late int keyCalls;
  late List<http.Request> asked;
  late http.Response Function() keyAnswer;
  late http.Response Function(http.Request r) fileAnswer;
  final run = DateTime.now().microsecondsSinceEpoch;
  var n = 0;
  String media(String ext) => Api.absoluteUrl('/media/$run-${n++}.$ext')!;
  http.Response json(Object o, [int code = 200]) => http.Response(jsonEncode(o), code, headers: {'content-type': 'application/json'});

  setUp(() async {
    dir = await Directory.systemTemp.createTemp('kasa');
    FlutterSecureStorage.setMockInitialValues({});
    MediaVault.reset();
    keyCalls = 0;
    asked = [];
    keyAnswer = () => json(keyReply());
    fileAnswer = (_) => http.Response('yok', 404);
    Api.token = 't';
    Api.client = MockClient((r) async {
      if (r.url.path == '/api/media/key') {
        keyCalls++;
        return keyAnswer();
      }
      asked.add(r);
      return fileAnswer(r);
    });
  });
  tearDown(() async {
    Api.token = null;
    await dir.delete(recursive: true);
  });
  tearDownAll(() async {
    for (final d in [MediaCache.folder, ImageDiskCache.folder]) {
      if (!await Directory(d).exists()) continue;
      await for (final e in Directory(d).list()) {
        if (e.path.contains('$run-')) await e.delete();
      }
    }
  });

  Future<File> write(List<int> bytes, [String name = 'a.bin']) => File('${dir.path}/$name').writeAsBytes(bytes);
  Future<List<File>> temps() async =>
      [for (final f in await Directory(PlainCopy.folder).list().toList()) if (f is File && f.path.split('/').last.startsWith('${pid}_')) f];

  group('dosya', () {
    test('sunucunun şifrelediği örnekler açılır; yanlış anahtar ve bozuk başlık açılmaz', () async {
      keyAnswer = () => json({'v': 1, 'id': fixture['keyId'], 'key': fixture['key']});
      for (final (i, packed) in [(0, false), (1, true)]) {
        final m = (await MediaFile.open(await write(sample(i, 'sealed'))))!;
        expect((m.sealed, m.packed), (true, packed));
        expect(await m.read(), sample(i, 'plain'));
        expect(await MediaFile.unseal(sample(i, 'sealed')), sample(i, 'plain'));
        // Testlerin kullandığı şifreleyici sunucununkiyle aynı dosyayı üretir.
        if (!packed) {
          expect(sealMedia(sample(i, 'plain'), root: base64Decode('${fixture['key']}'), salt: sample(i, 'sealed').sublist(12, 28)), sample(i, 'sealed'));
        }
      }
      expect(await MediaFile.open(await write(sealMedia([1, 2, 3]))), isNull, reason: 'başka anahtarla şifrelenmiş');
      final broken = sample(0, 'sealed')..[30] ^= 1;
      expect(await MediaFile.open(await write(broken)), isNull);
    });

    test('düz dosya olduğu gibi okunur; anahtar istenmez', () async {
      final m = (await MediaFile.open(await write([5, 6, 7])))!;
      expect((m.sealed, await m.length()), (false, 3));
      expect(await m.read(), [5, 6, 7]);
      expect(await MediaFile.unseal(Uint8List.fromList([9, 9])), [9, 9]);
      expect(keyCalls, 0);
    });

    test('büyük dosya: istenen her yerinden doğru okunur, geçici düz kopyası bitince silinir', () async {
      final rnd = Random(3);
      final plain = Uint8List.fromList(List.generate(700 * 1024 + 13, (_) => rnd.nextInt(256)));
      final m = (await MediaFile.open(await write(sealMedia(plain), 'b.mp4')))!;
      expect(await m.length(), plain.length);
      expect(await m.read(), plain);
      await m.reading((r) async {
        expect(r.length, plain.length);
        for (var i = 0; i < 300; i++) {
          final at = rnd.nextInt(plain.length), len = rnd.nextInt(400);
          expect(await r.read(at, len), plain.sublist(at, min(at + len, plain.length)), reason: '$at+$len');
        }
      });
      final copy = await m.plainCopy();
      expect(copy, startsWith(PlainCopy.folder));
      expect(await File(copy).readAsBytes(), plain);
      PlainCopy.drop(copy);
      await Future<void>.delayed(const Duration(milliseconds: 50));
      expect(await File(copy).exists(), isFalse);
    });

    test('şifreli videonun sesi geçici klasöre çıkarılır, videonun yanına yazılmaz', () async {
      final movie = mp4Movie(audio: aacTrack);
      final plain = (await Mp4Audio.of(MediaFile(await write(movie, 'd.mp4'))))!;
      final sealed = (await Mp4Audio.of((await MediaFile.open(await write(sealMedia(movie), 's.mp4')))!))!;
      expect((plain.temp, sealed.temp), (false, true));
      expect(sealed.path, startsWith(PlainCopy.folder));
      expect(await File(sealed.path).readAsBytes(), await File(plain.path).readAsBytes());
      expect([for (final f in dir.listSync()) f.path.split('/').last]..sort(), ['d.mp4', 'd.mp4.aac', 's.mp4']);
      PlainCopy.drop(sealed.path);
      // Ses türü tanınmayan şifreli video: dosyanın kendisinden çalınamaz, geçici kopyadan çalar.
      final ac3 = mp4Movie(audio: (c) => aacTrack(c, entry: mp4Box('ac-3', List.filled(28, 0))));
      final other = (await Mp4Audio.of((await MediaFile.open(await write(sealMedia(ac3), 't.mp4')))!))!;
      expect(other.temp, isTrue);
      expect(await File(other.path).readAsBytes(), ac3);
      PlainCopy.drop(other.path);
      await Future<void>.delayed(const Duration(milliseconds: 50));
      expect(await temps(), isEmpty);
    });
  });

  group('anahtar', () {
    final url = Api.absoluteUrl('/media/x.mp4')!;

    test('bir kez alınır, güvenli depoda saklanır; sonraki açılışta sunucuya sorulmaz', () async {
      final h = await Future.wait([MediaVault.headers(url), MediaVault.headers(url), MediaVault.headers(url)]);
      expect(h, everyElement({'Authorization': 'Bearer t', 'X-Media-Seal': '1'}));
      expect(keyCalls, 1);
      MediaVault.reset(); // uygulama yeniden açıldı
      expect((await MediaVault.headers(url))['X-Media-Seal'], '1');
      expect(keyCalls, 1);
    });

    test('başka sunucunun dosyasında ve oturum yokken ne anahtar ne başlık gider', () async {
      expect(await MediaVault.headers('https://cdn.example/a.png'), isEmpty);
      Api.token = null;
      expect(await MediaVault.headers(url), isEmpty);
      expect(keyCalls, 0);
    });

    test('eski sunucu (404): dosya düz istenir, anahtar her dosyada yeniden sorulmaz', () async {
      keyAnswer = () => json({'message': 'yok'}, 404);
      expect(await MediaVault.headers(url), {'Authorization': 'Bearer t'});
      await MediaVault.headers(url);
      expect(keyCalls, 1);
    });

    test('anahtar hiç yokken şifreli dosya hata verir ama silinmez', () async {
      keyAnswer = () => json({'message': 'yok'}, 503);
      final f = await write(sealMedia([1, 2, 3]));
      await expectLater(MediaFile.open(f), throwsStateError);
      expect(await f.exists(), isTrue);
    });

    test('sunucunun anahtarı değişince yenisi alınır', () async {
      await MediaVault.headers(url);
      final fresh = Uint8List.fromList(List.filled(32, 9));
      keyAnswer = () => json(keyReply(fresh));
      MediaVault.allowAsk();
      expect(await MediaFile.unseal(sealMedia([4, 5], root: fresh)), [4, 5]);
      expect(keyCalls, 2);
      expect(await MediaFile.unseal(sealMedia([4, 5])), isNull, reason: 'eski anahtarla şifreli dosya artık açılmaz');
    });
  });

  test('uygulamanın içini okuyan araç bağlıyken hediye dosyası açılmaz ve düz istenmez; kullanıcı fotoğrafı etkilenmez', () async {
    const device = MethodChannel('trlive/device');
    final m = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    var looks = 0;
    m.setMockMethodCallHandler(device, (c) async => c.method == 'watched' && ++looks > 0);
    AppIntegrity.resetForTest();
    AppIntegrity.active = true;
    addTearDown(() {
      m.setMockMethodCallHandler(device, null);
      AppIntegrity.active = false;
      AppIntegrity.resetForTest();
    });
    fileAnswer = (_) => http.Response.bytes(sealMedia([1, 2, 3]), 200);
    await expectLater(MediaCache.get(media('mp4')), throwsStateError);
    expect(asked.single.headers['X-Media-Seal'], '1', reason: 'sunucudan düz dosya istenmez');
    expect((keyCalls, looks), (0, 1));
    fileAnswer = (_) => http.Response.bytes([7, 8], 200);
    expect(await ImageDiskCache.load(media('jpg')), [7, 8]);
  });

  group('önbellek', () {
    http.Response sealed(List<int> plain, {Uint8List? root}) =>
        http.Response.bytes(sealMedia(plain, root: root), 200, headers: {'content-type': 'application/octet-stream', 'x-media-seal': '1'});
    final clip = [for (var i = 0; i < 4000; i++) i * 31 & 255];

    test('hediye dosyası telefonda şifreli durur; ikinci kez inmez', () async {
      fileAnswer = (_) => sealed(clip);
      final url = media('mp4');
      final m = await MediaCache.get(url, expectedBytes: clip.length);
      expect(asked.single.headers['X-Media-Seal'], '1');
      expect(await m.read(), clip);
      final disk = await File(m.path).readAsBytes();
      expect(hasBytes(disk, clip.sublist(0, 16)), isFalse);
      expect(m.path, startsWith(MediaCache.folder));
      expect(await (await MediaCache.get(url, expectedBytes: clip.length)).read(), clip);
      expect(asked.length, 1);
    });

    test('anahtar değişmişse telefondaki dosya yeniden iner; yarım dosya önbelleğe girmez', () async {
      final fresh = Uint8List.fromList(List.filled(32, 5));
      final url = media('mp4');
      fileAnswer = (_) => sealed(clip);
      await MediaCache.get(url);
      keyAnswer = () => json(keyReply(fresh));
      MediaVault.allowAsk();
      fileAnswer = (_) => sealed(clip, root: fresh);
      expect(await (await MediaFile.open(await write(sealMedia([1], root: fresh))))!.read(), [1]); // yeni anahtar alındı
      expect(await (await MediaCache.get(url)).read(), clip);
      expect(asked.length, 2);
      fileAnswer = (_) => http.Response.bytes(sealMedia(clip).sublist(0, 900), 200, headers: {'content-length': '4032', 'x-media-seal': '1'});
      await expectLater(MediaCache.get(media('mp4')), throwsException);
    });

    test('simge ve çerçeve görseli telefonda şifreli durur, ekrana açılmış gider', () async {
      fileAnswer = (_) => sealed(clip);
      final url = media('png');
      expect(await ImageDiskCache.load(url), clip);
      Future<File?> stored() async {
        for (final f in Directory(ImageDiskCache.folder).listSync()) {
          if (f is File && f.path.endsWith(Uri.parse(url).pathSegments.last)) return f;
        }
        return null;
      }

      File? f;
      for (var i = 0; i < 50 && f == null; i++) {
        await Future<void>.delayed(const Duration(milliseconds: 10));
        f = await stored();
      }
      expect(hasBytes(await f!.readAsBytes(), clip.sublist(0, 16)), isFalse);
      expect(await ImageDiskCache.load(url), clip);
      expect(asked.length, 1, reason: 'ikinci kez telefondan');
    });

    test('kullanıcı fotoğrafı (düz dosya) eskisi gibi', () async {
      fileAnswer = (_) => http.Response.bytes(clip, 200);
      expect(await ImageDiskCache.load(media('jpg')), clip);
      expect(await (await MediaCache.get(media('webp'))).read(), clip);
    });
  });
}
