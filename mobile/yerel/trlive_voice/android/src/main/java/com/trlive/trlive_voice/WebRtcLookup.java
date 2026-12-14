package com.trlive.trlive_voice;

import com.cloudwebrtc.webrtc.FlutterWebRTCPlugin;

import io.flutter.embedding.engine.FlutterEngine;
import io.flutter.embedding.engine.plugins.FlutterPlugin;

/**
 * Odanın kullandığı flutter_webrtc örneğini bulur.
 *
 * <p>Uygulamada birden çok Flutter motoru olabilir: odadayken başlatılan ön plan servisi (flutter_foreground_task) kendi
 * motorunu açar ve bütün eklentileri ona da kaydeder. flutter_webrtc her yeni örnekte
 * {@code FlutterWebRTCPlugin.sharedSingleton}'ı o (hiç başlatılmamış, ses işleme denetleyicisi olmayan) örnekle
 * değiştirir. Oda ise ana motordaki örneği kullanır. Bu yüzden örnek, bu eklentinin bağlı olduğu motorun eklenti
 * listesinden alınır; bulunamazsa eski yola ({@code sharedSingleton}) düşülür.
 */
final class WebRtcLookup {
  private WebRtcLookup() {}

  static FlutterWebRTCPlugin of(FlutterEngine engine) {
    try {
      if (engine != null) {
        FlutterPlugin p = engine.getPlugins().get(FlutterWebRTCPlugin.class);
        if (p instanceof FlutterWebRTCPlugin) return (FlutterWebRTCPlugin) p;
      }
    } catch (Throwable ignored) {
      // eklenti listesi okunamadı: eski yola düşülür
    }
    return FlutterWebRTCPlugin.sharedSingleton;
  }
}
