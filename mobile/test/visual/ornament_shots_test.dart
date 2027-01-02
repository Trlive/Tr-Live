// Süslü tasarımların önizlemesi (oda çerçeveleri, Kral & Kraliçe, görüntülü kareler, giriş kapsülü, şanslı çanta):
//   flutter test test/visual/ornament_shots_test.dart --dart-define=SHOTS=<klasör> --dart-define=PHOTOS=<örnek portreler> ...
import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/services/socket_service.dart';
import 'package:tr_live/widgets/app_theme.dart';
import 'package:tr_live/widgets/entrance_strip.dart';
import 'package:tr_live/widgets/gift_ribbon.dart';
import 'package:tr_live/widgets/hourly_rank.dart';
import 'package:tr_live/widgets/lucky_bag.dart';
import 'package:tr_live/widgets/ornaments.dart';
import 'package:tr_live/widgets/common.dart';
import 'package:tr_live/widgets/room_card.dart';
import 'package:tr_live/widgets/video_grid.dart';
import 'package:tr_live/widgets/net_image.dart' show ImageDiskCache;
import 'shot.dart';

const _photos = String.fromEnvironment('PHOTOS');
const _bg = Color(0xFF0E0A1F);

/// Örnek portreyi telefon önbelleğine koyar (indirme yapılmaz); dönen adres görsel bileşenlerine verilir.
String _photo(String name) {
  final url = Api.absoluteUrl('/uploads/ornek_$name.webp')!;
  if (_photos.isEmpty) return url;
  final dir = Directory(ImageDiskCache.folder)..createSync(recursive: true);
  final file = '${dir.path}/${url.hashCode.toUnsigned(32).toRadixString(16)}_ornek_$name.webp';
  File('$_photos/$name.webp').copySync(file);
  return url;
}

Map<String, dynamic> _user(String name, String photo, [Map<String, dynamic> extra = const {}]) => {'id': name, 'displayName': name, 'avatarUrl': _photo(photo), ...extra};

Map<String, dynamic> _room(String name, String photo, {bool top = false, String? card, int bags = 0, String type = 'audio', bool pk = false, bool hot = false}) => {
      'id': name,
      'name': name,
      'coverUrl': _photo(photo),
      'roomType': type,
      'layout': type == 'video' ? 'live' : 'seats',
      'memberCount': 128,
      'bagCount': bags,
      'inPk': pk,
      'hot': hot,
      'tags': <String>[],
      'avatars': [_photo('kisi2'), _photo('kisi3'), _photo('kisi4'), _photo('kisi5')],
      if (top) 'hourlyTopUntil': '2030-01-01T00:00:00Z',
      'owner': {'roomCardUrl': ?card},
    };

void main() {
  testWidgets('ana sayfa: oda kartları', (tester) async {
    if (!shotsOn) return;
    const w = 393.0;
    final m = homeMargin(w), gap = homeGap(w);
    final cw = (w - 2 * m - gap) / 2;
    final rooms = [
      _room('Sade Oda', 'kisi6'),
      _room('Saatin Birincisi', 'kisi2', top: true, bags: 1, card: 'style:room_hourly'),
      _room('Altın Sohbet', 'kisi4', card: 'style:room_gold', hot: true),
      _room('Neon Gece', 'kisi5', card: 'style:room_neon', type: 'video', pk: true),
      _room('Kral Sofrası', 'kral', card: 'style:room_king'),
      _room('Kraliçe Köşkü', 'kralice', card: 'style:room_queen', type: 'video'),
      _room('Haftanın Yıldızı', 'kisi1', card: 'style:room_star'),
      _room('Müzik Odası', 'kisi3', bags: 1, top: true),
      _room('Safir Gece', 'kisi6', card: 'style:room_sapphire'),
      _room('Ay Işığı', 'kisi2', card: 'style:room_crescent', type: 'video', bags: 1),
      _room('TR Live Yönetim', 'kisi4', card: 'style:room_staff'),
      _room('Yönetim Yayını', 'kisi1', card: 'style:room_staff', type: 'video', hot: true),
    ];
    await shot(
      tester,
      'ana_sayfa',
      Scaffold(
        backgroundColor: _bg,
        body: Padding(
          padding: EdgeInsets.fromLTRB(m, 24, m, 0),
          child: Column(children: [
            Expanded(
              child: GridView.count(
                physics: const NeverScrollableScrollPhysics(),
                clipBehavior: Clip.none,
                crossAxisCount: 2,
                mainAxisSpacing: 14,
                crossAxisSpacing: gap,
                childAspectRatio: cw / (cw + RoomCard.titleAreaFor(w)),
                children: [for (final r in rooms) RoomCard(room: r, onTap: () {})],
              ),
            ),
          ]),
        ),
      ),
      size: const Size(w, 1420),
    );
  });

  testWidgets('oda kartı ışıltısı (kareler)', (tester) async {
    if (!shotsOn) return;
    Widget card(String n, String foto, String key, [String type = 'audio']) => RoomCard(room: _room(n, foto, card: 'style:$key', type: type), onTap: () {});
    await shot(
      tester,
      'isilti/00',
      Scaffold(
        backgroundColor: _bg,
        body: GridView.count(
          padding: const EdgeInsets.fromLTRB(14, 22, 14, 0),
          crossAxisCount: 2,
          crossAxisSpacing: 14,
          mainAxisSpacing: 12,
          childAspectRatio: 175 / 216,
          children: [card('TR Live Yönetim', 'kisi4', 'room_staff'), card('Kral Sofrası', 'kral', 'room_king'), card('Saatin Yıldızı', 'kisi2', 'room_hourly', 'video'), card('Neon Gece', 'kisi5', 'room_neon', 'video')],
        ),
      ),
      size: const Size(393, 480),
      before: () async {
        final boundary = tester.renderObject<RenderRepaintBoundary>(find.byType(RepaintBoundary).first);
        for (var i = 0; i < 124; i++) {
          await tester.pump(const Duration(milliseconds: 62));
          await tester.runAsync(() async {
            final im = await boundary.toImage(pixelRatio: 1.6);
            final png = await im.toByteData(format: ui.ImageByteFormat.png);
            im.dispose();
            File('$shotsDir/isilti/k${'$i'.padLeft(3, '0')}.png').writeAsBytesSync(png!.buffer.asUint8List());
          });
        }
      },
    );
  });

  // Odanın zemini gibi koyu mor-lacivert geçiş.
  Widget room(Widget child) => Scaffold(
        body: DecoratedBox(
          decoration: const BoxDecoration(gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFF3B2A86), Color(0xFF1C1650), Color(0xFF0E0B2C)])),
          child: SizedBox.expand(child: child),
        ),
      );

  testWidgets('odaya girdi bildirimi', (tester) async {
    if (!shotsOn) return;
    final users = [
      _user('Zeynep', 'kisi1', {'coinLevel': 12, 'giftLevel': 5}),
      _user('Mert', 'kisi2', {'wipLevel': 1, 'coinLevel': 18, 'giftLevel': 9}),
      _user('Ayşe Gül', 'kisi3', {'wipLevel': 4, 'coinLevel': 27, 'giftLevel': 14}),
      _user('Kaan', 'kisi4', {'wipLevel': 6, 'coinLevel': 34, 'giftLevel': 22}),
      _user('Melisa', 'kisi5', {'wipLevel': 8, 'coinLevel': 41, 'giftLevel': 30}),
      _user('Emre', 'kral', {'wipLevel': 10, 'coinLevel': 52, 'giftLevel': 33}),
      _user('Çok Uzun İsimli Bir Kullanıcı', 'kisi6', {'wipLevel': 11, 'coinLevel': 60, 'giftLevel': 44}),
      _user('Deniz', 'kralice', {'wipLevel': 5, 'coinLevel': 30, 'giftLevel': 20, 'frameUrl': 'style:frame_champ_pink'}),
    ];
    await shot(
      tester,
      'giris',
      room(ListView(padding: const EdgeInsets.symmetric(vertical: 24), clipBehavior: Clip.none, children: [
        for (final u in users) Padding(padding: const EdgeInsets.symmetric(vertical: 11), child: EntranceBanner(user: u, loop: true)),
      ])),
      size: const Size(393, 690),
      dpr: 3,
    );
    await tester.pumpWidget(const SizedBox());
  });

  Map<String, dynamic> bag({required int opensIn, String? note, dynamic mine, bool said = false, String kind = 'super'}) => {
        'id': 'b$opensIn$mine$said',
        'kind': kind,
        'sender': _user('Zeynep', 'kisi1', {'coinLevel': 45, 'giftLevel': 21}),
        'totalCoins': '60000',
        'slots': 50,
        'claimed': 12,
        'opensAt': DateTime.now().add(Duration(seconds: opensIn)).toIso8601String(),
        'expiresAt': DateTime.now().add(const Duration(minutes: 8)).toIso8601String(),
        'note': ?note,
        'noteSaid': said,
        'mine': ?mine,
        'claims': <Map<String, dynamic>>[],
      };

  Future<void> bagShot(WidgetTester tester, String name, Map<String, dynamic> b) async {
    await shot(tester, name, room(Builder(builder: (c) {
      WidgetsBinding.instance.addPostFrameCallback((_) => showBagClaim(c, 'r1', b));
      return const SizedBox.expand();
    })), size: const Size(393, 620), settle: 60);
    await tester.pumpWidget(const SizedBox());
  }

  testWidgets('şanslı çanta: açma penceresi', (tester) async {
    if (!shotsOn) return;
    await bagShot(tester, 'canta_not', bag(opensIn: 0, note: 'Herkese iyi eğlenceler!'));
    await bagShot(tester, 'canta_sayim', bag(opensIn: 143, note: 'Herkese iyi eğlenceler!', said: true));
    await bagShot(tester, 'canta_ac', bag(opensIn: 0, kind: 'normal'));
    await bagShot(tester, 'canta_kazanc', bag(opensIn: 0, mine: '1840'));
  });

  testWidgets('şanslı çanta: gönderme penceresi', (tester) async {
    if (!shotsOn) return;
    await shot(tester, 'canta_gonder', room(Builder(builder: (c) {
      WidgetsBinding.instance.addPostFrameCallback((_) => showBagSend(c, 'r1'));
      return const SizedBox.expand();
    })), size: const Size(393, 620), settle: 60);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('şanslı çanta: duyuru ve odadaki simge', (tester) async {
    if (!shotsOn) return;
    await shot(
      tester,
      'canta_serit',
      room(GiftRibbonOverlay(
        roomId: 'r1',
        child: Builder(builder: (c) {
          WidgetsBinding.instance.addPostFrameCallback((_) {
            SocketService.instance.emitLocal({'type': 'lucky_bag_global', 'roomId': 'r2', 'roomName': 'Müzik Odası', 'totalCoins': '60000', 'sender': _user('Zeynep', 'kisi1')});
            SocketService.instance.emitLocal({'type': 'lucky_bag_claimed', 'roomId': 'r1', 'amount': '1840', 'user': _user('Mert', 'kisi2')});
          });
          return Stack(children: [
            Positioned(left: 8, top: 120, child: BagEnvelope(count: 2, size: 40, isSuper: true, bag: bag(opensIn: 120))),
            Positioned(left: 90, top: 120, child: BagEnvelope(count: 1, size: 40, bag: bag(opensIn: 0, kind: 'normal'))),
          ]);
        }),
      )),
      size: const Size(393, 420),
      dpr: 3,
    );
    await tester.pumpWidget(const SizedBox());
  });

  // Görüntülü oda ızgarası ve canlı yayındaki konuk pencereleri. "Kamera" yerine örnek portre kullanılır.
  testWidgets('görüntülü oda: kare profiller', (tester) async {
    if (!shotsOn) return;
    Widget cam(String photo) => Image(image: NetImage(_photo(photo)), fit: BoxFit.cover);
    final people = [
      (_user('Emre', 'kral', {'wipLevel': 10}), true, true, '💎 2.1M'),
      (_user('Zeynep', 'kisi1', {'wipLevel': 5, 'liveFrameUrl': 'style:live_pink'}), true, false, '💎 84K'),
      (_user('Mert', 'kisi2', {'wipLevel': 2}), false, false, '💎 0'),
      (_user('Kaan', 'kisi4', {'frameUrl': 'style:frame_champ_pink', 'liveFrameUrl': 'style:live_blue'}), true, true, '💎 1.2K'),
      (_user('Çok Uzun İsimli Kullanıcı', 'kisi3', {'wipLevel': 8}), false, true, '💎 640'),
      (_user('Melisa', 'kisi5'), true, false, '💎 0'),
      ({'id': 'gizli', 'displayName': 'Gizli Kullanıcı', 'isHidden': true, 'wipLevel': 9}, false, false, '💎 0'),
      (_user('Selin', 'kisi6', {'frameUrl': 'style:frame_champ_pink'}), false, true, '💎 35'),
      (_user('Duru', 'kralice', {'wipLevel': 7}), true, false, '💎 9.9K'),
    ];
    Widget cell(int i, Size size, {bool pip = false, bool score = true}) {
      final (u, on, speaking, pts) = people[i];
      return SquareProfile(
        user: u,
        size: size,
        pip: pip,
        host: i == 0,
        speaking: speaking,
        score: score ? pts : null,
        badge: i == 3 ? Icon(Icons.mic_off, size: size.shortestSide * 0.2, color: Colors.redAccent) : null,
        content: on ? cam(u['avatarUrl'].toString().split('ornek_').last.split('.').first) : CameraOff(user: u, radius: size.shortestSide * 0.24, alignment: const Alignment(0, -0.3)),
      );
    }

    Widget grid(int n, double w, {bool score = true}) {
      final spec = videoGridFor(n);
      return SizedBox(
        width: w,
        height: w * spec.aspect,
        child: Stack(children: [
          for (var i = 0; i < n; i++)
            if (i < people.length)
              Positioned.fromRect(
                rect: Rect.fromLTWH(spec.cells[i].left * w, spec.cells[i].top * w, spec.cells[i].width * w, spec.cells[i].height * w),
                child: cell(i, Size(spec.cells[i].width * w, spec.cells[i].height * w), score: score),
              ),
        ]),
      );
    }

    for (final n in [4, 6, 9]) {
      await shot(tester, 'kare_$n', room(Center(child: grid(n, 360, score: n != 6))), size: Size(360, 360 * videoGridFor(n).aspect + 40), dpr: 3);
    }
    await shot(
      tester,
      'kare_konuk',
      room(Stack(children: [
        Positioned.fill(child: cam('kisi1')),
        Positioned(
          right: 8,
          bottom: 60,
          child: Column(children: [
            for (final i in [0, 2, 3, 7]) Padding(padding: const EdgeInsets.only(bottom: 6), child: SizedBox(width: 97, height: 97 * 4 / 3, child: cell(i, const Size(97, 97 * 4 / 3), pip: true, score: false))),
          ]),
        ),
      ])),
      size: const Size(360, 700),
      dpr: 3,
    );
    await shot(tester, 'kamera_kapali', room(CameraOff(user: people[2].$1, radius: 56, caption: const Padding(padding: EdgeInsets.only(top: 12), child: Text('Kamera kapalı', style: TextStyle(color: Colors.white70, fontWeight: FontWeight.w600))))), size: const Size(360, 640), dpr: 2);
  });

  testWidgets('oda başlığındaki sıra etiketi', (tester) async {
    if (!shotsOn) return;
    final end = DateTime.now().add(const Duration(minutes: 20)).toIso8601String();
    final all = [
      {'rank': 1, 'endsAt': end},
      {'rank': 2, 'endsAt': end, 'title': 'star'},
      {'rank': 10, 'endsAt': end, 'title': 'king'},
      {'title': 'star'},
      {'title': 'king'},
      {'title': 'queen'},
      <String, dynamic>{},
    ];
    await shot(
      tester,
      'etiket',
      room(Padding(
        padding: const EdgeInsets.all(14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          for (final a in all) Padding(padding: const EdgeInsets.only(bottom: 14), child: StandingChip(standing: HostStanding.of(a), height: 21, onHourly: () {}, onWeekly: () {})),
          Row(children: [for (final r in [1, 2, 3, 4, 10]) Padding(padding: const EdgeInsets.only(right: 8), child: HourlyRankDot(r))]),
          const SizedBox(height: 10),
          SizedBox(width: 70, child: FittedBox(fit: BoxFit.scaleDown, alignment: Alignment.centerLeft, child: StandingChip(standing: HostStanding.of(all[1]), height: 21, onHourly: () {}, onWeekly: () {}))),
        ]),
      )),
      size: const Size(260, 470),
      dpr: 4,
    );
    await tester.pumpWidget(const SizedBox());
  });
}
