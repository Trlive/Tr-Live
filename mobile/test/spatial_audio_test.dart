import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/hybrid/feature_flags/feature_flags.dart';
import 'package:tr_live/services/spatial_audio.dart';
import 'package:tr_live/widgets/room_pk.dart' show kPkSeatOrder;
import 'package:tr_live/widgets/seat_picker.dart';
import 'package:trlive_voice/trlive_voice.dart';

/// 3D uzamsal ses: koltuk geometrisi (düzenler değişmeden okunur), yön/mesafe, sunucu bayrağı + kullanıcı anahtarı
/// kapısı, yerel tarafa yalnız değişiklik gönderimi ve odadan çıkışta WebRTC çıkışına dönüş.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  SharedPreferences.setMockInitialValues({});

  group('geometri', () {
    test('her koltuk düzeninde (2, 5, 8, 9, 12, 15, 20, doğum günü) her koltuğun ayrı bir konumu var', () {
      for (final n in const [2, 5, 8, 9, 12, 15, 20]) {
        final pos = SpatialAudio.seatPositions(n);
        expect(pos.keys.toSet(), {for (var i = 0; i < n; i++) i}, reason: '$n koltuk');
        expect(pos.values.toSet().length, n, reason: '$n koltuk: üst üste konum yok');
        for (final p in pos.values) {
          expect(p.$1.abs(), lessThanOrEqualTo(SpatialAudio.stageWidthM / 2));
          expect(p.$2, greaterThanOrEqualTo(0));
        }
        // Düzen tablosuyla birebir: satır satır, soldan sağa.
        final spec = seatLayoutFor(n);
        expect(pos[0]!.$1, closeTo((spec.rows.first.xs.first - 0.5) * SpatialAudio.stageWidthM, 1e-9));
      }
      final b = SpatialAudio.seatPositions(kBirthdaySeats, skin: kBirthdaySkin);
      expect(b.length, kBirthdaySeats);
      expect(b[kBirthdaySeat]!.$1, closeTo(0, 1e-9), reason: 'doğum günü koltuğu ortada');
    });

    test('PK sahnesi: ekran sırası koltuk numarasına özel sırayla eşlenir', () {
      final plain = SpatialAudio.seatPositions(9);
      final pk = SpatialAudio.seatPositions(9, seatOrder: kPkSeatOrder);
      expect(pk.length, 9);
      for (var pos = 0; pos < kPkSeatOrder.length; pos++) {
        expect(pk[kPkSeatOrder[pos]], plain[pos]);
      }
    });

    test('yön: ön 0°, sağ +90°, sol -90°, arka 180°; motor mesafesi >= 1 m (yükseltme yok)', () {
      const me = (0.0, 0.0);
      expect(SpatialAudio.direction(me, (0.0, -2.0)).$1, closeTo(0, 1e-9));
      expect(SpatialAudio.direction(me, (1.0, 0.0)).$1, closeTo(90, 1e-9));
      expect(SpatialAudio.direction(me, (-1.0, 0.0)).$1, closeTo(-90, 1e-9));
      expect(SpatialAudio.direction(me, (0.0, 1.0)).$1.abs(), closeTo(180, 1e-9));
      expect(SpatialAudio.direction(me, me), (0.0, 1.0));
      final near = SpatialAudio.direction(me, (0.1, 0.0)).$2;
      final far = SpatialAudio.direction(me, (0.0, -3.0)).$2;
      expect(near, greaterThanOrEqualTo(1.0));
      expect(far, greaterThan(near));
    });

    test('izleyici (koltukta değil): tüm konuşmacılar önde; koltuktaki dinleyici: yandaki sağda/solda, alt sıra arkada', () {
      const remotes = [
        SpatialRemote(trackId: 'a', identity: 'u0'),
        SpatialRemote(trackId: 'b', identity: 'u4'),
        SpatialRemote(trackId: 'c', identity: 'u14'),
      ];
      const seatOf = {'u0': 0, 'u4': 4, 'u14': 14, 'me': 2};
      final audience = SpatialAudio.sourcesFor(const SpatialScene(seatCount: 15, seatOf: seatOf, remotes: remotes));
      expect(audience.length, 3);
      for (final s in audience) {
        expect(s.azimuth.abs(), lessThan(90), reason: '$s');
      }
      expect(audience[0].azimuth, lessThan(0), reason: 'sol üst koltuk solda');
      expect(audience[1].azimuth, greaterThan(0), reason: 'sağ üst koltuk sağda');

      final seated = SpatialAudio.sourcesFor(const SpatialScene(seatCount: 15, seatOf: seatOf, mySeat: 2, remotes: remotes));
      expect(seated[0].azimuth, closeTo(-90, 0.1), reason: 'aynı sırada solda');
      expect(seated[1].azimuth, closeTo(90, 0.1), reason: 'aynı sırada sağda');
      expect(seated[2].azimuth.abs(), greaterThan(90), reason: 'alt sıra arkada');
    });

    test('koltuğu bilinmeyen konuşmacı sahnenin önünde; duyulurluk aynen taşınır', () {
      final s = SpatialAudio.sourcesFor(const SpatialScene(
        seatCount: 8,
        seatOf: {},
        remotes: [SpatialRemote(trackId: 'x', identity: 'nobody', audible: false)],
      ));
      expect(s.single.trackId, 'x');
      expect(s.single.azimuth.abs(), lessThan(90));
      expect(s.single.audible, isFalse);
    });
  });

  group('çalışma anı', () {
    const ch = MethodChannel('test/trlive_voice_spatial');
    final calls = <MethodCall>[];
    var scene = const SpatialScene(seatCount: 8, seatOf: {'u1': 1}, remotes: [SpatialRemote(trackId: 't1', identity: 'u1')]);
    var inCall = false;

    Future<void> settle() async {
      for (var i = 0; i < 8; i++) {
        await Future<void>.delayed(Duration.zero);
      }
    }

    setUpAll(() {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(ch, (c) async {
        calls.add(c);
        return {'ok': true, 'enabled': (c.arguments as Map)['enabled'], 'engaged': false, 'route': 'speaker', 'reason': 'route'};
      });
      SpatialAudio.channel = MethodChannelVoiceEngine(ch);
    });

    tearDownAll(() {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(ch, null);
      Flags.applyConfig({'flags': <String, bool>{}});
    });

    test('bayrak kapalıyken kullanıcı açsa da yerel tarafa hiç istek gitmez; anahtar varsayılan kapalı', () async {
      await SpatialAudio.load();
      expect(SpatialAudio.userOn.value, isFalse);
      Flags.applyConfig({'flags': <String, bool>{}});
      SpatialAudio.bind(() => inCall ? null : scene);
      await SpatialAudio.setUserOn(true);
      await settle();
      expect(SpatialAudio.available, isFalse);
      expect(calls, isEmpty);
      await SpatialAudio.unbind();
      await settle();
      expect(calls, isEmpty);
    });

    test('bayrak + anahtar: sahne bir kez gönderilir, değişmeyen sahne yeniden gönderilmez, değişen gönderilir', () async {
      calls.clear();
      Flags.applyConfig({'flags': {SpatialAudio.flag: true}});
      SpatialAudio.bind(() => inCall ? null : scene);
      await settle();
      expect(calls.length, 1);
      expect(calls.single.method, 'spatialSet');
      final args = calls.single.arguments as Map;
      expect(args['enabled'], isTrue);
      expect((args['sources'] as List).single['track'], 't1');

      SpatialAudio.poke();
      await settle();
      expect(calls.length, 1, reason: 'aynı sahne');

      scene = const SpatialScene(seatCount: 8, seatOf: {'u1': 5}, remotes: [SpatialRemote(trackId: 't1', identity: 'u1')]);
      SpatialAudio.poke();
      await settle();
      expect(calls.length, 2, reason: 'koltuk değişti');

      inCall = true; // telefon araması: uzamsal ses kapanır
      SpatialAudio.poke();
      await settle();
      expect(calls.length, 3);
      expect((calls.last.arguments as Map)['enabled'], isFalse);
      expect((calls.last.arguments as Map)['sources'], isEmpty);

      inCall = false;
      SpatialAudio.poke();
      await settle();
      expect((calls.last.arguments as Map)['enabled'], isTrue);

      await SpatialAudio.setUserOn(false); // kullanıcı kapattı
      await settle();
      expect((calls.last.arguments as Map)['enabled'], isFalse);

      await SpatialAudio.setUserOn(true);
      await settle();
      expect((calls.last.arguments as Map)['enabled'], isTrue);

      final n = calls.length;
      await SpatialAudio.unbind(); // odadan çıkış: WebRTC'nin kendi çıkışına dönülür
      await settle();
      expect(calls.length, n + 1);
      expect((calls.last.arguments as Map)['enabled'], isFalse);
      await SpatialAudio.setUserOn(false);
    });
  });
}
