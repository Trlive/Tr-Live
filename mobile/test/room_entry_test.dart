// Odaya giriş tek istekle (denetim M-06): bilgiler ekrana gelir, eski uçlara gereksiz istek gitmez; sunucu bu isteği bilmiyorsa ya da
// bir parçayı veremediyse oda eskisi gibi açılır.
import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/features/live_rooms/domain/room_entry.dart';
import 'package:tr_live/screens/room_screen.dart';
import 'package:tr_live/services/room_audio.dart';
import 'package:tr_live/services/session.dart';
import 'package:tr_live/services/socket_service.dart';
import 'package:tr_live/widgets/room_rocket.dart';
import 'support/fake_livekit.dart';
import 'support/secure_root.dart';

/// Giriş bilgilerinin eski, tek tek uçları.
const _old = ['/members', '/messages', '/scoreboard', '/pk', '/room-pk', '/lucky-bags', '/mic/queue', '/music', '/rocket', '/game', '/favorite', '/api/app/config', '/api/activities/access'];

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  Future<void> run(WidgetTester t, int ms) async {
    for (var i = 0; i < ms ~/ 50; i++) {
      await t.pump(const Duration(milliseconds: 50));
      await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 1)));
    }
  }

  void roomTest(String name, FakeRoomApi api, {Future<void> Function(WidgetTester t)? during, required Future<void> Function(WidgetTester t) body}) {
    testWidgets(name, (t) async {
      final onError = FlutterError.onError;
      FlutterError.onError = (d) => '${d.exception}'.contains('overflowed') ? null : onError?.call(d); // deneme yazı tipi geniş
      try {
        t.view.physicalSize = const Size(1080, 2340);
        t.view.devicePixelRatio = 3;
        addTearDown(t.view.reset);
        SharedPreferences.setMockInitialValues({'asked_notification': true});
        Session.me.value = {'id': 'u1', 'displayName': 'Ben', 'coins': '100', 'silver': '0'};
        FakePhone().install();
        api.install();
        RoomAudio.debugReset();
        newLiveKitRoom = FakeSfu().room;
        await t.pumpWidget(MaterialApp(builder: secureAssetsBuilder, home: const RoomScreen(roomId: 'r1')));
        if (during != null) await during(t);
        await run(t, 3500);
        await body(t);
        await t.pumpWidget(const SizedBox());
        await run(t, 15000);
      } finally {
        FlutterError.onError = onError;
        Session.me.value = null;
      }
    });
  }

  List<String> olds(FakeRoomApi api) => [for (final p in api.reads) if (_old.any(p.endsWith)) p];
  void shown() {
    expect(find.text('Konuk 1'), findsWidgets, reason: 'koltuktaki kişi');
    expect(find.byType(RocketDockView), findsOneWidget, reason: 'roket');
  }

  final one = FakeRoomApi(others: 3, rocket: true);
  roomTest('tek istek yeter: kişiler, sohbet ve roket gelir; eski uçlara istek gitmez', one, body: (t) async {
    shown();
    expect(find.textContaining('Merhaba oda', findRichText: true), findsWidgets);
    expect(one.reads.where((p) => p.endsWith('/entry')), hasLength(1));
    expect(olds(one), isEmpty);
  });

  for (final code in [404, 403, 429, 500]) {
    final api = FakeRoomApi(others: 3, rocket: true, entry: code);
    roomTest('giriş ucu $code verirse oda eski uçlarla açılır', api, body: (t) async {
      shown();
      for (final p in _old) {
        expect(api.reads.any((x) => x.endsWith(p)), isTrue, reason: p);
      }
    });
  }

  final part = FakeRoomApi(others: 1, rocket: true, entryBroken: {'rocket', 'scoreboard', 'music', 'game'});
  roomTest('sunucunun alamadığı parçalar (ve yalnız onlar) ayrıca istenir', part, body: (t) async {
    shown();
    expect(olds(part).map((p) => p.split('/').last).toSet(), {'rocket', 'scoreboard', 'music', 'game'});
  });

  final bad = FakeRoomApi(others: 1, rocket: true, entryBroken: {'members'});
  roomTest('kişi listesi olmayan yanıt kullanılmaz', bad, body: (t) async {
    shown();
    expect(bad.reads.any((p) => p.endsWith('/members')), isTrue);
  });

  final late = FakeRoomApi(others: 1, rocket: true, entryDelay: const Duration(milliseconds: 800));
  roomTest('yanıt beklenirken gelen olay eski bilgiyle ezilmez', late, during: (t) async {
    await run(t, 300);
    SocketService.instance.emitLocal({'type': 'room_mic_queue', 'roomId': 'r1', 'queue': ['u1']});
    SocketService.instance.emitLocal({'type': 'room_member_joined', 'roomId': 'r1', 'user': {'id': 'u1', 'displayName': 'Ben'}}); // kendi girişim
  }, body: (t) async {
    shown();
    expect(olds(late), ['/api/rooms/r1/mic/queue']);
  });

  test('RoomEntry: olay → bayatlayan parça', () {
    final data = {
      'members': {'members': []}, 'messages': [], //
      for (final k in ['scoreboard', 'pk', 'roomPk', 'luckyBags', 'micQueue', 'music', 'rocket', 'game', 'standing', 'config']) k: {'k': k},
    };
    Set<String> stale(String event) {
      final e = RoomEntry.of(data, [event])!;
      return {if (e.membersStale) 'members', for (final k in data.keys.skip(2)) if (e.part(k) == null) k};
    }

    const expected = {
      'room_scoreboard': 'scoreboard', 'scoreboard_session': 'scoreboard', 'pk_state': 'pk', 'room_pk_state': 'roomPk', 'lucky_bag_new': 'luckyBags', 'lucky_bag_claimed': 'luckyBags',
      'room_mic_queue': 'micQueue', 'room_music_state': 'music', 'room_rocket': 'rocket', 'room_rocket_boom': 'rocket', 'room_tek_state': 'game', 'room_game_state': 'game', 'room_host_rank': 'standing',
      'room_member_joined': 'members', 'room_member_left': 'members', 'room_seat_changed': 'members', 'room_role_changed': 'members', 'room_member_updated': 'members', //
    };
    expected.forEach((event, part) => expect(stale(event), {part}, reason: event));
    for (final event in ['room_message', 'pk_tick', 'room_pk_tick', 'connected', 'room_subscribed']) {
      expect(stale(event), isEmpty, reason: event);
    }
    expect(RoomEntry.of({}, []), isNull);
    expect(RoomEntry.of({'members': {'members': []}}, []), isNull);
  });
}
