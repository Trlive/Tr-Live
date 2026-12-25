import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

/// Kulaklık (kablolu ve Bluetooth) takılı mı: yalnızca izlenir.
/// v2.118.1: Kulaklıkta ses artık "medya" moduna ALINMAZ. Oda açıkken medya moduna geçmek WebRTC'nin görüşme için kurulmuş
/// ses hattını bozuyordu: bazı telefonlarda kulaklıklı kullanıcının mikrofonu gitmiyor, odanın sesi de ona gelmiyordu.
/// Diğer sesli oda uygulamaları gibi her zaman "görüşme" modu kullanılır (oturumun sahibi: services/room_audio.dart); ses
/// otomatik olarak kulaklığa (Bluetooth / kablolu) yönlendirilir.
class HeadsetAudio {
  HeadsetAudio._();
  static final HeadsetAudio instance = HeadsetAudio._();

  final ValueNotifier<bool> connected = ValueNotifier<bool>(false);
  StreamSubscription<dynamic>? _sub;
  bool _wanted = false;

  /// Oda açılınca (ses bağlantısından önce) çağrılır.
  Future<void> start() async {
    if (defaultTargetPlatform != TargetPlatform.android) return;
    _wanted = true;
    try {
      final now = await const MethodChannel('trlive/device').invokeMethod<bool>('headsetConnected') ?? false;
      if (_wanted) connected.value = now;
    } catch (_) {/* eski derleme: değer değişmez */}
    if (!_wanted || _sub != null) return; // beklerken odadan çıkıldı ya da zaten izleniyor
    try {
      _sub = const EventChannel('trlive/headset').receiveBroadcastStream().listen((v) => connected.value = v == true, onError: (_) {});
    } catch (_) {/* eski derleme: kanal yok */}
  }

  /// Oda kapanınca çağrılır.
  Future<void> stop() async {
    _wanted = false;
    final sub = _sub;
    _sub = null;
    await sub?.cancel();
  }
}
