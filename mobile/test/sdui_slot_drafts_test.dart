import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/hybrid/sdui/v2/renderer/sdui_renderer.dart';
import 'package:tr_live/hybrid/sdui/v2/schema/sdui_node.dart';

/// Beş yuva ekranının (migration 137 taslakları) yerleşik ekranla KARŞILAŞTIRMALI çizimi.
///
/// Fikstür migration'dan üretilir (backend/tools/sdui_slot_fixtures.mjs); backend testi ikisinin aynı olduğunu denetler.
/// Her ekran için:
///   1. Yuvasız yerleşik ekran (bugünkü hâl) çizilir: yalnız yerleşik öğeler var.
///   2. Aynı ekran yuva ile çizilir: yerleşik öğelerin HEPSİ yerinde, sırası aynı; yuva yalnız ekleme yapar.
///   3. Dar telefon (360 px) ve büyük yazı (1.3x) ile taşma / hata yok.
void main() {
  final drafts = (jsonDecode(File('test/fixtures/sdui_slot_drafts.json').readAsStringSync()) as Map).cast<String, dynamic>();

  Widget host({required Widget? slot, double scale = 1.0}) => MaterialApp(
        theme: ThemeData.dark(),
        home: MediaQuery(
          data: MediaQueryData(size: const Size(360, 640), textScaler: TextScaler.linear(scale)),
          child: Scaffold(
            body: ListView(children: [
              const ListTile(title: Text('YERLEŞİK-ÜST')),
              ?slot,
              const ListTile(title: Text('YERLEŞİK-ALT')),
            ]),
          ),
        ),
      );

  test('fikstürde beş yuva ekranı var', () {
    expect(drafts.keys.toSet(), {'events', 'family', 'settings', 'profile_sections', 'agency'});
  });

  for (final id in ['events', 'family', 'settings', 'profile_sections', 'agency']) {
    group('yuva: $id', () {
      late SduiScreenDoc doc;
      setUp(() => doc = SduiScreenDoc.from(drafts[id])!);

      testWidgets('yuvasız (bugün) yalnız yerleşik öğeler', (tester) async {
        tester.view.physicalSize = const Size(360, 640);
        tester.view.devicePixelRatio = 1;
        addTearDown(tester.view.reset);
        await tester.pumpWidget(host(slot: null));
        expect(find.text('YERLEŞİK-ÜST'), findsOneWidget);
        expect(find.text('YERLEŞİK-ALT'), findsOneWidget);
        expect(find.byType(SduiRenderer), findsNothing);
      });

      for (final scale in [1.0, 1.3]) {
        testWidgets('yuva ile: yerleşik öğeler korunur, içerik çizilir, taşma yok (yazı ${scale}x)', (tester) async {
          tester.view.physicalSize = const Size(360, 640);
          tester.view.devicePixelRatio = 1;
          addTearDown(tester.view.reset);
          await tester.pumpWidget(host(slot: SduiRenderer(root: doc.root), scale: scale));
          await tester.pump();
          expect(tester.takeException(), isNull, reason: '$id çizilirken hata/taşma');
          expect(find.text('YERLEŞİK-ÜST'), findsOneWidget);
          expect(find.text('YERLEŞİK-ALT'), findsOneWidget);
          // Sıra korunur: üst → yuva → alt.
          final top = tester.getTopLeft(find.text('YERLEŞİK-ÜST')).dy;
          final slotY = tester.getTopLeft(find.byType(SduiRenderer)).dy;
          final bottom = tester.getTopLeft(find.text('YERLEŞİK-ALT')).dy;
          expect(top < slotY && slotY < bottom, isTrue);
          // Taslaktaki her başlık/metin ekranda.
          for (final t in _texts(drafts[id]['root'])) {
            expect(find.text(t), findsWidgets, reason: '$id: "$t" görünmeli');
          }
        });
      }
    });
  }
}

/// Taslaktaki görünür metinler (title / text / subtitle).
List<String> _texts(dynamic n) {
  final out = <String>[];
  if (n is Map) {
    for (final k in ['title', 'text', 'subtitle']) {
      final v = n[k];
      if (v is String && v.isNotEmpty && !v.contains('{')) out.add(v);
    }
    for (final c in (n['children'] as List? ?? const [])) {
      out.addAll(_texts(c));
    }
  }
  return out;
}
