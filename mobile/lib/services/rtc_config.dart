import 'package:livekit_client/livekit_client.dart' as lk;

/// LiveKit bağlantılarının ortak WebRTC ayarı.
///
/// **Sürekli ICE aday toplama (`gather_continually`):** livekit_client 2.14.0 adayları bağlanırken bir kez toplar. Wi-Fi'dan
/// mobil veriye (ya da tersi) geçişte eski yol ölür ve ses, PeerConnection "disconnected" olup SDK yeniden bağlanana
/// kadar (birkaç saniye) gelmez. Sürekli toplamada yeni ağın adayları hemen sunucuya bildirilir ve ICE, ICE yeniden
/// başlatma beklemeden yeni yola geçebilir. LiveKit'in Android, Swift ve JS SDK'ları ile livekit_client 2.15.0 bunu
/// varsayılan yapar. 2.15.0'a geçmeden yalnız bu davranışı almak için: flutter_webrtc 1.6.3'ün Android tarafı bu anahtarı
/// zaten okur (`MethodCallHandlerImpl` → `continualGatheringPolicy`), ama 2.14.0'ın `RTCConfiguration.toMap()` onu
/// yazmaz. Bu alt sınıf yalnız bu anahtarı ekler; SDK sunucunun ICE sunucularını eklerken `copyWith` çağırdığı için o da
/// ezilir (yoksa ayar kaybolurdu). 2.15.0'ın ses davranışını değiştiren varsayılanları (`zeroPlayoutDelay`, tek
/// PeerConnection) gelmez.
class TrRtcConfiguration extends lk.RTCConfiguration {
  const TrRtcConfiguration({
    super.iceCandidatePoolSize,
    super.iceServers,
    super.iceTransportPolicy,
    super.encodedInsertableStreams,
    super.isDscpEnabled,
  });

  static const gatheringKey = 'continualGatheringPolicy';
  static const gatheringValue = 'gather_continually';

  @override
  Map<String, dynamic> toMap() => <String, dynamic>{...super.toMap(), gatheringKey: gatheringValue};

  @override
  TrRtcConfiguration copyWith({
    int? iceCandidatePoolSize,
    List<lk.RTCIceServer>? iceServers,
    lk.RTCIceTransportPolicy? iceTransportPolicy,
    bool? encodedInsertableStreams,
    bool? isDscpEnabled,
  }) =>
      TrRtcConfiguration(
        iceCandidatePoolSize: iceCandidatePoolSize ?? this.iceCandidatePoolSize,
        iceServers: iceServers ?? this.iceServers,
        iceTransportPolicy: iceTransportPolicy ?? this.iceTransportPolicy,
        encodedInsertableStreams: encodedInsertableStreams ?? this.encodedInsertableStreams,
        isDscpEnabled: isDscpEnabled ?? this.isDscpEnabled,
      );
}

/// Odaların bağlantı ayarı: SDK varsayılanları + sürekli ICE toplama.
const trConnectOptions = lk.ConnectOptions(rtcConfiguration: TrRtcConfiguration());
