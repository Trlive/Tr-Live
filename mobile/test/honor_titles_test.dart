// Onur unvanları (kapak şeridi, levha, pencere) ve kare ilişki kartları.
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/l10n/l10n.dart';
import 'package:tr_live/widgets/app_theme.dart';
import 'package:tr_live/widgets/cp_widgets.dart';
import 'package:tr_live/widgets/honor_titles.dart';
import 'package:tr_live/widgets/member_card.dart';
import 'package:tr_live/widgets/room_card.dart';
import 'support/secure_root.dart';

Widget _app(Widget child) => MaterialApp(theme: buildAppTheme(), builder: secureAssetsBuilder, home: Scaffold(body: Center(child: child)));

Map<String, String> _h(String code, [Duration left = const Duration(hours: 2, minutes: 5)]) => {'code': code, 'until': DateTime.now().add(left).toUtc().toIso8601String()};

void main() {
  tearDown(() => L10n.lang.value = 'tr');

  test('sunucudaki dokuz unvanın hepsi uygulamada tanınır ve levha görseli vardır', () {
    final server = File('../backend/src/modules/events/honor_titles.service.js').readAsStringSync();
    final codes = RegExp(r"HONOR_CODES = \[([^\]]+)\]").firstMatch(server)![1]!.split(',').map((s) => s.trim().replaceAll("'", '')).toSet();
    expect(codes, {for (final t in HonorTitle.all) t.code});
    for (final t in HonorTitle.all) {
      expect(File(t.plate).existsSync(), isTrue, reason: t.plate);
    }
  });

  test('süresi dolan ve tanınmayan unvan çizilmez, sunucunun sırası korunur', () {
    final list = honorsOf([_h('king'), _h('hourly2', const Duration(minutes: -1)), {'code': 'yeni'}, 'bozuk', _h('cp3')]);
    expect([for (final h in list) h.title.code], ['king', 'cp3']);
    expect(honorsOf(null), isEmpty);
    expect(honorsOf({'code': 'king'}), isEmpty);
    expect(honorLeft(DateTime.now().add(const Duration(days: 3, hours: 2))), '3 gün kaldı');
    expect(honorLeft(DateTime.now().add(const Duration(hours: 5, minutes: 1))), '5 saat kaldı');
    expect(honorLeft(DateTime.now().add(const Duration(seconds: 20))), '1 dakika kaldı');
  });

  Future<void> card(WidgetTester t, Map<String, dynamic> extra, {double w = 172}) async {
    final room = {'name': 'Oda', 'roomType': 'video', 'memberCount': 3, 'tags': <String>[], 'owner': <String, dynamic>{}, ...extra};
    await t.pumpWidget(_app(SizedBox(width: w, height: w * 1.3, child: RoomCard(room: room, onTap: () {}))));
    await t.pump(const Duration(milliseconds: 400));
    expect(t.takeException(), isNull);
  }

  testWidgets('kapak: unvan şeritte yazar, çerçevenin levhasında yazan tekrar edilmez', (t) async {
    await card(t, {'honors': [_h('queen')]});
    expect(find.text('Haftalık Kraliçe'), findsOneWidget);
    // Haftanın yıldızı oda kartının levhasında zaten "Haftalık Yıldız" yazar.
    await card(t, {'honors': [_h('star')], 'owner': {'roomCardUrl': 'style:room_star'}});
    expect(find.byType(HonorRibbon), findsNothing);
    await card(t, {'honors': [_h('star')], 'owner': {'roomCardUrl': 'style:room_gold'}});
    expect(find.byType(HonorRibbon), findsOneWidget);
    await card(t, {'honors': <Object>[]});
    expect(find.byType(HonorRibbon), findsNothing);
  });

  testWidgets('kapak: birden çok unvan sırayla görünür; kart gidince saat durur', (t) async {
    await card(t, {'honors': [_h('king'), _h('cp1')]});
    final seen = <String>{};
    for (var i = 0; i < 2; i++) {
      for (final s in ['Haftalık Kral', 'Haftalık CP 1']) {
        if (find.text(s).evaluate().isNotEmpty) seen.add(s);
      }
      await t.pump(const Duration(seconds: 5));
      await t.pump(const Duration(milliseconds: 400));
    }
    expect(seen, {'Haftalık Kral', 'Haftalık CP 1'});
    await t.pumpWidget(const SizedBox()); // süren zamanlayıcı kalsaydı test burada düşerdi
  });

  testWidgets('şerit ve levhalar 8 dilde, dar kartta ve büyük yazıda taşmaz', (t) async {
    for (final lang in ['tr', 'en', 'ar', 'de', 'es', 'hi', 'id', 'pt', 'ru']) {
      L10n.lang.value = lang;
      for (final title in HonorTitle.all) {
        for (final w in [140.0, 172.0]) {
          await card(t, {'honors': [_h(title.code)], 'bagCount': 1, 'inPk': true, 'hot': true}, w: w);
          expect(t.getSize(find.byType(HonorRibbon)).width, lessThanOrEqualTo(w * 0.76), reason: '$lang ${title.code}');
        }
      }
      await t.pumpWidget(_app(MediaQuery(
        data: const MediaQueryData(size: Size(320, 568), textScaler: TextScaler.linear(1.4)),
        child: SizedBox(width: 288, child: HonorPlates(honorsOf([for (final x in HonorTitle.all) _h(x.code)]))),
      )));
      await t.pump();
      expect(t.takeException(), isNull, reason: lang);
    }
  });

  testWidgets('levhaya dokununca bütün unvanlar açılır: kazanılan kalan süresiyle, ötekiler nasıl kazanıldığıyla', (t) async {
    await t.pumpWidget(_app(HonorPlates(honorsOf([_h('hourly2'), _h('king', const Duration(days: 4, hours: 1))]))));
    await t.tap(find.byType(HonorPlates));
    await t.pumpAndSettle();
    expect(find.text('Onur Unvanı'), findsOneWidget);
    expect(find.text('2 saat kaldı'), findsOneWidget);
    expect(find.text('4 gün kaldı'), findsOneWidget);
    for (final x in HonorTitle.all) {
      await t.scrollUntilVisible(find.text(x.how), 60, scrollable: find.descendant(of: find.byType(HonorTitlesSheet), matching: find.byType(Scrollable)).first);
    }
    final dim = {for (final p in t.widgetList<HonorPlate>(find.descendant(of: find.byType(HonorTitlesSheet), matching: find.byType(HonorPlate)))) p.title.code: p.dim};
    expect(dim['cp3'], isTrue);
  });

  testWidgets('ilişki kartı karedir; seviye, ad ve gün yazar', (t) async {
    for (final s in [64.0, 101.0, 160.0]) {
      await t.pumpWidget(_app(SizedBox(width: s, child: const RelationCard(user: {'id': 'u2', 'displayName': 'Çok Uzun Bir Kullanıcı Adı'}, kind: 'kanka', level: 4, days: 365, named: true))));
      expect(t.getSize(find.byType(RelationCard)), Size.square(s));
      expect(find.text('Lv.4 · 365 Gün'), findsOneWidget);
      expect(t.takeException(), isNull);
    }
  });

  testWidgets('açılır profil: levhalar, madalyalar ve kare kartlar ayrı satırlarda; gizli ve ilişkisiz kişide yer kaplamaz', (t) async {
    Map<String, dynamic> u(String id) => {'id': id, 'displayName': id};
    String? tapped;
    Widget member({Map<String, dynamic>? profile, Map<String, dynamic>? wall, bool secret = false}) => _app(MemberCard(
          user: u('Emre'),
          profile: profile,
          wall: wall,
          secret: secret,
          medals: wall == null ? const [] : const [{'name': 'Madalya', 'assetUrl': null}],
          actions: const [],
          onUser: (x) => tapped = '${x['id']}',
          onClose: () {},
        ));
    await t.pumpWidget(member(
      profile: {'honors': [_h('hourly1'), _h('cp1')]},
      wall: {
        'cp': {'user': u('Zeynep'), 'level': 5},
        'friend': {'items': [{'user': u('Ece'), 'level': 1}]},
        'kanka': {'items': [{'user': u('Kaan'), 'level': 3}, {'user': null}]},
      },
    ));
    await t.pump(const Duration(milliseconds: 300));
    expect(find.byType(HonorPlate), findsNWidgets(2));
    final cards = t.widgetList<RelationCard>(find.byType(RelationCard)).toList();
    expect([for (final c in cards) (c.kind, c.level)], [('cp', 5), ('friend', 1), ('kanka', 3)]);
    expect(t.getBottomLeft(find.byIcon(Icons.military_tech)).dy, lessThan(t.getTopLeft(find.byType(RelationCard).first).dy));
    await t.tap(find.byType(RelationCard).at(1));
    expect(tapped, 'Ece');
    await t.pumpWidget(member(secret: true));
    await t.pump(const Duration(milliseconds: 300));
    expect(find.byType(HonorPlate), findsNothing);
    expect(find.text('İlişkilerim'), findsNothing);
  });
}
