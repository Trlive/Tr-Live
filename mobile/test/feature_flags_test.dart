import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/hybrid/feature_flags/feature_flags.dart';

void main() {
  setUp(Flags.resetForTest);

  test('bilinmeyen bayrak kapalı; sunucu yanıtı uygulanır', () {
    expect(Flags.on('module_a'), isFalse);
    Flags.applyConfig({'flags': {'module_a': true, 'module_b': false}});
    expect(Flags.on('module_a'), isTrue);
    expect(Flags.on('module_b'), isFalse);
    expect(Flags.on('yok'), isFalse);
  });

  test('flags alanı olmayan (eski sunucu) yanıt mevcut değerleri ezmez', () {
    Flags.applyConfig({'flags': {'module_a': true}});
    Flags.applyConfig({'minAppVersion': '1.0.0'});
    expect(Flags.on('module_a'), isTrue);
  });

  test('ağ hatasında değerler korunur', () async {
    Flags.applyConfig({'flags': {'module_a': true}});
    await Flags.refresh(fetch: () async => throw Exception('ağ yok'));
    expect(Flags.on('module_a'), isTrue);
  });

  test('öne gelince tazeleme: panelden kapatılan bayrak kapanır, en çok dakikada bir sorulur', () async {
    var t = DateTime(2026, 12, 5, 12);
    var calls = 0;
    var server = {'module_a': true};
    Future<Map<String, dynamic>> fetch() async {
      calls++;
      return {'flags': Map<String, dynamic>.from(server)};
    }

    expect(await Flags.refreshIfStale(now: () => t, fetch: fetch), isTrue);
    expect(Flags.on('module_a'), isTrue);

    server = {'module_a': false}; // panelden kapatıldı
    t = t.add(const Duration(seconds: 20));
    expect(await Flags.refreshIfStale(now: () => t, fetch: fetch), isFalse); // çok sık: sorulmaz
    expect(calls, 1);

    t = t.add(const Duration(seconds: 50));
    expect(await Flags.refreshIfStale(now: () => t, fetch: fetch), isTrue);
    expect(calls, 2);
    expect(Flags.on('module_a'), isFalse);
  });
}
