import 'dart:io';
import 'dart:typed_data';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/services/local_music.dart';

/// Sıradaki şarkı odada arka planda yüklenirken yükleme hattı dolmasın (konuşanın sesi kesilmesin).
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final song = Uint8List.fromList([for (var i = 0; i < 100000; i++) i % 251]);

  late List<int> got;
  late http.BaseRequest last;
  var status = 200;

  setUp(() {
    got = [];
    status = 200;
    Api.client = MockClient.streaming((req, body) async {
      last = req;
      got = [];
      await for (final c in body) {
        got.addAll(c);
      }
      return http.StreamedResponse(Stream.value('{"track":{"id":"t1"}}'.codeUnits), status);
    });
  });

  Future<int> send(int? Function()? rate) async {
    final t = Stopwatch()..start();
    final r = await Api.postBytes('/api/rooms/x/music/upload', song, 'audio/mpeg', query: {'title': 'a'}, bytesPerSec: rate);
    expect((r['track'] as Map)['id'], 't1');
    return t.elapsedMilliseconds;
  }

  test('hız verilirse gövde o hızla ve eksiksiz gider', () async {
    final ms = await send(() => 125000); // 100 KB / 125 KB/sn = 0,8 sn
    expect(ms, inInclusiveRange(700, 3000));
    expect(got, song);
    expect(last.contentLength, song.length);
    expect(last.headers['Content-Type'] ?? last.headers['content-type'], startsWith('audio/mpeg'));
    expect(last.url.queryParameters['title'], 'a');
  });

  test('şarkı şimdi istenirse kalanı tam hızla gider', () async {
    var asked = 0;
    final ms = await send(() => ++asked <= 2 ? 125000 : null); // yalnız ilk iki parça yavaş
    expect(ms, lessThan(700));
    expect(got, song);
  });

  test('hız verilmezse eski davranış (tek seferde)', () async {
    expect(await send(null), lessThan(500));
    expect(got, song);
  });

  test('bağlantı koparsa hata verilir ve gövde yollanmaya devam edilmez', () async {
    var asked = 0;
    Api.client = MockClient.streaming((req, body) async => throw const SocketException('koptu'));
    await expectLater(
        Api.postBytes('/x', song, 'audio/mpeg', bytesPerSec: () {
          asked++;
          return 125000;
        }),
        throwsA(isA<ApiException>()));
    final before = asked;
    await Future<void>.delayed(const Duration(milliseconds: 400));
    expect(asked, lessThanOrEqualTo(before + 1));
  });

  test('arka plan hızı: 1 Mbit/sn; 25 MB dosya da 2,5 dakikada biter (sunucu isteği 5 dk bekler)', () {
    expect(LocalMusic.backgroundRate(5 << 20), 125000);
    expect((25 << 20) / LocalMusic.backgroundRate(25 << 20), lessThanOrEqualTo(150.1));
  });
}
