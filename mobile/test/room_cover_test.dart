// Hareketli oda profili (2.200.0): hakkı olan (WIP 10–11 ya da ödül) oda kapağına kendi GIF'ini koyar; seçenek başkasına hiç görünmez.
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
import 'package:tr_live/services/api.dart';
import 'package:tr_live/services/room_audio.dart';
import 'package:tr_live/services/session.dart';
import 'package:tr_live/services/socket_service.dart';
import 'package:tr_live/widgets/net_image.dart';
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

  Map<String, dynamic> me(bool gif) => {'id': 'u1', 'displayName': 'Ben', 'roomGif': gif ? {'until': null} : null};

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
    if (find.text('GIF seç').evaluate().isNotEmpty) {
      await t.tap(find.text('GIF seç'));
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

  testWidgets('hakkı olan oda sahibi GIF seçer: dosya olduğu gibi gider, yeni fotoğraf ekranda görünür', (t) async {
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
    for (final (owner, right) in [(true, false), (false, true)]) {
      Session.me.value = me(right);
      expect(await pick(t, isOwner: owner, file: gif), isEmpty);
      expect(find.text('GIF seç'), findsNothing);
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

  /// Odayı açar, oda adına dokunur (oda bilgisi penceresi) ve [body] çalışır.
  Future<void> withSheet(WidgetTester t, {required String role, Map<String, dynamic>? right, required Future<void> Function(FakeRoomApi api, Future<void> Function(int ms) run) body}) async {
    final onError = FlutterError.onError;
    FlutterError.onError = (d) => '${d.exception}'.contains('overflowed') ? null : onError?.call(d); // deneme yazı tipi geniş
    try {
      t.view.physicalSize = const Size(1080, 2340);
      t.view.devicePixelRatio = 3;
      addTearDown(t.view.reset);
      SharedPreferences.setMockInitialValues({'asked_notification': true});
      Session.me.value = {'id': 'u1', 'displayName': 'Ben', 'coins': '100', 'silver': '0'};
      FakePhone().install();
      final api = FakeRoomApi(others: 1, role: role, roomGif: right)..install();
      RoomAudio.debugReset();
      newLiveKitRoom = FakeSfu().room;
      Future<void> run(int ms) async {
        for (var i = 0; i < ms ~/ 50; i++) {
          await t.pump(const Duration(milliseconds: 50));
          await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 1)));
        }
      }

      await t.pumpWidget(MaterialApp(builder: secureAssetsBuilder, home: const RoomScreen(roomId: 'r1')));
      await run(3500);
      await t.tap(find.text('Oda').first);
      await run(700);
      expect(find.text('Oda Duyurusu'), findsOneWidget);
      await body(api, run);
      await t.pumpWidget(const SizedBox());
      await run(15000);
    } finally {
      FlutterError.onError = onError;
    }
  }

  testWidgets('oda bilgisi: ödül alan oda sahibi "GIF kapak ekle"ye basar, GIF’i kapakta görünür', (t) async {
    final f = File('${dir.path}/kendi.gif')..writeAsBytesSync(gif);
    FilePicker.platform = _Files(f.path);
    await withSheet(t, role: 'owner', right: {'until': '2027-01-09T12:00:00Z'}, body: (api, run) async {
      expect(find.textContaining('09.01.2027'), findsOneWidget);
      await t.tap(find.text('GIF kapak ekle'));
      await run(1500);
      expect(api.sent.map((e) => e.$1), contains('PUT /api/rooms/r1/cover'));
      expect(find.text('Oda Duyurusu'), findsNothing);
      expect(t.widgetList<NetImg>(find.byType(NetImg)).any((w) => w.url.endsWith('/media/benim.gif')), isTrue);
    });
  });

  testWidgets('oda bilgisi: süresiz hakta tarih yazmaz', (t) async {
    await withSheet(t, role: 'owner', right: {'until': null}, body: (api, run) async {
      expect(find.text('GIF kapak ekle'), findsOneWidget);
      expect(find.textContaining('tarihine kadar'), findsNothing);
    });
  });

  for (final (role, who) in const [('owner', 'hakkı olmayan oda sahibi'), ('cohost', 'yardımcı sahip'), ('user', 'odadaki kullanıcı')]) {
    testWidgets('oda bilgisi: $who GIF seçeneğini görmez', (t) async {
      await withSheet(t, role: role, body: (api, run) async {
        expect(find.text('GIF kapak ekle'), findsNothing);
        if (role == 'user') return;
        await t.tap(find.text('Düzenle'));
        await run(700);
        expect(find.text('Bilgileri Düzenle'), findsOneWidget);
        expect(find.textContaining('GIF'), findsNothing);
      });
    });
  }

  testWidgets('GIF konunca ya da hak bitince açık odanın fotoğrafı kendiliğinden değişir', (t) async {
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
