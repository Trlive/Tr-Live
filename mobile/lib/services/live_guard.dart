import 'dart:async';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:livekit_client/livekit_client.dart' as lk;
import 'package:trlive_voice/trlive_voice.dart';

import 'api.dart';

/// Canlı yayın denetimi: görüntülü odada kamerası açık olan kişinin görüntüsünden 15–20 sn'de bir küçük bir kare
/// (224 px genişlik) sunucuya gönderilir; sunucu müstehcenlik modeline bakar ve kareyi saklamaz
/// (backend/src/modules/moderation/live_moderation.service.js). Sunucu "tekrar bak" derse 3 sn sonra ikinci kare gider.
/// Kare alınamazsa ya da ağ yoksa sessizce bir sonraki tura kalır: yayını hiçbir koşulda etkilemez.
class LiveGuard {
  Timer? _timer;
  String? _roomId;
  lk.Room? Function()? _room;
  bool _busy = false;
  final _rnd = Random();

  void start(String roomId, lk.Room? Function() room) {
    if (_roomId == roomId && _timer != null) return;
    stop();
    _roomId = roomId;
    _room = room;
    _schedule(Duration(seconds: 8 + _rnd.nextInt(6)));
  }

  void stop() {
    _timer?.cancel();
    _timer = null;
    _roomId = null;
    _room = null;
  }

  void _schedule(Duration d) {
    _timer?.cancel();
    _timer = Timer(d, _tick);
  }

  Future<void> _tick() async {
    final roomId = _roomId;
    if (roomId == null) return;
    var next = Duration(seconds: 15 + _rnd.nextInt(6));
    if (!_busy) {
      _busy = true;
      try {
        final pub = _room?.call()?.localParticipant?.getTrackPublicationBySource(lk.TrackSource.camera);
        final track = pub?.track;
        if (track is lk.LocalVideoTrack && !(pub?.muted ?? true)) {
          final jpeg = await smallFrame(track.mediaStreamTrack.id);
          if (jpeg != null && _roomId == roomId) {
            final r = await Api.postBytes('/api/live-moderation/frame', jpeg, 'image/jpeg', query: {'roomId': roomId});
            if (r['recheck'] == true) next = const Duration(seconds: 3);
          }
        }
      } catch (e) {
        if (kDebugMode) debugPrint('LiveGuard: $e');
      } finally {
        _busy = false;
      }
    }
    if (_roomId == roomId) _schedule(next);
  }

  @visibleForTesting
  static MethodChannelVoiceEngine frames = MethodChannelVoiceEngine();

  /// Kameradan 224 px genişlikte bir kare (model 224×224 girdi kullanır). Kendi eklentimiz alır: flutter_webrtc'nin
  /// `captureFrame`'i tam boy kareyi kamera iş parçacığında iki kez JPEG'e sıkıştırıyor, bu sürede yayının görüntüsü ve
  /// sesi duruyordu. Kare gelmezse (kamera o anda kapandı) süre sınırı turu bitirir; denetim durmaz, sonraki tur sürer.
  @visibleForTesting
  static Future<Uint8List?> smallFrame(String? trackId) async {
    if (trackId == null || trackId.isEmpty || kIsWeb || defaultTargetPlatform != TargetPlatform.android) return null;
    return frames.grabFrame(trackId).timeout(const Duration(seconds: 5), onTimeout: () => null);
  }
}
