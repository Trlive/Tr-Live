import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/services/media_stats.dart';

MediaStatsSnapshot snap({
  double? audioUpLossPct,
  double? videoUpLossPct,
  double? downLossPct,
  num? audioUpRttMs,
  String? videoUpLimitation,
  num? audioUpBitrate,
  num? videoUpBitrate,
  int? videoUpWidth,
  int? videoUpHeight,
  num? videoUpFps,
  num? downBitrate,
  int remoteTrackCount = 0,
}) =>
    MediaStatsSnapshot(
      audioUpLossPct: audioUpLossPct,
      videoUpLossPct: videoUpLossPct,
      downLossPct: downLossPct,
      audioUpRttMs: audioUpRttMs,
      videoUpLimitation: videoUpLimitation,
      audioUpBitrate: audioUpBitrate,
      videoUpBitrate: videoUpBitrate,
      videoUpWidth: videoUpWidth,
      videoUpHeight: videoUpHeight,
      videoUpFps: videoUpFps,
      downBitrate: downBitrate,
      remoteTrackCount: remoteTrackCount,
      updatedAt: DateTime(2026),
    );

void main() {
  test('sağlık: her şey düşükken iyi', () {
    expect(snap(audioUpLossPct: 0.5, audioUpRttMs: 80).health, MediaHealth.good);
  });

  test('sağlık: orta düzey kayıp ya da kalite kısıtı → orta', () {
    expect(snap(audioUpLossPct: 4).health, MediaHealth.fair);
    expect(snap(videoUpLimitation: 'bandwidth').health, MediaHealth.fair);
    expect(snap(audioUpRttMs: 300).health, MediaHealth.fair);
  });

  test('sağlık: yüksek kayıp ya da çok yüksek RTT → zayıf', () {
    expect(snap(audioUpLossPct: 10).health, MediaHealth.poor);
    expect(snap(downLossPct: 9).health, MediaHealth.poor);
    expect(snap(audioUpRttMs: 500).health, MediaHealth.poor);
  });

  test('sağlık: kalite kısıtı "none" ise iyi sağlığı bozmaz', () {
    expect(snap(audioUpLossPct: 1, videoUpLimitation: 'none').health, MediaHealth.good);
  });

  test('özet: yükleme ses/video ve indirme bilgisini içerir', () {
    final s = snap(
      audioUpBitrate: 64000,
      audioUpRttMs: 120,
      audioUpLossPct: 1.2,
      videoUpBitrate: 2000000,
      videoUpWidth: 1280,
      videoUpHeight: 720,
      videoUpFps: 30,
      downBitrate: 1500000,
      downLossPct: 0.5,
      remoteTrackCount: 2,
    );
    final text = s.summary;
    expect(text, contains('64 kbps'));
    expect(text, contains('1280x720'));
    expect(text, contains('@30fps'));
    expect(text, contains('İndir'));
    expect(text, contains('2 iz'));
  });

  test('özet: uzak iz yoksa indirme bölümü eklenmez', () {
    final s = snap(audioUpBitrate: 48000, remoteTrackCount: 0);
    expect(s.summary, isNot(contains('İndir')));
  });

  test('özet: video kalite kısıtı gösterilir', () {
    final s = snap(videoUpBitrate: 1300000, videoUpLimitation: 'cpu');
    expect(s.summary, contains('kısıt: cpu'));
  });
}
