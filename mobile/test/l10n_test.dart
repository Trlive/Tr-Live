// Uygulamayı başka dilde kullanan kişi Türkçe metin görmesin (Coin harcatan onay pencereleri dahil).
import 'dart:convert';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/l10n/ar.dart';
import 'package:tr_live/l10n/de.dart';
import 'package:tr_live/l10n/en.dart';
import 'package:tr_live/l10n/es.dart';
import 'package:tr_live/l10n/hi.dart';
import 'package:tr_live/l10n/id.dart';
import 'package:tr_live/l10n/l10n.dart';
import 'package:tr_live/l10n/pt.dart';
import 'package:tr_live/l10n/ru.dart';
import 'package:tr_live/screens/family_screen.dart';
import 'package:tr_live/screens/guardian_screens.dart';
import 'package:tr_live/screens/store_screens.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/services/session.dart';

final _literal = RegExp(r"""'((?:[^'\\\n]|\\.)*)'|["]((?:[^"\\\n]|\\.)*)["]""");
final _call = RegExp(r"""\btx\(\s*((?:\s*(?:'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"))+)\s*[,)]""");
String _plain(String s) => s.replaceAllMapped(RegExp(r'\\(.)'), (m) => switch (m[1]) { 'n' => '\n', 't' => '\t', final c => c! });

/// Koddaki tx('…') metinleri → geçtiği dosya.
Map<String, String> _used() {
  final out = <String, String>{};
  for (final f in Directory('lib').listSync(recursive: true).whereType<File>()) {
    if (!f.path.endsWith('.dart') || f.path.contains('/l10n/')) continue;
    for (final m in _call.allMatches(f.readAsStringSync())) {
      final key = [for (final x in _literal.allMatches(m[1]!)) _plain(x[1] ?? x[2]!)].join();
      if (RegExp(r'[A-Za-zÇĞİÖŞÜçğıöşü]').hasMatch(key)) out[key] = f.path;
    }
  }
  return out;
}

Set<String> _slots(String s) => {for (final m in RegExp(r'\{(\w+)\}').allMatches(s)) m[1]!};

/// Ekrandaki yazılar.
Iterable<String> _texts(WidgetTester t) => [
      for (final w in t.widgetList<Text>(find.byType(Text))) w.data ?? w.textSpan?.toPlainText() ?? '',
    ];

void _englishPhone(WidgetTester t) {
  SharedPreferences.setMockInitialValues({});
  t.view.physicalSize = const Size(360, 740);
  t.view.devicePixelRatio = 1;
  L10n.lang.value = 'en';
  Session.me.value = {'id': 'u1', 'displayName': 'Sam', 'coins': '100000', 'countryCode': 'TR'};
  addTearDown(() {
    t.view.reset();
    L10n.lang.value = 'tr';
    Session.me.value = null;
  });
}

void main() {
  test('koddaki her metnin İngilizcesi var; yer tutucular bütün dillerde aynı', () {
    final used = _used();
    expect(used.length, greaterThan(1500));
    expect([for (final e in used.entries) if (!kEn.containsKey(e.key)) '${e.value}: ${e.key}'], isEmpty);
    final bad = [
      for (final (lang, dict) in [('en', kEn), ('ar', kAr), ('hi', kHi), ('de', kDe), ('ru', kRu), ('id', kId), ('pt', kPt), ('es', kEs)])
        for (final e in dict.entries)
          if (_slots(e.key).length != _slots(e.value).length || !_slots(e.key).containsAll(_slots(e.value))) '$lang: ${e.key}',
    ];
    expect(bad, isEmpty);
  });

  testWidgets('İngilizce: mağazada Coin harcatan onay penceresinde Türkçe yok', (t) async {
    _englishPhone(t);
    final sent = <String>[];
    Api.client = MockClient((rq) async {
      sent.add('${rq.method} ${rq.url.path}');
      final body = rq.url.path == '/api/store/items'
          ? {'items': [{'id': 'i1', 'name': 'Gold', 'priceCoins': '5000', 'durationDays': 30, 'category': 'frame'}]}
          : {'balance': '95000'};
      return http.Response.bytes(utf8.encode(jsonEncode(body)), 200, headers: {'content-type': 'application/json'});
    });
    await t.pumpWidget(const MaterialApp(home: StoreScreen()));
    await t.pump(const Duration(milliseconds: 200));
    await t.pump(const Duration(milliseconds: 200));
    expect(_texts(t).where((s) => RegExp('[ÇĞİÖŞÜçğıöşü]').hasMatch(s)), isEmpty);
    await t.tap(find.text('Buy').first);
    await t.pump(const Duration(milliseconds: 400));
    expect(find.text('Buy "Gold" for 30 days for 5.000 coins?'), findsOneWidget);
    expect(_texts(t).where((s) => RegExp('[ÇĞİÖŞÜçğıöşü]').hasMatch(s)), isEmpty);
    await t.tap(find.descendant(of: find.byType(AlertDialog), matching: find.text('Buy')));
    await t.pump(const Duration(milliseconds: 400));
    expect(sent, contains('POST /api/store/buy'));
    await t.pump(const Duration(seconds: 6));
  });

  for (final (name, page) in <(String, Widget)>[('aile', const FamilyRulesPage()), ('koruyucu', const GuardianRulesScreen())]) {
    testWidgets('İngilizce: $name kuralları sayfasında Türkçe yok', (t) async {
      _englishPhone(t);
      Api.client = MockClient((rq) async => http.Response('{}', 200, headers: {'content-type': 'application/json'}));
      await t.pumpWidget(MaterialApp(home: page));
      await t.pump(const Duration(milliseconds: 300));
      expect(_texts(t), isNotEmpty);
      expect(_texts(t).where((s) => RegExp('[ÇĞİÖŞÜçğıöşü]').hasMatch(s)), isEmpty);
      expect(t.takeException(), isNull);
    });
  }
}
