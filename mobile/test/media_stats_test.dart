import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart' as rtc;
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

  group('yükleme ses RTT/kayıp: remote-inbound-rtp (SDK outbound-rtp\'den okuyamıyordu)', () {
    rtc.StatsReport r(String id, String type, Map<String, dynamic> v) => rtc.StatsReport(id, type, 0, v);

    test('ses remote-inbound-rtp ve gönderilen paket okunur; video raporu karışmaz', () {
      final a = RemoteInboundAudio.parse([
        r('o1', 'outbound-rtp', {'kind': 'audio', 'packetsSent': 1000}),
        r('ri-v', 'remote-inbound-rtp', {'kind': 'video', 'roundTripTime': 0.9, 'packetsLost': 99}),
        r('ri-a', 'remote-inbound-rtp', {'kind': 'audio', 'roundTripTime': 0.12, 'jitter': 0.015, 'packetsLost': 10, 'fractionLost': 0.02}),
      ])!;
      expect(a.roundTripTime, 0.12);
      expect(a.jitter, 0.015);
      expect(a.packetsLost, 10);
      expect(a.packetsSent, 1000);
    });

    test('rapor yoksa null', () {
      expect(RemoteInboundAudio.parse([r('o1', 'outbound-rtp', {'kind': 'audio', 'packetsSent': 5})]), isNull);
    });

    test('kayıp yüzdesi sayaç farkından; fark yoksa son RTCP oranından', () {
      const prev = RemoteInboundAudio(packetsLost: 10, packetsSent: 1000);
      const cur = RemoteInboundAudio(packetsLost: 30, packetsSent: 1400, fractionLost: 0.5);
      expect(cur.lossPctSince(prev), closeTo(5.0, 1e-9));
      expect(cur.lossPctSince(null), closeTo(50.0, 1e-9));
      const same = RemoteInboundAudio(packetsLost: 10, packetsSent: 1000, fractionLost: 0.01);
      expect(same.lossPctSince(prev), closeTo(1.0, 1e-9));
      const backwards = RemoteInboundAudio(packetsLost: 5, packetsSent: 1200);
      expect(backwards.lossPctSince(prev), 0.0);
    });
  });

  group('alınan seste duyulur kesilme (gizleme) yüzdesi', () {
    test('sessizlik gizlemesi (DTX) sayılmaz; 48 kHz örnek tabanı', () {
      // 2 sn'de 96000 örnek; 4800 gizlenmiş, bunların 2400'ü sessizlik → %2,5
      final p = MediaStats.concealPct(
          prevConcealed: 1000, prevSilent: 500, prevDurationSec: 10, concealed: 5800, silent: 2900, durationSec: 12);
      expect(p, closeTo(2.5, 1e-9));
    });
    test('ilk ölçümde ya da süre ilerlemediyse null; sayaç geri giderse 0', () {
      expect(MediaStats.concealPct(concealed: 10, durationSec: 1), isNull);
      expect(MediaStats.concealPct(prevConcealed: 0, prevDurationSec: 5, concealed: 10, durationSec: 5), isNull);
      expect(MediaStats.concealPct(prevConcealed: 100, prevDurationSec: 5, concealed: 50, durationSec: 6), 0.0);
    });
  });

  group('sağlık: bağlantı durumu ve ses kesilmesi', () {
    test('yeniden bağlanırken ya da bağlantı kayıpken zayıf', () {
      final a = MediaStatsSnapshot(reconnecting: true, updatedAt: DateTime(2026));
      final b = MediaStatsSnapshot(connectionQuality: 'lost', updatedAt: DateTime(2026));
      expect(a.health, MediaHealth.poor);
      expect(b.health, MediaHealth.poor);
    });
    test('ses kesilmesi %3+ orta, %8+ zayıf', () {
      expect(MediaStatsSnapshot(audioDownConcealPct: 1, updatedAt: DateTime(2026)).health, MediaHealth.good);
      expect(MediaStatsSnapshot(audioDownConcealPct: 4, updatedAt: DateTime(2026)).health, MediaHealth.fair);
      expect(MediaStatsSnapshot(audioDownConcealPct: 9, updatedAt: DateTime(2026)).health, MediaHealth.poor);
    });
    test('özet kesilme ve bağlantı bilgisini içerir', () {
      final s = MediaStatsSnapshot(
          remoteTrackCount: 2, downBitrate: 40000, audioDownConcealPct: 1.5, connectionQuality: 'good', updatedAt: DateTime(2026));
      expect(s.summary, contains('kesilme 1.5%'));
      expect(s.summary, contains('bağlantı good'));
    });
  });

  group('oturum kaydı', () {
    test('sorunsuz oturum kaydedilmez; 3 zayıf ölçüm ya da yeniden bağlanma kaydedilir', () {
      final ok = MediaSession();
      for (var i = 0; i < 50; i++) {
        ok.add(snap(audioUpRttMs: 80, audioUpLossPct: 0.2));
      }
      expect(ok.troubled, isFalse);
      final bad = MediaSession();
      for (var i = 0; i < 3; i++) {
        bad.add(snap(audioUpLossPct: 12));
      }
      expect(bad.troubled, isTrue);
      expect(bad.summary, contains('zayıf 3'));
      expect(bad.summary, contains('kayıp yük %12.0'));
      final rc = MediaSession()..reconnects = 1;
      expect(rc.troubled, isTrue);
    });
    test('RTT yüzdelikleri ve sabit bellek (en çok 450 örnek)', () {
      final s = MediaSession();
      for (var i = 1; i <= 1000; i++) {
        s.add(snap(audioUpRttMs: i % 100 + 1));
      }
      expect(s.samples, 1000);
      expect(s.rttP50, inInclusiveRange(45, 56));
      expect(s.rttP95, inInclusiveRange(90, 100));
      expect(s.summary, contains('RTT p50'));
    });
    test('özet yalnız sayılardan oluşur (kişisel veri / ses içeriği yok)', () {
      final s = MediaSession()..add(snap(audioUpLossPct: 9));
      expect(s.summary, matches(RegExp(r'^[0-9a-zçğıöşüA-Z ·()%.,—\-]+$')));
    });
  });
}
