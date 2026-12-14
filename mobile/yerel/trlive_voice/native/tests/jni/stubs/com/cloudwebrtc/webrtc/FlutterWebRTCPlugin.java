package com.cloudwebrtc.webrtc;

import java.util.concurrent.ConcurrentHashMap;
import org.webrtc.MediaStreamTrack;

public class FlutterWebRTCPlugin implements io.flutter.embedding.engine.plugins.FlutterPlugin {
  public static FlutterWebRTCPlugin sharedSingleton;
  public final ConcurrentHashMap<String, MediaStreamTrack> remote = new ConcurrentHashMap<>();

  public MediaStreamTrack getRemoteTrack(String id) {
    return remote.get(id);
  }
}
