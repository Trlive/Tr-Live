// Oda ekranının yerleşimi: roket, müzik kutusu, plak ve canlı yayındaki konuk pencereleri hiçbir telefon boyunda üst üste
// binmez. Görüntülü odada oda kilitleme, gizleme, tema ve "Mikrofondan in" yoktur; sesli odada eskisi gibi durur.
// Araçlar penceresi ve kullanıcı profil kartı her telefon boyunda düzgün ölçülerde açılır.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/screens/music_screens.dart' show DjDisc, DjPanel;
import 'package:tr_live/screens/room_screen.dart';
import 'package:tr_live/screens/user_screens.dart' show UserProfileScreen;
import 'package:tr_live/services/music_service.dart';
import 'package:tr_live/services/room_audio.dart';
import 'package:tr_live/services/session.dart';
import 'package:tr_live/widgets/common.dart' show UserAvatar;
import 'package:tr_live/widgets/member_card.dart';
import 'package:tr_live/widgets/room_rocket.dart';
import 'package:tr_live/widgets/scoreboard_ui.dart' show ScoreboardPill;
import 'package:tr_live/widgets/ornaments.dart' show SquareProfile;
import 'support/fake_livekit.dart';
import 'support/secure_root.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  Future<void> run(WidgetTester t, int ms) async {
    for (var i = 0; i < ms ~/ 50; i++) {
      await t.pump(const Duration(milliseconds: 50));
      await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 1)));
    }
  }

  /// Odayı [size] boyundaki telefonda açar, [body]'yi çalıştırır, odadan çıkar.
  Future<void> inRoom(WidgetTester t, FakeRoomApi api, Size size, Future<void> Function() body) async {
    // Deneme yazı tipi geniş olduğu için çıkan taşma hataları bu testin konusu değil.
    final onError = FlutterError.onError;
    FlutterError.onError = (d) => '${d.exception}'.contains('overflowed') ? null : onError?.call(d);
    try {
      t.view.physicalSize = size * 3;
      t.view.devicePixelRatio = 3;
      addTearDown(t.view.reset);
      SharedPreferences.setMockInitialValues({'asked_notification': true});
      Session.me.value = {'id': 'u1', 'displayName': 'Ben', 'coins': '100', 'silver': '0'};
      final sfu = FakeSfu();
      FakePhone().install();
      api.install();
      RoomAudio.debugReset();
      newLiveKitRoom = sfu.room;
      TestWidgetsFlutterBinding.instance.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await t.pumpWidget(MaterialApp(key: UniqueKey(), builder: secureAssetsBuilder, home: const RoomScreen(roomId: 'r1')));
      await run(t, 3000);
      await body();
      MusicService.instance.state.value = null;
      await t.pumpWidget(const SizedBox());
      await run(t, 15000);
    } finally {
      FlutterError.onError = onError;
      Session.me.value = null;
    }
  }

  void playMusic() => MusicService.instance.state.value = {
        'status': 'playing',
        'controlledBy': 'u1',
        'volume': 0.8,
        'positionMs': 1000,
        'track': {'id': 't1', 'title': 'Deneme şarkısı', 'url': '/uploads/x.mp3', 'durationMs': 200000},
      };

  final rocket = find.byType(RocketDockView), panel = find.byType(DjPanel), disc = find.byType(DjDisc);

  /// Ekrandaki parçaların hiçbiri bir başkasının üstünde değildir ve hepsi alt çubuğun üstünde, ekranın içindedir.
  void apart(WidgetTester t, Size size, String when) {
    final rects = {
      for (final (name, f) in [('roket', rocket), ('müzik paneli', panel), ('plak', disc)])
        for (final e in f.evaluate()) name: t.getRect(find.byWidget(e.widget)),
      for (final (i, e) in find.byWidgetPredicate((w) => w is SquareProfile && w.pip).evaluate().indexed)
        if (panel.evaluate().isEmpty) 'konuk penceresi ${i + 1}': t.getRect(find.byWidget(e.widget)), // panel açıkken pencereler onun altında kalır
    };
    final bar = t.getRect(find.byTooltip('Oda araçları')).top;
    for (final a in rects.entries) {
      expect(Offset.zero & size, _contains(a.value), reason: '$when: ${a.key} ekranın içinde');
      expect(a.value.bottom, lessThanOrEqualTo(bar), reason: '$when: ${a.key} alt çubuğa binmez');
      for (final b in rects.entries) {
        if (a.key != b.key) expect(a.value.overlaps(b.value), isFalse, reason: '$when: ${a.key} ${a.value} ile ${b.key} ${b.value}');
      }
    }
  }

  // En küçük telefon, 16:9, yaygın telefon, büyük telefon, tablet.
  const sizes = [Size(320, 568), Size(360, 640), Size(360, 780), Size(412, 915), Size(800, 1280)];

  for (final (label, type, layout, others) in [('sesli oda', 'audio', 'grid', 5), ('görüntülü ızgara', 'video', 'grid', 5), ('canlı yayın', 'video', 'live', 3)]) {
    testWidgets('$label: roket, müzik kutusu ve plak üst üste binmez', (t) async {
      for (final size in sizes) {
        final when = '$label ${size.width.toInt()}x${size.height.toInt()}';
        await inRoom(t, FakeRoomApi(type: type, layout: layout, seat: 0, role: 'owner', others: others, rocket: true), size, () async {
          expect(rocket, findsOneWidget, reason: when);
          apart(t, size, '$when, müzik yok');
          final alone = t.getRect(rocket);

          playMusic();
          await run(t, 600);
          expect(panel, findsOneWidget, reason: when);
          expect(disc, findsNothing, reason: '$when: panel açıkken ayrıca plak görünmez');
          apart(t, size, '$when, panel açık');

          await t.tap(find.byTooltip('Küçült').last);
          await run(t, 600);
          expect(panel, findsNothing);
          apart(t, size, '$when, plak ilk yerinde');
          expect(t.getRect(rocket), alone, reason: '$when: roket köşesine döner');

          // Plak roketin üstüne bırakılsa bile yanına kayar ve iki düğme de çalışır.
          await t.dragFrom(t.getCenter(disc), t.getCenter(rocket) - t.getCenter(disc));
          await run(t, 600);
          apart(t, size, '$when, plak roketin üstüne bırakıldı');
          await t.tapAt(t.getCenter(disc));
          await run(t, 400);
          expect(panel, findsOneWidget, reason: '$when: plağa dokununca müzik kutusu açılır');
          await t.tapAt(t.getCenter(rocket));
          await run(t, 600);
          expect(find.byWidgetPredicate((w) => '${w.runtimeType}' == '_RocketDialog'), findsOneWidget, reason: '$when: roket dokunuşu müzik kutusuna gitmez');
        });
      }
    });
  }

  const removed = ['Oda\nKilitleme', 'Oda\nGizleme', 'Tema', 'Mikrofondan\nİn'];

  for (final (label, type, layout) in [('canlı yayın', 'video', 'live'), ('görüntülü ızgara', 'video', 'grid'), ('sesli oda', 'audio', 'grid')]) {
    final voice = type == 'audio';
    testWidgets('$label: araçlarda ve ayarlarda kilitleme, gizleme, tema ${voice ? 'durur' : 'yoktur'}', (t) async {
      final api = FakeRoomApi(type: type, layout: layout, seat: 0, role: 'owner', others: 2);
      await inRoom(t, api, const Size(360, 780), () async {
        await t.tap(find.byTooltip('Oda araçları'));
        await run(t, 600);
        for (final x in removed) {
          expect(find.text(x), voice ? findsOneWidget : findsNothing, reason: x);
        }
        for (final x in ['Odayı\nTemizle', 'Sohbet\nYasağı', 'Müzik', 'Odayı\nKapat']) {
          expect(find.text(x), findsOneWidget, reason: '$x herkeste kalır');
        }
        Navigator.of(t.element(find.byType(BottomSheet))).pop();
        await run(t, 600);

        // Oda kartı → Oda ayarları → Kaydet
        await t.tap(find.text('Oda').first);
        await run(t, 600);
        final open = find.textContaining('Oda ayarları');
        expect(t.widget<Text>(open).data, voice ? 'Oda ayarları (kilit, gizleme, tema…)' : 'Oda ayarları');
        await t.scrollUntilVisible(open, 80, scrollable: find.descendant(of: find.byType(BottomSheet), matching: find.byType(Scrollable)).first);
        await t.tap(open);
        await run(t, 600);
        for (final x in ['Odayı gizle', 'Oda teması', 'Özel arka plan görseli (WIP)']) {
          expect(find.textContaining(x, skipOffstage: false), voice ? findsOneWidget : findsNothing, reason: x);
        }
        expect(find.byType(TextField, skipOffstage: false), voice ? findsWidgets : findsNothing, reason: 'şifre alanı');
        api.sent.clear();
        await t.tap(find.text('Kaydet'));
        await run(t, 600);
        final patch = api.sent.singleWhere((x) => x.$1 == 'PATCH /api/rooms/r1').$2;
        expect(patch.keys.toSet().intersection({'theme', 'themeImageUrl', 'hidden', 'regenerateCode', 'password'}), voice ? {'theme', 'hidden'} : isEmpty);
        expect(patch.containsKey('chatEnabled'), isTrue);
      });
    });
  }

  testWidgets('araçlar penceresi: düğmeler tek ölçüde ve hizada, adlar kesilmez', (t) async {
    addTearDown(t.platformDispatcher.clearTextScaleFactorTestValue);
    for (final (size, text) in [for (final s in sizes) (s, 1.0), (const Size(320, 568), 1.3)]) {
      final when = '${size.width.toInt()}x${size.height.toInt()} yazı $text';
      t.platformDispatcher.textScaleFactorTestValue = text;
      await inRoom(t, FakeRoomApi(seat: 0, role: 'owner', others: 2), size, () async {
        await t.tap(find.byTooltip('Oda araçları'));
        await run(t, 500);
        final sheet = find.byType(BottomSheet);
        final names = find.descendant(of: sheet, matching: find.byType(FittedBox), skipOffstage: false);
        final cells = [for (final e in names.evaluate()) t.getRect(find.ancestor(of: find.byWidget(e.widget, skipOffstage: false), matching: find.byType(InkWell, skipOffstage: false)).first)];
        final perRow = size.width < 350 ? 5 : 6;
        expect(cells.length, greaterThan(12), reason: when);
        expect({for (final c in cells) c.width.toStringAsFixed(1)}, hasLength(1), reason: '$when: bütün düğmeler aynı genişlikte');
        expect({for (final c in cells) c.left.toStringAsFixed(1)}, hasLength(perRow), reason: '$when: iki bölüm aynı sütunlarda');
        expect({for (final e in find.descendant(of: sheet, matching: find.byWidgetPredicate((w) => w is SizedBox && w.width == 44), skipOffstage: false).evaluate()) '${e.size}'}, {'Size(44.0, 44.0)'}, reason: when);
        for (final x in ['Şanslı\nÇanta', 'Sayı\ntahtası', 'Game\nCenter', 'Mikrofondan\nİn']) {
          final cell = t.getRect(find.ancestor(of: find.text(x, skipOffstage: false), matching: find.byType(InkWell, skipOffstage: false)).first);
          final name = t.getRect(find.ancestor(of: find.text(x, skipOffstage: false), matching: find.byType(FittedBox, skipOffstage: false)).first);
          expect(name.left >= cell.left && name.right <= cell.right, isTrue, reason: '$when: "$x" kendi düğmesinde kalır');
        }
      });
    }
  });

  testWidgets('profil kartı: fotoğraf yazıları örtmez, düğmeler hep ekrandadır, takipçi sayıları ve yakınlık yoktur', (t) async {
    addTearDown(t.platformDispatcher.clearTextScaleFactorTestValue);
    for (final (size, text) in [for (final s in sizes) (s, 1.0), (const Size(320, 568), 1.3), (const Size(360, 780), 1.3)]) {
      final when = '${size.width.toInt()}x${size.height.toInt()} yazı $text';
      t.platformDispatcher.textScaleFactorTestValue = text;
      await inRoom(t, FakeRoomApi(seat: 0, role: 'owner', others: 5), size, () async {
        await t.tap(find.text('Konuk 1').first);
        await run(t, 800);
        final card = find.byType(MemberCard);
        Finder within(Finder f) => find.descendant(of: card, matching: f);
        final photo = t.getRect(within(find.byWidgetPredicate((w) => w is UserAvatar && w.radius == MemberCard.avatarRadius)));
        final name = t.getRect(within(find.text('Konuk 1')).first);
        final body = t.getRect(within(find.byType(SingleChildScrollView)).first);
        expect(name.top, greaterThanOrEqualTo(photo.bottom), reason: '$when: ad fotoğrafın altında');
        expect(body.top, greaterThanOrEqualTo(name.bottom), reason: '$when: kayan bölüm adın altında başlar, fotoğrafa giremez');
        for (final tip in ['Şikâyet / engelle', 'Kapat']) {
          final corner = t.getRect(within(find.byTooltip(tip)));
          expect((corner.overlaps(photo), corner.overlaps(name), corner.overlaps(body)), (false, false, false), reason: '$when: $tip düğmesine bir şey binmez');
        }
        for (final x in ['Etiketle', 'Hediye Gönder', 'Takip Et', 'Bende sustur']) {
          expect(Offset.zero & size, _contains(t.getRect(within(find.text(x)))), reason: '$when: $x ekranda');
        }
        for (final x in ['Takipçi', '12840', '12.8K', 'Yakınlık', 'İlişki Duvarı']) {
          expect(within(find.textContaining(x)), findsNothing, reason: '$when: $x');
        }
        expect(within(find.text('İlişkilerim')), findsOneWidget, reason: '$when: kare kartların başlığı');
        for (final x in ['Takip', 'Arkadaş', '96', '41']) {
          expect(within(find.text(x)), findsNothing, reason: '$when: $x');
        }
        for (final x in ['Yönetici', 'Sustur', 'Sohbet', 'Koltuk', 'Odadan At', 'CP', 'Kanka']) {
          expect(within(find.text(x)), findsOneWidget, reason: '$when: $x');
        }
        await t.drag(within(find.byType(SingleChildScrollView)).first, const Offset(0, -200));
        await run(t, 300);
        expect(t.getRect(within(find.text('Konuk 1')).first), name, reason: '$when: kaydırınca ad yerinde kalır');
      });
    }
  });

  testWidgets('profil kartının düğmeleri çalışır', (t) async {
    final api = FakeRoomApi(seat: 0, role: 'owner', others: 3);
    await inRoom(t, api, const Size(360, 780), () async {
      final card = find.byType(MemberCard);
      Future<List<String>> press(String label) async {
        if (card.evaluate().isEmpty) {
          await t.tap(find.text('Konuk 1').first);
          await run(t, 800);
        }
        api.sent.clear();
        await t.tap(find.descendant(of: card, matching: find.text(label)));
        await run(t, 800);
        return [for (final (x, _) in api.sent) x];
      }

      expect(await press('Takip Et'), ['POST /api/users/k1/follow']);
      expect(await press('Takipte'), ['DELETE /api/users/k1/follow'], reason: 'kart açık kalır, düğme döner');
      expect(find.descendant(of: card, matching: find.text('Takip Et')), findsOneWidget);
      expect(await press('Bende sustur'), isEmpty, reason: 'yalnız bu telefonda kapanır');
      expect(card, findsNothing);
      expect(await press('Bende sesi aç'), isEmpty);
      expect(await press('Sustur'), hasLength(1));
      expect(await press('Koltuk'), hasLength(2), reason: 'kişi iner ve koltuk kapanır');
      expect(await press('Odadan At'), isEmpty, reason: 'önce sorulur');
      await t.tap(find.text('At'));
      await run(t, 600);
      expect(api.sent.single.$1, contains('kick'));
      expect(await press('Etiketle'), isEmpty);
      expect(find.text('@Konuk 1 '), findsOneWidget, reason: 'yazı kutusu açılır, kişi etiketlidir');
      await t.tapAt(const Offset(180, 200)); // boşluğa dokununca kutu kapanır
      await run(t, 400);
      expect(find.byType(TextField), findsNothing);
      await t.tap(find.text('Konuk 2').first);
      await run(t, 800);
      await t.tapAt(t.getRect(find.byWidgetPredicate((w) => w is UserAvatar && w.radius == MemberCard.avatarRadius)).topCenter + const Offset(0, 8));
      await run(t, 800);
      expect(t.widget<UserProfileScreen>(find.byType(UserProfileScreen)).userId, 'k2', reason: 'fotoğraf tam profili açar');
    });
  });

  testWidgets('canlı yayında konuk kendi penceresinden iner; yayıncıya "Koltuktan Kalk" çıkmaz', (t) async {
    for (final host in [false, true]) {
      final api = FakeRoomApi(type: 'video', layout: 'live', seat: host ? 0 : 1, role: host ? 'owner' : 'user');
      await inRoom(t, api, const Size(360, 780), () async {
        await t.tapAt(host ? const Offset(150, 260) : t.getCenter(find.byWidgetPredicate((w) => w is SquareProfile && w.pip)));
        await run(t, 600);
        expect(find.text('Koltuğu sessize al').evaluate().isNotEmpty || find.text('Sesi aç').evaluate().isNotEmpty, isTrue, reason: 'kendi menüsü açıldı');
        expect(find.text('Koltuktan Kalk'), host ? findsNothing : findsOneWidget);
        if (!host) {
          await t.tap(find.text('Koltuktan Kalk'));
          await run(t, 600);
          expect(api.sent.map((x) => x.$1), contains(contains('/mic')), reason: 'mikrofondan inme isteği gider');
        }
      });
    }
  });

  testWidgets('1 numaralı koltuk: sesli odada boşken dokunan oturur; kilitliyken, görüntülüde ve PK açıkken oturulmaz', (t) async {
    Future<List<String>> tapFirst(FakeRoomApi api) async {
      await inRoom(t, api, const Size(360, 780), () async {
        final free = api.type == 'video' ? find.byIcon(Icons.videocam_off_outlined) : find.byIcon(api.roomPk != null ? Icons.star_border : api.locked.isEmpty ? Icons.add : Icons.lock);
        await t.tapAt(t.getCenter(free.first));
        await run(t, 600);
      });
      return [for (final (path, body) in api.sent) if (path.endsWith('/mic/take')) '${body['seatIndex']}'];
    }

    expect(await tapFirst(FakeRoomApi()), ['0'], reason: 'sesli oda');
    expect(await tapFirst(FakeRoomApi(locked: const [0])), isEmpty, reason: 'kilitli');
    expect(await tapFirst(FakeRoomApi(type: 'video')), isEmpty, reason: 'görüntülü ızgara');
    expect(await tapFirst(FakeRoomApi(roomPk: const {'id': 'p1', 'status': 'preparing', 'mode': 'neutral', 'seatCount': 9, 'redSplit': 4, 'ownerId': 'o1'})), isEmpty, reason: 'PK modu');
    expect(await tapFirst(FakeRoomApi(role: 'owner')), ['0'], reason: 'oda sahibi tek dokunuşla döner');
  });

  Map<String, dynamic> board({DateTime? server, Duration left = const Duration(minutes: 5)}) {
    final now = server ?? DateTime.now().toUtc();
    return {
      'session': {
        'id': 's1', 'status': 'active', 'startedAt': now.toIso8601String(), 'endsAt': now.add(left).toIso8601String(), 'serverTime': now.toIso8601String(),
        'resetOnSeatLeave': true, 'resetOnRoomLeave': false, 'results': [],
      },
      'scoreboard': [
        {'userId': 'u1', 'coins': '1500', 'seatIndex': 0},
        {'userId': 'k1', 'coins': '700', 'seatIndex': 1},
      ],
    };
  }

  for (final (label, type, layout) in [('sesli oda', 'audio', 'grid'), ('görüntülü ızgara', 'video', 'grid'), ('canlı yayın', 'video', 'live')]) {
    testWidgets('sayı tahtası $label: çubuk ve puanlar görünür, yönetici durdurur', (t) async {
      final api = FakeRoomApi(type: type, layout: layout, seat: 0, role: 'owner', others: 2, scoreboard: board());
      await inRoom(t, api, const Size(360, 780), () async {
        final pill = find.byType(ScoreboardPill);
        expect(pill, findsOneWidget);
        expect(_contains(t.getRect(pill)).matches(Offset.zero & const Size(360, 780), {}), isTrue);
        expect(find.textContaining('1.50K'), findsOneWidget, reason: 'oda sahibinin puanı');
        expect(find.textContaining('700'), findsOneWidget, reason: 'konuğun puanı');
        await t.tap(find.descendant(of: pill, matching: find.byIcon(Icons.close)));
        await run(t, 500);
        await t.tap(find.text('Onayla'));
        await run(t, 500);
        expect(api.sent.map((x) => x.$1), contains('POST /api/rooms/r1/scoreboard/stop'));
      });
    });
  }

  testWidgets('sayı tahtası: telefonun saati yanlış olsa da kalan süre doğru', (t) async {
    // Sunucu saati telefonunkinden 2 saat ileride: eski sürüm 2:05:00 gösterirdi.
    final api = FakeRoomApi(seat: 1, others: 0, scoreboard: board(server: DateTime.now().toUtc().add(const Duration(hours: 2))));
    await inRoom(t, api, const Size(360, 780), () async {
      expect(find.textContaining(RegExp(r'0[45]:\d\d$')), findsOneWidget);
      expect(find.descendant(of: find.byType(ScoreboardPill), matching: find.byIcon(Icons.close)), findsNothing, reason: 'yönetici değil');
    });
  });
}

/// Ekran dikdörtgeni [r]'yi içeriyor mu (gölge payı yok).
Matcher _contains(Rect r) => predicate<Rect>((s) => s.left <= r.left && s.top <= r.top && s.right >= r.right && s.bottom >= r.bottom, 'içerir: $r');
