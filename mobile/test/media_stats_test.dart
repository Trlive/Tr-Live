import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart' as rtc;
import 'package:tr_live/services/media_stats.dart';

MediaStatsSnapshot snap({
  double? audioUpLossPct,
  double? videoUpLossPct,
  double? downLossPct,
  double? audioDownConcealPct,
  num? audioUpRttMs,
  String? videoUpLimitation,
  num? audioUpBitrate,
  num? videoUpBitrate,
  int? videoUpWidth,
  int? videoUpHeight,
  num? videoUpFps,
  num? downBitrate,
  int remoteTrackCount = 0,
  DateTime? at,
}) =>
    MediaStatsSnapshot(
      audioUpLossPct: audioUpLossPct,
      videoUpLossPct: videoUpLossPct,
      downLossPct: downLossPct,
      audioDownConcealPct: audioDownConcealPct,
      audioUpRttMs: audioUpRttMs,
      videoUpLimitation: videoUpLimitation,
      audioUpBitrate: audioUpBitrate,
      videoUpBitrate: videoUpBitrate,
      videoUpWidth: videoUpWidth,
      videoUpHeight: videoUpHeight,
      videoUpFps: videoUpFps,
      downBitrate: downBitrate,
      remoteTrackCount: remoteTrackCount,
      updatedAt: at ?? DateTime(2026),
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
      const muted = RemoteInboundAudio(packetsLost: 10, packetsSent: 1000, fractionLost: 0.28);
      expect(muted.lossPctSince(prev), isNull,
          reason: 'mikrofon kapalı: paket gönderilmiyor, eski RTCP raporu "şu an %28 kayıp" diye gösterilemez');
      const backwards = RemoteInboundAudio(packetsLost: 5, packetsSent: 1200);
      expect(backwards.lossPctSince(prev), 0.0);
      const few = RemoteInboundAudio(packetsLost: 12, packetsSent: 1005); // 5 paketten 2'si
      expect(few.lossPctSince(prev), isNull, reason: 'az paket: oran yanıltıcı');
    });
  });

  group('kayıp penceresi: az paketle yanıltıcı yüzde verilmez (sessizlik/DTX)', () {
    test('5 paketten 2 kayıp %40 değil, hesaplanmaz; yeterli pakette doğru oran', () {
      expect(MediaStats.windowLossPct(prev: 0, prevBase: 0, lost: 2, base: 5), isNull);
      expect(MediaStats.windowLossPct(prev: 0, prevBase: 0, lost: 2, base: MediaStats.minLossPackets - 1), isNull);
      expect(MediaStats.windowLossPct(prev: 0, prevBase: 0, lost: 2, base: 100), closeTo(2.0, 1e-9));
      expect(MediaStats.windowLossPct(prev: 10, prevBase: 1000, lost: 10, base: 1000), isNull, reason: 'paket yok');
      expect(MediaStats.windowLossPct(prev: null, prevBase: null, lost: 2, base: 100), isNull, reason: 'ilk ölçüm');
    });

    test('pencere dolana dek taban korunur; sayaç geri giderse yeni taban', () {
      expect(MediaStats.keepLossBase(1000, 1005), isTrue);
      expect(MediaStats.keepLossBase(1000, 1000 + MediaStats.minLossPackets), isFalse);
      expect(MediaStats.keepLossBase(1000, 10), isFalse, reason: 'iz yeniden başladı');
      expect(MediaStats.keepLossBase(null, 10), isFalse);
      // DTX: 2 sn'de 5'er paket, her pencerede 2 kayıp → taban korunarak 10 pencere sonra 50 paket, 20 kayıp (%40) —
      // gerçek oran buysa yine doğru gösterilir; tek pencerelik tesadüf ise birikimde seyrelir.
      num base = 0, lost = 0, bBase = 0, bLost = 0;
      double? last;
      for (var i = 0; i < 10; i++) {
        base += 5;
        lost += i == 0 ? 2 : 0; // yalnız ilk pencerede 2 kayıp
        final pct = MediaStats.windowLossPct(prev: bLost, prevBase: bBase, lost: lost, base: base);
        if (pct != null) last = pct;
        if (!MediaStats.keepLossBase(bBase, base)) {
          bBase = base;
          bLost = lost;
        }
      }
      expect(last, closeTo(4.0, 1e-9), reason: '50 pakette 2 kayıp = %4 (eskiden %40 görünürdü)');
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

  group('bayat ölçüm', () {
    test('son geçerli değer en çok 6 sn gösterilir', () {
      final t = DateTime(2026);
      expect(MediaStats.freshOr(49, t, t.add(const Duration(seconds: 6))), 49);
      expect(MediaStats.freshOr(49, t, t.add(const Duration(seconds: 7))), isNull);
      expect(MediaStats.freshOr(49, null, t), isNull);
      expect(MediaStats.freshOr(null, t, t), isNull);
    });
  });

  group('bağlantı yolu', () {
    rtc.StatsReport r(String id, String type, Map<String, dynamic> v) => rtc.StatsReport(id, type, 0, v);
    List<rtc.StatsReport> with_(Map<String, dynamic> local) => [
          r('p0', 'candidate-pair', {'nominated': false, 'state': 'waiting', 'localCandidateId': 'x'}),
          r('p1', 'candidate-pair', {'nominated': true, 'state': 'succeeded', 'localCandidateId': 'c1'}),
          r('c1', 'local-candidate', local),
        ];

    test('ağ türü ve protokol; TURN ise yolu', () {
      expect(MediaStats.networkPath(with_({'networkType': 'wifi', 'candidateType': 'srflx', 'protocol': 'udp', 'ip': '10.0.0.4'})), 'wifi udp');
      expect(MediaStats.networkPath(with_({'networkType': 'cellular', 'candidateType': 'relay', 'protocol': 'udp', 'relayProtocol': 'tls'})),
          'cellular relay tls');
      expect(MediaStats.networkPath(with_({'candidateType': 'host', 'protocol': 'tcp'})), 'tcp', reason: 'ağ türü bildirilmezse yalnız protokol');
    });

    test('transport raporu varsa seçili çift ondan alınır; aday yoksa null', () {
      expect(
          MediaStats.networkPath([
            r('t', 'transport', {'selectedCandidatePairId': 'p2'}),
            r('p1', 'candidate-pair', {'nominated': true, 'state': 'succeeded', 'localCandidateId': 'c1'}),
            r('p2', 'candidate-pair', {'nominated': true, 'state': 'succeeded', 'localCandidateId': 'c2'}),
            r('c1', 'local-candidate', {'networkType': 'wifi', 'protocol': 'udp'}),
            r('c2', 'local-candidate', {'networkType': 'cellular', 'protocol': 'udp'}),
          ]),
          'cellular udp');
      expect(MediaStats.networkPath([r('o', 'outbound-rtp', {'kind': 'audio'})]), isNull);
    });
  });

  group('oturum kaydı', () {
    final t0 = DateTime(2026);
    DateTime at(num sec) => t0.add(Duration(milliseconds: (sec * 1000).round()));

    test('sorunsuz oturum ve tam yeniden bağlanma', () {
      final ok = MediaSession(start: t0);
      for (var i = 0; i < 50; i++) {
        ok.add(snap(audioUpRttMs: 80, audioUpLossPct: 0.2, at: at(i * 2)));
        ok.addWindow(2, [0.5, 0]);
      }
      expect(ok.troubled, isFalse);
      expect((MediaSession(start: t0)..reconnects = 1).troubled, isTrue);
    });

    test('zayıf bağlantı SÜREYLE ölçülür: 8 kişilik odada 2 sn içinde gelen 8 olay 8 kat sayılmaz', () {
      final short = MediaSession(start: t0);
      for (var i = 0; i < 16; i++) {
        short.add(snap(downLossPct: 49, at: at(i * 0.25))); // 4 sn içinde 16 olay
      }
      short.add(snap(at: at(4)));
      expect(short.poorSec, closeTo(4, 1e-9));
      expect(short.troubled, isFalse);

      final long = MediaSession(start: t0);
      for (var i = 0; i <= 5; i++) {
        long.add(snap(downLossPct: 12, at: at(i * 2)));
      }
      expect(long.poorSec, closeTo(10, 1e-9));
      expect(long.troubled, isTrue);
      expect(long.summary, contains('zayıf 10s'));
      expect(long.summary, contains('en kötü yük %0.0 indir %12.0'));
    });

    test('duyulan kesinti: bir saniyelik sıçrama kaydedilmez, süren kesinti kaydedilir', () {
      final s = MediaSession(start: t0)..add(snap(audioDownConcealPct: 47.4, at: at(300)));
      s.addWindow(2, [47.4, 0]); // 5 dk'da ~1 sn
      expect(s.cutSec, closeTo(0.948, 1e-9));
      expect(s.troubled, isFalse);
      s
        ..addWindow(2, [30, 0])
        ..addWindow(2, [40, 0]);
      expect(s.troubled, isTrue);
      expect(s.summary, contains('duyulan kesinti 2.3s (en kötü %47.4, tek kişi 3, çok kişi 0)'));
      // Uzun oturumda eşik süreyle büyür: 38 dk'da 2,3 sn sorun sayılmaz.
      final long = MediaSession(start: t0)..add(snap(at: at(2291)));
      long.addWindow(2, [47.4, 0]);
      long.addWindow(2, [70, 0]);
      expect(long.troubled, isFalse);
    });

    test('kimin ağı: tek kişinin sesi mi, herkesinki mi kesildi', () {
      final s = MediaSession(start: t0)
        ..addWindow(2, [40, 0, 0.5])
        ..addWindow(2, [40, 12, 9])
        ..addWindow(2, [40]) // tek konuşan: ayırt edilemez
        ..addWindow(2, []);
      expect(s.cutOne, 1);
      expect(s.cutMany, 1);
    });

    test('kendi sesi: ortalama kayıp paket toplamından; az pakette karar verilmez', () {
      final s = MediaSession(start: t0)
        ..lostUp = 20
        ..sentUp = 200;
      expect(s.upLossAvg, closeTo(10, 1e-9));
      expect(s.troubled, isFalse);
      s
        ..lostUp = 60
        ..sentUp = 1000;
      expect(s.troubled, isTrue);
      expect(s.summary, contains('ortalama kayıp yük %6.0 indir %0.0'));
    });

    test('RTT yüzdelikleri ve sabit bellek (en çok 450 örnek)', () {
      final s = MediaSession(start: t0);
      for (var i = 1; i <= 1000; i++) {
        s.add(snap(audioUpRttMs: i % 100 + 1));
      }
      expect(s.samples, 1000);
      expect(s.rttP50, inInclusiveRange(45, 56));
      expect(s.rttP95, inInclusiveRange(90, 100));
      expect(s.summary, contains('RTT p50'));
    });

    test('özet yalnız sayılardan oluşur (kişisel veri / ses içeriği yok)', () {
      final s = MediaSession(start: t0)
        ..path = 'cellular relay tls'
        ..add(snap(audioUpLossPct: 9, at: at(5)));
      expect(s.summary, matches(RegExp(r'^[0-9a-zçğıöşüA-Z ·()%.,—\-]+$')));
      expect(s.summary, endsWith('ağ cellular relay tls'));
    });
  });
}
