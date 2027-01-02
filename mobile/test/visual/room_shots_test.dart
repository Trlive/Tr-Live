// Gerçek oda ekranının önizlemesi (sesli oda, görüntülü ızgara, canlı yayın): sunucu ve telefon taklittir.
//   flutter test test/visual/room_shots_test.dart --dart-define=SHOTS=<klasör> --dart-define=PHOTOS=<örnek portreler> ...
import 'dart:convert';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/screens/music_screens.dart' show DjDisc;
import 'package:tr_live/screens/room_screen.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/services/music_service.dart';
import 'package:tr_live/services/room_audio.dart';
import 'package:tr_live/services/session.dart';
import 'package:tr_live/services/socket_service.dart';
import 'package:tr_live/widgets/room_rocket.dart' show RoomRocketDock;
import 'package:tr_live/widgets/net_image.dart' show ImageDiskCache;
import 'package:tr_live/widgets/svga_lite.dart' show SvgaMovie;
import '../support/fake_fx.dart';
import '../support/fake_livekit.dart';
import 'shot.dart';

const _photos = String.fromEnvironment('PHOTOS');

/// Örnek hediyeler (buyuk.svga, kucuk.svga); verilmezse hediye resimleri çekilmez.
const _gifts = String.fromEnvironment('GIFTS');

String _photo(String name) {
  final url = Api.absoluteUrl('/uploads/ornek_$name.webp')!;
  if (_photos.isEmpty) return url;
  final dir = Directory(ImageDiskCache.folder)..createSync(recursive: true);
  File('$_photos/$name.webp').copySync('${dir.path}/${url.hashCode.toUnsigned(32).toRadixString(16)}_ornek_$name.webp');
  return url;
}

Map<String, dynamic> _user(String id, String name, String photo, [Map<String, dynamic> extra = const {}]) =>
    {'id': id, 'displayName': name, 'avatarUrl': _photo(photo), 'publicId': '1023${id.substring(1)}', ...extra};

void main() {
  final people = [
    _user('o1', 'Emre', 'kral', {'wipLevel': 10, 'coinLevel': 52, 'giftLevel': 33}),
    _user('u2', 'Zeynep', 'kisi1', {'wipLevel': 5, 'coinLevel': 27, 'giftLevel': 14, 'frameUrl': 'style:frame_champ_pink'}),
    _user('u3', 'Mert', 'kisi2', {'wipLevel': 2, 'coinLevel': 18, 'giftLevel': 9}),
    _user('u4', 'Kaan', 'kisi4', {'coinLevel': 9, 'giftLevel': 3}),
    _user('u5', 'Melisa', 'kisi5', {'wipLevel': 8, 'coinLevel': 41, 'giftLevel': 30, 'profileCardUrl': 'style:card_aurora'}),
    _user('u1', 'Ben', 'kisi6', {'coinLevel': 7, 'giftLevel': 2}),
  ];

  const hidden = {'id': 'u2', 'displayName': 'Gizli Kullanıcı', 'isHidden': true, 'hiddenId': '7K2M9'};

  /// [host]: ekrana oda sahibinin gözünden bakılır (araçlar penceresi, müzik kutusu). [guests]: koltukta oturan kişi sayısı.
  void api({required String type, String layout = 'grid', required Map<String, dynamic> standing, bool family = true, int seats = 8, bool host = false, int guests = 5, bool secret = false, bool gifRight = false}) {
    Api.client = MockClient((r) async {
      http.Response j(Object o) => http.Response.bytes(utf8.encode(jsonEncode(o)), 200, headers: {'content-type': 'application/json; charset=utf-8'});
      final p = r.url.path;
      if (p.endsWith('/managers')) {
        return j({
          'managers': [for (final (i, u) in people.take(3).indexed) {'role': i == 0 ? 'owner' : 'cohost', 'user': u}],
          'roomGif': gifRight ? {'until': DateTime.now().add(const Duration(days: 7)).toIso8601String()} : null,
        });
      }
      if (p.endsWith('/livekit-token')) return j({'url': 'ws://ses.example', 'token': 'x'});
      if (p.contains('/hourly/host/')) return j({'endsAt': DateTime.now().add(const Duration(minutes: 25)).toIso8601String(), ...standing});
      if (p.endsWith('/rocket')) {
        return j({
          'rocket': {'enabled': true, 'level': 2, 'fuel': '1250000', 'target': '4000000', 'myFuel': '0', 'levels': [], 'top': []},
        });
      }
      if (p.endsWith('/join')) {
        return j({
          'room': {
            'id': 'r1',
            'name': 'Kral Sofrası',
            'type': type,
            'roomType': type,
            if (type == 'video') 'layout': layout,
            'seatCount': seats,
            'ownerId': 'o1',
            'owner': people[0],
            'coverUrl': _photo('kral'),
            'totalDiamonds': '2011190',
            if (family) 'ownerFamily': {'id': 'f1', 'name': 'Anadolu Kartalları', 'logoUrl': _photo('kisi3')},
          },
          'me': host ? {'role': 'owner', 'seatIndex': 0, 'microphone': true} : {'role': 'user'},
        });
      }
      if (p.endsWith('/members')) {
        return j({
          'members': [
            for (final (i, u) in people.indexed)
              {'userId': u['id'], 'role': i == 0 ? 'owner' : 'user', 'seatIndex': i < guests ? i : null, 'microphone': i < guests, 'user': secret && i == 1 ? hidden : u},
          ],
          'seats': [],
        });
      }
      // Açılır profil penceresi: profil, rozetler, ilişkiler.
      if (p.startsWith('/api/cp/wall/')) {
        return j({
          'cp': {'user': people[1], 'level': 5, 'days': 214},
          'friend': {'items': [{'user': people[2], 'level': 3, 'days': 96}, {'user': people[4], 'level': 1, 'days': 12}]},
          'kanka': {'items': [{'user': people[3], 'level': 4, 'days': 140}]},
        });
      }
      if (p.startsWith('/api/cp/with/')) return j({'level': 0, 'exp': '0', 'levelStartExp': '0', 'nextLevelExp': '10000', 'relation': 'none'});
      if (p.startsWith('/api/users/') && p.endsWith('/card')) {
        return j({
          'medals': [
            for (final (n, a) in [('Saatin 1.', 'style:badge_champ_blue'), ('Şampiyon', 'style:badge_champ_pink')]) {'name': n, 'assetUrl': a},
          ],
        });
      }
      if (RegExp(r'^/api/users/[^/]+$').hasMatch(p)) {
        final u = people.firstWhere((x) => p.endsWith('/${x['id']}'), orElse: () => people[0]);
        return j({
          'profile': {
            ...u,
            'gender': 'female',
            'age': 24,
            'city': 'İzmir',
            'country': 'Türkiye',
            'bio': 'Her akşam 21.00’de canlı müzik ve sohbet. Hoş geldiniz!',
            'followers': 12840,
            'following': 96,
            'friends': 41,
            'hostBadge': 'altin',
            'family': {'name': 'Anadolu Kartalları'},
            'honors': [
              for (final c in const ['hourly1', 'queen', 'cp1']) {'code': c, 'until': DateTime.now().add(const Duration(days: 3)).toIso8601String()},
            ],
          },
        });
      }
      if (p.endsWith('/messages')) {
        return j({
          'messages': [
            {'id': 'm1', 'text': 'Herkese merhaba, hoş geldiniz!', 'user': people[1], 'createdAt': DateTime.now().toIso8601String()},
            {'id': 'm2', 'text': 'Bugün sahne çok güzel', 'user': people[4], 'createdAt': DateTime.now().toIso8601String()},
          ],
        });
      }
      return j({});
    });
  }

  Future<void> roomShot(WidgetTester t, String name, {double w = 360, double h = 780, bool host = false, Future<void> Function()? then}) async {
    final onError = FlutterError.onError;
    final overflow = <String>[];
    FlutterError.onError = (d) => '${d.exception}'.contains('overflowed') ? overflow.add('${d.exception}'.split('\n').first) : onError?.call(d);
    try {
      SharedPreferences.setMockInitialValues({'asked_notification': true});
      Session.me.value = {'id': host ? 'o1' : 'u1', 'displayName': 'Ben', 'coins': '100', 'silver': '0'};
      final sfu = FakeSfu(canPublish: host);
      FakePhone().install();
      RoomAudio.debugReset();
      newLiveKitRoom = sfu.room;
      TestWidgetsFlutterBinding.instance.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await shot(t, name, const RoomScreen(roomId: 'r1'), size: Size(w, h), dpr: 3, settle: 30, before: () async {
        for (var i = 0; i < 30; i++) {
          await t.pump(const Duration(milliseconds: 50));
          await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 1)));
        }
        for (final u in [people[3], people[2], people[4]]) {
          SocketService.instance.emitLocal({'type': 'room_member_joined', 'roomId': 'r1', 'user': u, 'userId': u['id']});
        }
        await t.pump(const Duration(milliseconds: 900));
        await then?.call();
      });
      MusicService.instance.state.value = null;
      await t.pumpWidget(const SizedBox());
      for (var i = 0; i < 300; i++) {
        await t.pump(const Duration(milliseconds: 50));
        await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 1)));
      }
      expect(overflow, isEmpty, reason: 'taşan yazı: $name');
    } finally {
      FlutterError.onError = onError;
      Session.me.value = null;
    }
  }

  testWidgets('sesli oda', (t) async {
    if (!shotsOn) return;
    api(type: 'audio', standing: {'rank': 2, 'title': 'king'});
    await roomShot(t, 'oda_sesli');
  });

  testWidgets('görüntülü ızgara', (t) async {
    if (!shotsOn) return;
    api(type: 'video', seats: 6, standing: {'title': 'star'});
    await roomShot(t, 'oda_izgara');
  });

  testWidgets('canlı yayın ve konuklar', (t) async {
    if (!shotsOn) return;
    api(type: 'video', layout: 'live', seats: 4, standing: {'rank': null}, family: false);
    await roomShot(t, 'oda_canli');
  });

  /// Müziği bu telefon çalıyor: müzik kutusu (plak ve panel) görünür.
  void playMusic() => MusicService.instance.state.value = {
        'status': 'playing',
        'controlledBy': Session.id,
        'volume': 0.8,
        'positionMs': 1000,
        'track': {'id': 't1', 'title': 'Dönülmez Akşamın Ufkundayız', 'url': '/uploads/x.mp3', 'durationMs': 200000},
      };

  Future<void> wait(WidgetTester t, int ms) async {
    for (var i = 0; i < ms ~/ 50; i++) {
      await t.pump(const Duration(milliseconds: 50));
      await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 1)));
    }
  }

  testWidgets('roket ve müzik kutusu', (t) async {
    if (!shotsOn) return;
    api(type: 'audio', standing: {'rank': 2}, host: true);
    await roomShot(t, 'roket_muzik_panel', host: true, then: () async {
      playMusic();
      await wait(t, 1200);
    });
    api(type: 'audio', standing: {'rank': 2}, host: true);
    await roomShot(t, 'roket_muzik_plak', host: true, then: () async {
      playMusic();
      await wait(t, 300);
      await t.tap(find.byTooltip('Küçült').last);
      await wait(t, 600);
      // Plak roketin üstüne bırakılır.
      await t.dragFrom(t.getCenter(find.byType(DjDisc)), t.getCenter(find.byType(RoomRocketDock)) - t.getCenter(find.byType(DjDisc)));
      await wait(t, 600);
    });
  });

  testWidgets('canlı yayın: roket, konuk pencereleri ve yayıncının araçları', (t) async {
    if (!shotsOn) return;
    api(type: 'video', layout: 'live', seats: 4, standing: {'rank': null}, family: false, host: true, guests: 3);
    await roomShot(t, 'roket_canli', host: true, then: () => wait(t, 1200));
    api(type: 'video', layout: 'live', seats: 4, standing: {'rank': null}, family: false, host: true, guests: 3);
    await roomShot(t, 'araclar_canli', host: true, then: () async {
      await t.tap(find.byTooltip('Oda araçları'));
      await wait(t, 600);
    });
    api(type: 'audio', standing: {'rank': null}, host: true);
    await roomShot(t, 'araclar_sesli', host: true, then: () async {
      await t.tap(find.byTooltip('Oda araçları'));
      await wait(t, 600);
    });
  });

  testWidgets('hediyenin, uçan yazının ve şanslı çantanın yeri', (t) async {
    if (!shotsOn || _gifts.isEmpty) return;
    Future<void> fx(String name, {required String type, String layout = 'grid', String? gift, bool lines = false}) async {
      api(type: type, layout: layout, seats: type == 'video' ? 4 : 8, standing: {'rank': null}, family: false, guests: type == 'video' ? 1 : 5);
      final files = FakeFx(t);
      await roomShot(t, name, then: () async {
        final at = DateTime.now().toIso8601String();
        if (gift != null) {
          final url = Api.absoluteUrl('/media/$gift.svga')!;
          files.file(url, File('$_gifts/$gift.svga').readAsBytesSync());
          SocketService.instance.emitLocal({
            'type': 'room_gift',
            'roomId': 'r1',
            'quantity': 1,
            'combo': 1,
            'gift': {'id': gift, 'name': gift == 'buyuk' ? 'Aslan' : 'Kartal', 'animationUrl': url, 'animationFormat': 'svga'},
            'sender': people[4],
            'receivers': [
              {'user': people[0], 'quantity': 1},
            ],
          });
        }
        if (lines) {
          SocketService.instance.emitLocal({'type': 'room_message', 'roomId': 'r1', 'id': 'f1', 'user': people[1], 'text': 'Yayın harika, herkese iyi akşamlar!', 'createdAt': at, 'fly': true});
          SocketService.instance.emitLocal({'type': 'lucky_bag_claimed', 'roomId': 'r1', 'bagId': 'b1', 'user': people[2], 'amount': '250', 'claimed': 1});
        }
        await wait(t, lines ? 1700 : 2600);
      });
      SvgaMovie.purgeIdle(); // oynayan hediye kısa süre bellekte bekletilir
    }

    await fx('yer_sesli_buyuk', type: 'audio', gift: 'buyuk');
    await fx('yer_sesli_kucuk', type: 'audio', gift: 'kucuk');
    await fx('yer_canli_kucuk', type: 'video', layout: 'live', gift: 'kucuk');
    await fx('yer_sesli_yazi', type: 'audio', lines: true);
  });

  testWidgets('oda bilgisi: GIF kapak', (t) async {
    if (!shotsOn) return;
    for (final (name, right) in [('oda_bilgi_gif', true), ('oda_bilgi_sade', false)]) {
      api(type: 'audio', standing: {'rank': 2, 'title': 'king'}, host: true, gifRight: right);
      await roomShot(t, name, host: true, then: () async {
        await t.tap(find.text('Kral Sofrası').first);
        for (var i = 0; i < 14; i++) {
          await t.pump(const Duration(milliseconds: 50));
          await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 1)));
        }
      });
    }
  });

  testWidgets('açılır profil penceresi', (t) async {
    if (!shotsOn) return;
    Future<void> open(String? name) async {
      name == null ? await t.tapAt(const Offset(132, 123)) : await t.tap(find.text(name).first); // 2. koltuk
      await wait(t, 1200);
    }

    // İzleyici oda sahibine bakar; oda sahibi konuğa bakar (yönetim düğmeleriyle); aynısı en küçük telefonda.
    api(type: 'audio', standing: {'rank': null});
    await roomShot(t, 'profil_izleyici', then: () => open('Emre'));
    api(type: 'audio', standing: {'rank': null}, host: true);
    await roomShot(t, 'profil_yonetici', host: true, then: () => open('Zeynep'));
    api(type: 'audio', standing: {'rank': null}, host: true);
    await roomShot(t, 'profil_kucuk', host: true, w: 320, h: 568, then: () => open('Zeynep'));
    // Mağazadan takılı profil kartı arka planı.
    api(type: 'audio', standing: {'rank': null});
    await roomShot(t, 'profil_kartli', then: () => open('Melisa'));
    // Gizli kullanıcı: profil ve ilişkiler yok, yalnız kimliği ve düğmeler.
    api(type: 'audio', standing: {'rank': null}, host: true, secret: true);
    await roomShot(t, 'profil_gizli', host: true, then: () => open(null));
  });
}
