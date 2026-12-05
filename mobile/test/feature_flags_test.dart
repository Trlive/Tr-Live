import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/hybrid/feature_flags/feature_flags.dart';

void main() {
  setUp(Flags.resetForTest);

  test('bilinmeyen bayrak kapalı; sunucu yanıtı uygulanır', () {
    expect(Flags.on('sdui_home'), isFalse);
    Flags.applyConfig({'flags': {'sdui_home': true, 'asset_bundles': false}});
    expect(Flags.on('sdui_home'), isTrue);
    expect(Flags.on('asset_bundles'), isFalse);
    expect(Flags.on('yok'), isFalse);
  });

  test('flags alanı olmayan (eski sunucu) yanıt mevcut değerleri ezmez', () {
    Flags.applyConfig({'flags': {'sdui_home': true}});
    Flags.applyConfig({'minAppVersion': '1.0.0'});
    expect(Flags.on('sdui_home'), isTrue);
  });

  test('ağ hatasında değerler korunur', () async {
    Flags.applyConfig({'flags': {'sdui_home': true}});
    await Flags.refresh(fetch: () async => throw Exception('ağ yok'));
    expect(Flags.on('sdui_home'), isTrue);
  });

  test('öne gelince tazeleme: panelden kapatılan bayrak kapanır, en çok dakikada bir sorulur', () async {
    var t = DateTime(2026, 12, 5, 12);
    var calls = 0;
    var server = {'sdui_home': true};
    Future<Map<String, dynamic>> fetch() async {
      calls++;
      return {'flags': Map<String, dynamic>.from(server)};
    }

    expect(await Flags.refreshIfStale(now: () => t, fetch: fetch), isTrue);
    expect(Flags.on('sdui_home'), isTrue);

    server = {'sdui_home': false}; // panelden kapatıldı
    t = t.add(const Duration(seconds: 20));
    expect(await Flags.refreshIfStale(now: () => t, fetch: fetch), isFalse); // çok sık: sorulmaz
    expect(calls, 1);

    t = t.add(const Duration(seconds: 50));
    expect(await Flags.refreshIfStale(now: () => t, fetch: fetch), isTrue);
    expect(calls, 2);
    expect(Flags.on('sdui_home'), isFalse);
  });
}
