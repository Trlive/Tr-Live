import 'dart:async';
import 'package:flutter/painting.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:tr_live/widgets/net_image.dart';

void main() {
  test('zaman aşımında ve kopmada bir kez yeniden denenir', () async {
    for (final Exception error in [TimeoutException('ağ'), http.ClientException('koptu')]) {
      var calls = 0;
      final r = await ImageDiskCache.retryOnce(() async {
        if (++calls == 1) throw error;
        return 'tamam';
      }, wait: Duration.zero);
      expect(r, 'tamam');
      expect(calls, 2);
    }
  });

  test('ikinci deneme de başarısızsa hata gizlenmez', () async {
    var calls = 0;
    await expectLater(
      ImageDiskCache.retryOnce<String>(() async {
        calls++;
        throw TimeoutException('ağ');
      }, wait: Duration.zero),
      throwsA(isA<TimeoutException>()),
    );
    expect(calls, 2);
  });

  test('sunucu yanıtı (404) yeniden denenmez', () async {
    var calls = 0;
    await expectLater(
      ImageDiskCache.retryOnce<String>(() async {
        calls++;
        throw NetworkImageLoadException(statusCode: 404, uri: Uri.parse('https://ornek.test/a.jpg'));
      }, wait: Duration.zero),
      throwsA(isA<NetworkImageLoadException>()),
    );
    expect(calls, 1);
  });
}
