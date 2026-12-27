import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/services/fx_sound.dart';
import 'package:tr_live/services/media_vault.dart';

import 'support/fx_files.dart';

void main() {
  late Directory dir;
  setUp(() async => dir = await Directory.systemTemp.createTemp('ses'));
  tearDown(() => dir.delete(recursive: true));

  Future<String> write(String name, List<int> bytes) async {
    final f = File('${dir.path}/$name');
    await f.writeAsBytes(bytes);
    return f.path;
  }

  Future<FxSound?> sound(String path) => Mp4Audio.of(MediaFile(File(path)));

  test('ses izi videodan ayrılır: her örnek ADTS başlığıyla, sırayla ve eksiksiz', () async {
    final path = await write('a.mp4', mp4Movie(audio: aacTrack));
    final s = (await sound(path))!;
    expect((s.path, s.delay, s.from), ('$path.aac', Duration.zero, Duration.zero));
    final b = await File(s.path).readAsBytes();
    var p = 0;
    for (var i = 0; i < sampleSizes.length; i++) {
      expect(b.sublist(p, p + 2), [0xff, 0xf1], reason: 'örnek $i eşleme sözcüğü');
      expect((b[p + 2] >> 6, (b[p + 2] >> 2) & 15, ((b[p + 2] & 1) << 2) | (b[p + 3] >> 6)), (1, 4, 2), reason: 'LC, 44,1 kHz, 2 kanal');
      final n = ((b[p + 3] & 3) << 11) | (b[p + 4] << 3) | (b[p + 5] >> 5);
      expect(n, sampleSizes[i] + 7);
      expect(b.sublist(p + 7, p + n), List.filled(sampleSizes[i], i + 1), reason: 'video baytı karışmaz');
      p += n;
    }
    expect(p, b.length);
  });

  test('ikinci oynatmada dosya yeniden çıkarılmaz', () async {
    final path = await write('a.mp4', mp4Movie(audio: aacTrack));
    final s = (await sound(path))!;
    await File(s.path).writeAsBytes([1, 2, 3]);
    await sound(path);
    expect(await File(s.path).length(), 3);
  });

  test('sessiz hediyede ses oynatıcısı açılmaz', () async {
    expect(await sound(await write('b.mp4', mp4Movie())), isNull);
  });

  test('ses görüntüden sonra başlıyorsa gecikmesi okunur', () async {
    final edits = mp4Box('edts', mp4Full('elst', [...u32(2), ...u32(776), ...u32(0xffffffff), ...u32(0x10000), ...u32(4000), ...u32(0), ...u32(0x10000)]));
    final s = await sound(await write('c.mp4', mp4Movie(audio: (c) => aacTrack(c, edits: edits))));
    expect(s!.delay, const Duration(milliseconds: 776));
  });

  test('MP3 izi olduğu gibi çıkarılır', () async {
    for (final entry in [mp4a(esds(0x6B, const [])), mp4Box('.mp3', List.filled(28, 0))]) {
      final path = await write('m${entry.length}.mp4', mp4Movie(audio: (c) => aacTrack(c, entry: entry)));
      final s = await sound(path);
      expect(s!.path, '$path.mp3');
      expect(await File(s.path).readAsBytes(), [for (var i = 0; i < sampleSizes.length; i++) ...List.filled(sampleSizes[i], i + 1)]);
    }
  });

  test('tanınmayan ses türü ya da bozuk tablo: ses eskisi gibi dosyanın kendisinden çalar', () async {
    final ac3 = await write('d.mp4', mp4Movie(audio: (c) => aacTrack(c, entry: mp4Box('ac-3', List.filled(28, 0)))));
    expect((await sound(ac3))!.path, ac3);
    final cut = await write('e.mp4', mp4Movie(audio: (c) => aacTrack([c[0], c[1], 1 << 28])));
    expect((await sound(cut))!.path, cut);
    expect(dir.listSync().where((f) => f.path.endsWith('.part')), isEmpty);
  });

  test('MP4 olmayan dosyada hata vermez', () async {
    expect(await sound(await write('f.mp4', [1, 2, 3])), isNull);
    expect((await sound('${dir.path}/yok.mp4'))?.path, '${dir.path}/yok.mp4');
  });
}
