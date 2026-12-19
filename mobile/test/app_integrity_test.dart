import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/services/app_integrity.dart';

void main() {
  const pin = 'A40D2677D311E6F98015629AC1652FDA95295C72797F7B4DA455BE09C8C6EB49';

  test('resmî sertifika eşleşir (büyük/küçük harf ve iki nokta farkı önemsiz)', () {
    expect(AppIntegrity.matches(pin, [pin]), isTrue);
    expect(AppIntegrity.matches(pin.toLowerCase(), [pin]), isTrue);
    final colons = RegExp('..').allMatches(pin).map((m) => m.group(0)).join(':');
    expect(AppIntegrity.matches(pin, [colons]), isTrue);
  });

  test('yeniden imzalanmış APK (başka sertifika) eşleşmez', () {
    const other = '2598744400000000000000000000000000000000000000000000000000B689';
    expect(AppIntegrity.matches(pin, [other]), isFalse);
    expect(AppIntegrity.matches(pin, const []), isFalse);
  });

  test('bozuk / kısa beklenen değer hiçbir şeyle eşleşmez', () {
    expect(AppIntegrity.matches('ABC', ['ABC']), isFalse);
  });

  test('test (hata ayıklama) derlemesinde kontrol uygulanmaz', () async {
    expect(await AppIntegrity.check(), isTrue);
  });
}
