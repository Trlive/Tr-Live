import 'dart:async';
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:livekit_client/livekit_client.dart' as lk;
import 'package:path_provider/path_provider.dart';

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
          final png = await _smallFrame(track);
          if (png != null && _roomId == roomId) {
            final r = await Api.postBytes('/api/live-moderation/frame', png, 'image/png', query: {'roomId': roomId});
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

  static Future<void> _dropTempFrame() async {
    try {
      final f = File('${(await getTemporaryDirectory()).path}/captureFrame.png');
      if (await f.exists()) await f.delete();
    } catch (_) {
      // önbellek erişilemiyorsa bir sonraki kare aynı dosyanın üstüne yazar
    }
  }

  /// Kameradan bir kare alır, 224 px genişliğe küçültür (model 224×224 girdi kullanır) ve PNG olarak döner.
  static Future<Uint8List?> _smallFrame(lk.LocalVideoTrack track) async {
    final ByteBuffer raw;
    try {
      raw = await track.mediaStreamTrack.captureFrame();
    } finally {
      // flutter_webrtc tam boy kareyi uygulamanın önbelleğine yazar; okunduktan sonra cihazda kalmasın.
      unawaited(_dropTempFrame());
    }
    final codec = await ui.instantiateImageCodec(raw.asUint8List(), targetWidth: 224);
    final frame = await codec.getNextFrame();
    final data = await frame.image.toByteData(format: ui.ImageByteFormat.png);
    frame.image.dispose();
    codec.dispose();
    return data?.buffer.asUint8List();
  }
}
