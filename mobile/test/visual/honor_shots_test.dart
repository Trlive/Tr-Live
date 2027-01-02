// Onur unvanları (kapak şeridi, levha, pencere), kare ilişki kartları ve emoji pencerelerinin önizlemesi:
//   flutter test test/visual/honor_shots_test.dart --dart-define=SHOTS=<klasör> --dart-define=PHOTOS=<örnek portreler> ...
import 'dart:convert';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/screens/profile_screen.dart';
import 'package:tr_live/screens/relations_screens.dart';
import 'package:tr_live/screens/user_screens.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/services/session.dart';
import 'package:tr_live/widgets/app_theme.dart';
import 'package:tr_live/widgets/honor_titles.dart';
import 'package:tr_live/widgets/mic_emoji.dart';
import 'package:tr_live/widgets/net_image.dart' show ImageDiskCache;
import 'package:tr_live/widgets/room_card.dart';
import 'package:tr_live/widgets/text_emoji_sheet.dart';
import 'shot.dart';

const _photos = String.fromEnvironment('PHOTOS');
const _bg = Color(0xFF0E0A1F);

String _photo(String name) {
  final url = Api.absoluteUrl('/uploads/ornek_$name.webp')!;
  if (_photos.isEmpty) return url;
  final dir = Directory(ImageDiskCache.folder)..createSync(recursive: true);
  File('$_photos/$name.webp').copySync('${dir.path}/${url.hashCode.toUnsigned(32).toRadixString(16)}_ornek_$name.webp');
  return url;
}

List<Map<String, String>> _honors(List<String> codes) => [
      for (final c in codes) {'code': c, 'until': DateTime.now().add(c.startsWith('hourly') ? const Duration(minutes: 42) : const Duration(days: 4, hours: 3)).toIso8601String()},
    ];

Map<String, dynamic> _person(String name, String photo) => {'id': name, 'publicId': '1000$photo'.hashCode.abs() % 900000 + 100000, 'displayName': name, 'avatarUrl': _photo(photo), 'coinLevel': 24, 'giftLevel': 18};

void main() {
  testWidgets('unvan: kapaklar', (t) async {
    if (!shotsOn) return;
    const w = 393.0;
    final m = homeMargin(w), gap = homeGap(w);
    final cw = (w - 2 * m - gap) / 2;
    Map<String, dynamic> room(String name, String photo, List<String> honors, {String? card, int bags = 0, String type = 'video', bool pk = false}) => {
          'id': name, 'name': name, 'coverUrl': _photo(photo), 'roomType': type, 'layout': 'live', 'memberCount': 128, 'bagCount': bags, 'inPk': pk, 'tags': <String>[],
          'avatars': [_photo('kisi2'), _photo('kisi3'), _photo('kisi4')], 'honors': _honors(honors), 'owner': {'roomCardUrl': ?card},
        };
    final rooms = [
      room('Saatin Birincisi', 'kisi2', ['hourly1']),
      room('Saatin İkincisi', 'kisi3', ['hourly2'], card: 'style:room_neon', pk: true),
      room('Saatin Üçüncüsü', 'kisi4', ['hourly3'], bags: 1),
      room('Kral Sofrası', 'kral', ['king'], card: 'style:room_king'),
      room('Kraliçe Köşkü', 'kralice', ['queen'], card: 'style:room_queen'),
      room('Yıldız Odası', 'kisi1', ['star'], card: 'style:room_gold', bags: 1),
      room('Çift Odası', 'kisi5', ['cp1'], type: 'audio'),
      room('Saat Kartı', 'kisi6', ['queen', 'cp2'], card: 'style:room_hourly'),
      room('Yönetim Yayını', 'kisi1', ['king'], card: 'style:room_staff'),
      room('Hilal', 'kisi3', ['cp3'], card: 'style:room_crescent', type: 'audio'),
    ];
    await shot(
      t,
      'unvan_kapak',
      Scaffold(
        backgroundColor: _bg,
        body: GridView.count(
          padding: EdgeInsets.fromLTRB(m, 24, m, 0),
          physics: const NeverScrollableScrollPhysics(),
          crossAxisCount: 2,
          mainAxisSpacing: 14,
          crossAxisSpacing: gap,
          childAspectRatio: cw / (cw + RoomCard.titleAreaFor(w)),
          children: [for (final r in rooms) RoomCard(room: r, onTap: () {})],
        ),
      ),
      size: const Size(w, 1190),
    );
    await t.pumpWidget(const SizedBox());
  });

  testWidgets('unvan: pencere', (t) async {
    if (!shotsOn) return;
    await shot(t, 'unvan_pencere', Scaffold(backgroundColor: _bg, body: Align(alignment: Alignment.bottomCenter, child: Material(color: const Color(0xFF17141F), child: HonorTitlesSheet(honorsOf(_honors(['hourly1', 'queen'])))))), size: const Size(360, 700), dpr: 3);
  });

  Future<void> pages(WidgetTester t, String name, Widget page, {Future<void> Function()? before, double w = 360, double h = 780}) async {
    SharedPreferences.setMockInitialValues({});
    final me = {..._person('Melisa', 'kralice'), 'id': 'ben', 'honors': _honors(['hourly1', 'queen', 'cp1']), 'coins': '12500', 'silver': '0', 'gender': 'female', 'age': 24, 'hostBadge': 'altin', 'followers': 1284, 'following': 96, 'friends': 41};
    Session.me.value = me;
    addTearDown(() => Session.me.value = null);
    Map<String, dynamic> it(String n, String f, int l, int d) => {'user': _person(n, f), 'level': l, 'days': d, 'exp': '120000'};
    final friends = [it('Zeynep', 'kisi2', 3, 96), it('Ayşegül Nur', 'kisi4', 1, 12), it('Ece', 'kisi1', 5, 365)];
    final kanka = [it('Mert', 'kisi3', 4, 140), it('Kaan', 'kisi6', 2, 33), it('Deniz', 'kisi5', 0, 1)];
    Api.client = MockClient((rq) async {
      http.Response j(Object o) => http.Response.bytes(utf8.encode(jsonEncode(o)), 200, headers: {'content-type': 'application/json; charset=utf-8'});
      final p = rq.url.path;
      if (p == '/api/me') return j({'user': me});
      if (p.startsWith('/api/cp/wall/') && (p.endsWith('/friend') || p.endsWith('/kanka'))) return j({'items': [...friends, ...kanka]});
      if (p.startsWith('/api/cp/wall/')) {
        return j({'owner': me, 'cp': it('Emre', 'kral', 5, 214), 'friend': {'count': 6, 'items': friends}, 'kanka': {'count': 3, 'items': kanka}});
      }
      if (p.endsWith('/card')) return j({'medals': [], 'honors': me['honors']});
      if (RegExp(r'^/api/users/[^/]+$').hasMatch(p)) return j({'profile': me});
      return j({});
    });
    final onError = FlutterError.onError;
    final overflow = <String>[];
    FlutterError.onError = (d) => '${d.exception}'.contains('overflowed') ? overflow.add('${d.exception}'.split('\n').first) : onError?.call(d);
    try {
      await shot(t, name, page, size: Size(w, h), dpr: 3, settle: 30, before: () async {
        for (var i = 0; i < 20; i++) {
          await t.pump(const Duration(milliseconds: 50));
          await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 1)));
        }
        await before?.call();
      });
      await t.pumpWidget(const SizedBox());
      await t.pump(const Duration(seconds: 10));
      expect(overflow, isEmpty, reason: name);
    } finally {
      FlutterError.onError = onError;
    }
  }

  testWidgets('ilişki: Ben sayfası', (t) async {
    if (!shotsOn) return;
    await pages(t, 'ben_sayfasi', const Scaffold(backgroundColor: _bg, body: SafeArea(child: ProfileScreen())));
  });

  testWidgets('ilişki: kişi sayfası ve duvar', (t) async {
    if (!shotsOn) return;
    await pages(t, 'kisi_sayfasi', const UserProfileScreen(userId: 'x1'));
    await pages(t, 'iliski_duvari', Scaffold(backgroundColor: _bg, body: ListView(children: [RelationWall(userId: 'x1', displayName: 'Melisa', profileBuilder: (_) => const SizedBox())])), h: 800);
    await pages(t, 'iliski_liste', RelationListScreen(userId: 'ben', kind: 'kanka', profileBuilder: (_) => const SizedBox()), h: 420, before: () async {
      await t.tap(find.byIcon(Icons.edit));
      await t.pump();
    });
  });

  testWidgets('emoji: pencereler ve koltuk', (t) async {
    if (!shotsOn) return;
    SharedPreferences.setMockInitialValues({});
    // Emoji görselleri sunucudan gelir: depodaki dosyaların tek karelik hâli telefon önbelleğine konur.
    final dir = Directory(ImageDiskCache.folder)..createSync(recursive: true);
    void put(String url, String file) => File(file).copySync('${dir.path}/${url.hashCode.toUnsigned(32).toRadixString(16)}_${url.split('?').first.split('/').last}');
    for (final e in kMicEmojis) {
      if (e.noto != null) put(Api.absoluteUrl('/api/emoji/noto/${e.noto}?v=2')!, '../backend/assets/emoji/sabit/${e.noto}.webp');
    }
    put(Api.absoluteUrl('/uploads/ozel1.webp')!, 'assets/figma/tac_kral.webp');
    put(Api.absoluteUrl('/uploads/ozel2.webp')!, 'assets/figma/rozet_saat.webp');
    put(Api.absoluteUrl('/uploads/ozel3.webp')!, 'assets/figma/tac_kralice.webp');
    final m = MicEmojis.instance..debugReset();
    addTearDown(m.debugReset);
    Api.client = MockClient((_) async => http.Response('', 404));
    m.recent = [4, 46, 10, 1];
    // ignore: invalid_use_of_visible_for_testing_member
    m.apply({
      'custom': [
        {'id': 1001, 'name': 'Kral', 'url': '/uploads/ozel1.webp', 'minWip': 0},
        {'id': 1002, 'name': 'Saat', 'url': '/uploads/ozel2.webp', 'minWip': 8},
        {'id': 1003, 'name': 'Kraliçe', 'url': '/uploads/ozel3.webp', 'minWip': 11},
      ],
      'wipLevel': 5,
    });
    await shot(t, 'emoji_pencere', Scaffold(backgroundColor: _bg, body: Align(alignment: Alignment.bottomCenter, child: Material(color: const Color(0xFF14111C), child: TickerMode(enabled: false, child: MicEmojiPicker(onPick: (_) {}, onText: () {}))))), size: const Size(360, 1060), dpr: 3);
    final c = TextEditingController(text: 'Hoş geldiniz 🌹🎉');
    await shot(t, 'emoji_yazi', Scaffold(backgroundColor: _bg, body: Align(alignment: Alignment.bottomCenter, child: SizedBox(height: 380, child: Material(color: const Color(0xFF14111C), child: TextEmojiPicker(text: c))))), size: const Size(360, 420), dpr: 3);
    await t.pumpWidget(const SizedBox());
    c.dispose();
  });
}
