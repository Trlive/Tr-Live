// Hareketli oda profili (2.200.0): WIP 10–11 oda fotoğrafına GIF koyar; ödül Görünüm sayfasında kendi sekmesindedir.
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/screens/room_screen.dart';
import 'package:tr_live/screens/store_screens.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/services/room_audio.dart';
import 'package:tr_live/services/session.dart';
import 'package:tr_live/services/socket_service.dart';
import 'package:tr_live/widgets/net_image.dart';
import 'package:tr_live/widgets/room_card.dart';
import 'package:tr_live/widgets/room_sheets.dart';
import 'support/fake_livekit.dart';
import 'support/secure_root.dart';

class _Files extends FilePicker {
  final String path;
  _Files(this.path);
  @override
  Future<FilePickerResult?> pickFiles({
    String? dialogTitle, String? initialDirectory, FileType type = FileType.any, List<String>? allowedExtensions, Function(FilePickerStatus)? onFileLoading,
    bool allowCompression = true, int compressionQuality = 30, bool allowMultiple = false, bool withData = false, bool withReadStream = false,
    bool lockParentWindow = false, bool readSequential = false,
  }) async => FilePickerResult([PlatformFile(name: 'x.gif', size: 1, path: path)]);
}

void main() {
  final dir = Directory.systemTemp.createTempSync('oda_kapak');
  tearDownAll(() => dir.deleteSync(recursive: true));
  tearDown(() => Session.me.value = null);
  final gif = Uint8List.fromList([...ascii.encode('GIF89a'), 1, 0, 1, 0, 0, 0, 0, 0x3b]);

  Map<String, dynamic> me(bool animated) => {'id': 'u1', 'displayName': 'Ben', 'wip': {'level': animated ? 10 : 9, 'features': {'animatedRoomCover': animated}}};

  /// Oda bilgilerini düzenleme sayfasını açar, fotoğrafa dokunur, [file] hareketli fotoğraf olarak seçilir; sunucuya gidenleri döner.
  Future<List<http.Request>> pick(WidgetTester t, {required bool isOwner, required Uint8List file, String name = 'a.gif'}) async {
    final f = File('${dir.path}/$name')..writeAsBytesSync(file);
    FilePicker.platform = _Files(f.path);
    final sent = <http.Request>[];
    final old = Api.client;
    addTearDown(() => Api.client = old);
    Api.client = MockClient((r) async {
      if (r.method == 'PUT') sent.add(r);
      return http.Response(jsonEncode({'url': '/media/yeni.gif', 'animated': true}), 200, headers: {'content-type': 'application/json'});
    });
    await t.pumpWidget(MaterialApp(home: RoomEditScreen(roomId: 'r1', room: const {'name': 'Oda'}, managers: const [], isOwner: isOwner)));
    await t.tap(find.byIcon(Icons.camera_alt));
    for (var i = 0; i < 8; i++) {
      await t.pump(const Duration(milliseconds: 80));
    }
    if (find.text('Hareketli fotoğraf seç').evaluate().isNotEmpty) {
      await t.tap(find.text('Hareketli fotoğraf seç'));
      for (var i = 0; i < 40; i++) { // dosya gerçek diskten okunur
        await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 5)));
        await t.pump(const Duration(milliseconds: 20));
      }
    }
    return sent;
  }

  Future<void> close(WidgetTester t) async {
    await t.pumpWidget(const SizedBox());
    await t.pump(const Duration(seconds: 6));
  }

  testWidgets('WIP 10 oda sahibi GIF seçer: dosya olduğu gibi gider, yeni fotoğraf ekranda görünür', (t) async {
    Session.me.value = me(true);
    final sent = await pick(t, isOwner: true, file: gif);
    expect(sent, hasLength(1));
    expect(sent.single.url.path, '/api/rooms/r1/cover');
    expect(sent.single.headers['Content-Type'] ?? sent.single.headers['content-type'], 'image/gif');
    expect(sent.single.bodyBytes, gif);
    expect(t.widgetList<NetImg>(find.byType(NetImg)).single.url, endsWith('/media/yeni.gif'));
    await close(t);
  });

  testWidgets('hakkı olmayana ve yardımcı sahibe hareketli seçeneği çıkmaz', (t) async {
    for (final (owner, animated) in [(true, false), (false, true)]) {
      Session.me.value = me(animated);
      expect(await pick(t, isOwner: owner, file: gif), isEmpty);
      expect(find.text('Hareketli fotoğraf seç'), findsNothing);
      await close(t);
    }
  });

  testWidgets('5 MB üstü dosya ve gif olmayan dosya sunucuya gitmez, nedeni yazar', (t) async {
    Session.me.value = me(true);
    expect(await pick(t, isOwner: true, file: Uint8List(5 * 1024 * 1024 + 1)..setAll(0, gif), name: 'buyuk.gif'), isEmpty);
    expect(find.text('Hareketli fotoğraf 5 MB’tan küçük olmalı.'), findsOneWidget);
    await close(t);
    expect(await pick(t, isOwner: true, file: Uint8List.fromList(List.filled(64, 7)), name: 'bozuk.gif'), isEmpty);
    expect(find.text('Hareketli fotoğraf için gif veya animasyonlu webp seçin.'), findsOneWidget);
    await close(t);
  });

  testWidgets('Görünüm: ödül kendi sekmesinde, oda kartında nasıl durduğu görünür; mağazaya yönlendirmez', (t) async {
    t.view.physicalSize = const Size(2600, 2400);
    t.view.devicePixelRatio = 2.6;
    addTearDown(t.view.reset);
    Session.me.value = me(false);
    var items = <Map<String, dynamic>>[
      {'id': 'k', 'itemType': 'room_cover', 'itemName': 'Altın Oda', 'assetUrl': '/media/odul.gif', 'equipped': true, 'itemKey': 'k', 'expiresAt': null},
    ];
    final old = Api.client;
    addTearDown(() => Api.client = old);
    Api.client = MockClient((r) async => http.Response(jsonEncode({'items': items}), 200, headers: {'content-type': 'application/json; charset=utf-8'}));
    Future<void> open() async {
      await t.pumpWidget(MaterialApp(key: UniqueKey(), home: const AppearanceScreen()));
      for (var i = 0; i < 6; i++) {
        await t.pump(const Duration(milliseconds: 60));
      }
      await t.dragUntilVisible(find.text('Hareketli Oda Profili'), find.byType(ListView).first, const Offset(-120, 0));
      await t.ensureVisible(find.text('Hareketli Oda Profili').first);
      await t.pump();
      await t.tap(find.text('Hareketli Oda Profili').first);
      for (var i = 0; i < 6; i++) {
        await t.pump(const Duration(milliseconds: 60));
      }
    }

    await open();
    expect(find.text('Altın Oda'), findsWidgets);
    expect(find.text('Kaldır'), findsOneWidget);
    await t.tap(find.text('Önizleme'));
    for (var i = 0; i < 6; i++) {
      await t.pump(const Duration(milliseconds: 60));
    }
    expect(t.widget<RoomCard>(find.byType(RoomCard).first).room['coverUrl'], endsWith('/media/odul.gif'));
    items = [];
    await open();
    expect(find.textContaining('Ödül olarak verilir'), findsOneWidget);
    expect(find.byType(RoomCard), findsNothing);
    expect(find.text('Mağazaya git'), findsNothing);
    await close(t);
  });

  testWidgets('ödül verilince ya da bitince açık odanın fotoğrafı kendiliğinden değişir', (t) async {
    final onError = FlutterError.onError;
    FlutterError.onError = (d) => '${d.exception}'.contains('overflowed') ? null : onError?.call(d); // deneme yazı tipi geniş
    try {
      t.view.physicalSize = const Size(1080, 2340);
      t.view.devicePixelRatio = 3;
      addTearDown(t.view.reset);
      SharedPreferences.setMockInitialValues({'asked_notification': true});
      Session.me.value = {'id': 'u1', 'displayName': 'Ben', 'coins': '100', 'silver': '0'};
      FakePhone().install();
      FakeRoomApi(others: 1, rocket: true).install();
      RoomAudio.debugReset();
      newLiveKitRoom = FakeSfu().room;
      Future<void> run(int ms) async {
        for (var i = 0; i < ms ~/ 50; i++) {
          await t.pump(const Duration(milliseconds: 50));
          await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 1)));
        }
      }

      bool shows(String url) => t.widgetList<NetImg>(find.byType(NetImg)).any((w) => w.url.endsWith(url));
      await t.pumpWidget(MaterialApp(builder: secureAssetsBuilder, home: const RoomScreen(roomId: 'r1')));
      await run(3500);
      expect(shows('/media/odul.gif'), isFalse);
      SocketService.instance.emitLocal({'type': 'room_cover', 'roomId': 'r1', 'coverUrl': '/media/odul.gif'});
      await run(200);
      expect(shows('/media/odul.gif'), isTrue);
      SocketService.instance.emitLocal({'type': 'room_cover', 'roomId': 'r1', 'coverUrl': null});
      await run(200);
      expect(shows('/media/odul.gif'), isFalse);
      await t.pumpWidget(const SizedBox());
      await run(15000);
    } finally {
      FlutterError.onError = onError;
    }
  });
}
