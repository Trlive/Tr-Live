import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/services/music_level.dart';

// Oda müziği düzey ve ses yolu kuralları (lib/services/music_level.dart).
//
// ÜRÜN KARARI: konuşma müziği kısmaz. Eskiden biri konuştukça müzik 0,5 (≈ -6 dB) ile kısılıyordu; kaldırıldı.
// Bu dosyadaki "konuşma kısması yok" testleri o kararın geri dönmesini engeller.
void main() {
  double lv({bool silenced = false, double user = 1, double room = 1, double gain = 1}) =>
      MusicLevel.level(silenced: silenced, user: user, room: room, gain: gain);

  test('susturma (kullanıcı/oda/arama/telefon sesi en altta) her şeyi ezer', () {
    expect(lv(silenced: true), 0);
  });

  test('çarpanlar: yalnız kullanıcı × oda × parça kazancı', () {
    expect(lv(), 1);
    expect(lv(user: 0.5, room: 0.5), closeTo(0.25, 1e-9));
    expect(lv(gain: 0.63), closeTo(0.63, 1e-9));
  });

  test('aralık dışı girdiler 0..1 dışına taşmaz', () {
    expect(lv(user: 2, room: 3), 1);
    expect(lv(user: -1), 0);
  });

  test('parça kazancı: ölçülmemiş -4 dB; ölçülen yalnız kısar, -20 dB altına inmez', () {
    expect(MusicLevel.trackGain(null, measured: true), MusicLevel.unmeasuredGain);
    expect(MusicLevel.trackGain(-6, measured: false), MusicLevel.unmeasuredGain);
    expect(MusicLevel.trackGain(0, measured: true), 1);
    expect(MusicLevel.trackGain(3, measured: true), 1, reason: 'yükseltme yok (bozulma/patlama olmaz)');
    expect(MusicLevel.toDb(MusicLevel.trackGain(-9, measured: true))!, closeTo(-9, 1e-9));
    expect(MusicLevel.toDb(MusicLevel.trackGain(-40, measured: true))!, closeTo(-20, 1e-9));
  });

  group('konuşma müziği kısmaz (otomatik kısma kaldırıldı)', () {
    final svc = File('lib/services/music_service.dart').readAsStringSync();
    final lvl = File('lib/services/music_level.dart').readAsStringSync();
    final room = File('lib/services/room_audio.dart').readAsStringSync();

    test('müzik servisi konuşma bildirimini dinlemez ve düzeye katmaz', () {
      expect(svc.contains('RoomAudio.speaking'), isFalse, reason: 'müzik düzeyi konuşmaya bağlanmamalı');
      expect(svc.contains('musicDuck'), isFalse);
      expect(svc.contains('_rampVolume'), isFalse);
    });

    test('düzey fonksiyonunun konuşma girdisi yok; kısma sabiti kaldırıldı', () {
      expect(RegExp(r'required bool speaking').hasMatch(lvl), isFalse);
      expect(room.contains('musicDuck'), isFalse);
    });

    test('yüksek kayıtlı parça (-9 dB) konuşma olsa da olmasa da aynı düzeyde: -9 dB', () {
      final v = lv(gain: MusicLevel.trackGain(-9, measured: true));
      expect(MusicLevel.toDb(v)!, closeTo(-9, 1e-9));
    });
  });

  group('müzik mikrofon işlemesine girmez', () {
    test('müzik servisi LiveKit/RNNoise/mikrofon zincirine bağlı değil', () {
      final svc = File('lib/services/music_service.dart').readAsStringSync();
      for (final banned in ['livekit_client', 'denoiser.dart', 'audio_profile.dart', 'publishAudioTrack']) {
        expect(svc.contains(banned), isFalse, reason: 'müzik servisi $banned kullanmamalı');
      }
    });

    test('uygulama LiveKit\'e mikrofon dışında ses izi yayınlamaz (müzik izi yok)', () {
      final offenders = <String>[];
      for (final f in Directory('lib').listSync(recursive: true).whereType<File>().where((f) => f.path.endsWith('.dart'))) {
        final s = f.readAsStringSync();
        if (s.contains('publishAudioTrack(') || s.contains('LocalAudioTrack.create(')) offenders.add(f.path);
      }
      expect(offenders, isEmpty, reason: 'müzik ayrı iz olarak gönderilmiyor; yalnız setMicrophoneEnabled kullanılmalı');
    });
  });

  test('müzik her zaman medya yolundan çalar (bayrak yok): öznitelik medya, oturumu izleme kapalı', () {
    final src = File('lib/services/music_service.dart').readAsStringSync();
    expect(src, contains('AndroidAudioUsage.media'));
    expect(src, contains('androidApplyAudioAttributes: false'));
    expect(src, isNot(contains('music_media_path')));
  });
}
