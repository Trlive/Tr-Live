// Gerçek oda ekranının önizlemesi (sesli oda, görüntülü ızgara, canlı yayın): sunucu ve telefon taklittir.
//   flutter test test/visual/room_shots_test.dart --dart-define=SHOTS=<klasör> --dart-define=PHOTOS=<örnek portreler> ...
import 'dart:convert';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/screens/room_screen.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/services/room_audio.dart';
import 'package:tr_live/services/session.dart';
import 'package:tr_live/services/socket_service.dart';
import '../support/fake_livekit.dart';
import 'shot.dart';

const _photos = String.fromEnvironment('PHOTOS');

String _photo(String name) {
  final url = Api.absoluteUrl('/uploads/ornek_$name.webp')!;
  if (_photos.isEmpty) return url;
  final dir = Directory('${Directory.systemTemp.path}/trlive_img')..createSync(recursive: true);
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
    _user('u5', 'Melisa', 'kisi5', {'wipLevel': 8, 'coinLevel': 41, 'giftLevel': 30}),
    _user('u1', 'Ben', 'kisi6', {'coinLevel': 7, 'giftLevel': 2}),
  ];

  void api({required String type, String layout = 'grid', required Map<String, dynamic> standing, bool family = true, int seats = 8}) {
    Api.client = MockClient((r) async {
      http.Response j(Object o) => http.Response.bytes(utf8.encode(jsonEncode(o)), 200, headers: {'content-type': 'application/json; charset=utf-8'});
      final p = r.url.path;
      if (p.endsWith('/livekit-token')) return j({'url': 'ws://ses.example', 'token': 'x'});
      if (p.contains('/hourly/host/')) return j({'endsAt': DateTime.now().add(const Duration(minutes: 25)).toIso8601String(), ...standing});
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
          'me': {'role': 'user'},
        });
      }
      if (p.endsWith('/members')) {
        return j({
          'members': [
            for (final (i, u) in people.indexed)
              {'userId': u['id'], 'role': i == 0 ? 'owner' : 'user', 'seatIndex': i < 5 ? i : null, 'microphone': i < 5, 'user': u},
          ],
          'seats': [],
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

  Future<void> roomShot(WidgetTester t, String name, {double w = 360, double h = 780}) async {
    final onError = FlutterError.onError;
    final overflow = <String>[];
    FlutterError.onError = (d) => '${d.exception}'.contains('overflowed') ? overflow.add('${d.exception}'.split('\n').first) : onError?.call(d);
    try {
      SharedPreferences.setMockInitialValues({'asked_notification': true});
      Session.me.value = {'id': 'u1', 'displayName': 'Ben', 'coins': '100', 'silver': '0'};
      final sfu = FakeSfu(canPublish: false);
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
      });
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
}
