import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/features/live_rooms/domain/rules/room_format.dart';
import 'package:tr_live/widgets/common.dart' show fmtCompact, fmtNumber;

void main() {
  group('sayı kısaltma (YoHo tarzı, tek yardımcı)', () {
    test('1.000 altı tam yazılır', () {
      expect(fmtCompact('0'), '0');
      expect(fmtCompact(55), '55');
      expect(fmtCompact('999'), '999');
    });

    test('sayaç: her zaman iki ondalık (koltuk, oda toplamı, sıralama)', () {
      // Ekran görüntülerindeki örnekler.
      expect(fmtCompact(7024), '7.02K');
      expect(fmtCompact(1010), '1.01K');
      expect(fmtCompact(121229), '121.22K');
      expect(fmtCompact(1000000), '1.00M');
      expect(fmtCompact('74370000'), '74.37M');
      expect(fmtCompact('2270000000'), '2.27B');
      // Sahibin örneği: 11.111.111 → "11.11M".
      expect(fmtCompact('11111111'), '11.11M');
    });

    test('kesir yuvarlanmaz, kırpılır', () {
      // Yukarı yuvarlamak, olmayan değeri göstermek olurdu.
      expect(fmtCompact('1999999'), '1.99M');
      expect(fmtCompact('19999'), '19.99K');
    });

    test('roket yakıtı tam birim, hedef sade: 27K/1M', () {
      expect('${fmtCompact(27500, decimals: 0)}/${fmtCompact(1000000, trim: true)}', '27K/1M');
      expect('${fmtCompact(502900, decimals: 0)}/${fmtCompact(4000000, trim: true)}', '502K/4M');
      // Yuvarlak olmayan hedef bilgi kaybetmez.
      expect(fmtCompact(1500000, trim: true), '1.5M');
      expect(fmtCompact(12500, trim: true), '12.5K');
    });

    test('noktadan sonra hiçbir zaman üç hane yok (Türkçe binlik ayırıcıyla karışmaz)', () {
      for (final v in [1000, 1234, 99999, 1234567, 987654321, 1500000000]) {
        expect(RegExp(r'\.\d{3}').hasMatch(fmtCompact(v)), isFalse, reason: fmtCompact(v));
      }
    });

    test('bozuk girdi sıfır sayılır (ekranda hata yerine 0 görünür)', () {
      expect(fmtCompact('abc'), '0');
      expect(fmtCompact(''), '0');
      expect(fmtCompact(null), '0');
    });

    test('ondalıklı sayı girdisi tam kısmıyla okunur', () {
      expect(fmtCompact(12345.9), '12.34K');
    });

    test('çok büyük sayı taşmadan çalışır (BigInt)', () {
      // int ile yazılsaydı bu değer taşar ve eksi bir sayı görünürdü.
      expect(fmtCompact('9223372036854775808'), '9223372.03T');
    });

    test('bakiye ve fiyat tam kalır', () {
      expect(fmtNumber('1500000'), '1.500.000');
    });
  });

  group('ilk harf büyütme', () {
    test('Türkçe i → İ', () {
      // toUpperCase() tek başına "istanbul" → "Istanbul" yapar; doğrusu "İstanbul".
      expect(capitalizeFirst('istanbul'), 'İstanbul');
    });

    test('Türkçe ı → I', () {
      expect(capitalizeFirst('ılık'), 'Ilık');
    });

    test('diğer harfler normal', () {
      expect(capitalizeFirst('merhaba'), 'Merhaba');
      expect(capitalizeFirst('Ali'), 'Ali');
    });

    test('boş metin değişmez', () {
      expect(capitalizeFirst(''), '');
    });

    test('harf olmayan ilk karakter bozulmaz', () {
      expect(capitalizeFirst('1. sıra'), '1. sıra');
    });
  });

  group('balon rengi', () {
    test('seviye arttıkça renk değişir', () {
      final tiers = [1, 10, 20, 30, 45, 60].map(bubbleColorForLevel).toList();
      expect(tiers.toSet().length, 6, reason: 'her kademe ayrı renk olmalı');
    });

    test('bütün renkler şeffaf (oda arka planı görünmeye devam eder)', () {
      // Opak renkler oda temasını örtüyordu.
      for (final lvl in [1, 10, 20, 30, 45, 60, 300]) {
        final a = bubbleColorForLevel(lvl).a;
        expect(a, lessThan(1.0), reason: 'seviye $lvl opak');
      }
    });

    test('kademe sınırları: alt sınır dahil', () {
      expect(bubbleColorForLevel(10), equals(bubbleColorForLevel(19)));
      expect(bubbleColorForLevel(10), isNot(equals(bubbleColorForLevel(9))));
      expect(bubbleColorForLevel(60), equals(bubbleColorForLevel(300)));
    });

    test('seviye okunamazsa en düşük kademe', () {
      expect(bubbleColorOf(null), bubbleColorForLevel(1));
      expect(bubbleColorOf({'coinLevel': null}), bubbleColorForLevel(1));
      expect(bubbleColorOf({}), bubbleColorForLevel(1));
    });

    test('kullanıcıdan seviye okunur', () {
      expect(bubbleColorOf({'coinLevel': 45}), bubbleColorForLevel(45));
    });

    test('renkler sabit (gözle doğrulanmış değerler değişmesin)', () {
      expect(bubbleColorForLevel(60), const Color(0x33F2B92A));
      expect(bubbleColorForLevel(1), const Color(0x30000000));
    });
  });
}
