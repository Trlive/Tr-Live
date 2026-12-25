package org.webrtc;

import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

public class VideoTrack extends MediaStreamTrack {
  public final List<VideoSink> sinks = new CopyOnWriteArrayList<>();
  public volatile Thread removedOn;

  public void addSink(VideoSink s) {
    check();
    sinks.add(s);
  }

  public void removeSink(VideoSink s) {
    check();
    removedOn = Thread.currentThread();
    sinks.remove(s);
  }
}
