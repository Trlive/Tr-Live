// Görünüm (çanta) ve Mağaza önizlemesi: her çerçeve türü kendi sekmesinde, adı ve nerede göründüğü yazılı.
//   flutter test test/visual/appearance_shots_test.dart --dart-define=SHOTS=<klasör> --dart-define=PHOTOS=<örnek portreler> ...
import 'dart:convert';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tr_live/l10n/l10n.dart';
import 'package:tr_live/screens/event_screen.dart';
import 'package:tr_live/screens/store_screens.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/services/session.dart';
import 'package:tr_live/widgets/net_image.dart' show ImageDiskCache;
import 'package:shared_preferences/shared_preferences.dart';
import 'shot.dart';

const _photos = String.fromEnvironment('PHOTOS');

String _photo(String name) {
  final url = Api.absoluteUrl('/uploads/ornek_$name.webp')!;
  if (_photos.isEmpty) return url;
  final dir = Directory(ImageDiskCache.folder)..createSync(recursive: true);
  File('$_photos/$name.webp').copySync('${dir.path}/${url.hashCode.toUnsigned(32).toRadixString(16)}_ornek_$name.webp');
  return url;
}

void main() {
  Map<String, dynamic> item(int id, String type, String name, String? url, {bool on = false, bool prize = false, int? wip, int days = 7}) => {
        'id': id, 'itemType': type, 'itemKey': '$id', 'itemName': name, 'assetUrl': url, 'equipped': on, 'quantity': 1,
        if (prize) 'prize': true,
        if (wip != null) ...{'wipLevel': wip, 'membership': true},
        'expiresAt': wip != null ? null : DateTime.now().add(Duration(days: days)).toIso8601String(),
      };
  final bag = [
    item(1, 'frame', 'Mavi Şampiyon Çerçevesi', 'style:frame_champ_blue', on: true, prize: true, days: 1),
    item(2, 'frame', 'Pembe Şampiyon Çerçevesi', 'style:frame_champ_pink'),
    item(3, 'frame', 'WIP 8 Çerçeve', null, wip: 8),
    item(4, 'live_frame', 'Altın Yayın Çerçevesi', 'style:live_gold', on: true),
    item(5, 'live_frame', 'Mavi Yayın Çerçevesi', 'style:live_blue', prize: true, days: 1),
    item(6, 'live_frame', 'Pembe Yayın Çerçevesi', 'style:live_pink'),
    item(7, 'live_frame', 'WIP 8 Yayın Çerçevesi', null, wip: 8),
    item(8, 'room_card', 'Haftalık Kral Oda Kartı', 'style:room_king', on: true, prize: true),
    item(9, 'room_card', 'Neon Oda Kartı', 'style:room_neon', days: 30),
    item(10, 'room_card', 'Altın Oda Kartı', 'style:room_gold', days: 30),
    item(11, 'room_card', 'Haftalık Kraliçe Oda Kartı', 'style:room_queen', prize: true),
    item(12, 'room_card', 'Haftalık Yıldız Oda Kartı', 'style:room_star', prize: true),
    item(13, 'room_card', 'Saatlik Yıldız Oda Kartı', 'style:room_hourly', prize: true, days: 1),
    item(14, 'room_cover', 'Altın Aslan', _photo('kral'), on: true, prize: true, days: 7),
  ];

  Future<void> tab(WidgetTester tester, String label) async {
    await tester.dragUntilVisible(find.text(tx(label)), find.byType(ListView).first, const Offset(-60, 0));
    await tester.ensureVisible(find.text(tx(label)));
    await tester.pump(const Duration(milliseconds: 400));
    await tester.tap(find.text(tx(label)));
    for (var i = 0; i < 4; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  setUp(() {
    if (!shotsOn) return;
    SharedPreferences.setMockInitialValues({});
    Session.me.value = {'id': 'ben', 'displayName': 'Zeynep', 'publicId': '10000001', 'avatarUrl': _photo('kisi1'), 'wipLevel': 8};
    final star = [
      for (final (i, (n, p)) in [('Kaan', 'kral'), ('Duru', 'kralice')].indexed) {'user': {'id': '$i', 'displayName': n, 'avatarUrl': _photo(p)}, 'score': '${482000 - i * 90000}', 'rank': 1},
    ];
    Api.client = MockClient((r) async {
      final p = r.url.path;
      Object body = {'items': bag};
      if (p.endsWith('/api/events/king') || p.endsWith('/api/events/queen')) {
        final q = p.endsWith('queen');
        Map<String, dynamic> rw(String cat, String kind, String name, String url) => {'type': 'item', 'category': cat, 'kindLabel': kind, 'label': '$name (7 gün)', 'imageUrl': url, 'days': 7};
        body = {
          'enabled': true, 'kind': q ? 'queen' : 'king', 'title': q ? 'Haftalık Kraliçe' : 'Haftalık Kral',
          'weekStart': DateTime.now().toIso8601String(), 'weekEnd': DateTime.now().add(const Duration(days: 3)).toIso8601String(),
          'leaderboard': [star[q ? 1 : 0]], 'gifts': <Object>[], 'rules': 'Örnek kural',
          'rewards': {'1': [{'type': 'coins', 'label': '100.000 Coin', 'kindLabel': 'Coin'}, rw('room_card', 'Oda kartı', q ? 'Haftalık Kraliçe' : 'Haftalık Kral', q ? 'style:room_queen' : 'style:room_king'), rw('live_frame', 'Yayın çerçevesi', 'Altın', 'style:live_gold'), rw('frame', 'Profil çerçevesi', 'Şampiyon', 'style:frame_champ_blue')]},
        };
      }
      return http.Response(jsonEncode(body), 200, headers: {'content-type': 'application/json; charset=utf-8'});
    });
  });

  testWidgets('Görünüm: üç ayrı çerçeve türü', (tester) async {
    if (!shotsOn) return;
    const size = Size(393, 700);
    await shot(tester, 'gorunum_profil', const AppearanceScreen(), size: size);
    await shot(tester, 'gorunum_yayin', const AppearanceScreen(key: ValueKey(2)), size: size, before: () => tab(tester, 'Yayın Çerçevesi'));
    await shot(tester, 'gorunum_oda', const AppearanceScreen(key: ValueKey(3)), size: size, before: () => tab(tester, 'Oda Kartı'));
    await shot(tester, 'gorunum_kapak', const AppearanceScreen(key: ValueKey(4)), size: size, before: () => tab(tester, 'Hareketli Oda Profili'));
    for (final (i, (name, label)) in [('onizleme_yayin', 'Yayın Çerçevesi'), ('onizleme_oda', 'Oda Kartı'), ('onizleme_kapak', 'Hareketli Oda Profili')].indexed) {
      await shot(tester, name, AppearanceScreen(key: ValueKey(10 + i)), size: size, settle: 40, before: () async {
        await tab(tester, label);
        await tester.tap(find.text(tx('Önizleme')).first);
        await tester.pump(const Duration(milliseconds: 400));
      });
    }
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('Haftalık Kral ve Kraliçe sayfası ile ödülleri', (tester) async {
    if (!shotsOn) return;
    await shot(tester, 'etkinlik', const EventScreen(group: EventGroup.royal), size: const Size(393, 1000), settle: 40, before: () async {
      // Avatar, veri gelince 200 ms'de fotoğrafa geçer: test saati ilerletilmezse fotoğraf hiç yüklenmeye başlamaz.
      for (var i = 0; i < 5; i++) {
        await tester.pump(const Duration(milliseconds: 100));
      }
    });
    await shot(tester, 'etkinlik_odul', const EventScreen(key: ValueKey(2), group: EventGroup.royal), size: const Size(393, 1000), settle: 40, before: () async {
      await tester.pump(const Duration(milliseconds: 100));
      Future<void> go(String label) async {
        await tester.tap(find.textContaining(RegExp('^${tx(label)}\$', caseSensitive: false)).last);
        for (var i = 0; i < 8; i++) {
          await tester.pump(const Duration(milliseconds: 100));
        }
      }

      await go('Kural');
      await go('Ödül');
    });
    await tester.pumpWidget(const SizedBox());
  });
}
