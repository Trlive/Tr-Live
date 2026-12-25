// Oda ekranı + gerçek LiveKit SDK'sı: mikrofon ve kamera ne zaman yayına giriyor, ne zaman kapanıyor.
// Sunucu ve telefon taklittir (support/fake_livekit.dart); gerçek cihaz testinin yerini tutmaz.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/screens/room_screen.dart';
import 'package:tr_live/services/room_audio.dart';
import 'package:tr_live/services/session.dart';
import 'package:tr_live/services/socket_service.dart';
import 'support/fake_livekit.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late FakeSfu sfu;
  late FakePhone phone;

  Future<void> run(WidgetTester t, int ms) async {
    for (var i = 0; i < ms ~/ 50; i++) {
      await t.pump(const Duration(milliseconds: 50));
      await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 1)));
    }
  }

  void life(List<AppLifecycleState> states) => states.forEach(TestWidgetsFlutterBinding.instance.handleAppLifecycleStateChanged);
  void background() => life([AppLifecycleState.inactive, AppLifecycleState.hidden, AppLifecycleState.paused]);
  void foreground() => life([AppLifecycleState.hidden, AppLifecycleState.inactive, AppLifecycleState.resumed]);

  /// Odayı açar, [body]'yi çalıştırır, odadan çıkar. Sonda açık kamera / mikrofon kalmamalı.
  void roomTest(String name, FakeRoomApi api, {bool canPublish = true, bool denied = false, required Future<void> Function(WidgetTester t) body}) {
    testWidgets(name, (t) async {
      // Deneme yazı tipi geniş olduğu için çıkan taşma hataları bu testin konusu değil.
      final onError = FlutterError.onError;
      FlutterError.onError = (d) => '${d.exception}'.contains('overflowed') ? null : onError?.call(d);
      try {
        t.view.physicalSize = const Size(1080, 2340);
        t.view.devicePixelRatio = 3;
        addTearDown(t.view.reset);
        SharedPreferences.setMockInitialValues({'asked_notification': true});
        Session.me.value = {'id': 'u1', 'displayName': 'Ben', 'coins': '100', 'silver': '0'};
        sfu = FakeSfu(canPublish: canPublish);
        phone = FakePhone()
          ..denied = denied
          ..install();
        api.install();
        RoomAudio.debugReset();
        newLiveKitRoom = sfu.room;
        life([AppLifecycleState.resumed]);
        await t.pumpWidget(const MaterialApp(home: RoomScreen(roomId: 'r1')));
        await run(t, 3000);
        await body(t);
        await t.pumpWidget(const SizedBox());
        await run(t, 15000);
        expect(phone.open, isEmpty, reason: 'odadan çıkınca kamera ve mikrofon bırakılır');
      } finally {
        FlutterError.onError = onError;
        Session.me.value = null;
      }
    });
  }

  void seat(FakeRoomApi api, int? index) {
    api.seat = index;
    SocketService.instance.emitLocal({'type': 'room_seat_changed', 'roomId': 'r1', 'userId': 'u1', 'seatIndex': index, 'microphone': index != null});
  }

  for (final late in [300, 5000]) {
    final api = FakeRoomApi();
    roomTest('koltuğa oturunca: yayın izni $late ms sonra gelse de mikrofon kendiliğinden açılır', api, canPublish: false, body: (t) async {
      expect(sfu.rooms.length, 1);
      expect(phone.asked, isEmpty, reason: 'dinleyicinin mikrofonu açılmaz');
      seat(api, 2);
      final shown = <String>{};
      for (var i = 0; i < late ~/ 100; i++) {
        await run(t, 100);
        shown.addAll(t.widgetList<Text>(find.byType(Text)).map((w) => w.data ?? ''));
      }
      expect(sfu.micLive, isFalse);
      expect(shown.where((s) => s.contains('iznini kontrol')), isEmpty, reason: 'telefon izni açık: kullanıcı ayarlara yollanmaz');
      expect(shown.contains('Mikrofon henüz açılamadı. Bağlantı hazır olunca kendiliğinden açılacak.'), late > 3000);
      sfu.allowPublish();
      await run(t, 2000);
      expect(sfu.micLive, isTrue);
      expect(sfu.published, ['AUDIO'], reason: 'tek yayın');
      expect(sfu.rooms.length, lessThanOrEqualTo(2), reason: 'en çok bir kez yeniden bağlanılır');
      seat(api, null);
      await run(t, 1500);
      expect(sfu.micLive, isFalse);
      expect(phone.open, isEmpty, reason: 'koltuktan inince mikrofon bırakılır');
    });
  }

  roomTest('mikrofon izni kapalı: "Ayarları aç" bir kez sorulur; izin verilip dönülünce mikrofon yayına girer', FakeRoomApi(seat: 0), denied: true, body: (t) async {
    expect((sfu.micLive, find.text('Ayarları aç').evaluate().length), (false, 1));
    await t.tap(find.text('Ayarları aç'));
    await run(t, 500);
    expect(phone.settingsOpened, 1);
    // İzin verilmeden dönülürse Android yeniden zorlanmaz (her deneme uygulamayı arkaya atıp öne getiriyordu).
    background();
    foreground();
    await run(t, 3000);
    expect((phone.asked.length, find.text('Ayarları aç').evaluate().length), (1, 0));
    background();
    phone.denied = false;
    foreground();
    await run(t, 3000);
    expect(sfu.micLive, isTrue);
    expect(sfu.published, ['AUDIO']);
  });

  roomTest('görüntülü oda: arka plana geçince kamera kapanır, mikrofon sürer; dönünce kamera açılır', FakeRoomApi(type: 'video', layout: 'live', seat: 0), body: (t) async {
    expect((sfu.micLive, sfu.camLive), (true, true));
    background();
    await run(t, 3000);
    expect((sfu.micLive, sfu.camLive), (true, false));
    expect(phone.open.where((x) => x.startsWith('cam')), isEmpty, reason: 'kamera ışığı arka planda yanmaz');
    foreground();
    await run(t, 3000);
    expect((sfu.micLive, sfu.camLive), (true, true));
    expect(phone.open.length, 2, reason: 'bir kamera, bir mikrofon');
  });

  roomTest('internet kopukken odadan çıkılırsa kamera beklemeden kapanır', FakeRoomApi(type: 'video', layout: 'live', seat: 0), body: (t) async {
    expect(phone.open.where((x) => x.startsWith('cam')), hasLength(1));
    sfu.dead = true;
    await t.pumpWidget(const SizedBox());
    await run(t, 500);
    expect(phone.open.where((x) => x.startsWith('cam')), isEmpty, reason: 'ses sunucusunun yanıtı 10 sn beklenmez');
  });
}
