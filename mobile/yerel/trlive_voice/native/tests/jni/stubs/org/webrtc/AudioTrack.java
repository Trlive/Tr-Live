package org.webrtc;

import java.util.concurrent.CopyOnWriteArrayList;

/** Taklit uzak ses izi: kazanç ve takılı kancalar izlenir; dispose kancaları kendisi söker (gerçek WebRTC gibi). */
public class AudioTrack extends MediaStreamTrack {
  public volatile double volume = 1.0;
  public final CopyOnWriteArrayList<AudioTrackSink> sinks = new CopyOnWriteArrayList<>();

  public void setVolume(double v) {
    check();
    volume = v;
  }

  public void addSink(AudioTrackSink s) {
    check();
    sinks.add(s);
  }

  public void removeSink(AudioTrackSink s) {
    check();
    sinks.remove(s);
  }

  @Override
  public void dispose() {
    sinks.clear();
    super.dispose();
  }
}
