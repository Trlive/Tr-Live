// Oyun penceresi köprüsü: ham mesaj çözümü (boyut/biçim), tek kullanımlık açılış kodu (eski açılışın mesajı = tekrar),
// hız sınırı ve açılış zaman aşımı. Ağ ve WebView yok: GcBridge / GcBridgeGate saf mantık olarak sınanır.
import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/game_center/gc_models.dart';

void main() {
  group('GcBridge.parse: geçersiz paket/mesaj sessizce düşer', () {
    test('geçerli JSON nesnesi çözülür', () {
      expect(GcBridge.parse('{"type":"ready","nonce":"N"}'), {'type': 'ready', 'nonce': 'N'});
    });

    test('boş, bozuk JSON, dizi, düz metin ve sayı reddedilir', () {
      for (final raw in ['', '{', '[1,2]', 'close', '42', 'null', '"ready"']) {
        expect(GcBridge.parse(raw), isNull, reason: raw);
      }
    });

    test('boyut sınırı: sınırda kabul, bir bayt fazlası red', () {
      String withPad(int len) {
        final base = jsonEncode({'type': 'progress', 'nonce': 'N', 'pad': ''});
        return jsonEncode({'type': 'progress', 'nonce': 'N', 'pad': 'x' * (len - base.length)});
      }
      expect(withPad(GcBridge.maxRawLength).length, GcBridge.maxRawLength);
      expect(GcBridge.parse(withPad(GcBridge.maxRawLength)), isNotNull);
      expect(GcBridge.parse(withPad(GcBridge.maxRawLength + 1)), isNull);
      expect(GcBridge.parse('{"type":"ready","x":"${'a' * 1000000}"}'), isNull);
    });
  });

  group('Tekrar (replay): açılış kodu her açılışta yenidir', () {
    test('önceki açılışın mesajı yeni pencerede reddedilir', () {
      final first = GcBridge.newNonce();
      final second = GcBridge.newNonce();
      expect(first == second, isFalse);
      final old = GcBridge.parse(jsonEncode({'type': 'close', 'nonce': first}));
      expect(GcBridge.accept(old, first), 'close');
      expect(GcBridge.accept(old, second), isNull);
    });

    test('nonce tür denetiminden bağımsız: izinli tür bile kodsuz geçmez', () {
      for (final t in GcBridge.allowed) {
        expect(GcBridge.accept({'type': t, 'nonce': ''}, 'N'), isNull, reason: t);
        expect(GcBridge.accept({'type': t, 'nonce': 'n'}, 'N'), isNull, reason: '$t büyük/küçük harf');
      }
    });

    test('nonce adres parçasında; sorgu dizesine (sunucuya) gitmez', () {
      final u = Uri.parse(GcBridge.withNonce('https://games.example.com/x/index.html?t=abc', 'NONCE'));
      expect(u.queryParameters.containsKey('n'), isFalse);
      expect(u.fragment, 'n=NONCE');
    });
  });

  group('GcBridgeGate: hız sınırı', () {
    late DateTime now;
    late GcBridgeGate gate;
    setUp(() {
      now = DateTime(2026, 12, 13, 12);
      gate = GcBridgeGate(clock: () => now);
    });

    test('haptic: 150 ms içinde ikincisi düşer, sonra yeniden geçer', () {
      expect(gate.allow('haptic'), isTrue);
      now = now.add(const Duration(milliseconds: 100));
      expect(gate.allow('haptic'), isFalse);
      now = now.add(const Duration(milliseconds: 60));
      expect(gate.allow('haptic'), isTrue);
      expect(gate.dropped, 1);
    });

    test('progress döngüsü: saniyede en çok 20 kabul (50 ms aralık)', () {
      var ok = 0;
      for (var i = 0; i < 1000; i++) {
        if (gate.allow('progress')) ok++;
        now = now.add(const Duration(milliseconds: 1));
      }
      expect(ok, 20);
    });

    test('pencere başına toplam sınır; pencere dolunca yeni saniyede sıfırlanır', () {
      final types = ['progress', 'haptic'];
      var ok = 0;
      for (var i = 0; i < 400; i++) {
        if (gate.allow(types[i % 2])) ok++;
        now = now.add(const Duration(microseconds: 2400));
      }
      expect(ok, lessThanOrEqualTo(GcBridgeGate.maxPerSecond));
      now = now.add(const Duration(seconds: 1));
      expect(gate.allow('progress'), isTrue);
    });

    test('ready, close ve error hız sınırına takılmaz (pencere kapanabilmeli)', () {
      for (var i = 0; i < 200; i++) {
        gate.allow('progress');
      }
      for (final t in ['ready', 'close', 'error', 'close']) {
        expect(gate.allow(t), isTrue, reason: t);
      }
    });
  });

  test('açılış zaman aşımı tanımlı ve makul (10–60 sn)', () {
    expect(GcBridge.readyTimeout.inSeconds, inInclusiveRange(10, 60));
  });
}
