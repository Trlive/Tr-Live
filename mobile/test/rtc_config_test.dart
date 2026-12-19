import 'package:flutter_test/flutter_test.dart';
import 'package:livekit_client/livekit_client.dart' as lk;
import 'package:tr_live/services/rtc_config.dart';

void main() {
  test('sürekli ICE toplama anahtarı WebRTC ayarına yazılır; SDK alanları korunur', () {
    final m = const TrRtcConfiguration().toMap();
    expect(m[TrRtcConfiguration.gatheringKey], 'gather_continually');
    expect(m['sdpSemantics'], 'unified-plan', reason: 'SDK temel ayarı kaybolmadı');
  });

  test('copyWith (SDK sunucu ICE sunucularını ve relay zorlamasını böyle ekler) ayarı kaybetmez', () {
    const base = TrRtcConfiguration();
    final withIce = base.copyWith(iceServers: [lk.RTCIceServer(urls: ['turn:ornek:3478'], username: 'u', credential: 'p')]);
    final relay = withIce.copyWith(iceTransportPolicy: lk.RTCIceTransportPolicy.relay);
    expect(relay, isA<TrRtcConfiguration>());
    final m = relay.toMap();
    expect(m[TrRtcConfiguration.gatheringKey], 'gather_continually');
    expect((m['iceServers'] as List).length, 1);
    expect(m['iceTransportPolicy'], 'relay');
  });

  test('oda bağlantı ayarı SDK varsayılanlarını değiştirmez (otomatik abonelik açık)', () {
    expect(trConnectOptions.autoSubscribe, isTrue);
    expect(trConnectOptions.rtcConfiguration, isA<TrRtcConfiguration>());
    expect(trConnectOptions.protocolVersion, const lk.ConnectOptions().protocolVersion);
  });
}
